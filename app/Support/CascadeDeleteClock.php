<?php

namespace App\Support;

use Illuminate\Support\Carbon;

final class CascadeDeleteClock
{
    private static int $depth = 0;

    private static ?Carbon $timestamp = null;

    public static function begin(): void
    {
        if (self::$depth++ === 0) {
            self::$timestamp = now();
        }
    }

    public static function end(): void
    {
        if (self::$depth > 0 && --self::$depth === 0) {
            self::$timestamp = null;
        }
    }

    public static function timestamp(): ?Carbon
    {
        return self::$timestamp?->copy();
    }
}
