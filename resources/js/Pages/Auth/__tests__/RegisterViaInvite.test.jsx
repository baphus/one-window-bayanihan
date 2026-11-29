import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@inertiajs/react', async () => {
    const { useState } = await import('react');
    return {
        Head: () => null,
        Link: ({ children }) => <a>{children}</a>,
        router: { post: vi.fn() },
        usePage: () => ({
            props: {
                roles: {},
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
            };
        },
    };
});
vi.mock('@/Components/landing/AppFooter', () => ({ default: () => null }));
vi.mock('@/Components/landing/AppHeader', () => ({ default: () => null }));
vi.mock('@/Components/AvatarPicker', () => ({ default: () => null }));
vi.mock('@/Components/IdentityFields', () => ({ default: () => null, emptyIdentity: () => ({}) }));

import RegisterViaInvite from '../RegisterViaInvite';

const invite = { token: 'abc', email: 'new@example.com', role: 'CASE_MANAGER' };

vi.stubGlobal('route', (name) => `/${name}`);

describe('RegisterViaInvite password fields', () => {
    it('shows the requirement checklist and ticks rules as they are met', () => {
        const { container } = render(<RegisterViaInvite invite={invite} />);

        expect(screen.getByText('Must include an uppercase letter')).toBeInTheDocument();

        const before = container.querySelectorAll('.text-green-600').length;
        fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Str0ng!Pass' } });

        expect(container.querySelectorAll('.text-green-600').length).toBeGreaterThan(before);
    });

    it('flags a confirmation that does not match', () => {
        render(<RegisterViaInvite invite={invite} />);

        fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Str0ng!Pass' } });
        fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'nope' } });

        expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    });
});
