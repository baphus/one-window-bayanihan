import { MAX_UPLOAD_BYTES, UPLOAD_SIZE_ERROR } from '@/utils/uploadLimit';
import Select from '@/Components/Select';
import AppLayout from '@/Layouts/AppLayout';
import { Head, Link, router, useForm, usePage } from '@inertiajs/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import PrimaryButton from '@/Components/PrimaryButton';
import TextInput from '@/Components/TextInput';
import InputLabel from '@/Components/InputLabel';
import InputError from '@/Components/InputError';
import { CardSection, CardHeader, InfoCell, InfoField } from '@/Components/ui/CardSection';
import StatusBadge from '@/Components/ui/StatusBadge';
import AgencyLogo from '@/Components/AgencyLogo';
import UserAvatar, { getAvatarColor } from '@/Components/ui/UserAvatar';
import PeerProfileModal from '@/Components/PeerProfileModal';
import AuditLogModal from '@/Components/AuditLogModal';
import ConfirmDialog from '@/Components/ui/ConfirmDialog';
import Modal from '@/Components/Modal';
import { useToast } from '@/Hooks/useToast';
import { formatDisplayDateTime, formatDisplayDate } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/relativeTime';
import { formatResolvedAddress } from '@/lib/addressResolver';
import UnifiedTimeline from '@/Components/Timeline';
import PresenceRoster from '@/Components/PresenceRoster';
import { canShowReferralPresence } from '@/Components/presencePolicy';
import useSessionDraft from '@/Hooks/useSessionDraft';
import DraftControls from '@/Components/DraftControls';

function localDateTimeValue(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function tomorrowDate() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
}

function TimelineRow({ item, config }) {
    const date = item.timestamp ? new Date(item.timestamp) : null;
    const dateText = date && !Number.isNaN(date.getTime())
        ? date.toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
        : '';
    return (
        <li className="flex items-start gap-3">
            <span aria-hidden="true" className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border ${config?.dot ?? 'border-slate-200 bg-slate-50 text-slate-500'}`}>
                <span className="material-symbols-outlined text-[13px]">{config?.icon ?? 'flag'}</span>
            </span>
            <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold leading-snug text-slate-800">{item.title}</p>
                {item.description && <p className="mt-0.5 max-w-prose text-[12px] leading-5 text-slate-600">{item.description}</p>}
                <p className="mt-0.5 text-[11px] text-slate-500">{dateText}{item.actor ? ` · ${item.actor}` : ''}</p>
            </div>
        </li>
    );
}

function BranchingTimeline({ timeline, agencyName, agencyLogoUrl, agencyStatus, canAddServiceMilestone, canAddGeneralMilestone, canUpdateStatus, canRestoreService, onAddMilestone, onRestoreService }) {
    const data = Array.isArray(timeline) ? { shared: timeline, branches: [], summary: null } : (timeline ?? {});
    const branches = data.branches ?? [];
    const shared = data.shared ?? [];
    const statusLabels = { ASSIGNED: 'Pending', PENDING: 'Pending', PROCESSING: 'In progress', FOR_COMPLIANCE: 'Waiting for requirements', COMPLETED: 'Completed', REJECTED: 'Unable to proceed', REMOVED: 'Removed' };

    return (
        <section className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                    <AgencyLogo name={agencyName} logoUrl={agencyLogoUrl} className="h-9 w-9 shrink-0" />
                    <div className="min-w-0"><h2 className="truncate text-sm font-extrabold text-slate-900">{agencyName}</h2><p className="text-[11px] text-slate-500">Referral timeline</p></div>
                </div>
                <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700">{data.summary?.label ?? agencyStatus}</span>
            </header>

            {/* Trunk: agency-level events, then the split into service branches. */}
            <div className="px-5 py-4">
                {shared.length > 0 && (
                    <ol className="relative space-y-4 border-l-2 border-slate-200 pl-6">
                        {shared.map((event, index) => <TimelineRow key={event.id ?? `shared-${index}`} item={event} config={TIMELINE_EVENT_CONFIG[event.type]} />)}
                    </ol>
                )}
                {canAddGeneralMilestone && (
                    <button type="button" onClick={() => onAddMilestone(null)} className="mt-3 inline-flex min-h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">
                        <span className="material-symbols-outlined text-[14px]">add</span>Add agency update
                    </button>
                )}

                {/* Split point: every service branch hangs from this single node. */}
                {branches.length > 0 ? (
                    <ol className="mt-2 divide-y divide-slate-100">
                        {branches.map((branch) => {
                            const ownEvents = branch.own_events ?? [];
                            const latest = ownEvents[ownEvents.length - 1];
                            const terminal = ['COMPLETED', 'REJECTED', 'REMOVED'].includes(branch.status);
                            return (
                                <li key={branch.service_id} className="py-3.5">
                                    <details open={!terminal} className="group" data-tour="service-branch">
                                        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
                                            <div className="flex min-w-0 items-center gap-2.5">
                                                <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[16px] text-slate-400">subdirectory_arrow_right</span>
                                                <div className="min-w-0">
                                                    <h3 className="truncate text-[13px] font-bold text-slate-900">{branch.service_name}</h3>
                                                    <p className="mt-0.5 truncate text-[11px] text-slate-500">{latest ? `Latest: ${latest.title}` : 'No updates for this service yet'}</p>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <span className={`rounded border px-2 py-0.5 text-[10px] font-bold ${terminal ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-blue-200 bg-blue-50 text-blue-800'}`}>{statusLabels[branch.status] ?? branch.status}</span>
                                                <span aria-hidden="true" className="material-symbols-outlined text-[17px] text-slate-400 transition-transform group-open:rotate-180">expand_more</span>
                                            </div>
                                        </summary>
                                        <div className="mt-3 pl-7">
                                            {branch.removal_reason && <p className="mb-3 text-[11px] text-slate-600">Removed: {branch.removal_reason}</p>}
                                            {ownEvents.length > 0 ? (
                                                <ol className="space-y-3 border-l-2 border-slate-200 pl-4">
                                                    {ownEvents.map((event, index) => <TimelineRow key={event.id ?? `branch-${index}`} item={event} config={TIMELINE_EVENT_CONFIG[event.type]} />)}
                                                </ol>
                                            ) : <p className="text-[12px] text-slate-500">No updates for this service yet.</p>}
                                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                                {canRestoreService && branch.status === 'REMOVED' && <button type="button" onClick={() => onRestoreService(branch)} className="min-h-8 rounded-md border border-blue-900 px-2.5 text-[11px] font-bold text-blue-900 hover:bg-blue-50">Restore service</button>}
                                                {canAddServiceMilestone && branch.status !== 'REMOVED' && !['COMPLETED', 'REJECTED'].includes(branch.status) && <button type="button" onClick={() => onAddMilestone(branch.service_id)} className="inline-flex min-h-8 items-center gap-1 rounded-md bg-blue-900 px-2.5 text-[11px] font-bold text-white hover:bg-blue-800"><span className="material-symbols-outlined text-[14px]">add</span>Update service</button>}
                                            </div>
                                        </div>
                                    </details>
                                </li>
                            );
                        })}
                    </ol>
                ) : <p className="mt-2 py-4 text-center text-[12px] text-slate-500">No services assigned to this agency yet.</p>}
            </div>
        </section>
    );
}

const TIMELINE_EVENT_CONFIG = {
  referral_sent:   { dot: 'bg-purple-50 border-purple-200 text-purple-600', icon: 'forward_to_inbox' },
  referral_status: { dot: 'bg-amber-50 border-amber-200 text-amber-600',   icon: 'sync_alt' },
  milestone:       { dot: 'bg-emerald-50 border-emerald-200 text-emerald-600', icon: 'flag' },
  client_request:  { dot: 'bg-blue-50 border-blue-200 text-blue-600',       icon: 'outgoing_mail' },
  client_response: { dot: 'bg-cyan-50 border-cyan-200 text-cyan-700',       icon: 'reply' },
  client_request_status: { dot: 'bg-indigo-50 border-indigo-200 text-indigo-600', icon: 'published_with_changes' },
};

function formatFullName(person) {
    if (!person) return 'N/A';
    return [person.first_name, person.middle_name, person.last_name, person.suffix].filter(Boolean).join(' ') || person.name || 'N/A';
}

function formatAddress(address) {
    return formatResolvedAddress(address, 'N/A');
}

function getClientAge(dob) {
    if (!dob) return '\u2014';
    const birth = new Date(dob);
    if (Number.isNaN(birth.getTime())) return '\u2014';
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
        age--;
    }
    return age;
}

