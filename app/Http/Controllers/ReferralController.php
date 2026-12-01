<?php

namespace App\Http\Controllers;

use App\Enums\AuditModule;
use App\Enums\UserRole;
use App\Exceptions\SafeException;
use App\Http\Requests\StoreMilestoneRequest;
use App\Http\Requests\StoreReferralCommentRequest;
use App\Http\Requests\StoreReferralRequest;
use App\Http\Requests\UpdateReferralServiceStatusRequest;
use App\Http\Requests\UpdateReferralStatusRequest;
use App\Models\CaseCategory;
use App\Models\CaseFile;
use App\Models\ReferralAttachment;
use App\Models\ReferralComment;
use App\Models\SystemSetting;
use App\Services\AuditLogger;
use App\Services\Export\DataExportQueries;
use App\Services\Export\DataExportService;
use App\Services\OnboardingService;
use App\Services\ReferenceDataService;
use App\Services\ReferralService;
use App\Services\StorageService;
use App\Support\CategoryFilter;
use App\Support\MultiSelectFilter;
use Illuminate\Http\Request;
use Inertia\Inertia;

class ReferralController extends Controller
{
    public function __construct(
        private readonly ReferralService $referralService,
        private readonly ReferenceDataService $referenceData,
        private readonly DataExportQueries $exportQueries,
        private readonly DataExportService $exportService,
    ) {}

    public function index(Request $request)
    {
        $user = $request->user();
        $filterKeys = ['status', 'search', 'case_id', 'agcy_id', 'category_id', 'category_ids', 'age_min_days', 'age_max_days', 'date_from', 'date_to'];
        $queryOptions = $request->validate([
            'sort' => ['sometimes', 'string', 'in:case_number,client,category,agency,status'],
            'direction' => ['sometimes', 'string', 'in:asc,desc'],
            'per_page' => ['sometimes', 'integer', 'min:10', 'max:100'],
        ]);
        $categoryFilters = CategoryFilter::fromRequest($request)->toArray();

        // Status and agency are multi-select in the filter panel; the
        // legacy scalar form is accepted so existing links keep working.
        $statuses = MultiSelectFilter::ids($request->input('status'));
        $agencyIds = MultiSelectFilter::ids($request->input('agcy_id'));

        $listFilters = [
            'status' => $statuses === [] ? null : $statuses,
            'agcy_id' => $agencyIds === [] ? null : $agencyIds,
        ];

        $referrals = $this->referralService->getReferrals(
            array_merge($request->only($filterKeys), $categoryFilters, $queryOptions, $listFilters),
            $user->agcy_id,
            $user->role,
            $user->id,
        );

        $filters = array_merge($request->only($filterKeys), $categoryFilters, $queryOptions, $listFilters);

        return Inertia::render('Referral/Index', [
            'referrals' => $referrals,
            'filters' => (object) array_filter($filters, fn ($v) => $v !== null),
            'stats' => $this->referralService->getReferralStats($user->agcy_id, $user->role, $user->id),
            'agencies' => $this->referenceData->getAgenciesDropdown(),
            'categories' => $this->referenceData->getActiveCategories(),
            'statuses' => $this->referenceData->getReferralStatusOptions(),
        ]);
    }

