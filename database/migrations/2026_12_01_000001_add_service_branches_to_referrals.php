<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        DB::statement('ALTER TABLE referral_services DROP CONSTRAINT IF EXISTS referral_services_status_check');

        Schema::table('referral_services', function (Blueprint $table) {
            $table->timestampTz('removed_at')->nullable();
            $table->foreignUuid('removed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->text('removal_reason')->nullable();
        });

        DB::statement("UPDATE referral_services SET status = 'PENDING' WHERE status = 'ASSIGNED'");
        DB::statement("ALTER TABLE referral_services ADD CONSTRAINT referral_services_status_check CHECK (status IN ('ASSIGNED', 'PENDING', 'PROCESSING', 'FOR_COMPLIANCE', 'COMPLETED', 'REJECTED'))");

        Schema::table('milestones', function (Blueprint $table) {
            $table->foreignUuid('service_id')->nullable()->constrained('services')->nullOnDelete();
            $table->timestampTz('occurred_at')->nullable();
            $table->index(['refr_id', 'service_id', 'occurred_at']);
        });

        DB::statement('UPDATE milestones SET occurred_at = created_at WHERE occurred_at IS NULL');
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE referral_services DROP CONSTRAINT IF EXISTS referral_services_status_check');
        DB::statement("UPDATE referral_services SET status = 'ASSIGNED' WHERE status = 'PENDING'");
        DB::statement("UPDATE referral_services SET status = 'PROCESSING' WHERE status IN ('FOR_COMPLIANCE', 'REJECTED')");
        DB::statement("ALTER TABLE referral_services ADD CONSTRAINT referral_services_status_check CHECK (status IN ('ASSIGNED', 'PROCESSING', 'COMPLETED'))");

        Schema::table('milestones', function (Blueprint $table) {
            $table->dropIndex(['refr_id', 'service_id', 'occurred_at']);
            $table->dropConstrainedForeignId('service_id');
            $table->dropColumn('occurred_at');
        });

        Schema::table('referral_services', function (Blueprint $table) {
            $table->dropConstrainedForeignId('removed_by');
            $table->dropColumn(['removed_at', 'removal_reason']);
        });
    }
};
