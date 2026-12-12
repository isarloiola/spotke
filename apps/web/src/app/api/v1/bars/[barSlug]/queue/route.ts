import { cookies } from 'next/headers';
import { enqueueTrackInputSchema } from '@spotke/shared';
import { getBarOperationsService } from '@/lib/bar-service';
import {
  createSignedGuestToken,
  GUEST_SESSION_COOKIE_NAME,
  verifySignedGuestToken,
} from '@/lib/guest-session';
import { handleApiError, jsonCreated, jsonOk } from '@/lib/http';
import {
  getClientRateLimitKey,
  getMesaRateLimiter,
  rateLimitExceededResponse,
} from '@/lib/rate-limiter';

export async function GET(
  _request: Request,
  context: { params: Promise<{ barSlug: string }> },
) {
  try {
    const { barSlug } = await context.params;
    const cookieStore = await cookies();
    const guestId = verifySignedGuestToken(cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value);

    const service = getBarOperationsService();
    const snapshot = service.getQueueSnapshot(barSlug, guestId ?? undefined);
    return jsonOk(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ barSlug: string }> },
) {
  try {
    const { barSlug } = await context.params;
    const rateDecision = getMesaRateLimiter().consume(
      getClientRateLimitKey(request, `queue:${barSlug}`),
      12,
      60_000,
    );
    if (!rateDecision.allowed) {
      return rateLimitExceededResponse(rateDecision);
    }

    const body = await request.json();
    const input = enqueueTrackInputSchema.parse(body);

    const cookieStore = await cookies();
    const existingToken = cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value;
    let guestId = verifySignedGuestToken(existingToken);
    let newCookieToken: string | null = null;

    if (!guestId) {
      const created = createSignedGuestToken();
      guestId = created.guestId;
      newCookieToken = created.token;
    }

    const service = getBarOperationsService();
    const item = await service.enqueueFromMesa(barSlug, guestId, input);
    const response = jsonCreated({ item, guestSessionId: guestId });

    if (newCookieToken) {
      response.cookies.set(GUEST_SESSION_COOKIE_NAME, newCookieToken, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 12,
      });
    }

    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
