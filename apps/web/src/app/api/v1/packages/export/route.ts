import { z } from 'zod';
import { NextResponse } from 'next/server';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';
import { getCatalogExportService } from '@/lib/package-export-service';

const exportRequestSchema = z.object({
  targetBarId: z.string().trim().max(120).nullable().optional(),
  mode: z.enum(['full', 'delta']).default('delta'),
  createdBy: z.string().trim().max(120).optional(),
  licenseExpiresAt: z.string().datetime().nullable().optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const targetBarId = url.searchParams.get('targetBarId') || null;
    const modeParam = url.searchParams.get('mode');
    const mode = modeParam === 'delta' ? 'delta' : 'full';

    const composer = getComposerPortalService();
    const exportService = getCatalogExportService();
    const preview = await exportService.previewExport({ targetBarId, mode });
    const bars = composer.getBarService().listBars().map((b) => ({
      id: b.id,
      slug: b.slug,
      name: b.name,
      city: b.city,
      state: b.state,
    }));
    const history = [...composer.listExportHistory()].reverse();

    return jsonOk({
      bars,
      preview,
      history,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const input = exportRequestSchema.parse(body);

    const exportService = getCatalogExportService();
    const result = await exportService.exportPackage({
      targetBarId: input.targetBarId ?? null,
      mode: input.mode,
      createdBy: input.createdBy,
      licenseExpiresAt: input.licenseExpiresAt ?? null,
    });

    const binary = Uint8Array.from(result.bytes);
    return new NextResponse(binary, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'Content-Length': String(binary.byteLength),
        'X-Spotke-Package-Id': result.record.packageId,
        'X-Spotke-Catalog-Version': String(result.record.catalogVersion),
        'X-Spotke-Track-Count': String(result.record.trackCount),
        'X-Spotke-Tombstone-Count': String(result.record.tombstoneCount),
        'X-Spotke-File-Size': String(result.record.fileSizeBytes),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
