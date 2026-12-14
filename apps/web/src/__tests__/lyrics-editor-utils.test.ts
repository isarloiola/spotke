import { describe, expect, it } from 'vitest';
import { lyricsDocumentSchema } from '@spotke/shared';
import {
  formatTimecode,
  insertMultipleVerses,
  insertVerseAfter,
  insertVerseAtTime,
  parseTimecode,
  recomputeInstrumentalBreaks,
  removeVerseAt,
  stampVerseEnd,
  stampVerseStart,
  updateVerseTiming,
} from '../lib/lyrics-editor-utils';
import { sanitizeObjectKey } from '../lib/local-media-storage';

function makeSampleLyrics() {
  return lyricsDocumentSchema.parse({
    schemaVersion: 1,
    trackId: '11111111-1111-4111-8111-111111111101',
    language: 'pt-BR',
    durationMs: 60_000,
    instrumentalBreaks: [],
    lines: [
      {
        index: 0,
        section: 'verso-1',
        startMs: 3_000,
        endMs: 8_000,
        text: 'Primeiro verso da música',
        words: [
          { text: 'Primeiro', t0: 3_000, t1: 4_000 },
          { text: 'verso', t0: 4_001, t1: 5_000 },
          { text: 'da', t0: 5_001, t1: 6_000 },
          { text: 'música', t0: 6_001, t1: 8_000 },
        ],
      },
      {
        index: 1,
        section: 'verso-1',
        startMs: 9_000,
        endMs: 14_000,
        text: 'Segundo verso na sequência',
        words: [
          { text: 'Segundo', t0: 9_000, t1: 10_500 },
          { text: 'verso', t0: 10_501, t1: 11_500 },
          { text: 'na', t0: 11_501, t1: 12_500 },
          { text: 'sequência', t0: 12_501, t1: 14_000 },
        ],
      },
    ],
  });
}

