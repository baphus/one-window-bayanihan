import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IdentityFields from '../IdentityFields';

it('limits account DOB to age 10 while allowing the exact boundary birthday', () => {
  const setData = vi.fn();
  function StatefulIdentityFields() {
    const [data, updateData] = useState({ date_of_birth: '' });
    return <IdentityFields data={data} requireDemographics setData={(key, value) => { setData(key, value); updateData((current) => ({ ...current, [key]: value })); }} />;
  }
  render(<StatefulIdentityFields />);
  const input = screen.getByLabelText(/Date of birth/);
  const minimum = new Date();
  minimum.setFullYear(minimum.getFullYear() - 10);
  const value = `${minimum.getFullYear()}-${String(minimum.getMonth() + 1).padStart(2, '0')}-${String(minimum.getDate()).padStart(2, '0')}`;
  expect(input.max).toBe(value);
  expect(screen.queryByText(/at least 10 years/)).not.toBeInTheDocument();
  fireEvent.blur(input);
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input.className).toContain('border-red-500');
  expect(screen.getByText(/at least 10 years/)).toBeVisible();
  fireEvent.change(input, { target: { value } });
  expect(input.validity.valid).toBe(true);
  expect(screen.queryByText(/at least 10 years/)).not.toBeInTheDocument();
  expect(setData).toHaveBeenCalledWith('date_of_birth', value);
});

it('reports a server error under the field and marks it invalid', () => {
  render(
    <IdentityFields
      data={{ first_name: 'Ana<', middle_name: '', last_name: 'Cruz', suffix: '', date_of_birth: '1990-01-01', sex: 'FEMALE' }}
      setData={vi.fn()}
      errors={{ first_name: 'The first_name field cannot contain the characters <, >, or /.' }}
      requireDemographics
    />,
  );

  const input = screen.getByLabelText(/First name/);
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveAttribute('aria-describedby', 'identity-first_name-error');
  expect(screen.getByText(/cannot contain the characters/)).toBeVisible();
  expect(screen.getByLabelText(/Last name/)).not.toHaveAttribute('aria-invalid');
});

it('calls onBlurField so the page can validate that field', () => {
  const onBlurField = vi.fn();
  render(<IdentityFields data={{}} setData={vi.fn()} errors={{}} requireDemographics onBlurField={onBlurField} />);

  fireEvent.blur(screen.getByLabelText(/First name/));

  expect(onBlurField).toHaveBeenCalledWith('first_name');
});
