import { z } from 'zod';

/**
 * Reserved characters the server rejects in every free-text field
 * (App\Http\Middleware\RejectReservedCharacters).
 */
export const RESERVED_CHARACTERS = ['<', '>', '/'];

/** Rejects `<`, `>` and `/` so the form fails before the server round-trip. */
export function noReservedCharacters(label) {
  return z
    .string()
    .refine((value) => !RESERVED_CHARACTERS.some((char) => value.includes(char)), {
      message: `${label} cannot contain <, >, or /.`,
    });
}

/**
 * A human name. Letters, spaces, periods, hyphens and apostrophes only, so
 * `Juan`, `Dela Cruz`, `O'Brien`, `Nuñez` and `Jr.` pass while markup cannot.
 */
export function personNameSchema(label, { required = false } = {}) {
  const base = noReservedCharacters(label).refine(
    (value) => value === '' || /^[\p{L}\p{M} .'-]+$/u.test(value),
    { message: `${label} may only contain letters, spaces, periods, hyphens, and apostrophes.` },
  );

  return required
    ? base.refine((value) => value.trim() !== '', { message: `${label} is required.` })
    : base;
}

/** An ISO `YYYY-MM-DD` date that is at least `age` years before today. */
export function minimumAgeSchema(label, { required = true, age = 10 } = {}) {
  return z
    .string()
    .refine((value) => !required || value !== '', { message: `${label} is required.` })
    .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value), {
      message: `Please provide a valid ${label.toLowerCase()}.`,
    })
    .refine((value) => value === '' || value <= maximumBirthDate(age), {
      message: `${label} must make the person at least ${age} years old.`,
    });
}

/**
 * Latest birth date that still satisfies the minimum age. Uses local calendar
 * parts (not UTC) so the boundary matches the server's `now()->subYears()`.
 */
export function maximumBirthDate(age = 10, today = new Date()) {
  const year = today.getFullYear() - age;
  const month = today.getMonth();
  const day = Math.min(today.getDate(), new Date(year, month + 1, 0).getDate());
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Admin user create/edit modal.
 *
 * Covers the identity columns, the optional profile text, and the email. The
 * password is never validated here: admin-created accounts get a generated
 * temporary password on the server.
 *
 * @param {{ requireDemographics?: boolean, isStaff?: boolean }} options
 */
export function makeAdminUserSchema({ requireDemographics = false, isStaff = false } = {}) {
  const schema = {
    first_name: personNameSchema('First name', { required: true }),
    middle_name: personNameSchema('Middle name'),
    last_name: personNameSchema('Last name', { required: true }),
    suffix: noReservedCharacters('Suffix'),
    date_of_birth: minimumAgeSchema('Date of birth', { required: requireDemographics }),
    sex: requireDemographics
      ? z.string().refine((value) => ['MALE', 'FEMALE'].includes(value), { message: 'Please select a sex.' })
      : z.string().optional(),
    email: z
      .string()
      .min(1, 'Email is required.')
      .email('Please provide a valid email address.'),
    contact_number: noReservedCharacters('Contact number').optional(),
    mfa_change_reason: noReservedCharacters('Reason').optional(),
  };

  if (isStaff) {
    schema.position = noReservedCharacters('Occupation / designation').optional();
    schema.department = noReservedCharacters('Department / division').optional();
    schema.office_location = noReservedCharacters('Office location').optional();
    schema.bio = noReservedCharacters('Bio / notes').optional();
  }

  return z.object(schema);
}
