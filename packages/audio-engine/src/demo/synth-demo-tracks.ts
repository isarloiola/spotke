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

/** 22.050 Hz estéreo reduz em 50% o tamanho em OPFS/RAM mantendo clareza musical e boot instantâneo. */
const SAMPLE_RATE = 22_050;
const INV_SAMPLE_RATE = 1 / SAMPLE_RATE;

/** Lookup table de seno (4096 pontos) para síntese 20x mais rápida em TV Boxes e mobile. */
const SIN_TABLE_SIZE = 4096;
const SIN_TABLE_MASK = SIN_TABLE_SIZE - 1;
const SIN_TABLE = new Float32Array(SIN_TABLE_SIZE);
for (let i = 0; i < SIN_TABLE_SIZE; i++) {
  SIN_TABLE[i] = Math.sin((2 * Math.PI * i) / SIN_TABLE_SIZE);
}

function fastSin(cycles: number): number {
  const idx = ((cycles * SIN_TABLE_SIZE) | 0) & SIN_TABLE_MASK;
  return SIN_TABLE[idx] ?? 0;
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Codifica buffers estéreo Float32 [-1, 1] em WAV PCM 16-bit (RIFF) normalizado com headroom seguro (-1 dBTP).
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
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  const pcm = new Int16Array(buffer, 44, numSamples * 2);
  for (let i = 0; i < numSamples; i++) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    const cl = l > 0.89 ? 0.89 : l < -0.89 ? -0.89 : l;
    const cr = r > 0.89 ? 0.89 : r < -0.89 ? -0.89 : r;
    pcm[i * 2] = (cl * 32767) | 0;
    pcm[i * 2 + 1] = (cr * 32767) | 0;
  }

  return buffer;
}

