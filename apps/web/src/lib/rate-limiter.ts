import { NextResponse } from 'next/server';

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimiterBackend {
  consume(key: string, limit: number, windowMs: number, nowMs?: number): RateLimitDecision;
}

/**
 * Rate limiter por janela deslizante em memória (pronto para ser substituído por
 * Upstash Redis / Cloudflare Rate Limiting na interface `RateLimiterBackend`).
 */
export class SlidingWindowRateLimiter implements RateLimiterBackend {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxBuckets = 2_000;

  pruneExpired(windowMs: number, nowMs: number = Date.now()): number {
    const windowStart = nowMs - windowMs;
    let removed = 0;
    for (const [k, timestamps] of this.buckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > windowStart);
      if (fresh.length === 0) {
        this.buckets.delete(k);
        removed += 1;
      } else {
        this.buckets.set(k, fresh);
      }
    }
    return removed;
  }

  get bucketCount(): number {
    return this.buckets.size;
  }

  consume(
    key: string,
    limit: number,
    windowMs: number,
    nowMs: number = Date.now(),
  ): RateLimitDecision {
    if (this.buckets.size > this.maxBuckets) {
      this.pruneExpired(windowMs, nowMs);
    }

    const windowStart = nowMs - windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > windowStart);

    if (active.length >= limit) {
      const oldest = active[0] ?? nowMs;
      const retryAfterMs = Math.max(1_000, oldest + windowMs - nowMs);
      this.buckets.set(key, active);
      return {
        allowed: false,
        limit,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(nowMs);
    this.buckets.set(key, active);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - active.length),
      retryAfterSec: 0,
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export function getClientRateLimitKey(request: Request, scope: string): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip =
    forwarded?.split(',')[0]?.trim() ??
    request.headers.get('cf-connecting-ip')?.trim() ??
    'local-client';
  return `${scope}:${ip}`;
}

export function rateLimitExceededResponse(decision: RateLimitDecision) {
  return NextResponse.json(
    {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: `Muitas requisições seguidas. Aguarde ${decision.retryAfterSec}s e tente novamente.`,
      },
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(decision.retryAfterSec),
        'X-RateLimit-Limit': String(decision.limit),
        'X-RateLimit-Remaining': '0',
      },
    },
  );
}

const globalForRateLimit = globalThis as unknown as {
  __spotkeRateLimiter?: SlidingWindowRateLimiter;
};

export function getMesaRateLimiter(): SlidingWindowRateLimiter {
  if (!globalForRateLimit.__spotkeRateLimiter) {
    globalForRateLimit.__spotkeRateLimiter = new SlidingWindowRateLimiter();
  }
  return globalForRateLimit.__spotkeRateLimiter;
}
