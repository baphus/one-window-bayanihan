<?php

namespace Tests\Feature;

use App\Enums\UserRole;
use App\Models\Agency;
use App\Models\CaseFile;
use App\Models\Referral;
use App\Models\Service;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\Test;
use Tests\TestCase;

class InterventionAccessTest extends TestCase
{
    use RefreshDatabase;

    private Agency $dmw;

    private CaseFile $case;

    private User $caseManager;

    private Referral $referral;

    protected function setUp(): void
    {
        parent::setUp();

        $this->dmw = Agency::factory()->create([
            'name' => 'DMW',
            'slug' => 'dmw',
            'is_default' => true,
        ]);

        $this->caseManager = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);

        $this->case = CaseFile::factory()->create([
            'user_id' => $this->caseManager->id,
            'status' => 'OPEN',
        ]);

        $this->referral = Referral::create([
            'id' => fake()->uuid(),
            'required_services' => 'Test Service',
            'status' => 'PROCESSING',
            'case_id' => $this->case->id,
            'agcy_id' => $this->dmw->id,
        ]);
    }

    #[Test]
    public function cm_can_add_milestone_to_own_referral(): void
    {
        $response = $this->actingAsWithMfa($this->caseManager)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => 'CM Milestone',
                'description' => 'Case manager added milestone to referral.',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('milestones', [
            'title' => 'CM Milestone',
            'description' => 'Case manager added milestone to referral.',
            'refr_id' => $this->referral->id,
            'user_id' => $this->caseManager->id,
        ]);
    }

    #[Test]
    public function cm_can_update_status_on_own_referral(): void
    {
        $response = $this->actingAsWithMfa($this->caseManager)->patch(
            route('referrals.update-status', $this->referral),
            [
                'status' => 'COMPLETED',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('referrals', [
            'id' => $this->referral->id,
            'status' => 'COMPLETED',
        ]);
    }

    #[Test]
    public function agency_can_add_milestone_to_their_referral(): void
    {
        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->dmw->id,
            'is_active' => true,
        ]);

        $service = Service::create(['name' => 'Agency Service', 'agcy_id' => $this->dmw->id]);
        $this->referral->services()->attach($service->id, ['status' => 'PENDING']);

        $response = $this->actingAsWithMfa($agencyUser)->post(
            route('referrals.milestones.store', $this->referral),
            [
                'title' => 'Agency Milestone',
                'description' => 'Agency added milestone to referral.',
                'service_id' => $service->id,
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('milestones', [
            'title' => 'Agency Milestone',
            'description' => 'Agency added milestone to referral.',
            'refr_id' => $this->referral->id,
            'user_id' => $agencyUser->id,
        ]);
    }

    #[Test]
    public function agency_can_update_status_on_their_referral(): void
    {
        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->dmw->id,
            'is_active' => true,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->patch(
            route('referrals.update-status', $this->referral),
            [
                'status' => 'COMPLETED',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('referrals', [
            'id' => $this->referral->id,
            'status' => 'COMPLETED',
        ]);
    }

    #[Test]
    public function case_manager_cannot_accept_referral(): void
    {
        $response = $this->actingAsWithMfa($this->caseManager)->patch(
            route('referrals.update-status', $this->referral),
            [
                'status' => 'PROCESSING',
                'decision' => 'ACCEPT',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('error');

        $this->assertDatabaseHas('referrals', [
            'id' => $this->referral->id,
            'status' => 'PROCESSING',
        ]);
    }

    #[Test]
    public function invalid_status_transition_is_rejected(): void
    {
        $response = $this->actingAsWithMfa($this->caseManager)->patch(
            route('referrals.update-status', $this->referral),
            [
                'status' => 'REJECTED',
                'decision' => 'REJECT',
                'rejection_reason' => 'OUTSIDE_MANDATE',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('error');

        $this->assertDatabaseHas('referrals', [
            'id' => $this->referral->id,
            'status' => 'PROCESSING',
        ]);
    }

    #[Test]
    public function agency_rejection_without_reason_is_refused(): void
    {
        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->dmw->id,
            'is_active' => true,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->patch(
            route('referrals.update-status', $this->referral),
            [
                'status' => 'REJECTED',
                'decision' => 'REJECT',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHasErrors('rejection_reason');

        $this->assertDatabaseHas('referrals', [
            'id' => $this->referral->id,
            'status' => 'PROCESSING',
            'rejection_reason' => null,
        ]);
    }

    #[Test]
    public function agency_rejection_with_reason_succeeds(): void
    {
        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->dmw->id,
            'is_active' => true,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->patch(
            route('referrals.update-status', $this->referral),
            [
                'status' => 'REJECTED',
                'decision' => 'REJECT',
                'decision_comment' => 'Outside our mandate.',
                'rejection_reason' => 'OUTSIDE_MANDATE',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('referrals', [
            'id' => $this->referral->id,
            'status' => 'REJECTED',
            'rejection_reason' => 'OUTSIDE_MANDATE',
        ]);
    }

    #[Test]
    public function case_manager_cannot_gate_pending_referral(): void
    {
        $pending = Referral::create([
            'id' => fake()->uuid(),
            'required_services' => 'Pending Service',
            'status' => 'PENDING',
            'case_id' => $this->case->id,
            'agcy_id' => $this->dmw->id,
        ]);

        $response = $this->actingAsWithMfa($this->caseManager)->patch(
            route('referrals.update-status', $pending),
            [
                'status' => 'FOR_COMPLIANCE',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('error');

        $this->assertDatabaseHas('referrals', [
            'id' => $pending->id,
            'status' => 'PENDING',
        ]);
    }

    #[Test]
    public function agency_can_gate_their_pending_referral(): void
    {
        $agencyUser = User::factory()->create([
            'role' => UserRole::AGENCY->value,
            'agcy_id' => $this->dmw->id,
            'is_active' => true,
        ]);

        $pending = Referral::create([
            'id' => fake()->uuid(),
            'required_services' => 'Pending Service',
            'status' => 'PENDING',
            'case_id' => $this->case->id,
            'agcy_id' => $this->dmw->id,
        ]);

        $response = $this->actingAsWithMfa($agencyUser)->patch(
            route('referrals.update-status', $pending),
            [
                'status' => 'FOR_COMPLIANCE',
            ],
        );

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('referrals', [
            'id' => $pending->id,
            'status' => 'FOR_COMPLIANCE',
        ]);
    }
}
