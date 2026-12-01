import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AgencyFormModal from '../AgencyFormModal';

globalThis.route = (name) => `/mocked/${name}`;

const mocks = vi.hoisted(() => ({ transform: vi.fn() }));

vi.mock('@inertiajs/react', () => ({
  usePage: () => ({ props: { auth: { user: { id: 'test-user' } } } }),
  useForm: (initial) => ({
    data: initial,
    setData: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    transform: mocks.transform,
    processing: false,
    errors: {},
    setError: vi.fn(),
    clearErrors: vi.fn(),
  }),
}));
vi.mock('@/Hooks/useClientValidation', () => ({ default: () => ({ validate: () => true }) }));
vi.mock('@/Components/AgencyMapView', () => ({ default: () => null }));
vi.mock('../LogoUpload', () => ({ default: () => null }));
vi.mock('@/Components/InputError', () => ({ default: () => null }));
vi.mock('@/Hooks/useSessionDraft', () => ({ default: () => ({ clear: vi.fn(), onSuccess: vi.fn(), status: '' }) }));
vi.mock('@/Components/DraftControls', () => ({ default: () => null }));

describe('AgencyFormModal contact parser', () => {
  it('omits structured fields on unchanged edits so legacy text survives backend combining', () => {
    const contact_info = 'Office hours: weekdays\nPhone: 555-0100';
    const { container } = render(<AgencyFormModal agency={{ id: 'agency-id', contact_info }} onClose={vi.fn()} />);
    fireEvent.submit(container.querySelector('form'));
    const transform = mocks.transform.mock.calls.at(-1)[0];
    expect(transform({ name: 'Office', contact_info, contact_address: contact_info, contact_tel: '', contact_email: '' }))
      .toEqual({ name: 'Office', contact_info });
  });
  it('loads Tel and Email from legacy contact information', () => {
    render(<AgencyFormModal agency={{
      contact_info: 'Address: 123 Main Street\nSecond floor\nTel: 555-0100\nEmail: office@example.test',
    }} onClose={vi.fn()} />);

    expect(screen.getByDisplayValue('555-0100')).toBeInTheDocument();
    expect(screen.getByDisplayValue('office@example.test')).toBeInTheDocument();
    expect(screen.getByText(/Legacy address: 123 Main Street/)).toBeInTheDocument();
  });

  it('rebuilds contact info when a structured address replaces a legacy address', () => {
    const contact_info = 'Address: Old Office\nTel: 555-0100';
    const { container } = render(<AgencyFormModal agency={{
      id: 'agency-id', contact_info, region: 'Region VII (Central Visayas)',
    }} onClose={vi.fn()} />);
    fireEvent.submit(container.querySelector('form'));
    const transform = mocks.transform.mock.calls.at(-1)[0];

    expect(transform({ contact_info, contact_tel: '555-0100', contact_email: '', region: 'Region VII (Central Visayas)' }))
      .toEqual({ contact_info, contact_tel: '555-0100', contact_email: '', region: 'Region VII (Central Visayas)' });
  });

  it.each([
    'Legacy prefix\nAddress: 123 Main Street\nTel: 555-0100',
    'Address: 123 Main Street\nTel: 555-0100\nOffice hours: weekdays',
    'Address: First address\nAddress: Second address\nTel: 555-0100',
    'Address: 123 Main Street\nTel: First phone\nTel: Second phone',
  ])('preserves ambiguous legacy contact text unchanged', (contact_info) => {
    const { container } = render(<AgencyFormModal agency={{ contact_info }} onClose={vi.fn()} />);

    expect(container.textContent).toContain(contact_info);
  });
});
