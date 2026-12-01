<?php

namespace App\Http\Requests;

use App\Enums\UserRole;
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
            'status' => ['required', 'string', Rule::in(['PROCESSING', 'FOR_COMPLIANCE', 'COMPLETED', 'REJECTED'])],
            'reason' => ['nullable', 'string', 'max:5000', Rule::requiredIf(fn () => in_array($this->input('status'), ['FOR_COMPLIANCE', 'REJECTED'], true))],
            'updated_at' => ['required', 'date'],
        ];
    }
}
