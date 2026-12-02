import { z } from 'zod';
import createPasswordSchema, { withPasswordConfirmation } from '@/utils/createPasswordSchema';

/**
 * Reserved characters the server rejects in free-text fields
 * (App\Http\Middleware\RejectReservedCharacters).
 */
export const RESERVED_CHARACTERS = ['<', '>', '/'];

/**
 * A human-name field: required when `required`, letters/spaces/periods/hyphens
 * only, and never the reserved characters. Kept intentionally permissive on
 * Unicode letters so Filipino names such as "Ñíñez" pass.
 */
export function personNameSchema(label, { required = false } = {}) {
  const base = z
    .string()
    .refine((value) => !RESERVED_CHARACTERS.some((char) => value.includes(char)), {
      message: `${label} cannot contain <, >, or /.`,
    })
    .refine((value) => value === '' || /^[\p{L}\p{M} .'-]+$/u.test(value), {
      message: `${label} may only contain letters, spaces, periods, hyphens, and apostrophes.`,
    });

  return required
    ? base.refine((value) => value.trim() !== '', { message: `${label} is required.` })
    : base;
}

/** An ISO `YYYY-MM-DD` date that is at least 10 years before today. */
export function minimumAgeTenSchema(label = 'Date of birth', { required = true } = {}) {
  return z
    .string()
    .refine((value) => !required || value !== '', { message: `${label} is required.` })
    .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value), {
      message: `Please provide a valid ${label.toLowerCase()}.`,
    })
    .refine((value) => value === '' || value <= maximumBirthDate(10), {
      message: `${label} must make you at least 10 years old.`,
    });
}

/**
 * Latest birth date that still satisfies the minimum age. Uses local calendar
 * parts (not UTC) so the boundary matches the server's `now()->subYears(10)`.
 */
export function maximumBirthDate(age = 10, today = new Date()) {
  const year = today.getFullYear() - age;
  const month = today.getMonth();
  const day = Math.min(today.getDate(), new Date(year, month + 1, 0).getDate());
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Registration schema — identity, email, and password using server-defined rules.
 *
 * Mirrors ValidatesUserIdentity and the registration controller's rules so
 * every failure is reported inline before the request is sent; the server
 * still re-validates everything.
 */
export function makeRegisterSchema(rules) {
  return withPasswordConfirmation(z.object({
    first_name: personNameSchema('First name', { required: true }),
    middle_name: personNameSchema('Middle name'),
    last_name: personNameSchema('Last name', { required: true }),
    suffix: z.string().optional(),
    date_of_birth: minimumAgeTenSchema('Date of birth', { required: true }),
    sex: z
      .string()
      .refine((value) => ['MALE', 'FEMALE'].includes(value), { message: 'Please select your sex.' }),
    email: z
      .string()
      .min(1, 'Email is required.')
      .email('Please provide a valid email address.'),
    password: createPasswordSchema(rules),
    password_confirmation: z
      .string()
      .min(1, 'Please confirm your password.'),
  }));
}

/**
 * Password reset schema — password uses server-defined rules.
 */
export function makeResetPasswordSchema(rules) {
  return withPasswordConfirmation(z.object({
    email: z
      .string()
      .min(1, 'Email is required.')
      .email('Please provide a valid email address.'),
    password: createPasswordSchema(rules),
    password_confirmation: z
      .string()
      .min(1, 'Please confirm your password.'),
    token: z
      .string()
      .min(1, 'Reset token is required.'),
  }));
}

/**
 * Confirm password schema — just checks the field is filled (current password re-auth).
 */
export const confirmPasswordSchema = z.object({
  password: z
    .string()
    .min(1, 'Password is required.'),
});

/**
 * Login schema — email format + password not-empty (no complexity check on login).
 */
export function makeLoginSchema() {
  return z.object({
    email: z
      .string()
      .min(1, 'Email is required.')
      .email('Please provide a valid email address.'),
    password: z
      .string()
      .min(1, 'Password is required.'),
  });
}

/**
 * Forgot password schema — email format only.
 */
export function makeForgotPasswordSchema() {
  return z.object({
    email: z
      .string()
      .min(1, 'Email is required.')
      .email('Please provide a valid email address.'),
  });
}
