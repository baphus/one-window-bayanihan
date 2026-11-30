# Security Requirements

> **Version:** 2.2.0 | **Updated:** 2026-09-16 | **Source:** `app/Providers/AppServiceProvider.php` (named rate limiters), `routes/auth.php`, `routes/web.php`, `routes/api.php`, `bootstrap/app.php`, middleware files, actual implementation
> **Supersedes:** `SECURITY_REQUIREMENTS_v2.1.0.md` (2026-07-27). Infrastructure controls are stated as
> platform requirements, not vendor features — see `DEPLOYMENT_GUIDE_v3.1.0.md` §1.
>
> **Delta scope:** v2.1.0 remains the design reference (defence-in-depth layers, headers/CSP,
> RBAC, encryption, audit, infrastructure, compliance). This revision corrects every rate-limit
> number and keying against the named limiters in `AppServiceProvider.php`, and corrects the
> login/MFA auth table to the routed reality (`AuthenticatedSessionController` for login,
> `MfaChallengeController` for the TOTP/recovery challenge — there is no `LoginOtpController`
> and no `/login/verify-otp` or `/login/resend-otp` route). Anything not re-stated here is
> unchanged from v2.1.0.

## Security Architecture (Defense in Depth)

```
Layer 1: Network (platform firewall/security groups, HTTPS-only ingress, trusted proxies)
Layer 2: Application Entry (CAPTCHA verification, rate limiting)
Layer 3: Global Middleware (SecurityHeaders, CSP, LogContext)
Layer 4: Authentication (password + TOTP MFA, session management)
Layer 5: Authorization (CheckRole, lane isolation)
Layer 6: Data Protection (PII encryption, audit logging, RLS — forced on 7 tables, latent elsewhere)
```

## 1. Authentication

### Login Flow

1. **Email + Password** — Standard credential validation (`AuthenticatedSessionController@store`, `POST /login`)
2. **CAPTCHA** — bot-protection token validated on login POST (`VerifyTurnstile` middleware, `TURNSTILE_*` keys)
3. **TOTP MFA challenge (only if MFA enabled for the user)** — `MfaChallengeController@totp` (`POST /login/mfa/totp`) validates the authenticator code, or `MfaChallengeController@recovery` (`POST /login/mfa/recovery`) accepts a one-time recovery code. There is no `LoginOtpController`; login has no emailed-OTP step. Email OTP (6-digit, `OtpService`) is used for citizen registration review, profile email-change, and tracking/document-request access — never for login.

### Password Policy

New passwords must be 8 to 64 characters with a lowercase letter, an uppercase letter, a number and a symbol. The values live in `config/auth.php` (`password_policy`). `Password::defaults()` (`AppServiceProvider`) and the shared `passwordRules` Inertia prop both read them, so server validation and the client checklist match. Every flow that sets a password uses `Password::defaults()` plus `confirmed`: OFW registration, staff invite acceptance, admin user creation, the admin edit path, password reset, and self-service change. Forms show the requirement checklist and a match indicator through `PasswordStrengthMeter`, either via `PasswordInput` (with `showStrengthMeter`) or directly on the admin user modal and invite registration page. The 64-character cap keeps below bcrypt's 72-byte limit. There is no breach-list check and no password history.

### Rate Limiting on Auth

| Endpoint | Limiter | Limit | Scope |
|----------|---------|-------|-------|
| `POST /login` | `login` | 10/minute | Dual counters: 10/min per email + IP; 30/min per IP |
| `POST /login/mfa/totp` | `totp-challenge` | 3/minute | Per pending-MFA-session + IP (`MfaChallengeController`) |
| `POST /login/mfa/recovery` | `recovery-code` | 3/minute | Per pending-MFA-session + IP (`MfaChallengeController`) |
| `POST /profile/email-change/send-otp`, `POST /profile/email-change/verify-otp` | `otp` | 5/minute | Authenticated user ID + IP |
| `POST /forgot-password` | `password-reset-request` | 5/minute | Dual: per email + IP, and per IP |
| `POST /invite/{token}` | `invite-register` | 10/minute | Per IP |
| `GET /verify-email/{id}/{hash}`, `POST /email/verification-notification` | `email-verification` | 6/minute | Per authenticated user (falls back to IP) |

