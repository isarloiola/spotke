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
