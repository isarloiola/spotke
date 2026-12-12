import { lyricsDocumentSchema, type LyricsDocument } from '@spotke/shared';
import { signPipelinePayload } from './webhook-hmac';

export interface DispatchAudioJobInput {
  jobId: string;
  trackId: string;
  rawAudioKey: string;
  rawLyricsText: string;
  hasSeparateInstrumental: boolean;
}

export interface DispatchAudioJobResult {
  dispatched: boolean;
  target: 'remote-gpu-worker' | 'local-simulator';
}

/**
 * Gera alinhamento inicial determinístico PT-BR em desenvolvimento quando
 * `AUDIO_PIPELINE_URL` (Modal/RunPod) ainda não está configurado.
 */
export function buildSimulatedLyricsDocument(
  trackId: string,
  rawLyricsText: string,
  durationMs = 180_000,
): LyricsDocument {
  const rawLines = rawLyricsText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const safeLines = rawLines.length > 0 ? rawLines : ['Instrumental'];
  const introMs = Math.min(3_000, Math.floor(durationMs * 0.1));
  const outroMs = Math.min(2_000, Math.floor(durationMs * 0.05));
  const usableMs = Math.max(safeLines.length * 1_000, durationMs - introMs - outroMs);
  const totalChars = safeLines.reduce((acc, l) => acc + Math.max(1, l.length), 0);

  let cursorMs = introMs;
  const lines = safeLines.map((lineText, idx) => {
    const share = Math.max(1, lineText.length) / totalChars;
    const lineSpan = Math.max(400, Math.floor(usableMs * share));
    const startMs = Math.min(cursorMs, durationMs - 200);
    const endMs =
      idx === safeLines.length - 1
        ? Math.min(durationMs, Math.max(startMs + 300, introMs + usableMs))
        : Math.min(durationMs, startMs + lineSpan - 50);

    const tokens = lineText.split(/\s+/).filter(Boolean);
    const wordsList = tokens.length > 0 ? tokens : [lineText];
    const wordChars = wordsList.reduce((acc, w) => acc + Math.max(1, w.length), 0);
    const span = Math.max(wordsList.length, endMs - startMs);

    let wCursor = startMs;
    const words = wordsList.map((token, wIdx) => {
      const wShare = Math.max(1, token.length) / wordChars;
      const wLen = Math.max(1, Math.floor(span * wShare));
      const t0 = Math.min(wCursor, endMs - 1);
      const t1 = wIdx === wordsList.length - 1 ? endMs : Math.min(endMs, t0 + wLen);
      wCursor = Math.min(endMs, t1 + 1);
      return { text: token, t0, t1: Math.max(t0, t1) };
    });

    cursorMs = Math.min(durationMs, endMs + 50);

    return {
      index: idx,
      section: lineText.toLowerCase().includes('refr') ? 'refrao' : `verso-${Math.floor(idx / 4) + 1}`,
      startMs,
      endMs: Math.max(startMs + 100, endMs),
      text: lineText,
      words,
    };
  });

  return lyricsDocumentSchema.parse({
    schemaVersion: 1,
    trackId,
    language: 'pt-BR',
    durationMs,
    instrumentalBreaks:
      introMs >= 1500 ? [{ startMs: 0, endMs: introMs, showCountdown: true }] : [],
    lines,
  });
}

/**
 * Despacha job de áudio para fila durável / worker GPU remoto assinado por HMAC-SHA256.
 * Em ambiente local sem `AUDIO_PIPELINE_URL`, sinaliza uso do simulador local.
 */
export async function dispatchAudioPipelineJob(
  input: DispatchAudioJobInput,
): Promise<DispatchAudioJobResult> {
  const pipelineUrl = process.env.AUDIO_PIPELINE_URL;
  if (!pipelineUrl) {
    return { dispatched: true, target: 'local-simulator' };
  }

  const rawBody = JSON.stringify(input);
  const ts = Math.floor(Date.now() / 1000);
  const sig = signPipelinePayload(rawBody, ts);

  const res = await fetch(`${pipelineUrl.replace(/\/+$/, '')}/jobs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-spotke-timestamp': String(ts),
      'x-spotke-signature': sig,
    },
    body: rawBody,
  });

  if (!res.ok) {
    throw new Error(`Falha ao enfileirar job no worker GPU (${res.status})`);
  }

  return { dispatched: true, target: 'remote-gpu-worker' };
}