### MFA (TOTP)

- **Library:** `pragmarx/google2fa-laravel` (v3.0.1)
- **QR Code:** `bacon/bacon-qr-code`
- **Recovery Codes:** 8 one-time-use codes generated on enrollment
- **Storage:** `mfa_secret` (encrypted), `mfa_recovery_codes` (JSON array of HMAC-SHA256 hashes) in `users` table
- **Enforcement:** Persisted role defaults and per-user inherit/required/optional overrides control enrollment identically in every environment. All roles initially require MFA; administrators always require it. Enrolled accounts always complete challenges and need valid MFA sessions, even when enrollment is optional. Policy changes apply on the next protected request without grace; relaxing policy preserves credentials.
- **Administrator controls:** Policy edits and resets require a reason and MFA proof within five minutes. Administrators cannot reset their own enrollment. Audit records capture policy changes and recovery attribution; effective requirement changes and credential removal notify affected users. Legacy enrollment environment switches and `two_factor_required` are not controls.
- **Removal and recovery:** Optional users may disable MFA with password plus current TOTP/recovery proof, revoking other sessions. Required users cannot disable. Recovery-code regeneration requires password and fresh MFA confirmation. Another freshly verified administrator or restricted operator recovery can reset enrollment, revoke sessions, and force reenrollment. See [MFA_ROLLOUT.md](MFA_ROLLOUT.md) for operator safeguards.

### Session Management

- **Driver:** Database (`sessions` table)
- **Features:** IP address, user agent, last activity tracked per session
- **Admin:** No session viewer. Session eviction happens as a side effect of deactivation, password reset, MFA reset, and self-service password change.
- **Timeout:** Configurable via `SESSION_LIFETIME` (default: 120 minutes)

### Password Security

- **Hashing:** Bcrypt (4 rounds in tests, default 12 in production)
- **Complexity:** Enforced via validation rules
- **Reset:** Token-based flow with email verification

## 2. Authorization (RBAC)

### Implementation

- **Mechanism:** Custom `CheckRole` middleware (NOT Spatie laravel-permission)
- **Storage:** `users.role` is an unconstrained string column. Account requests validate `UserRole` values; public registration assigns OFW. Strict middleware comparisons reject unknown roles. Direct database writes remain a storage-level validation gap.
- **Usage:** `Route::middleware('role:CASE_MANAGER,ADMIN')` — comma-separated allowed roles

### Lane Isolation (Agency)

- Application-level enforcement: agencies can only see their own referrals
- `CaseController@show` checks if agency has active referral on the case
- Query scopes filter data by `agcy_id` for agency users
- PostgreSQL RLS exists but is **not an enforced second layer for this data**: it is
  `ENABLE`d on the core tables but not `FORCE`d, and the runtime connects as the
  table owner, so the policies are bypassed. RLS *is* forced (and therefore
  effective) on the 7 referral-inbox / agency-thread tables. Application-level
  scoping is the only isolation for clients, cases, referrals, and milestones —
  see `docs/security/rls-posture-decision-v1.0.0.md`.

## 3. Security Headers

### Global Headers (`SecurityHeaders` middleware)

| Header | Value |
|--------|-------|
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

(`X-XSS-Protection` is not emitted — modern browsers ignore it and the middleware does not set it. Outside local environments the middleware also sets `Strict-Transport-Security` and `Cross-Origin-Resource-Policy: same-origin`, and `X-Robots-Tag: noindex, nofollow` unless `SEARCH_INDEXING_ENABLED=true`.)

### Content Security Policy (`ContentSecurityPolicy` middleware)

- Dynamic CSP with per-request nonce for inline scripts
- Configured via `config/csp.php`
- Violation reports sent to `POST /api/csp/report` (limiter `csp-report`, throttled at 120/min per IP)

## 4. Rate Limiting

All budgets below are the named limiters in `AppServiceProvider.php` — code truth. Named
limiters keep independent counters per feature so unrelated guest-facing endpoints never share
a budget. Keying notes: "per IP" keys on `$request->ip()`; "per user" keys on the
authenticated user ID and falls back to IP for guests.

