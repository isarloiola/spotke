import { lyricsDocumentSchema, type LyricsDocument } from '@spotke/shared';

export interface DemoPilotTrackAsset {
  trackId: string;
  title: string;
  artistDisplay: string;
  composerHandle: string;
  genre: string;
  isOriginal: boolean;
  durationMs: number;
  lufsIntegrated: number;
  lyrics: LyricsDocument;
  instrumentalWav: ArrayBuffer;
  vocalsWav: ArrayBuffer;
}

const SAMPLE_RATE = 44_100;

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Codifica buffers estéreo Float32 [-1, 1] em WAV PCM 16-bit (RIFF) para cache offline no OPFS.
 */
function encodeStereoWav(left: Float32Array, right: Float32Array, sampleRate: number): ArrayBuffer {
  const numSamples = left.length;
  const dataBytes = numSamples * 4;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size PCM
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // Estéreo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i] ?? 0));
    const r = Math.max(-1, Math.min(1, right[i] ?? 0));
    view.setInt16(offset, Math.round(l * 32767), true);
    view.setInt16(offset + 2, Math.round(r * 32767), true);
    offset += 4;
  }

  return buffer;
}

function synthesizeInstrumentalStem(
  durationMs: number,
  chordProgressionMidi: readonly (readonly number[])[],
  bpm: number,
): { left: Float32Array; right: Float32Array } {
  const totalSamples = Math.floor((durationMs / 1000) * SAMPLE_RATE);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const beatSamples = Math.floor((60 / bpm) * SAMPLE_RATE);
  const barSamples = beatSamples * 4;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const barIdx = Math.floor(i / barSamples) % chordProgressionMidi.length;
    const chord = chordProgressionMidi[barIdx] ?? [48, 52, 55];
    const posInBeat = (i % beatSamples) / beatSamples;

    // Envelope percussivo suave de violão/baixo por batida
    const env = Math.exp(-posInBeat * 3.5);
    let harmonic = 0;
    for (let n = 0; n < chord.length; n++) {
      const f = midiToFreq(chord[n] ?? 60);
      harmonic += Math.sin(2 * Math.PI * f * t) * (n === 0 ? 0.45 : 0.25);
    }

    // Estéreo sutil (efeito coro entre L e R)
    const shimmer = 0.04 * Math.sin(2 * Math.PI * 1.5 * t);
    const val = harmonic * env * 0.22;
    left[i] = val * (1 + shimmer);
    right[i] = val * (1 - shimmer);
  }

  return { left, right };
}

function synthesizeVocalGuideStem(
  durationMs: number,
  notes: readonly { startMs: number; endMs: number; midi: number }[],
): { left: Float32Array; right: Float32Array } {
  const totalSamples = Math.floor((durationMs / 1000) * SAMPLE_RATE);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  for (const note of notes) {
    const s0 = Math.max(0, Math.floor((note.startMs / 1000) * SAMPLE_RATE));
    const s1 = Math.min(totalSamples, Math.floor((note.endMs / 1000) * SAMPLE_RATE));
    const len = s1 - s0;
    if (len <= 0) continue;

    const freq = midiToFreq(note.midi);
    const attack = Math.min(Math.floor(0.025 * SAMPLE_RATE), len >> 2);
    const release = Math.min(Math.floor(0.05 * SAMPLE_RATE), len >> 2);

    for (let i = 0; i < len; i++) {
      const t = (s0 + i) / SAMPLE_RATE;
      let env = 1;
      if (i < attack) env = i / Math.max(1, attack);
      else if (i > len - release) env = (len - i) / Math.max(1, release);

      // Timbre vocal-guia quente (fundamental + 2º/3º harmônicos leves)
      const wave =
        0.65 * Math.sin(2 * Math.PI * freq * t) +
        0.22 * Math.sin(2 * Math.PI * freq * 2 * t) +
        0.08 * Math.sin(2 * Math.PI * freq * 3 * t);
      const val = wave * env * 0.2;
      left[s0 + i] = val;
      right[s0 + i] = val;
    }
  }

  return { left, right };
}

