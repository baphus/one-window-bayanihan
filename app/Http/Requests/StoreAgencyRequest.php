<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesAgencyAddress;
use App\Rules\GoogleMapsLink;
use Illuminate\Foundation\Http\FormRequest;

class StoreAgencyRequest extends FormRequest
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
            'region' => ['required', 'string', 'max:255'],
            'province' => ['nullable', 'string', 'max:255'],
            'city_municipality' => ['required', 'string', 'max:255'],
            'barangay' => ['required', 'string', 'max:255'],
            'contact_tel' => ['nullable', 'string', 'max:100'],
            'contact_email' => ['nullable', 'email', 'max:255'],
            'logo_url' => ['nullable', 'image', 'max:'.config('file-uploads.max_size', 5120)],
            'location_query' => ['nullable', 'string'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'map_link' => ['nullable', 'string', 'max:2048', new GoogleMapsLink],
        ];
    }
}