| Limiter | Limit | Keying | Used By / Notes |
|---------|-------|--------|-----------------|
| `login` | 10/min per email + IP; 30/min per IP | Dual counters | `POST /login`; prevents brute force |
| `otp` | 5/min | Authenticated user ID or pending-registration email, plus IP | Profile email-change send/verify; prevents OTP guessing |
| `totp-challenge` | 3/min | Per pending-MFA-session + IP | `POST /login/mfa/totp` (`MfaChallengeController`) |
| `recovery-code` | 3/min | Per pending-MFA-session + IP | `POST /login/mfa/recovery` (`MfaChallengeController`) |
| `password-reset-request` | 5/min | Dual: per email + IP, and per IP | `POST /forgot-password`; the per-IP leg stops inbox flooding via field rotation |
| `invite-register` | 10/min | Per IP | `POST /invite/{token}` |
| `email-verification` | 6/min | Per user (fallback: IP) | Email verify / verification-notification |
| `tracking` | 10/min | Per IP | `/track/send-otp`, `/track/verify-otp`; prevents enumeration |
| `intake-otp` | 5/min | Dual: per email + IP, and per IP | `/intake/verify-email`; the per-IP leg caps outbound mail to third parties |
| `intake-duplicate` | 10/min | Per IP | `/intake/check-duplicate` |
| `intake-submit` | 5/min | Per IP | `/intake/submit`, `/intake/register`, `/track/register` |
| `track-request-message` | 20/min | Per IP | `/track/request/messages` |
| `track-request-replacement` | 5/min | Per IP | `/track/request/replacement` |
| `track-request-exchange` | 10/min | Per IP | `/track/request/exchange` |
| `survey-view` | 30/min | Per IP | `GET /survey/{token}`; spam prevention |
| `survey-submit` | 10/min | Per IP | `POST /survey/{token}`; spam prevention |
| `contact-form` | 5/min | Per IP | `POST /contact`; spam prevention |
| `chatbot` | 30/min | Per IP | `POST /chatbot/message`; API cost control |
| `csp-report` | 120/min | Per IP | `POST /api/csp/report`; high-volume endpoint |
| `readiness` | 60/min | Per IP | `GET /api/readyz` |
| `resend-webhook` | 300/min | Per IP | `POST /api/webhooks/resend` (delivery-event ingest) |
| `reports-view` | 120/min | Per user (fallback: IP) | `GET /reports`; expensive queries |
| `api-global` | 60/min | Per user (fallback: IP) | Session-authenticated `/api/*` helpers |
| `api-mutations` | 10/min | Per user (fallback: IP) | Reserved for authenticated mutations |
| `agency-client-request-create` | 30/hour | Per user + referral | Agency client-request creation |
| `agency-client-access` | 3/hour | Per user + client-request | Agency access issue/reissue, reopen |
| `agency-client-delivery-recipient` | 20/hour | Per recipient email hash (fallback: per user + IP when unknown) | Per-recipient delivery cap, stacked with the other route limiter |

Additional named limiters in the current provider (32 total): `register` (10/min per email, fallback IP), `email-availability` (10/min email+IP and 30/min IP), `helpdesk-feedback` (10/min IP), `reports-export` (5/min user, fallback IP), and `password-confirm` (5/min user, fallback IP).

## 5. Data Protection

### PII Encryption (At-Rest)

| Field | Model | Cast |
|-------|-------|------|
| `first_name`, `middle_name`, `last_name`, `email`, `contact_number` | Client | No encryption cast (plaintext at application layer) |
| `date_of_birth` | Client | `EncryptedDate` |
| `street` | ClientAddress | `EncryptedString` |
| `employer_name`, `position`, `last_position`, `country`, `last_country` | ClientEmployment | `EncryptedString` |
| `phone_number`, `email`, `full_address`, `street` | NextOfKin | `EncryptedString` |

- Uses Laravel's `APP_KEY` for encryption
- Current model casts define field-level coverage; not all PII is encrypted. Key custody and safe rotation require a separate operational procedure.

### Data Masking

- User model `$hidden`: `password`, `mfa_secret`, `mfa_recovery_codes`, `remember_token`
- API responses do not expose sensitive fields
- Tracking portal only shows non-PII case data

### PostgreSQL Row-Level Security (RLS)

Policies are administered through the squashed schema (`database/schema/pgsql-schema.sql`).
There are **two distinct postures** in the same database, and only one of them
is enforcement.