    public function create(Request $request)
    {
        $agencies = $this->referenceData->getAgenciesWithServices();

        $casesQuery = CaseFile::with(['ofwUser:id,avatar_url', 'categories:id,name'])
            ->where('status', 'OPEN')
            ->orderBy('created_at', 'desc');

        if ($search = $request->query('search')) {
            $searchTerm = "%{$search}%";
            $casesQuery->where(function ($q) use ($searchTerm) {
                $q->where('tracker_number', 'ilike', $searchTerm)
                    ->orWhere('case_number', 'ilike', $searchTerm)
                    ->orWhere('first_name', 'ilike', $searchTerm)
                    ->orWhere('last_name', 'ilike', $searchTerm);
            });
        }

        $cases = $casesQuery->paginate(12)->withQueryString();

        $categories = CaseCategory::where('is_active', true)->with('suggestedAgencies:id')
            ->orderBy('sort_order')->orderBy('name')->get()
            ->map(fn (CaseCategory $category) => [
                'id' => $category->id,
                'name' => $category->name,
                'color' => $category->color,
                'suggested_agency_ids' => $category->suggestedAgencies->pluck('id')->all(),
            ]);

        $cases->getCollection()->each->makeVisible(['first_name', 'middle_name', 'last_name', 'suffix', 'email', 'contact_number', 'client_type']);

        $selectedCase = CaseFile::with(['ofwUser:id,avatar_url', 'categories:id,name'])
            ->where('status', 'OPEN')->find($request->query('case_id'));
        $selectedCase?->makeVisible(['first_name', 'middle_name', 'last_name', 'suffix', 'email', 'contact_number', 'client_type']);

        return Inertia::render('Referral/Create', [
            'case_id' => $request->query('case_id'),
            'selected_case' => $selectedCase,
            'agencies' => $agencies,
            'cases' => $cases,
            'categories' => $categories,
            'filters' => $request->only(['search']),
        ]);
    }

    public function store(StoreReferralRequest $request, StorageService $storage)
    {
        try {
            $referrals = $this->referralService->createReferralsWithDocuments(
                $request->validated(),
                $request->user()->id,
                $request->hasFile('documents') ? $request->file('documents') : [],
                $storage,
            );
        } catch (SafeException $e) {
            return back()->withErrors(['documents' => $e->userMessage]);
        }

        app(OnboardingService::class)
            ->markChecklistItemQuietly($request->user(), 'send-first-referral');

        return redirect()
            ->route('referrals.show', $referrals[0])
            ->with('success', count($referrals).' referral(s) created successfully.');
    }

