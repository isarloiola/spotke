import { describe, expect, it } from 'vitest';
import { lyricsDocumentSchema } from '../schemas/lyrics.js';

const validDoc = {
  schemaVersion: 1 as const,
  trackId: '8f3c2a1b-4d5e-4a90-b123-9c8d7e6f5a4b',
  language: 'pt-BR',
  durationMs: 198420,
  instrumentalBreaks: [
    { startMs: 0, endMs: 12400, showCountdown: true },
    { startMs: 94100, endMs: 106800, showCountdown: true },
  ],
  lines: [
    {
      index: 0,
      section: 'verso-1',
      startMs: 12450,
      endMs: 16120,
      text: 'Hoje a mesa do bar vai ouvir minha voz',
      words: [
        { text: 'Hoje', t0: 12450, t1: 12810 },
        { text: 'a', t0: 12820, t1: 12940 },
        { text: 'mesa', t0: 12950, t1: 13380 },
      ],
    },
    {
      index: 1,
      section: 'refrao',
      startMs: 17000,
      endMs: 21000,
      text: 'Canta comigo ate o dia clarear',
      words: [
        { text: 'Canta', t0: 17000, t1: 17600 },
        { text: 'comigo', t0: 17650, t1: 18400 },
      ],
    },
  ],
};

describe('lyricsDocumentSchema', () => {
  it('valida um documento lyrics.json conforme o contrato v1', () => {
    const parsed = lyricsDocumentSchema.parse(validDoc);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.lines).toHaveLength(2);
  });

  it('rejeita palavra fora do intervalo da linha', () => {
    const invalid = structuredClone(validDoc);
    invalid.lines[0]!.words[0]!.t0 = 12000;

    const result = lyricsDocumentSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it('rejeita linhas fora de ordem cronológica ou com index não sequencial', () => {
    const invalid = structuredClone(validDoc);
    invalid.lines[1]!.index = 2;

    const result = lyricsDocumentSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it('rejeita pausa instrumental que ultrapassa durationMs', () => {
    const invalid = structuredClone(validDoc);
    invalid.instrumentalBreaks[1]!.endMs = 200000;

    const result = lyricsDocumentSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });
});
