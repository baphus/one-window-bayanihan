import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IdentityFields from '../IdentityFields';

it('limits account DOB to age 16 while allowing exact birthday', () => {
  const setData = vi.fn();
  function StatefulIdentityFields() {
    const [data, updateData] = useState({ date_of_birth: '' });
    return <IdentityFields data={data} requireDemographics setData={(key, value) => { setData(key, value); updateData((current) => ({ ...current, [key]: value })); }} />;
  }
  render(<StatefulIdentityFields />);
  const input = screen.getByLabelText(/Date of birth/);
  const minimum = new Date();
  minimum.setFullYear(minimum.getFullYear() - 16);
  const value = `${minimum.getFullYear()}-${String(minimum.getMonth() + 1).padStart(2, '0')}-${String(minimum.getDate()).padStart(2, '0')}`;
  expect(input.max).toBe(value);
  expect(screen.queryByText('Please enter a valid date of birth.')).not.toBeInTheDocument();
  fireEvent.blur(input);
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input.className).toContain('border-red-500');
  expect(screen.getByText('Please enter a valid date of birth.')).toBeVisible();
  fireEvent.change(input, { target: { value } });
  expect(input.validity.valid).toBe(true);
  expect(screen.queryByText('Please enter a valid date of birth.')).not.toBeInTheDocument();
  expect(setData).toHaveBeenCalledWith('date_of_birth', value);
});

it('shows generic red error for underage DOB after blur and clears on valid correction', () => {
  function StatefulIdentityFields() {
    const [data, updateData] = useState({ date_of_birth: '2011-01-01' });
    return <IdentityFields data={data} requireDemographics setData={(key, value) => updateData((current) => ({ ...current, [key]: value }))} />;
  }
  render(<StatefulIdentityFields />);
  const input = screen.getByLabelText(/Date of birth/);
  fireEvent.blur(input);
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input.className).toContain('border-red-500');
  expect(screen.getByText('Please enter a valid date of birth.')).toBeVisible();
  expect(screen.queryByText(/16 years old/i)).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: input.max } });
  expect(input).not.toHaveAttribute('aria-invalid');
  expect(screen.queryByText('Please enter a valid date of birth.')).not.toBeInTheDocument();
});
