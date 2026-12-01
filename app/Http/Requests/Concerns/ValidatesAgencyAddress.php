<?php

namespace App\Http\Requests\Concerns;

use App\Services\PhilippineAddressService;
use Illuminate\Validation\Validator;

trait ValidatesAgencyAddress
{
    public function withValidator(Validator $validator): void
    {
        $validator->after(function (Validator $validator): void {
            $fields = ['region', 'province', 'city_municipality', 'barangay'];
            $address = $this->only($fields);

            if (! collect($address)->contains(fn ($value) => filled($value))) {
                return;
            }

            $resolved = app(PhilippineAddressService::class)->resolveAddressToCodes($address);
            foreach (['region', 'city_municipality', 'barangay'] as $field) {
                if (! $resolved[$field] && ! $validator->errors()->has($field)) {
                    $validator->errors()->add($field, 'Select a valid '.str_replace('_', '/', $field).'.');
                }
            }

            $regionCode = $resolved['region'];
            if ($regionCode && app(PhilippineAddressService::class)->getProvinces($regionCode) !== [] && ! $resolved['province']) {
                $validator->errors()->add('province', 'Select a valid province.');
            }
        });
    }
}
