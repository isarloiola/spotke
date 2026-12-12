import { pairConfirmInputSchema } from '@spotke/shared';
import { z } from 'zod';
import { getBarOperationsService } from '@/lib/bar-service';
import { handleApiError, jsonOk } from '@/lib/http';

const confirmBodySchema = pairConfirmInputSchema.extend({
  barSlug: z.string().trim().min(1).default('bar-piloto'),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const barSlug = url.searchParams.get('barSlug') ?? 'bar-piloto';
    const service = getBarOperationsService();
    return jsonOk({ devices: service.listDevices(barSlug) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const raw = (await request.json()) as Record<string, unknown>;
    const input = confirmBodySchema.parse(raw);
    const service = getBarOperationsService();
    const device = service.confirmDevicePairing(
      input.barSlug,
      input.pairingCode,
      input.deviceName,
    );
    return jsonOk({ device });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return handleApiError(err);
    }
    return handleApiError(err);
  }
}
