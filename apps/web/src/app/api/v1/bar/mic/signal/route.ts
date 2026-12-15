import { z } from 'zod';
import { getBarOperationsService } from '@/lib/bar-service';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

const signalSchema = z.object({
  barSlug: z.string().trim().min(1).default('bar-piloto'),
  clientId: z.string().trim().min(6).max(64),
  role: z.enum(['phone', 'player']),
  kind: z.enum(['offer', 'answer', 'candidate', 'hangup']),
  data: z.unknown().optional(),
});

const MAX_SIGNAL_BYTES = 20_000;

export async function POST(request: Request) {
  try {
    getComposerPortalService();
    const raw = await request.text();
    if (raw.length > MAX_SIGNAL_BYTES) {
      return jsonOk({ error: { code: 'SIGNAL_TOO_LARGE', message: 'Sinal muito grande.' } }, { status: 413 });
    }
    const input = signalSchema.parse(JSON.parse(raw));
    await getBarOperationsService().relayMicSignal(input.barSlug, {
      clientId: input.clientId,
      role: input.role,
      kind: input.kind,
      data: input.data,
    });
    return jsonOk({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return handleApiError(err);
  }
}
