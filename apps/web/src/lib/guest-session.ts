import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const GUEST_SESSION_COOKIE_NAME = 'spotke_guest_session';

function getSessionSecret(): string {
  return process.env.GUEST_SESSION_SECRET ?? 'spotke-dev-guest-session-secret-not-for-prod';
}

function signPayload(guestId: string): string {
  return createHmac('sha256', getSessionSecret()).update(guestId).digest('base64url');
}

export function createSignedGuestToken(guestId: string = randomUUID()): {
  guestId: string;
  token: string;
} {
  const sig = signPayload(guestId);
  return {
    guestId,
    token: `${guestId}.${sig}`,
  };
}

export function verifySignedGuestToken(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [guestId, sig] = parts;
  if (!guestId || !sig) return null;

  const expected = signPayload(guestId);
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(sigBuf, expectedBuf)) return null;

  return guestId;
}
