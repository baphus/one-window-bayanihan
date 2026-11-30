<?php

namespace App\Services;

use App\Models\CaseDocument;
use App\Models\Milestone;
use App\Models\Referral;
use App\Models\ReferralAttachment;
use App\Models\ReferralClientAccessLink;
use App\Models\ReferralClientMessage;
use App\Models\ReferralClientMessageAttachment;
use App\Models\ReferralClientRequest;
use App\Models\ReferralClientRequestItem;
use App\Models\ReferralComment;
use App\Models\ReferralServiceRequirement;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;

final class ActivityScope
{
    private const SENTINEL = '00000000-0000-0000-0000-000000000000';

    public static function entityIdsFor(User $user): array
    {
        if ($user->isAdmin()) {
            return [];
        }

        // Case managers see all case/referral activity system-wide — the purpose
        // is awareness across the whole caseload (who referred what, to whom, etc.).
        // Module + action visibility rules (audit_visibility.php) already restrict
        // them to case/referral data; no entity-level filter is needed here.
        if ($user->isCaseManager()) {
            return [];
        }

        if ($user->isAgency()) {
            if (! $user->agcy_id) {
                return [self::SENTINEL];
            }

            $referralIds = Referral::where('agcy_id', $user->agcy_id)->pluck('id');
            $entityIds = self::expandReferralIds(collect(), $referralIds, false);

            return $entityIds === [] ? [self::SENTINEL] : $entityIds;
        }

        return [self::SENTINEL];
    }

    public static function caseEntityIds(string $caseId): array
    {
        $caseIds = collect([$caseId]);
        $referralIds = Referral::where('case_id', $caseId)->where('is_deleted', false)->pluck('id');

        return self::expandReferralIds($caseIds, $referralIds, true);
    }

    public static function referralEntityIds(string $referralId): array
    {
        return self::expandReferralIds(collect(), collect([$referralId]), false);
    }

    public static function applyTo(Builder $query, User $user): Builder
    {
        $modules = ActivityVisibility::modulesFor($user->role);
        $actions = ActivityVisibility::actionsFor($user->role);

        $query->whereIn('module', $modules)->whereIn('action', $actions);

        if (! $user->isAgency()) {
            return $query;
        }
        if (! $user->agcy_id) {
            return $query->whereRaw('1 = 0');
        }

        return $query->where(function (Builder $scope) use ($user): void {
            $scope->where(function (Builder $module) use ($user): void {
                $module->where('module', 'referral')->whereExists(fn ($related) => $related
                    ->selectRaw('1')->from('referrals')
                    ->whereColumn('referrals.id', 'activity_events.entity_id')
                    ->where('referrals.agcy_id', $user->agcy_id));
            });

            foreach ([
                'milestone' => ['milestones', 'refr_id'],
                'referral_attachment' => ['referral_attachments', 'referral_id'],
                'referral_service_requirement' => ['referral_service_requirements', 'referral_id'],
                'referral_comment' => ['referral_comments', 'refr_id'],
                'referral_client_request' => ['referral_client_requests', 'referral_id'],
            ] as $moduleName => [$table, $referralKey]) {
                $scope->orWhere(function (Builder $module) use ($moduleName, $table, $referralKey, $user): void {
                    $module->where('module', $moduleName)->whereExists(fn ($related) => $related
                        ->selectRaw('1')->from($table)
                        ->join('referrals', 'referrals.id', '=', $table.'.'.$referralKey)
                        ->whereColumn($table.'.id', 'activity_events.entity_id')
                        ->where('referrals.agcy_id', $user->agcy_id));
                });
            }

            foreach (['referral_client_request_item' => 'referral_client_request_items', 'referral_client_message' => 'referral_client_messages', 'referral_client_access_link' => 'referral_client_access_links'] as $moduleName => $table) {
                $scope->orWhere(function (Builder $module) use ($moduleName, $table, $user): void {
                    $module->where('module', $moduleName)->whereExists(fn ($related) => $related
                        ->selectRaw('1')->from($table)
                        ->join('referral_client_requests', 'referral_client_requests.id', '=', $table.'.request_id')
                        ->join('referrals', 'referrals.id', '=', 'referral_client_requests.referral_id')
                        ->whereColumn($table.'.id', 'activity_events.entity_id')
                        ->where('referrals.agcy_id', $user->agcy_id));
                });
            }

            $scope->orWhere(function (Builder $module) use ($user): void {
                $module->where('module', 'referral_client_message_attachment')->whereExists(fn ($related) => $related
                    ->selectRaw('1')->from('referral_client_message_attachments')
                    ->join('referral_client_messages', 'referral_client_messages.id', '=', 'referral_client_message_attachments.message_id')
                    ->join('referral_client_requests', 'referral_client_requests.id', '=', 'referral_client_messages.request_id')
                    ->join('referrals', 'referrals.id', '=', 'referral_client_requests.referral_id')
                    ->whereColumn('referral_client_message_attachments.id', 'activity_events.entity_id')
                    ->where('referrals.agcy_id', $user->agcy_id));
            });
        });
    }

    /**
     * @param  Collection<int, string>  $caseIds
     * @param  Collection<int, string>  $referralIds
     * @return array<int, string>
     */
    private static function expandReferralIds(Collection $caseIds, Collection $referralIds, bool $includeCases): array
    {
        $ids = $includeCases ? $caseIds->all() : [];
        if ($includeCases) {
            $ids = array_merge($ids, CaseDocument::withTrashed()->whereIn('case_id', $caseIds)->pluck('id')->all());
        }
        $ids = array_merge($ids, $referralIds->all());
        $ids = array_merge($ids, Milestone::whereIn('refr_id', $referralIds)->pluck('id')->all());
        $ids = array_merge($ids, ReferralAttachment::withTrashed()->whereIn('referral_id', $referralIds)->pluck('id')->all());
        $ids = array_merge($ids, ReferralServiceRequirement::whereIn('referral_id', $referralIds)->pluck('id')->all());
        $ids = array_merge($ids, ReferralComment::whereIn('refr_id', $referralIds)->pluck('id')->all());

        $requestIds = ReferralClientRequest::withTrashed()->whereIn('referral_id', $referralIds)->pluck('id');
        $ids = array_merge($ids, $requestIds->all());
        $ids = array_merge($ids, ReferralClientRequestItem::whereIn('request_id', $requestIds)->pluck('id')->all());
        $ids = array_merge($ids, ReferralClientMessage::withTrashed()->whereIn('request_id', $requestIds)->pluck('id')->all());
        $ids = array_merge($ids, ReferralClientAccessLink::whereIn('request_id', $requestIds)->pluck('id')->all());

        $messageIds = ReferralClientMessage::withTrashed()->whereIn('request_id', $requestIds)->pluck('id');
        $ids = array_merge($ids, ReferralClientMessageAttachment::withTrashed()->whereIn('message_id', $messageIds)->pluck('id')->all());

        return array_values(array_unique($ids));
    }
}
