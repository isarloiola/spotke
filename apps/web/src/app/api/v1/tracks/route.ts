import { createTrackInputSchema } from '@spotke/shared';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonCreated, jsonOk } from '@/lib/http';

const DEMO_COMPOSER_ID = 'composer-demo-1';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ownerId = url.searchParams.get('ownerId') ?? undefined;
    const service = getComposerPortalService();
    return jsonOk({ tracks: service.listTracks(ownerId) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = createTrackInputSchema.parse(body);
    const composerHandle =
      typeof body?.composerHandle === 'string' && body.composerHandle.trim()
        ? body.composerHandle.trim()
        : '@compositor';
    const language =
      typeof body?.language === 'string' && body.language.trim()
        ? body.language.trim()
        : 'auto';

    const service = getComposerPortalService();
    const created = service.createTrackDraft(
      DEMO_COMPOSER_ID,
      input,
      composerHandle,
      language,
    );
    return jsonCreated(created);
  } catch (err) {
    return handleApiError(err);
  }
}