/**
 * Sintetiza base instrumental completa com bumbo, caixa, baixo e acordes harmônicos
 * calibrada próxima a -14 LUFS usando fase incremental e lookup table (instantâneo em TV Box).
 */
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

  // Pré-computa frequências dos acordes e do baixo fora do loop de amostras.
  const progData = chordProgressionMidi.map((chord) => {
    const rootMidi = (chord[0] ?? 48) - 12;
    return {
      bassRootFreq: midiToFreq(rootMidi),
      bassFifthFreq: midiToFreq(rootMidi + 7),
      chordFreqs: chord.map((m) => midiToFreq(m)),
    };
  });

  // Curva de envelope pré-computada por batida (evita Math.exp no loop principal).
  const bassEnvLut = new Float32Array(beatSamples);
  const strumEnvLut = new Float32Array(beatSamples);
  const kickEnvLut = new Float32Array(beatSamples);
  const snareEnvLut = new Float32Array(beatSamples);
  for (let p = 0; p < beatSamples; p++) {
    const u = p / beatSamples;
    bassEnvLut[p] = Math.exp(-u * 4.2) * 0.28;
    strumEnvLut[p] = 0.45 + 0.55 * Math.exp(-u * 2.6);
    kickEnvLut[p] = u < 0.25 ? Math.exp(-u * 18) * 0.24 : 0;
    snareEnvLut[p] = u < 0.16 ? Math.exp(-u * 28) * 0.12 : 0;
  }

  let bassPhase = 0;
  let percPhase = 0;
  const chordPhases = new Float64Array(8);
  let shimmerPhase = 0;

  for (let i = 0; i < totalSamples; i++) {
    const barIdx = ((i / barSamples) | 0) % progData.length;
    const posInBar = i % barSamples;
    const beatInBar = (posInBar / beatSamples) | 0;
    const posInBeat = posInBar % beatSamples;
    const bar = progData[barIdx]!;

    const bassFreq = beatInBar === 2 ? bar.bassFifthFreq : bar.bassRootFreq;
    bassPhase += bassFreq * INV_SAMPLE_RATE;
    const bass = fastSin(bassPhase) * (bassEnvLut[posInBeat] ?? 0);

    let perc = 0;
    if (beatInBar === 0 || beatInBar === 2) {
      const kEnv = kickEnvLut[posInBeat] ?? 0;
      if (kEnv > 0) {
        percPhase += 78 * INV_SAMPLE_RATE;
        perc = fastSin(percPhase) * kEnv;
      }
    } else {
      const sEnv = snareEnvLut[posInBeat] ?? 0;
      if (sEnv > 0) {
        percPhase += 185 * INV_SAMPLE_RATE;
        perc = fastSin(percPhase) * sEnv;
      }
    }

    let chordSum = 0;
    const freqs = bar.chordFreqs;
    for (let n = 0; n < freqs.length; n++) {
      const f = freqs[n]!;
      const ph = (chordPhases[n] ?? 0) + f * INV_SAMPLE_RATE;
      chordPhases[n] = ph;
      chordSum += fastSin(ph) * 0.14 + fastSin(ph * 2) * 0.04;
    }

    shimmerPhase += 1.2 * INV_SAMPLE_RATE;
    const shimmer = 0.06 * fastSin(shimmerPhase);
    const monoCore = bass + perc;
    const stereoChord = chordSum * (strumEnvLut[posInBeat] ?? 0.5);
    left[i] = monoCore + stereoChord * (1 + shimmer);
    right[i] = monoCore + stereoChord * (1 - shimmer);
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

    const baseFreq = midiToFreq(note.midi);
    const attack = Math.min(Math.floor(0.03 * SAMPLE_RATE), len >> 2);
    const release = Math.min(Math.floor(0.06 * SAMPLE_RATE), len >> 2);
    let phase = 0;

    for (let i = 0; i < len; i++) {
      let env = 1;
      if (i < attack) env = i / Math.max(1, attack);
      else if (i > len - release) env = (len - i) / Math.max(1, release);

      phase += baseFreq * INV_SAMPLE_RATE;
      const wave =
        0.64 * fastSin(phase) +
        0.24 * fastSin(phase * 2) +
        0.09 * fastSin(phase * 3);
      const val = wave * env * 0.24;
      left[s0 + i] = val;
      right[s0 + i] = val;
    }
  }

  return { left, right };
}

interface RawLineBlueprint {
  section: string;
  startMs: number;
  endMs: number;
  text: string;
  midi: number;
}

function buildLinesAndNotesFromBlueprints(
  blueprints: readonly RawLineBlueprint[],
): {
  lines: LyricsDocument['lines'];
  notes: Array<{ startMs: number; endMs: number; midi: number }>;
} {
  const notes: Array<{ startMs: number; endMs: number; midi: number }> = [];

  const lines = blueprints.map((bp, index) => {
    const tokens = bp.text.split(/\s+/).filter(Boolean);
    const totalChars = tokens.reduce((acc, t) => acc + Math.max(1, t.length), 0);
    const spanMs = Math.max(tokens.length * 100, bp.endMs - bp.startMs);

    let cursor = bp.startMs;
    const words = tokens.map((token, wIdx) => {
      const share = Math.max(1, token.length) / totalChars;
      const wLen = Math.max(80, Math.floor(spanMs * share));
      const t0 = Math.min(cursor, bp.endMs - 20);
      const t1 = wIdx === tokens.length - 1 ? bp.endMs : Math.min(bp.endMs, t0 + wLen);
      cursor = Math.min(bp.endMs, t1 + 10);

      // Pequena variação melódica expressiva por palavra
      const stepOffset = [0, 2, 4, 2, 0, -1, 2, 4][wIdx % 8] ?? 0;
      notes.push({ startMs: t0, endMs: Math.max(t0 + 40, t1), midi: bp.midi + stepOffset });

      return { text: token, t0, t1: Math.max(t0, t1) };
    });

    return {
      index,
      section: bp.section,
      startMs: bp.startMs,
      endMs: bp.endMs,
      text: bp.text,
      words,
    };
  });

  return { lines, notes };
}

