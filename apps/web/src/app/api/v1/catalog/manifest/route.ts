import { NextResponse } from 'next/server';
import { getBarOperationsService } from '@/lib/bar-service';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const since = Math.max(0, Number(url.searchParams.get('since') ?? '0') || 0);
    getComposerPortalService();
    const service = getBarOperationsService();
    const manifest = service.getPublicCatalogManifest(since);

    const ifNoneMatch = request.headers.get('if-none-match');
    if (ifNoneMatch && ifNoneMatch === manifest.etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: manifest.etag,
          'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
        },
      });
    }

    return jsonOk(manifest, {
      headers: {
        ETag: manifest.etag,
        'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
