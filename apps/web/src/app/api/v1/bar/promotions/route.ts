import { z } from 'zod';
import { getBarOperationsService } from '@/lib/bar-service';
import { handleApiError, jsonCreated, jsonOk } from '@/lib/http';

const createPromoSchema = z.object({
  barSlug: z.string().trim().min(1).default('bar-piloto'),
  title: z.string().trim().min(2).max(120),
  subtitle: z.string().trim().min(2).max(240),
  badge: z.string().trim().min(2).max(40).optional(),
  displaySeconds: z.number().int().min(5).max(60).optional(),
});

const patchPromoSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('toggle_promotion'),
    promotionId: z.string().min(1),
  }),
  z.object({
    mode: z.literal('set_moderation'),
    barSlug: z.string().trim().min(1).default('bar-piloto'),
    moderationMode: z.boolean(),
  }),
]);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const barSlug = url.searchParams.get('barSlug') ?? 'bar-piloto';
    const service = getBarOperationsService();
    const bar = service.getBarBySlug(barSlug);
    return jsonOk({
      moderationMode: bar.moderationMode,
      promotions: service.listPromotions(barSlug),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = createPromoSchema.parse(body);
    const service = getBarOperationsService();
    const promotion = await service.createPromotion(input.barSlug, input);
    return jsonCreated({ promotion });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const input = patchPromoSchema.parse(body);
    const service = getBarOperationsService();

    if (input.mode === 'toggle_promotion') {
      const promotion = await service.togglePromotion(input.promotionId);
      return jsonOk({ promotion });
    }

    const bar = await service.setModerationMode(input.barSlug, input.moderationMode);
    return jsonOk({ moderationMode: bar.moderationMode });
  } catch (err) {
    return handleApiError(err);
  }
}