describe('lyrics-editor-utils e local-media-storage', () => {
  it('formata e converte timecodes mm:ss.d e segundos corretamente', () => {
    expect(formatTimecode(0)).toBe('00:00.0');
    expect(formatTimecode(84_500)).toBe('01:24.5');
    expect(parseTimecode('01:24.5')).toBe(84_500);
    expect(parseTimecode('02:10')).toBe(130_000);
    expect(parseTimecode('12.3')).toBe(12_300);
    expect(parseTimecode('99:99')).toBeNull();
    expect(parseTimecode('abc')).toBeNull();
  });

  it('atualiza inicio, fim e texto mantendo documento valido e gerando pausas instrumentais', () => {
    const initial = makeSampleLyrics();
    const updated = updateVerseTiming(initial, 1, {
      startMs: 16_000,
      endMs: 22_500,
      text: 'Segundo verso editado agora',
    });

    expect(lyricsDocumentSchema.safeParse(updated).success).toBe(true);
    expect(updated.lines[1]?.startMs).toBe(16_000);
    expect(updated.lines[1]?.endMs).toBe(22_500);
    expect(updated.lines[1]?.words.map((w) => w.text)).toEqual([
      'Segundo',
      'verso',
      'editado',
      'agora',
    ]);

    const breaks = recomputeInstrumentalBreaks(updated.lines, updated.durationMs);
    expect(breaks).toHaveLength(2); // intro 0..3000 + pausa 8000..16000
    expect(breaks[0]).toEqual({ startMs: 0, endMs: 3_000, showCountdown: true });
    expect(breaks[1]).toEqual({ startMs: 8_000, endMs: 16_000, showCountdown: true });
  });

  it('marca inicio e fim ao vivo (tap-to-sync), insere e remove versos sem perder validade', () => {
    const initial = makeSampleLyrics();
    const stampedStart = stampVerseStart(initial, 1, 12_250);
    expect(stampedStart.lines[1]?.startMs).toBe(12_250);

    const stampedEnd = stampVerseEnd(stampedStart, 1, 19_000);
    expect(stampedEnd.lines[1]?.endMs).toBe(19_000);

    const withInserted = insertVerseAfter(stampedEnd, 1);
    expect(withInserted.lines).toHaveLength(3);
    expect(lyricsDocumentSchema.safeParse(withInserted).success).toBe(true);

    const afterRemove = removeVerseAt(withInserted, 1);
    expect(afterRemove.lines).toHaveLength(2);
    expect(lyricsDocumentSchema.safeParse(afterRemove).success).toBe(true);
  });

  it('preserva os timestamps palavra por palavra dos outros versos ao editar texto e mantém tempos com mesma contagem de palavras', () => {
    const initial = lyricsDocumentSchema.parse({
      schemaVersion: 1,
      trackId: '11111111-1111-4111-8111-111111111101',
      language: 'pt-BR',
      durationMs: 60_000,
      instrumentalBreaks: [],
      lines: [
        {
          index: 0,
          section: 'verso-1',
          startMs: 1_000,
          endMs: 6_000,
          text: 'Juro a forte voz',
          words: [
            { text: 'Juro', t0: 1_000, t1: 1_400 },
            { text: 'a', t0: 1_450, t1: 1_650 },
            { text: 'forte', t0: 3_200, t1: 4_100 },
            { text: 'voz', t0: 4_200, t1: 6_000 },
          ],
        },
        {
          index: 1,
          section: 'verso-1',
          startMs: 7_000,
          endMs: 12_000,
          text: 'Outro verso aqui',
          words: [
            { text: 'Outro', t0: 7_000, t1: 7_350 },
            { text: 'verso', t0: 8_900, t1: 9_600 },
            { text: 'aqui', t0: 11_100, t1: 12_000 },
          ],
        },
      ],
    });

    // Mesma contagem de palavras no verso 0 -> preserva timestamps Whisper tanto no 0 quanto no 1
    const sameCountEdit = updateVerseTiming(initial, 0, { text: 'Chuva bem forte é' });
    expect(sameCountEdit.lines[0]?.words).toEqual([
      { text: 'Chuva', t0: 1_000, t1: 1_400 },
      { text: 'bem', t0: 1_450, t1: 1_650 },
      { text: 'forte', t0: 3_200, t1: 4_100 },
      { text: 'é', t0: 4_200, t1: 6_000 },
    ]);
    expect(sameCountEdit.lines[1]?.words).toEqual(initial.lines[1]?.words);

    // Contagem diferente no verso 0 -> redistribui só o verso 0, deixando verso 1 intacto
    const diffCountEdit = updateVerseTiming(sameCountEdit, 0, { text: 'Chuva forte é Você agora' });
    expect(diffCountEdit.lines[0]?.words).toHaveLength(5);
    expect(diffCountEdit.lines[1]?.words).toEqual(initial.lines[1]?.words);
  });

  it('insere versos em timestamp exato e por lote preservando tempos dos versos originais', () => {
    const initial = lyricsDocumentSchema.parse({
      schemaVersion: 1,
      trackId: '11111111-1111-4111-8111-111111111101',
      language: 'pt-BR',
      durationMs: 180_000,
      instrumentalBreaks: [],
      lines: [
        {
          index: 0,
          section: 'verso-1',
          startMs: 136_000,
          endMs: 138_600,
          text: 'É tudo sobre Você',
          words: [
            { text: 'É', t0: 136_000, t1: 136_200 },
            { text: 'tudo', t0: 136_250, t1: 136_900 },
            { text: 'sobre', t0: 137_000, t1: 137_700 },
            { text: 'Você', t0: 137_800, t1: 138_600 },
          ],
        },
        {
          index: 1,
          section: 'verso-2',
          startMs: 167_200,
          endMs: 170_100,
          text: 'Me tira o medo',
          words: [
            { text: 'Me', t0: 167_200, t1: 167_600 },
            { text: 'tira', t0: 167_700, t1: 168_400 },
            { text: 'o', t0: 168_500, t1: 168_700 },
            { text: 'medo', t0: 168_800, t1: 170_100 },
          ],
        },
      ],
    });

    const afterSingle = insertVerseAtTime(initial, 141_000, 144_200, 'E eu também vou subir');
    expect(afterSingle.insertedIndex).toBe(1);
    expect(afterSingle.doc.lines).toHaveLength(3);
    expect(afterSingle.doc.lines[1]?.startMs).toBe(141_000);
    expect(afterSingle.doc.lines[1]?.endMs).toBe(144_200);
    // Versos originais #0 e #2 mantêm timestamps Whisper idênticos
    expect(afterSingle.doc.lines[0]?.words).toEqual(initial.lines[0]?.words);
    expect(afterSingle.doc.lines[2]?.words).toEqual(initial.lines[1]?.words);

    const afterAfterOpt = insertVerseAfter(afterSingle.doc, 1, {
      startMs: 145_000,
      text: 'Mais perto do monte',
    });
    expect(afterAfterOpt.lines[2]?.startMs).toBe(145_000);
    expect(afterAfterOpt.lines[2]?.text).toBe('Mais perto do monte');

    const batch = insertMultipleVerses(initial, [
      { startMs: 141_000, endMs: 143_900, text: 'E eu também vou subir' },
      { startMs: 144_200, endMs: 149_100, text: 'Mais perto do monte' },
    ]);
    expect(batch.lines).toHaveLength(4);
    expect(batch.lines[0]?.words).toEqual(initial.lines[0]?.words);
    expect(batch.lines[3]?.words).toEqual(initial.lines[1]?.words);
  });

  it('sanitiza object keys e bloqueia path traversal', () => {
    expect(sanitizeObjectKey('/tracks/abc/instrumental.m4a')).toBe(
      'tracks/abc/instrumental.m4a',
    );
    expect(() => sanitizeObjectKey('../segredo.wav')).toThrow();
    expect(() => sanitizeObjectKey('tracks/../../windows/system32')).toThrow();
  });
});