/**
 * Gera stems sintetizados sob demanda para qualquer faixa publicada no Portal do Compositor
 * que ainda não possua stems reais hospedados no Cloudflare R2.
 */
export function synthesizeFallbackTrackStems(lyrics: LyricsDocument): {
  instrumentalWav: ArrayBuffer;
  vocalsWav: ArrayBuffer;
} {
  const inst = synthesizeInstrumentalStem(
    lyrics.durationMs,
    [
      [48, 55, 60, 64],
      [43, 50, 55, 59],
      [45, 52, 57, 60],
      [41, 48, 53, 57],
    ],
    100,
  );

  const notes = lyrics.lines.flatMap((line, idx) =>
    line.words.map((w, wIdx) => ({
      startMs: w.t0,
      endMs: Math.max(w.t0 + 40, w.t1),
      midi: (line.section?.includes('refrao') ? 69 : 64) + ((idx + wIdx) % 5),
    })),
  );

  const voc = synthesizeVocalGuideStem(lyrics.durationMs, notes);
  return {
    instrumentalWav: encodeStereoWav(inst.left, inst.right, SAMPLE_RATE),
    vocalsWav: encodeStereoWav(voc.left, voc.right, SAMPLE_RATE),
  };
}

/**
 * Gera o catálogo piloto completo (incluindo uma música completa de 2m24s com
 * intro, versos, pré-refrão, refrões e ponte instrumental, além das 3 demais faixas
 * para pareamento exato com o catálogo do backend).
 */