**Forced — 7 tables, effective defence-in-depth.** `FORCE ROW LEVEL SECURITY`
applies the policies to every role, including the table owner, so the runtime
cannot read rows its policy forbids:

`agency_thread_reads`, `referral_messages`, `referral_client_requests`,
`referral_client_request_items`, `referral_client_messages`,
`referral_client_message_attachments`, `referral_client_access_links`

**Enabled but not forced — 11 core PII tables, NOT an enforced layer.**
`cases`, `clients`, `client_addresses`, `client_employments`, `next_of_kin`,
`referrals`, `milestones`, `referral_attachments`, `referral_comments`,
`case_documents`, `case_notifications` carry admin / case-manager / agency
policies, but the runtime connects as the role that owns these tables and RLS is
not forced on them, so **the policies never run**. Isolation for this data is the
application layer only (route `role:` middleware, controller ownership checks,
`agcy_id` scoping).

- Session variables `app.current_user_id`, `app.user_role` (and
  `app.client_link_id` for capability requests) are set per-request by
  `SetPostgresSession` using parameterized `set_config`
- Requires a direct connection — PgBouncer **transaction** mode would silently
  break the session variables and therefore the forced tables
- Decision, rationale, and the prerequisites for ever forcing the core tables:
  `docs/security/rls-posture-decision-v1.0.0.md`
- Pinned by `tests/Feature/Security/RlsPostureTest.php` — it fails if the schema
  and the decision record disagree

## 6. File Upload Security

### Validation

- MIME type validation (server-side, not just extension)
- File size limits (configurable via `config/file-uploads.php`)
- Malware scanning — scanner is wired through `StorageService` (confirmed by `MalwareScannerTest`) but **disabled by default**: `MALWARE_SCANNER` defaults to `null` (`config/services.php:33-39`), which binds the `NullScanner` that passes every upload. Set `MALWARE_SCANNER=clamav` to activate it
- **Fail-open default:** when the scanner is disabled, uploads are accepted completely **UNSCANNED** — this default is deliberate for local development but must never reach a shared or production deployment. To make the silent default visible, the application logs one boot-time `Log::warning` ("Malware scanner is DISABLED ... uploads accepted UNSCANNED") whenever the scanner is not active. Production deployments should set `MALWARE_SCANNER=clamav` (plus a reachable ClamAV daemon) and `MALWARE_FAIL_OPEN=false` where unscanned uploads must be blocked outright
- File extension whitelist — PDF and images only (JPG, JPEG, PNG, WebP);
  Office documents (DOC, DOCX) are rejected

### Storage

- Files stored in S3-compatible object storage, private by default, server-side encrypted
- Signed URLs for downloads (time-limited)
- Separate buckets/prefixes for different content types; audit archives on their own disk

## 7. Audit Trail

- **Append-only:** PostgreSQL trigger prevents UPDATE/DELETE on `audit_logs` (sole exception: the `app.allow_audit_mutations` session flag set by the authorized prune/backfill commands — `2026_07_08_000002_make_audit_logs_trigger_conditional.php`)
- **Hash chain:** SHA-256 `prev_hash` links each entry to its predecessor
- **Context:** IP address, user agent, correlation ID on every entry
- **Observer:** `AuditObserver` on the models in `config/audit.php` `observed_models` for automatic CREATE/UPDATE/DELETE logging
- **Manual:** Login/logout explicitly logged in auth handlers

See [AUDIT_STRATEGY_v2.2.0.md](AUDIT_STRATEGY_v2.2.0.md) for full audit design.

## 8. Error Handling & Monitoring

### Error Handling

- Production: Generates incident ID, logs full trace, shows generic error to user
- Error-tracking ingest for non-local environments (auto-reports exceptions when `SENTRY_LARAVEL_DSN` is set)
- Custom error pages (403, 404, 429, 500) — no stack traces exposed

### Logging

- Correlation ID added to all log entries (`LogContext` middleware)
- Structured JSON logging in production
- Application log files are operator/infra-side only; there is no in-app file viewer. Administrator Monitoring pages cover system health, email delivery, failed jobs, and security events

## 9. Infrastructure Security

### HTTPS

