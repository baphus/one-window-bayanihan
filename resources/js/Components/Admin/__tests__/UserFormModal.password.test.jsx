import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const { setError, post } = vi.hoisted(() => ({ setError: vi.fn(), post: vi.fn() }));

vi.mock('@inertiajs/react', async () => {
    const { useState } = await import('react');
    return {
        router: { post: vi.fn(), patch: vi.fn() },
        usePage: () => ({
            props: {
                roles: { ADMIN: 'ADMIN', CASE_MANAGER: 'CASE_MANAGER', AGENCY: 'AGENCY' },
                passwordRules: { min_length: 8, max_length: 64, require_mixed_case: true, require_numbers: true, require_symbols: true },
            },
        }),
        useForm: (initial) => {
            const [data, setState] = useState(initial);
            return {
                data,
                setData: (key, value) => setState((prev) => ({ ...prev, [key]: value })),
                errors: {},
                processing: false,
                post,
                patch: vi.fn(),
                clearErrors: vi.fn(),
                setError,
                transform: vi.fn(),
            };
        },
    };
});
vi.mock('@/Components/Select', () => ({ default: () => null }));
vi.mock('@/Components/MfaConfirmDialog', () => ({ default: () => null }));
vi.mock('@/Hooks/useMfaStatus', () => ({ default: () => ({ status: null }) }));
vi.mock('@/Components/IdentityFields', () => ({ default: () => null, emptyIdentity: () => ({}) }));

import UserFormModal from '../UserFormModal';

describe('UserFormModal password fields', () => {
    const renderCreate = () => render(<UserFormModal agencies={[]} onClose={vi.fn()} initialMode="create" />);

    it('shows the requirement checklist and ticks each rule as it is met', () => {
        const { container } = renderCreate();

        expect(screen.getAllByText('At least 8 characters')[0]).toBeInTheDocument();
        expect(screen.getAllByText('Must include a symbol')[0]).toBeInTheDocument();
        const before = container.querySelectorAll('.text-green-600').length;

        fireEvent.change(document.getElementById('user-create-password'), { target: { value: 'Str0ng!Pass' } });

        expect(container.querySelectorAll('.text-green-600').length).toBeGreaterThan(before);
    });

    it('flags a confirmation that does not match and clears it when it does', () => {
        renderCreate();

        fireEvent.change(document.getElementById('user-create-password'), { target: { value: 'Str0ng!Pass' } });
        fireEvent.change(document.getElementById('user-create-password-confirm'), { target: { value: 'Str0ng!Pas' } });
        expect(screen.getByText('Passwords do not match')).toBeInTheDocument();

        fireEvent.change(document.getElementById('user-create-password-confirm'), { target: { value: 'Str0ng!Pass' } });
        expect(screen.getByText('Passwords match')).toBeInTheDocument();
    });

    it('blocks submit for a staff account when the confirmation does not match', () => {
        const { container } = renderCreate();

        fireEvent.change(document.getElementById('user-create-password'), { target: { value: 'Str0ng!Pass' } });
        fireEvent.change(document.getElementById('user-create-password-confirm'), { target: { value: 'Str0ng!Pas' } });
        fireEvent.submit(container.querySelector('form'));

        expect(setError).toHaveBeenCalledWith('password_confirmation', 'Passwords do not match.');
        expect(post).not.toHaveBeenCalled();
    });

    it('offers a show/hide toggle on both password fields', () => {
        renderCreate();

        fireEvent.click(screen.getAllByRole('button', { name: 'Show password' })[0]);
        expect(document.getElementById('user-create-password')).toHaveAttribute('type', 'text');
        expect(document.getElementById('user-create-password-confirm')).toHaveAttribute('type', 'password');
        expect(screen.getAllByRole('button', { name: /password/i })).toHaveLength(2);
    });
});