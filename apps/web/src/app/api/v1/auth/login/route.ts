import { authLoginInputSchema } from '@spotke/shared';
import { getUserAuthService, USER_SESSION_COOKIE_NAME } from '@/lib/auth-service';
import { handleApiError, jsonOk } from '@/lib/http';
import {
  getClientRateLimitKey,
  getMesaRateLimiter,
  rateLimitExceededResponse,
} from '@/lib/rate-limiter';

export async function POST(request: Request) {
  try {
    const rateDecision = getMesaRateLimiter().consume(
      getClientRateLimitKey(request, 'auth:login'),
      20,
      60_000,
    );
    if (!rateDecision.allowed) {
      return rateLimitExceededResponse(rateDecision);
    }

    const body = await request.json();
    const input = authLoginInputSchema.parse(body);

    const auth = getUserAuthService();
    const user = auth.login(input);
    const token = auth.createSessionToken(user.id);

    const isHttps = new URL(request.url).protocol === 'https:';
    const response = jsonOk({ user });
    response.cookies.set(USER_SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
