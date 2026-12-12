import { playEventsBatchInputSchema } from '@spotke/shared';
import { getBarOperationsService } from '@/lib/bar-service';
import { handleApiError, jsonOk } from '@/lib/http';

function extractDeviceToken(request: Request): string | undefined {
  const auth = request.headers.get('authorization');
  if (auth?.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return request.headers.get('x-device-token') ?? undefined;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = playEventsBatchInputSchema.parse(body);
    const service = getBarOperationsService();
    const device = service.authenticateDevice(extractDeviceToken(request));
    const result = service.ingestPlayEventsBatch(device, input.events);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
