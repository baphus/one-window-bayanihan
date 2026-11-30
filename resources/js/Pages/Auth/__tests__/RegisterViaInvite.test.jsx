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

        expect(screen.getAllByText('Must include an uppercase letter')[0]).toBeInTheDocument();

        const before = container.querySelectorAll('.text-green-600').length;
        fireEvent.change(document.getElementById('invite-password'), { target: { value: 'Str0ng!Pass' } });

        expect(container.querySelectorAll('.text-green-600').length).toBeGreaterThan(before);
    });

    it('flags a confirmation that does not match', () => {
        render(<RegisterViaInvite invite={invite} />);

        fireEvent.change(document.getElementById('invite-password'), { target: { value: 'Str0ng!Pass' } });
        fireEvent.change(document.getElementById('invite-password-confirm'), { target: { value: 'nope' } });

        expect(screen.getAllByText('Passwords do not match')[0]).toBeInTheDocument();
    });

    it('offers a show/hide toggle on both password fields', () => {
        render(<RegisterViaInvite invite={invite} />);

        fireEvent.click(screen.getAllByRole('button', { name: 'Show password' })[1]);
        expect(document.getElementById('invite-password-confirm')).toHaveAttribute('type', 'text');
    });
});