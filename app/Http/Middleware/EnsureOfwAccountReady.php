<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureOfwAccountReady
{
    /**
     * Both account-readiness gates (temporary password, then OFW email
     * verification) apply to every role, not only citizens: accounts created
     * directly by an administrator are handed a generated password and must
     * replace it before reaching any other page.
     */
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if (! $user || $request->routeIs('logout')) {
            return $next($request);
        }

        if ($user->must_change_password) {
            if ($request->routeIs('password.temporary.*')) {
                return $next($request);
            }

            return redirect()->route('password.temporary.edit');
        }

        if (! $user->isOfw()) {
            return $next($request);
        }

        if (! $user->hasVerifiedEmail() && ! $request->routeIs('verification.*')) {
            return redirect()->route('verification.notice');
        }

        return $next($request);
    }
}