    public function show(Request $request, string $id)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());
        $serviceRequirements = $this->referralService->getServiceRequirements($referral->agcy_id);
        $overdueDays = (int) SystemSetting::getValue('referral_overdue_days', 7);
        $clientRequestHistory = $request->user()->role === UserRole::CASE_MANAGER->value
            ? []
            : $this->referralService->getClientRequestHistory($referral);
        // Keep the eager-loaded models out of the general referral payload; the
        // service's allow-listed history is the only client-request projection.
        $referral->unsetRelation('clientRequests');

        return Inertia::render('Referral/Show', [
            'referral' => $referral,
            'caseIdentity' => $referral->caseIdentity(),
            'serviceRequirements' => $serviceRequirements,
            'overdueDays' => $overdueDays,
            'timeline' => $this->referralService->getReferralBranchTimeline($referral),
            'clientRequestHistory' => $clientRequestHistory,
            'clientRequestPermissions' => $request->user()->role === UserRole::CASE_MANAGER->value
                ? ['canCreate' => false, 'canReply' => false, 'canTransition' => false, 'canRevokeAccess' => false]
                : $this->referralService->getClientRequestPermissions($referral, $request->user()),
            'relatedReferrals' => $this->referralService->getRelatedReferrals($referral, $request->user()),
        ]);
    }

    public function updateStatus(UpdateReferralStatusRequest $request, string $id)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        // Only the owning agency may move a PENDING referral forward — accept
        // (PROCESSING), gate it (FOR_COMPLIANCE) — or reject it. Case managers
        // and admins can change status only after the agency has engaged the
        // referral, and only in ways that do not dispose of it (e.g. COMPLETED).
        $isAccept = $request->input('status') === 'PROCESSING'
            || $request->input('decision') === 'ACCEPT';

        $isGateOnPending = $referral->status === 'PENDING'
            && $request->input('status') === 'FOR_COMPLIANCE';

        $isReject = $request->input('status') === 'REJECTED'
            || $request->input('decision') === 'REJECT';

        if (! $request->user()->isAgency() && ($isAccept || $isGateOnPending || $isReject)) {
            $message = match (true) {
                $isAccept => 'Only the receiving agency can accept this referral.',
                $isReject => 'Only the receiving agency can reject this referral.',
                default => 'Only the receiving agency can set a pending referral to For Compliance.',
            };

            return redirect()
                ->back()
                ->with('error', $message);
        }

        try {
            $referral = $this->referralService->updateStatus(
                $id,
                $request->input('status'),
                $request->input('decision'),
                $request->input('decision_comment'),
                $request->user()->id,
                $request->input('rejection_reason'),
            );
        } catch (\InvalidArgumentException $e) {
            return redirect()
                ->back()
                ->with('error', $e->getMessage());
        }

        if ($request->user()->role === UserRole::AGENCY->value) {
            app(OnboardingService::class)
                ->markChecklistItemQuietly($request->user(), 'act-on-referral');
        }

        return redirect()
            ->back()
            ->with('success', 'Referral status updated.');
    }

    public function destroy(Request $request, string $id)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        try {
            $this->referralService->deleteReferral($referral);
        } catch (\InvalidArgumentException $e) {
            return redirect()
                ->back()
                ->with('error', $e->getMessage());
        }

        return redirect()
            ->back()
            ->with('success', 'Referral deleted.');
    }

    public function addMilestone(StoreMilestoneRequest $request, string $id)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        if ($referral->status === 'COMPLETED') {
            return redirect()
                ->back()
                ->with('error', 'Cannot add milestones to a completed referral.');
        }

        // Agencies write inside their own lane. A general agency update stays on
        // the agency trunk; only case managers and admins write the shared
        // referral trunk that other agencies also read.
        if ($request->user()->role === UserRole::AGENCY->value && ! in_array($referral->status, ['PROCESSING', 'FOR_COMPLIANCE', 'COMPLETED'], true)) {
            return redirect()
                ->back()
                ->with('error', 'You can only add milestones after accepting the referral.');
        }

        $milestone = $this->referralService->addMilestone(
            $id,
            $request->input('title'),
            $request->input('description'),
            $request->user()->id,
            $request->input('requirements'),
            $request->input('service_id'),
            $request->date('occurred_at'),
        );

        return redirect()
            ->back()
            ->with('success', 'Milestone added.');
    }

    public function addComment(StoreReferralCommentRequest $request, string $id)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        $validated = $request->validated();

        $comment = $this->referralService->addComment(
            $id,
            $validated['content'],
            $request->user()->id,
            $validated['visibility'] ?? 'INTERNAL',
        );

        return redirect()
            ->back()
            ->with('success', 'Comment added.');
    }

    public function replyToComment(StoreReferralCommentRequest $request, string $id, string $commentId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        // Do not let an accessible referral be used as a pivot to another
        // referral's comment tree.
        ReferralComment::where('refr_id', $id)->where('id', $commentId)->firstOrFail();

        $validated = $request->validated();

        $reply = $this->referralService->replyToComment(
            $id,
            $commentId,
            $validated['content'],
            $request->user()->id,
            $validated['visibility'] ?? 'INTERNAL',
        );

        return redirect()
            ->back()
            ->with('success', 'Reply added.');
    }

    public function addAttachment(Request $request, string $id)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        $request->validate([
            'file' => ['required', 'file', 'max:'.config('file-uploads.max_size', 5120)],
            'document_label' => ['nullable', 'string', 'max:255'],
        ]);
        $file = $request->file('file');

        $errors = app(StorageService::class)->validate($file, 'referral_attachment');
        if (! empty($errors)) {
            return back()->withErrors(['file' => $errors[0]]);
        }

        $result = app(StorageService::class)->store($file, 'referrals/'.$referral->id);

        if (! $result->success) {
            return back()->withErrors(['file' => $result->error ?? 'Failed to store file.']);
        }

        $attachment = $this->referralService->addAttachment(
            $id,
            [
                'name' => $request->input('document_label')
                    ? str_replace('::', ' / ', $request->input('document_label')).' - '.$result->originalName
                    : $result->originalName,
                'path' => $result->path,
                'type' => $result->type,
                'size' => $result->size,
            ],
            $request->user()->id,
        );

        return redirect()
            ->back()
            ->with('success', 'Attachment added.');
    }

    public function replaceAttachment(Request $request, string $id, string $attachmentId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        // The attachment must belong to the referral whose access was checked.
        ReferralAttachment::where('referral_id', $id)
            ->where('id', $attachmentId)
            ->where('is_deleted', false)
            ->firstOrFail();

        $request->validate([
            'file' => ['required', 'file', 'max:'.config('file-uploads.max_size', 5120)],
            'document_label' => ['nullable', 'string', 'max:255'],
        ]);
        $file = $request->file('file');

        $errors = app(StorageService::class)->validate($file, 'referral_attachment');
        if (! empty($errors)) {
            return back()->withErrors(['file' => $errors[0]]);
        }

        $result = app(StorageService::class)->store($file, 'referrals/'.$referral->id);

        if (! $result->success) {
            return back()->withErrors(['file' => $result->error ?? 'Failed to store file.']);
        }

        try {
            $this->referralService->replaceAttachment(
                $id,
                $attachmentId,
                [
                    'name' => $request->input('document_label')
                        ? str_replace('::', ' / ', $request->input('document_label')).' - '.$result->originalName
                        : $result->originalName,
                    'path' => $result->path,
                    'type' => $result->type,
                    'size' => $result->size,
                ],
                $request->user()->id,
            );
        } catch (\Throwable $exception) {
            app(StorageService::class)->delete($result->path);
            throw $exception;
        }

        return redirect()
            ->back()
            ->with('success', 'Attachment replaced.');
    }

    public function deleteAttachment(Request $request, string $id, string $attachmentId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        $attachment = ReferralAttachment::where('referral_id', $id)
            ->where('id', $attachmentId)
            ->where('is_deleted', false)
            ->firstOrFail();

        // Only the uploader can remove their own attachment
        if ($attachment->user_id !== $request->user()->id) {
            abort(403, 'Only the uploader can remove this attachment.');
        }

        $this->referralService->deleteAttachment($attachmentId, $request->user()->id);

        return redirect()
            ->route('referrals.show', $id)
            ->with('success', 'Attachment removed.');
    }

    public function previewAttachment(Request $request, string $id, string $attachmentId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        $attachment = ReferralAttachment::where('referral_id', $id)
            ->where('id', $attachmentId)
            ->where('is_deleted', false)
            ->firstOrFail();

        AuditLogger::download()
            ->by($request->user())
            ->forEntity($attachment, $attachment->file_name)
            ->module(AuditModule::REFERRAL_ATTACHMENT)
            ->write();

        return $this->inlinePreview($attachment->file_path, $attachment->file_name);
    }

    public function downloadAttachment(Request $request, string $id, string $attachmentId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        $attachment = ReferralAttachment::where('referral_id', $id)
            ->where('id', $attachmentId)
            ->where('is_deleted', false)
            ->firstOrFail();

        $url = app(StorageService::class)->temporaryUrl($attachment->file_path, 24);

        if (! $url) {
            abort(404, 'File not found or unavailable.');
        }

        AuditLogger::download()
            ->by($request->user())
            ->forEntity($attachment, $attachment->file_name)
            ->module(AuditModule::REFERRAL_ATTACHMENT)
            ->write();

        return redirect()->away($url);
    }

    public function getAttachmentVersions(Request $request, string $id, string $versionGroupId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());
        $versions = $this->referralService->getAttachmentVersions($id, $versionGroupId);

        return response()->json($versions);
    }

    public function addService(Request $request, string $id)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        $serviceId = $request->input('service_id');
        $restoring = $serviceId && $referral->services()->where('services.id', $serviceId)->wherePivotNotNull('removed_at')->exists();
        if ($restoring && ! $request->user()->isAdmin() && ! $request->user()->isCaseManager()) {
            return redirect()->back()->with('error', 'Only case managers and administrators can restore services.');
        }
        if (! $restoring && ! $request->user()->isAgency()) {
            return redirect()->back()->with('error', 'Only the receiving agency can manage services.');
        }

        $validated = $request->validate([
            'service_id' => 'required|string|exists:services,id',
            'reason' => [$restoring ? 'required' : 'nullable', 'string', 'max:5000'],
        ]);

        try {
            $this->referralService->addService($referral, $validated['service_id'], $request->user()->id, $validated['reason'] ?? null);

            AuditLogger::assignService()
                ->by($request->user())
                ->forEntity($referral, $referral->agency?->name)
                ->module(AuditModule::REFERRAL)
                ->context(null, ['service_id' => $validated['service_id']])
                ->write();

            return redirect()->back()->with('success', 'Service added to referral.');
        } catch (\InvalidArgumentException $e) {
            return redirect()->back()->with('error', $e->getMessage());
        }
    }

    public function updateServiceStatus(UpdateReferralServiceStatusRequest $request, string $id, string $serviceId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());
        try {
            $this->referralService->updateServiceStatus(
                $referral,
                $serviceId,
                $request->validated('status'),
                $request->user()->id,
                $request->validated('updated_at'),
                $request->validated('reason'),
                $request->validated('title'),
                $request->date('occurred_at'),
            );

            return redirect()->back()->with('success', 'Service status updated.');
        } catch (\InvalidArgumentException $exception) {
            return redirect()->back()->with('error', $exception->getMessage());
        }
    }

    public function removeService(Request $request, string $id, string $serviceId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        if (! $request->user()->isAdmin() && ! $request->user()->isCaseManager()) {
            return redirect()->back()->with('error', 'Only case managers and administrators can remove services.');
        }

        $validated = $request->validate(['reason' => ['required', 'string', 'max:5000']]);

        try {
            $this->referralService->removeService($referral, $serviceId, $request->user()->id, $validated['reason']);

            AuditLogger::unassignService()
                ->by($request->user())
                ->forEntity($referral, $referral->agency?->name)
                ->module(AuditModule::REFERRAL)
                ->context(['service_id' => $serviceId], ['removal_reason' => $validated['reason']])
                ->write();

            return redirect()->back()->with('success', 'Service removed from referral.');
        } catch (\InvalidArgumentException $e) {
            return redirect()->back()->with('error', $e->getMessage());
        }
    }

    public function addRequirement(Request $request, string $id, string $serviceId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        if ($request->user()->role !== UserRole::AGENCY->value) {
            return redirect()->back()->with('error', 'Only the receiving agency can manage service requirements.');
        }

        if ($referral->status === 'COMPLETED') {
            return redirect()->back()->with('error', 'Cannot modify requirements on a completed referral.');
        }

        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'description' => 'nullable|string|max:5000',
            'is_required' => 'sometimes|boolean',
        ]);

        try {
            $this->referralService->addRequirement($referral, $serviceId, $validated);

            return redirect()->back()->with('success', 'Requirement added.');
        } catch (\InvalidArgumentException $e) {
            return redirect()->back()->with('error', $e->getMessage());
        }
    }

    public function updateRequirement(Request $request, string $id, string $serviceId, string $requirementId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        if ($request->user()->role !== UserRole::AGENCY->value) {
            return redirect()->back()->with('error', 'Only the receiving agency can manage service requirements.');
        }

        if ($referral->status === 'COMPLETED') {
            return redirect()->back()->with('error', 'Cannot modify requirements on a completed referral.');
        }

        $validated = $request->validate([
            'name' => 'sometimes|string|max:255',
            'description' => 'nullable|string|max:5000',
            'is_required' => 'sometimes|boolean',
        ]);

        try {
            $this->referralService->updateRequirement($referral, $serviceId, $requirementId, $validated);

            return redirect()->back()->with('success', 'Requirement updated.');
        } catch (\InvalidArgumentException $e) {
            return redirect()->back()->with('error', $e->getMessage());
        }
    }

    public function deleteRequirement(Request $request, string $id, string $serviceId, string $requirementId)
    {
        $referral = $this->referralService->getReferral($id);
        $this->authorizeReferralAccess($referral, $request->user());

        if ($request->user()->role !== UserRole::AGENCY->value) {
            return redirect()->back()->with('error', 'Only the receiving agency can manage service requirements.');
        }

        if ($referral->status === 'COMPLETED') {
            return redirect()->back()->with('error', 'Cannot modify requirements on a completed referral.');
        }

        try {
            $this->referralService->deleteRequirement($referral, $serviceId, $requirementId);

            return redirect()->back()->with('success', 'Requirement deleted.');
        } catch (\InvalidArgumentException $e) {
            return redirect()->back()->with('error', $e->getMessage());
        }
    }

    public function exportExcel(Request $request)
    {
        $user = $request->user();

        // Drop only unset inputs: a bare array_filter would also strip numbers
        // that are legitimately 0 (e.g. age_min_days).
        $filters = array_filter(array_merge($request->only([
            'status', 'search', 'age_min_days', 'age_max_days',
            'date_from', 'date_to', 'agcy_id', 'category_id', 'category_ids', 'case_id',
        ]), CategoryFilter::fromRequest($request)->toArray()), fn ($value) => $value !== null);

        $queries = $this->exportQueries;
        $exportService = $this->exportService;

        abort_if($queries->countReferralsExport($user, $filters) > 10000, 422, 'More than 10,000 referrals match. Narrow filters before exporting.');

        $data = $queries->getReferralsExport($user, $filters);

        $now = now()->format('Y-m-d H:i:s');
        $data = $data->map(function ($row) use ($now) {
            $row->exported_at = $now;

            return $row;
        });

        $filename = 'referrals-export-'.now()->format('Ymd-His').'.xlsx';

        AuditLogger::export()
            ->by($request->user())
            ->module(AuditModule::DATA_EXPORT)
            ->context(null, ['format' => 'excel', 'scope' => 'referrals'])
            ->write();

        return $exportService->generateSingleSheet(
            'Referrals',
            self::referralsExportColumnMap($user->isAgency()),
            $data,
            $filename
        );
    }

    /**
     * Live row count for the export dialog. Applies the exact same filters as
     * exportExcel (including the dialog's date range) so the preview always
     * matches what the download produces.
     */
    public function exportCount(Request $request)
    {
        $user = $request->user();

        // Drop only unset inputs: a bare array_filter would also strip numbers
        // that are legitimately 0 (e.g. age_max_days).
        $filters = array_filter(array_merge($request->only([
            'status', 'search', 'age_min_days', 'age_max_days',
            'date_from', 'date_to', 'agcy_id', 'category_id', 'category_ids', 'case_id',
        ]), CategoryFilter::fromRequest($request)->toArray()), fn ($value) => $value !== null);

        $count = $this->exportQueries->countReferralsExport($user, $filters);

        return response()->json(['count' => $count]);
    }

    /**
     * Merged business-export column map — case + referral data in one row per referral.
     * No IDs or system fields. The referrals export is replaced by this richer view.
     */
    public static function referralsExportColumnMap(bool $agency = false): array
    {
        $columns = [
            ['key' => 'case_number', 'label' => 'Case Number', 'type' => 'string'],
            ['key' => 'client_full_name', 'label' => 'OFW Name', 'type' => 'string'],
            ['key' => 'client_contact_number', 'label' => 'OFW Phone', 'type' => 'string'],
        ];

        if (! $agency) {
            array_push($columns,
                ['key' => 'client_type', 'label' => 'Intake Type', 'type' => 'string'],
                ['key' => 'vulnerability', 'label' => 'Vulnerability', 'type' => 'string'],
                ['key' => 'employment_country', 'label' => 'Jobsite Country', 'type' => 'string'],
                ['key' => 'case_summary', 'label' => 'Case Summary', 'type' => 'string'],
            );
        }

        return array_merge($columns, [
            ['key' => 'referred_agency', 'label' => 'Referred Agency', 'type' => 'string'],
            ...($agency ? [] : [['key' => 'category', 'label' => 'Referral Category', 'type' => 'string']]),
            ['key' => 'issue_concern', 'label' => 'Referral Concern', 'type' => 'string'],
            ['key' => 'required_services', 'label' => 'Required Services', 'type' => 'string'],
            ['key' => 'referral_status', 'label' => 'Referral Status', 'type' => 'status'],
            ['key' => 'date_referred', 'label' => 'Date Referred', 'type' => 'date'],
            ['key' => 'latest_update', 'label' => 'Latest Update', 'type' => 'string'],
        ]);
    }

    private function authorizeReferralAccess($referral, $user)
    {
        // ADMIN and CASE_MANAGER: full access to all referrals
        if ($user->isAdmin() || $user->isCaseManager()) {
            return;
        }
        if (! $user->isAgency() || ! $user->agcy_id) {
            abort(403, 'You do not have access to this referral.');
        }
        if ($referral->agcy_id === $user->agcy_id) {
            return;
        }

        abort(403, 'You do not have access to this referral.');
    }
}
