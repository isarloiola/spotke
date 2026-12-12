import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const service = getComposerPortalService();
    const track = service.getTrackById(id);
    return jsonOk({
      trackId: track.id,
      verticalVideoStatus: track.verticalVideoStatus,
      verticalVideoKey: track.verticalVideoKey,
      spec: {
        resolution: '1080x1920',
        aspectRatio: '9:16',
        loudness: '-14 LUFS',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const service = getComposerPortalService();
    const result = service.requestVerticalKit(id);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
