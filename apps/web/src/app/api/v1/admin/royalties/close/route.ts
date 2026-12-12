import { z } from 'zod';
import { handleApiError, jsonOk } from '@/lib/http';
import { getRoyaltiesLedgerService } from '@/lib/royalties-service';

const closeCycleSchema = z.object({
  competenceMonth: z.string().regex(/^\d{4}-\d{2}$/, 'Formato esperado YYYY-MM'),
  barId: z.string().uuid().default('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'),
  barName: z.string().trim().min(1).default('Bar Piloto Spotkê'),
  city: z.string().trim().min(1).default('São Paulo - SP'),
  netRevenueCents: z.number().int().positive().default(24_900),
  poolRateBps: z.number().int().min(3_000).max(4_000).default(3_500),
  trackId: z.string().uuid().default('11111111-1111-4111-8111-111111111101'),
  recipientProfileId: z.string().uuid().default('11111111-1111-4111-8111-111111111111'),
  validPlaysCount: z.number().int().min(1).max(10).default(2),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = closeCycleSchema.parse(body);
    const service = getRoyaltiesLedgerService();

    const now = new Date();
    const playEvents = Array.from({ length: input.validPlaysCount }).map((_, idx) => ({
      clientEventId: `admin-close-${input.competenceMonth}-${input.barId}-${idx + 1}`,
      barId: input.barId,
      deviceId: 'dev-batch',
      trackId: input.trackId,
      startedAt: new Date(now.getTime() - (idx + 1) * 24 * 60 * 60 * 1000),
      playedMs: 120_000,
      trackDurationMs: 180_000,
      deviceActive: true,
      barSubscriptionActive: true,
      trackEligibleForRoyalty: true,
    }));

    const summary = service.closeMonthlyCycleBatch(input.competenceMonth, [
      {
        barId: input.barId,
        barName: input.barName,
        city: input.city,
        netRevenueCents: BigInt(input.netRevenueCents),
        poolRateBps: input.poolRateBps,
        closedAt: now,
        playEvents,
        trackSplitsByTrackId: new Map([
          [input.trackId, [{ recipientId: input.recipientProfileId, shareBps: 10_000 }]],
        ]),
      },
    ]);

    return jsonOk(summary);
  } catch (err) {
    return handleApiError(err);
  }
}
