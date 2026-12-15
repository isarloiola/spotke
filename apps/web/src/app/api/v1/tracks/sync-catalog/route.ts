import { z } from 'zod';
import { DEFAULT_ADMIN_PROFILE } from '@/lib/admin-profile';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

const syncCatalogBodySchema = z.object({
  trackId: z.string().trim().min(1).max(120).optional(),
  adminHandle: z.string().trim().min(1).max(120).optional(),
});

export async function POST(request: Request) {
  try {
    const raw = await request.json().catch(() => ({}));
    const input = syncCatalogBodySchema.parse(raw);
    const adminHandle = input.adminHandle || DEFAULT_ADMIN_PROFILE.handle;
    const forwardedFor = request.headers.get('x-forwarded-for');
    const signedIp = forwardedFor?.split(',')[0]?.trim() || '127.0.0.1';

    const service = getComposerPortalService();

    if (input.trackId) {
      service.quickPublishTrack(input.trackId, adminHandle, signedIp);
      return jsonOk({
        publishedCount: 1,
        syncedCount: 1,
        tracks: service.listTracks(),
      });
    }

    const result = service.syncAllReadyTracksToCatalog(adminHandle, signedIp);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
