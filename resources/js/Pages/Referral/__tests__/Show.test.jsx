import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReferralShow from '../Show';

const state = vi.hoisted(() => ({ role: 'AGENCY', agencyId: 'agency-1' }));
const routerSpy = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), delete: vi.fn(), reload: vi.fn() }));
const formSpy = vi.hoisted(() => ({ transform: null, submitted: null }));
const draftSpy = vi.hoisted(() => ({ args: [] }));

vi.mock('@inertiajs/react', () => ({
  Head: () => null,
  Link: ({ children, ...props }) => <a {...props}>{children}</a>,
  router: routerSpy,
  usePage: () => ({ props: { auth: { user: { role: state.role, agcy_id: state.agencyId } }, roles: { ADMIN: 'ADMIN', AGENCY: 'AGENCY', CASE_MANAGER: 'CASE_MANAGER', OFW: 'OFW' } } }),
  useForm: (initial = {}) => ({
    data: initial,
    errors: {},
    processing: false,
    transform: (callback) => { formSpy.transform = callback; },
    post: vi.fn((url, data) => { formSpy.submitted = { url, data: formSpy.transform(data) }; }),
    patch: vi.fn(),
    reset: vi.fn(),
    setData: (key, value) => { initial[key] = value; },
  }),
}));

vi.mock('@/Hooks/useSessionDraft', () => ({ default: (args) => { draftSpy.args.push(args); return { clear: vi.fn(), onSuccess: vi.fn(), status: 'Draft saved' }; } }));
vi.mock('@/Components/DraftControls', () => ({ default: () => <p role="status">Draft saved</p> }));

