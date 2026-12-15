import { cookies } from 'next/headers';
import { enqueueTrackInputSchema } from '@spotke/shared';
import { getUserAuthService, USER_SESSION_COOKIE_NAME } from '@/lib/auth-service';
import { DomainError, getBarOperationsService } from '@/lib/bar-service';
import { getComposerPortalService } from '@/lib/composer-service';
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

async function resolveLoggedUser() {
  const cookieStore = await cookies();
  const userToken = cookieStore.get(USER_SESSION_COOKIE_NAME)?.value;
  const auth = getUserAuthService();
  const userId = auth.verifySessionToken(userToken);
  return {
    cookieStore,
    user: userId ? auth.getUserById(userId) : null,
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ barSlug: string }> },
) {
  try {
    const { barSlug } = await context.params;
    const { cookieStore, user } = await resolveLoggedUser();
    const guestId = user
      ? `user:${user.id}`
      : verifySignedGuestToken(cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value);

    getComposerPortalService();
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

    const body = (await request.json()) as Record<string, unknown>;
    const { cookieStore, user } = await resolveLoggedUser();
    const isOperatorBypass = request.headers.get('x-spotke-operator') === '1';

    if (!user && !isOperatorBypass) {
      throw new DomainError(
        'Crie sua conta ou faça login para pedir músicas.',
        401,
        'ACCOUNT_REQUIRED',
      );
    }

    const effectiveBody = {
      ...body,
      singerName: user
        ? user.name
        : typeof body?.singerName === 'string' && body.singerName.trim()
          ? body.singerName
          : 'Balcão',
    };
    const input = enqueueTrackInputSchema.parse(effectiveBody);

    let guestId: string | null = user ? `user:${user.id}` : null;
    let newCookieToken: string | null = null;

    if (!guestId) {
      const existingToken = cookieStore.get(GUEST_SESSION_COOKIE_NAME)?.value;
      guestId = verifySignedGuestToken(existingToken);

      if (!guestId) {
        const created = createSignedGuestToken();
        guestId = created.guestId;
        newCookieToken = created.token;
      }
    }

    getComposerPortalService();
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
