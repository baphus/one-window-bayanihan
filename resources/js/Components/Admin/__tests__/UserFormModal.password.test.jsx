import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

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
                post: vi.fn(),
                patch: vi.fn(),
                clearErrors: vi.fn(),
                setError: vi.fn(),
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

        expect(screen.getByText('At least 8 characters')).toBeInTheDocument();
        expect(screen.getByText('Must include a symbol')).toBeInTheDocument();
        expect(container.querySelectorAll('.text-green-600')).toHaveLength(1); // max length is met while empty

        fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Str0ng!Pass' } });

        expect(container.querySelectorAll('.text-green-600')).toHaveLength(6);
    });

    it('flags a confirmation that does not match and clears it when it does', () => {
        renderCreate();

        fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Str0ng!Pass' } });
        fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'Str0ng!Pas' } });
        expect(screen.getByText('Passwords do not match')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'Str0ng!Pass' } });
        expect(screen.getByText('Passwords match')).toBeInTheDocument();
    });

    it('offers a show/hide toggle', () => {
        renderCreate();

        fireEvent.click(screen.getAllByRole('button', { name: 'Show password' })[0]);
        expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text');
    });
});
