<?php

namespace Tests\Feature;

use App\Enums\UserRole;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\Test;
use Tests\TestCase;

/**
 * Profile picture upload/removal for the two self-service profile pages:
 *  - POST/DELETE profile/avatar (staff)             → ProfileController
 *  - POST/DELETE my-cases/profile/avatar (OFW)      → OfwProfileController
 */
class ProfileAvatarTest extends TestCase
{
    use RefreshDatabase;

    private const OLD_AVATAR = 'https://res.cloudinary.com/test-cloud/image/upload/v1750000000/avatars/user-old.jpg';

    #[Test]
    public function staff_can_upload_a_profile_picture(): void
    {
        config(['filesystems.default' => 'object-storage']);
        Storage::fake('object-storage');
        $staff = User::factory()->create(['role' => UserRole::CASE_MANAGER->value]);

        $response = $this->actingAsWithMfa($staff)->post(route('profile.avatar.store'), [
            'profile_picture' => UploadedFile::fake()->image('me.jpg', 160, 160),
        ]);

        $response->assertRedirect(route('profile.edit'));
        $response->assertSessionHas('success', 'Profile picture updated successfully.');

        $path = $staff->fresh()->getRawOriginal('avatar_url');
        $this->assertStringStartsWith('avatars/', (string) $path);
        Storage::disk('object-storage')->assertExists($path);
    }

    #[Test]
    public function staff_can_remove_their_profile_picture(): void
    {
        config(['filesystems.default' => 'object-storage']);
        Storage::fake('object-storage');
        $staff = User::factory()->create(['role' => UserRole::ADMIN->value]);
        $path = 'avatars/user-'.$staff->id.'.jpg';
        $staff->forceFill(['avatar_url' => $path])->save();
        Storage::disk('object-storage')->put($path, 'avatar');

        $response = $this->actingAsWithMfa($staff)->delete(route('profile.avatar.destroy'));

        $response->assertRedirect(route('profile.edit'));
        $response->assertSessionHas('success', 'Profile picture removed.');

        $this->assertNull($staff->fresh()->getRawOriginal('avatar_url'));
        Storage::disk('object-storage')->assertMissing($path);
    }

    #[Test]
    public function staff_upload_rejects_a_spoofed_non_image_file(): void
    {
        $staff = User::factory()->create(['role' => UserRole::ADMIN->value]);

        $response = $this->actingAsWithMfa($staff)->post(route('profile.avatar.store'), [
            // A .jpg name over plain-text content must be refused.
            'profile_picture' => UploadedFile::fake()->createWithContent('fake.jpg', 'not an image'),
        ]);

        $response->assertSessionHasErrors('profile_picture');
        $this->assertNull($staff->fresh()->getRawOriginal('avatar_url'), 'A rejected file must not set an avatar.');
    }

    #[Test]
    public function staff_upload_without_a_file_reports_a_field_error(): void
    {
        $staff = User::factory()->create(['role' => UserRole::ADMIN->value]);

        $response = $this->actingAsWithMfa($staff)->post(route('profile.avatar.store'), []);

        $response->assertRedirect(route('profile.edit'));
        $response->assertSessionHasErrors('profile_picture');
        $this->assertNull($staff->fresh()->getRawOriginal('avatar_url'));
    }

    #[Test]
    public function ofw_can_upload_and_remove_a_profile_picture(): void
    {
        config(['filesystems.default' => 'object-storage']);
        Storage::fake('object-storage');
        $ofw = $this->makeOfw();

        $upload = $this->actingAsWithMfa($ofw)->post(route('ofw.profile.avatar.store'), [
            'profile_picture' => UploadedFile::fake()->image('me.jpg', 160, 160),
        ]);

        $upload->assertRedirect(route('ofw.profile.edit'));
        $upload->assertSessionHas('success', 'Profile picture updated successfully.');

        $path = $ofw->fresh()->getRawOriginal('avatar_url');
        $this->assertStringStartsWith('avatars/', (string) $path);
        Storage::disk('object-storage')->assertExists($path);

        $remove = $this->actingAsWithMfa($ofw)->delete(route('ofw.profile.avatar.destroy'));

        $remove->assertRedirect(route('ofw.profile.edit'));
        $remove->assertSessionHas('success', 'Profile picture removed.');
        $this->assertNull($ofw->fresh()->getRawOriginal('avatar_url'));
        Storage::disk('object-storage')->assertMissing($path);
    }

    #[Test]
    public function ofw_profile_page_exposes_the_user_avatar(): void
    {
        $ofw = $this->makeOfw();
        $ofw->forceFill(['avatar_url' => self::OLD_AVATAR])->saveQuietly();

        $response = $this->actingAsWithMfa($ofw)->get(route('ofw.profile.edit'));
        $response->assertOk();
        $props = $response->viewData('page')['props'] ?? [];
        $this->assertSame(self::OLD_AVATAR, $props['user']['avatar_url'] ?? null);
        $this->assertArrayNotHasKey('client', $props);
    }

    #[Test]
    public function guests_cannot_touch_either_avatar_endpoint(): void
    {
        $this->post(route('profile.avatar.store'))->assertRedirect(route('login'));
        $this->delete(route('profile.avatar.destroy'))->assertRedirect(route('login'));
        $this->post(route('ofw.profile.avatar.store'))->assertRedirect(route('login'));
        $this->delete(route('ofw.profile.avatar.destroy'))->assertRedirect(route('login'));
    }

    private function makeOfw(): User
    {
        return User::factory()->create(['role' => UserRole::OFW->value]);
    }
}
