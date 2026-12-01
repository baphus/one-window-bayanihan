<?php

namespace App\Services;

use App\Enums\UserRole;
use App\Models\CaseEvent;
use App\Models\CaseFile;
use App\Models\Milestone;
use App\Models\Referral;
use App\Models\ReferralClientRequest;
use App\Models\User;

/**
 * Single write point for client-facing case events.
 *
 * All event phrasing lives here so copy stays consistent. Callers must invoke
 * these methods inside the same transaction as the domain mutation they record.
 */
class CaseEventRecorder
{
    public function caseOpened(CaseFile $case, ?string $userId = null): CaseEvent
    {
        return $this->record($case->id, null, CaseEvent::TYPE_CASE_OPENED, [
            'title' => 'Your request has been received',
            'description' => 'Your request is now with the Bayanihan team for review and referral to partner agencies.',
        ], $userId);
    }

    public function caseClosed(CaseFile $case, ?string $userId = null): CaseEvent
    {
        return $this->record($case->id, null, CaseEvent::TYPE_CASE_CLOSED, [
            'title' => 'Your request has been resolved',
            'description' => 'All referrals have been processed and your request is now complete.',
        ], $userId);
    }

    public function caseReopened(CaseFile $case, ?string $userId = null): CaseEvent
    {
        return $this->record($case->id, null, CaseEvent::TYPE_CASE_REOPENED, [
            'title' => 'Your request is being reviewed again',
            'description' => 'Your request is being reviewed again for further action by the Bayanihan team.',
        ], $userId);
    }

    public function referralSent(Referral $referral, ?string $userId = null): CaseEvent
    {
        $agency = $this->agencyName($referral);

        $serviceNames = $referral->relationLoaded('services')
            ? $referral->services->pluck('name')->implode(', ')
            : ($referral->required_services ?? '');

        return $this->record($referral->case_id, $referral->id, CaseEvent::TYPE_REFERRAL_SENT, [
            'title' => 'Referred to '.$agency,
            'description' => $serviceNames
                ? 'Services requested: '.$serviceNames
                : null,
        ], $userId);
    }

    public function referralStatusChanged(Referral $referral, string $from, string $to, ?string $userId = null): CaseEvent
    {
        $agency = $this->agencyName($referral);

        [$title, $description] = match ($to) {
            'PROCESSING' => [
                $agency.' is now processing your referral',
                'The agency is actively working on your request.',
            ],
            'FOR_COMPLIANCE' => [
                $agency.' needs additional requirements',
                'Please prepare the documents listed under this agency\'s requirements.',
            ],
            'COMPLETED' => [
                'Your referral with '.$agency.' has been completed',
                'The agency has finished its part of your request.',
            ],
            'REJECTED' => [
                $agency.' was unable to process your referral',
                'Your case manager will guide you on the next steps.',
            ],
            'PENDING' => [
                'Your referral with '.$agency.' is awaiting action',
                null,
            ],
            default => [
                $agency.' updated your referral',
                null,
            ],
        };

        return $this->record($referral->case_id, $referral->id, CaseEvent::TYPE_REFERRAL_STATUS_CHANGED, [
            'title' => $title,
            'description' => $description,
            'meta' => ['from' => $from, 'to' => $to],
        ], $userId);
    }

    public function milestoneAdded(Referral $referral, Milestone $milestone, ?string $userId = null, array $meta = []): CaseEvent
    {
        return $this->record($referral->case_id, $referral->id, CaseEvent::TYPE_MILESTONE_ADDED, [
            'title' => $milestone->title,
            'description' => $milestone->description,
            'meta' => ['milestone_id' => $milestone->id, ...$meta],
            'occurred_at' => $milestone->occurred_at ?? $milestone->created_at,
        ], $userId);
    }

    public function clientRequestActivity(ReferralClientRequest $request, string $action, string $title, string $description, string $actorType, int $attachmentCount = 0): CaseEvent
    {
        return CaseEvent::create([
            'case_id' => $request->referral->case_id,
            'referral_id' => $request->referral_id,
            'type' => CaseEvent::TYPE_CLIENT_REQUEST_ACTIVITY,
            'title' => $title,
            'description' => $description,
            'actor_type' => $actorType,
            'occurred_at' => now(),
            'meta' => [
                'action' => $action,
                'request_id' => $request->id,
                'request_status' => $request->status,
                'attachment_count' => $attachmentCount,
            ],
        ]);
    }

    private function record(string $caseId, ?string $referralId, string $type, array $payload, ?string $userId): CaseEvent
    {
        return CaseEvent::create([
            'case_id' => $caseId,
            'referral_id' => $referralId,
            'type' => $type,
            'title' => $payload['title'],
            'description' => $payload['description'] ?? null,
            'meta' => $payload['meta'] ?? null,
            'actor_type' => $this->actorType($userId),
            'occurred_at' => $payload['occurred_at'] ?? now(),
        ]);
    }

    /**
     * Events carry only an actor category — never a staff name or user ID.
     */
    private function actorType(?string $userId): string
    {
        if (! $userId) {
            return 'system';
        }

        return match (User::find($userId)?->role) {
            UserRole::AGENCY->value => 'agency',
            UserRole::CASE_MANAGER->value, UserRole::ADMIN->value => 'case_manager',
            default => 'system',
        };
    }

    private function agencyName(Referral $referral): string
    {
        $referral->loadMissing('agency');

        return $referral->agency?->name ?? 'a partner agency';
    }
}
