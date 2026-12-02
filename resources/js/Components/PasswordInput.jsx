import { useState } from 'react';
import InputError from '@/Components/InputError';
import PasswordStrengthMeter from '@/Components/PasswordStrengthMeter';

export default function PasswordInput({
  id,
  label,
  value,
  onChange,
  onBlur,
  error,
  autoComplete,
  autoFocus,
  showStrengthMeter = false,
  rules,
  confirmation,
  placeholder,
  readOnly,
  required,
  className = '',
}) {
  const [show, setShow] = useState(false);
  const errorId = `${id}-error`;

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-2 block text-xs font-bold uppercase tracking-widest text-on-surface-variant">
          {label}{required && <><span aria-hidden="true" className="ml-1 text-red-600">*</span><span className="sr-only"> Required</span></>}
        </label>
      )}

      <div className="relative">
        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-variant/40 text-[20px] material-symbols-outlined" aria-hidden="true">
          lock
        </span>

        <input
          id={id}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          className={`w-full border bg-surface-container px-4 py-3 pl-12 pr-12 text-sm focus:outline-none rounded-md ${error ? 'border-red-500 focus:border-red-500' : 'border-outline-variant focus:border-primary'}`}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          placeholder={placeholder}
          readOnly={readOnly}
          required={required}
          aria-required={required ? 'true' : undefined}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
        />

        <button
          type="button"
          onClick={() => setShow(!show)}
          className="absolute right-4 top-1/2 -translate-y-1/2 text-on-surface-variant/40 hover:text-primary"
          tabIndex={-1}
          aria-label={show ? 'Hide password' : 'Show password'}
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
            {show ? 'visibility_off' : 'visibility'}
          </span>
        </button>
      </div>

      <InputError id={errorId} message={error} className="mt-2" />

      {showStrengthMeter && (
        <PasswordStrengthMeter
          value={value}
          rules={rules}
          confirmation={confirmation}
          showAll
        />
      )}
    </div>
  );
}
