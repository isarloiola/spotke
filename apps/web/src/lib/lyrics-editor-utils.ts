import type { InstrumentalBreak, LyricsDocument, LyricLine, LyricWord } from '@spotke/shared';

export function formatTimecode(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalTenths = Math.floor(safeMs / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

export function parseTimecode(raw: string): number | null {
  const clean = raw.trim().replace(',', '.');
  if (!clean) return null;

  // Formato mm:ss ou mm:ss.d ou mm:ss.cc
  const colonMatch = /^(\d{1,3}):(\d{1,2})(?:\.(\d{1,3}))?$/.exec(clean);
  if (colonMatch) {
    const mins = Number.parseInt(colonMatch[1] ?? '0', 10);
    const secs = Number.parseInt(colonMatch[2] ?? '0', 10);
    const fracRaw = colonMatch[3] ?? '';
    if (secs >= 60) return null;
    const fracMs = fracRaw
      ? Math.round(Number.parseFloat(`0.${fracRaw}`) * 1000)
      : 0;
    return (mins * 60 + secs) * 1000 + fracMs;
  }

  // Formato segundos puros (ex.: "84.5")
  if (/^\d+(?:\.\d{1,3})?$/.test(clean)) {
    const secVal = Number.parseFloat(clean);
    if (!Number.isFinite(secVal)) return null;
    return Math.round(secVal * 1000);
  }

  return null;
}

export function redistributeLineWords(
  text: string,
  startMs: number,
  endMs: number,
): LyricWord[] {
  const safeStart = Math.max(0, Math.round(startMs));
  const safeEnd = Math.max(safeStart + 10, Math.round(endMs));
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const wordsList = tokens.length > 0 ? tokens : ['...'];
  const totalChars = wordsList.reduce((acc, w) => acc + Math.max(1, w.length), 0);
  const span = Math.max(wordsList.length, safeEnd - safeStart);

  let cursor = safeStart;
  return wordsList.map((token, idx) => {
    const share = Math.max(1, token.length) / Math.max(1, totalChars);
    const len = Math.max(1, Math.floor(span * share));
    const t0 = Math.min(cursor, safeEnd - 1);
    const t1 = idx === wordsList.length - 1 ? safeEnd : Math.min(safeEnd, t0 + len);
    cursor = Math.min(safeEnd, t1 + 1);
    return {
      text: token,
      t0,
      t1: Math.max(t0, t1),
    };
  });
}

export function recomputeInstrumentalBreaks(
  lines: readonly LyricLine[],
  durationMs: number,
): InstrumentalBreak[] {
  if (lines.length === 0) return [];
  const breaks: InstrumentalBreak[] = [];

  const first = lines[0];
  if (first && first.startMs >= 2_000) {
    breaks.push({
      startMs: 0,
      endMs: first.startMs,
      showCountdown: true,
    });
  }

  for (let i = 0; i < lines.length - 1; i++) {
    const cur = lines[i];
    const next = lines[i + 1];
    if (!cur || !next) continue;
    if (next.startMs - cur.endMs >= 5_000 && next.startMs <= durationMs) {
      breaks.push({
        startMs: cur.endMs,
        endMs: next.startMs,
        showCountdown: true,
      });
    }
  }

  return breaks;
}

export function syncLineWords(line: LyricLine, prevLine?: LyricLine): LyricWord[] {
  const tokens = line.text
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (
    prevLine &&
    tokens.length > 0 &&
    prevLine.words.length === tokens.length
  ) {
    if (line.startMs === prevLine.startMs && line.endMs === prevLine.endMs) {
      return prevLine.words.map((w, idx) => ({
        text: tokens[idx]!,
        t0: w.t0,
        t1: w.t1,
      }));
    }

    const prevSpan = Math.max(1, prevLine.endMs - prevLine.startMs);
    const nextSpan = Math.max(tokens.length, line.endMs - line.startMs);
    let cursor = line.startMs;

    return prevLine.words.map((w, idx) => {
      const rel0 = (w.t0 - prevLine.startMs) / prevSpan;
      const rel1 = (w.t1 - prevLine.startMs) / prevSpan;
      const mapped0 = Math.round(line.startMs + rel0 * nextSpan);
      const mapped1 = Math.round(line.startMs + rel1 * nextSpan);
      const t0 = Math.max(cursor, Math.min(line.endMs, mapped0));
      const t1 = Math.max(t0, Math.min(line.endMs, mapped1));
      cursor = t0;
      return {
        text: tokens[idx]!,
        t0,
        t1,
      };
    });
  }

  return redistributeLineWords(line.text, line.startMs, line.endMs);
}

function normalizeSequentialLines(
  lines: LyricLine[],
  durationMs: number,
  originalSnapshot?: ReadonlyArray<LyricLine | undefined>,
): LyricLine[] {
  const MIN_LINE_MS = 150;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    line.index = i;
    line.startMs = Math.max(0, Math.min(durationMs - MIN_LINE_MS, Math.round(line.startMs)));
    line.endMs = Math.max(
      line.startMs + MIN_LINE_MS,
      Math.min(durationMs, Math.round(line.endMs)),
    );
    if (i > 0) {
      const prev = lines[i - 1]!;
      if (line.startMs < prev.endMs) {
        // Tenta encurtar o verso anterior se houver margem, senão empurra o atual
        if (prev.endMs - prev.startMs > MIN_LINE_MS + 40 && line.startMs >= prev.startMs + MIN_LINE_MS) {
          prev.endMs = Math.max(prev.startMs + MIN_LINE_MS, line.startMs - 20);
          prev.words = syncLineWords(prev, originalSnapshot?.[i - 1]);
        } else {
          line.startMs = Math.min(durationMs - MIN_LINE_MS, prev.endMs + 20);
          line.endMs = Math.max(line.startMs + MIN_LINE_MS, Math.min(durationMs, line.endMs));
        }
      }
    }
    line.words = syncLineWords(line, originalSnapshot?.[i]);
  }
  return lines;
}

export function updateVerseTiming(
  doc: LyricsDocument,
  lineIndex: number,
  patch: { startMs?: number; endMs?: number; text?: string },
): LyricsDocument {
  const cloned = structuredClone(doc);
  const line = cloned.lines[lineIndex];
  if (!line) return cloned;

  const MIN_SPAN = 150;
  const durationMs = cloned.durationMs;

  if (typeof patch.text === 'string') {
    line.text = patch.text;
  }

  if (typeof patch.startMs === 'number' && Number.isFinite(patch.startMs)) {
    const boundedStart = Math.max(0, Math.min(durationMs - MIN_SPAN, Math.round(patch.startMs)));
    line.startMs = boundedStart;
    if (line.endMs < boundedStart + MIN_SPAN) {
      line.endMs = Math.min(durationMs, boundedStart + MIN_SPAN);
    }
  }

  if (typeof patch.endMs === 'number' && Number.isFinite(patch.endMs)) {
    const boundedEnd = Math.min(durationMs, Math.max(line.startMs + MIN_SPAN, Math.round(patch.endMs)));
    line.endMs = boundedEnd;
  }

  // Se o novo inicio invadiu o verso anterior, ajusta o fim do anterior quando possível
  if (lineIndex > 0) {
    const prev = cloned.lines[lineIndex - 1];
    if (prev && line.startMs < prev.endMs) {
      if (line.startMs >= prev.startMs + MIN_SPAN) {
        prev.endMs = Math.max(prev.startMs + MIN_SPAN, line.startMs - 30);
      } else {
        line.startMs = prev.endMs;
        line.endMs = Math.max(line.startMs + MIN_SPAN, line.endMs);
      }
    }
  }

  // Se o novo fim invadiu o proximo verso, ajusta o inicio do proximo se houver espaco
  if (lineIndex + 1 < cloned.lines.length) {
    const next = cloned.lines[lineIndex + 1];
    if (next && line.endMs > next.startMs) {
      if (line.endMs + 30 + MIN_SPAN <= next.endMs) {
        next.startMs = line.endMs + 30;
      } else {
        line.endMs = Math.max(line.startMs + MIN_SPAN, next.startMs);
      }
    }
  }

  cloned.lines = normalizeSequentialLines(cloned.lines, durationMs, doc.lines);
  cloned.instrumentalBreaks = recomputeInstrumentalBreaks(cloned.lines, durationMs);
  return cloned;
}

export function stampVerseStart(
  doc: LyricsDocument,
  lineIndex: number,
  currentMs: number,
): LyricsDocument {
  const line = doc.lines[lineIndex];
  if (!line) return doc;
  const preservedSpan = Math.max(1_200, line.endMs - line.startMs);
  const clampedStart = Math.max(0, Math.min(doc.durationMs - 200, Math.round(currentMs)));
  const targetEnd = Math.min(doc.durationMs, clampedStart + preservedSpan);

  const cloned = structuredClone(doc);
  const target = cloned.lines[lineIndex]!;
  target.startMs = clampedStart;
  target.endMs = Math.max(clampedStart + 200, targetEnd);

  // Empurra versos posteriores em cascata se necessario para não travar a marcacao ao vivo
  for (let i = lineIndex + 1; i < cloned.lines.length; i++) {
    const prev = cloned.lines[i - 1]!;
    const cur = cloned.lines[i]!;
    if (cur.startMs < prev.endMs + 20) {
      const span = Math.max(200, cur.endMs - cur.startMs);
      cur.startMs = Math.min(doc.durationMs - 200, prev.endMs + 20);
      cur.endMs = Math.min(doc.durationMs, Math.max(cur.startMs + 150, cur.startMs + span));
    }
  }

  if (lineIndex > 0) {
    const prev = cloned.lines[lineIndex - 1]!;
    if (prev.endMs > target.startMs - 40) {
      prev.endMs = Math.max(prev.startMs + 150, target.startMs - 40);
    }
  }

  cloned.lines = normalizeSequentialLines(cloned.lines, doc.durationMs, doc.lines);
  cloned.instrumentalBreaks = recomputeInstrumentalBreaks(cloned.lines, doc.durationMs);
  return cloned;
}

export function stampVerseEnd(
  doc: LyricsDocument,
  lineIndex: number,
  currentMs: number,
): LyricsDocument {
  const line = doc.lines[lineIndex];
  if (!line) return doc;
  const clampedEnd = Math.min(
    doc.durationMs,
    Math.max(line.startMs + 200, Math.round(currentMs)),
  );
  return updateVerseTiming(doc, lineIndex, { endMs: clampedEnd });
}

export function insertVerseAfter(
  doc: LyricsDocument,
  lineIndex: number,
  options?: { startMs?: number; text?: string },
): LyricsDocument {
  const cloned = structuredClone(doc);
  const current = cloned.lines[lineIndex];
  if (!current) return cloned;

  const next = cloned.lines[lineIndex + 1];
  const gapStart = current.endMs + 30;
  const gapLimit = next ? next.startMs - 30 : cloned.durationMs;

  let newStart: number;
  let newEnd: number;

  const requestedStart =
    typeof options?.startMs === 'number' && Number.isFinite(options.startMs)
      ? Math.round(options.startMs)
      : null;

  if (
    requestedStart !== null &&
    gapLimit - gapStart >= 400 &&
    requestedStart >= current.endMs + 20 &&
    requestedStart <= gapLimit - 400
  ) {
    newStart = requestedStart;
    newEnd = Math.min(gapLimit, newStart + 2_500);
  } else if (gapLimit - gapStart >= 400) {
    newStart = gapStart;
    newEnd = Math.min(gapLimit, gapStart + 2_500);
  } else {
    // Divide o verso atual ao meio
    const mid = Math.round((current.startMs + current.endMs) / 2);
    if (mid - current.startMs < 200 || current.endMs - mid < 200) {
      return cloned;
    }
    newStart = mid + 20;
    newEnd = current.endMs;
    current.endMs = mid;
  }

  const lineText = options?.text?.trim() || 'Novo verso';
  cloned.lines.splice(lineIndex + 1, 0, {
    index: lineIndex + 1,
    section: current.section,
    startMs: newStart,
    endMs: newEnd,
    text: lineText,
    words: redistributeLineWords(lineText, newStart, newEnd),
  });

  const snapshotWithNewSlot: Array<LyricLine | undefined> = [...doc.lines];
  snapshotWithNewSlot.splice(lineIndex + 1, 0, undefined);

  cloned.lines = normalizeSequentialLines(
    cloned.lines,
    cloned.durationMs,
    snapshotWithNewSlot,
  );
  cloned.instrumentalBreaks = recomputeInstrumentalBreaks(cloned.lines, cloned.durationMs);
  return cloned;
}

export function insertVerseAtTime(
  doc: LyricsDocument,
  startMs: number,
  endMs?: number,
  text = 'Novo verso',
): { doc: LyricsDocument; insertedIndex: number } {
  const cloned = structuredClone(doc);
  const durationMs = cloned.durationMs;
  const clampedStart = Math.max(0, Math.min(durationMs - 200, Math.round(startMs)));

  let insertPos = 0;
  for (let i = 0; i < cloned.lines.length; i++) {
    if (cloned.lines[i]!.startMs <= clampedStart) {
      insertPos = i + 1;
    } else {
      break;
    }
  }

  const prevLine = insertPos > 0 ? cloned.lines[insertPos - 1] : undefined;
  const nextLine = insertPos < cloned.lines.length ? cloned.lines[insertPos] : undefined;

  const minBound = prevLine ? prevLine.endMs + 20 : 0;
  const maxBound = nextLine ? nextLine.startMs - 20 : durationMs;

  if (maxBound - minBound < 220 && prevLine) {
    // Sem espaço livre entre vizinhos -> cai para insertVerseAfter no verso anterior
    const fallbackDoc = insertVerseAfter(doc, insertPos - 1, { startMs: clampedStart, text });
    return {
      doc: fallbackDoc,
      insertedIndex: Math.min(insertPos, fallbackDoc.lines.length - 1),
    };
  }

  const safeStart = Math.max(minBound, Math.min(maxBound - 200, clampedStart));
  const targetEnd =
    typeof endMs === 'number' && Number.isFinite(endMs)
      ? Math.round(endMs)
      : safeStart + 2_500;
  const safeEnd = Math.min(maxBound, Math.max(safeStart + 200, targetEnd));
  const cleanText = text.trim() || 'Novo verso';

  const newLine: LyricLine = {
    index: insertPos,
    section: cleanText.toLowerCase().includes('refr')
      ? 'refrao'
      : prevLine?.section ?? nextLine?.section ?? 'verso-1',
    startMs: safeStart,
    endMs: safeEnd,
    text: cleanText,
    words: redistributeLineWords(cleanText, safeStart, safeEnd),
  };

  cloned.lines.splice(insertPos, 0, newLine);
  const snapshotWithNewSlot: Array<LyricLine | undefined> = [...doc.lines];
  snapshotWithNewSlot.splice(insertPos, 0, undefined);

  cloned.lines = normalizeSequentialLines(
    cloned.lines,
    durationMs,
    snapshotWithNewSlot,
  );
  cloned.instrumentalBreaks = recomputeInstrumentalBreaks(cloned.lines, durationMs);
  return {
    doc: cloned,
    insertedIndex: insertPos,
  };
}

export function insertMultipleVerses(
  doc: LyricsDocument,
  items: ReadonlyArray<{ startMs: number; endMs: number; text: string }>,
): LyricsDocument {
  let current = doc;
  const sorted = [...items].sort((a, b) => a.startMs - b.startMs);
  for (const item of sorted) {
    const cleanText = item.text.trim();
    if (!cleanText) continue;
    current = insertVerseAtTime(current, item.startMs, item.endMs, cleanText).doc;
  }
  return current;
}

export function removeVerseAt(doc: LyricsDocument, lineIndex: number): LyricsDocument {
  if (doc.lines.length <= 1) return doc;
  const cloned = structuredClone(doc);
  cloned.lines.splice(lineIndex, 1);
  const snapshotAfterRemove = doc.lines.filter((_, idx) => idx !== lineIndex);
  cloned.lines = normalizeSequentialLines(
    cloned.lines,
    cloned.durationMs,
    snapshotAfterRemove,
  );
  cloned.instrumentalBreaks = recomputeInstrumentalBreaks(cloned.lines, cloned.durationMs);
  return cloned;
}