vi.mock('@/Layouts/AppLayout', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('@/Components/PrimaryButton', () => ({ default: ({ children, ...props }) => <button {...props}>{children}</button> }));
vi.mock('@/Components/TextInput', () => ({ default: (props) => <input {...props} /> }));
vi.mock('@/Components/InputLabel', () => ({ default: ({ children }) => <label>{children}</label> }));
vi.mock('@/Components/InputError', () => ({ default: () => null }));
vi.mock('@/Components/ui/CardSection', () => ({
  CardSection: ({ title, children }) => <section><h2>{title}</h2>{children}</section>,
  InfoCell: ({ label, value }) => <div><span>{label}</span>{value}</div>,
  CardHeader: ({ title, meta, actions }) => <section><h2>{title}</h2>{meta && <span>{meta}</span>}{actions}</section>,
  InfoField: ({ label, value, fallback = 'N/A' }) => <div><span>{label}</span>{value || fallback}</div>,
}));
vi.mock('@/Components/ui/StatusBadge', () => ({ default: ({ status }) => <span>{status}</span> }));
vi.mock('@/Components/ui/UserAvatar', () => ({ default: () => null, getAvatarColor: () => '' }));
vi.mock('@/Components/PeerProfileModal', () => ({ default: () => null }));
vi.mock('@/Components/AuditLogModal', () => ({ default: () => null }));
vi.mock('@/Components/ui/ConfirmDialog', () => ({ default: ({ open, title, message, confirmLabel, onConfirm, onCancel }) => open ? <div role="dialog" aria-label={title}><p>{message}</p><button type="button" onClick={onCancel}>Cancel</button><button type="button" onClick={onConfirm}>{confirmLabel}</button></div> : null }));
vi.mock('@/lib/utils', () => ({ formatDisplayDateTime: () => 'Jan 1, 2026', formatDisplayDate: () => 'Jan 1, 2026' }));
vi.mock('@/lib/relativeTime', () => ({ formatRelativeTime: () => 'today' }));
vi.mock('@/lib/addressResolver', () => ({ formatResolvedAddress: () => 'N/A' }));
vi.mock('@/Hooks/useToast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

globalThis.route = (name, params) => `/${name}/${Array.isArray(params) ? params.join('/') : params ?? ''}`;

const referral = {
  id: 'referral-1',
  agcy_id: 'agency-1',
  status: 'PROCESSING',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  required_services: 'Assistance',
  case_id: 'case-1',
  agency: { name: 'Partner Agency' },
  case_file: { case_number: 'CASE-1', tracker_number: 'TRACK-1', client: null },
  milestones: [],
  comments: [],
  attachments: [],
  documents: [
    { id: 'case-pdf', file_name: 'case.pdf', file_type: 'application/pdf' },
    { id: 'case-image', file_name: 'case.png', file_type: 'image/png' },
    { id: 'case-svg', file_name: 'unsafe.svg', file_type: 'image/svg+xml' },
    { id: 'case-html', file_name: 'unsafe.html', file_type: 'text/html' },
    { id: 'case-office', file_name: 'record.docx', file_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  ],
};

const requestHistory = [{
  id: 'request-1',
  type: 'QUESTION',
  title: 'Client question',
  instructions: 'Please answer.',
  status: 'OPEN',
  items: [],
  messages: [],
  access_links: [],
}];

const historyWithAttachments = [{
  ...requestHistory[0],
  messages: [
    {
      id: 'msg-1',
      body: 'Here is my passport.',
      sender_kind: 'CLIENT_ACCESS',
      created_at: '2026-01-01T00:00:00Z',
      attachments: [
        { id: 'att-img', file_name: 'passport.jpg', file_type: 'image/jpeg', size: 204800, created_at: '2026-01-01T00:00:00Z' },
        { id: 'att-pdf', file_name: 'contract.pdf', file_type: 'application/pdf', size: 1024, created_at: '2026-01-01T00:00:00Z' },
      ],
    },
  ],
}];

function renderReferral(role, permissions) {
  state.role = role;
  return render(
    <ReferralShow
      referral={referral}
      clientRequestHistory={requestHistory}
      clientRequestPermissions={permissions}
      timeline={[]}
    />,
  );
}

describe('Referral/Show case document previews', () => {
  it('previews only allowed PDF and raster case documents with protected routes and retains downloads', () => {
    renderReferral('AGENCY', {});
    expect(screen.getByRole('link', { name: 'Preview case.pdf' })).toHaveAttribute('href', '/cases.documents.preview/case-1/case-pdf');
    expect(screen.getByRole('link', { name: 'Preview case.png' })).toHaveAttribute('href', '/cases.documents.preview/case-1/case-image');
    for (const filename of ['unsafe.svg', 'unsafe.html', 'record.docx']) {
      expect(screen.queryByRole('link', { name: `Preview ${filename}` })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: `Download ${filename}` })).toHaveAttribute('href', '/cases.documents.download/case-1/case-' + (filename === 'unsafe.svg' ? 'svg' : filename === 'unsafe.html' ? 'html' : 'office'));
    }
    expect(screen.getByRole('link', { name: 'Download case.pdf' })).toHaveAttribute('href', '/cases.documents.download/case-1/case-pdf');
  });
});

describe('Referral/Show client request permissions', () => {
  it('shows upload visibility info from the Documents icon on hover and keyboard focus', () => {
    renderReferral('AGENCY', { canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true });

    const message = screen.getByRole('tooltip', { name: 'Files uploaded here are visible to this agency only.' });
    const icon = screen.getByLabelText('Documents info');
    expect(message).toHaveClass('hidden', 'group-hover:block', 'group-focus-within:block');
    expect(icon).toHaveAttribute('aria-describedby', 'agency-upload-info');
    expect(icon.tagName).toBe('SPAN');
  });

  it('renders saved-draft control in client request form', () => {
    state.role = 'AGENCY';
    renderReferral('AGENCY', { canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true });
    fireEvent.click(screen.getByRole('button', { name: /Request client/i }));
    expect(screen.getByLabelText(/Due date/)).toBeInTheDocument();
    expect(screen.getByText('Draft saved')).toBeInTheDocument();
    expect(draftSpy.args.some((args) => args.formKey === 'referral-client-request' && args.recordId === referral.id)).toBe(true);
    expect(draftSpy.args.some((args) => args.formKey === 'referral-milestone-create' && args.recordId === referral.id)).toBe(true);
  });

  it('renders Request client modal in body portal and closes without changing its form', () => {
    const { container } = renderReferral('AGENCY', { canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true });

    fireEvent.click(screen.getByRole('button', { name: /Request client/i }));
    const modal = screen.getByText('Ask the client for information or documents needed by the agency.').parentElement.parentElement;
    const backdrop = modal.parentElement;
    expect(backdrop.parentElement).toBe(document.body);
    expect(container).not.toContainElement(backdrop);
    expect(backdrop).toHaveClass('fixed', 'inset-0');
    expect(backdrop).not.toHaveClass('mt-');
    expect(screen.getByLabelText('Title *')).toBeInTheDocument();
    expect(screen.getByText('Checklist', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Add at least one requirement.')).toBeInTheDocument();
    const due = screen.getByLabelText(/Due date/);
    const today = new Date();
    const todayValue = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowValue = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    expect(due.min).toBe(tomorrowValue);
    due.value = todayValue;
    expect(due.validity.rangeUnderflow).toBe(true);
    due.value = tomorrowValue;
    expect(due.validity.valid).toBe(true);

    fireEvent.click(within(backdrop).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Ask the client for information or documents needed by the agency.')).not.toBeInTheDocument();
  });

  it('hides the client requests section from case managers', () => {
    renderReferral('CASE_MANAGER', { canCreate: false, canReply: false, canTransition: false, canRevokeAccess: false });

    expect(screen.queryByText('Client Requests')).not.toBeInTheDocument();
    expect(screen.queryByText('Client question')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Request client/i })).not.toBeInTheDocument();
  });

  it('hides the client requests section from non-receiving agencies', () => {
    state.agencyId = 'other-agency';
    renderReferral('AGENCY', { canCreate: false, canReply: false, canTransition: false, canRevokeAccess: false });
    state.agencyId = 'agency-1';

    expect(screen.queryByText('Client Requests')).not.toBeInTheDocument();
    expect(screen.queryByText('Client question')).not.toBeInTheDocument();
  });

  it('previews image attachments and keeps non-image attachments as plain links', () => {
    state.role = 'AGENCY';
    render(
      <ReferralShow
        referral={referral}
        clientRequestHistory={historyWithAttachments}
        clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }}
        timeline={[]}
      />,
    );

    const thumb = screen.getByRole('button', { name: /Preview passport\.jpg/ });
    const thumbImg = thumb.querySelector('img');
    expect(thumbImg).not.toBeNull();
    expect(thumbImg.getAttribute('src')).toContain('referrals.client-requests.attachments.download');

    const pdfLink = screen.getByRole('link', { name: /contract\.pdf/ });
    expect(pdfLink.querySelector('img')).toBeNull();
    expect(screen.getByRole('button', { name: /Preview contract\.pdf/ })).toBeInTheDocument();
  });

  it('shows each request upload under its checklist item and not as a chat attachment', () => {
    state.role = 'AGENCY';
    const items = [{ id: 'item-1', label: 'Passport copy' }, { id: 'item-2', label: 'Work contract' }];
    const attachments = [
      { id: 'linked-1', request_item_id: 'item-1', file_name: 'passport.pdf', file_type: 'application/pdf', size: 100 },
      { id: 'linked-2', request_item_id: 'item-2', file_name: 'contract.pdf', file_type: 'application/pdf', size: 200 },
      { id: 'other-file', file_name: 'extra.pdf', file_type: 'application/pdf', size: 300 },
    ];
    const history = [{ ...requestHistory[0], items, messages: [{ id: 'upload-only', sender_kind: 'CLIENT_ACCESS', body: '', created_at: '2026-01-01T00:00:00Z', attachments }] }];
    render(<ReferralShow referral={referral} clientRequestHistory={history} clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }} timeline={[]} />);

    const passport = screen.getByRole('link', { name: /passport\.pdf/ });
    const contract = screen.getByRole('link', { name: /contract\.pdf/ });
    expect(passport.closest('li')).toHaveTextContent('Passport copy');
    expect(contract.closest('li')).toHaveTextContent('Work contract');
    expect(screen.getAllByRole('button', { name: /Review/ })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: /Review/ })[0]);
    const combos = screen.getAllByRole('combobox');
    expect(combos).toHaveLength(2);
    fireEvent.click(combos[0]);
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Accept' }));
    fireEvent.click(combos[1]);
    expect(screen.getByRole('option', { name: 'Selected agencies' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close review/ }));
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getAllByText('Client · Jan 1, 2026')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /extra\.pdf/ })).toBeInTheDocument();
  });

  it('shows sender photos in messages and falls back to initials when image fails', () => {
    state.role = 'AGENCY';
    const history = [{ ...requestHistory[0], messages: [{ id: 'photo-message', sender_kind: 'CLIENT_USER', body: 'Hello', sender_avatar_url: '/avatars/client.jpg', attachments: [] }] }];
    render(<ReferralShow referral={referral} clientRequestHistory={history} clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }} timeline={[]} />);

    const photo = document.querySelector('img[src="/avatars/client.jpg"]');
    expect(photo).toBeInTheDocument();
    fireEvent.error(photo);
    expect(screen.getByText('C', { selector: 'span' })).toBeInTheDocument();
  });

  it('labels CLIENT_ACCESS and CLIENT_USER messages as Client, and agency messages as Agency', () => {
    state.role = 'AGENCY';
    const messages = [
      { id: 'access', sender_kind: 'CLIENT_ACCESS', body: 'Access client message', created_at: '2026-01-01T00:00:00Z', attachments: [] },
      { id: 'user', sender_kind: 'CLIENT_USER', body: 'Signed-in OFW message', created_at: '2026-01-02T00:00:00Z', attachments: [] },
      { id: 'agency', sender_kind: 'AGENCY_USER', body: 'Agency response', created_at: '2026-01-03T00:00:00Z', attachments: [] },
    ];
    render(<ReferralShow referral={referral} clientRequestHistory={[{ ...requestHistory[0], messages }]} clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }} timeline={[]} />);

    expect(screen.getAllByText('Client · Jan 1, 2026')).toHaveLength(2);
    expect(screen.getByText('Agency · Jan 1, 2026')).toBeInTheDocument();
  });

  it('opens a lightbox with the full image and download link when the thumbnail is clicked', () => {
    state.role = 'AGENCY';
    render(
      <ReferralShow
        referral={referral}
        clientRequestHistory={historyWithAttachments}
        clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }}
        timeline={[]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Preview passport\.jpg/ }));

    const previewImg = screen.getByRole('img', { name: 'passport.jpg' });
    expect(previewImg.getAttribute('src')).toContain('referrals.client-requests.attachments.download');

    const downloadLink = screen.getByRole('link', { name: 'downloadDownload' });
    expect(downloadLink.getAttribute('href')).toContain('referrals.client-requests.attachments.download');

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('img', { name: 'passport.jpg' })).not.toBeInTheDocument();
  });

  it('opens a lightbox with a browser-native iframe for PDF attachments', () => {
    state.role = 'AGENCY';
    render(
      <ReferralShow
        referral={referral}
        clientRequestHistory={historyWithAttachments}
        clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }}
        timeline={[]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Preview contract\.pdf/ }));

    const previewFrame = document.querySelector('iframe[title="contract.pdf"]');
    expect(previewFrame).not.toBeNull();
    expect(previewFrame.getAttribute('src')).toContain('referrals.client-requests.attachments.download');

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(document.querySelector('iframe[title="contract.pdf"]')).toBeNull();
  });

  it('shows grouped referral requirements for request creation and deduplicates shared labels', () => {
    state.role = 'AGENCY';
    render(
      <ReferralShow
        referral={{ ...referral, service_requirements: [
          { id: 'req-1', name: 'Valid ID', description: 'Government ID', service_id: 'service-1' },
          { id: 'req-2', name: 'Valid ID', description: 'Government ID', service_id: 'service-2' },
          { id: 'req-3', name: 'Payslip', description: 'Latest payslip', service_id: 'service-1' },
        ], services: [{ id: 'service-1', name: 'Financial Aid' }, { id: 'service-2', name: 'Job Placement' }] }}
        clientRequestHistory={requestHistory}
        clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }}
        timeline={[]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Request client/i }));
    expect(screen.getByText('Referral requirements')).toBeInTheDocument();
    expect(screen.getAllByText('Valid ID').length).toBeGreaterThan(0);
    expect(screen.getByText('Payslip')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('confirms requirement deletion in app dialog and sends one delete request only on confirmation', () => {
    routerSpy.delete.mockClear();
    const confirm = vi.spyOn(window, 'confirm');
    render(<ReferralShow referral={{ ...referral, services: [{ id: 'service-1', name: 'Financial Aid' }], service_requirements: [{ id: 'req-1', name: 'Valid ID', service_id: 'service-1' }] }} clientRequestHistory={[]} clientRequestPermissions={{}} timeline={[]} />);

    fireEvent.click(screen.getByRole('button', { name: /Financial Aid/ }));
    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    expect(screen.getByRole('dialog', { name: 'Delete requirement?' })).toHaveTextContent('Valid ID');
    expect(routerSpy.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(routerSpy.delete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete requirement' }));
    expect(routerSpy.delete).toHaveBeenCalledTimes(1);
    expect(routerSpy.delete).toHaveBeenCalledWith('/referrals.services.requirements.delete/referral-1/service-1/req-1', expect.objectContaining({ preserveScroll: true, onError: expect.any(Function), onFinish: expect.any(Function) }));
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('confirms removing an assigned service before deleting it', () => {
    routerSpy.delete.mockClear();
    state.role = 'CASE_MANAGER';
    render(<ReferralShow referral={{ ...referral, services: [{ id: 'service-1', name: 'Financial Aid', pivot: { status: 'PENDING', updated_at: '2026-01-02T00:00:00Z' } }], service_requirements: [{ id: 'req-1', name: 'Valid ID', service_id: 'service-1' }] }} clientRequestHistory={[]} clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }} timeline={[]} />);

    fireEvent.click(screen.getByTitle('Remove Financial Aid'));
    expect(screen.getByRole('dialog', { name: 'Remove assigned service?' })).toHaveTextContent('Financial Aid');
    expect(screen.getByRole('dialog')).toHaveTextContent('history will remain visible');
    expect(routerSpy.delete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(routerSpy.delete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTitle('Remove Financial Aid'));
    fireEvent.change(screen.getByLabelText('Removal reason'), { target: { value: 'Duplicate assignment' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove service' }));
    expect(routerSpy.delete).toHaveBeenCalledTimes(1);
    expect(routerSpy.delete).toHaveBeenCalledWith('/referrals.services.remove/referral-1/service-1', expect.objectContaining({ data: { reason: 'Duplicate assignment' }, preserveScroll: true, onSuccess: expect.any(Function) }));
    state.role = 'AGENCY';
  });

  it('opens the unified service update modal with a milestone-only save', () => {
    state.role = 'AGENCY';
    routerSpy.patch.mockClear();
    const service = { id: 'service-1', name: 'Legal assistance', pivot: { status: 'PENDING', updated_at: '2026-01-02T00:00:00Z' } };
    const timeline = {
      summary: { label: 'Pending', active: 1, completed: 0, rejected: 0, total: 1 },
      shared: [],
      branches: [{ service_id: 'service-1', service_name: 'Legal assistance', status: 'PENDING', updated_at: '2026-01-02T00:00:00Z', removal_reason: null, events: [] }],
    };
    const firstRender = render(<ReferralShow referral={{ ...referral, services: [service] }} clientRequestHistory={[]} clientRequestPermissions={{}} timeline={timeline} />);
    expect(screen.getByText('No updates for this service yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Update service/ }));
    expect(screen.getAllByText('Keep current status').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Save update' })).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('e.g. Documents verified'), { target: { value: 'Documents verified' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save update' }).closest('form'));
    expect(routerSpy.patch).toHaveBeenCalledWith('/referrals.services.status/referral-1/service-1', expect.objectContaining({ status: null, title: 'Documents verified', updated_at: '2026-01-02T00:00:00Z' }), expect.objectContaining({ preserveScroll: true, onFinish: expect.any(Function) }));

    firstRender.unmount();
    state.agencyId = 'agency-other';
    const { unmount } = render(<ReferralShow referral={{ ...referral, status: 'COMPLETED', services: [service] }} clientRequestHistory={[]} clientRequestPermissions={{}} timeline={{ ...timeline, branches: [{ ...timeline.branches[0], status: 'PROCESSING' }] }} />);
    expect(screen.queryByRole('button', { name: /Update service/ })).not.toBeInTheDocument();
    unmount();
    state.agencyId = 'agency-1';
  });

  it('changes a service status from inside the update service modal', () => {
    state.role = 'AGENCY';
    routerSpy.patch.mockClear();
    const service = { id: 'service-1', name: 'Legal assistance', pivot: { status: 'PENDING', updated_at: '2026-01-02T00:00:00Z' } };
    const timeline = {
      summary: { label: 'Pending', active: 1, completed: 0, rejected: 0, total: 1 },
      shared: [],
      branches: [{ service_id: 'service-1', service_name: 'Legal assistance', status: 'PENDING', updated_at: '2026-01-02T00:00:00Z', removal_reason: null, events: [] }],
    };
    render(<ReferralShow referral={{ ...referral, status: 'PROCESSING', services: [service] }} clientRequestHistory={[]} clientRequestPermissions={{}} timeline={timeline} />);

    fireEvent.click(screen.getByRole('button', { name: /Update service/ }));

    // The modal's status control is the custom combobox, so choose the option
    // the way a user does: open it, then press the entry (it commits on mousedown).
    fireEvent.click(screen.getByRole('combobox', { name: 'Service status' }));
    fireEvent.mouseDown(screen.getByRole('option', { name: 'In progress' }));

    // A status change alone is a complete submission.
    expect(screen.getByRole('button', { name: 'Save update' })).toBeEnabled();

    fireEvent.submit(screen.getByRole('button', { name: 'Save update' }).closest('form'));
    expect(routerSpy.patch).toHaveBeenCalledWith('/referrals.services.status/referral-1/service-1', expect.objectContaining({ service_id: 'service-1', status: 'PROCESSING', title: null, updated_at: '2026-01-02T00:00:00Z' }), expect.any(Object));
  });

  it('keeps completed services terminal and prevents their removal', () => {
    render(<ReferralShow referral={{ ...referral, services: [{ id: 'service-done', name: 'Legal assistance', pivot: { status: 'COMPLETED' } }] }} clientRequestHistory={[]} clientRequestPermissions={{}} timeline={[]} />);
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update service' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark completed' })).not.toBeInTheDocument();
    expect(screen.queryByTitle('Remove Legal assistance')).not.toBeInTheDocument();
  });

  it('locks service changes and assignment for rejected referrals', () => {
    render(<ReferralShow referral={{ ...referral, status: 'REJECTED', services: [{ id: 'service-1', name: 'Legal assistance' }] }} clientRequestHistory={[]} clientRequestPermissions={{}} timeline={[]} serviceRequirements={[{ id: 'catalog-1', title: 'Other service' }]} />);
    expect(screen.queryByRole('button', { name: 'Update service' })).not.toBeInTheDocument();
    expect(screen.queryByTitle('Remove Legal assistance')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Service' })).not.toBeInTheDocument();
  });

  it('blocks parent completion while services remain and keeps zero-service completion option', () => {
    state.role = 'AGENCY';
    const pendingService = { id: 'service-1', name: 'Legal assistance', pivot: { status: 'PROCESSING' } };
    const { rerender } = render(<ReferralShow referral={{ ...referral, services: [pendingService] }} clientRequestHistory={[]} clientRequestPermissions={{}} timeline={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Update Status' }));
    expect(screen.getByText('Complete all assigned services before completing this referral.')).toBeInTheDocument();
    expect(document.querySelector('option[value="COMPLETED"]')).toBeNull();

    rerender(<ReferralShow referral={{ ...referral, services: [] }} clientRequestHistory={[]} clientRequestPermissions={{}} timeline={[]} />);
    expect(document.querySelector('option[value="COMPLETED"]')).toBeInTheDocument();
  });

  it('shows feedback instead of silently ignoring blank service requirement add and edit', () => {
    state.role = 'AGENCY';
    render(<ReferralShow referral={{ ...referral, services: [{ id: 'service-1', name: 'Financial Aid' }], service_requirements: [{ id: 'req-1', name: 'Valid ID', service_id: 'service-1' }] }} clientRequestHistory={[]} clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }} timeline={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Financial Aid/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add requirement/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a requirement name before adding.');
    expect(routerSpy.post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Requirement name' }), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a requirement name before saving.');
    expect(routerSpy.patch).not.toHaveBeenCalledWith('/referrals.services.requirements.update/referral-1/service-1/req-1', expect.anything(), expect.anything());
  });

  it('shows selected-agency visibility controls for reviewed client documents', () => {
    state.role = 'AGENCY';
    const reviewedHistory = [{ ...requestHistory[0], messages: [{ id: 'message-1', sender_kind: 'CLIENT_ACCESS', body: 'Document', attachments: [{ id: 'attachment-1', file_name: 'id.pdf', file_type: 'application/pdf', size: 100, request_item_id: 'item-1', review_status: 'ACCEPTED', visibility: 'HIDDEN' }] }] }];
    render(
      <ReferralShow
        referral={{ ...referral, case_file: { ...referral.case_file, referrals: [{ agency: { id: 'agency-1', name: 'Requesting Agency' } }, { agency: { id: 'agency-2', name: 'Partner Agency' } }] } }}
        clientRequestHistory={reviewedHistory}
        clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }}
        timeline={[]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Review/ }));
    const combos = screen.getAllByRole('combobox');
    expect(combos.length).toBeGreaterThan(0);
    fireEvent.click(combos[0]);
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Accept' }));
    fireEvent.click(combos[1]);
    expect(screen.getByRole('option', { name: 'Selected agencies' })).toBeInTheDocument();
  });

  it('shows selected agency picker after choosing selected visibility', () => {
    state.role = 'AGENCY';
    const reviewedHistory = [{ ...requestHistory[0], messages: [{ id: 'message-1', sender_kind: 'CLIENT_ACCESS', body: 'Document', attachments: [{ id: 'attachment-1', file_name: 'id.pdf', file_type: 'application/pdf', size: 100, request_item_id: 'item-1', review_status: 'ACCEPTED', visibility: 'HIDDEN' }] }] }];
    render(<ReferralShow referral={{ ...referral, case_file: { ...referral.case_file, referrals: [{ agency: { id: 'agency-2', name: 'Partner Agency' } }] } }} clientRequestHistory={reviewedHistory} clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }} timeline={[]} />);

    fireEvent.click(screen.getByRole('button', { name: /Review/ }));
    const combos = screen.getAllByRole('combobox');
    fireEvent.click(combos[1]);
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Selected agencies' }));
    const agencyPicker = screen.getAllByRole('combobox').at(-1);
    fireEvent.click(agencyPicker);
    expect(screen.getByRole('option', { name: 'Partner Agency' })).toBeInTheDocument();
  });

  it('shows a conversation list and switches between multiple client requests', () => {
    state.role = 'AGENCY';
    const twoRequests = [
      requestHistory[0],
      { ...requestHistory[0], id: 'request-2', title: 'Second question', status: 'COMPLETED' },
    ];
    render(
      <ReferralShow
        referral={referral}
        clientRequestHistory={twoRequests}
        clientRequestPermissions={{ canCreate: true, canReply: true, canTransition: true, canRevokeAccess: true }}
        timeline={[]}
      />,
    );

    // Conversation list pane with both subjects.
    expect(screen.getByRole('button', { name: /Client question/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Second question/ })).toBeInTheDocument();

    // First request is shown in the conversation pane by default.
    const conversationPane = document.querySelector('article');
    expect(conversationPane).not.toBeNull();
    expect(within(conversationPane).getByText('Client question')).toBeInTheDocument();
    expect(within(conversationPane).queryByText('Second question')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Second question/ }));

    const activePane = document.querySelector('article');
    expect(activePane).not.toBeNull();
    expect(within(activePane).getByText('Second question')).toBeInTheDocument();
    expect(within(activePane).queryByText('Client question')).not.toBeInTheDocument();
  });
});

