import { useState } from 'react';
import InputError from '@/Components/InputError';
import Select from '@/Components/Select';
import { getMaximumBirthDate } from '@/lib/dates';

const INPUT = {
  default: 'mt-1 block w-full rounded-lg border-slate-300 shadow-sm focus:border-primary focus:ring-primary text-sm',
  brand: 'w-full border border-outline-variant bg-surface-container px-4 py-2.5 text-sm focus:border-primary focus:outline-none rounded-md',
};

// Select's own base already sets the control box, so no `block` here.
const SELECT = {
  default: 'mt-1 w-full rounded-lg border-slate-300 shadow-sm focus:border-primary focus:ring-primary text-sm',
  brand: 'w-full border border-outline-variant bg-surface-container px-4 text-sm focus:border-primary focus:outline-none rounded-md',
};

const LABEL = {
  default: 'block text-sm font-medium text-slate-700',
  brand: 'mb-1 block text-xs font-bold uppercase tracking-widest text-on-surface-variant',
};

const INVALID = 'border-red-500 focus:border-red-500 focus:ring-red-500';

/**
 * The six identity columns every account shares. `required` marks the two
 * names for everyone; `requireDemographics` adds OFW's mandatory birth date
 * and sex (they drive age-based assessment on intake).
 *
 * `variant="brand"` is the registration page's look, which has no Tailwind
 * Forms plugin classes, so the invalid state is a plain red border there.
 */
export function emptyIdentity(user) {
  return {
    first_name: user?.first_name ?? '',
    middle_name: user?.middle_name ?? '',
    last_name: user?.last_name ?? '',
    suffix: user?.suffix ?? '',
    date_of_birth: user?.date_of_birth ?? '',
    sex: user?.sex ?? '',
  };
}

export default function IdentityFields({ data, setData, errors = {}, requireDemographics = false, variant = 'default', onBlurField }) {
  const input = INPUT[variant] ?? INPUT.default;
  const select = SELECT[variant] ?? SELECT.default;
  const label = LABEL[variant] ?? LABEL.default;
  const [dobTouched, setDobTouched] = useState(false);

  const fieldError = (name) => errors[name];
  const invalid = (name) => (fieldError(name) ? 'true' : undefined);
  const describedBy = (name) => (fieldError(name) ? `identity-${name}-error` : undefined);

  // Mirrors the server's "at least 10 years old" rule so the form fails before submit.
  const underMinimumAge = Boolean(data.date_of_birth) && data.date_of_birth > getMaximumBirthDate(10);
  const localDobError = dobTouched && ((requireDemographics && !data.date_of_birth) || underMinimumAge)
    ? 'Date of birth must be at least 10 years ago.'
    : '';
  const dobError = fieldError('date_of_birth') || localDobError;

  const error = (name) => (
    <InputError id={`identity-${name}-error`} message={fieldError(name)} className="mt-1" />
  );

  const touch = (name) => onBlurField?.(name);

  const field = (name, text, required = false) => (
    <div>
      <label className={label} htmlFor={`identity-${name}`}>
        {text}{required && <span className="text-red-500"> *</span>}
      </label>
      <input
        id={`identity-${name}`}
        type="text"
        value={data[name] ?? ''}
        onChange={(event) => setData(name, event.target.value)}
        onBlur={() => touch(name)}
        className={`${input} ${fieldError(name) ? INVALID : ''}`}
        required={required}
        maxLength={255}
        aria-invalid={invalid(name)}
        aria-describedby={describedBy(name)}
        autoComplete={name === 'first_name' ? 'given-name' : name === 'middle_name' ? 'additional-name' : name === 'last_name' ? 'family-name' : 'off'}
      />
      {error(name)}
    </div>
  );

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {field('first_name', 'First name', true)}
      {field('middle_name', 'Middle name')}
      {field('last_name', 'Last name', true)}
      <div>
        <label className={label} htmlFor="identity-suffix">
          Suffix
        </label>
        <Select
          id="identity-suffix"
          value={data.suffix ?? ''}
          onChange={(event) => setData('suffix', event.target.value)}
          className={select}
          autoComplete="honorific-suffix"
          aria-invalid={invalid('suffix')}
          aria-describedby={describedBy('suffix')}
        >
          <option value="">None</option>
          <option value="Jr.">Jr.</option>
          <option value="Sr.">Sr.</option>
          <option value="II">II</option>
          <option value="III">III</option>
          <option value="IV">IV</option>
          <option value="V">V</option>
        </Select>
        {error('suffix')}
      </div>
      <div>
        <label className={label} htmlFor="identity-date_of_birth">
          Date of birth{requireDemographics && <span className="text-red-500"> *</span>}
        </label>
        <input
          id="identity-date_of_birth"
          type="date"
          value={data.date_of_birth ?? ''}
          onChange={(event) => {
            const value = event.target.value;
            event.target.setCustomValidity(value && value > getMaximumBirthDate(10) ? 'Date of birth must be at least 10 years ago.' : '');
            setData('date_of_birth', value);
          }}
          onBlur={() => { setDobTouched(true); touch('date_of_birth'); }}
          onInvalid={(event) => {
            setDobTouched(true);
            event.currentTarget.setCustomValidity(event.currentTarget.value && event.currentTarget.value > getMaximumBirthDate(10) ? 'Date of birth must be at least 10 years ago.' : '');
          }}
          aria-invalid={dobError ? 'true' : undefined}
          aria-describedby={dobError ? 'identity-date_of_birth-error' : undefined}
          className={`${input} ${dobError ? INVALID : ''}`}
          required={requireDemographics}
          max={getMaximumBirthDate(10)}
          autoComplete="bday"
        />
        {fieldError('date_of_birth') ? error('date_of_birth') : localDobError ? <InputError id="identity-date_of_birth-error" message={localDobError} className="mt-1" /> : null}
      </div>
      <div>
        <label className={label} htmlFor="identity-sex">
          Sex{requireDemographics && <span className="text-red-500"> *</span>}
        </label>
        <Select
          id="identity-sex"
          data-identity-select="sex"
          value={data.sex ?? ''}
          onChange={(event) => setData('sex', event.target.value)}
          onBlur={() => touch('sex')}
          className={select}
          required={requireDemographics}
          aria-invalid={invalid('sex')}
          aria-describedby={describedBy('sex')}
        >
          <option value="">Select sex...</option>
          <option value="MALE">Male</option>
          <option value="FEMALE">Female</option>
        </Select>
        {error('sex')}
      </div>
    </div>
  );
}
