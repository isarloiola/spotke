import { requestPayoutInputSchema } from '@spotke/shared';
import { z } from 'zod';
import { handleApiError, jsonCreated } from '@/lib/http';
import { getRoyaltiesLedgerService } from '@/lib/royalties-service';

const DEMO_COMPOSER_PROFILE_ID = '11111111-1111-4111-8111-111111111111';

const payoutRouteBodySchema = requestPayoutInputSchema.extend({
  pixKey: z.string().trim().min(3, 'Informe uma chave Pix válida').max(140),
  profileId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = payoutRouteBodySchema.parse(body);
    const profileId = input.profileId ?? DEMO_COMPOSER_PROFILE_ID;

    const service = getRoyaltiesLedgerService();
    const payout = await service.requestPixPayout(
      profileId,
      BigInt(input.amountCents),
      input.pixKey,
    );

    return jsonCreated({
      payout: {
        ...payout,
        amountCents: payout.amountCents.toString(),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
