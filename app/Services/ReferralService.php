<?php

namespace App\Services;

use App\Enums\AuditAction;
use App\Enums\AuditModule;
use App\Enums\UserRole;
use App\Events\ReferralCompleted;
use App\Exceptions\SafeException;
use App\Helpers\CacheHelper;
use App\Models\Agency;
use App\Models\AuditLog;
use App\Models\CaseCategory;
use App\Models\CaseDocument;
use App\Models\CaseFile;
use App\Models\Milestone;
use App\Models\Referral;
use App\Models\ReferralAttachment;
use App\Models\ReferralClientMessage;
use App\Models\ReferralClientRequest;
use App\Models\ReferralComment;
use App\Models\ReferralServiceRequirement;
use App\Models\Service;
use App\Models\User;
use App\Services\Referral\ReferralNotifier;
use App\Services\Referral\ReferralStatsCache;
use App\Services\Referral\ReferralStatusMachine;
use App\Support\MultiSelectFilter;
use App\Support\ReportCalendar;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Http\UploadedFile;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ReferralService
{
    public const REFERRAL_STATS_CACHE_VERSION_KEY = ReferralStatsCache::REFERRAL_STATS_CACHE_VERSION_KEY;

    public function __construct(
        private readonly CaseEventRecorder $eventRecorder,
        private readonly ReferralClientRequestService $clientRequestService,
        private readonly ReferralMessageService $messageService,
        private readonly ReferralNotifier $notifier,
        private readonly ReferralStatusMachine $statusMachine,
    ) {}

    public static function referralStatsCacheKey(?string $userAgencyId, ?string $userRole, ?string $userId): string
    {
        return ReferralStatsCache::referralStatsCacheKey($userAgencyId, $userRole, $userId);
    }

    public static function invalidateReferralStats(): void
    {
        ReferralStatsCache::invalidateReferralStats();
    }

    public function createReferral(array $data, string $userId): Referral
    {
        $referral = DB::transaction(function () use ($data, $userId) {
            $case = CaseFile::withTrashed()->lockForUpdate()->findOrFail($data['case_id']);

            if ($case->trashed() || $case->is_deleted || $case->status !== 'OPEN') {
                throw ValidationException::withMessages([
                    'case_id' => 'Referrals can only be created for open cases.',
                ]);
            }

            $actor = User::findOrFail($userId);
            abort_unless($actor->isAdmin() || $actor->isCaseManager(), 403);

            $data['concern'] = is_string($data['concern'] ?? null) ? trim($data['concern']) : ($data['concern'] ?? null);
            $data['override_reason'] = is_string($data['override_reason'] ?? null) ? trim($data['override_reason']) : ($data['override_reason'] ?? null);
            Validator::make($data, [
                'agcy_id' => ['required', 'uuid'],
                'concern' => ['required', 'string', 'max:5000'],
                'override_reason' => ['nullable', 'string', 'max:5000'],
            ])->validate();

            $categoryIds = DB::table('case_file_case_category')->where('case_id', $case->id)->pluck('case_category_id');
            $categories = CaseCategory::whereIn('id', $categoryIds)->where('is_active', true)->where('is_deleted', false)->sharedLock()->get();
            if ($categoryIds->isEmpty() || $categories->count() !== $categoryIds->count()) {
                throw ValidationException::withMessages(['case_id' => 'Case must have only active categories.']);
            }
            $category = $categories->first();
            $agency = Agency::whereKey($data['agcy_id'])->where('is_active', true)->sharedLock()->first();
            if (! $agency || $agency->is_deleted) {
                throw ValidationException::withMessages(['agcy_id' => 'Select an active agency.']);
            }
            if (! $categories->contains(fn (CaseCategory $item) => $item->suggestedAgencies()->whereKey($agency->id)->exists()) && ($data['override_reason'] === null || $data['override_reason'] === '')) {
                throw ValidationException::withMessages(['override_reason' => 'Explain why this agency is selected outside category suggestions.']);
            }

            // Concern is encrypted; compare decrypted values while holding the case lock.
            $duplicate = Referral::query()
                ->where('case_id', $case->id)
                ->where('agcy_id', $agency->id)
                ->where('is_deleted', false)
                ->whereNotIn('status', ['REJECTED', 'COMPLETED'])
                ->get(['id', 'concern'])
                ->contains(fn (Referral $existing) => trim($existing->concern ?? '') === $data['concern']);

            if ($duplicate) {
                throw ValidationException::withMessages([
                    'concern' => 'This case already has an active referral with this concern at the selected agency.',
                ]);
            }

            $referral = Referral::create([
                'required_services' => '',
                'notes' => $data['notes'] ?? null,
                'status' => 'PENDING',
                'case_id' => $data['case_id'],
                'agcy_id' => $agency->id,
                'category_id' => $category->id,
                'concern' => $data['concern'],
                'override_reason' => $data['override_reason'] === '' ? null : $data['override_reason'],
            ]);

            $referral->categories()->sync($categoryIds);

            // Reload services so event recorder and timeline reflect actual service names
            $referral->load('services');

            $this->eventRecorder->referralSent($referral, $userId);

            // Audit logging is handled by AuditObserver::created() — no manual log needed.

            DB::afterCommit(function () use ($referral, $userId) {
                try {
                    $this->notifier->notifyCreated($referral, $userId);
                } catch (\Throwable $exception) {
                    Log::error('Referral notification failed after commit', ['referral_id' => $referral->id, 'exception' => $exception]);
                }
            });

            return $referral->load(['agency', 'category', 'caseFile', 'milestones']);
        });

        return $referral;
    }

    /**
     * Create a referral plus its uploaded case documents.
     *
     * Object-storage uploads happen BEFORE the database transaction: storage
     * writes cannot be rolled back, so holding row locks during upload only
     * lengthens lock hold time without adding atomicity. The referral row and
     * its case-document rows are committed together in one transaction. Any
     * failure after an upload — a SafeException, a case-number collision that
     * exhausted the retries, any query error — deletes the already-stored
     * objects before rethrowing, so a failed submit leaves nothing behind in
     * the bucket. A process killed between upload and commit can still orphan
     * an object; that residual is what `storage:cleanup-orphans` is for.
     *
     * @param  array<string, mixed>  $data  Validated referral attributes.
     * @param  array<int, UploadedFile>|UploadedFile|null  $files  Uploaded documents.
     *
     * @throws \Throwable
     */
    public function createReferralsWithDocuments(array $data, string $userId, array $files, StorageService $storage): array
    {
        $paths = [];
        $uploads = [];
        try {
            foreach ($data['agcy_ids'] as $index => $agencyId) {
                foreach ($files as $file) {
                    $result = $storage->store($file, 'case-documents/'.$data['case_id']);
                    if (! $result->success) {
                        throw new SafeException('REFERRAL_DOCUMENT_UPLOAD_FAILED', $result->error ?? 'Failed to store file.');
                    }
                    $paths[] = $result->path;
                    $uploads[$index][] = $result;
                }
            }

            return DB::transaction(function () use ($data, $userId, $uploads) {
                $referrals = [];
                foreach ($data['agcy_ids'] as $index => $agencyId) {
                    try {
                        $referral = $this->createReferral([...$data, 'agcy_id' => $agencyId], $userId);
                    } catch (ValidationException $exception) {
                        $errors = $exception->errors();
                        if (isset($errors['agcy_id'])) {
                            $errors["agcy_ids.$index"] = $errors['agcy_id'];
                            unset($errors['agcy_id']);
                        }
                        throw ValidationException::withMessages($errors);
                    }
                    foreach ($uploads[$index] ?? [] as $result) {
                        CaseDocument::create([
                            'file_name' => $result->originalName, 'file_path' => $result->path,
                            'file_type' => $result->type, 'size' => $result->size,
                            'case_id' => $referral->case_id, 'referral_id' => $referral->id,
                            'user_id' => $userId, 'category' => 'referral',
                        ]);
                    }
                    $referrals[] = $referral;
                }

                return $referrals;
            });
        } catch (\Throwable $exception) {
            foreach ($paths as $path) {
                $storage->delete($path);
            }
            throw $exception;
        }
    }

    public function createReferralWithDocuments(array $data, string $userId, array|UploadedFile|null $files, StorageService $storage): Referral
    {
        $files = is_array($files) ? $files : ($files instanceof UploadedFile ? [$files] : []);
        $storedPaths = [];
        $uploadResults = [];

        try {
            foreach ($files as $file) {
                $result = $storage->store($file, 'case-documents/'.$data['case_id']);

                if (! $result->success) {
                    throw new SafeException(
                        'REFERRAL_DOCUMENT_UPLOAD_FAILED',
                        $result->error ?? 'Failed to store file.',
                    );
                }

                $storedPaths[] = $result->path;
                $uploadResults[] = $result;
            }

            return DB::transaction(function () use ($data, $userId, $uploadResults) {
                $referral = $this->createReferral($data, $userId);

                foreach ($uploadResults as $result) {
                    CaseDocument::create([
                        'file_name' => $result->originalName,
                        'file_path' => $result->path,
                        'file_type' => $result->type,
                        'size' => $result->size,
                        'case_id' => $referral->case_id,
                        'referral_id' => $referral->id,
                        'user_id' => $userId,
                        'category' => 'referral',
                    ]);
                }

                return $referral;
            });
        } catch (\Throwable $e) {
            // Remove stored objects; no DB rows were committed. Widened from
            // SafeException: a QueryException or RuntimeException after a
            // successful upload used to escape with the objects still in the
            // bucket and nothing left pointing at them.
            foreach ($storedPaths as $path) {
                $storage->delete($path);
            }

            throw $e;
        }
    }

    public function getReferralStats(?string $userAgencyId = null, ?string $userRole = null, ?string $userId = null): array
    {
        $cacheKey = self::referralStatsCacheKey($userAgencyId, $userRole, $userId);

        return CacheHelper::safeRemember($cacheKey, 120, function () use ($userAgencyId, $userRole) {
            if ($userRole === UserRole::AGENCY->value && ! $userAgencyId) {
                return array_fill_keys(['total_referrals', 'pending', 'processing', 'for_compliance', 'completed', 'rejected'], 0);
            }

            $where = 'WHERE is_deleted = false';
            $bindings = [];

            // AGENCY: scoped to own agency referrals. ADMIN/CASE_MANAGER: all referrals.
            if ($userRole === UserRole::AGENCY->value && $userAgencyId) {
                $where .= ' AND agcy_id = ?';
                $bindings[] = $userAgencyId;
            }

            $counts = DB::selectOne("
                SELECT
                    COUNT(*) AS total,
                    COUNT(*) FILTER (WHERE status = 'PENDING') AS pending,
                    COUNT(*) FILTER (WHERE status = 'PROCESSING') AS processing,
                    COUNT(*) FILTER (WHERE status = 'FOR_COMPLIANCE') AS for_compliance,
                    COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed,
                    COUNT(*) FILTER (WHERE status = 'REJECTED') AS rejected
                FROM referrals
                {$where}
            ", $bindings);

            return [
                'total_referrals' => (int) $counts->total,
                'pending' => (int) $counts->pending,
                'processing' => (int) $counts->processing,
                'for_compliance' => (int) $counts->for_compliance,
                'completed' => (int) $counts->completed,
                'rejected' => (int) $counts->rejected,
            ];
        });
    }

    public function getReferrals(array $filters = [], ?string $userAgencyId = null, ?string $userRole = null, ?string $userId = null)
    {
        $relations = [
            'caseFile',
            'caseFile.ofwUser:id,avatar_url',
            'category',
            'categories',
            'agency',
            // Only the newest milestone is ever read: Referral::
            // getLatestUpdateAttribute() takes first(), which this accessor
            // appends for the "Latest Update" column. Eager-loading the whole
            // history hydrated every milestone of every row on the page.
            'milestones' => fn ($q) => $q->latest()->limit(1),
        ];

        // Sort keys map to an ORDER BY expression plus the joins that
        // expression needs. Joins replace the correlated scalar subqueries
        // that were evaluated once per row; they always carry select('referrals.*')
        // so the hydrated columns stay exactly what the un-joined query produced.
        // Every later column reference is qualified with `referrals.` because a
        // sort that joins `cases`/`clients` shares names (status, created_at, id).
        $sortMap = [
            'case_number' => ['expression' => 'cases.case_number', 'joins' => ['cases']],
            'client' => ['expression' => "CONCAT_WS(' ', cases.first_name, cases.last_name)", 'joins' => ['cases']],
            'category' => ['expression' => "COALESCE((SELECT STRING_AGG(sc.name, ', ' ORDER BY sc.name) FROM referral_case_category rc JOIN case_categories sc ON sc.id = rc.case_category_id WHERE rc.referral_id = referrals.id), case_categories.name)", 'joins' => ['case_categories']],
            'agency' => ['expression' => 'agencies.name', 'joins' => ['agencies']],
            'status' => ['expression' => 'referrals.status', 'joins' => []],
            'created_at' => ['expression' => 'referrals.created_at', 'joins' => []],
        ];
        $sort = $filters['sort'] ?? 'created_at';
        $sortSpec = $sortMap[$sort] ?? $sortMap['created_at'];
        $direction = strtolower($filters['direction'] ?? 'desc');
        $direction = in_array($direction, ['asc', 'desc'], true) ? $direction : 'desc';

        $query = Referral::with($relations)->select('referrals.*');

        $requiredJoins = $sortSpec['joins'];
        if (in_array('cases', $requiredJoins, true)) {
            $query->leftJoin('cases', 'cases.id', '=', 'referrals.case_id');
        }
        if (in_array('case_categories', $requiredJoins, true)) {
            $query->leftJoin('case_categories', 'case_categories.id', '=', 'referrals.category_id');
        }
        if (in_array('agencies', $requiredJoins, true)) {
            $query->leftJoin('agencies', 'agencies.id', '=', 'referrals.agcy_id');
        }

        $query
            ->orderByRaw($sortSpec['expression'].' '.$direction)
            // A unique, deterministic tie-breaker prevents rows moving between pages.
            ->orderBy('referrals.id', $direction);

        if ($userRole === UserRole::AGENCY->value) {
            if (! $userAgencyId) {
                $query->whereRaw('1 = 0');
            } else {
                $query->where('referrals.agcy_id', $userAgencyId);
            }
        }
        // ADMIN and CASE_MANAGER: no scoping — see all referrals.

        $statuses = MultiSelectFilter::ids($filters['status'] ?? null);
        if ($statuses !== []) {
            $query->whereIn('referrals.status', $statuses);
        }

        if (! empty($filters['case_id'])) {
            $query->where('referrals.case_id', $filters['case_id']);
        }

        $agencyIds = MultiSelectFilter::ids($filters['agcy_id'] ?? null);
        if ($agencyIds !== []) {
            $query->whereIn('referrals.agcy_id', $agencyIds);
        }

        $categoryIds = $filters['category_ids'] ?? [];
        if (! is_array($categoryIds) || empty($categoryIds)) {
            $categoryIds = ! empty($filters['category_id']) ? [$filters['category_id']] : [];
        }
        $categoryIds = array_values(array_filter($categoryIds));

        if (! empty($categoryIds)) {
            $query->where(function ($q) use ($categoryIds) {
                $q->whereHas('categories', fn ($categories) => $categories->whereIn('case_categories.id', $categoryIds))
                    ->orWhere(function ($legacy) use ($categoryIds) {
                        $legacy->whereDoesntHave('categories')->whereIn('referrals.category_id', $categoryIds);
                    });
            });
        }

        if (! empty($filters['age_min_days']) && is_numeric($filters['age_min_days'])) {
            $query->where('referrals.created_at', '<=', now()->subDays((int) $filters['age_min_days'])->endOfDay());
        }

        if (! empty($filters['age_max_days']) && is_numeric($filters['age_max_days'])) {
            $query->where('referrals.created_at', '>=', now()->subDays((int) $filters['age_max_days'])->startOfDay());
        }

        if (! empty($filters['date_from'])) {
            $query->where('referrals.created_at', '>=', ReportCalendar::localDayBounds($filters['date_from'])[0]);
        }
        if (! empty($filters['date_to'])) {
            $query->where('referrals.created_at', '<', ReportCalendar::localDayBounds($filters['date_to'])[1]);
        }

        if (! empty($filters['search'])) {
            $search = $filters['search'];
            $query->where(function ($q) use ($search) {
                $q->whereRaw('referrals.id::text ILIKE ?', ["%{$search}%"])
                    ->orWhereHas('services', fn ($sq) => $sq->where('name', 'ilike', "%{$search}%"))
                    ->orWhereHas('caseFile', function ($q) use ($search) {
                        $q->where('case_number', 'ilike', "%{$search}%");
                    })
                    ->orWhereHas('agency', function ($q) use ($search) {
                        $q->where('name', 'ilike', "%{$search}%");
                    })
                    ->orWhereHas('caseFile', function ($q) use ($search) {
                        $q->where('first_name', 'ilike', "%{$search}%")
                            ->orWhere('last_name', 'ilike', "%{$search}%")
                            ->orWhere('middle_name', 'ilike', "%{$search}%");
                    });
            });
        }

        $perPage = min(max((int) ($filters['per_page'] ?? 15), 10), 100);

        return $query->paginate($perPage)->withQueryString()->through(
            fn (Referral $referral) => $referral->append('latest_update')->setAttribute('case_identity', $referral->caseIdentity()),
        );
    }

    public function getReferral(string $id): Referral
    {
        $relations = [
            'services',
            'serviceRequirements.service',
            'caseFile',
            'caseFile.ofwUser:id,avatar_url',
            'caseFile.user',
            'category',
            'categories',
            'agency',
            'milestones.user',
            'attachments.user',
            'comments.user',
            'comments.replies.user',
            'documents.user',
            'clientRequests' => fn ($q) => $q
                ->where('is_deleted', false)
                ->with([
                    'items:id,request_id,label,sort_order',
                    'creator:id,name,role',
                    'messages' => fn ($messages) => $messages
                        ->where('is_deleted', false)
                        ->with(['user:id,name,role,avatar_url', 'attachments'])
                        ->orderBy('created_at'),
                    'accessLinks:id,request_id,expires_at,revoked_at,first_used_at,last_used_at,use_count',
                    'milestone:id,refr_id,client_request_id,title,description,created_at',
                ])
                ->latest(),
        ];

        $referral = Referral::with($relations)->findOrFail($id);
        $referral->caseFile?->makeHidden(['client_id']);

        return $referral;
    }

    /**
     * Get all other referrals on the same case (excluding the current one).
     * Shows which agencies are involved in supporting this case.
     */
    public function getRelatedReferrals(Referral $referral, ?User $actor = null): Collection
    {
        $relatedReferrals = Referral::where('case_id', $referral->case_id)
            ->where('id', '!=', $referral->id)
            ->with([
                'agency',
                'services',
                'milestones' => fn ($q) => $q->latest()->limit(1),
                'serviceRequirements.service',
            ])
            ->orderBy('created_at', 'asc')
            ->get();

        $unreadCounts = $actor !== null
            ? $this->messageService->unreadCountsByReferral($relatedReferrals->pluck('id')->all(), $actor)
            : [];

        foreach ($relatedReferrals as $item) {
            if ($actor === null || (! $actor->isAdmin() && ! $actor->isCaseManager() && $actor->agcy_id !== $item->agcy_id)) {
                $item->setVisible([
                    'id', 'case_id', 'agcy_id', 'status', 'created_at', 'updated_at', 'required_services',
                    'agency', 'services', 'can_message', 'unread_count',
                ]);
                $item->setRelation('milestones', collect());
                $item->setRelation('serviceRequirements', collect());
                $item->agency?->setVisible(['id', 'name']);
                foreach ($item->services as $service) {
                    $service->setVisible(['id', 'name']);
                }
            }
            $canMessage = $actor !== null && $this->messageService->canAccessThread($item, $actor);
            $item->setAttribute('can_message', $canMessage);
            $item->setAttribute('unread_count', $canMessage ? ($unreadCounts[$item->id] ?? 0) : 0);
        }

        return $relatedReferrals;
    }

    /**
     * Return the staff-facing request inbox without exposing client-link secrets
     * or Eloquent's unbounded model serialization.
     */
    public function getClientRequestHistory(Referral $referral): array
    {
        return $referral->clientRequests->map(function (ReferralClientRequest $request): array {
            return [
                'id' => $request->id,
                'referral_id' => $request->referral_id,
                'type' => $request->type,
                'title' => $request->title,
                'instructions' => $request->instructions,
                'status' => $request->status,
                'due_at' => $request->due_at?->toISOString(),
                'created_at' => $request->created_at?->toISOString(),
                'updated_at' => $request->updated_at?->toISOString(),
                'creator' => $request->creator ? [
                    'id' => $request->creator->id,
                    'name' => $request->creator->name,
                    'role' => $request->creator->role,
                ] : null,
                'items' => $request->items->map(fn ($item) => [
                    'id' => $item->id,
                    'label' => $item->label,
                    'sort_order' => $item->sort_order,
                ])->values()->all(),
                'messages' => $request->messages->map(fn ($message) => [
                    'id' => $message->id,
                    'body' => $message->body,
                    'sender_kind' => $message->sender_kind,
                    'kind' => $message->kind,
                    'created_at' => $message->created_at?->toISOString(),
                    'user' => $message->user ? [
                        'id' => $message->user->id,
                        'name' => $message->user->name,
                        'role' => $message->user->role,
                    ] : null,
                    'sender_avatar_url' => in_array($message->sender_kind, [ReferralClientMessage::SENDER_AGENCY_USER, ReferralClientMessage::SENDER_CLIENT_USER], true)
                        ? $message->user?->avatar_url
                        : null,
                    'attachments' => $message->attachments
                        ->map(fn ($attachment) => [
                            'id' => $attachment->id,
                            'file_name' => $attachment->file_name,
                            'file_type' => $attachment->file_type,
                            'size' => $attachment->size,
                            'request_item_id' => $attachment->request_item_id,
                            'review_status' => $attachment->review_status,
                            'visibility' => $attachment->visibility,
                            'created_at' => $attachment->created_at?->toISOString(),
                        ])
                        ->values()
                        ->all(),
                ])->values()->all(),
                'access_links' => $request->accessLinks->map(function ($link): array {
                    $usable = $link->revoked_at === null && $link->expires_at?->isFuture() === true;

                    return [
                        'id' => $link->id,
                        'status' => $link->revoked_at !== null ? 'REVOKED' : ($usable ? 'ACTIVE' : 'EXPIRED'),
                        'expires_at' => $link->expires_at?->toISOString(),
                        'revoked_at' => $link->revoked_at?->toISOString(),
                        'first_used_at' => $link->first_used_at?->toISOString(),
                        'last_used_at' => $link->last_used_at?->toISOString(),
                        'use_count' => (int) $link->use_count,
                    ];
                })->values()->all(),
                'milestone' => $request->milestone ? [
                    'id' => $request->milestone->id,
                    'title' => $request->milestone->title,
                    'description' => $request->milestone->description,
                    'created_at' => $request->milestone->created_at?->toISOString(),
                ] : null,
            ];
        })->values()->all();
    }

    public function getClientRequestPermissions(Referral $referral, User $actor): array
    {
        $receivingAgency = $actor->isAgency()
            && $actor->is_active
            && $actor->agcy_id === $referral->agcy_id;
        $oversight = $actor->isAdmin();
        $writesAllowed = $receivingAgency && $this->clientRequestService->isClientFacingWriteAllowed($referral);

        return [
            'canCreate' => $writesAllowed,
            'canReply' => $writesAllowed,
            'canTransition' => $writesAllowed,
            'canRevokeAccess' => $receivingAgency || $oversight,
        ];
    }

    public function getServiceRequirements(string $agencyId): array
    {
        $agency = Agency::with('services.requirements')->find($agencyId);

        if (! $agency) {
            return [];
        }

        return $agency->services->map(function ($service) {
            return [
                'id' => $service->id,
                'title' => $service->name,
                'requiredDocuments' => $service->requirements->pluck('name')->toArray(),
            ];
        })->toArray();
    }

    public function addService(Referral $referral, string $serviceId, string $userId, ?string $reason = null): Referral
    {
        return DB::transaction(function () use ($referral, $serviceId, $userId, $reason) {
            $referral = Referral::whereKey($referral->getKey())->lockForUpdate()->firstOrFail();

            if ($referral->status === 'COMPLETED') {
                throw new \InvalidArgumentException('Cannot modify services on a completed referral.');
            }
            if ($referral->status === 'REJECTED') {
                throw new \InvalidArgumentException('Cannot modify services on a terminal referral.');
            }

            $service = Service::where('id', $serviceId)
                ->where('agcy_id', $referral->agcy_id)
                ->firstOrFail();

            $existing = DB::table('referral_services')->where('referral_id', $referral->id)->where('service_id', $service->id)->lockForUpdate()->first();
            $alreadyAttached = $existing !== null;
            $restoring = $existing?->removed_at !== null;
            if ($restoring) {
                $actor = User::findOrFail($userId);
                abort_unless(($actor->isAdmin() || $actor->isCaseManager()) && filled($reason), 403);
            }

            if ($restoring) {
                DB::table('referral_services')->where('referral_id', $referral->id)->where('service_id', $service->id)->update([
                    'status' => 'PENDING', 'started_at' => null, 'completed_at' => null,
                    'removed_at' => null, 'removed_by' => null, 'removal_reason' => null,
                    'updated_by' => $userId, 'updated_at' => now(),
                ]);
                $alreadyAttached = false;
            } else {
                $referral->services()->syncWithoutDetaching([$service->id => ['status' => 'PENDING', 'updated_by' => $userId]]);
            }

            // Copy global service requirements to per-referral requirements
            $this->copyServiceRequirements($referral, $service);

            $this->syncRequiredServicesText($referral);

            if (! $alreadyAttached) {
                $actorName = User::whereKey($userId)->value('name');

                $milestone = Milestone::create([
                    'title' => ($restoring ? 'Service restored: ' : 'Service assigned: ').$service->name,
                    'description' => $restoring ? $reason : ($actorName !== null ? "Added by {$actorName}" : null),
                    'refr_id' => $referral->id,
                    'service_id' => $service->id,
                    'occurred_at' => now(),
                    'user_id' => $userId,
                ]);

                $this->eventRecorder->milestoneAdded($referral, $milestone, $userId, ['service_id' => $service->id, 'service_name' => $service->name, 'service_status' => 'PENDING']);
            }

            return $referral->load('services');
        });
    }

    /**
     * Copy global ServiceRequirement records to ReferralServiceRequirement for a specific service on a referral.
     * This creates a snapshot that the agency can customize without affecting the global template.
     */
    private function copyServiceRequirements(Referral $referral, Service $service): void
    {
        // Check if requirements already exist for this service on this referral
        $existingCount = ReferralServiceRequirement::where('referral_id', $referral->id)
            ->where('service_id', $service->id)
            ->count();

        if ($existingCount > 0) {
            return; // Requirements already copied
        }

        $globalRequirements = $service->requirements()->get();

        foreach ($globalRequirements as $index => $globalReq) {
            ReferralServiceRequirement::create([
                'referral_id' => $referral->id,
                'service_id' => $service->id,
                'name' => $globalReq->name,
                'description' => $globalReq->description,
                'is_required' => $globalReq->is_required,
                'sort_order' => $globalReq->sort_order ?? $index,
            ]);
        }
    }

    public function updateServiceStatus(Referral $referral, string $serviceId, ?string $status, string $userId, string $expectedUpdatedAt, ?string $reason = null, ?string $title = null, ?\DateTimeInterface $occurredAt = null): Referral
    {
        return DB::transaction(function () use ($referral, $serviceId, $status, $userId, $expectedUpdatedAt, $reason, $title) {
            $referral = Referral::whereKey($referral->getKey())->lockForUpdate()->firstOrFail();
            $actor = User::findOrFail($userId);
            abort_unless($actor->is_active && ($actor->isAdmin() || $actor->isCaseManager() || ($actor->isAgency() && $actor->agcy_id === $referral->agcy_id)), 403);
            if (! in_array($referral->status, ['PROCESSING', 'FOR_COMPLIANCE'], true)) {
                throw new \InvalidArgumentException('Service status cannot change for this referral status.');
            }
            $service = Service::whereKey($serviceId)->where('agcy_id', $referral->agcy_id)->firstOrFail();
            $pivot = DB::table('referral_services')->where('referral_id', $referral->id)->where('service_id', $service->id)->lockForUpdate()->first();
            if (! $pivot || $pivot->removed_at !== null) {
                throw (new ModelNotFoundException)->setModel(Service::class, [$serviceId]);
            }
            if ($pivot->updated_at && ! now()->parse($expectedUpdatedAt)->equalTo(now()->parse($pivot->updated_at))) {
                throw new \InvalidArgumentException('This service was updated by someone else. Refresh and try again.');
            }
            $status = filled($status) ? $status : null;
            if ($status === null && blank($title)) {
                throw new \InvalidArgumentException('Add a milestone title or choose a new status.');
            }
            // Choosing the status the service already has is not a status change;
            // with nothing else to say there is nothing to record.
            $statusChanged = $status !== null && $pivot->status !== $status;
            if (! $statusChanged && blank($title)) {
                return $referral->load('services');
            }
            if ($statusChanged) {
                $allowed = [
                    'ASSIGNED' => ['PROCESSING', 'REJECTED'],
                    'PENDING' => ['PROCESSING', 'REJECTED'],
                    'PROCESSING' => ['FOR_COMPLIANCE', 'COMPLETED', 'REJECTED'],
                    'FOR_COMPLIANCE' => ['PROCESSING', 'COMPLETED', 'REJECTED'],
                    'COMPLETED' => [],
                    'REJECTED' => [],
                ];
                if (! in_array($status, $allowed[$pivot->status] ?? [], true)) {
                    throw new \InvalidArgumentException('Invalid service status transition.');
                }
                if (in_array($status, ['FOR_COMPLIANCE', 'REJECTED'], true) && blank($reason)) {
                    throw new \InvalidArgumentException('A reason is required for this service status.');
                }
            }
            $now = now();
            if ($statusChanged) {
                DB::table('referral_services')->where('referral_id', $referral->id)->where('service_id', $service->id)->update([
                    'status' => $status,
                    'started_at' => $status === 'PROCESSING' && ! $pivot->started_at ? $now : $pivot->started_at,
                    'completed_at' => $status === 'COMPLETED' ? $now : null,
                    'updated_by' => $userId,
                    'updated_at' => $now,
                ]);
            }
            $generatedTitle = ! $statusChanged ? null : match ($status) {
                'PROCESSING' => "Service processing: {$service->name}",
                'COMPLETED' => "Service completed: {$service->name}",
                'FOR_COMPLIANCE' => "Service needs compliance: {$service->name}",
                'REJECTED' => "Service rejected: {$service->name}",
            };
            $milestone = Milestone::create([
                'title' => filled($title) ? $title : ($generatedTitle ?? "Update: {$service->name}"), 'description' => $reason,
                'refr_id' => $referral->id, 'service_id' => $service->id,
                'occurred_at' => $occurredAt ?? $now, 'user_id' => $userId,
            ]);
            $this->eventRecorder->milestoneAdded($referral, $milestone, $userId, ['service_id' => $service->id, 'service_name' => $service->name, 'service_status' => $status ?? $pivot->status]);
            if ($statusChanged) {
                AuditLogger::log(AuditAction::UPDATE)->byId($userId)->forEntity($referral, $referral->agency?->name)->module(AuditModule::REFERRAL)->context(['service_id' => $service->id, 'status' => $pivot->status], ['service_id' => $service->id, 'status' => $status, 'reason' => $reason])->write();
            }

            return $referral->load('services');
        });
    }

    public function removeService(Referral $referral, string $serviceId, string $userId, string $reason): Referral
    {
        return DB::transaction(function () use ($referral, $serviceId, $userId, $reason) {
            $referral = Referral::whereKey($referral->getKey())->lockForUpdate()->firstOrFail();
            $actor = User::findOrFail($userId);
            abort_unless($actor->is_active && ($actor->isAdmin() || $actor->isCaseManager()) && filled($reason), 403);
            if ($referral->status === 'COMPLETED') {
                throw new \InvalidArgumentException('Cannot modify services on a completed referral.');
            }
            if ($referral->status === 'REJECTED') {
                throw new \InvalidArgumentException('Cannot modify services on a terminal referral.');
            }
            $pivot = DB::table('referral_services')->where('referral_id', $referral->id)->where('service_id', $serviceId)->lockForUpdate()->first();
            if (! $pivot || $pivot->removed_at !== null) {
                throw (new ModelNotFoundException)->setModel(Service::class, [$serviceId]);
            }
            DB::table('referral_services')->where('referral_id', $referral->id)->where('service_id', $serviceId)->update([
                'removed_at' => now(), 'removed_by' => $userId, 'removal_reason' => $reason,
                'updated_by' => $userId, 'updated_at' => now(),
            ]);
            $service = Service::findOrFail($serviceId);
            $milestone = Milestone::create([
                'title' => "Service removed: {$service->name}", 'description' => $reason,
                'refr_id' => $referral->id, 'service_id' => $serviceId,
                'occurred_at' => now(), 'user_id' => $userId,
            ]);
            $this->eventRecorder->milestoneAdded($referral, $milestone, $userId, ['service_id' => $serviceId, 'service_name' => $service->name, 'service_status' => 'REMOVED']);
            $this->syncRequiredServicesText($referral);

            return $referral->load('services');
        });
    }

    /**
     * Recompute the legacy `required_services` text from the pivot so all
     * downstream readers (notifications, emails, reports, exports, PDFs)
     * stay consistent after any service mutation.
     */
    private function syncRequiredServicesText(Referral $referral): void
    {
        $names = $referral->services()->wherePivotNull('removed_at')->orderBy('name')->pluck('name');
        $referral->forceFill(['required_services' => $names->implode(', ')])->save();
    }

    public function addRequirement(Referral $referral, string $serviceId, array $data): ReferralServiceRequirement
    {
        // Verify the service is attached to this referral
        if (! $referral->services()->where('service_id', $serviceId)->wherePivotNull('removed_at')->exists()) {
            throw new \InvalidArgumentException('Service is not attached to this referral.');
        }

        // Verify the service belongs to the same agency
        $service = Service::where('id', $serviceId)
            ->where('agcy_id', $referral->agcy_id)
            ->firstOrFail();

        // Get the next sort order
        $maxSortOrder = ReferralServiceRequirement::where('referral_id', $referral->id)
            ->where('service_id', $serviceId)
            ->max('sort_order');

        $requirement = ReferralServiceRequirement::create([
            'referral_id' => $referral->id,
            'service_id' => $serviceId,
            'name' => $data['name'],
            'description' => $data['description'] ?? null,
            'is_required' => $data['is_required'] ?? true,
            'sort_order' => ($maxSortOrder ?? -1) + 1,
        ]);

        // Purposeful audit entry: the observer only records a generic CREATE.
        AuditLogger::addRequirement()
            ->byId(auth()->id())
            ->forEntity($referral, $referral->agency?->name)
            ->module(AuditModule::REFERRAL_SERVICE_REQUIREMENT)
            ->context(null, ['service_id' => $serviceId, 'requirement_name' => $requirement->name])
            ->write();

        return $requirement;
    }

    public function updateRequirement(Referral $referral, string $serviceId, string $requirementId, array $data): ReferralServiceRequirement
    {
        if (! $referral->services()->where('services.id', $serviceId)->wherePivotNull('removed_at')->exists()) {
            throw new \InvalidArgumentException('Service is not active on this referral.');
        }

        $requirement = ReferralServiceRequirement::where('id', $requirementId)
            ->where('referral_id', $referral->id)
            ->where('service_id', $serviceId)
            ->firstOrFail();

        $requirement->update(array_intersect_key($data, array_flip([
            'name', 'description', 'is_required',
        ])));

        $requirement = $requirement->fresh();

        // Purposeful audit entry: the observer only records a generic UPDATE.
        AuditLogger::updateRequirement()
            ->byId(auth()->id())
            ->forEntity($referral, $referral->agency?->name)
            ->module(AuditModule::REFERRAL_SERVICE_REQUIREMENT)
            ->context(null, ['service_id' => $serviceId, 'requirement_name' => $requirement?->name])
            ->write();

        return $requirement;
    }

    public function deleteRequirement(Referral $referral, string $serviceId, string $requirementId): void
    {
        if (! $referral->services()->where('services.id', $serviceId)->wherePivotNull('removed_at')->exists()) {
            throw new \InvalidArgumentException('Service is not active on this referral.');
        }

        $requirement = ReferralServiceRequirement::where('id', $requirementId)
            ->where('referral_id', $referral->id)
            ->where('service_id', $serviceId)
            ->firstOrFail();

        $requirementName = $requirement->name;

        $requirement->delete();

        // Purposeful audit entry: the observer only records a generic DELETE.
        AuditLogger::removeRequirement()
            ->byId(auth()->id())
            ->forEntity($referral, $referral->agency?->name)
            ->module(AuditModule::REFERRAL_SERVICE_REQUIREMENT)
            ->context(['service_id' => $serviceId, 'requirement_name' => $requirementName], null)
            ->write();
    }

    /**
     * Soft-delete a referral. CascadeSoftDeletes flags the milestones,
     * comments, attachments, client requests and service requirements too,
     * and AuditObserver::deleted() writes the audit entry.
     *
     * Completed referrals are part of the delivered-service record and can
     * only leave the case via rejection/withdrawal semantics, not deletion.
     */
    public function deleteReferral(Referral $referral): void
    {
        DB::transaction(function () use ($referral) {
            $referral = Referral::whereKey($referral->getKey())->lockForUpdate()->firstOrFail();

            if ($referral->status === 'COMPLETED') {
                throw new \InvalidArgumentException('A completed referral cannot be deleted.');
            }

            $referral->delete();
        });
    }

    public function updateStatus(string $id, string $status, ?string $decision, ?string $decisionComment, string $userId, ?string $rejectionReason = null): Referral
    {
        $changed = false;

        $referral = DB::transaction(function () use ($id, $status, $decision, $decisionComment, $userId, $rejectionReason, &$changed) {
            // Row lock serializes concurrent updates so a second duplicate
            // request observes the new status and short-circuits below.
            $referral = Referral::whereKey($id)->lockForUpdate()->firstOrFail();
            $oldStatus = $referral->status;

            if ($status === 'COMPLETED' && DB::table('referral_services')->where('referral_id', $referral->id)->whereNull('removed_at')->where('status', '!=', 'COMPLETED')->lockForUpdate()->exists()) {
                throw new \InvalidArgumentException('All assigned services must be completed first.');
            }

            $this->statusMachine->assertAllowedTransition($oldStatus, $status);

            // New rejections must carry a reason (mirrors the request rule so
            // direct service callers cannot bypass it); idempotent
            // REJECTED→REJECTED no-ops keep whatever reason is stored.
            if ($status === 'REJECTED' && $oldStatus !== 'REJECTED') {
                $effectiveReason = $rejectionReason ?? $referral->rejection_reason;

                if ($effectiveReason === null) {
                    throw new \InvalidArgumentException('A rejection reason is required to reject a referral.');
                }

                $effectiveComment = $decisionComment ?? $referral->decision_comment;

                if ($effectiveReason === 'OTHER' && mb_strlen(trim((string) $effectiveComment)) < 10) {
                    throw new \InvalidArgumentException('A decision comment of at least 10 characters is required when the rejection reason is Other.');
                }
            }

            $referral->update([
                'status' => $status,
                'decision' => $decision ?? $referral->decision,
                'decision_comment' => $decisionComment ?? $referral->decision_comment,
                // Preserve the stored reason when the caller sends none; a
                // stale reason must never survive a move out of REJECTED.
                'rejection_reason' => $status === 'REJECTED'
                    ? ($rejectionReason ?? $referral->rejection_reason)
                    : null,
            ]);
            // Audit logging is handled by AuditObserver::updated() — no manual log needed.

            // Idempotency guard: a duplicate request for the current status is a
            // no-op so it never re-fires notifications or events.
            if ($oldStatus === $status) {
                return $referral->fresh(['agency', 'caseFile', 'milestones']);
            }

            $changed = true;

            // Purposeful audit entry for the transition (the observer only
            // records a generic UPDATE). PROCESSING is "accept" on first
            // engagement and "resume" when coming back from FOR_COMPLIANCE.
            $audit = match (true) {
                $status === 'PROCESSING' && $oldStatus === 'FOR_COMPLIANCE' => AuditLogger::resume(),
                $status === 'PROCESSING' => AuditLogger::acceptReferral(),
                $status === 'FOR_COMPLIANCE' => AuditLogger::requestCompliance(),
                $status === 'COMPLETED' => AuditLogger::completeReferral(),
                $status === 'REJECTED' => AuditLogger::log(AuditAction::REJECT),
                default => AuditLogger::resume(),
            };

            $newContext = ['status' => $status];

            if ($status === 'REJECTED') {
                $newContext['rejection_reason'] = $rejectionReason;
            }

            $audit->byId($userId)
                ->forEntity($referral, $referral->agency?->name)
                ->module(AuditModule::REFERRAL)
                ->context(['status' => $oldStatus], $newContext)
                ->write();

            $this->eventRecorder->referralStatusChanged($referral, $oldStatus, $status, $userId);

            $this->notifier->notifyStatusChanged($referral, $oldStatus, $status, $userId, $rejectionReason);

            // Dispatch ReferralCompleted event for feedback request
            if ($status === 'COMPLETED' && $oldStatus !== 'COMPLETED') {
                event(new ReferralCompleted($referral->fresh()));
            }

            return $referral->fresh(['agency', 'caseFile', 'milestones']);
        });

        return $referral;
    }

    public function addMilestone(string $referralId, string $title, ?string $description, string $userId, ?array $requirements = null, ?string $serviceId = null, ?\DateTimeInterface $occurredAt = null): Milestone
    {
        $milestone = DB::transaction(function () use ($referralId, $title, $description, $userId, $requirements, $serviceId, $occurredAt) {
            $referral = Referral::whereKey($referralId)->lockForUpdate()->firstOrFail();

            if ($referral->status === 'COMPLETED') {
                throw new \InvalidArgumentException('Cannot add milestones to a completed referral.');
            }

            if ($serviceId !== null && ! $referral->services()->where('services.id', $serviceId)->wherePivotNull('removed_at')->exists()) {
                throw new \InvalidArgumentException('Service is not active on this referral.');
            }

            $milestone = Milestone::create([
                'title' => $title,
                'description' => $description,
                'requirements' => $requirements,
                'refr_id' => $referralId,
                'service_id' => $serviceId,
                'occurred_at' => $occurredAt ?? now(),
                'user_id' => $userId,
            ]);

            $service = $serviceId ? Service::find($serviceId) : null;
            $this->eventRecorder->milestoneAdded($referral, $milestone, $userId, $service ? [
                'service_id' => $service->id,
                'service_name' => $service->name,
                'service_status' => $referral->services()->where('services.id', $service->id)->first()?->pivot?->status,
            ] : []);

            // Audit logging is handled by AuditObserver::created() — no manual log needed.

            $this->notifier->notifyMilestone($referral, $milestone, $title, $userId);

            return $milestone->load('user');
        });

        return $milestone;
    }

    /**
     * The single source of truth for overdue referrals. Keep authorization and
     * inactivity semantics here so every consumer gets the same result.
     */
    public function overdueReferralsQuery(
        string $userRole,
        ?string $userId,
        ?string $userAgencyId,
        int $overdueDays = 7,
    ): Builder {
        $query = Referral::query()
            ->whereNotIn('status', ['COMPLETED', 'REJECTED'])
            ->whereRaw('EXTRACT(EPOCH FROM (NOW() - GREATEST(
                (SELECT MAX(created_at) FROM milestones WHERE refr_id = referrals.id AND is_deleted = false AND deleted_at IS NULL),
                referrals.updated_at, referrals.created_at
            ))) / 86400 > ?', [$overdueDays]);

        match ($userRole) {
            UserRole::ADMIN->value => null,
            UserRole::CASE_MANAGER->value => $userId
                ? $query->whereIn('case_id', CaseFile::where('user_id', $userId)->select('id'))
                : $query->whereRaw('1 = 0'),
            UserRole::AGENCY->value => $userAgencyId
                ? $query->where('agcy_id', $userAgencyId)
                : $query->whereRaw('1 = 0'),
            default => $query->whereRaw('1 = 0'),
        };

        return $query;
    }

    public function getOverdueReferrals(int $overdueDays = 7, ?string $userAgencyId = null, ?string $userRole = null)
    {
        $query = $this->overdueReferralsQuery(
            userRole: $userRole ?? UserRole::ADMIN->value,
            userId: null,
            userAgencyId: $userAgencyId,
            overdueDays: $overdueDays,
        )->with([
            'caseFile',
            'agency.users' => fn ($q) => $q->where('role', UserRole::AGENCY->value)->where('is_active', true),
        ]);

        return $query->orderBy('created_at')->paginate(15);
    }

    public function getOverdueReferralsForReminders(
        string $userRole,
        ?string $userId,
        ?string $userAgencyId,
        int $overdueDays,
        array $filters = [],
        array $referralIds = [],
    ) {
        $query = $this->overdueReferralsQuery($userRole, $userId, $userAgencyId, $overdueDays)
            ->with([
                'caseFile',
                'agency.users' => fn ($q) => $q->where('role', UserRole::AGENCY->value)->where('is_active', true),
            ]);

        $this->applyOverdueFilters($query, $filters);

        if ($referralIds !== []) {
            $query->whereIn('id', $referralIds);
        }

        return $query->get();
    }

    private function applyOverdueFilters(Builder $query, array $filters): void
    {
        $statusFilter = $filters['status_filter'] ?? 'all';
        if ($statusFilter !== 'all') {
            $query->where('status', strtoupper($statusFilter));
        }
    }

    /**
     * Get overdue referrals for the unified dashboard — used by all roles.
     *
     * Uses latest live milestone creation, referral update, and referral creation as activity timestamps.
     * Returns enriched data with severity bands, compliance progress, and aggregate stats.
     */
    public function getOverdueReferralsDashboard(
        string $userRole,
        ?string $userId,
        ?string $userAgencyId,
        int $overdueDays = 7,
        array $filters = [],
    ): array {
        $query = $this->overdueReferralsQuery($userRole, $userId, $userAgencyId, $overdueDays)->with([
            'caseFile:id,case_number,first_name,middle_name,last_name,suffix',
            'caseFile.user:id,name',
            'agency:id,name',
            'milestones' => fn ($q) => $q->where('is_deleted', false)->whereNull('deleted_at')->latest()->limit(1),
        ]);

        // Status filter
        $statusFilter = $filters['status_filter'] ?? 'all';
        if ($statusFilter !== 'all') {
            $query->where('status', strtoupper($statusFilter));
        }

        // Sort — joins instead of correlated per-row subqueries so the
        // planner scans the joined tables once rather than once per row.
        // Filter deleted milestones explicitly because DB::table bypasses model scopes.
        $sortBy = $filters['sort_by'] ?? 'most_stale';
        $latestMilestones = fn (): \Illuminate\Database\Query\Builder => DB::table('milestones')
            ->where('is_deleted', false)
            ->whereNull('deleted_at')
            ->select('refr_id')
            ->selectRaw('MAX(created_at) AS max_created_at')
            ->groupBy('refr_id');
        $query->select('referrals.*');
        if ($sortBy === 'client_name') {
            $query
                ->leftJoin('cases', 'cases.id', '=', 'referrals.case_id')
                ->orderByRaw("CONCAT(cases.first_name, ' ', cases.last_name) DESC");
        } elseif ($sortBy === 'status') {
            $query->orderBy('referrals.status', 'asc');
        } else {
            $query
                ->leftJoinSub(
                    $latestMilestones(),
                    'latest_milestones',
                    'latest_milestones.refr_id',
                    '=',
                    'referrals.id'
                )
                ->orderByRaw('EXTRACT(EPOCH FROM (NOW() - GREATEST(COALESCE(latest_milestones.max_created_at, referrals.created_at), referrals.updated_at, referrals.created_at))) DESC');
        }

        // Stats and pagination share the same scoping and filters, but NOT the
        // sort branch's joins. Cloning $query meant the stats COUNT(*) ran over
        // whatever tables the chosen sort happened to join (cases + clients for
        // client_name), so a referral whose case row was soft-deleted would be
        // counted only under some sorts — the KPI and the table below it
        // disagreeing on the same page. This rebuilds the base and re-applies
        // only the filters.
        $statsBase = $this->overdueReferralsQuery($userRole, $userId, $userAgencyId, $overdueDays);
        if ($statusFilter !== 'all') {
            $statsBase->where('status', strtoupper($statusFilter));
        }

        // Stats must not be limited to the current page, so they run as one
        // conditional-aggregate query instead of hydrating every matching row.
        $statsRow = $statsBase->toBase()->select([
            DB::raw('COUNT(*) AS total'),
            DB::raw("COUNT(*) FILTER (WHERE referrals.status = 'PENDING') AS pending_count"),
            DB::raw("COUNT(*) FILTER (WHERE referrals.status = 'PROCESSING') AS processing_count"),
            DB::raw("COUNT(*) FILTER (WHERE referrals.status = 'FOR_COMPLIANCE') AS for_compliance_count"),
            DB::raw('COUNT(*) FILTER (WHERE EXTRACT(EPOCH FROM (NOW() - GREATEST(COALESCE(latest_activity.max_created_at, referrals.created_at), referrals.updated_at, referrals.created_at))) / 86400 < 15) AS mild_count'),
            DB::raw('COUNT(*) FILTER (WHERE EXTRACT(EPOCH FROM (NOW() - GREATEST(COALESCE(latest_activity.max_created_at, referrals.created_at), referrals.updated_at, referrals.created_at))) / 86400 >= 15 AND EXTRACT(EPOCH FROM (NOW() - GREATEST(COALESCE(latest_activity.max_created_at, referrals.created_at), referrals.updated_at, referrals.created_at))) / 86400 < 30) AS moderate_count'),
            DB::raw('COUNT(*) FILTER (WHERE EXTRACT(EPOCH FROM (NOW() - GREATEST(COALESCE(latest_activity.max_created_at, referrals.created_at), referrals.updated_at, referrals.created_at))) / 86400 >= 30) AS severe_count'),
        ])
            ->leftJoinSub(
                $latestMilestones(),
                'latest_activity',
                'latest_activity.refr_id',
                '=',
                'referrals.id'
            )
            ->first();
        $perPage = max(1, min((int) ($filters['per_page'] ?? 15), 100));
        $referrals = $query->paginate($perPage);

        // Transform each referral to enrich with computed attributes
        $now = now();
        $transformed = $referrals->getCollection()->map(function (Referral $referral) use ($now) {
            $latestMilestone = $referral->milestones->first();
            $milestoneActivity = $latestMilestone?->created_at ?? $referral->created_at;
            $statusActivity = $referral->updated_at ?? $referral->created_at;
            $lastActivityDate = $milestoneActivity->greaterThan($statusActivity) ? $milestoneActivity : $statusActivity;
            $daysSinceLastActivity = (int) $lastActivityDate->diffInDays($now);

            // Last activity description
            if ($latestMilestone && $lastActivityDate->equalTo($latestMilestone->created_at)) {
                $lastActivityDesc = 'Milestone: '.$latestMilestone->title.' — '.$daysSinceLastActivity.'d ago';
            } elseif ($referral->updated_at && $referral->updated_at->ne($referral->created_at)) {
                $lastActivityDesc = 'Status update — '.$daysSinceLastActivity.'d ago';
            } else {
                $lastActivityDesc = 'No activity yet';
            }

            // Severity
            $severity = match (true) {
                $daysSinceLastActivity >= 30 => 'severe',
                $daysSinceLastActivity >= 15 => 'moderate',
                default => 'mild',
            };

            return [
                'id' => $referral->id,
                'case_number' => $referral->caseFile?->case_number,
                'client_name' => trim(($referral->caseFile?->first_name ?? '').' '.($referral->caseFile?->last_name ?? '')) ?: 'N/A',
                'required_services' => $referral->relationLoaded('services')
                    ? $referral->services->whereNull('pivot.removed_at')->pluck('name')->implode(', ')
                    : $referral->required_services,
                'status' => $referral->status,
                'agency_name' => $referral->agency?->name ?? 'N/A',
                'days_since_last_activity' => $daysSinceLastActivity,
                'severity' => $severity,
                'last_activity_description' => $lastActivityDesc,
                'last_activity_date' => $lastActivityDate->toIso8601String(),
                'case_manager_name' => $referral->caseFile?->user?->name ?? 'System',
                'created_at' => $referral->created_at->toIso8601String(),
            ];
        });

        $referrals->setCollection($transformed);

        // Aggregate stats — computed by the single conditional-aggregate
        // query above; no rows are hydrated for stats.
        $total = (int) ($statsRow->total ?? 0);
        $stats = [
            'total' => $total,
            'mild_count' => (int) ($statsRow->mild_count ?? 0),
            'moderate_count' => (int) ($statsRow->moderate_count ?? 0),
            'severe_count' => (int) ($statsRow->severe_count ?? 0),
            'pending_count' => (int) ($statsRow->pending_count ?? 0),
            'processing_count' => (int) ($statsRow->processing_count ?? 0),
            'for_compliance_count' => (int) ($statsRow->for_compliance_count ?? 0),
        ];

        // Determine bottleneck
        $statusCounts = [
            'pending' => $stats['pending_count'],
            'processing' => $stats['processing_count'],
            'for_compliance' => $stats['for_compliance_count'],
        ];
        arsort($statusCounts);
        $stats['bottleneck'] = array_key_first($statusCounts);

        return [
            'stats' => $stats,
            'referrals' => $referrals,
        ];
    }

    public function getAgenciesWithServices()
    {
        return Agency::with('services.requirements')->where('is_deleted', false)->get();
    }

    public function addComment(string $referralId, string $content, string $userId, string $visibility = 'INTERNAL'): ReferralComment
    {
        $comment = ReferralComment::create([
            'refr_id' => $referralId,
            'content' => $content,
            'visibility' => $visibility,
            'user_id' => $userId,
        ]);

        // Audit logging is handled by AuditObserver::created() — no manual log needed.

        return $comment->load('user');
    }

    public function replyToComment(string $referralId, string $commentId, string $content, string $userId, string $visibility = 'INTERNAL'): ReferralComment
    {
        $parent = ReferralComment::where('refr_id', $referralId)
            ->where('id', $commentId)
            ->firstOrFail();

        $reply = ReferralComment::create([
            'refr_id' => $parent->refr_id,
            'parent_id' => $commentId,
            'content' => $content,
            'visibility' => $visibility,
            'user_id' => $userId,
        ]);

        // Audit logging is handled by AuditObserver::created() — no manual log needed.

        return $reply->load('user');
    }

    public function addAttachment(string $referralId, array $fileData, string $userId): ReferralAttachment
    {
        $attachment = ReferralAttachment::create([
            'referral_id' => $referralId,
            'file_name' => $fileData['name'],
            'file_path' => $fileData['path'],
            'file_type' => $fileData['type'] ?? null,
            'size' => $fileData['size'] ?? null,
            'user_id' => $userId,
            'version_group_id' => (string) Str::uuid(),
        ]);

        // Audit logging is handled by AuditObserver::created() — no manual log needed.

        return $attachment->load('user');
    }

    public function replaceAttachment(string $referralId, string $attachmentId, array $fileData, string $userId): ReferralAttachment
    {
        return DB::transaction(function () use ($referralId, $attachmentId, $fileData, $userId) {
            $oldAttachment = ReferralAttachment::where('referral_id', $referralId)
                ->where('id', $attachmentId)
                ->where('is_deleted', false)
                ->lockForUpdate()
                ->firstOrFail();
            if ($oldAttachment->is_archived) {
                throw ValidationException::withMessages(['file' => 'This attachment has already been replaced. Refresh and try again.']);
            }
            $versionGroupId = $oldAttachment->version_group_id ?? (string) Str::uuid();

            $oldAttachment->update([
                'is_archived' => true,
                'version_group_id' => $versionGroupId,
            ]);

            $newAttachment = ReferralAttachment::create([
                'referral_id' => $oldAttachment->referral_id,
                'file_name' => $fileData['name'],
                'file_path' => $fileData['path'],
                'file_type' => $fileData['type'] ?? null,
                'size' => $fileData['size'] ?? null,
                'user_id' => $userId,
                'replaces_id' => $oldAttachment->id,
                'version_group_id' => $versionGroupId,
            ]);

            return $newAttachment->load('user');
        });
    }

    public function deleteAttachment(string $attachmentId, string $userId): void
    {
        DB::transaction(function () use ($attachmentId, $userId) {
            $attachment = ReferralAttachment::findOrFail($attachmentId);

            if ($attachment->user_id !== $userId) {
                throw new \InvalidArgumentException('Only the uploader can remove this attachment.');
            }

            $fileName = $attachment->file_name;
            $referralId = $attachment->referral_id;

            $attachment->deleted_by = $userId;
            $attachment->is_deleted = true;
            $attachment->deleted_at = now();
            $attachment->saveQuietly();

            AuditLogger::log(AuditAction::DELETE)
                ->byId($userId)
                ->forEntity($attachment, $fileName)
                ->module(AuditModule::REFERRAL_ATTACHMENT)
                ->context(['file_name' => $fileName, 'referral_id' => $referralId], null)
                ->description("Removed attachment: {$fileName}")
                ->write();
        });
    }

    /**
     * Build a unified referral timeline that includes referral sent, status changes,
     * and milestones — all sorted by timestamp.
     */
    public function getReferralTimeline(Referral $referral): array
    {
        $referral->loadMissing([
            'agency',
            'clientRequests' => fn ($query) => $query
                ->where('is_deleted', false)
                ->with([
                    'messages' => fn ($messages) => $messages
                        ->where('is_deleted', false)
                        ->where('sender_kind', ReferralClientMessage::SENDER_CLIENT_ACCESS)
                        ->orderBy('created_at'),
                ]),
        ]);
        $events = collect();
        $milestoneServiceMeta = DB::table('case_events')
            ->where('referral_id', $referral->id)
            ->where('type', 'milestone_added')
            ->whereNotNull('meta->service_id')
            ->get(['meta'])
            ->mapWithKeys(function ($event) {
                $meta = is_string($event->meta) ? json_decode($event->meta, true) : (array) $event->meta;

                return isset($meta['milestone_id'], $meta['service_id'], $meta['service_name'], $meta['service_status'])
                    ? [$meta['milestone_id'] => [
                        'service_id' => $meta['service_id'],
                        'service_name' => $meta['service_name'],
                        'service_status' => $meta['service_status'],
                    ]]
                    : [];
            });

        // 1. Referral sent event — resolve actor from the CREATE AuditLog
        //    (the actual sender), not the case's assigned user.
        $createLog = AuditLog::with('user')
            ->where('module', 'referral')
            ->where('entity_id', $referral->id)
            ->where('action', 'CREATE')
            ->first();

        $events->push([
            'id' => 'sent-'.$referral->id,
            'type' => 'referral_sent',
            'title' => 'Referral sent to '.($referral->agency?->name ?? 'agency'),
            'description' => $referral->relationLoaded('services')
                ? $referral->services->whereNull('pivot.removed_at')->pluck('name')->implode(', ')
                : '',
            'timestamp' => $referral->created_at->toISOString(),
            'actor' => $createLog?->user?->name ?? $referral->caseFile?->user?->name ?? 'System',
        ]);

        // 2. Status changes from AuditLog (observer-created, module='referral').
        //    The status-change predicate runs in SQL (jsonb) so the full log
        //    history is never hydrated into PHP for filtering.
        $statusLogs = AuditLog::forReferral($referral->id)
            ->withUser()
            ->where('action', 'UPDATE')
            ->whereRaw("(old_value->>'status' IS DISTINCT FROM new_value->>'status')")
            ->orderBy('timestamp')
            ->get();

        foreach ($statusLogs as $log) {
            // Timeline is metadata-only: surface only the controlled-vocabulary
            // `status` key. Never include free-text fields (decision_comment,
            // private_note, description, etc.) or the raw audit description.
            $oldStatus = self::extractTimelineStatus($log->old_value);
            $newStatus = self::extractTimelineStatus($log->new_value);
            $oldLabel = $oldStatus !== null ? self::humanizeReferralStatus($oldStatus) : null;
            $newLabel = $newStatus !== null ? self::humanizeReferralStatus($newStatus) : null;

            $title = 'Referral status updated';
            $description = '';

            if ($newLabel !== null) {
                $title = "Referral status updated to {$newLabel}";

                if ($oldLabel !== null) {
                    $description = "Changed from {$oldLabel} to {$newLabel}";
                }
            }

            $events->push([
                'id' => 'status-'.$log->id,
                'type' => 'referral_status',
                'title' => $title,
                'description' => $description,
                'timestamp' => $log->timestamp->toISOString(),
                'actor' => $log->user?->name ?? 'System',
            ]);
        }

        // 3. Milestones
        foreach ($referral->milestones->sortBy('created_at') as $ms) {
            $events->push([
                'id' => 'milestone-'.$ms->id,
                'type' => 'milestone',
                'title' => $ms->title,
                'description' => $ms->description ?? '',
                'timestamp' => ($ms->occurred_at ?? $ms->created_at)->toISOString(),
                'actor' => $ms->user?->name ?? 'System',
                ...($milestoneServiceMeta[$ms->id] ?? []),
                'service_id' => $ms->service_id,
            ]);
        }

        // Client-request events intentionally contain state only. The request
        // workspace remains the source of truth for instructions and messages.
        $agencyName = $referral->agency?->name ?? 'Receiving agency';
        $requestTypeTitles = [
            ReferralClientRequest::TYPE_DOCUMENT_REQUEST => 'Client document request created',
            ReferralClientRequest::TYPE_QUESTION => 'Client question created',
            ReferralClientRequest::TYPE_INFORMATION_UPDATE => 'Client information update created',
        ];

        foreach ($referral->clientRequests->sortBy('created_at') as $clientRequest) {
            $events->push([
                'id' => 'client-request-created-'.$clientRequest->id,
                'type' => 'client_request',
                'title' => $requestTypeTitles[$clientRequest->type] ?? 'Client request created',
                'description' => 'Status: '.str_replace('_', ' ', $clientRequest->status),
                'timestamp' => $clientRequest->created_at->toISOString(),
                'actor' => $agencyName,
            ]);

            foreach ($clientRequest->messages->sortBy('created_at') as $message) {
                $events->push([
                    'id' => 'client-response-'.$message->id,
                    'type' => 'client_response',
                    'title' => 'Client responded to request',
                    'description' => 'Client response received.',
                    'timestamp' => $message->created_at->toISOString(),
                    'actor' => 'Client',
                ]);
            }

            if (in_array($clientRequest->status, [
                ReferralClientRequest::STATUS_COMPLETED,
                ReferralClientRequest::STATUS_CANCELLED,
            ], true) && $clientRequest->updated_at?->ne($clientRequest->created_at)) {
                $state = strtolower($clientRequest->status);
                $events->push([
                    'id' => 'client-request-status-'.$clientRequest->id.'-'.$clientRequest->status,
                    'type' => 'client_request_status',
                    'title' => 'Client request '.$state,
                    'description' => 'Status: '.str_replace('_', ' ', $clientRequest->status),
                    'timestamp' => $clientRequest->updated_at->toISOString(),
                    'actor' => $agencyName,
                ]);
            }
        }

        return $events->sortBy('timestamp')->values()->all();
    }

    public function getReferralBranchTimeline(Referral $referral): array
    {
        $timeline = collect($this->getReferralTimeline($referral));
        $activeServices = $referral->services->filter(fn ($service) => $service->pivot->removed_at === null);
        $removedServices = $referral->services->filter(fn ($service) => $service->pivot->removed_at !== null);
        $shared = $timeline->whereNull('service_id')->values()->all();

        return [
            'summary' => $this->serviceProgressSummary($activeServices),
            'shared' => $shared,
            'branches' => $activeServices->concat($removedServices)->map(fn ($service) => [
                'service_id' => $service->id,
                'service_name' => $service->name,
                'status' => $service->pivot->removed_at ? 'REMOVED' : $service->pivot->status,
                'updated_at' => $service->pivot->updated_at?->toISOString(),
                'removal_reason' => $service->pivot->removal_reason,
                'events' => array_values(array_merge($shared, $timeline->where('service_id', $service->id)->values()->all())),
                'own_events' => $timeline->where('service_id', $service->id)->values()->all(),
            ])->values()->all(),
        ];
    }

    private function serviceProgressSummary($services): array
    {
        $counts = $services->countBy(fn ($service) => $service->pivot->status);
        $total = $services->count();
        $active = ($counts['PENDING'] ?? 0) + ($counts['PROCESSING'] ?? 0) + ($counts['FOR_COMPLIANCE'] ?? 0);
        $completed = $counts['COMPLETED'] ?? 0;
        $rejected = $counts['REJECTED'] ?? 0;
        $label = match (true) {
            $total === 0 => 'No services assigned',
            $completed === $total => 'Completed',
            $rejected === $total => 'Unable to provide services',
            $active === 0 && $completed > 0 && $rejected > 0 => 'Partially completed',
            $active === $total && ($counts['PENDING'] ?? 0) === $total => 'Pending',
            default => 'In progress',
        };

        return compact('label', 'active', 'completed', 'rejected', 'total');
    }

    /**
     * Paginated audit trail for a referral (newest first).
     *
     * SQL-side filtering via scopes: no PHP filter(fn). latest('timestamp')
     * is used because audit_logs has no created_at column.
     */
    public function getReferralAuditLogs(string $referralId, int $perPage = 25): LengthAwarePaginator
    {
        return AuditLog::forReferral($referralId)
            ->withUser()
            ->latest('timestamp')
            ->paginate($perPage);
    }

    public function getAttachmentVersions(string $referralId, string $versionGroupId)
    {
        return ReferralAttachment::where('referral_id', $referralId)
            ->where('version_group_id', $versionGroupId)
            ->where('is_deleted', false)
            ->whereNull('deleted_at')
            ->orderBy('created_at', 'desc')
            ->get();
    }

    /**
     * Extract the controlled-vocabulary referral status from an audit
     * old_value/new_value payload. Payloads may be arrays (Eloquent cast)
     * or raw JSON strings. Only the `status` key is used; anything else
     * (free text, notes, diffs) is ignored so it can never leak into
     * the timeline.
     */
    private static function extractTimelineStatus(mixed $value): ?string
    {
        if (is_string($value)) {
            $decoded = json_decode($value, true);

            if (! is_array($decoded)) {
                return null;
            }

            $value = $decoded;
        }

        if (! is_array($value)) {
            return null;
        }

        $status = $value['status'] ?? null;

        if (! is_string($status) || trim($status) === '') {
            return null;
        }

        $normalized = strtoupper(trim($status));

        if (! in_array($normalized, ['PENDING', 'PROCESSING', 'FOR_COMPLIANCE', 'COMPLETED', 'REJECTED'], true)) {
            return null;
        }

        return $normalized;
    }

    private static function humanizeReferralStatus(string $status): string
    {
        return ucwords(strtolower(str_replace('_', ' ', $status)));
    }
}
