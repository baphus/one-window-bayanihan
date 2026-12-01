<?php

namespace Tests\Feature;

use App\Enums\UserRole;
use App\Models\Agency;
use App\Models\CaseFile;
use App\Models\Milestone;
use App\Models\Referral;
use App\Models\Service;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\Test;
use Tests\TestCase;

class ReferralMilestoneTest extends TestCase
{
    use RefreshDatabase;

    private Agency $agency;

    private CaseFile $case;

    private Referral $referral;

    private Service $service;

    protected function setUp(): void
    {
        parent::setUp();

        $this->agency = Agency::factory()->create();

        $caseManager = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);

        $this->case = CaseFile::factory()->create([
            'user_id' => $caseManager->id,
            'status' => 'OPEN',
        ]);

        $this->referral = Referral::create([
            'id' => fake()->uuid(),
            'required_services' => 'Test Service',
            'status' => 'PENDING',
            'case_id' => $this->case->id,
            'agcy_id' => $this->agency->id,
        ]);
        $this->service = Service::create(['name' => 'Test Service', 'agcy_id' => $this->agency->id]);
        $this->referral->services()->attach($this->service->id, ['status' => 'PENDING']);
    }

    #[Test]
    public function agency_user_can_add_milestone(): void
    {
        $this->referral->update(['status' => 'PROCESSING', 'decision' => 'ACCEPT']);

        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->agency->id,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => 'Initial Assessment Completed',
                'description' => 'Completed the initial assessment for the client.',
                'service_id' => $this->service->id,
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('milestones', [
            'title' => 'Initial Assessment Completed',
            'description' => 'Completed the initial assessment for the client.',
            'refr_id' => $this->referral->id,
            'user_id' => $agencyUser->id,
        ]);
    }

    #[Test]
    public function milestone_requires_title(): void
    {
        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->agency->id,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => '',
                'description' => 'Some description without a title.',
            ],
        );

        $response->assertSessionHasErrors('title');
    }

    #[Test]
    public function milestone_accepts_optional_description(): void
    {
        $this->referral->update(['status' => 'PROCESSING', 'decision' => 'ACCEPT']);

        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->agency->id,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => 'Milestone Without Description',
                'service_id' => $this->service->id,
            ],
        );

        $response->assertRedirect();

        $this->assertDatabaseHas('milestones', [
            'title' => 'Milestone Without Description',
            'refr_id' => $this->referral->id,
        ]);
    }

    #[Test]
    public function milestone_can_store_requirements(): void
    {
        $this->referral->update(['status' => 'PROCESSING', 'decision' => 'ACCEPT']);

        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->agency->id,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => 'Document Collection',
                'description' => 'Collect all required documents',
                'requirements' => ['Passport', 'Birth Certificate', 'Medical Clearance'],
                'service_id' => $this->service->id,
            ],
        );

        $response->assertRedirect();

        $this->assertDatabaseHas('milestones', [
            'title' => 'Document Collection',
            'refr_id' => $this->referral->id,
        ]);

        $milestone = Milestone::where('title', 'Document Collection')->first();
        $this->assertEquals(
            ['Passport', 'Birth Certificate', 'Medical Clearance'],
            $milestone->requirements
        );
    }

    #[Test]
    public function agency_can_add_milestone_without_description(): void
    {
        $this->referral->update(['status' => 'PROCESSING', 'decision' => 'ACCEPT']);

        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->agency->id,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => 'Progress Update',
                'service_id' => $this->service->id,
            ],
        );

        $response->assertRedirect();

        $this->assertDatabaseHas('milestones', [
            'title' => 'Progress Update',
            'description' => null,
            'refr_id' => $this->referral->id,
            'user_id' => $agencyUser->id,
        ]);
    }

    #[Test]
    public function agency_cannot_add_milestone_before_accepting_referral(): void
    {
        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->agency->id,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => 'Should Be Blocked',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('error');

        $this->assertDatabaseMissing('milestones', [
            'title' => 'Should Be Blocked',
            'refr_id' => $this->referral->id,
        ]);
    }

    #[Test]
    public function agency_can_add_milestone_after_accepting_referral(): void
    {
        $this->referral->update(['status' => 'PROCESSING', 'decision' => 'ACCEPT']);

        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->agency->id,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => 'Accepted Milestone',
                'service_id' => $this->service->id,
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('milestones', [
            'title' => 'Accepted Milestone',
            'refr_id' => $this->referral->id,
            'user_id' => $agencyUser->id,
        ]);
    }
}