/**
 * Gera 2 faixas piloto brasileiras completas (com stems separados + letra sincronizada
 * palavra por palavra) para uso offline imediato na Sprint 1 e nas noites piloto da Fase 0.
 */
export function buildDemoPilotTracks(): DemoPilotTrackAsset[] {
  const track1Id = '11111111-1111-4111-8111-111111111101';
  const track1DurationMs = 24_000;
  const track1Lyrics = lyricsDocumentSchema.parse({
    schemaVersion: 1,
    trackId: track1Id,
    language: 'pt-BR',
    durationMs: track1DurationMs,
    instrumentalBreaks: [{ startMs: 0, endMs: 4_000, showCountdown: true }],
    lines: [
      {
        index: 0,
        section: 'verso-1',
        startMs: 4_000,
        endMs: 8_800,
        text: 'Quinta feira no boteco o copo cheio',
        words: [
          { text: 'Quinta', t0: 4_000, t1: 4_650 },
          { text: 'feira', t0: 4_660, t1: 5_200 },
          { text: 'no', t0: 5_210, t1: 5_550 },
          { text: 'boteco', t0: 5_560, t1: 6_450 },
          { text: 'o', t0: 6_460, t1: 6_800 },
          { text: 'copo', t0: 6_810, t1: 7_600 },
          { text: 'cheio', t0: 7_610, t1: 8_800 },
        ],
      },
      {
        index: 1,
        section: 'verso-1',
        startMs: 9_200,
        endMs: 14_000,
        text: 'Puxa o mic na mesa e solta o modao',
        words: [
          { text: 'Puxa', t0: 9_200, t1: 9_800 },
          { text: 'o', t0: 9_810, t1: 10_100 },
          { text: 'mic', t0: 10_110, t1: 10_700 },
          { text: 'na', t0: 10_710, t1: 11_050 },
          { text: 'mesa', t0: 11_060, t1: 11_800 },
          { text: 'e', t0: 11_810, t1: 12_100 },
          { text: 'solta', t0: 12_110, t1: 12_800 },
          { text: 'o', t0: 12_810, t1: 13_100 },
          { text: 'modao', t0: 13_110, t1: 14_000 },
        ],
      },
      {
        index: 2,
        section: 'refrao',
        startMs: 14_500,
        endMs: 22_800,
        text: 'Canta comigo que hoje a noite e nossa',
        words: [
          { text: 'Canta', t0: 14_500, t1: 15_400 },
          { text: 'comigo', t0: 15_410, t1: 16_500 },
          { text: 'que', t0: 16_510, t1: 17_100 },
          { text: 'hoje', t0: 17_110, t1: 18_100 },
          { text: 'a', t0: 18_110, t1: 18_600 },
          { text: 'noite', t0: 18_610, t1: 19_900 },
          { text: 'e', t0: 19_910, t1: 20_500 },
          { text: 'nossa', t0: 20_510, t1: 22_800 },
        ],
      },
    ],
  });

  const track1Inst = synthesizeInstrumentalStem(
    track1DurationMs,
    [
      [48, 55, 60, 64], // C
      [43, 50, 55, 59], // G
      [45, 52, 57, 60], // Am
      [41, 48, 53, 57], // F
    ],
    96,
  );
  const track1Voc = synthesizeVocalGuideStem(track1DurationMs, [
    { startMs: 4_000, endMs: 5_200, midi: 64 },
    { startMs: 5_210, endMs: 6_450, midi: 67 },
    { startMs: 6_810, endMs: 8_800, midi: 69 },
    { startMs: 9_200, endMs: 10_700, midi: 67 },
    { startMs: 11_060, endMs: 12_800, midi: 65 },
    { startMs: 13_110, endMs: 14_000, midi: 64 },
    { startMs: 14_500, endMs: 16_500, midi: 72 },
    { startMs: 17_110, endMs: 19_900, midi: 71 },
    { startMs: 20_510, endMs: 22_800, midi: 67 },
  ]);

  const track2Id = '22222222-2222-4222-8222-222222222202';
  const track2DurationMs = 20_000;
  const track2Lyrics = lyricsDocumentSchema.parse({
    schemaVersion: 1,
    trackId: track2Id,
    language: 'pt-BR',
    durationMs: track2DurationMs,
    instrumentalBreaks: [{ startMs: 0, endMs: 3_200, showCountdown: true }],
    lines: [
      {
        index: 0,
        section: 'intro-voz',
        startMs: 3_200,
        endMs: 9_200,
        text: 'Na roda de samba o sorriso aparece',
        words: [
          { text: 'Na', t0: 3_200, t1: 3_700 },
          { text: 'roda', t0: 3_710, t1: 4_400 },
          { text: 'de', t0: 4_410, t1: 4_900 },
          { text: 'samba', t0: 4_910, t1: 5_800 },
          { text: 'o', t0: 5_810, t1: 6_200 },
          { text: 'sorriso', t0: 6_210, t1: 7_500 },
          { text: 'aparece', t0: 7_510, t1: 9_200 },
        ],
      },
      {
        index: 1,
        section: 'refrao',
        startMs: 9_800,
        endMs: 18_500,
        text: 'Bate na palma da mao e canta mais forte',
        words: [
          { text: 'Bate', t0: 9_800, t1: 10_600 },
          { text: 'na', t0: 10_610, t1: 11_100 },
          { text: 'palma', t0: 11_110, t1: 12_100 },
          { text: 'da', t0: 12_110, t1: 12_600 },
          { text: 'mao', t0: 12_610, t1: 13_600 },
          { text: 'e', t0: 13_610, t1: 14_100 },
          { text: 'canta', t0: 14_110, t1: 15_300 },
          { text: 'mais', t0: 15_310, t1: 16_500 },
          { text: 'forte', t0: 16_510, t1: 18_500 },
        ],
      },
    ],
  });

  const track2Inst = synthesizeInstrumentalStem(
    track2DurationMs,
    [
      [45, 52, 57, 60, 64], // Am7
      [50, 57, 62, 65], // Dm7
      [43, 50, 55, 59], // G7
      [48, 55, 60, 64], // C7M
    ],
    108,
  );
  const track2Voc = synthesizeVocalGuideStem(track2DurationMs, [
    { startMs: 3_200, endMs: 5_800, midi: 69 },
    { startMs: 6_210, endMs: 9_200, midi: 67 },
    { startMs: 9_800, endMs: 13_600, midi: 72 },
    { startMs: 14_110, endMs: 18_500, midi: 74 },
  ]);

  return [
    {
      trackId: track1Id,
      title: 'Noite no Boteco (Piloto)',
      artistDisplay: 'João da Viola',
      composerHandle: '@joaodaviola',
      genre: 'Sertanejo / Modão',
      isOriginal: true,
      durationMs: track1DurationMs,
      lufsIntegrated: -14.0,
      lyrics: track1Lyrics,
      instrumentalWav: encodeStereoWav(track1Inst.left, track1Inst.right, SAMPLE_RATE),
      vocalsWav: encodeStereoWav(track1Voc.left, track1Voc.right, SAMPLE_RATE),
    },
    {
      trackId: track2Id,
      title: 'Samba da Esquina (Piloto)',
      artistDisplay: 'Marina Ribeiro',
      composerHandle: '@marinaribeiro',
      genre: 'Pagode / Samba',
      isOriginal: true,
      durationMs: track2DurationMs,
      lufsIntegrated: -14.0,
      lyrics: track2Lyrics,
      instrumentalWav: encodeStereoWav(track2Inst.left, track2Inst.right, SAMPLE_RATE),
      vocalsWav: encodeStereoWav(track2Voc.left, track2Voc.right, SAMPLE_RATE),
    },
  ];
}