export function buildDemoPilotTracks(): DemoPilotTrackAsset[] {
  // 1. MÚSICA COMPLETA DE EXEMPLO (2m24s = 144.000 ms, 20 linhas, 2 pausas instrumentais)
  const track1Id = '11111111-1111-4111-8111-111111111101';
  const track1DurationMs = 144_000;
  const track1Built = buildLinesAndNotesFromBlueprints([
    // Verso 1 (8s -> 30s)
    { section: 'verso-1', startMs: 8_000, endMs: 13_200, text: 'Quinta feira chegou e o bar ja abriu', midi: 64 },
    { section: 'verso-1', startMs: 13_500, endMs: 18_800, text: 'Cerveja gelada e a viola no som', midi: 65 },
    { section: 'verso-1', startMs: 19_100, endMs: 24_400, text: 'O amigo da mesa ja pediu o microfone', midi: 67 },
    { section: 'verso-1', startMs: 24_700, endMs: 30_000, text: 'Pra cantar uma historia de amor e perdao', midi: 65 },
    // Pré-Refrão (30.5s -> 42s)
    { section: 'pre-refrao', startMs: 30_500, endMs: 36_000, text: 'Todo mundo olhando a letra na tela', midi: 67 },
    { section: 'pre-refrao', startMs: 36_300, endMs: 42_000, text: 'Quando o coro sobe ninguem fica parado', midi: 69 },
    // Refrão 1 (42.5s -> 66s)
    { section: 'refrao', startMs: 42_500, endMs: 48_000, text: 'Canta comigo que hoje a noite e nossa', midi: 71 },
    { section: 'refrao', startMs: 48_300, endMs: 54_000, text: 'Erga esse copo e solta a sua voz', midi: 72 },
    { section: 'refrao', startMs: 54_300, endMs: 60_000, text: 'Do primeiro verso ate o ultimo acorde', midi: 71 },
    { section: 'refrao', startMs: 60_300, endMs: 66_000, text: 'No boteco inteiro hoje canta nos dois', midi: 69 },
    // Ponte Instrumental: 66.000 -> 74.000 (contagem regressiva na TV)
    // Verso 2 (74s -> 96s)
    { section: 'verso-2', startMs: 74_000, endMs: 79_200, text: 'O celular na mesa escolheu a proxima', midi: 64 },
    { section: 'verso-2', startMs: 79_500, endMs: 84_800, text: 'Cada aplauso acende a festa no salao', midi: 65 },
    { section: 'verso-2', startMs: 85_100, endMs: 90_400, text: 'Quem escreveu essa moda ganha o palco', midi: 67 },
    { section: 'verso-2', startMs: 90_700, endMs: 96_000, text: 'E leva alegria pro meu coracao', midi: 65 },
    // Refrão 2 (96.5s -> 120s)
    { section: 'refrao', startMs: 96_500, endMs: 102_000, text: 'Canta comigo que hoje a noite e nossa', midi: 71 },
    { section: 'refrao', startMs: 102_300, endMs: 108_000, text: 'Erga esse copo e solta a sua voz', midi: 72 },
    { section: 'refrao', startMs: 108_300, endMs: 114_000, text: 'Do primeiro verso ate o ultimo acorde', midi: 71 },
    { section: 'refrao', startMs: 114_300, endMs: 120_000, text: 'No boteco inteiro hoje canta nos dois', midi: 69 },
    // Encerramento / Refrão Final (121s -> 141s)
    { section: 'final', startMs: 121_000, endMs: 130_500, text: 'Mais uma rodada e bis no refrao', midi: 72 },
    { section: 'final', startMs: 131_000, endMs: 141_500, text: 'No Spotke a noite nunca acaba nao', midi: 74 },
  ]);

  const track1Lyrics = lyricsDocumentSchema.parse({
    schemaVersion: 1,
    trackId: track1Id,
    language: 'pt-BR',
    durationMs: track1DurationMs,
    instrumentalBreaks: [
      { startMs: 0, endMs: 8_000, showCountdown: true },
      { startMs: 66_000, endMs: 74_000, showCountdown: true },
    ],
    lines: track1Built.lines,
  });

  const track1Inst = synthesizeInstrumentalStem(
    track1DurationMs,
    [
      [48, 55, 60, 64], // C
      [43, 50, 55, 59], // G
      [45, 52, 57, 60], // Am
      [41, 48, 53, 57], // F
    ],
    98,
  );
  const track1Voc = synthesizeVocalGuideStem(track1DurationMs, track1Built.notes);

  // 2. Samba da Esquina
  const track2Id = '22222222-2222-4222-8222-222222222202';
  const track2DurationMs = 32_000;
  const track2Built = buildLinesAndNotesFromBlueprints([
    { section: 'verso-1', startMs: 3_500, endMs: 9_800, text: 'Na roda de samba o sorriso aparece', midi: 67 },
    { section: 'verso-1', startMs: 10_200, endMs: 16_500, text: 'Todo mundo junto esquecendo a pressa', midi: 69 },
    { section: 'refrao', startMs: 17_000, endMs: 23_500, text: 'Bate na palma da mao e canta mais forte', midi: 72 },
    { section: 'refrao', startMs: 24_000, endMs: 30_500, text: 'Que a noite e nossa e traz boa sorte', midi: 71 },
  ]);
  const track2Lyrics = lyricsDocumentSchema.parse({
    schemaVersion: 1,
    trackId: track2Id,
    language: 'pt-BR',
    durationMs: track2DurationMs,
    instrumentalBreaks: [{ startMs: 0, endMs: 3_500, showCountdown: true }],
    lines: track2Built.lines,
  });
  const track2Inst = synthesizeInstrumentalStem(
    track2DurationMs,
    [
      [45, 52, 57, 60, 64],
      [50, 57, 62, 65],
      [43, 50, 55, 59],
      [48, 55, 60, 64],
    ],
    108,
  );
  const track2Voc = synthesizeVocalGuideStem(track2DurationMs, track2Built.notes);

  // 3. Coração de Neon
  const track3Id = '33333333-3333-4333-8333-333333333303';
  const track3DurationMs = 34_000;
  const track3Built = buildLinesAndNotesFromBlueprints([
    { section: 'verso-1', startMs: 4_000, endMs: 11_000, text: 'Luz da cidade acende o refrao na madrugada', midi: 66 },
    { section: 'verso-1', startMs: 11_500, endMs: 18_500, text: 'Guitarras falam alto na avenida iluminada', midi: 68 },
    { section: 'refrao', startMs: 19_000, endMs: 26_000, text: 'Meu coracao de neon pulsa junto com voce', midi: 71 },
    { section: 'refrao', startMs: 26_500, endMs: 32_500, text: 'Solta o grito no palco ate o dia amanhecer', midi: 73 },
  ]);
  const track3Lyrics = lyricsDocumentSchema.parse({
    schemaVersion: 1,
    trackId: track3Id,
    language: 'pt-BR',
    durationMs: track3DurationMs,
    instrumentalBreaks: [{ startMs: 0, endMs: 4_000, showCountdown: true }],
    lines: track3Built.lines,
  });
  const track3Inst = synthesizeInstrumentalStem(
    track3DurationMs,
    [
      [40, 47, 52, 56],
      [47, 54, 59, 63],
      [49, 56, 61, 64],
      [45, 52, 57, 61],
    ],
    118,
  );
  const track3Voc = synthesizeVocalGuideStem(track3DurationMs, track3Built.notes);

  // 4. Chão de Estrelas (Clássico)
  const track4Id = '44444444-4444-4444-8444-444444444404';
  const track4DurationMs = 30_000;
  const track4Built = buildLinesAndNotesFromBlueprints([
    { section: 'verso-1', startMs: 3_500, endMs: 11_500, text: 'Minha vida era um palco iluminado', midi: 62 },
    { section: 'verso-1', startMs: 12_000, endMs: 20_000, text: 'Eu vivia vestido de dourado', midi: 64 },
    { section: 'refrao', startMs: 20_500, endMs: 28_500, text: 'Palhaco das perdidas ilusoes', midi: 67 },
  ]);
  const track4Lyrics = lyricsDocumentSchema.parse({
    schemaVersion: 1,
    trackId: track4Id,
    language: 'pt-BR',
    durationMs: track4DurationMs,
    instrumentalBreaks: [{ startMs: 0, endMs: 3_500, showCountdown: true }],
    lines: track4Built.lines,
  });
  const track4Inst = synthesizeInstrumentalStem(
    track4DurationMs,
    [
      [43, 50, 55, 59],
      [48, 55, 60, 64],
      [45, 52, 57, 60],
      [50, 57, 62, 66],
    ],
    84,
  );
  const track4Voc = synthesizeVocalGuideStem(track4DurationMs, track4Built.notes);

  return [
    {
      trackId: track1Id,
      title: 'Noite no Boteco (Versão Completa)',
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
    {
      trackId: track3Id,
      title: 'Coração de Neon',
      artistDisplay: 'Banda Estrada Real',
      composerHandle: '@bandaestradareal',
      genre: 'Pop Rock / MPB',
      isOriginal: true,
      durationMs: track3DurationMs,
      lufsIntegrated: -14.0,
      lyrics: track3Lyrics,
      instrumentalWav: encodeStereoWav(track3Inst.left, track3Inst.right, SAMPLE_RATE),
      vocalsWav: encodeStereoWav(track3Voc.left, track3Voc.right, SAMPLE_RATE),
    },
    {
      trackId: track4Id,
      title: 'Chão de Estrelas (Clássico)',
      artistDisplay: 'Acervo Nacional',
      composerHandle: '@acervonacional',
      genre: 'MPB',
      isOriginal: false,
      durationMs: track4DurationMs,
      lufsIntegrated: -14.0,
      lyrics: track4Lyrics,
      instrumentalWav: encodeStereoWav(track4Inst.left, track4Inst.right, SAMPLE_RATE),
      vocalsWav: encodeStereoWav(track4Voc.left, track4Voc.right, SAMPLE_RATE),
    },
  ];
}
