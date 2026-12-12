import { applauseInputSchema } from '@spotke/shared';
import { getBarOperationsService } from '@/lib/bar-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function POST(
  request: Request,
  context: { params: Promise<{ barSlug: string }> },
) {
  try {
    const { barSlug } = await context.params;
    const body = await request.json();
    const input = applauseInputSchema.parse(body);

    const service = getBarOperationsService();
    const result = service.recordApplause(barSlug, input.count, input.queueItemId);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
