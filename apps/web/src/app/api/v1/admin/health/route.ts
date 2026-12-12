import { getBarOperationsService } from '@/lib/bar-service';
import { handleApiError, jsonOk } from '@/lib/http';
import { evaluateBarDevicesHealth } from '@/lib/observability';

export async function GET() {
  try {
    const service = getBarOperationsService();
    const devices = service.listAllDevices();
    const health = evaluateBarDevicesHealth(devices);
    return jsonOk(health);
  } catch (err) {
    return handleApiError(err);
  }
}