- The deployment platform must enforce HTTPS-only ingress with TLS termination (capability C2)
- `TRUSTED_PROXIES` must list the ingress/load-balancer CIDR ranges of whichever platform is in use — an incorrect value can undermine client-IP logging and rate limiting; no application IP-allowlist middleware remains
- Database connections use `DB_SSLMODE=require`; Redis uses TLS wherever the endpoint leaves the private network
- HSTS headers recommended at the infrastructure/ingress level

### Trusted Proxies

The deploy workflow supplies `TRUSTED_PROXIES=*`, but bootstrap passes an array from `explode`, not the scalar wildcard branch in the installed Laravel middleware. Symfony filters trusted hops and reverses remaining hops. Confirm effective trust, remote address, and header overwrite/append handling at every ingress hop before asserting spoofability or safety. No application IP-whitelist middleware remains.

```php
$middleware->trustProxies(
    at: explode(',', env('TRUSTED_PROXIES', '10.0.0.0/8')),
    headers: Request::HEADER_X_FORWARDED_FOR | ...
);
```

### Docker Security

- Non-root PHP-FPM user
- Read-only filesystem where possible
- No unnecessary packages installed
- Secret management via environment variables

## 10. Legal Compliance

| Regulation | Requirement | Implementation |
|------------|-------------|----------------|
| RA 10173 (Data Privacy Act) | PII protection | Selected encrypted fields, access controls, audit logging, consent handling; legal compliance requires separate review |
| RA 11641 (DMW Act) | Authorized inter-agency coordination | RBAC, lane isolation, audit trail |
| DICT Cloud First Policy | Cloud-hosted, compliant infrastructure | Platform assurance, data-location/accessibility review, and supplier evidence are requirements; repository configuration does not establish compliance |

## 11. Known Gaps / Future Work

| Gap | Risk | Mitigation |
|-----|------|------------|
| No WAF | Layer 7 attacks | Rely on the platform's edge/DDoS protection + application rate limiting; a WAF must be added at the ingress if the platform does not provide one |
| No automated pen testing in CI | Regression vulnerabilities | Manual security reviews + security test suite |
| RLS not fully enforced (some tables) | Data leakage at DB level | Application-level authorization as primary control |
| No session IP binding | Session hijacking | Session has IP/UA recorded; anomaly detection is future work |

---

## Changelog

| Version | Date | Change |
|---|---|---|
| 2.2.1 | 2026-10-25 | Corrected the RLS section to state the actual posture: `FORCE ROW LEVEL SECURITY` on 7 inbox/thread tables only, with the 11 core PII tables enabled-but-not-forced and therefore bypassed by the owning runtime role. Application-level scoping is recorded as the only isolation for client/case/referral/milestone data. Points at `docs/security/rls-posture-decision-v1.0.0.md`. |
| 2.2.0 | 2026-09-16 | Rate-limit reconciliation against `AppServiceProvider.php` code truth: `login` 5→10/min, `tracking` 5→10/min, `totp-challenge` 5→3/min, `reports-view` 60→120/min; corrected keying throughout (per email / per pending-MFA-session / per user / per IP as coded); replaced the stale `/login/verify-otp` + `/login/resend-otp` auth rows with the routed reality (password login via `AuthenticatedSessionController`, TOTP/recovery challenge via `MfaChallengeController` — no `LoginOtpController`); documented all previously missing limiters (`intake-otp`, `intake-duplicate`, `intake-submit`, `track-request-message`, `track-request-replacement`, `track-request-exchange`, `contact-form`, `survey-view`, `survey-submit`, `readiness`, `resend-webhook`, `password-reset-request`, `invite-register`, `api-mutations`, and the three per-hour agency client-request limiters). No control was weakened or removed. |
| 2.1.0 | 2026-07-27 | Restated infrastructure controls as platform requirements instead of one vendor's features: defence-in-depth Layer 1/2, storage section (S3-compatible, private, encrypted, separate audit disk), §9 HTTPS/trusted-proxy section (now includes `DB_SSLMODE=require` and Redis TLS), the DICT Cloud First implementation row (points to the supplier register for named providers), and the WAF gap row. No control was weakened or removed; vendor-specific assurances were replaced with the requirement the platform must satisfy. |
| 2.0.0 | 2026-07-11 | Previous revision (`SECURITY_REQUIREMENTS.md`): vendor-named network and storage controls. |
