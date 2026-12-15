import { getBarOperationsService } from '@/lib/bar-service';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

function extractDeviceToken(request: Request): string | undefined {
  const auth = request.headers.get('authorization');
  if (auth?.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return request.headers.get('x-device-token') ?? undefined;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const since = Number(url.searchParams.get('since') ?? '0') || 0;
    getComposerPortalService();
    const service = getBarOperationsService();
    const device = service.authenticateDevice(extractDeviceToken(request));
    return jsonOk(service.getPlayerSync(device, since));
  } catch (err) {
    return handleApiError(err);
  }
}
