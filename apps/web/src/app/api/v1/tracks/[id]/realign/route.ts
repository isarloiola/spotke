import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const service = getComposerPortalService();
    const result = await service.realignTrackWithAi(id);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
