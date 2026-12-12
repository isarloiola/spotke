import { getBarOperationsService } from '@/lib/bar-service';
import { handleApiError, jsonCreated, jsonOk } from '@/lib/http';

export async function POST() {
  try {
    const service = getBarOperationsService();
    const pairing = service.startDevicePairing();
    return jsonCreated(pairing);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const code = url.searchParams.get('code') ?? '';
    const service = getBarOperationsService();
    const result = service.claimDevicePairingToken(code);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
