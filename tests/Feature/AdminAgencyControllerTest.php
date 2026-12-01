<?php

namespace Tests\Feature;

use App\Enums\UserRole;
use App\Models\Agency;
use App\Models\CaseFile;
use App\Models\Referral;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class AdminAgencyControllerTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
    }

    private function agencyAddress(): array
    {
        return [
            'region' => 'Region VII (Central Visayas)',
            'province' => 'Cebu',
            'city_municipality' => 'City of Cebu',
            'barangay' => 'Lahug',
        ];
    }

    public function test_admin_agency_referral_summary_uses_case_snapshot_fields_only(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);
        $agency = Agency::factory()->create();
        $case = CaseFile::factory()->create([
            'first_name' => 'Case',
            'last_name' => 'Snapshot',
            'email' => 'case@example.test',
        ]);
        $referral = Referral::factory()->create(['case_id' => $case->id, 'agcy_id' => $agency->id]);

        $this->actingAsWithMfa($admin)
            ->get(route('admin.agencies.show', $agency->id))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('Admin/Agency/Show')
                ->where('referrals.data.0.id', $referral->id)
                ->where('referrals.data.0.case_file.first_name', 'Case')
                ->where('referrals.data.0.case_file.last_name', 'Snapshot')
                ->missing('referrals.data.0.case_file.email')
                ->missing('referrals.data.0.case_file.client'));
    }

    public function test_admin_can_delete_agency(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $agency = Agency::factory()->create(['is_active' => true, 'is_deleted' => false]);

        $response = $this->actingAsWithMfa($admin)->delete(route('admin.agencies.destroy', $agency->id));

        $response->assertRedirect(route('admin.agencies.index'));

        $this->assertDatabaseHas('agencies', [
            'id' => $agency->id,
            'is_deleted' => true,
            'is_active' => false,
        ]);
    }

    public function test_admin_cannot_delete_nonexistent_agency(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $fakeId = '00000000-0000-0000-0000-000000000000';

        $response = $this->actingAsWithMfa($admin)->delete(route('admin.agencies.destroy', $fakeId));

        $response->assertNotFound();
    }

    public function test_admin_can_upload_logo_when_creating_agency(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);
        $file = UploadedFile::fake()->image('logo.jpg', 128, 128);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'logo_url' => $file,
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $agency = Agency::where('name', 'Test Agency')->first();
        $this->assertNotNull($agency);
        $this->assertNotNull($agency->logo_url);
        $this->assertStringContainsString('res.cloudinary.com', $agency->logo_url);
    }

    public function test_logo_upload_rejects_non_image_file(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);
        $file = UploadedFile::fake()->create('logo.txt', 100);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'logo_url' => $file,
        ]);

        $response->assertInvalid(['logo_url']);
    }

    public function test_logo_upload_rejects_oversized_file(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);
        $file = UploadedFile::fake()->create('logo.jpg', 5121);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'logo_url' => $file,
        ]);

        $response->assertInvalid(['logo_url']);
    }

    public function test_latitude_and_longitude_are_stored_when_creating_agency(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'latitude' => 10.3157,
            'longitude' => 123.8854,
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $this->assertDatabaseHas('agencies', [
            'name' => 'Test Agency',
            'latitude' => 10.3157,
            'longitude' => 123.8854,
        ]);
    }

    public function test_structured_address_is_stored_separately_from_contact_info(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Addressed Agency',
            'short' => 'Addressed',
            ...$this->agencyAddress(),
            'street_address' => '123 Main Street',
            'contact_tel' => '+63 912 345 6789',
            'contact_email' => 'maria@example.com',
        ]);

        $response->assertRedirect(route('admin.agencies.index'));
        $this->assertDatabaseHas('agencies', [
            'name' => 'Addressed Agency',
            'street_address' => '123 Main Street',
            'region' => 'Region VII (Central Visayas)',
            'province' => 'Cebu',
            'city_municipality' => 'City of Cebu',
            'barangay' => 'Lahug',
            'contact_info' => "Tel: +63 912 345 6789\nEmail: maria@example.com",
        ]);
    }

    public function test_structured_address_must_be_a_valid_hierarchy(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Invalid Address',
            'short' => 'Invalid',
            'region' => 'Region VII (Central Visayas)',
            'province' => 'Manila',
            'city_municipality' => 'Atlantis',
            'barangay' => 'Nowhere',
        ])->assertInvalid(['province', 'city_municipality', 'barangay']);
    }

    public function test_legacy_address_is_removed_when_structured_address_replaces_it(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);
        $agency = Agency::factory()->create(['contact_info' => "Address: Old Office\nTel: 555-0100"]);

        $this->actingAsWithMfa($admin)->patch(route('admin.agencies.update', $agency->id), [
            'name' => $agency->name,
            'short' => $agency->short,
            ...$this->agencyAddress(),
            'contact_tel' => '555-0100',
        ])->assertRedirect(route('admin.agencies.index'));

        $agency->refresh();
        $this->assertSame('Tel: 555-0100', $agency->contact_info);
        $this->assertSame('Lahug', $agency->barangay);
    }

    public function test_new_agency_requires_structured_address(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Missing Address',
            'short' => 'Missing',
        ])->assertInvalid(['region', 'city_municipality', 'barangay']);
    }

    public function test_structured_contact_fields_are_combined_into_contact_info(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'contact_tel' => '+63 912 345 6789',
            'contact_email' => 'maria@example.com',
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $agency = Agency::where('name', 'Test Agency')->firstOrFail();
        $this->assertSame(
            "Tel: +63 912 345 6789\nEmail: maria@example.com",
            $agency->contact_info,
        );
    }

    public function test_duplicate_short_names_receive_unique_slugs(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);
        Agency::factory()->create(['short' => 'Test', 'slug' => 'test']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Another Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
        ]);

        $response->assertRedirect(route('admin.agencies.index'));
        $this->assertDatabaseHas('agencies', [
            'name' => 'Another Test Agency',
            'slug' => 'test-2',
        ]);
    }

    public function test_map_link_is_auto_generated_from_latitude_and_longitude(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'latitude' => 10.3157,
            'longitude' => 123.8854,
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $this->assertDatabaseHas('agencies', [
            'name' => 'Test Agency',
            'map_link' => 'https://www.google.com/maps?q=10.3157,123.8854',
        ]);
    }

    public function test_map_link_parses_google_maps_place_url_and_gets_lat_lng(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'map_link' => 'https://www.google.com/maps/place/OWWA/@10.3157,123.8854,15z',
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $this->assertDatabaseHas('agencies', [
            'name' => 'Test Agency',
            'map_link' => 'https://www.google.com/maps/place/OWWA/@10.3157,123.8854,15z',
            'latitude' => 10.3157,
            'longitude' => 123.8854,
            'location_query' => 'OWWA',
        ]);
    }

    public function test_map_link_accepts_explicit_google_maps_regional_hosts(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        foreach ([
            'https://google.com/maps?q=cebu',
            'https://www.google.com/maps?q=cebu',
            'https://maps.google.com/maps?q=cebu',
            'https://google.com.ph/maps?q=cebu',
            'https://www.google.com.ph/maps?q=cebu',
            'https://maps.google.com.ph/maps?q=cebu',
        ] as $index => $mapLink) {
            $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
                'name' => 'Regional Maps '.$index,
                'short' => 'Regional '.$index,
                ...$this->agencyAddress(),
                'map_link' => $mapLink,
            ])->assertRedirect(route('admin.agencies.index'));
        }
    }

    public function test_map_link_accepts_goo_gl_only_with_maps_path(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Short Maps',
            'short' => 'Short Maps',
            ...$this->agencyAddress(),
            'map_link' => 'https://goo.gl/maps/abc123',
        ])->assertRedirect(route('admin.agencies.index'));

        $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'App Short Maps',
            'short' => 'App Short Maps',
            ...$this->agencyAddress(),
            'map_link' => 'https://maps.app.goo.gl/abc123',
        ])->assertRedirect(route('admin.agencies.index'));

        $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'App Short Maps Nested',
            'short' => 'App Short Maps Nested',
            ...$this->agencyAddress(),
            'map_link' => 'https://maps.app.goo.gl/place/abc123',
        ])->assertRedirect(route('admin.agencies.index'));
    }

    public function test_map_link_rejects_non_google_maps_urls(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        foreach ([
            'https://example.com/maps/place/OWWA',
            'https://google.com.evil.example/maps/place/OWWA',
            'https://goo.gl/abc123',
        ] as $mapLink) {
            $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
                'name' => 'Test Agency',
                'short' => 'Test',
                ...$this->agencyAddress(),
                'map_link' => $mapLink,
            ]);

            $response->assertInvalid(['map_link']);
        }
    }

    public function test_map_link_parses_google_maps_query_url_with_coords(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'map_link' => 'https://www.google.com/maps?q=10.3157,123.8854',
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $agency = Agency::where('name', 'Test Agency')->first();
        $this->assertNotNull($agency);
        $this->assertEquals(10.3157, $agency->latitude);
        $this->assertEquals(123.8854, $agency->longitude);
        $this->assertNull($agency->location_query);
    }

    public function test_map_link_overwrites_direct_lat_lng_when_both_provided(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'latitude' => 10.1000,
            'longitude' => 123.1000,
            'map_link' => 'https://www.google.com/maps?q=10.3157,123.8854',
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $agency = Agency::where('name', 'Test Agency')->first();
        $this->assertNotNull($agency);
        // map_link wins, lat/lng from URL parse
        $this->assertEquals(10.3157, $agency->latitude);
        $this->assertEquals(123.8854, $agency->longitude);
    }

    public function test_map_link_preserves_goo_gl_url_without_parsing(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
            'map_link' => 'https://maps.app.goo.gl/abc123',
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $agency = Agency::where('name', 'Test Agency')->first();
        $this->assertNotNull($agency);
        $this->assertEquals('https://maps.app.goo.gl/abc123', $agency->map_link);
        $this->assertNull($agency->latitude);
        $this->assertNull($agency->longitude);
    }

    public function test_map_link_remains_null_when_lat_lng_not_provided(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);

        $response = $this->actingAsWithMfa($admin)->post(route('admin.agencies.store'), [
            'name' => 'Test Agency',
            'short' => 'Test',
            ...$this->agencyAddress(),
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $agency = Agency::where('name', 'Test Agency')->first();
        $this->assertNotNull($agency);
        $this->assertNull($agency->map_link);
    }

    public function test_existing_logo_unchanged_when_updating_without_logo_file(): void
    {
        $admin = User::factory()->mfaEnabled()->create(['role' => UserRole::ADMIN->value, 'mfa_secret' => 'JBSWY3DPEHPK3PXP']);
        $agency = Agency::factory()->create([
            'logo_url' => 'logos/old-logo.jpg',
        ]);

        $response = $this->actingAsWithMfa($admin)->patch(route('admin.agencies.update', $agency->id), [
            'name' => 'Updated Agency',
            'short' => 'Updated',
            ...$this->agencyAddress(),
        ]);

        $response->assertRedirect(route('admin.agencies.index'));

        $this->assertDatabaseHas('agencies', [
            'id' => $agency->id,
            'logo_url' => 'logos/old-logo.jpg',
        ]);
    }
}
