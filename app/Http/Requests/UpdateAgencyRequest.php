<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesAgencyAddress;
use App\Rules\GoogleMapsLink;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateAgencyRequest extends FormRequest
{
    use ValidatesAgencyAddress;

    public function authorize(): bool
    {
        return $this->user()?->isAdmin() ?? false;
    }

    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255'],
            'short' => ['required', 'string', 'max:50'],
            'description' => ['nullable', 'string'],
            'contact_info' => ['nullable', 'string'],
            'street_address' => ['nullable', 'string', 'max:500'],
            'region' => ['nullable', 'required_with:city_municipality,barangay', 'string', 'max:255'],
            'province' => ['nullable', 'string', 'max:255'],
            'city_municipality' => ['nullable', 'required_with:region,barangay', 'string', 'max:255'],
            'barangay' => ['nullable', 'required_with:region,city_municipality', 'string', 'max:255'],
            'contact_tel' => ['nullable', 'string', 'max:100'],
            'contact_email' => ['nullable', 'email', 'max:255'],
            'logo_url' => ['nullable', Rule::when($this->hasFile('logo_url'), ['image', 'max:'.config('file-uploads.max_size', 5120)])],
            'location_query' => ['nullable', 'string'],
            'is_active' => ['boolean'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'map_link' => ['nullable', 'string', 'max:2048', new GoogleMapsLink],
        ];
    }
}
