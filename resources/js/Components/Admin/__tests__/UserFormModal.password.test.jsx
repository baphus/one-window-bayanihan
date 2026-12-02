import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), setError: vi.fn() }));

vi.mock('@inertiajs/react', async () => {
    const { useState } = await import('react');
    return {
        router: { post: vi.fn(), patch: vi.fn(), reload: vi.fn() },
        usePage: () => ({
            props: {
                auth: { user: { id: 'admin-1' } },
                roles: { ADMIN: 'ADMIN', CASE_MANAGER: 'CASE_MANAGER', AGENCY: 'AGENCY', OFW: 'OFW' },
                passwordRules: { min_length: 8, max_length: 64, require_mixed_case: true, require_numbers: true, require_symbols: true },
            },
        }),
        useForm: (initial) => {
            const [data, setState] = useState(initial);
            const [errors, setErrors] = useState({});
            return {
                data,
                setData: (key, value) => setState((prev) => ({ ...prev, [key]: value })),
                errors,
                processing: false,
                post: mocks.post,
                patch: mocks.patch,
                clearErrors: vi.fn(),
                setError: (key, message) => setErrors((prev) => ({ ...prev, [key]: message })),
                transform: vi.fn(),
            };
        },
    };
});
vi.mock('@/Components/Select', () => ({ default: () => null }));
vi.mock('@/Components/MfaConfirmDialog', () => ({ default: () => null }));
vi.mock('@/Hooks/useMfaStatus', () => ({ default: () => ({ status: null }) }));
vi.mock('@/Components/IdentityFields', () => ({ default: () => null, emptyIdentity: () => ({}) }));
vi.mock('@/Hooks/useSessionDraft', () => ({ default: () => ({ clear: vi.fn(), onSuccess: vi.fn(), status: '' }) }));
vi.mock('@/Components/DraftControls', () => ({ default: () => null }));

import UserFormModal from '../UserFormModal';

/**
 * Admin-created accounts get a generated temporary password, so the create
 * form no longer carries password inputs: the server mints it and the modal
 * only tells the admin it is shown once.
 */
describe('UserFormModal create mode password contract', () => {
    const renderCreate = () => render(<UserFormModal agencies={[]} onClose={vi.fn()} initialMode="create" />);

    it('does not render password fields on create', () => {
        renderCreate();

        expect(document.getElementById('user-create-password')).toBeNull();
        expect(document.getElementById('user-create-password-confirm')).toBeNull();
    });

    it('tells the admin the temporary password is generated and shown once', () => {
        renderCreate();

        expect(screen.getByText(/generated and shown once after account creation/i)).toBeInTheDocument();
        expect(screen.getByText(/must change it before using the app/i)).toBeInTheDocument();
    });
});
