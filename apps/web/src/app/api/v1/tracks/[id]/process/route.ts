import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      simulateCommercialBlock?: boolean;
    };
    const service = getComposerPortalService();
    const result = await service.startTrackProcessing(id, {
      simulateCommercialBlock: Boolean(body.simulateCommercialBlock),
    });
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
