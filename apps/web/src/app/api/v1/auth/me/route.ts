import { cookies } from 'next/headers';
import { getUserAuthService, USER_SESSION_COOKIE_NAME } from '@/lib/auth-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function GET() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(USER_SESSION_COOKIE_NAME)?.value;
    const auth = getUserAuthService();
    const userId = auth.verifySessionToken(token);
    const user = userId ? auth.getUserById(userId) : null;
    return jsonOk({ user });
  } catch (err) {
    return handleApiError(err);
  }
}
