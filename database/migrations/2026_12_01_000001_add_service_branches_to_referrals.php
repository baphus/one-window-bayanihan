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
        // Forward-only once deployed: branch ownership and removal history cannot
        // be represented by the previous schema without losing case history.
        throw new RuntimeException('Service branch migration is forward-only.');
    }
};
