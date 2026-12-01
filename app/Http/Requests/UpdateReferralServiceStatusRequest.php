<?php

namespace App\Http\Requests;

use App\Enums\UserRole;
use App\Support\ReportCalendar;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateReferralServiceStatusRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()?->is_active === true
            && in_array($this->user()?->role, [UserRole::AGENCY->value, UserRole::CASE_MANAGER->value, UserRole::ADMIN->value], true);
    }

    public function rules(): array
    {
        return [
            'status' => ['nullable', 'string', Rule::in(['PROCESSING', 'FOR_COMPLIANCE', 'COMPLETED', 'REJECTED'])],
            'title' => ['nullable', 'string', 'max:255'],
            'reason' => ['nullable', 'string', 'max:5000', Rule::requiredIf(fn () => in_array($this->input('status'), ['FOR_COMPLIANCE', 'REJECTED'], true))],
            'occurred_at' => ['nullable', 'date', 'before_or_equal:'.now(ReportCalendar::timezone())->addMinutes(5)->toDateTimeString()],
            'updated_at' => ['required', 'date'],
        ];
    }

    /**
     * `datetime-local` sends wall-clock time in the operating timezone, but the
     * applied `app.timezone` is UTC. Interpretation therefore has to happen
     * here so a Manila 22:58 update is not read as 22:58 UTC (5:58 the next
     * morning in Manila) and rejected as "in the future".
     */
    protected function prepareForValidation(): void
    {
        foreach (['occurred_at', 'updated_at'] as $field) {
            $value = $this->input($field);

            if (! is_string($value) || trim($value) === '') {
                continue;
            }

            try {
                $parsed = CarbonImmutable::parse($value, ReportCalendar::timezone());

                // Expected-write tokens are compared against the stored UTC
                // pivot value, which the browser received already normalised.
                // Only free-entry occurred_at carries the user's wall clock.
                $this->merge([
                    $field => $field === 'updated_at'
                        ? $parsed->toDateTimeString()
                        : $parsed->setTimezone(config('app.timezone', 'UTC'))->toDateTimeString(),
                ]);
            } catch (\Throwable) {
                // Leave the raw value so the date rule reports the failure.
            }
        }
    }
}
