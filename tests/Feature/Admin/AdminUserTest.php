<?php

namespace Tests\Feature\Admin;

use App\Enums\UserRole;
use App\Http\Middleware\CheckMfaEnrolled;
use App\Http\Middleware\CheckUserActive;
use App\Http\Middleware\EnsureMfaSession;
use App\Mail\EmailChangedNotification;
use App\Mail\UserInviteMail;
use App\Models\Agency;
use App\Models\User;
use App\Models\UserInvite;
use App\Services\MfaPendingState;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Tests\TestCase;

class AdminUserTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->mfaEnabled()->create([
            'role' => UserRole::ADMIN->value,
            'mfa_secret' => 'JBSWY3DPEHPK3PXP',
        ]);
    }

    public function test_admin_can_create_user_and_audit_is_logged(): void
    {
        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.store'), [
                'first_name' => 'New',
                'last_name' => 'Case Manager',
                'email' => 'new-cm@example.com',
                'password' => 'Str0ng!Pass',
                'password_confirmation' => 'Str0ng!Pass',
                'role' => UserRole::CASE_MANAGER->value,
            ]);

        $response->assertRedirect();
        $response->assertSessionHas('success');

        $user = User::where('email', 'new-cm@example.com')->firstOrFail();
        $this->assertTrue($user->is_active);
        $this->assertNotNull($user->email_verified_at);

        $this->assertDatabaseHas('audit_logs', [
            'action' => 'CREATE',
            'module' => 'user',
            'entity_id' => $user->id,
            'user_id' => $this->admin->id,
        ]);
    }

    public function test_admin_user_store_requires_fields(): void
    {
        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.store'), []);

        $response->assertSessionHasErrors(['first_name', 'last_name', 'email', 'password', 'role']);
        $this->assertDatabaseMissing('users', ['name' => 'Should Not Exist']);
    }

    public function test_case_manager_cannot_create_user(): void
    {
        $cm = User::factory()->mfaEnabled()->create(['role' => UserRole::CASE_MANAGER->value]);

        $response = $this->actingAsWithMfa($cm)
            ->post(route('admin.users.store'), [
                'first_name' => 'Nope',
                'last_name' => 'Person',
                'email' => 'nope@example.com',
                'password' => 'Str0ng!Pass',
                'password_confirmation' => 'Str0ng!Pass',
                'role' => UserRole::CASE_MANAGER->value,
            ]);

        $response->assertForbidden();
    }

    // ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ Direct creation with agency assignment ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬

    public function test_admin_can_create_user_directly(): void
    {
        $agency = Agency::factory()->create();

        $payload = [
            'first_name' => 'Jane',
            'last_name' => 'Direct',
            'email' => 'jane.direct@example.com',
            'password' => 'Str0ng!Pass',
            'password_confirmation' => 'Str0ng!Pass',
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
        ];

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.store'), $payload);

        $response->assertRedirect();
        $response->assertSessionHas('success', 'User created successfully.');

        $this->assertDatabaseHas('users', [
            'first_name' => 'Jane',
            'last_name' => 'Direct',
            'email' => 'jane.direct@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
            'is_active' => true,
        ]);

        $user = User::where('email', 'jane.direct@example.com')->first();
        $this->assertNotNull($user);
        $this->assertNotNull($user->email_verified_at, 'email_verified_at should be set');
        $this->assertTrue(Hash::check('Str0ng!Pass', $user->password));
    }

    public function test_direct_create_rejects_duplicate_email(): void
    {
        $agency = Agency::factory()->create();
        User::factory()->create(['email' => 'taken@example.com']);

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.store'), [
                'first_name' => 'Dupe',
                'last_name' => 'User',
                'email' => 'taken@example.com',
                'password' => 'Str0ng!Pass',
                'password_confirmation' => 'Str0ng!Pass',
                'role' => UserRole::CASE_MANAGER->value,
                'agcy_id' => $agency->id,
            ]);

        $response->assertSessionHasErrors(['email']);
    }

    public function test_direct_create_rejects_invalid_role(): void
    {
        $agency = Agency::factory()->create();

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.store'), [
                'first_name' => 'Bad',
                'last_name' => 'Role',
                'email' => 'badrole@example.com',
                'password' => 'Str0ng!Pass',
                'password_confirmation' => 'Str0ng!Pass',
                'role' => 'INVALID_ROLE',
                'agcy_id' => $agency->id,
            ]);

        $response->assertSessionHasErrors(['role']);
    }

    public function test_direct_create_rejects_mismatched_confirmation(): void
    {
        $agency = Agency::factory()->create();

        $response = $this->actingAsWithMfa($this->admin)->post(route('admin.users.store'), [
            'first_name' => 'Mis',
            'last_name' => 'Match',
            'email' => 'mismatch@example.com',
            'password' => 'Str0ng!Pass',
            'password_confirmation' => 'Str0ng!Pass2',
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
        ]);

        $response->assertSessionHasErrors(['password']);
        $this->assertDatabaseMissing('users', ['email' => 'mismatch@example.com']);
    }

    public function test_direct_create_rejects_password_over_max_length(): void
    {
        $agency = Agency::factory()->create();
        $tooLong = str_repeat('aB3!', 17);

        $response = $this->actingAsWithMfa($this->admin)->post(route('admin.users.store'), [
            'first_name' => 'Too',
            'last_name' => 'Long',
            'email' => 'toolong@example.com',
            'password' => $tooLong,
            'password_confirmation' => $tooLong,
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
        ]);

        $response->assertSessionHasErrors(['password']);
    }

    public function test_direct_create_rejects_weak_password(): void
    {
        $agency = Agency::factory()->create();
        $this->actingAsWithMfa($this->admin);

        // Too short
        $response = $this->post(route('admin.users.store'), [
            'first_name' => 'Weak',
            'last_name' => 'Pass',
            'email' => 'weak1@example.com',
            'password' => 'Sh0rt!',
            'password_confirmation' => 'Sh0rt!',
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
        ]);
        $response->assertSessionHasErrors(['password']);

        // No uppercase
        $response = $this->post(route('admin.users.store'), [
            'first_name' => 'Weak',
            'last_name' => 'Pass 2',
            'email' => 'weak2@example.com',
            'password' => 'lowercase1!',
            'password_confirmation' => 'lowercase1!',
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
        ]);
        $response->assertSessionHasErrors(['password']);

        // No numbers
        $response = $this->post(route('admin.users.store'), [
            'first_name' => 'Weak',
            'last_name' => 'Pass 3',
            'email' => 'weak3@example.com',
            'password' => 'NoNumbers!',
            'password_confirmation' => 'NoNumbers!',
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
        ]);
        $response->assertSessionHasErrors(['password']);

        // No symbols
        $response = $this->post(route('admin.users.store'), [
            'first_name' => 'Weak',
            'last_name' => 'Pass 4',
            'email' => 'weak4@example.com',
            'password' => 'NoSymbols1',
            'password_confirmation' => 'NoSymbols1',
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
        ]);
        $response->assertSessionHasErrors(['password']);
    }

    public function test_non_admin_cannot_create_user(): void
    {
        $agency = Agency::factory()->create();
        $caseManager = User::factory()->mfaEnabled()->create(['role' => UserRole::CASE_MANAGER->value]);
        $agencyUser = User::factory()->mfaEnabled()->create(['role' => UserRole::AGENCY->value, 'agcy_id' => $agency->id]);

        $payload = [
            'first_name' => 'Should',
            'last_name' => 'Not Create',
            'email' => 'shouldnot@example.com',
            'password' => 'Str0ng!Pass',
            'password_confirmation' => 'Str0ng!Pass',
            'role' => UserRole::CASE_MANAGER->value,
            'agcy_id' => $agency->id,
        ];

        $response = $this->actingAsWithMfa($caseManager)
            ->post(route('admin.users.store'), $payload);
        $response->assertForbidden();

        $response = $this->actingAsWithMfa($agencyUser)
            ->post(route('admin.users.store'), $payload);
        $response->assertForbidden();
    }

    public function test_created_user_can_login_immediately(): void
    {
        $agency = Agency::factory()->create();
        $password = 'Str0ng!Pass';

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.store'), [
                'first_name' => 'Login',
                'last_name' => 'Ready',
                'email' => 'login.ready@example.com',
                'password' => $password,
                'password_confirmation' => $password,
                'role' => UserRole::CASE_MANAGER->value,
                'agcy_id' => $agency->id,
            ]);

        $response->assertRedirect();

        $this->assertTrue(
            Auth::attempt(['email' => 'login.ready@example.com', 'password' => $password]),
            'Created user must be able to authenticate immediately'
        );
    }

    public function test_admin_can_invite_user_and_mail_is_queued(): void
    {
        Mail::fake();

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.invite'), [
                'email' => 'invited@example.com',
                'role' => UserRole::AGENCY->value,
            ]);

        $response->assertRedirect(route('admin.users.index'));
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('user_invites', [
            'email' => 'invited@example.com',
            'role' => UserRole::AGENCY->value,
            'created_by' => $this->admin->id,
        ]);

        Mail::assertQueued(UserInviteMail::class);
    }

    public function test_duplicate_pending_invite_returns_warning(): void
    {
        Mail::fake();

        UserInvite::create([
            'email' => 'dup@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'token_hash' => hash('sha256', Str::random(64)),
            'expires_at' => now()->addDays(7),
            'created_by' => $this->admin->id,
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.invite'), [
                'email' => 'dup@example.com',
                'role' => UserRole::CASE_MANAGER->value,
            ]);

        $response->assertSessionHas('warning');
        Mail::assertNotQueued(UserInviteMail::class);
    }

    public function test_admin_can_resend_invite(): void
    {
        Mail::fake();

        $invite = UserInvite::create([
            'email' => 'resend@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'token_hash' => hash('sha256', $rawToken = Str::random(64)),
            'expires_at' => now()->addDays(7),
            'created_by' => $this->admin->id,
        ]);
        $oldToken = $invite->token_hash;

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.invites.resend', $invite->id));

        $response->assertRedirect();
        $this->assertNotEquals($oldToken, $invite->fresh()->token_hash);
        Mail::assertQueued(UserInviteMail::class);
    }

    public function test_admin_can_cancel_invite(): void
    {
        $invite = UserInvite::create([
            'email' => 'cancel@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'token_hash' => hash('sha256', Str::random(64)),
            'expires_at' => now()->addDays(7),
            'created_by' => $this->admin->id,
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->delete(route('admin.users.invites.cancel', $invite->id));

        $response->assertRedirect();
        $this->assertNotNull($invite->fresh()->cancelled_at);
    }

    public function test_admin_can_update_user(): void
    {
        $target = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);

        $response = $this->actingAsWithMfa($this->admin)
            ->patch(route('admin.users.update', $target->id), [
                'first_name' => 'Updated',
                'last_name' => 'Name',
                'email' => $target->email,
                'role' => UserRole::CASE_MANAGER->value,
                'position' => 'Focal Person',
                'is_active' => true,
            ]);

        $response->assertRedirect(route('admin.users.index'));
        $this->assertEquals('Updated Name', $target->fresh()->name);
        $this->assertEquals('Focal Person', $target->fresh()->position);
    }

    public function test_admin_email_change_logs_audit_and_mails_old_address(): void
    {
        Mail::fake();

        $target = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);
        $oldEmail = $target->email;
        $newEmail = 'changed-'.$oldEmail;

        $response = $this->actingAsWithMfa($this->admin)
            ->withSession(['verified_new_email_admin_'.$target->id => $newEmail])
            ->patch(route('admin.users.update', $target->id), [
                'first_name' => $target->first_name, 'last_name' => $target->last_name,
                'email' => $newEmail,
                'role' => $target->role,
                'is_active' => true,
            ]);

        $response->assertRedirect();
        $this->assertEquals($newEmail, $target->fresh()->email);
        $this->assertNotNull($target->fresh()->email_verified_at);

        $this->assertDatabaseHas('audit_logs', [
            'action' => 'ADMIN_CHANGE_EMAIL',
            'module' => 'user',
            'entity_id' => $target->id,
            'user_id' => $this->admin->id,
        ]);

        Mail::assertQueued(EmailChangedNotification::class);
    }

    public function test_admin_destroy_deactivates_active_user_and_kills_sessions(): void
    {
        $target = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);
        $originalRememberToken = $target->remember_token;

        DB::table('sessions')->insert([
            'id' => Str::random(40),
            'user_id' => $target->id,
            'ip_address' => '127.0.0.1',
            'user_agent' => 'phpunit',
            'payload' => 'test',
            'last_activity' => time(),
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->delete(route('admin.users.destroy', $target->id));

        $response->assertRedirect(route('admin.users.index'));

        $fresh = $target->fresh();
        $this->assertFalse((bool) $fresh->is_active);
        $this->assertTrue((bool) $fresh->is_deleted);
        $this->assertDatabaseMissing('sessions', ['user_id' => $target->id]);
        // Deleting session rows is not enough: a remember-me cookie
        // re-authenticates from remember_token, so it must be rotated too.
        $this->assertNotSame($originalRememberToken, $fresh->remember_token);
    }

    public function test_admin_destroy_force_deletes_inactive_user(): void
    {
        $target = User::factory()->create(['role' => UserRole::CASE_MANAGER->value, 'is_active' => false]);

        $response = $this->actingAsWithMfa($this->admin)
            ->delete(route('admin.users.destroy', $target->id));

        $response->assertRedirect(route('admin.users.index'));
        $this->assertDatabaseMissing('users', ['id' => $target->id]);
    }

    public function test_admin_cannot_delete_own_account(): void
    {
        $response = $this->actingAsWithMfa($this->admin)
            ->delete(route('admin.users.destroy', $this->admin->id));

        $response->assertSessionHas('error');
        $this->assertDatabaseHas('users', ['id' => $this->admin->id]);
    }

    public function test_admin_cannot_delete_nonexistent_user(): void
    {
        $fakeId = '00000000-0000-0000-0000-000000000000';

        $response = $this->actingAsWithMfa($this->admin)->delete(route('admin.users.destroy', $fakeId));

        $response->assertNotFound();
    }

    public function test_index_lists_accounts_without_client_linkage_or_client_type_stats(): void
    {
        $citizen = User::factory()->create([
            'name' => 'Oscar Worker',
            'role' => UserRole::OFW->value,
        ]);

        $response = $this->actingAsWithMfa($this->admin)->get(route('admin.users.index', ['client_type' => 'NEXT_OF_KIN']));

        $response->assertOk();
        $response->assertInertia(fn ($page) => $page
            ->component('Admin/User/Index')
            ->has('users.data', 2)
            ->missing('filters.client_type')
            ->missing('stats.citizen_ofw')
            ->missing('stats.citizen_nok')
        );

        $ids = collect($response->viewData('page')['props']['users']['data'])->pluck('id');
        $this->assertTrue($ids->contains($citizen->id));
    }

    public function test_index_defaults_to_active_accounts_and_all_includes_inactive_non_deleted_accounts(): void
    {
        $inactive = User::factory()->create([
            'role' => UserRole::CASE_MANAGER->value,
            'is_active' => false,
            'is_deleted' => false,
        ]);

        $defaultResponse = $this->actingAsWithMfa($this->admin)->get(route('admin.users.index'));
        $defaultIds = collect($defaultResponse->viewData('page')['props']['users']['data'])->pluck('id');
        $this->assertFalse($defaultIds->contains($inactive->id));

        $allResponse = $this->actingAsWithMfa($this->admin)->get(route('admin.users.index', ['show_deleted' => '1']));
        $allIds = collect($allResponse->viewData('page')['props']['users']['data'])->pluck('id');
        $this->assertTrue($allIds->contains($inactive->id));
    }

    public function test_admin_can_reactivate_user_and_audit_is_logged(): void
    {
        $target = User::factory()->create([
            'role' => UserRole::CASE_MANAGER->value,
            'is_active' => false,
            'is_deleted' => true,
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->patch(route('admin.users.reactivate', $target->id));

        $response->assertRedirect(route('admin.users.index'));

        $fresh = $target->fresh();
        $this->assertTrue((bool) $fresh->is_active);
        $this->assertFalse((bool) $fresh->is_deleted);

        $this->assertDatabaseHas('audit_logs', [
            'action' => 'REACTIVATE',
            'module' => 'user',
            'entity_id' => $target->id,
            'user_id' => $this->admin->id,
        ]);
    }

    public function test_admin_can_reset_mfa_and_kill_sessions_with_audit(): void
    {
        $target = User::factory()->mfaEnabled()->create(['role' => UserRole::CASE_MANAGER->value]);
        $this->assertNotNull($target->fresh()->mfa_enabled_at);
        $originalRememberToken = $target->remember_token;

        DB::table('sessions')->insert([
            'id' => Str::random(40),
            'user_id' => $target->id,
            'ip_address' => '127.0.0.1',
            'user_agent' => 'phpunit',
            'payload' => 'test',
            'last_activity' => time(),
        ]);
        $this->withoutMiddleware(EnsureMfaSession::class);
        $this->actingAsWithMfa($this->admin)->withSession([
            MfaPendingState::MARKER_KEY => [
                'user_id' => $this->admin->id,
                'credential_fingerprint' => hash('sha256', (string) $this->admin->password),
            ],
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.reset-mfa', $target->id), [
                'reason' => 'Lost authenticator',
                'recovery_code' => 'ABCD-EFGH-IJKL',
            ]);

        $response->assertRedirect();

        $fresh = $target->fresh();
        $this->assertNull($fresh->mfa_secret);
        $this->assertNull($fresh->mfa_enabled_at);
        $this->assertDatabaseMissing('sessions', ['user_id' => $target->id]);
        $this->assertNotSame($originalRememberToken, $fresh->remember_token);
        $this->assertDatabaseHas('audit_logs', ['module' => 'mfa']);
    }

    public function test_admin_password_change_kills_sessions_and_rotates_remember_token(): void
    {
        Mail::fake();

        $target = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);
        $originalRememberToken = $target->remember_token;

        DB::table('sessions')->insert([
            'id' => Str::random(40),
            'user_id' => $target->id,
            'ip_address' => '127.0.0.1',
            'user_agent' => 'phpunit',
            'payload' => 'test',
            'last_activity' => time(),
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->patch(route('admin.users.update', $target->id), [
                'first_name' => $target->first_name, 'last_name' => $target->last_name,
                'email' => $target->email,
                'role' => $target->role,
                'password' => 'N3w-P@ss!word',
                'password_confirmation' => 'N3w-P@ss!word',
                'current_password' => 'P@ssw0rd!',
            ]);

        $response->assertRedirect(route('admin.users.index'));
        $response->assertSessionHasNoErrors();

        $fresh = $target->fresh();
        $this->assertTrue(Hash::check('N3w-P@ss!word', $fresh->password));
        // Resetting a credential must end every existing login for that user.
        $this->assertDatabaseMissing('sessions', ['user_id' => $target->id]);
        $this->assertNotSame($originalRememberToken, $fresh->remember_token);
    }

    public function test_admin_update_without_password_keeps_active_sessions(): void
    {
        $target = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);
        $originalRememberToken = $target->remember_token;
        $sessionId = Str::random(40);

        DB::table('sessions')->insert([
            'id' => $sessionId,
            'user_id' => $target->id,
            'ip_address' => '127.0.0.1',
            'user_agent' => 'phpunit',
            'payload' => 'test',
            'last_activity' => time(),
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->patch(route('admin.users.update', $target->id), [
                'first_name' => 'Renamed',
                'last_name' => 'Only',
                'email' => $target->email,
                'role' => $target->role,
            ]);

        $response->assertRedirect(route('admin.users.index'));
        $response->assertSessionHasNoErrors();

        // A profile-field edit is not a credential change: the user must not be
        // logged out of their other browsers.
        $this->assertDatabaseHas('sessions', ['id' => $sessionId]);
        $this->assertSame($originalRememberToken, $target->fresh()->remember_token);
    }

    public function test_admin_reset_mfa_rejects_wrong_password(): void
    {
        $target = User::factory()->mfaEnabled()->create(['role' => UserRole::CASE_MANAGER->value]);

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.reset-mfa', $target->id), [
                'reason' => 'Lost authenticator',
            ]);

        $response->assertSessionHasErrors(['mfa_confirmation']);
        $this->assertNotNull($target->fresh()->mfa_enabled_at);
    }

    public function test_invite_for_a_deactivated_account_email_points_at_reactivation(): void
    {
        Mail::fake();

        $target = User::factory()->create([
            'email' => 'deactivated@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'is_active' => false,
            'is_deleted' => true,
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.invite'), [
                'email' => 'deactivated@example.com',
                'role' => UserRole::CASE_MANAGER->value,
            ]);

        // "The email has already been taken" is useless here: the address is
        // the admin's own deactivated colleague, who reactivates in one click
        // and cannot be re-onboarded by inviting.
        $response->assertSessionHasErrors([
            'email' => 'An account already exists for deactivated@example.com but it is deactivated. Reactivate that user instead of sending a new invitation, or permanently delete the account first to free the address.',
        ]);

        $this->assertDatabaseMissing('user_invites', ['email' => 'deactivated@example.com']);
        Mail::assertNotQueued(UserInviteMail::class);
    }

    public function test_invite_for_a_soft_deleted_account_email_points_at_reactivation(): void
    {
        Mail::fake();

        $target = User::factory()->create([
            'email' => 'trashed@example.com',
            'role' => UserRole::CASE_MANAGER->value,
        ]);
        $target->delete();

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.invite'), [
                'email' => 'trashed@example.com',
                'role' => UserRole::CASE_MANAGER->value,
            ]);

        // A trashed row still owns the address through users_email_unique, so
        // the invite could never be consumed; saying so beats a 500 later.
        $response->assertSessionHasErrors(['email']);

        $this->assertStringContainsString('deactivated', session('errors')->first('email'));
        $this->assertDatabaseMissing('user_invites', ['email' => 'trashed@example.com']);
        Mail::assertNotQueued(UserInviteMail::class);
    }

    public function test_invite_succeeds_once_a_deactivated_account_is_permanently_deleted(): void
    {
        Mail::fake();

        $target = User::factory()->create([
            'email' => 'purged@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'is_active' => false,
            'is_deleted' => true,
        ]);

        // The destroy route purges an already-deactivated account, which is the
        // documented way out of the message above and the only thing that
        // actually frees the address.
        $this->actingAsWithMfa($this->admin)
            ->delete(route('admin.users.destroy', $target->id))
            ->assertRedirect(route('admin.users.index'));

        $this->assertDatabaseMissing('users', ['id' => $target->id]);

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.invite'), [
                'email' => 'purged@example.com',
                'role' => UserRole::CASE_MANAGER->value,
            ]);

        $response->assertSessionHasNoErrors();
        $response->assertSessionHas('success');

        $this->assertDatabaseHas('user_invites', ['email' => 'purged@example.com']);
        Mail::assertQueued(UserInviteMail::class);
    }

    public function test_invite_for_an_active_account_email_still_fails_as_a_plain_duplicate(): void
    {
        Mail::fake();

        User::factory()->create([
            'email' => 'active-colleague@example.com',
            'role' => UserRole::CASE_MANAGER->value,
        ]);

        $response = $this->actingAsWithMfa($this->admin)
            ->post(route('admin.users.invite'), [
                'email' => 'active-colleague@example.com',
                'role' => UserRole::CASE_MANAGER->value,
            ]);

        $response->assertSessionHasErrors([
            'email' => 'An active account already uses active-colleague@example.com. Update that user instead of sending a new invitation.',
        ]);

        $this->assertDatabaseMissing('user_invites', ['email' => 'active-colleague@example.com']);
        Mail::assertNotQueued(UserInviteMail::class);
    }

    // ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ Invite route shape and password complexity ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬ÃƒÂ¢Ã¢â‚¬ÂÃ¢â€šÂ¬

    public function test_getting_invite_redirects_to_the_users_page(): void
    {
        $this->withoutMiddleware([CheckUserActive::class, CheckMfaEnrolled::class, EnsureMfaSession::class])
            ->actingAsWithMfa($this->admin)
            ->get('/admin/users/invite')
            ->assertRedirect(route('admin.users.index'));
    }

    public function test_admin_invite_requires_valid_email(): void
    {
        $response = $this->actingAsWithMfa($this->admin)->post('/admin/users/invite', [
            'email' => 'not-an-email',
            'role' => UserRole::CASE_MANAGER->value,
        ]);

        $response->assertSessionHasErrors('email');
    }

    public function test_admin_invite_requires_role(): void
    {
        $response = $this->actingAsWithMfa($this->admin)->post('/admin/users/invite', [
            'email' => 'test@example.com',
        ]);

        $response->assertSessionHasErrors('role');
    }

    public function test_invite_registration_rejects_weak_password(): void
    {
        $rawToken = Str::random(64);
        UserInvite::create([
            'email' => 'register@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'token_hash' => hash('sha256', $rawToken),
            'expires_at' => now()->addDays(7),
            'created_by' => User::factory()->create(['role' => UserRole::ADMIN->value])->id,
        ]);

        $response = $this->post("/invite/{$rawToken}", [
            'first_name' => 'Test',
            'last_name' => 'User',
            'password' => 'weak',
            'password_confirmation' => 'weak',
        ]);

        $response->assertSessionHasErrors('password');
    }

    public function test_invite_registration_accepts_strong_password(): void
    {
        $rawToken = Str::random(64);
        UserInvite::create([
            'email' => 'register2@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'token_hash' => hash('sha256', $rawToken),
            'expires_at' => now()->addDays(7),
            'created_by' => User::factory()->create(['role' => UserRole::ADMIN->value])->id,
        ]);

        $response = $this->post("/invite/{$rawToken}", [
            'first_name' => 'Test',
            'last_name' => 'User',
            'password' => 'P@ssw0rd!',
            'password_confirmation' => 'P@ssw0rd!',
        ]);

        $response->assertSessionHasNoErrors();
        $this->assertDatabaseHas('users', [
            'email' => 'register2@example.com',
        ]);
    }

    public function test_invite_registration_rejects_mismatched_confirmation(): void
    {
        $rawToken = Str::random(64);
        UserInvite::create([
            'email' => 'register4@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'token_hash' => hash('sha256', $rawToken),
            'expires_at' => now()->addDays(7),
            'created_by' => User::factory()->create(['role' => UserRole::ADMIN->value])->id,
        ]);

        $response = $this->post("/invite/{$rawToken}", [
            'first_name' => 'Test',
            'last_name' => 'User',
            'password' => 'P@ssw0rd!',
            'password_confirmation' => 'P@ssw0rd?',
        ]);

        $response->assertSessionHasErrors('password');
        $this->assertDatabaseMissing('users', ['email' => 'register4@example.com']);
    }

    public function test_invite_registration_rejects_password_over_max_length(): void
    {
        $rawToken = Str::random(64);
        UserInvite::create([
            'email' => 'register5@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'token_hash' => hash('sha256', $rawToken),
            'expires_at' => now()->addDays(7),
            'created_by' => User::factory()->create(['role' => UserRole::ADMIN->value])->id,
        ]);
        $tooLong = str_repeat('aB3!', 17);

        $response = $this->post("/invite/{$rawToken}", [
            'first_name' => 'Test',
            'last_name' => 'User',
            'password' => $tooLong,
            'password_confirmation' => $tooLong,
        ]);

        $response->assertSessionHasErrors('password');
        $this->assertDatabaseMissing('users', ['email' => 'register5@example.com']);
    }

    public function test_invite_registration_rejects_password_without_symbol(): void
    {
        $rawToken = Str::random(64);
        UserInvite::create([
            'email' => 'register3@example.com',
            'role' => UserRole::CASE_MANAGER->value,
            'token_hash' => hash('sha256', $rawToken),
            'expires_at' => now()->addDays(7),
            'created_by' => User::factory()->create(['role' => UserRole::ADMIN->value])->id,
        ]);

        $response = $this->post("/invite/{$rawToken}", [
            'first_name' => 'Test',
            'last_name' => 'User',
            'password' => 'Password1',
            'password_confirmation' => 'Password1',
        ]);

        $response->assertSessionHasErrors('password');
    }

    public function test_admin_update_rejects_weak_password(): void
    {
        $targetUser = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);

        $response = $this->actingAsWithMfa($this->admin)->patch("/admin/users/{$targetUser->id}", [
            'first_name' => $targetUser->first_name, 'last_name' => $targetUser->last_name,
            'email' => $targetUser->email,
            'role' => UserRole::CASE_MANAGER->value,
            'password' => 'weak',
        ]);

        $response->assertSessionHasErrors('password');
    }
}
