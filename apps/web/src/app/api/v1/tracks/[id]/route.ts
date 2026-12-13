import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const service = getComposerPortalService();
    return jsonOk({ track: service.getTrackById(id) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const service = getComposerPortalService();
    const result = await service.deleteTrack(id);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