describe('Referral/Show reject reason', () => {
  function renderPendingReferral() {
    state.role = 'AGENCY';
    routerSpy.patch.mockClear();
    return render(
      <ReferralShow
        referral={{ ...referral, status: 'PENDING' }}
        clientRequestHistory={[]}
        clientRequestPermissions={{}}
        timeline={[]}
      />,
    );
  }

  it('requires a reason on reject and sends it with the decision', () => {
    renderPendingReferral();
    fireEvent.click(within(document.querySelector('[data-tour="referral-actions"]')).getByRole('button', { name: 'Reject' }));

    const modal = within(document.querySelector('.fixed.inset-0.z-50'));
    const reasonSelect = modal.getByRole('combobox');
    fireEvent.click(reasonSelect);
    expect(screen.getAllByRole('option')).toHaveLength(7);
    const confirm = screen.getByRole('button', { name: 'Confirm Reject' });
    expect(confirm).toBeDisabled();

    fireEvent.mouseDown(screen.getByRole('option', { name: 'Incomplete requirements' }));
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('Enter your decision remark...'), { target: { value: 'Missing birth certificate' } });
    expect(confirm).not.toBeDisabled();

    fireEvent.click(confirm);
    expect(routerSpy.patch).toHaveBeenCalledWith(
      '/referrals.update-status/referral-1',
      expect.objectContaining({
        status: 'REJECTED',
        decision: 'REJECT',
        decision_comment: 'Missing birth certificate',
        rejection_reason: 'INCOMPLETE_REQUIREMENTS',
      }),
      expect.anything(),
    );
  });

  it('requires a longer comment when Other is selected', () => {
    renderPendingReferral();
    fireEvent.click(within(document.querySelector('[data-tour="referral-actions"]')).getByRole('button', { name: 'Reject' }));

    const modal = within(document.querySelector('.fixed.inset-0.z-50'));
    fireEvent.click(modal.getByRole('combobox'));
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Other' }));
    expect(screen.getByText('Please explain in at least 10 characters.')).toBeInTheDocument();

    const confirm = screen.getByRole('button', { name: 'Confirm Reject' });
    fireEvent.change(screen.getByPlaceholderText('Enter your decision remark...'), { target: { value: 'short' } });
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('Enter your decision remark...'), { target: { value: 'Agency closed this program' } });
    expect(confirm).not.toBeDisabled();

    fireEvent.click(confirm);
    expect(routerSpy.patch).toHaveBeenCalledWith(
      '/referrals.update-status/referral-1',
      expect.objectContaining({ rejection_reason: 'OTHER', decision_comment: 'Agency closed this program' }),
      expect.anything(),
    );
  });

  it('sends the reason through the Update Status REJECTED path', () => {
    state.role = 'AGENCY';
    routerSpy.patch.mockClear();
    render(
      <ReferralShow
        referral={{ ...referral, status: 'PROCESSING' }}
        clientRequestHistory={[]}
        clientRequestPermissions={{}}
        timeline={[]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Update Status' }));

    const modal = within(screen.getByText('New Status').closest('.fixed'));
    const statusSelect = modal.getAllByRole('combobox').find((select) => select.textContent.includes('Processing'));
    fireEvent.click(statusSelect);
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Rejected' }));

    const reasonSelect = modal.getAllByRole('combobox').find((select) => select.textContent.includes('Select a reason'));
    expect(reasonSelect).toBeDefined();
    fireEvent.click(reasonSelect);
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Outside agency mandate' }));
    fireEvent.change(modal.getByPlaceholderText('Enter a remark for this status update...'), { target: { value: 'Not our mandate' } });
    fireEvent.click(modal.getByRole('button', { name: 'Update Status' }));

    expect(routerSpy.patch).toHaveBeenCalledWith(
      '/referrals.update-status/referral-1',
      expect.objectContaining({
        status: 'REJECTED',
        decision: 'REJECT',
        rejection_reason: 'OUTSIDE_MANDATE',
        decision_comment: 'Not our mandate',
      }),
      expect.anything(),
    );
  });
});
