import type { LyricLine, LyricsDocument } from '@spotke/shared';

export type KaraokeWordStatus = 'past' | 'active' | 'upcoming';

export interface ComputedKaraokeWord {
  text: string;
  t0: number;
  t1: number;
  status: KaraokeWordStatus;
  /** Progresso de preenchimento da palavra entre 0 e 1. */
  fillRatio: number;
}

export interface ComputedKaraokeLine {
  index: number;
  section?: string;
  text: string;
  startMs: number;
  endMs: number;
  words: ComputedKaraokeWord[];
}

export interface InstrumentalBreakState {
  startMs: number;
  endMs: number;
  remainingMs: number;
  countdownSeconds: number;
  progressRatio: number;
  showCountdown: boolean;
}

export interface KaraokeDisplayState {
  currentTimeMs: number;
  activeBreak: InstrumentalBreakState | null;
  activeLine: ComputedKaraokeLine | null;
  nextLine: ComputedKaraokeLine | null;
  progressRatio: number;
}

function mapLineWords(line: LyricLine, currentTimeMs: number): ComputedKaraokeLine {
  const words: ComputedKaraokeWord[] = line.words.map((w) => {
    if (currentTimeMs >= w.t1) {
      return { text: w.text, t0: w.t0, t1: w.t1, status: 'past', fillRatio: 1 };
    }
    if (currentTimeMs <= w.t0) {
      return { text: w.text, t0: w.t0, t1: w.t1, status: 'upcoming', fillRatio: 0 };
    }
    const span = Math.max(1, w.t1 - w.t0);
    const fillRatio = Math.max(0, Math.min(1, (currentTimeMs - w.t0) / span));
    return { text: w.text, t0: w.t0, t1: w.t1, status: 'active', fillRatio };
  });

  return {
    index: line.index,
    section: line.section,
    text: line.text,
    startMs: line.startMs,
    endMs: line.endMs,
    words,
  };
}

/**
 * Calcula de forma pura e determinística a linha ativa, a próxima linha,
 * o preenchimento progressivo de cada palavra e contagens regressivas de pausas instrumentais.
 */
export function computeKaraokeState(
  doc: LyricsDocument,
  currentTimeMs: number,
): KaraokeDisplayState {
  const clampedMs = Math.max(0, Math.min(doc.durationMs, currentTimeMs));

  const brk = doc.instrumentalBreaks.find(
    (b) => clampedMs >= b.startMs && clampedMs < b.endMs,
  );
  const activeBreak: InstrumentalBreakState | null = brk
    ? {
        startMs: brk.startMs,
        endMs: brk.endMs,
        remainingMs: brk.endMs - clampedMs,
        countdownSeconds: Math.max(1, Math.ceil((brk.endMs - clampedMs) / 1000)),
        progressRatio: Math.max(
          0,
          Math.min(1, (clampedMs - brk.startMs) / Math.max(1, brk.endMs - brk.startMs)),
        ),
        showCountdown: brk.showCountdown,
      }
    : null;

  let activeIndex = -1;
  let nextIndex = -1;

  for (let i = 0; i < doc.lines.length; i++) {
    const line = doc.lines[i];
    if (!line) continue;

    if (clampedMs >= line.startMs && clampedMs <= line.endMs) {
      activeIndex = i;
      nextIndex = i + 1 < doc.lines.length ? i + 1 : -1;
      break;
    }

    if (clampedMs < line.startMs) {
      // Entre linhas (ou antes da primeira linha): exibe a próxima linha chegando.
      if (i > 0 && !activeBreak) {
        const prev = doc.lines[i - 1];
        // Mantém brevemente a linha anterior visível apenas se faltam > 1.2s para a próxima.
        if (prev && line.startMs - clampedMs < 1200) {
          activeIndex = i;
          nextIndex = i + 1 < doc.lines.length ? i + 1 : -1;
        } else if (prev) {
          activeIndex = i - 1;
          nextIndex = i;
        }
      } else {
        nextIndex = i;
      }
      break;
    }
  }

  if (activeIndex === -1 && nextIndex === -1 && doc.lines.length > 0 && !activeBreak) {
    activeIndex = doc.lines.length - 1;
  }

  const activeRaw = activeIndex >= 0 ? doc.lines[activeIndex] : undefined;
  const nextRaw = nextIndex >= 0 ? doc.lines[nextIndex] : undefined;

  return {
    currentTimeMs: clampedMs,
    activeBreak,
    activeLine: activeRaw ? mapLineWords(activeRaw, clampedMs) : null,
    nextLine: nextRaw ? mapLineWords(nextRaw, clampedMs) : null,
    progressRatio: Math.max(0, Math.min(1, clampedMs / Math.max(1, doc.durationMs))),
  };
}
