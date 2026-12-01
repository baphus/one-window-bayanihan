<?php

namespace App\Http\Requests;

use App\Support\ReportCalendar;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Http\FormRequest;

class StoreMilestoneRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'title' => ['required', 'string', 'max:255'],
            'description' => ['nullable', 'string', 'max:5000'],
            'service_id' => ['nullable', 'uuid', 'exists:services,id'],
            'occurred_at' => ['nullable', 'date', 'before_or_equal:'.now(ReportCalendar::timezone())->addMinutes(5)->toDateTimeString()],
            'requirements' => ['nullable', 'array'],
            'requirements.*' => ['string', 'max:255'],
        ];
    }

    /**
     * `datetime-local` sends wall-clock time in the operating timezone, but the
     * applied `app.timezone` is UTC. Interpret it here so a Manila evening
     * update is not read as a UTC instant in the future.
     */
    protected function prepareForValidation(): void
    {
        $value = $this->input('occurred_at');

        if (! is_string($value) || trim($value) === '') {
            return;
        }

        try {
            $this->merge([
                'occurred_at' => CarbonImmutable::parse($value, ReportCalendar::timezone())
                    ->setTimezone(config('app.timezone', 'UTC'))
                    ->toDateTimeString(),
            ]);
        } catch (\Throwable) {
            // Leave the raw value so the date rule reports the failure.
        }
    }
}
