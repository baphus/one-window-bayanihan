<?php

namespace App\Jobs;

use App\Models\GeneratedDocument;
use App\Services\Reports\ReportsExportService;
use Barryvdh\DomPDF\Facade\Pdf;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class GenerateSystemReport implements ShouldBeUnique, ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    public int $timeout = 300;

    /**
     * Two clicks on "export" used to queue two jobs that each held the whole
     * dataset in memory at the same time. One per document record is enough.
     */
    public int $uniqueFor = 3600;

    public function uniqueId(): string
    {
        return $this->documentId;
    }

    public function backoff(): array
    {
        return [30, 120, 600];
    }

    /**
     * @param  string  $documentId  UUID of the pre-created GeneratedDocument record.
     * @param  string  $type  'system_report_pdf'
     * @param  array  $criteria  Serializable criteria from ReportsExportService::extractCriteria()
     *                           (used for the PDF type only).
     */
    public function __construct(
        private readonly string $documentId,
        private readonly string $type,
        private readonly array $criteria = [],
    ) {}

    public function handle(ReportsExportService $reportsExportService): void
    {
        $document = GeneratedDocument::find($this->documentId);

        if (! $document) {
            Log::error('GenerateSystemReport: GeneratedDocument not found', ['id' => $this->documentId]);

            return;
        }

        try {
            $tempPath = sys_get_temp_dir().'/'.Str::uuid();

            match ($this->type) {
                'system_report_pdf' => $this->generatePdf($reportsExportService, $tempPath),
                default => throw new \InvalidArgumentException("Unknown report type: {$this->type}"),
            };

            $storagePath = 'generated-documents/'.$this->documentId.'/'.$document->filename;
            $stream = fopen($tempPath, 'rb');
            if ($stream === false) {
                throw new \RuntimeException('Failed to open generated report.');
            }
            try {
                if (! Storage::disk('object-storage')->put($storagePath, $stream)) {
                    throw new \RuntimeException('Failed to store generated report.');
                }
            } finally {
                fclose($stream);
            }

            $document->update([
                'status' => 'completed',
                'path' => $storagePath,
                'file_size' => filesize($tempPath),
            ]);
        } catch (\Throwable $e) {
            Log::error('GenerateSystemReport failed', [
                'document_id' => $this->documentId,
                'type' => $this->type,
                'error' => $e->getMessage(),
            ]);

            $document->update([
                'status' => 'failed',
                'error_message' => $e->getMessage(),
            ]);

            throw $e;
        } finally {
            if (isset($tempPath)) {
                @unlink($tempPath);
            }
        }
    }

    protected function generatePdf(ReportsExportService $service, string $tempPath): void
    {
        $payload = $service->buildPdfPayloadFromCriteria($this->criteria);
        $pdf = Pdf::loadView('pdf.report', $payload);
        $pdf->save($tempPath);
    }
}
