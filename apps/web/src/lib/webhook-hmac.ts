import { createHmac, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_REPLAY_WINDOW_SEC = 300;

export function getAudioPipelineSecret(): string {
  return process.env.AUDIO_PIPELINE_WEBHOOK_SECRET ?? 'change-me-hmac-secret-32-chars';
}

export function signPipelinePayload(
  rawBody: string,
  timestampSec: number,
  secret: string = getAudioPipelineSecret(),
): string {
  const digest = createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `sha256=${digest}`;
}

export function verifyPipelineSignature(
  rawBody: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
  secret: string = getAudioPipelineSecret(),
  options?: { nowSec?: number; toleranceSec?: number },
): boolean {
  if (!timestampHeader || !signatureHeader || !secret) {
    return false;
  }

  const ts = Number.parseInt(timestampHeader, 10);
  if (!Number.isFinite(ts)) {
    return false;
  }

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const tolerance = options?.toleranceSec ?? WEBHOOK_REPLAY_WINDOW_SEC;
  if (Math.abs(nowSec - ts) > tolerance) {
    return false;
  }

  const expected = signPipelinePayload(rawBody, ts, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader.trim(), 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}
