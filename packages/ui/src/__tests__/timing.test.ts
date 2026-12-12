import { lyricsDocumentSchema } from '@spotke/shared';
import { describe, expect, it } from 'vitest';
import { computeKaraokeState } from '../karaoke/timing.js';

const sampleDoc = lyricsDocumentSchema.parse({
  schemaVersion: 1,
  trackId: '11111111-1111-4111-8111-111111111101',
  language: 'pt-BR',
  durationMs: 20_000,
  instrumentalBreaks: [{ startMs: 0, endMs: 4_000, showCountdown: true }],
  lines: [
    {
      index: 0,
      section: 'verso-1',
      startMs: 4_000,
      endMs: 8_000,
      text: 'Canta no bar',
      words: [
        { text: 'Canta', t0: 4_000, t1: 5_000 },
        { text: 'no', t0: 5_100, t1: 5_500 },
        { text: 'bar', t0: 5_600, t1: 8_000 },
      ],
    },
    {
      index: 1,
      section: 'refrao',
      startMs: 9_000,
      endMs: 14_000,
      text: 'Hoje e festa',
      words: [
        { text: 'Hoje', t0: 9_000, t1: 10_500 },
        { text: 'e', t0: 10_600, t1: 11_200 },
        { text: 'festa', t0: 11_300, t1: 14_000 },
      ],
    },
  ],
});

describe('computeKaraokeState', () => {
  it('exibe contagem regressiva durante pausa instrumental e antecipa a próxima linha', () => {
    const state = computeKaraokeState(sampleDoc, 1_500);
    expect(state.activeBreak).not.toBeNull();
    expect(state.activeBreak?.countdownSeconds).toBe(3);
    expect(state.activeLine).toBeNull();
    expect(state.nextLine?.text).toBe('Canta no bar');
  });

  it('calcula fillRatio contínuo da palavra ativa e status past/upcoming', () => {
    const state = computeKaraokeState(sampleDoc, 5_300);
    expect(state.activeBreak).toBeNull();
    expect(state.activeLine?.index).toBe(0);
    expect(state.nextLine?.index).toBe(1);

    const words = state.activeLine?.words ?? [];
    expect(words[0]?.status).toBe('past');
    expect(words[0]?.fillRatio).toBe(1);

    expect(words[1]?.status).toBe('active');
    expect(words[1]?.fillRatio).toBeCloseTo(0.5, 4);

    expect(words[2]?.status).toBe('upcoming');
    expect(words[2]?.fillRatio).toBe(0);
  });

  it('mantém a última linha visível ao final da música', () => {
    const state = computeKaraokeState(sampleDoc, 19_000);
    expect(state.activeLine?.index).toBe(1);
    expect(state.nextLine).toBeNull();
    expect(state.progressRatio).toBeCloseTo(0.95, 4);
  });
});
