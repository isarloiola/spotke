import { NextResponse, type NextRequest } from 'next/server';

function isPrivateOrLocalHostname(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return true;
  }
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  return false;
}

export function resolveAllowedCorsOrigin(originHeader: string | null): string | null {
  if (!originHeader) return null;

  try {
    const parsed = new URL(originHeader);
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return originHeader;
    }

    const configuredOrigins = [
      process.env.NEXT_PUBLIC_PLAYER_URL,
      process.env.NEXT_PUBLIC_WEB_URL,
      ...(process.env.ALLOWED_CORS_ORIGINS ?? '').split(','),
    ]
      .map((s) => s?.trim().replace(/\/+$/, ''))
      .filter((s): s is string => Boolean(s));

    if (configuredOrigins.includes(originHeader.replace(/\/+$/, ''))) {
      return originHeader;
    }
  } catch {
    return null;
  }

  return null;
}

function applyCorsHeaders(headers: Headers, origin: string) {
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Device-Token, X-Spotke-Operator, If-None-Match',
  );
  headers.set(
    'Access-Control-Expose-Headers',
    'Content-Disposition, X-Spotke-Package-Id, X-Spotke-Catalog-Version, X-Spotke-Track-Count, X-Spotke-Tombstone-Count, X-Spotke-File-Size',
  );
  headers.set('Access-Control-Max-Age', '86400');
  headers.set('Vary', 'Origin');
}

export function middleware(request: NextRequest) {
  const allowedOrigin = resolveAllowedCorsOrigin(request.headers.get('origin'));

  if (request.method === 'OPTIONS') {
    const res = new NextResponse(null, { status: 204 });
    if (allowedOrigin) {
      applyCorsHeaders(res.headers, allowedOrigin);
    }
    return res;
  }

  const response = NextResponse.next();
  if (allowedOrigin) {
    applyCorsHeaders(response.headers, allowedOrigin);
  }
  return response;
}

export const config = {
  matcher: '/api/v1/:path*',
};
