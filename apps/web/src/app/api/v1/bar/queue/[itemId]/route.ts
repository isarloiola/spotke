import { z } from 'zod';
import { getBarOperationsService } from '@/lib/bar-service';
import { handleApiError, jsonOk } from '@/lib/http';

const queueActionSchema = z.object({
  action: z.enum(['approve', 'start_playing', 'complete', 'skip', 'cancel', 'move_up']),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ itemId: string }> },
) {
  try {
    const { itemId } = await context.params;
    const body = await request.json();
    const { action } = queueActionSchema.parse(body);

    const service = getBarOperationsService();
    const updated = await service.updateQueueItem(itemId, action);
    return jsonOk({ item: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