function formatDisplayBytes(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const CLIENT_REQUEST_TYPES = {
    DOCUMENT_REQUEST: 'Document request',
    QUESTION: 'Question',
    INFORMATION_UPDATE: 'Information update',
};

const CLIENT_REQUEST_STATUSES = {
    OPEN: { label: 'Open', classes: 'bg-blue-50 border-blue-200 text-blue-700' },
    IN_PROGRESS: { label: 'In progress', classes: 'bg-amber-50 border-amber-200 text-amber-700' },
    CLIENT_RESPONDED: { label: 'Client responded', classes: 'bg-indigo-50 border-indigo-200 text-indigo-700' },
    COMPLETED: { label: 'Completed', classes: 'bg-emerald-50 border-emerald-200 text-emerald-700' },
    CANCELLED: { label: 'Cancelled', classes: 'bg-slate-100 border-slate-200 text-slate-600' },
};

function clientRequestStatus(status) {
    return CLIENT_REQUEST_STATUSES[status] ?? {
        label: status?.replace(/_/g, ' ') ?? 'Unknown',
        classes: 'bg-slate-100 border-slate-200 text-slate-600',
    };
}

function clientRequestLink(link) {
    if (!link) return null;
    const now = Date.now();
    const expiresAt = link.expires_at ? new Date(link.expires_at) : null;
    const isExpired = link.status === 'EXPIRED' || (expiresAt && !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() <= now);
    const isRevoked = link.revoked_at || link.status === 'REVOKED';
    const state = isRevoked ? 'revoked' : isExpired ? 'expired' : 'active';

    return { ...link, state, expiresAt };
}

function ClientRequestAccess({ request, canIssue, canRevoke, onMutate }) {
    const [loading, setLoading] = useState(null);
    const [error, setError] = useState('');
    const links = (request.access_links ?? []).map(clientRequestLink).filter(Boolean);
    const link = links[links.length - 1] ?? null;
    const routeAction = link && link.state === 'active'
        ? 'referrals.client-requests.access.revoke'
        : link
            ? 'referrals.client-requests.access.reissue'
            : 'referrals.client-requests.access.issue';
    const actionLabel = link?.state === 'active' ? 'Revoke link' : link ? 'Issue replacement' : 'Issue access link';
    const canAct = link?.state === 'active' ? canRevoke : canIssue;

    function submitAccessAction() {
        if (!canAct || loading) return;
        setError('');
        setLoading(routeAction);
        const params = routeAction.endsWith('revoke') ? [link.id] : [request.id];
        router.post(route(routeAction, params), {}, {
            preserveScroll: true,
            onSuccess: onMutate,
            onError: (errors) => setError(Object.values(errors ?? {}).flat().find(Boolean) || 'Unable to update client access.'),
            onFinish: () => setLoading(null),
        });
    }

    return (
        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-slate-500">Client access</p>
                    {!link && <p className="mt-1 text-[11px] text-slate-600">No access link has been issued yet.</p>}
                    {link?.state === 'active' && (
                        <p className="mt-1 text-[11px] text-emerald-700">
                            Active link{link.expires_at ? ` · Expires ${formatDisplayDateTime(link.expires_at)}` : ''}
                        </p>
                    )}
                    {link?.state === 'expired' && <p className="mt-1 text-[11px] text-amber-700">The previous link has expired. A replacement link can be issued.</p>}
                    {link?.state === 'revoked' && <p className="mt-1 text-[11px] text-slate-600">The previous link was revoked. A replacement link can be issued.</p>}
                    {link && (
                        <p className="mt-1 text-[10px] text-slate-400">
                            Used {link.use_count ?? 0} time{link.use_count === 1 ? '' : 's'}
                            {link.first_used_at ? ` · First used ${formatDisplayDateTime(link.first_used_at)}` : ''}
                            {link.last_used_at ? ` · Last used ${formatDisplayDateTime(link.last_used_at)}` : ''}
                        </p>
                    )}
                </div>
                {canAct && (
                    <button
                        type="button"
                        onClick={submitAccessAction}
                        disabled={!!loading}
                        className={`h-[28px] shrink-0 rounded-md px-3 text-[10px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${link?.state === 'active' ? 'border border-red-200 bg-white text-red-700 hover:bg-red-50' : 'border border-blue-900 bg-blue-900 text-white hover:bg-blue-800'}`}
                    >
                        {loading ? 'Working…' : actionLabel}
                    </button>
                )}
            </div>
            {error && <p role="alert" className="mt-2 text-[10px] font-semibold text-red-700">{error}</p>}
            {link?.state !== 'active' && canIssue && (
                <p className="mt-2 text-[10px] text-slate-400">The client will receive a secure notification through the registered contact channel.</p>
            )}
        </div>
    );
}

/** Compact image thumbnail for client-request attachment previews. */
function AttachmentThumb({ attachment, href, onPreview }) {
    const [failed, setFailed] = useState(false);

    if (failed) {
        return <span className="material-symbols-outlined shrink-0 text-[13px] text-slate-400">broken_image</span>;
    }

    return (
        <button
            type="button"
            onClick={onPreview}
            aria-label={`Preview ${attachment.file_name}`}
            title={`Preview ${attachment.file_name}`}
            className="shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100"
        >
            <img
                src={href}
                alt=""
                loading="lazy"
                onError={() => setFailed(true)}
                className="h-11 w-11 object-cover transition-opacity hover:opacity-80"
            />
        </button>
    );
}

function ClientRequestCard({ request, permissions, isOversight, onMutate, embedded = false, activeAgencies = [] }) {
    const [reviewAttachment, setReviewAttachment] = useState(null);
    const [reviewDraft, setReviewDraft] = useState({});
    const [reviewLoading, setReviewLoading] = useState(null);
    const [reply, setReply] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(null);
    const [preview, setPreview] = useState(null);
    const status = clientRequestStatus(request.status);
    const isTerminal = ['COMPLETED', 'CANCELLED'].includes(request.status);

    function reloadRequests() {
        router.reload({ only: ['clientRequestHistory', 'clientRequestPermissions', 'timeline'], preserveScroll: true });
    }

    function submit(routeName, params, data = {}) {
        setError('');
        setLoading(routeName);
        router.post(route(routeName, params), data, {
            preserveScroll: true,
            onSuccess: reloadRequests,
            onError: (errors) => setError(Object.values(errors ?? {}).flat().find(Boolean) || 'Unable to complete this action.'),
            onFinish: () => setLoading(null),
        });
    }

    function openReview(attachment) {
        setReviewAttachment(attachment);
        setReviewDraft({
            status: attachment.review_status ?? 'PENDING',
            visibility: attachment.visibility ?? 'HIDDEN',
            agencyIds: [],
        });
    }

    function saveReview() {
        if (!reviewAttachment || reviewLoading || !permissions.canReply) return;
        setReviewLoading(reviewAttachment.id);
        router.patch(route('referrals.client-requests.attachments.review', [reviewAttachment.id]), {
            review_status: reviewDraft.status,
            visibility: reviewDraft.visibility,
            agency_ids: reviewDraft.visibility === 'SELECTED' ? (reviewDraft.agencyIds ?? []) : [],
        }, {
            preserveScroll: true,
            onSuccess: () => { setReviewAttachment(null); reloadRequests(); },
            onError: (errors) => setError(Object.values(errors ?? {}).flat().find(Boolean) || 'Unable to review document.'),
            onFinish: () => setReviewLoading(null),
        });
    }

    function sendReply(event) {
        event.preventDefault();
        const body = reply.trim();
        if (!body || loading || !permissions.canReply) return;
        submit('referrals.client-requests.messages.store', [request.id], { body });
        setReply('');
    }

    const items = request.items ?? [];
    const messages = request.messages ?? [];
    const isChecklistAttachment = (attachment) => attachment.request_item_id && items.some((item) => item.id === attachment.request_item_id);
    const attachmentsByItem = messages.flatMap((message) => message.attachments ?? []).reduce((grouped, attachment) => {
        if (isChecklistAttachment(attachment)) (grouped[attachment.request_item_id] ??= []).push(attachment);
        return grouped;
    }, {});
    const visibleMessages = messages.filter((message) => message.body || message.attachments?.some((attachment) => !isChecklistAttachment(attachment)));
    const reviewAttachmentHref = reviewAttachment ? route('referrals.client-requests.attachments.download', [request.referral_id, reviewAttachment.id]) : null;

    return (
        <article className={embedded ? 'flex h-full min-w-0 flex-col rounded-none border-0 bg-white p-2 shadow-none' : 'rounded-md border border-slate-200 bg-white p-3 shadow-sm'}>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-[13px] font-bold text-slate-900">{request.title}</h4>
                        <span className={`inline-flex rounded-md border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider ${status.classes}`}>{status.label}</span>
                    </div>
                    <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.1em] text-slate-400">{CLIENT_REQUEST_TYPES[request.type] ?? 'Client request'}</p>
                </div>
                {request.due_at && <p className="shrink-0 text-[10px] text-slate-500">Due {formatDisplayDateTime(request.due_at)}</p>}
            </div>

            {request.instructions && <p className="mt-3 whitespace-pre-wrap text-[12px] leading-5 text-slate-600">{request.instructions}</p>}

            {items.length > 0 && (
                <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5">
                    <h3 className="text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 mb-2">Requirements &amp; uploads</h3>
                    <ul className="divide-y divide-slate-200">
                        {items.map((item) => <li key={item.id ?? item.sort_order ?? item.label} className="py-2 text-[11px] text-slate-700"><div className="flex items-center gap-2"><span aria-hidden="true" className="material-symbols-outlined text-[14px] text-slate-400">description</span><span className="min-w-0 flex-1">{item.label}</span></div>{attachmentsByItem[item.id]?.map((attachment) => { const href = route('referrals.client-requests.attachments.download', [request.referral_id, attachment.id]); const fileType = typeof attachment.file_type === 'string' ? attachment.file_type : ''; const isImage = fileType.startsWith('image/'); const isPdf = fileType === 'application/pdf'; return <div key={attachment.id} className="mt-1 ml-5 flex flex-wrap items-center gap-2">{isImage ? <AttachmentThumb attachment={attachment} href={href} onPreview={() => setPreview(attachment)} /> : isPdf ? <button type="button" onClick={() => setPreview(attachment)} aria-label={`Preview ${attachment.file_name}`} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50"><span className="material-symbols-outlined text-[13px]">picture_as_pdf</span>Preview</button> : null}<a href={href} className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-900 hover:underline"><span className="material-symbols-outlined text-[13px]">attach_file</span>{attachment.file_name}</a>{attachment.size > 0 && <span className="font-normal text-slate-400">{formatDisplayBytes(attachment.size)}</span>}{!isOversight && permissions.canReply && attachment.request_item_id && <button type="button" onClick={() => openReview(attachment)} className="ml-2 inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"><span className="material-symbols-outlined text-[13px]">edit_note</span>Review</button>}</div>; })}</li>)}
                    </ul>
                </div>
            )}

            <div className="mt-3 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2 pt-3">
                    <h3 className="text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500">Messages</h3>
                    {visibleMessages.length > 0 && (
                        <span className="rounded-full bg-blue-900/10 px-2 py-0.5 text-[9px] font-bold text-blue-900">
                            {visibleMessages.length} {visibleMessages.length === 1 ? 'message' : 'messages'}
                        </span>
                    )}
                </div>

                <div className="mt-2 max-h-[24rem] overflow-y-auto overscroll-contain bg-slate-50/50 px-2.5 py-3">
                    {visibleMessages.length > 0 ? (
                        <div className="space-y-3.5">
                            {visibleMessages.map((message) => {
                                const isOwn = message.sender_kind === 'AGENCY_USER';
                                const senderName = isOwn ? 'Agency' : 'Client';
                                return (
                                    <article key={message.id} className={`flex items-end gap-2 ${isOwn ? 'flex-row-reverse' : ''}`}>
                                        <span
                                            aria-hidden="true"
                                            className={`relative flex h-6 w-6 shrink-0 select-none items-center justify-center rounded-full text-[10px] font-bold ${isOwn ? 'bg-blue-900 text-white' : 'bg-slate-200 text-slate-600'}`}
                                        >
                                            {senderName.charAt(0)}
                                            {message.sender_avatar_url && <img src={message.sender_avatar_url} alt="" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(event) => { event.currentTarget.hidden = true; }} />}
                                        </span>
                                        <div className={`flex max-w-[85%] flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
                                            <div className={`rounded-lg px-3 py-2 text-[12px] leading-relaxed shadow-sm ${isOwn ? 'rounded-br-sm bg-blue-900 text-white' : 'rounded-bl-sm border border-slate-200 bg-white text-slate-700'}`}>
                                                {message.body && <p className="whitespace-pre-wrap">{message.body}</p>}
                                                {message.attachments?.some((attachment) => !isChecklistAttachment(attachment)) && (
                                                    <div className="mt-2 space-y-1.5">
                                                        {message.attachments.filter((attachment) => !isChecklistAttachment(attachment)).map((attachment) => {
                                                            const downloadHref = route('referrals.client-requests.attachments.download', [request.referral_id, attachment.id]);
                                                            const fileType = typeof attachment.file_type === 'string' ? attachment.file_type : '';
                                                            const isImage = fileType.startsWith('image/');
                                                            const isPdf = fileType === 'application/pdf';
                                                            return (
                                                                <div key={attachment.id} className="flex items-center gap-1.5">
                                                                    {!isOwn && attachment.request_item_id && (
                                                                         <button type="button" onClick={() => openReview(attachment)} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"><span className="material-symbols-outlined text-[13px]">edit_note</span>Review</button>
                                                                     )}
                                                                     {isImage
                                                                        ? <AttachmentThumb attachment={attachment} href={downloadHref} onPreview={() => setPreview(attachment)} />
                                                                        : isPdf
                                                                            ? <button type="button" onClick={() => setPreview(attachment)} aria-label={`Preview ${attachment.file_name}`} title={`Preview ${attachment.file_name}`} className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition-colors ${isOwn ? 'border-white/20 bg-white/10 text-blue-100 hover:bg-white/20' : 'border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200'}`}>
                                                                                <span className="material-symbols-outlined text-[15px]">picture_as_pdf</span>
                                                                            </button>
                                                                            : <span className="material-symbols-outlined shrink-0 text-[13px] text-slate-400">description</span>}
                                                                    <a href={downloadHref} className={`flex min-w-0 items-center gap-1.5 text-[10px] font-semibold hover:underline ${isOwn ? 'text-blue-100' : 'text-blue-900'}`}>
                                                                        <span className="truncate">{attachment.file_name}</span>
                                                                        {attachment.size > 0 && <span className={`shrink-0 text-[9px] font-normal ${isOwn ? 'text-blue-200' : 'text-slate-400'}`}>{formatDisplayBytes(attachment.size)}</span>}
                                                                    </a>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                            <p className={`mt-1 text-[9px] text-slate-400 ${isOwn ? 'text-right' : ''}`}>{senderName} · {formatDisplayDateTime(message.created_at)}</p>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="flex flex-col items-center justify-center py-6 text-center">
                            <span aria-hidden="true" className="material-symbols-outlined text-[22px] text-slate-300">forum</span>
                            <p className="mt-1.5 text-[11px] text-slate-500">
                                {!isOversight && permissions.canReply && !isTerminal ? 'No messages yet. Use the reply box below to start the conversation.' : 'No messages yet.'}
                            </p>
                        </div>
                    )}
                </div>
            </div>

            {!isOversight && permissions.canReply && !isTerminal && (
                <form onSubmit={sendReply} className="mt-3 border-t border-slate-200 pt-3">
                    <label htmlFor={`request-reply-${request.id}`} className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-slate-500">Reply to client</label>
                    <textarea id={`request-reply-${request.id}`} value={reply} onChange={(event) => { setReply(event.target.value); setError(''); }} rows={2} disabled={!!loading} className="mt-1.5 w-full resize-none rounded-md border border-slate-200 px-3 py-2 text-[12px] text-slate-700 outline-none focus:border-blue-900 focus:ring-1 focus:ring-blue-900/20 disabled:opacity-60" placeholder="Write a reply…" />
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[10px] text-slate-400">Your reply will be shared with the client.</p>
                        <button type="submit" disabled={!!loading || !reply.trim()} className="inline-flex h-[28px] items-center gap-1.5 rounded-md bg-blue-900 px-3 text-[10px] font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60">
                            <span aria-hidden="true" className="material-symbols-outlined text-[13px]">{loading === 'referrals.client-requests.messages.store' ? 'progress_activity' : 'send'}</span>
                            {loading === 'referrals.client-requests.messages.store' ? 'Sending…' : 'Send reply'}
                        </button>
                    </div>
                </form>
            )}

            {error && <p role="alert" className="mt-2 text-[10px] font-semibold text-red-700">{error}</p>}

            {!isOversight && permissions.canTransition && (
                <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-200 pt-3">
                    {!isTerminal && <button type="button" onClick={() => submit('referrals.client-requests.complete', [request.id])} disabled={!!loading} className="h-[28px] rounded-md border border-emerald-200 bg-emerald-50 px-3 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60">{loading === 'referrals.client-requests.complete' ? 'Working…' : 'Complete'}</button>}
                    {!isTerminal && <button type="button" onClick={() => submit('referrals.client-requests.cancel', [request.id])} disabled={!!loading} className="h-[28px] rounded-md border border-red-200 bg-red-50 px-3 text-[10px] font-bold text-red-700 hover:bg-red-100 disabled:opacity-60">{loading === 'referrals.client-requests.cancel' ? 'Working…' : 'Cancel'}</button>}
                    {isTerminal && <button type="button" onClick={() => submit('referrals.client-requests.reopen', [request.id])} disabled={!!loading} className="h-[28px] rounded-md border border-blue-200 bg-blue-50 px-3 text-[10px] font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-60">{loading === 'referrals.client-requests.reopen' ? 'Working…' : 'Reopen'}</button>}
                </div>
            )}

            <ClientRequestAccess request={request} canIssue={!isOversight && permissions.canCreate} canRevoke={permissions.canRevokeAccess} onMutate={onMutate} />

            <Modal show={preview !== null} maxWidth="2xl" onClose={() => setPreview(null)}>
                {preview && (
                    <div className="bg-white">
                        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
                            <div className="min-w-0">
                                <p className="truncate text-[12px] font-bold text-slate-800">{preview.file_name}</p>
                                {preview.size > 0 && <p className="text-[10px] text-slate-400">{formatDisplayBytes(preview.size)}</p>}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                                <a href={route('referrals.client-requests.attachments.download', [request.referral_id, preview.id])} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-bold text-blue-900 transition-colors hover:bg-blue-50">
                                    <span className="material-symbols-outlined text-[14px]">download</span>
                                    Download
                                </a>
                                <button type="button" onClick={() => setPreview(null)} aria-label="Close preview" className="inline-flex items-center justify-center rounded-md p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700">
                                    <span className="material-symbols-outlined text-[16px]">close</span>
                                </button>
                            </div>
                        </div>
                        <div className="flex max-h-[70vh] items-center justify-center overflow-auto bg-slate-100 p-3">
                            {typeof preview.file_type === 'string' && preview.file_type.startsWith('image/') ? (
                                <img
                                    src={route('referrals.client-requests.attachments.download', [request.referral_id, preview.id])}
                                    alt={preview.file_name}
                                    className="max-h-[65vh] max-w-full object-contain"
                                />
                            ) : (
                                <iframe
                                    src={route('referrals.client-requests.attachments.download', [request.referral_id, preview.id])}
                                    title={preview.file_name}
                                    className="h-[65vh] w-full rounded-md border-0 bg-white"
                                />
                            )}
                        </div>
                    </div>
                )}
            </Modal>

            {reviewAttachment && (
                <Modal show={!!reviewAttachment} maxWidth="2xl" onClose={() => setReviewAttachment(null)}>
                    <div className="bg-white">
                        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
                            <div className="min-w-0">
                                <p className="truncate text-[12px] font-bold text-slate-800">{reviewAttachment.file_name}</p>
                                {reviewAttachment.size > 0 && <p className="text-[10px] text-slate-400">{formatDisplayBytes(reviewAttachment.size)}</p>}
                            </div>
                            <button type="button" onClick={() => setReviewAttachment(null)} aria-label="Close review" className="inline-flex items-center justify-center rounded-md p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700">
                                <span className="material-symbols-outlined text-[16px]">close</span>
                            </button>
                        </div>
                        {(() => {
                            const fileType = typeof reviewAttachment.file_type === 'string' ? reviewAttachment.file_type : '';
                            const isImage = fileType.startsWith('image/');
                            const isPdf = fileType === 'application/pdf';
                            const preview = isImage ? (
                                <img src={reviewAttachmentHref} alt={reviewAttachment.file_name} className="max-h-[65vh] max-w-full object-contain" />
                            ) : isPdf ? (
                                <iframe src={reviewAttachmentHref} title={reviewAttachment.file_name} className="h-[65vh] w-full rounded-md border-0 bg-white" />
                            ) : (
                                <div className="flex flex-col items-center justify-center text-slate-500">
                                    <span className="material-symbols-outlined text-[40px] mb-2">description</span>
                                    <p className="text-[12px]">{reviewAttachment.file_name}</p>
                                </div>
                            );
                            return (
                                <>
                                    {preview}
                                </>
                            );
                        })()}
                        <div className="border-t border-slate-200 bg-slate-50 px-4 py-3">
                            <div className="space-y-2">
                                <div className="flex items-center gap-2">
                                    <label className="text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 w-20 shrink-0">Decision</label>
                                    <Select value={reviewDraft.status} onChange={(event) => setReviewDraft({ ...reviewDraft, status: event.target.value })} className="flex-1 text-[11px]">
                                        <option value="PENDING">Pending</option>
                                        <option value="ACCEPTED">Accept</option>
                                        <option value="REJECTED">Reject</option>
                                        <option value="NEEDS_REVISION">Needs revision</option>
                                    </Select>
                                </div>
                                <div className="flex items-center gap-2">
                                    <label className="text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 w-20 shrink-0">Visibility</label>
                                    <Select value={reviewDraft.visibility} onChange={(event) => setReviewDraft({ ...reviewDraft, visibility: event.target.value })} className="flex-1 text-[11px]">
                                        <option value="HIDDEN">Hidden</option>
                                        <option value="ALL">All agencies</option>
                                        <option value="SELECTED">Selected agencies</option>
                                    </Select>
                                </div>
                                {reviewDraft.visibility === 'SELECTED' && (
                                    <div className="flex items-center gap-2">
                                        <label className="text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 w-20 shrink-0">Agencies</label>
                                        <Select multiple value={reviewDraft.agencyIds} onChange={(event) => setReviewDraft({ ...reviewDraft, agencyIds: Array.from(event.target.selectedOptions, (option) => option.value) })} className="flex-1 text-[11px]">
                                            {activeAgencies.map((agency) => <option key={agency.id} value={agency.id}>{agency.name}</option>)}
                                        </Select>
                                    </div>
                                )}
                            </div>
                            <div className="mt-3 flex items-center gap-2 justify-end">
                                <a href={reviewAttachmentHref} download={reviewAttachment.file_name} className="inline-flex h-[28px] items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1 text-[10px] font-semibold text-blue-900 hover:bg-blue-50">
                                    <span className="material-symbols-outlined text-[14px]">download</span>Download
                                </a>
                                <button type="button" onClick={saveReview} disabled={reviewLoading} className="inline-flex h-[28px] items-center gap-1.5 rounded-md bg-blue-900 px-3 text-[10px] font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60">
                                    {reviewLoading ? 'Saving…' : 'Save review'}
                                </button>
                            </div>
                        </div>
                    </div>
                </Modal>
            )}
        </article>
    );
}

function ClientRequestsSection({ referral, requests, permissions, isReceivingAgency, isCaseManager, isAdmin, activeAgencies = [] }) {
    const [showCreate, setShowCreate] = useState(false);
    const [selectedRequestId, setSelectedRequestId] = useState(null);
    const requestDefaults = useMemo(() => ({ type: 'DOCUMENT_REQUEST', title: '', instructions: '', due_at: '', checklist: [''], selected_requirement_ids: [] }), [referral.id]);
    const createForm = useForm(requestDefaults);
    const referralRequirements = referral.service_requirements ?? [];
    const [selectedRequirements, setSelectedRequirements] = useState([]);
    const requestFields = useMemo(() => ['type', 'title', 'instructions', 'due_at', 'checklist', 'selected_requirement_ids'], []);
    const page = usePage();
    const requestData = { ...createForm.data, selected_requirement_ids: selectedRequirements.map((item) => String(item.id)) };
    const requestDraftSetData = (data) => { const { selected_requirement_ids: ids = [], ...formData } = data; createForm.setData(formData); setSelectedRequirements(referralRequirements.filter((item) => ids.includes(String(item.id)))); };
    const requestDraft = useSessionDraft({ userId: page.props.auth?.user?.id, formKey: 'referral-client-request', recordId: referral.id, data: requestData, setData: requestDraftSetData, defaults: requestDefaults, fields: requestFields, shapes: { checklist: [''] } });
    const isOversight = isAdmin;
    const canCreate = isReceivingAgency && permissions.canCreate;
    const activeRequest = requests.find((request) => request.id === selectedRequestId) ?? requests[0];
    const reloadRequests = () => router.reload({ only: ['clientRequestHistory', 'clientRequestPermissions', 'timeline'], preserveScroll: true });

    function submitCreate(event) {
        event.preventDefault();
        createForm.transform((data) => ({ ...data, checklist: data.type === 'DOCUMENT_REQUEST' ? [...Object.values(selectedRequirements.reduce((grouped, item) => { const canonicalKey = item.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); grouped[canonicalKey] ??= { label: item.name, description: item.description, source_requirement_id: item.id, source_requirement_ids: [] }; grouped[canonicalKey].source_requirement_ids.push(item.id); return grouped; }, {})), ...data.checklist.map((item) => item.trim()).filter(Boolean)] : undefined }));
        createForm.post(route('referrals.client-requests.store', [referral.id]), {
            preserveScroll: true,
            onSuccess: () => { requestDraft.onSuccess(); setShowCreate(false); createForm.reset(); setSelectedRequirements([]); reloadRequests(); },
        });
    }

    return (
        <>
            <CardSection title="Client Requests" className="[&>h3]:text-gray-800 [&>h3]:tracking-[0.14em]">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-slate-500">Secure requests and replies shared with the client.</p>
                    {canCreate && <button type="button" onClick={() => setShowCreate(true)} className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-blue-900 bg-blue-900 px-3 text-[10px] font-bold text-white hover:bg-blue-800"><span className="material-symbols-outlined text-[14px]">add</span>Request client</button>}
                </div>
                {isOversight && <div className="mb-3 flex items-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2"><span className="material-symbols-outlined text-[16px] text-sky-700">visibility</span><p className="text-[11px] font-semibold text-sky-800">Oversight view — request history and messages are read-only.</p></div>}
                {requests.length > 1 ? (
                    <div className="overflow-hidden rounded-md border border-slate-200 bg-white md:grid md:grid-cols-[17rem_minmax(0,1fr)]">
                        <aside className="flex flex-col border-b border-slate-200 bg-slate-50/70 md:border-b-0 md:border-r">
                            <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2.5">
                                <span aria-hidden="true" className="material-symbols-outlined text-[15px] text-slate-400">forum</span>
                                <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-slate-500">Conversations</p>
                                <span className="ml-auto rounded-full bg-blue-900/10 px-2 py-0.5 text-[9px] font-bold text-blue-900">{requests.length}</span>
                            </div>
                            <ul className="max-h-[26rem] overflow-y-auto overscroll-contain">
                                {requests.map((request) => {
                                    const itemStatus = clientRequestStatus(request.status);
                                    const isActive = request.id === activeRequest.id;
                                    const lastMessage = request.messages?.[request.messages.length - 1];
                                    const lastSender = lastMessage ? (lastMessage.sender_kind === 'CLIENT_ACCESS' ? 'Client' : 'Agency') : null;
                                    return (
                                        <li key={request.id}>
                                            <button
                                                type="button"
                                                onClick={() => setSelectedRequestId(request.id)}
                                                aria-current={isActive ? 'true' : undefined}
                                                className={`w-full border-l-2 px-3 py-2.5 text-left transition-colors ${isActive ? 'border-blue-900 bg-blue-50/70' : 'border-transparent hover:bg-slate-100'}`}
                                            >
                                                <div className="flex items-center justify-between gap-2">
                                                    <p className={`min-w-0 truncate text-[12px] font-bold ${isActive ? 'text-blue-900' : 'text-slate-800'}`}>{request.title}</p>
                                                    <span className={`shrink-0 rounded-full border px-1.5 py-px text-[8px] font-bold uppercase tracking-wide ${itemStatus.classes}`}>{itemStatus.label}</span>
                                                </div>
                                                <p className="mt-0.5 truncate text-[10px] text-slate-400">
                                                    {CLIENT_REQUEST_TYPES[request.type] ?? 'Client request'}
                                                    {lastMessage?.body ? ` · ${lastSender}: ${lastMessage.body}` : ''}
                                                </p>
                                                <p className="mt-0.5 text-[9px] text-slate-400">{request.messages?.length ?? 0} {request.messages?.length === 1 ? 'message' : 'messages'}{request.due_at ? ` · Due ${formatDisplayDateTime(request.due_at)}` : ''}</p>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </aside>
                        <div className="min-w-0">
                            <ClientRequestCard key={activeRequest.id} request={activeRequest} permissions={permissions} isOversight={isOversight} onMutate={reloadRequests} activeAgencies={activeAgencies} embedded />
                        </div>
                    </div>
                ) : requests.length === 1 ? (
                    <ClientRequestCard request={activeRequest} permissions={permissions} isOversight={isOversight} onMutate={reloadRequests} activeAgencies={activeAgencies} />
                ) : <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-slate-200 py-7 text-center"><span className="material-symbols-outlined text-[24px] text-slate-300">inbox</span><p className="mt-2 text-[11px] font-semibold text-slate-500">No client requests yet</p><p className="mt-1 text-[10px] text-slate-400">Requests created here will appear in this history.</p></div>}
            </CardSection>

            {showCreate && createPortal(
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/40 p-4" onClick={() => setShowCreate(false)}>
                    <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-lg owb-modal-animate" onClick={(event) => event.stopPropagation()}>
                        <div className="border-b border-slate-200 px-5 py-4"><h3 className="text-[16px] font-extrabold text-slate-900">Request client</h3><p className="mt-1 text-[12px] text-slate-500">Ask the client for information or documents needed by the agency.</p></div>
                        <form onSubmit={submitCreate}>
                            <div className="space-y-4 px-5 py-4">
                                <DraftControls status={requestDraft.status} onClear={requestDraft.clear} />
                                <div><label htmlFor="client_request_type" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Request type *</label><Select id="client_request_type" value={createForm.data.type} onChange={(event) => createForm.setData('type', event.target.value)} className="h-10 w-full px-3 text-sm"><option value="DOCUMENT_REQUEST">Document request</option><option value="QUESTION">Question</option><option value="INFORMATION_UPDATE">Information update</option></Select><InputError message={createForm.errors.type} className="mt-1" /></div>
                                <div><label htmlFor="client_request_title" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Title *</label><input id="client_request_title" value={createForm.data.title} onChange={(event) => createForm.setData('title', event.target.value)} className="h-10 w-full px-3 text-sm" /><InputError message={createForm.errors.title} className="mt-1" /></div>
                                <div><label htmlFor="client_request_instructions" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Instructions *</label><textarea id="client_request_instructions" rows={3} value={createForm.data.instructions} onChange={(event) => createForm.setData('instructions', event.target.value)} className="w-full resize-none rounded border border-slate-300 px-3 py-2 text-sm text-slate-700 outline-none focus:border-blue-700 focus:ring-1 focus:ring-blue-700" /><InputError message={createForm.errors.instructions} className="mt-1" /></div>
                                <div><label htmlFor="client_request_due_at" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Due date <span className="font-normal normal-case text-slate-400">(optional)</span></label><input id="client_request_due_at" type="date" value={createForm.data.due_at} onChange={(event) => createForm.setData('due_at', event.target.value)} min={tomorrowDate()} className="h-10 rounded border border-slate-300 px-3 text-sm text-slate-700 outline-none focus:border-blue-700 focus:ring-1 focus:ring-blue-700" /><InputError message={createForm.errors.due_at} className="mt-1" /></div>
                                {createForm.data.type === 'DOCUMENT_REQUEST' && <div>{referralRequirements.length > 0 && <div className="mb-3 rounded border border-indigo-100 bg-indigo-50/40 p-2.5"><p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-indigo-700">Referral requirements</p><div className="space-y-1.5">{referralRequirements.map((item) => <label key={item.id} className="flex items-start gap-2 text-[11px] text-slate-700"><input type="checkbox" checked={selectedRequirements.some((selected) => selected.id === item.id)} onChange={(event) => setSelectedRequirements((current) => event.target.checked ? [...current, item] : current.filter((selected) => selected.id !== item.id))} /><span>{item.name}</span></label>)}</div></div>}<div><div className="mb-1.5 flex items-center justify-between"><label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600">Checklist <span className="text-red-600">*</span></label><button type="button" onClick={() => createForm.setData('checklist', [...createForm.data.checklist, ''])} className="text-[10px] font-bold text-blue-900 hover:underline">+ Add item</button></div><p className="mb-1 text-[10px] text-slate-500">Add at least one requirement.</p><div className="space-y-2">{createForm.data.checklist.map((item, index) => <div key={index} className="flex gap-2"><input aria-label={`Checklist item ${index + 1}`} value={item} onChange={(event) => { const next = [...createForm.data.checklist]; next[index] = event.target.value; createForm.setData('checklist', next); }} className="h-9 min-w-0 flex-1 rounded border border-slate-300 px-3 text-[12px] text-slate-700" placeholder="Document or item needed" />{createForm.data.checklist.length > 1 && <button type="button" onClick={() => createForm.setData('checklist', createForm.data.checklist.filter((_, itemIndex) => itemIndex !== index))} className="text-[18px] text-slate-400">×</button>}</div>)}<InputError message={Object.entries(createForm.errors).filter(([key]) => key.startsWith('checklist.')).map(([, message]) => message).join(' ')} className="mt-1" /></div></div></div>}
                            </div>
                            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3"><button type="button" onClick={() => setShowCreate(false)} className="h-9 rounded border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button><button type="submit" disabled={createForm.processing || !createForm.data.title.trim() || !createForm.data.instructions.trim()} className="h-9 rounded bg-blue-900 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{createForm.processing ? 'Creating…' : 'Create request'}</button></div>
                        </form>
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
}

function ServiceCard({ service, referral, canUpdateServiceStatus, canRemoveService, serviceRequirements }) {
    const [isExpanded, setIsExpanded] = useState(false);
    const [statusSubmitting, setStatusSubmitting] = useState(false);
    const [statusError, setStatusError] = useState('');
    const [showStatusForm, setShowStatusForm] = useState(false);
    const [nextStatus, setNextStatus] = useState('');
    const [statusTitle, setStatusTitle] = useState('');
    const [statusReason, setStatusReason] = useState('');
    const [statusOccurredAt, setStatusOccurredAt] = useState('');
    const [removalReason, setRemovalReason] = useState('');
    const serviceStatus = service.pivot?.status ?? 'ASSIGNED';
    const serviceStatusLabels = { ASSIGNED: 'Assigned', PENDING: 'Pending', PROCESSING: 'In progress', FOR_COMPLIANCE: 'Waiting for requirements', COMPLETED: 'Completed', REJECTED: 'Unable to proceed' };
    const transitions = { ASSIGNED: ['PROCESSING', 'REJECTED'], PENDING: ['PROCESSING', 'REJECTED'], PROCESSING: ['FOR_COMPLIANCE', 'COMPLETED', 'REJECTED'], FOR_COMPLIANCE: ['PROCESSING', 'COMPLETED', 'REJECTED'] };
    const allowedStatuses = transitions[serviceStatus] ?? [];
    const canOpenServiceUpdate = canUpdateServiceStatus && ['PROCESSING', 'FOR_COMPLIANCE'].includes(referral.status) && !['COMPLETED', 'REJECTED'].includes(serviceStatus);
    const canModifyRequirements = canUpdateServiceStatus && !['COMPLETED', 'REJECTED'].includes(referral.status) && !['COMPLETED', 'REJECTED'].includes(serviceStatus);
    const needsStatusReason = ['FOR_COMPLIANCE', 'REJECTED'].includes(nextStatus);
    const canSubmitServiceUpdate = !!(nextStatus || statusTitle.trim()) && (!needsStatusReason || statusReason.trim());

    function openServiceUpdate() {
        setNextStatus('');
        setStatusTitle('');
        setStatusReason('');
        setStatusOccurredAt(localDateTimeValue());
        setStatusError('');
        setShowStatusForm(true);
    }

    function submitServiceStatus(event) {
        event.preventDefault();
        if (!canOpenServiceUpdate || statusSubmitting || !canSubmitServiceUpdate) return;
        setStatusError('');
        setStatusSubmitting(true);
        router.patch(route('referrals.services.status', [referral.id, service.id]), {
            status: nextStatus || null,
            title: statusTitle.trim() || null,
            reason: statusReason.trim() || null,
            occurred_at: statusOccurredAt || null,
            updated_at: service.pivot?.updated_at,
        }, {
            preserveScroll: true,
            onSuccess: () => { setShowStatusForm(false); setStatusTitle(''); setStatusReason(''); setNextStatus(''); },
            onError: (errors) => setStatusError(Object.values(errors ?? {}).flat().find(Boolean) || 'Unable to save this service update.'),
            onFinish: () => setStatusSubmitting(false),
        });
    }
    const [removeConfirmationOpen, setRemoveConfirmationOpen] = useState(false);
    const [isAdding, setIsAdding] = useState(false);
    const [newRequirementName, setNewRequirementName] = useState('');
    const [editingId, setEditingId] = useState(null);
    const [editName, setEditName] = useState('');
    const [requirementError, setRequirementError] = useState('');
    const [pendingRequirementDelete, setPendingRequirementDelete] = useState(null);
    const [deletingRequirement, setDeletingRequirement] = useState(false);
    function handleAddRequirement() {
        if (!newRequirementName.trim()) {
            setRequirementError('Enter a requirement name before adding.');
            return;
        }
        setRequirementError('');
        router.post(route('referrals.services.requirements.add', [referral.id, service.id]), {
            name: newRequirementName.trim(),
        }, {
            preserveScroll: true,
            onFinish: () => { setIsAdding(false); setNewRequirementName(''); },
        });
    }

    function handleUpdateRequirement(requirementId) {
        if (!editName.trim()) {
            setRequirementError('Enter a requirement name before saving.');
            return;
        }
        setRequirementError('');
        router.patch(route('referrals.services.requirements.update', [referral.id, service.id, requirementId]), {
            name: editName.trim(),
        }, {
            preserveScroll: true,
            onFinish: () => { setEditingId(null); setEditName(''); },
        });
    }

    function handleDeleteRequirement() {
        if (!pendingRequirementDelete || deletingRequirement) return;
        setRequirementError('');
        setDeletingRequirement(true);
        router.delete(route('referrals.services.requirements.delete', [referral.id, service.id, pendingRequirementDelete.id]), {
            preserveScroll: true,
            onError: (errors) => setRequirementError(Object.values(errors ?? {}).flat().find(Boolean) || 'Unable to delete requirement.'),
            onFinish: () => { setDeletingRequirement(false); setPendingRequirementDelete(null); },
        });
    }

    return (
        <div className="rounded-md border border-slate-200 bg-slate-50">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setIsExpanded(!isExpanded)}
                        className="flex items-center gap-1.5 text-[12px] font-medium text-slate-700 hover:text-slate-900"
                    >
                        <span className="material-symbols-outlined text-[14px] text-slate-400">
                            {isExpanded ? 'expand_less' : 'expand_more'}
                        </span>
                        {service.name}
                        <span className="text-[10px] text-slate-400">({serviceRequirements.length} requirements)</span>
                    </button>
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold ${serviceStatus === 'COMPLETED' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : serviceStatus === 'PROCESSING' ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600'}`}>
                        {serviceStatusLabels[serviceStatus] ?? serviceStatus.replaceAll('_', ' ')}
                    </span>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                    {canRemoveService && service.pivot?.removed_at == null && serviceStatus !== 'COMPLETED' && (
                        <button
                            type="button"
                            onClick={() => setRemoveConfirmationOpen(true)}
                            className="flex h-5 w-5 items-center justify-center rounded-full text-slate-400 hover:bg-red-100 hover:text-red-600 transition-colors"
                            title={`Remove ${service.name}`}
                        >
                            <span className="material-symbols-outlined text-[12px]">close</span>
                        </button>
                    )}
                </div>
            </div>

            <ConfirmDialog
                open={removeConfirmationOpen}
                title="Remove assigned service?"
                message={<span className="block text-left">Remove {service.name} from this referral? Its history will remain visible.<label className="mt-3 block text-[11px] font-bold text-slate-600">Reason *<textarea aria-label="Removal reason" value={removalReason} onChange={(event) => setRemovalReason(event.target.value)} rows={3} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal" /></label></span>}
                confirmLabel="Remove service"
                tone="danger"
                disabled={!removalReason.trim()}
                onCancel={() => { setRemoveConfirmationOpen(false); setRemovalReason(''); }}
                onConfirm={() => {
                    if (!removalReason.trim()) return;
                    router.delete(route('referrals.services.remove', [referral.id, service.id]), {
                        data: { reason: removalReason.trim() }, preserveScroll: true,
                        onSuccess: () => { setRemoveConfirmationOpen(false); setRemovalReason(''); },
                    });
                }}
            />

            <ConfirmDialog
                open={pendingRequirementDelete !== null}
                title="Delete requirement?"
                message={`Delete ${pendingRequirementDelete?.name ?? 'this requirement'} from this service?`}
                confirmLabel={deletingRequirement ? 'Deleting…' : 'Delete requirement'}
                tone="danger"
                disabled={deletingRequirement}
                onCancel={() => { if (!deletingRequirement) setPendingRequirementDelete(null); }}
                onConfirm={handleDeleteRequirement}
            />


            {statusError && <p role="alert" className="px-3 pb-2 text-[11px] text-red-700">{statusError}</p>}
            {isExpanded && (
                <div className="border-t border-slate-200 px-3 py-2">
                    {requirementError && <p role="alert" className="mb-2 text-[11px] text-red-700">{requirementError}</p>}
                    {serviceRequirements.length > 0 ? (
                        <div className="space-y-1.5">
                            {serviceRequirements.map((req) => (
                                <div key={req.id} className="flex items-center gap-2 group">
                                    {editingId === req.id ? (
                                        <div className="flex flex-1 items-center gap-1">
                                            <input
                                                type="text"
                                                value={editName}
                                                aria-label="Requirement name"
                                                onChange={(e) => { setEditName(e.target.value); if (e.target.value.trim()) setRequirementError(''); }}
                                                onKeyDown={(e) => { if (e.key === 'Enter') handleUpdateRequirement(req.id); if (e.key === 'Escape') { setEditingId(null); setEditName(''); setRequirementError(''); } }}
                                                className="flex-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 outline-none focus:border-blue-500"
                                                autoFocus
                                            />
                                            <button type="button" onClick={() => handleUpdateRequirement(req.id)} className="text-[11px] text-blue-600 hover:underline">Save</button>
                                            <button type="button" onClick={() => { setEditingId(null); setEditName(''); setRequirementError(''); }} className="text-[11px] text-slate-400 hover:underline">Cancel</button>
                                        </div>
                                    ) : (
                                        <>
                                            <span className="material-symbols-outlined text-[12px] text-slate-400">
                                                {req.is_required ? 'check_box' : 'check_box_outline_blank'}
                                            </span>
                                            <span className="flex-1 text-[11px] text-slate-600">{req.name}</span>
                                            {canModifyRequirements && (
                                                <div className="hidden group-hover:flex items-center gap-1">
                                                    <button type="button" onClick={() => { setEditingId(req.id); setEditName(req.name); }} className="text-[10px] text-slate-400 hover:text-blue-600">
                                                        <span className="material-symbols-outlined text-[12px]">edit</span>
                                                    </button>
                                                    <button type="button" onClick={() => setPendingRequirementDelete(req)} className="text-[10px] text-slate-400 hover:text-red-600">
                                                        <span className="material-symbols-outlined text-[12px]">delete</span>
                                                    </button>
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-[11px] text-slate-400 italic">No requirements added yet</p>
                    )}

                    {canModifyRequirements && (
                        <div className="mt-2">
                            {isAdding ? (
                                <div className="flex items-center gap-1">
                                    <input
                                        type="text"
                                        value={newRequirementName}
                                        onChange={(e) => { setNewRequirementName(e.target.value); if (e.target.value.trim()) setRequirementError(''); }}
                                        onKeyDown={(e) => { if (e.key === 'Enter') handleAddRequirement(); if (e.key === 'Escape') { setIsAdding(false); setNewRequirementName(''); setRequirementError(''); } }}
                                        placeholder="Requirement name..."
                                        className="flex-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 outline-none focus:border-blue-500"
                                        autoFocus
                                    />
                                    <button type="button" onClick={handleAddRequirement} className="text-[11px] text-blue-600 hover:underline">Add</button>
                                    <button type="button" onClick={() => { setIsAdding(false); setNewRequirementName(''); setRequirementError(''); }} className="text-[11px] text-slate-400 hover:underline">Cancel</button>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setIsAdding(true)}
                                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-indigo-600 transition-colors"
                                >
                                    <span className="material-symbols-outlined text-[12px]">add</span>
                                    Add requirement
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

function ServiceAddDropdown({ referralId, selectedIds, serviceRequirements }) {
    const [isOpen, setIsOpen] = useState(false);
    const [adding, setAdding] = useState(null);

    const available = (serviceRequirements ?? []).filter((svc) => !selectedIds.has(svc.id));

    function addService(svc) {
        setAdding(svc.id);
        router.post(route('referrals.services.add', referralId), {
            service_id: svc.id,
        }, {
            preserveScroll: true,
            onFinish: () => { setAdding(null); setIsOpen(false); },
        });
    }

    if (available.length === 0) return null;

    return (
        <div className="relative mt-2">
            <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                className="inline-flex items-center gap-1 rounded-md border border-dashed border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:border-indigo-400 hover:text-indigo-600 transition-colors"
            >
                <span className="material-symbols-outlined text-[14px]">add</span>
                Add Service
            </button>

            {isOpen && (
                <>
                    <div className="fixed inset-0 z-10" onClick={() => setIsOpen(false)} />
                    <div className="absolute left-0 top-full z-20 mt-1 w-64 rounded-md border border-slate-200 bg-white shadow-lg">
                        <div className="max-h-48 overflow-y-auto p-1">
                            {available.map((svc) => (
                                <button
                                    key={svc.id}
                                    type="button"
                                    onClick={() => addService(svc)}
                                    disabled={adding === svc.id}
                                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12px] text-slate-700 hover:bg-indigo-50 disabled:opacity-50 transition-colors"
                                >
                                    <span className="material-symbols-outlined text-[14px] text-slate-400">add_circle</span>
                                    <span className="font-medium">{svc.title}</span>
                                    {adding === svc.id && <span className="ml-auto text-[10px] text-slate-400">Adding…</span>}
                                </button>
                            ))}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}

const REJECTION_REASONS = [
    { value: 'INCOMPLETE_REQUIREMENTS', label: 'Incomplete requirements' },
    { value: 'OUTSIDE_MANDATE', label: 'Outside agency mandate' },
    { value: 'DUPLICATE_REFERRAL', label: 'Duplicate referral' },
    { value: 'CLIENT_WITHDREW', label: 'Client withdrew' },
    { value: 'NO_SERVICE_CAPACITY', label: 'No service capacity' },
    { value: 'OTHER', label: 'Other' },
];

export default function ReferralShow({ referral, caseIdentity: caseIdentityProp = null, serviceRequirements = [], overdueDays = 7, timeline = [], clientRequestHistory = [], clientRequestPermissions = {}, relatedReferrals = [] }) {
    const page = usePage();
    const { auth, roles, errors } = page.props;
    const milestoneDefaults = useMemo(() => ({ title: '', description: '', service_id: '', occurred_at: localDateTimeValue() }), [referral.id]);
    const fromOverdue = new URLSearchParams((page.url ?? '').split('?')[1] ?? '').get('from') === 'overdue';
    const isAgency = auth.user.role === roles.AGENCY;
    const isCaseManager = auth.user.role === roles.CASE_MANAGER;
    const isAdmin = auth.user.role === roles.ADMIN;
    const canAddServiceMilestone = (isAgency || isCaseManager || isAdmin) && !['COMPLETED', 'REJECTED'].includes(referral.status);
    const canAddGeneralMilestone = (isAgency || isCaseManager || isAdmin) && !['COMPLETED', 'REJECTED'].includes(referral.status);
    const canUpdateStatus = isAgency;
    // Status changes ride along in the same "Update service" modal, so the same
    // roles that may write a branch update may pick a new status for it.
    const canUpdateServiceStatusInModal = canAddServiceMilestone && ['PROCESSING', 'FOR_COMPLIANCE'].includes(referral.status);

    const caseFile = referral.case_file;
    const caseIdentity = caseIdentityProp ?? referral.case_identity ?? caseFile?.case_identity ?? null;
    const receivingAgencyName = referral.agency?.name ?? 'the receiving agency';
    const isReceivingAgency = isAgency && auth.user.agcy_id && auth.user.agcy_id === referral.agcy_id;
    const canViewPresence = canShowReferralPresence(auth.user, referral, roles);
    const showMilestoneAgencyWarning = canAddServiceMilestone && !isReceivingAgency;
    const refMilestones = referral.milestones || [];
    const latestMilestone = refMilestones.length > 0
      ? refMilestones.reduce((a, b) => new Date(a.created_at) > new Date(b.created_at) ? a : b)
      : null;
    const lastActivity = latestMilestone
      ? new Date(latestMilestone.created_at)
      : referral.status === 'PENDING'
        ? new Date(referral.created_at)
        : new Date(referral.updated_at);
    const referralAge = Math.floor((Date.now() - lastActivity.getTime()) / (1000 * 60 * 60 * 24));
    const isOverdue = !['COMPLETED', 'REJECTED'].includes(referral.status) && referralAge > overdueDays;

    const comments = referral.comments ?? [];
    const topLevelComments = comments.filter((c) => !c.parent_id);
    const [peerProfileUser, setPeerProfileUser] = useState(null);
    const [showOverdueInfo, setShowOverdueInfo] = useState(false);
    const [showAuditLog, setShowAuditLog] = useState(false);
    const [selectedRelatedReferral, setSelectedRelatedReferral] = useState(null);
    const [relatedTab, setRelatedTab] = useState('details');
    const [threadMessages, setThreadMessages] = useState([]);
    const [threadLoading, setThreadLoading] = useState(false);
    const [threadSending, setThreadSending] = useState(false);
    const [threadDraft, setThreadDraft] = useState('');
    const [threadError, setThreadError] = useState('');
    const [readThreadIds, setReadThreadIds] = useState(() => new Set());
    const threadListEndRef = useRef(null);

    useEffect(() => {
        if (relatedTab === 'messages' && threadListEndRef.current) {
            threadListEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }, [relatedTab, threadMessages]);

    function openRelatedReferral(rel) {
        setSelectedRelatedReferral(rel);
        setRelatedTab('details');
        setThreadMessages([]);
        setThreadDraft('');
        setThreadError('');
    }

    function closeRelatedReferral() {
        setSelectedRelatedReferral(null);
        setRelatedTab('details');
        setThreadMessages([]);
        setThreadDraft('');
        setThreadError('');
    }

    async function loadReferralThread(rel) {
        if (!rel) return;
        setThreadLoading(true);
        setThreadError('');
        try {
            const res = await fetch(route('api.referrals.messages.index', rel.id), {
                headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            });
            if (!res.ok) {
                setThreadError('Unable to load the message thread.');
                return;
            }
            const payload = await res.json();
            setThreadMessages(payload.data ?? []);
            // Marking the thread read happens after it has been viewed so the
            // next page visit shows a clean, de-badged card.
            fetch(route('referrals.messages.read', rel.id), {
                method: 'POST',
                headers: {
                    Accept: 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]')?.content || '',
                    'Content-Type': 'application/json',
                },
                body: '{}',
            }).catch(() => {});
            setReadThreadIds((prev) => {
                const next = new Set(prev);
                next.add(rel.id);
                return next;
            });
        } catch {
            setThreadError('Unable to load the message thread.');
        } finally {
            setThreadLoading(false);
        }
    }

    async function sendThreadMessage() {
        const rel = selectedRelatedReferral;
        const body = threadDraft.trim();
        if (!rel || !body || threadSending) return;
        setThreadSending(true);
        setThreadError('');
        try {
            const res = await fetch(route('referrals.messages.store', rel.id), {
                method: 'POST',
                headers: {
                    Accept: 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]')?.content || '',
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ body }),
            });
            if (!res.ok) {
                const payload = await res.json().catch(() => null);
                const fieldError = Object.values(payload?.errors ?? {}).flat().find(Boolean);
                setThreadError(payload?.message || fieldError || 'Unable to send the message.');
                return;
            }
            const payload = await res.json();
            setThreadMessages((prev) => [...prev, payload.data]);
            setThreadDraft('');
        } catch {
            setThreadError('Unable to send the message.');
        } finally {
            setThreadSending(false);
        }
    }

    const [pendingDecision, setPendingDecision] = useState(null);
    const [decisionRemark, setDecisionRemark] = useState('');
    const [decisionReason, setDecisionReason] = useState('');
    const [decisionSubmitting, setDecisionSubmitting] = useState(false);
    const [showUpdateStatus, setShowUpdateStatus] = useState(false);
    const [updateStatusValue, setUpdateStatusValue] = useState('PROCESSING');
    const [updateStatusRemark, setUpdateStatusRemark] = useState('');
    const [updateStatusReason, setUpdateStatusReason] = useState('');
    const [updateStatusSubmitting, setUpdateStatusSubmitting] = useState(false);

    const [commentDraft, setCommentDraft] = useState('');
    const [replyToCommentId, setReplyToCommentId] = useState(null);
    const [postingComment, setPostingComment] = useState(false);
    const [showMilestoneModal, setShowMilestoneModal] = useState(false);
    const [serviceUpdate, setServiceUpdate] = useState(null);
    const [serviceUpdateStatus, setServiceUpdateStatus] = useState('');
    const [serviceUpdateTitle, setServiceUpdateTitle] = useState('');
    const [serviceUpdateReason, setServiceUpdateReason] = useState('');
    const [serviceUpdateOccurredAt, setServiceUpdateOccurredAt] = useState('');
    const [serviceUpdateError, setServiceUpdateError] = useState('');
    const [serviceUpdateSubmitting, setServiceUpdateSubmitting] = useState(false);
    const [restoreService, setRestoreService] = useState(null);
    const [restoreReason, setRestoreReason] = useState('');
    const [removeAttachment, setRemoveAttachment] = useState(null);
    const [selectedFile, setSelectedFile] = useState(null);
    const [uploadingDoc, setUploadingDoc] = useState(false);
    const [uploadError, setUploadError] = useState(null);
    const toast = useToast();
    const milestoneForm = useForm(milestoneDefaults);
    const milestoneFields = useMemo(() => ['title', 'description', 'service_id', 'occurred_at'], []);
    const milestoneDraft = useSessionDraft({ userId: auth.user?.id, formKey: 'referral-milestone-create', recordId: referral.id, data: milestoneForm.data, setData: milestoneForm.setData, defaults: milestoneDefaults, fields: milestoneFields });

    const replyToComment = replyToCommentId
        ? comments.find((c) => c.id === replyToCommentId) ?? null
        : null;



    function openMilestoneModal(serviceId = null) {
        const targetService = serviceId ? (referral.services ?? []).find((item) => item.id === serviceId) : null;
        if (targetService) {
            setServiceUpdate(targetService);
            setServiceUpdateStatus('');
            setServiceUpdateTitle('');
            setServiceUpdateReason('');
            setServiceUpdateOccurredAt(localDateTimeValue());
            setServiceUpdateError('');
            return;
        }
        milestoneForm.setData({ ...milestoneForm.data, service_id: '', occurred_at: localDateTimeValue() });
        setShowMilestoneModal(true);
    }

    function submitServiceUpdate(e) {
        e.preventDefault();
        if (!serviceUpdate || serviceUpdateSubmitting) return;
        const needsReason = ['FOR_COMPLIANCE', 'REJECTED'].includes(serviceUpdateStatus);
        if (!serviceUpdateStatus && !serviceUpdateTitle.trim()) return;
        if (needsReason && !serviceUpdateReason.trim()) return;
        setServiceUpdateError('');
        setServiceUpdateSubmitting(true);
        router.patch(route('referrals.services.status', [referral.id, serviceUpdate.id]), {
            service_id: serviceUpdate.id,
            status: serviceUpdateStatus || null,
            title: serviceUpdateTitle.trim() || null,
            reason: serviceUpdateReason.trim() || null,
            occurred_at: serviceUpdateOccurredAt || null,
            updated_at: serviceUpdate.pivot?.updated_at,
        }, {
            preserveScroll: true,
            onSuccess: () => setServiceUpdate(null),
            onError: (errors) => setServiceUpdateError(Object.values(errors ?? {}).flat().find(Boolean) || 'Unable to save this service update.'),
            onFinish: () => setServiceUpdateSubmitting(false),
        });
    }

    function handleMilestoneModalSubmit(e) {
        e.preventDefault();
        milestoneForm.post(route('referrals.milestones.store', referral.id), {
            preserveScroll: true,
            onSuccess: () => {
                milestoneDraft.onSuccess();
                setShowMilestoneModal(false);
                milestoneForm.reset();
            },
        });
    }

    function handlePostComment() {
        const trimmed = commentDraft.trim();
        if (!trimmed || postingComment) return;
        setPostingComment(true);
        const routeName = replyToComment
            ? 'referrals.comments.reply'
            : 'referrals.comments.store';
        const routeParams = replyToComment
            ? [referral.id, replyToComment.id]
            : [referral.id];
        router.post(route(routeName, routeParams), {
            content: trimmed,
        }, {
            preserveScroll: true,
            onSuccess: () => {
                setCommentDraft('');
                setReplyToCommentId(null);
                setPostingComment(false);
            },
            onError: () => setPostingComment(false),
        });
    }

    function cancelReply() {
        setReplyToCommentId(null);
    }

    function handleDocumentUpload() {
        if (!selectedFile) return;
        setUploadingDoc(true);
        setUploadError(null);

        const formData = new FormData();
        formData.append('file', selectedFile);
        formData.append('referral_id', referral.id);
        formData.append('category', 'referral');

        router.post(
            route('cases.documents.store', referral.case_id),
            formData,
            {
                preserveScroll: true,
                forceFormData: true,
                onSuccess: () => {
                    router.reload({ only: ['referral'] });
                    setSelectedFile(null);
                    setUploadError(null);
                    toast.success('Document uploaded successfully.');
                },
                onError: (errors) => {
                    const message = errors.file || Object.values(errors)[0] || 'Failed to upload document.';
                    setUploadError(message);
                },
                onFinish: () => {
                    setUploadingDoc(false);
                },
            },
        );
    }

    return (
        <AppLayout title="Referral Details">
            <Head title="Referral Details" />

            <div className="mb-5">
                <Link href={fromOverdue ? route('overdue-referrals.index') : route('referrals.index')} className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-500 transition hover:text-blue-900">
                    <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                    {fromOverdue ? 'Back to Overdue Referrals' : 'Back to Referrals'}
                </Link>
            </div>

            <div className="mx-auto mb-5 flex max-w-[1440px] flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-[28px] font-extrabold leading-tight tracking-[-0.02em] text-[#172333]">Referral Details</h1>
                    <p className="mt-2 text-[11px] leading-5 text-[#607080]">Referral Information, linked case and supporting records</p>
                </div>
                {canViewPresence && <PresenceRoster url={`/referrals/${encodeURIComponent(referral.id)}/presence`} currentUserId={auth.user?.id} />}
            </div>

            <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-4 xl:grid-cols-12">
                <main className="space-y-4 xl:col-span-8">
                    {/* Referral Summary */}
                    <section data-tour="referral-info" className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
                        <CardHeader
                            title="Referral Summary"
                            actions={(
                                <div data-tour="referral-actions" className="flex flex-wrap items-center gap-2">
                                    {canUpdateStatus && referral.status === 'PENDING' && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => setPendingDecision({ id: referral.id, mode: 'ACCEPT', status: 'PROCESSING' })}
                                                className="inline-flex min-h-[34px] items-center rounded-md bg-[#233f82] px-3.5 text-[12px] font-bold text-white transition-colors hover:bg-[#172c63]"
                                            >
                                                Accept
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setPendingDecision({ id: referral.id, mode: 'REJECT', status: 'REJECTED' })}
                                                className="inline-flex min-h-[34px] items-center rounded-md border border-red-200 bg-white px-3.5 text-[12px] font-bold text-red-700 transition-colors hover:bg-red-50"
                                            >
                                                Reject
                                            </button>
                                        </>
                                    )}
                                    {canUpdateStatus && !['PENDING', 'COMPLETED', 'REJECTED'].includes(referral.status) && (
                                        <button
                                            type="button"
                                            onClick={() => { setShowUpdateStatus(true); setUpdateStatusValue(referral.status); setUpdateStatusRemark(''); setUpdateStatusReason(''); }}
                                            className="inline-flex min-h-[34px] items-center rounded-md border border-slate-200 bg-white px-3.5 text-[12px] font-bold text-slate-700 transition-colors hover:bg-slate-50"
                                        >
                                            Update Status
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => setShowAuditLog(true)}
                                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-[12px] font-bold text-slate-700 transition-colors hover:bg-slate-50"
                                    >
                                        <span className="material-symbols-outlined text-[15px]">history</span>
                                        Audit Log
                                    </button>
                                </div>
                            )}
                        />
                        <div className="space-y-3 px-5 pb-5">
                            {isOverdue && (
                                <div className="rounded-md border border-red-200 bg-red-50">
                                    <div className="flex items-center gap-2 px-3 py-2">
                                        <span className="material-symbols-outlined text-[18px] text-red-600">warning</span>
                                        <p className="flex-1 text-[12px] font-bold text-red-700">This referral is overdue by {referralAge} day{referralAge > 1 ? 's' : ''}</p>
                                        <button
                                            type="button"
                                            onClick={() => setShowOverdueInfo((prev) => !prev)}
                                            className="flex h-[20px] w-[20px] items-center justify-center rounded-full text-red-500 hover:bg-red-200 transition-colors"
                                        >
                                            <span className="material-symbols-outlined text-[16px]">{showOverdueInfo ? 'close' : 'info'}</span>
                                        </button>
                                    </div>
                                    {showOverdueInfo && (
                                        <div className="border-t border-red-200 px-3 py-2">
                                            <p className="text-[11px] leading-5 text-red-800">
                                                A referral is considered overdue when there has been no update or activity for more than {overdueDays} day{overdueDays > 1 ? 's' : ''}.
                                            </p>
                                        </div>
                                    )}
                                </div>
                            )}
                            <div className="grid grid-cols-1 gap-y-1 sm:grid-cols-3 [&>div]:border-0">
                                <InfoCell label="Service progress" value={timeline?.summary?.label ?? <StatusBadge status={referral.status} />} />
                                {timeline?.summary?.total > 0 && <InfoCell label="Referral workflow status" value={<StatusBadge status={referral.status} />} />}
                                <InfoCell label="Receiving agency" value={referral.agency?.name ?? 'N/A'} />
                                <InfoCell label="Linked case" value={
                                    <Link href={route('cases.show', referral.case_id)} className="text-blue-900 hover:underline">
                                        {referral.case_file?.case_number ?? 'N/A'}
                                    </Link>
                                } />
                                <InfoCell label="Tracking ID" value={referral.case_file?.tracker_number ?? 'N/A'} />
                                <InfoCell label="Date referred" value={formatDisplayDateTime(referral.created_at)} />
                                <InfoCell label="Last updated" value={formatDisplayDateTime(referral.updated_at)} />
                            </div>
                        </div>
                    </section>

                    {/* Required Services */}
                    <section className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
                        <CardHeader title="Required Services" />
                        <div className="space-y-3 px-5 pb-5">
                            {referral.services?.length > 0 ? (
                                <div className="space-y-2">
                                    {referral.services.filter((service) => service.pivot?.removed_at == null).map((service) => (
                                        <ServiceCard
                                            key={service.id}
                                            service={service}
                                            referral={referral}
                                            canUpdateServiceStatus={isReceivingAgency && canUpdateServiceStatusInModal}
                                            canRemoveService={(isCaseManager || isAdmin) && !['COMPLETED', 'REJECTED'].includes(referral.status)}
                                            serviceRequirements={referral.service_requirements?.filter(r => r.service_id === service.id) ?? []}
                                        />
                                    ))}
                                </div>
                            ) : (
                                <p className="text-[12px] text-slate-500">
                                    {isAgency
                                        ? 'No services assigned yet — add the services this referral will apply for.'
                                        : 'No services assigned yet. The agency focal will assign services for this referral.'}
                                </p>
                            )}

                            {isReceivingAgency && !['COMPLETED', 'REJECTED'].includes(referral.status) && (
                                <ServiceAddDropdown
                                    referralId={referral.id}
                                    selectedIds={new Set((referral.services ?? []).filter((service) => service.pivot?.removed_at == null).map((s) => s.id))}
                                    serviceRequirements={serviceRequirements}
                                />
                            )}
                            {(referral.categories?.length > 0 || referral.category) && (
                                <div>
                                    <p className="text-[12px] font-medium text-slate-500">Referral category</p>
                                    <p className="mt-0.5 text-[13px] font-semibold text-slate-800">{(referral.categories?.length ? referral.categories : [referral.category]).map((category) => category.name ?? category.title).join(', ')}</p>
                                </div>
                            )}
                            {referral.concern && (
                                <div>
                                    <p className="text-[12px] font-medium text-slate-500">Concern</p>
                                    <p className="mt-0.5 text-[13px] leading-5 text-slate-800 whitespace-pre-wrap">{referral.concern}</p>
                                </div>
                            )}
                            {referral.override_reason && (
                                <div>
                                    <p className="text-[12px] font-medium text-slate-500">Reason for non-suggested agency</p>
                                    <p className="mt-0.5 text-[13px] leading-5 text-slate-800 whitespace-pre-wrap">{referral.override_reason}</p>
                                </div>
                            )}
                            {referral.notes && (
                                <div>
                                    <p className="text-[12px] font-medium text-slate-500">Notes</p>
                                    <p className="mt-0.5 text-[13px] font-semibold text-slate-800 whitespace-pre-wrap">{referral.notes}</p>
                                </div>
                            )}
                            {referral.decision && (
                                <div>
                                    <p className="text-[12px] font-medium text-slate-500">Decision</p>
                                    <p className="mt-0.5 text-[13px] font-semibold text-slate-800">{referral.decision}</p>
                                </div>
                            )}
                            {referral.decision_comment && (
                                <div>
                                    <p className="text-[12px] font-medium text-slate-500">Decision comment</p>
                                    <p className="mt-0.5 text-[13px] font-semibold text-slate-800 whitespace-pre-wrap">{referral.decision_comment}</p>
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Linked Case Information */}
                    <section className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
                        <CardHeader title="Linked Case Information" />
                        <div className="space-y-4 px-5 pb-5">
                            <div className="grid grid-cols-1 sm:grid-cols-3 [&>div]:border-0">
                                <InfoCell label="Case no." value={
                                    <Link href={route('cases.show', referral.case_id)} className="text-blue-900 hover:underline">
                                        {caseFile?.case_number ?? 'N/A'}
                                    </Link>
                                } />
                                <InfoCell label="Case status" value={caseFile?.status ? <StatusBadge status={caseFile.status} /> : 'N/A'} />
                                <InfoCell label="Tracker number" value={caseFile?.tracker_number ?? 'N/A'} />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 [&>div]:border-0">
                                <InfoCell label="Referral category" value={(referral.categories?.length ? referral.categories : referral.category ? [referral.category] : []).map((category) => category.name ?? category.title).join(', ') || 'N/A'} />
                                <InfoCell label="Concern" value={referral.concern ?? 'N/A'} />
                            </div>
                            <div>
                                <p className="text-[12px] font-medium text-slate-500">Case narrative</p>
                                <p className="mt-0.5 text-[13px] leading-5 text-slate-700 whitespace-pre-wrap">{caseFile?.summary || 'No case narrative recorded.'}</p>
                            </div>
                        </div>
                    </section>

                    {relatedReferrals.length > 0 && (
                        <section className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
                            <CardHeader title="Other Agencies on This Case" />
                            <div className="space-y-2 px-5 pb-5">
                                {relatedReferrals.map((rel) => {
                                    const latestMilestone = rel.milestones?.[0];
                                    return (
                                        <button
                                            key={rel.id}
                                            type="button"
                                            onClick={() => openRelatedReferral(rel)}
                                            className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3 text-left transition-colors hover:border-slate-300 hover:bg-slate-100/70"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="min-w-0">
                                                    <p className="text-[13px] font-bold text-slate-800 truncate">{rel.agency?.name ?? 'Unknown Agency'}</p>
                                                    {rel.services?.length > 0 && (
                                                        <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                                                            {rel.services.map((s) => s.name).join(', ')}
                                                        </p>
                                                    )}
                                                </div>
                                                <div className="shrink-0 flex items-center gap-2">
                                                    <StatusBadge status={rel.status} />
                                                    {rel.can_message && rel.unread_count > 0 && !readThreadIds.has(rel.id) && (
                                                        <span className="inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-blue-900 px-1 text-[9px] font-bold leading-none text-white">
                                                            {rel.unread_count}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="mt-1 flex items-center justify-between gap-2">
                                                <p className="text-[9px] text-slate-400">Referred {formatDisplayDateTime(rel.created_at)}</p>
                                                {latestMilestone && (
                                                    <p className="text-[9px] text-slate-500 truncate">
                                                        <span className="material-symbols-outlined inline-block align-[-2px] text-[11px] text-emerald-500 mr-0.5">flag</span>
                                                        {latestMilestone.title} · {formatRelativeTime(latestMilestone.created_at)}
                                                    </p>
                                                )}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    )}

                    <div data-tour="referral-timeline">
                        <section className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
                            <CardHeader title="Referral Timeline" />
                            <div className="px-2 pb-2">
                                <BranchingTimeline timeline={timeline} agencyName={receivingAgencyName} agencyLogoUrl={referral.agency?.logo_url} agencyStatus={referral.status} canAddServiceMilestone={canAddServiceMilestone} canAddGeneralMilestone={canAddGeneralMilestone} canUpdateStatus={canUpdateServiceStatusInModal} canRestoreService={isCaseManager || isAdmin} onAddMilestone={openMilestoneModal} onRestoreService={setRestoreService} />
                            </div>
                        </section>
                    </div>



                    {(isAdmin || isReceivingAgency) && (
                    <ClientRequestsSection
                        referral={referral}
                        requests={clientRequestHistory}
                        permissions={clientRequestPermissions}
                        isReceivingAgency={isReceivingAgency}
                        isCaseManager={isCaseManager}
                        isAdmin={isAdmin}
                        activeAgencies={referral.case_file?.referrals?.map((item) => item.agency).filter(Boolean) ?? []}
                    />
                    )}
                </main>

                <aside className="space-y-4 xl:col-span-4">
                    {/* OFW identity — only the case allow-list sent for this referral */}
                    <section data-tour="referral-client-info" className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
                        <CardHeader title="OFW information" />
                        <div className="space-y-4 px-5 pb-5">
                            {caseIdentity ? (
                                caseIdentity.avatar_url ? (
                                    <img
                                        src={caseIdentity.avatar_url}
                                        alt=""
                                        className="h-[72px] w-[72px] shrink-0 rounded-2xl border border-slate-200 object-cover"
                                        onError={(e) => { e.target.style.display = 'none'; }}
                                    />
                                ) : (
                                    <span
                                        className={`inline-flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-2xl text-[22px] font-bold text-white ${getAvatarColor(formatFullName(caseIdentity))}`}
                                        aria-hidden="true"
                                    >
                                        {[caseIdentity.first_name, caseIdentity.last_name].filter(Boolean).map((part) => part[0]).join('').toUpperCase().slice(0, 2) || '?'}
                                    </span>
                                )
                            ) : null}

                            <InfoField label="Full name" value={formatFullName(caseIdentity)} />

                            <InfoField label="Client type" value={caseFile?.client_type?.replace(/_/g, ' ')} />

                            <InfoField label="Date of birth" value={caseIdentity?.date_of_birth ? formatDisplayDate(caseIdentity.date_of_birth) : null} />

                            <div className="grid grid-cols-2 gap-3">
                                <InfoField label="Age at intake" value={caseIdentity?.age_at_intake ?? (caseIdentity?.date_of_birth ? getClientAge(caseIdentity.date_of_birth) : null)} />
                                <InfoField label="Sex" value={caseIdentity?.sex} />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <InfoField label="Email" value={caseIdentity?.email} />
                                <InfoField label="Contact no." value={caseIdentity?.contact_number} />
                            </div>

                            <InfoField
                                label="Vulnerability"
                                value={(() => {
                                    const vuln = caseFile?.client_type === 'NEXT_OF_KIN'
                                        ? caseFile?.nok_vulnerability_indicator
                                        : caseFile?.vulnerability_indicator;
                                    return vuln || 'None';
                                })()}
                            />

                            <InfoField label="Address" value={formatAddress(caseIdentity?.address ?? null)} />
                        </div>
                    </section>

                    {/* Documents */}
                    <div data-tour="referral-documents">
                        <section className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
                            <CardHeader
                                title={
                                    <>
                                        Documents
                                        <span className="group relative inline-flex align-middle">
                                            <span tabIndex={0} aria-label="Documents info" aria-describedby="agency-upload-info" className="material-symbols-outlined ml-1 cursor-help text-[16px] text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">info</span>
                                            <span id="agency-upload-info" role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 hidden w-56 -translate-x-1/2 rounded-md bg-slate-900 px-3 py-2 text-left text-[11px] font-normal leading-4 text-white shadow-lg group-hover:block group-focus-within:block">
                                                Files uploaded here are visible to this agency only.
                                            </span>
                                        </span>
                                    </>
                                }
                                meta={`${((referral.attachments ?? []).filter((att) => !att.is_archived).length) + ((referral.documents ?? []).length)} files`}
                                actions={(isCaseManager || isAdmin) && (
                                    <>
                                        <label className="h-[34px] cursor-pointer inline-flex items-center gap-1.5 rounded-md border border-[#233f82] bg-white px-3 text-[12px] font-bold text-[#233f82] transition-colors hover:bg-blue-50">
                                            <span className="material-symbols-outlined text-[15px]">upload_file</span>
                                            Choose File
                                            <input
                                                type="file"
                                                accept=".pdf,.jpg,.jpeg,.png,.webp"
                                                className="hidden"
                                                onChange={(e) => { const file = e.target.files?.[0] ?? null; if (file && file.size > MAX_UPLOAD_BYTES) { toast.error(UPLOAD_SIZE_ERROR); e.target.value = ''; setSelectedFile(null); return; } setSelectedFile(file); }}
                                            />
                                        </label>
                                        <button
                                            type="button"
                                            onClick={handleDocumentUpload}
                                            disabled={!selectedFile || uploadingDoc}
                                            className="h-[34px] rounded-md bg-[#233f82] px-3.5 text-[12px] font-bold text-white transition-colors hover:bg-[#172c63] disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1"
                                        >
                                            {uploadingDoc ? (
                                                <>
                                                    <span className="material-symbols-outlined text-[15px] animate-spin">progress_activity</span>
                                                    Uploading…
                                                </>
                                            ) : (
                                                <>
                                                    <span className="material-symbols-outlined text-[15px]">cloud_upload</span>
                                                    Upload
                                                </>
                                            )}
                                        </button>
                                    </>
                                )}
                            />
                            <div className="space-y-3 px-5 pb-5">
                                {uploadError && (
                                    <p className="text-[11px] text-red-600">{uploadError}</p>
                                )}

                                {/* Uploaded Documents / Attachments */}
                                {(referral.attachments ?? []).filter((att) => !att.is_archived).length > 0 && (
                                    <div className="divide-y divide-slate-100">
                                        {(referral.attachments ?? [])
                                            .filter((att) => !att.is_archived)
                                            .map((att) => (
                                                <div key={att.id} className="flex items-center gap-3 py-2.5">
                                                    <span className="material-symbols-outlined text-[16px] text-slate-400">description</span>
                                                    <div className="min-w-0 flex-1">
                                                        <span className="text-[12px] text-blue-700 font-medium truncate block">{att.file_name}</span>
                                                        <div className="flex gap-3 text-[10px]">{['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(att.file_type) && <a href={route('referrals.attachments.preview', [referral.id, att.id])} target="_blank" rel="noopener noreferrer" aria-label={`Preview ${att.file_name}`} className="text-blue-900 hover:underline">Preview</a>}<a href={route('referrals.attachments.download', [referral.id, att.id])} aria-label={`Download ${att.file_name}`} className="text-blue-900 hover:underline">Download</a></div>
                                                        {att.user && (
                                                            <span className="text-[9px] text-slate-400">
                                                                Uploaded by {att.user.name}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {att.user_id === auth.user.id && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setRemoveAttachment(att)}
                                                            className="text-[9px] text-red-600 hover:text-red-800 font-bold inline-flex items-center gap-0.5 shrink-0"
                                                        >
                                                            <span className="material-symbols-outlined text-[12px]">delete</span>
                                                            Remove
                                                        </button>
                                                    )}
                                                </div>
                                            ))}
                                    </div>
                                )}

                                {/* Referral Documents */}
                                {referral.documents && referral.documents.length > 0 ? (
                                    <div className="divide-y divide-slate-100">
                                        {referral.documents.map((doc) => (
                                            <div key={doc.id} className="flex items-center gap-3 py-2.5">
                                                <span className="material-symbols-outlined text-[16px] text-slate-400">
                                                    {doc.file_type?.startsWith('image/') ? 'image' : 'description'}
                                                </span>
                                                <div className="min-w-0 flex-1">
                                                    <span className="text-[12px] text-blue-700 font-medium truncate block">{doc.file_name}</span>
                                                    <div className="flex gap-3 text-[10px]">{['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(doc.file_type) && <a href={route('cases.documents.preview', [referral.case_id, doc.id])} target="_blank" rel="noopener noreferrer" aria-label={`Preview ${doc.file_name}`} className="text-blue-900 hover:underline">Preview</a>}<a href={route('cases.documents.download', [referral.case_id, doc.id])} aria-label={`Download ${doc.file_name}`} className="text-blue-900 hover:underline">Download</a></div>
                                                    <div className="flex items-center gap-2 mt-0.5">
                                                        {doc.user && (
                                                            <span className="text-[9px] text-slate-400">
                                                                Uploaded by {doc.user.name}
                                                            </span>
                                                        )}
                                                        {doc.created_at && (
                                                            <span className="text-[9px] text-slate-400">
                                                                {formatDisplayDateTime(doc.created_at)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ) : (referral.attachments ?? []).filter((att) => !att.is_archived).length === 0 ? (
                                    <div className="flex items-center justify-between gap-3 py-1">
                                        <p className="text-[12px] text-slate-500">No documents uploaded yet.</p>
                                        {(isCaseManager || isAdmin) && (
                                            <p className="text-[11px] text-slate-400 truncate">
                                                {selectedFile ? selectedFile.name : 'No file selected'}
                                            </p>
                                        )}
                                    </div>
                                ) : null}
                            </div>
                        </section>
                    </div>

                    <div data-tour="referral-comments">
                        <section className="rounded-xl border border-[#dce3eb] bg-white shadow-[0_1px_3px_rgba(23,35,51,0.04)]">
                            <CardHeader title="Referral Comments" />
                            <div className="px-5 pb-5">
                                <div className="space-y-3">
                                    {topLevelComments.length > 0 ? (
                                        topLevelComments.map((comment) => {
                                            const replies = comment.replies ?? [];
                                            return (
                                                <div key={comment.id} className="rounded-md border border-slate-200 bg-white shadow-sm">
                                                    <div className="flex items-start gap-2.5 px-3 pt-2.5 pb-2">
                                                        <UserAvatar user={comment.user} size="sm" />
                                                        <div className="min-w-0 flex-1">
                                                            <div className="flex items-baseline gap-2">
                                                                <span className="text-[11px] font-bold text-slate-800">{comment.user?.name ?? 'Unknown'}</span>
                                                                <span className="text-[9px] text-slate-400">{formatDisplayDateTime(comment.created_at)}</span>
                                                                {comment.is_edited && <span className="text-[9px] text-slate-400 italic">(edited)</span>}
                                                            </div>
                                                            <p className="mt-0.5 text-[11px] leading-5 text-slate-700 whitespace-pre-wrap">{comment.content}</p>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setReplyToCommentId(comment.id);
                                                                    setCommentDraft('');
                                                                }}
                                                                className="mt-1 text-[9px] font-bold text-blue-900 hover:text-blue-800 transition-colors"
                                                            >
                                                                Reply
                                                            </button>
                                                        </div>
                                                    </div>
                                                    {replies.length > 0 && (
                                                        <div className="ml-8 mr-3 pb-2.5 space-y-2">
                                                            {replies.map((reply) => (
                                                                <div key={reply.id} className="flex items-start gap-2 rounded-md bg-slate-50 px-2.5 py-2">
                                                                    <UserAvatar user={reply.user} size="sm" onClick={() => setPeerProfileUser(reply.user)} />
                                                                    <div className="min-w-0 flex-1">
                                                                        <div className="flex items-baseline gap-2">
                                                                            <span className="text-[10px] font-bold text-slate-700">{reply.user?.name ?? 'Unknown'}</span>
                                                                            <span className="text-[9px] text-slate-400">{formatDisplayDateTime(reply.created_at)}</span>
                                                                            {reply.is_edited && <span className="text-[9px] text-slate-400 italic">(edited)</span>}
                                                                        </div>
                                                                        <p className="text-[11px] leading-5 text-slate-700 whitespace-pre-wrap">{reply.content}</p>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })
                                    ) : (
                                        <div className="flex flex-col items-center justify-center py-8 text-center">
                                            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 border border-slate-200">
                                                <span className="material-symbols-outlined text-[18px] text-slate-400">chat_bubble_outline</span>
                                            </div>
                                            <p className="mt-2 text-[11px] font-semibold text-slate-500">No comments yet</p>
                                            <p className="text-[10px] text-slate-400">Start the conversation below.</p>
                                        </div>
                                    )}
                                </div>

                                <div className="mt-3 pt-3 border-t border-slate-200">
                                    {replyToComment && (
                                        <div className="mb-2 flex items-center justify-between rounded-md bg-sky-50 border border-sky-200 px-2.5 py-1.5">
                                            <p className="text-[10px] text-blue-900 font-semibold truncate">
                                                Replying to <span className="font-bold">{replyToComment.user?.name ?? 'comment'}</span>
                                            </p>
                                            <button
                                                type="button"
                                                onClick={cancelReply}
                                                className="text-[10px] font-bold text-blue-900 hover:underline shrink-0 ml-2"
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                    )}
                                    <div className="flex items-start gap-2">
                                        <UserAvatar user={auth.user} size="sm" />
                                        <div className="flex-1 min-w-0">
                                            <textarea
                                                value={commentDraft}
                                                onChange={(e) => setCommentDraft(e.target.value)}
                                                rows={2}
                                                className="w-full rounded-md border border-slate-200 px-3 py-1.5 text-[12px] text-slate-700 outline-none focus:border-blue-900 focus:ring-1 focus:ring-blue-900/20 resize-none transition-colors"
                                                placeholder={replyToComment ? 'Write a reply...' : 'Write a comment...'}
                                            />
                                            <div className="mt-1.5 flex items-center justify-between">
                                                <span className="text-[9px] text-slate-400">{replyToComment ? 'Your reply will be posted immediately' : 'Your comment will be posted immediately'}</span>
                                                <button
                                                    type="button"
                                                    onClick={handlePostComment}
                                                    disabled={postingComment || !commentDraft.trim()}
                                                    className="h-[26px] px-3 bg-blue-900 text-white text-[10px] font-bold rounded-md border border-blue-900 hover:bg-blue-800 disabled:opacity-60 transition-colors"
                                                >
                                                    {postingComment ? 'Posting...' : 'Post'}
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </section>
                    </div>
                </aside>
            </div>

            {pendingDecision && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => { setPendingDecision(null); setDecisionReason(''); }}>
                    <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-lg owb-modal-animate" onClick={(e) => e.stopPropagation()}>
                        <div className="border-b border-slate-200 px-5 py-4">
                            <h2 className="text-base font-bold text-slate-900">
                                {pendingDecision.mode === 'ACCEPT' ? 'Accept' : 'Reject'} Referral
                            </h2>
                            <p className="mt-1 text-xs text-slate-500">
                                {pendingDecision.mode === 'ACCEPT'
                                    ? 'Choose a status and provide a remark.'
                                    : 'A remark is required before rejecting.'}
                            </p>
                        </div>
                        <div className="px-5 py-4 space-y-4">
                            {pendingDecision.mode === 'ACCEPT' && (
                                <div>
                                    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Status</label>
                                    <Select
                                        value={pendingDecision.status}
                                        onChange={(e) => setPendingDecision({ ...pendingDecision, status: e.target.value })}
                                        className="h-10 w-full px-3 py-2 text-sm"
                                    >
                                        <option value="PROCESSING">Processing</option>
                                        <option value="FOR_COMPLIANCE">For Compliance</option>
                                    </Select>
                                </div>
                            )}
                            {pendingDecision.mode === 'REJECT' && (
                                <div>
                                    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Reason *</label>
                                    <Select
                                        value={decisionReason}
                                        onChange={(e) => setDecisionReason(e.target.value)}
                                        className="h-10 w-full px-3 py-2 text-sm"
                                    >
                                        <option value="">Select a reason</option>
                                        {REJECTION_REASONS.map((reason) => (
                                            <option key={reason.value} value={reason.value}>{reason.label}</option>
                                        ))}
                                    </Select>
                                    <InputError message={errors?.rejection_reason} className="mt-1" />
                                </div>
                            )}
                            <div>
                                <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Remark</label>
                                <textarea
                                    value={decisionRemark}
                                    onChange={(e) => setDecisionRemark(e.target.value)}
                                    rows={4}
                                    placeholder="Enter your decision remark..."
                                    className="w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-700 outline-none focus:border-blue-700 focus:ring-1 focus:ring-blue-700"
                                />
                                {pendingDecision.mode === 'REJECT' && decisionReason === 'OTHER' && (
                                    <p className="mt-1 text-[11px] text-slate-500">Please explain in at least 10 characters.</p>
                                )}
                                <InputError message={errors?.decision_comment} className="mt-1" />
                            </div>
                        </div>
                        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
                            <button onClick={() => { setPendingDecision(null); setDecisionRemark(''); setDecisionReason(''); }}
                                className="h-9 rounded border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
                            <button onClick={() => {
                                if (decisionSubmitting) return;
                                const trimmed = decisionRemark.trim();
                                if (!trimmed) return;
                                if (pendingDecision.mode === 'REJECT' && (!decisionReason || (decisionReason === 'OTHER' && trimmed.length < 10))) return;
                                setDecisionSubmitting(true);
                                router.patch(route('referrals.update-status', pendingDecision.id), {
                                    status: pendingDecision.status,
                                    decision: pendingDecision.mode,
                                    decision_comment: trimmed,
                                    rejection_reason: pendingDecision.mode === 'REJECT' ? (decisionReason || undefined) : undefined,
                                }, {
                                    preserveScroll: true,
                                    onSuccess: () => { setPendingDecision(null); setDecisionRemark(''); setDecisionReason(''); },
                                    onFinish: () => setDecisionSubmitting(false),
                                });
                            }} disabled={!decisionRemark.trim() || decisionSubmitting || (pendingDecision.mode === 'REJECT' && (!decisionReason || (decisionReason === 'OTHER' && decisionRemark.trim().length < 10)))}
                                className="h-9 rounded bg-blue-900 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed">
                                {decisionSubmitting ? 'Saving…' : pendingDecision.mode === 'ACCEPT'
                                    ? `Confirm ${pendingDecision.status === 'FOR_COMPLIANCE' ? 'For Compliance' : 'Accept'}`
                                    : 'Confirm Reject'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showUpdateStatus && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => { setShowUpdateStatus(false); setUpdateStatusRemark(''); setUpdateStatusReason(''); }}>
                    <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-lg owb-modal-animate" onClick={(e) => e.stopPropagation()}>
                        <div className="border-b border-slate-200 px-5 py-4">
                            <h2 className="text-base font-bold text-slate-900">Update Status</h2>
                            <p className="mt-1 text-xs text-slate-500">Update the referral status and provide a remark.</p>
                        </div>
                        <div className="px-5 py-4 space-y-4">
                            <div>
                                <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">New Status</label>
                                {(referral.services ?? []).filter((service) => service.pivot?.removed_at == null).some((service) => (service.pivot?.status ?? 'ASSIGNED') !== 'COMPLETED') && <p className="mb-2 text-[11px] text-amber-700">Complete all assigned services before completing this referral.</p>}
                                <Select
                                    value={updateStatusValue}
                                    onChange={(e) => setUpdateStatusValue(e.target.value)}
                                    className="h-10 w-full px-3 py-2 text-sm"
                                >
                                    <option value="PROCESSING">Processing</option>
                                    <option value="FOR_COMPLIANCE">For Compliance</option>
                                    {!(referral.services ?? []).filter((service) => service.pivot?.removed_at == null).some((service) => (service.pivot?.status ?? 'ASSIGNED') !== 'COMPLETED') && <option value="COMPLETED">Completed</option>}
                                    <option value="REJECTED">Rejected</option>
                                </Select>
                            </div>
                            {updateStatusValue === 'REJECTED' && (
                                <div>
                                    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Reason *</label>
                                    <Select
                                        value={updateStatusReason}
                                        onChange={(e) => setUpdateStatusReason(e.target.value)}
                                        className="h-10 w-full px-3 py-2 text-sm"
                                    >
                                        <option value="">Select a reason</option>
                                        {REJECTION_REASONS.map((reason) => (
                                            <option key={reason.value} value={reason.value}>{reason.label}</option>
                                        ))}
                                    </Select>
                                    <InputError message={errors?.rejection_reason} className="mt-1" />
                                </div>
                            )}
                            <div>
                                <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600">Remark</label>
                                <textarea
                                    value={updateStatusRemark}
                                    onChange={(e) => setUpdateStatusRemark(e.target.value)}
                                    rows={4}
                                    placeholder="Enter a remark for this status update..."
                                    className="w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-700 outline-none focus:border-blue-700 focus:ring-1 focus:ring-blue-700"
                                />
                                {updateStatusValue === 'REJECTED' && updateStatusReason === 'OTHER' && (
                                    <p className="mt-1 text-[11px] text-slate-500">Please explain in at least 10 characters.</p>
                                )}
                                <InputError message={errors?.decision_comment} className="mt-1" />
                            </div>
                        </div>
                        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
                            <button onClick={() => { setShowUpdateStatus(false); setUpdateStatusRemark(''); setUpdateStatusReason(''); }}
                                className="h-9 rounded border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
                            <button onClick={() => {
                                if (updateStatusSubmitting) return;
                                const trimmed = updateStatusRemark.trim();
                                if (!trimmed) return;
                                if (updateStatusValue === 'REJECTED' && (!updateStatusReason || (updateStatusReason === 'OTHER' && trimmed.length < 10))) return;
                                setUpdateStatusSubmitting(true);
                                router.patch(route('referrals.update-status', referral.id), {
                                    status: updateStatusValue,
                                    decision: updateStatusValue === 'REJECTED' ? 'REJECT' : undefined,
                                    decision_comment: trimmed,
                                    rejection_reason: updateStatusValue === 'REJECTED' ? (updateStatusReason || undefined) : undefined,
                                }, {
                                    preserveScroll: true,
                                    onSuccess: () => { setShowUpdateStatus(false); setUpdateStatusRemark(''); setUpdateStatusReason(''); },
                                    onFinish: () => setUpdateStatusSubmitting(false),
                                });
                            }} disabled={!updateStatusRemark.trim() || updateStatusSubmitting || (updateStatusValue === 'REJECTED' && (!updateStatusReason || (updateStatusReason === 'OTHER' && updateStatusRemark.trim().length < 10)))}
                                className="h-9 rounded bg-blue-900 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed">
                                Update Status
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {serviceUpdate && (() => {
                const currentStatus = serviceUpdate.pivot?.status ?? 'PENDING';
                const transitions = { ASSIGNED: ['PROCESSING', 'REJECTED'], PENDING: ['PROCESSING', 'REJECTED'], PROCESSING: ['FOR_COMPLIANCE', 'COMPLETED', 'REJECTED'], FOR_COMPLIANCE: ['PROCESSING', 'COMPLETED', 'REJECTED'] };
                const options = transitions[currentStatus] ?? [];
                const labels = { ASSIGNED: 'Pending', PENDING: 'Pending', PROCESSING: 'In progress', FOR_COMPLIANCE: 'Waiting for requirements', COMPLETED: 'Completed', REJECTED: 'Unable to proceed' };
                const statusEditable = canUpdateServiceStatusInModal && options.length > 0;
                const needsReason = ['FOR_COMPLIANCE', 'REJECTED'].includes(serviceUpdateStatus);
                const disabled = serviceUpdateSubmitting || (!serviceUpdateStatus && !serviceUpdateTitle.trim()) || (needsReason && !serviceUpdateReason.trim());
                return (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onClick={() => setServiceUpdate(null)}>
                        <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-lg owb-modal-animate" onClick={(event) => event.stopPropagation()}>
                            <div className="border-b border-slate-200 px-5 py-4">
                                <h3 className="text-[16px] font-extrabold text-slate-900">Update service</h3>
                                <p className="mt-1 text-[12px] text-slate-500">{serviceUpdate.name} · {labels[currentStatus] ?? currentStatus}</p>
                            </div>
                            <form onSubmit={submitServiceUpdate}>
                                <div className="space-y-4 px-5 py-4">
                                    {statusEditable && (
                                        <div>
                                            <div className="flex items-baseline justify-between gap-3">
                                                <InputLabel htmlFor="service_update_status" value="Service status" />
                                                <span className="text-[10px] text-slate-400">Optional</span>
                                            </div>
                                            <Select id="service_update_status" aria-label="Service status" value={serviceUpdateStatus} onChange={(event) => { setServiceUpdateStatus(event.target.value); setServiceUpdateReason(''); }} className="mt-1 w-full">
                                                <option value="">Keep current status</option>
                                                {options.map((status) => <option key={status} value={status}>{labels[status]}</option>)}
                                            </Select>
                                        </div>
                                    )}
                                    <div>
                                        <div className="flex items-baseline justify-between gap-3">
                                            <InputLabel htmlFor="service_update_title" value={serviceUpdateStatus ? 'Milestone title' : 'Milestone title *'} />
                                            <span className="text-[10px] text-slate-400">{serviceUpdateStatus ? 'Optional' : 'Required'}</span>
                                        </div>
                                        <TextInput id="service_update_title" type="text" autoFocus className="mt-1 block min-h-11 w-full" placeholder="e.g. Documents verified" value={serviceUpdateTitle} onChange={(event) => setServiceUpdateTitle(event.target.value)} />
                                    </div>
                                    <div>
                                        <div className="flex items-baseline justify-between gap-3">
                                            <InputLabel htmlFor="service_update_occurred_at" value="Date and time" />
                                            <span className="text-[10px] text-slate-400">Defaults to now</span>
                                        </div>
                                        <TextInput id="service_update_occurred_at" type="datetime-local" max={localDateTimeValue()} className="mt-1 block min-h-11 w-full" value={serviceUpdateOccurredAt} onChange={(event) => setServiceUpdateOccurredAt(event.target.value)} />
                                    </div>
                                    <div>
                                        <div className="flex items-baseline justify-between gap-3">
                                            <InputLabel htmlFor="service_update_reason" value={needsReason ? 'Reason *' : 'Details'} />
                                            <span className="text-[10px] text-slate-400">{needsReason ? 'Required' : 'Optional'}</span>
                                        </div>
                                        <textarea id="service_update_reason" className="mt-1 block min-h-24 w-full rounded-md border border-slate-300 px-3 py-2.5 text-[13px] leading-5 text-slate-700 outline-none transition-colors placeholder:text-slate-400 focus:border-blue-900 focus:ring-2 focus:ring-blue-900/15" rows={3} placeholder={serviceUpdateStatus === 'FOR_COMPLIANCE' ? 'Tell the client what action is needed' : serviceUpdateStatus === 'REJECTED' ? 'Reason the service cannot proceed' : 'Add context the OFW and case team should know.'} value={serviceUpdateReason} onChange={(event) => setServiceUpdateReason(event.target.value)} />
                                    </div>
                                    {serviceUpdateError && <p role="alert" className="text-[11px] font-semibold text-red-700">{serviceUpdateError}</p>}
                                </div>
                                <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
                                    <button type="button" onClick={() => setServiceUpdate(null)} className="h-[34px] rounded-md border border-slate-200 bg-white px-3 text-[11px] font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
                                    <button type="submit" disabled={disabled} className="h-[34px] rounded-md bg-[#233f82] px-4 text-[11px] font-bold text-white hover:bg-[#172c63] disabled:cursor-not-allowed disabled:opacity-50">{serviceUpdateSubmitting ? 'Saving…' : 'Save update'}</button>
                                </div>
                            </form>
                        </div>
                    </div>
                );
            })()}
            {showMilestoneModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onClick={() => { setShowMilestoneModal(false); milestoneForm.reset(); }}>
                    <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-lg owb-modal-animate" onClick={(e) => e.stopPropagation()}>
                        <div className="border-b border-slate-200 px-5 py-4">
                            <h3 className="text-[16px] font-extrabold text-slate-900">Add agency update</h3>
                            <p className="mt-1 text-[12px] text-slate-500">Record an update from {receivingAgencyName} for this referral.</p>
                        </div>
                        <form onSubmit={handleMilestoneModalSubmit}>
                            <div className="px-5 py-4 space-y-4">

                                {showMilestoneAgencyWarning && (
                                    <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
                                        <span className="material-symbols-outlined text-[18px] text-amber-600">warning</span>
                                        <p className="text-[12px] font-semibold leading-5 text-amber-800">
                                            You are adding this milestone on behalf of {receivingAgencyName}. Continue only if this update was coordinated with the agency.
                                        </p>
                                    </div>
                                )}
                                <div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <InputLabel htmlFor="milestone_title" value="Milestone title *" />
                                        <span className="text-[10px] text-slate-400">Keep it brief and specific</span>
                                    </div>
                                    <TextInput
                                        id="milestone_title"
                                        type="text"
                                        required
                                        autoFocus
                                        className="mt-1 block min-h-11 w-full"
                                        placeholder="e.g. Documents verified"
                                        value={milestoneForm.data.title}
                                        onChange={(e) => milestoneForm.setData('title', e.target.value)}
                                    />
                                    <InputError message={milestoneForm.errors.title} className="mt-2" />
                                </div>
                                <div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <InputLabel htmlFor="milestone_occurred_at" value="Date and time" />
                                        <span className="text-[10px] text-slate-400">Defaults to now</span>
                                    </div>
                                    <TextInput id="milestone_occurred_at" type="datetime-local" max={localDateTimeValue()} className="mt-1 block min-h-11 w-full" value={milestoneForm.data.occurred_at} onChange={(e) => milestoneForm.setData('occurred_at', e.target.value)} />
                                    <InputError message={milestoneForm.errors.occurred_at} className="mt-2" />
                                </div>
                                <div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <InputLabel htmlFor="milestone_description" value="Details" />
                                        <span className="text-[10px] text-slate-400">Optional</span>
                                    </div>
                                    <textarea
                                        id="milestone_description"
                                        className="mt-1 block min-h-28 w-full rounded-md border border-slate-300 px-3 py-2.5 text-[13px] leading-5 text-slate-700 outline-none transition-colors placeholder:text-slate-400 focus:border-blue-900 focus:ring-2 focus:ring-blue-900/15"
                                        rows={4}
                                        placeholder="Add context the OFW and case team should know."
                                        value={milestoneForm.data.description}
                                        onChange={(e) => milestoneForm.setData('description', e.target.value)}
                                    />
                                    <InputError message={milestoneForm.errors.description} className="mt-2" />
                                </div>
                            </div>
                            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
                                <button
                                    type="button"
                                    onClick={() => { setShowMilestoneModal(false); milestoneForm.reset(); }}
                                    className="h-[34px] px-3 border border-slate-200 bg-white text-slate-700 text-[11px] font-bold rounded-md hover:bg-slate-50"
                                >
                                    Cancel
                                </button>
                                <PrimaryButton disabled={milestoneForm.processing || !milestoneForm.data.title}>
                                    Save update
                                </PrimaryButton>
                            </div>
                        </form>
                    </div>
                </div>
            )}
            <ConfirmDialog
                open={restoreService !== null}
                title="Restore service?"
                message={<span className="block text-left">Restore {restoreService?.service_name} to this referral?<label className="mt-3 block text-[11px] font-bold text-slate-600">Reason *<textarea aria-label="Restoration reason" value={restoreReason} onChange={(event) => setRestoreReason(event.target.value)} rows={3} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal" /></label></span>}
                confirmLabel="Restore service"
                disabled={!restoreReason.trim()}
                onCancel={() => { setRestoreService(null); setRestoreReason(''); }}
                onConfirm={() => router.post(route('referrals.services.add', referral.id), { service_id: restoreService.service_id, reason: restoreReason.trim() }, { preserveScroll: true, onSuccess: () => { setRestoreService(null); setRestoreReason(''); } })}
            />
            <AuditLogModal
                show={showAuditLog}
                onClose={() => setShowAuditLog(false)}
                entityType="referral"
                entityId={referral.id}
                title={`Audit Log — ${referral.case_file?.case_number ?? 'Referral'}`}
            />
            <PeerProfileModal user={peerProfileUser} show={!!peerProfileUser} onClose={() => setPeerProfileUser(null)} />
            <ConfirmDialog
                open={!!removeAttachment}
                tone="danger"
                title="Remove Document"
                message="Are you sure you want to remove this document? This action is audited and cannot be undone."
                confirmLabel="Remove"
                cancelLabel="Cancel"
                onCancel={() => setRemoveAttachment(null)}
                onConfirm={() => {
                    if (!removeAttachment) return;
                    router.post(
                        route('referrals.attachments.delete', [referral.id, removeAttachment.id]),
                        {},
                        {
                            preserveScroll: true,
                            onSuccess: () => setRemoveAttachment(null),
                            onError: () => setRemoveAttachment(null),
                        }
                    );
                }}
            />
            {/* Related Referral Detail Modal */}
            <Modal show={selectedRelatedReferral !== null} maxWidth="lg" onClose={closeRelatedReferral}>
                {selectedRelatedReferral && (
                    <div className="bg-white">
                        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                            <div className="min-w-0">
                                <h2 className="text-[15px] font-extrabold text-slate-900">{selectedRelatedReferral.agency?.name ?? 'Unknown Agency'}</h2>
                                <p className="mt-0.5 text-[11px] text-slate-500">Referred {formatDisplayDateTime(selectedRelatedReferral.created_at)}</p>
                            </div>
                            <StatusBadge status={selectedRelatedReferral.status} />
                        </div>
                        <div className="flex items-center gap-1 border-b border-slate-200 px-5">
                            <button
                                type="button"
                                onClick={() => setRelatedTab('details')}
                                className={`border-b-2 px-3 py-2 text-[10px] font-bold transition-colors ${
                                    relatedTab === 'details'
                                        ? 'border-blue-900 text-blue-900'
                                        : 'border-transparent text-slate-500 hover:text-slate-700'
                                }`}
                            >
                                Details
                            </button>
                            {selectedRelatedReferral.can_message && (
                            <button
                                type="button"
                                onClick={() => {
                                    setRelatedTab('messages');
                                    if (threadMessages.length === 0) loadReferralThread(selectedRelatedReferral);
                                }}
                                className={`border-b-2 px-3 py-2 text-[10px] font-bold transition-colors ${
                                    relatedTab === 'messages'
                                        ? 'border-blue-900 text-blue-900'
                                        : 'border-transparent text-slate-500 hover:text-slate-700'
                                }`}
                            >
                                Messages
                                {selectedRelatedReferral.unread_count > 0 && !readThreadIds.has(selectedRelatedReferral.id) && (
                                    <span className="ml-1.5 inline-flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-blue-900 px-1 text-[8px] font-bold leading-none text-white">
                                        {selectedRelatedReferral.unread_count}
                                    </span>
                                )}
                            </button>
                            )}
                        </div>
                        {relatedTab === 'details' ? (
                        <>
                        <div className="px-5 py-4 space-y-4 max-h-[60vh] overflow-y-auto">
                            {/* Services & Requirements */}
                            {selectedRelatedReferral.services?.length > 0 && (
                                <div>
                                    <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-slate-500 mb-2">Services & Requirements</p>
                                    <div className="space-y-2">
                                        {selectedRelatedReferral.services.map((svc) => {
                                            const reqs = selectedRelatedReferral.service_requirements?.filter((r) => r.service_id === svc.id) ?? [];
                                            return (
                                                <div key={svc.id} className="rounded-md border border-slate-100 bg-slate-50/70 px-3 py-2">
                                                    <p className="text-[11px] font-bold text-slate-700">{svc.name}</p>
                                                    {reqs.length > 0 && (
                                                        <ul className="mt-1.5 space-y-1">
                                                            {reqs.map((req) => (
                                                                <li key={req.id} className="flex items-start gap-1.5 text-[10px] text-slate-600">
                                                                    <span className="material-symbols-outlined mt-px text-[12px] text-slate-400">
                                                                        {req.status === 'FULFILLED' ? 'check_box' : 'check_box_outline_blank'}
                                                                    </span>
                                                                    <span>{req.requirement_name}</span>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Decision */}
                            {selectedRelatedReferral.decision && (
                                <div>
                                    <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-slate-500 mb-1">Decision</p>
                                    <p className="text-[12px] font-semibold text-slate-700">{selectedRelatedReferral.decision === 'ACCEPT' ? 'Accepted' : 'Rejected'}</p>
                                    {selectedRelatedReferral.decision_comment && (
                                        <p className="mt-0.5 text-[11px] text-slate-500 whitespace-pre-wrap">{selectedRelatedReferral.decision_comment}</p>
                                    )}
                                </div>
                            )}

                            {/* Notes */}
                            {selectedRelatedReferral.notes && (
                                <div>
                                    <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-slate-500 mb-1">Notes</p>
                                    <p className="text-[11px] text-slate-600 whitespace-pre-wrap">{selectedRelatedReferral.notes}</p>
                                </div>
                            )}

                            {/* Latest Activity */}
                            {selectedRelatedReferral.milestones?.length > 0 && (
                                <div>
                                    <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-slate-500 mb-1">Latest Activity</p>
                                    <div className="flex items-start gap-2">
                                        <span className="material-symbols-outlined mt-0.5 text-[14px] text-emerald-500">flag</span>
                                        <div>
                                            <p className="text-[11px] font-semibold text-slate-700">{selectedRelatedReferral.milestones[0].title}</p>
                                            {selectedRelatedReferral.milestones[0].description && (
                                                <p className="mt-0.5 text-[10px] text-slate-500">{selectedRelatedReferral.milestones[0].description}</p>
                                            )}
                                            <p className="mt-0.5 text-[9px] text-slate-400">{formatDisplayDateTime(selectedRelatedReferral.milestones[0].created_at)}</p>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {!selectedRelatedReferral.decision && !selectedRelatedReferral.notes && selectedRelatedReferral.milestones?.length === 0 && (
                                <p className="text-[11px] text-slate-400 italic text-center py-2">No additional details available for this referral.</p>
                            )}
                        </div>
                        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
                            {(isAdmin || isCaseManager) && (
                                <Link
                                    href={route('referrals.show', selectedRelatedReferral.id)}
                                    className="h-[30px] px-4 bg-blue-900 text-white text-[10px] font-bold rounded-md border border-blue-900 hover:bg-blue-800 inline-flex items-center"
                                >
                                    View Full Referral
                                </Link>
                            )}
                            <button
                                type="button"
                                onClick={closeRelatedReferral}
                                className="h-[30px] px-4 border border-slate-300 bg-white text-slate-700 text-[10px] font-bold rounded-md hover:bg-slate-50"
                            >
                                Close
                            </button>
                        </div>
                        </>
                        ) : (
                        <div className="flex max-h-[60vh] flex-col">
                            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
                                {threadLoading ? (
                                    <p className="py-2 text-center text-[11px] italic text-slate-400">Loading messages…</p>
                                ) : threadMessages.length === 0 ? (
                                    <p className="py-2 text-center text-[11px] italic text-slate-400">No messages yet. Start the conversation below.</p>
                                ) : (
                                    threadMessages.map((msg) => {
                                        const own = msg.sender?.id === auth.user.id;
                                        return (
                                            <div
                                                key={msg.id}
                                                className={`max-w-[85%] rounded-lg border px-3 py-2 ${
                                                    own
                                                        ? 'ml-auto border-blue-900/20 bg-blue-50'
                                                        : 'border-slate-200 bg-white'
                                                }`}
                                            >
                                                <div className={`flex items-center gap-2 ${own ? 'justify-end' : 'justify-between'}`}>
                                                    <p className="text-[9px] font-extrabold uppercase tracking-[0.08em] text-slate-500">
                                                        {msg.sender?.name ?? 'Unknown'}
                                                        {msg.sender?.agency?.name && msg.sender.agency.name !== selectedRelatedReferral.agency?.name && (
                                                            <span className="mx-1 font-semibold normal-case text-slate-400">· {msg.sender.agency.name}</span>
                                                        )}
                                                    </p>
                                                    <p className="text-[9px] text-slate-400">{formatDisplayDateTime(msg.created_at)}</p>
                                                </div>
                                                <p className={`mt-1 whitespace-pre-wrap break-words text-[11px] ${own ? 'text-blue-950' : 'text-slate-700'}`}>{msg.body}</p>
                                            </div>
                                        );
                                    })
                                )}
                                <div ref={threadListEndRef} />
                            </div>
                            {threadError && <p className="px-5 pb-1 text-[10px] font-medium text-red-600">{threadError}</p>}
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    sendThreadMessage();
                                }}
                                className="flex items-end gap-2 border-t border-slate-200 px-5 py-3"
                            >
                                <textarea
                                    value={threadDraft}
                                    onChange={(e) => setThreadDraft(e.target.value)}
                                    rows={2}
                                    disabled={threadSending}
                                    placeholder={`Message to ${selectedRelatedReferral.agency?.name ?? 'agency'}…`}
                                    className="flex-1 resize-none rounded-md border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700 outline-none transition-colors focus:border-blue-900 focus:ring-1 focus:ring-blue-900 disabled:opacity-60"
                                />
                                <button
                                    type="submit"
                                    disabled={threadSending || !threadDraft.trim()}
                                    className="inline-flex h-[34px] items-center rounded-md border border-blue-900 bg-blue-900 px-4 text-[10px] font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    {threadSending ? 'Sending…' : 'Send'}
                                </button>
                            </form>
                        </div>
                        )}
                    </div>
                )}
            </Modal>
        </AppLayout>
    );
}

