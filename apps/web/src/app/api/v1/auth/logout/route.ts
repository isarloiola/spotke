import { USER_SESSION_COOKIE_NAME } from '@/lib/auth-service';
import { jsonOk } from '@/lib/http';

export async function POST() {
  const response = jsonOk({ ok: true });
  response.cookies.set(USER_SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}
