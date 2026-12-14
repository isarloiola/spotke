'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LyricsDocument } from '@spotke/shared';
import { KaraokeLyricsView } from '@spotke/ui';
import type {
  TrackSyncReport,
  UnmatchedAudioPhrase,
} from '@/lib/local-gpu-runner';
import {
  formatTimecode,
  insertMultipleVerses,
  insertVerseAfter,
  insertVerseAtTime,
  parseTimecode,
  removeVerseAt,
  stampVerseEnd,
  stampVerseStart,
  updateVerseTiming,
} from '@/lib/lyrics-editor-utils';

export type MixMode = 'vocals_only' | 'both' | 'karaoke';

export interface LyricsSyncStudioProps {
  trackId: string;
  hasRealAudio: boolean;
  detectedMusicalKey?: string | null;
  detectedBpm?: number | null;
  lufsIntegrated?: number | null;
  waveformPeaks?: number[] | null;
  alignmentMethod?: string | null;
  syncReport?: TrackSyncReport | null;
  lyrics: LyricsDocument;
  onChange: (next: LyricsDocument) => void;
  onSave: () => Promise<void> | void;
  onNextStep: () => void;
  onRealignAi?: () => Promise<void> | void;
  realigning?: boolean;
  hasUnsavedChanges?: boolean;
  saving?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function LyricsSyncStudio({
  trackId,
  hasRealAudio,
  detectedMusicalKey,
  detectedBpm,
  lufsIntegrated,
  waveformPeaks,
  alignmentMethod,
  syncReport,
  lyrics,
  onChange,
  onSave,
  onNextStep,
  onRealignAi,
  realigning = false,
  hasUnsavedChanges = false,
  saving = false,
}: LyricsSyncStudioProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [mixMode, setMixMode] = useState<MixMode>('both');
  const [playbackRate, setPlaybackRate] = useState<0.75 | 1>(1);
  const [zoomAroundSelected, setZoomAroundSelected] = useState(true);
  const [tapMode, setTapMode] = useState(false);
  const [showWordsForIdx, setShowWordsForIdx] = useState<number | null>(null);
  const [onlyWarnings, setOnlyWarnings] = useState(false);
  const [showRemovedVerses, setShowRemovedVerses] = useState(false);
  const [showMissingPhrases, setShowMissingPhrases] = useState(false);
  const [dismissedPhraseKeys, setDismissedPhraseKeys] = useState<string[]>([]);
  const [phraseDrafts, setPhraseDrafts] = useState<Record<string, string>>({});
  const [audioError, setAudioError] = useState<string | null>(null);

  // Inputs temporários de timecode para digitação confortável sem sobrescrever enquanto digita
  const [editingField, setEditingField] = useState<{
    key: string;
    value: string;
  } | null>(null);

  const vocalsRef = useRef<HTMLAudioElement | null>(null);
  const instRef = useRef<HTMLAudioElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const dragModeRef = useRef<'start' | 'end' | null>(null);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const inputRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const pendingFocusIdxRef = useRef<number | null>(null);

  const lyricsRef = useRef(lyrics);
  lyricsRef.current = lyrics;
  const selectedIdxRef = useRef(selectedIdx);
  selectedIdxRef.current = selectedIdx;
  const currentTimeRef = useRef(currentTimeMs);
  currentTimeRef.current = currentTimeMs;

  const durationMs = Math.max(1, lyrics.durationMs);
  const safeSelectedIdx = Math.min(selectedIdx, Math.max(0, lyrics.lines.length - 1));
  const selectedLine = lyrics.lines[safeSelectedIdx] ?? null;

  // Janela visível da waveform (Música inteira ou Zoom ±20s ao redor do verso selecionado)
  const { viewStartMs, viewEndMs } = useMemo(() => {
    if (!zoomAroundSelected || durationMs <= 45_000 || !selectedLine) {
      return { viewStartMs: 0, viewEndMs: durationMs };
    }
    const center = (selectedLine.startMs + selectedLine.endMs) / 2;
    const half = 20_000;
    const start = clamp(center - half, 0, Math.max(0, durationMs - half * 2));
    const end = Math.min(durationMs, start + half * 2);
    return { viewStartMs: start, viewEndMs: end };
  }, [zoomAroundSelected, durationMs, selectedLine]);

  // Aplica volumes do Mix e velocidade nos dois <audio> reais
  useEffect(() => {
    const voc = vocalsRef.current;
    const inst = instRef.current;
    if (!voc || !inst) return;

    if (mixMode === 'vocals_only') {
      voc.volume = 1.0;
      inst.volume = 0.08;
    } else if (mixMode === 'karaoke') {
      voc.volume = 0.0;
      inst.volume = 1.0;
    } else {
      voc.volume = 0.85;
      inst.volume = 0.85;
    }
    voc.playbackRate = playbackRate;
    inst.playbackRate = playbackRate;
  }, [mixMode, playbackRate, trackId, hasRealAudio]);

  // Reseta transporte ao trocar de faixa
  useEffect(() => {
    setPlaying(false);
    setCurrentTimeMs(0);
    setSelectedIdx(0);
    setAudioError(null);
    if (vocalsRef.current) vocalsRef.current.currentTime = 0;
    if (instRef.current) instRef.current.currentTime = 0;
  }, [trackId]);

  useEffect(() => {
    setDismissedPhraseKeys([]);
    setPhraseDrafts({});
  }, [trackId, syncReport]);

  useEffect(() => {
    const targetIdx = pendingFocusIdxRef.current;
    if (targetIdx === null) return;
    const rowEl = rowRefs.current.get(targetIdx);
    const inputEl = inputRefs.current.get(targetIdx);
    if (inputEl) {
      pendingFocusIdxRef.current = null;
      rowEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      inputEl.focus();
      inputEl.select();
    }
  }, [lyrics.lines.length, selectedIdx]);

  const currentLineAtPlayhead = useMemo(
    () =>
      lyrics.lines.find((l) => currentTimeMs >= l.startMs && currentTimeMs <= l.endMs) ??
      null,
    [lyrics.lines, currentTimeMs],
  );

  const pendingAudioPhrases = useMemo(() => {
    const raw = syncReport?.unmatchedAudioPhrases ?? [];
    return raw
      .map((phrase, idx) => ({
        phrase,
        key: `${phrase.startMs}-${phrase.endMs}-${idx}`,
      }))
      .filter((item) => !dismissedPhraseKeys.includes(item.key));
  }, [syncReport, dismissedPhraseKeys]);

  const seekToMs = useCallback(
    (targetMs: number) => {
      const clamped = clamp(Math.round(targetMs), 0, durationMs);
      setCurrentTimeMs(clamped);
      if (hasRealAudio && vocalsRef.current && instRef.current) {
        const sec = clamped / 1000;
        vocalsRef.current.currentTime = sec;
        instRef.current.currentTime = sec;
      }
    },
    [durationMs, hasRealAudio],
  );

  const togglePlay = useCallback(async () => {
    if (!hasRealAudio) {
      setPlaying((prev) => !prev);
      return;
    }
    const voc = vocalsRef.current;
    const inst = instRef.current;
    if (!voc || !inst) return;

    if (playing) {
      voc.pause();
      inst.pause();
      setPlaying(false);
      return;
    }

    try {
      setAudioError(null);
      inst.currentTime = voc.currentTime;
      await Promise.all([voc.play(), inst.play()]);
      setPlaying(true);
    } catch {
      setAudioError(
        'Não foi possível iniciar o áudio separado. Confirme se o processamento foi concluído.',
      );
      setPlaying(false);
    }
  }, [hasRealAudio, playing]);

  const playFromMs = useCallback(
    async (targetMs: number) => {
      seekToMs(targetMs);
      if (!hasRealAudio) {
        setPlaying(true);
        return;
      }
      const voc = vocalsRef.current;
      const inst = instRef.current;
      if (!voc || !inst) return;
      try {
        setAudioError(null);
        await Promise.all([voc.play(), inst.play()]);
        setPlaying(true);
      } catch {
        setAudioError('Falha ao reproduzir áudio deste trecho.');
      }
    },
    [hasRealAudio, seekToMs],
  );

  // Loop de sincronização (áudio real em 60fps ou fallback para faixa demo)
  useEffect(() => {
    if (!playing) return;

    if (hasRealAudio) {
      let rafId = 0;
      const tick = () => {
        const voc = vocalsRef.current;
        const inst = instRef.current;
        if (voc) {
          const ms = Math.round(voc.currentTime * 1000);
          setCurrentTimeMs(ms);
          if (inst && Math.abs(inst.currentTime - voc.currentTime) > 0.045) {
            inst.currentTime = voc.currentTime;
          }
          if (voc.ended) {
            inst?.pause();
            setPlaying(false);
            return;
          }
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }

    const timer = setInterval(() => {
      setCurrentTimeMs((prev) => {
        const next = prev + Math.round(50 * playbackRate);
        if (next >= durationMs) {
          setPlaying(false);
          return 0;
        }
        return next;
      });
    }, 50);
    return () => clearInterval(timer);
  }, [playing, hasRealAudio, playbackRate, durationMs]);

  const handleMarkStart = useCallback(
    (idx = selectedIdxRef.current) => {
      const next = stampVerseStart(lyricsRef.current, idx, currentTimeRef.current);
      onChange(next);
    },
    [onChange],
  );

  const handleMarkEnd = useCallback(
    (idx = selectedIdxRef.current, advance = true) => {
      const next = stampVerseEnd(lyricsRef.current, idx, currentTimeRef.current);
      onChange(next);
      if (advance && idx + 1 < next.lines.length) {
        const nextIdx = idx + 1;
        setSelectedIdx(nextIdx);
        rowRefs.current.get(nextIdx)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    },
    [onChange],
  );

  // Atalhos de teclado do modo Sincronizar Ouvindo (Espaço = Início, Enter = Fim e próximo verso)
  useEffect(() => {
    if (!tapMode) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        handleMarkStart(selectedIdxRef.current);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleMarkEnd(selectedIdxRef.current, true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tapMode, handleMarkStart, handleMarkEnd]);

  // Arraste das alças Início / Fim diretamente sobre a waveform
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const mode = dragModeRef.current;
      const el = timelineRef.current;
      if (!mode || !el) return;

      const rect = el.getBoundingClientRect();
      const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const targetMs = Math.round(viewStartMs + ratio * (viewEndMs - viewStartMs));
      const idx = selectedIdxRef.current;

      onChange(
        updateVerseTiming(
          lyricsRef.current,
          idx,
          mode === 'start' ? { startMs: targetMs } : { endMs: targetMs },
        ),
      );
    };

    const onPointerUp = () => {
      dragModeRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [viewStartMs, viewEndMs, onChange]);

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragModeRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const targetMs = Math.round(viewStartMs + ratio * (viewEndMs - viewStartMs));
    seekToMs(targetMs);
  };

  // Recorta os picos da waveform para a janela visível (zoom ou música inteira)
  const visiblePeaks = useMemo(() => {
    const peaks = waveformPeaks && waveformPeaks.length > 0 ? waveformPeaks : null;
    if (!peaks) {
      return Array.from({ length: 80 }, (_, i) => 0.18 + ((i * 37) % 55) / 100);
    }
    const startBin = Math.floor((viewStartMs / durationMs) * peaks.length);
    const endBin = Math.max(startBin + 1, Math.ceil((viewEndMs / durationMs) * peaks.length));
    return peaks.slice(startBin, endBin);
  }, [waveformPeaks, viewStartMs, viewEndMs, durationMs]);

  const viewSpan = Math.max(1, viewEndMs - viewStartMs);
  const cursorPct = clamp(((currentTimeMs - viewStartMs) / viewSpan) * 100, 0, 100);
  const selectedStartPct = selectedLine
    ? clamp(((selectedLine.startMs - viewStartMs) / viewSpan) * 100, 0, 100)
    : 0;
  const selectedEndPct = selectedLine
    ? clamp(((selectedLine.endMs - viewStartMs) / viewSpan) * 100, 0, 100)
    : 0;

  return (
    <div className="space-y-4">
      {hasRealAudio && (
        <>
          <audio
            ref={vocalsRef}
            src={`/api/v1/tracks/${trackId}/media?stem=vocals`}
            preload="auto"
          />
          <audio
            ref={instRef}
            src={`/api/v1/tracks/${trackId}/media?stem=instrumental`}
            preload="auto"
          />
        </>
      )}

      {/* Selo informativo automático (sem escolha manual de tom) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/80 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
              hasRealAudio
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-amber-500/15 text-amber-300'
            }`}
          >
            {hasRealAudio ? 'Áudio Real Separado (GPU)' : 'Faixa Demonstração'}
          </span>
          {alignmentMethod === 'whisper-verified-align' ||
          alignmentMethod === 'whisper-forced-align' ? (
            <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-bold text-sky-300">
              {alignmentMethod === 'whisper-verified-align'
                ? 'Verificado por IA (Whisper)'
                : 'Sincronizado por IA (Whisper)'}
            </span>
          ) : (
            hasRealAudio && (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                Alinhamento por energia vocal (fallback)
              </span>
            )
          )}
          {hasRealAudio && onRealignAi && (
            <button
              type="button"
              disabled={realigning}
              onClick={() => void onRealignAi()}
              className="cursor-pointer rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-bold text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
            >
              {realigning ? 'Sincronizando IA...' : 'Re-sincronizar com IA (Whisper)'}
            </button>
          )}
          {detectedMusicalKey && (
            <span className="text-zinc-300">
              Tom detectado: <strong className="text-amber-300">{detectedMusicalKey}</strong>
            </span>
          )}
          {detectedBpm && (
            <span className="text-zinc-300">
              BPM: <strong className="text-white">{detectedBpm}</strong>
            </span>
          )}
          {typeof lufsIntegrated === 'number' && (
            <span className="text-zinc-400">Loudness: {lufsIntegrated} LUFS</span>
          )}
        </div>
        <span className="font-mono text-zinc-300">
          {formatTimecode(currentTimeMs)} / {formatTimecode(durationMs)}
        </span>
      </div>

      {/* Relatório de Verificação IA (aderência letra vs. voz cantada) */}
      {syncReport && (
        <div className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-950/90 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-white">Verificação IA:</span>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-bold text-emerald-300">
                Aderência {syncReport.overallConfidence}%
              </span>
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-200">
                {syncReport.verifiedLines} verificados
              </span>
              {syncReport.repairedLines > 0 && (
                <span className="rounded-full bg-sky-500/15 px-2 py-0.5 font-bold text-sky-300">
                  {syncReport.repairedLines} auto-corrigidos
                </span>
              )}
              {syncReport.warningLines > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlyWarnings((prev) => !prev)}
                  className={`cursor-pointer rounded-full px-2.5 py-0.5 font-bold transition ${
                    onlyWarnings
                      ? 'bg-amber-500 text-zinc-950'
                      : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                  }`}
                >
                  {onlyWarnings
                    ? `Mostrando alertas (${syncReport.warningLines}) · Ver todos`
                    : `${syncReport.warningLines} para revisar`}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {syncReport.removedUnsungLines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowRemovedVerses((v) => !v)}
                  className="cursor-pointer rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[11px] font-bold text-sky-300 hover:bg-sky-500/20"
                >
                  {syncReport.removedUnsungLines.length} não cantados removidos{' '}
                  {showRemovedVerses ? '▲' : '▼'}
                </button>
              )}
              {pendingAudioPhrases.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMissingPhrases((v) => !v)}
                  className="cursor-pointer rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/20"
                >
                  {pendingAudioPhrases.length} trechos extras no áudio{' '}
                  {showMissingPhrases ? '▲' : '▼'}
                </button>
              )}
            </div>
          </div>

          {showRemovedVerses && syncReport.removedUnsungLines.length > 0 && (
            <div className="space-y-1 rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5 text-[11px] text-sky-200">
              <p className="font-bold">
                Versos da letra colada que não existem neste áudio (removidos automaticamente):
              </p>
              <ul className="list-disc space-y-0.5 pl-4 text-sky-100/90">
                {syncReport.removedUnsungLines.map((item) => (
                  <li key={item.originalIndex}>
                    Linha #{item.originalIndex + 1}: &ldquo;{item.text}&rdquo;
                  </li>
                ))}
              </ul>
            </div>
          )}

          {showMissingPhrases && pendingAudioPhrases.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-100">
              <p className="font-bold text-amber-300">
                Trechos cantados no áudio sem verso correspondente na letra (edite o texto antes de inserir, se precisar):
              </p>
              {pendingAudioPhrases.map(({ phrase, key }: { phrase: UnmatchedAudioPhrase; key: string }) => {
                const draftValue =
                  phraseDrafts[key] ?? phrase.suggestedLine ?? phrase.heardText;
                return (
                  <div
                    key={key}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/20 bg-zinc-950/70 px-2.5 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => void playFromMs(phrase.startMs)}
                      title="Ouvir este trecho no áudio"
                      className="shrink-0 cursor-pointer font-mono font-bold text-amber-300 underline"
                    >
                      ▶ {formatTimecode(phrase.startMs)}–{formatTimecode(phrase.endMs)}
                    </button>
                    <input
                      type="text"
                      value={draftValue}
                      onChange={(e) =>
                        setPhraseDrafts((prev) => ({
                          ...prev,
                          [key]: e.target.value,
                        }))
                      }
                      placeholder="Corrija a frase antes de inserir..."
                      className="min-w-[200px] flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs font-medium text-white"
                    />
                    <button
                      type="button"
                      disabled={!draftValue.trim()}
                      onClick={() => {
                        const finalText = draftValue.trim();
                        if (!finalText) return;
                        const { doc: nextDoc, insertedIndex } = insertVerseAtTime(
                          lyrics,
                          phrase.startMs,
                          phrase.endMs,
                          finalText,
                        );
                        pendingFocusIdxRef.current = insertedIndex;
                        onChange(nextDoc);
                        setSelectedIdx(insertedIndex);
                        setDismissedPhraseKeys((prev) => [...prev, key]);
                        if (pendingAudioPhrases.length <= 1) {
                          setShowMissingPhrases(false);
                        }
                      }}
                      className="shrink-0 cursor-pointer rounded bg-amber-500 px-2.5 py-1 font-extrabold text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                    >
                      + Inserir verso
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDismissedPhraseKeys((prev) => [...prev, key]);
                        if (pendingAudioPhrases.length <= 1) {
                          setShowMissingPhrases(false);
                        }
                      }}
                      className="shrink-0 cursor-pointer rounded border border-zinc-700 px-2 py-1 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
                    >
                      Ignorar
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Prévia visual igual à TV */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-4">
        <KaraokeLyricsView lyrics={lyrics} currentTimeMs={currentTimeMs} />
      </div>

      {audioError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {audioError}
        </div>
      )}

      {/* Barra de transporte e Mix real */}
      <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void togglePlay()}
              className="cursor-pointer rounded-xl bg-amber-500 px-4 py-2 text-xs font-black text-zinc-950 hover:bg-amber-400"
            >
              {playing ? 'Pausar' : 'Ouvir'}
            </button>
            <button
              type="button"
              onClick={() => seekToMs(currentTimeMs - 3_000)}
              className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs font-semibold hover:bg-zinc-800"
            >
              -3s
            </button>
            <button
              type="button"
              onClick={() => seekToMs(currentTimeMs + 3_000)}
              className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs font-semibold hover:bg-zinc-800"
            >
              +3s
            </button>
            <button
              type="button"
              onClick={() => setPlaybackRate((r) => (r === 1 ? 0.75 : 1))}
              className={`cursor-pointer rounded-lg border px-2.5 py-2 text-xs font-bold ${
                playbackRate === 0.75
                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300'
              }`}
            >
              {playbackRate}x
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900 p-1 text-[11px]">
            {(
              [
                ['vocals_only', 'Só Voz'],
                ['both', 'Voz + Base'],
                ['karaoke', 'Karaokê'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setMixMode(mode)}
                className={`cursor-pointer rounded-lg px-2.5 py-1 font-bold transition ${
                  mixMode === mode
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Waveform interativa com zoom e alças arrastáveis */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>
              Forma de onda vocal — clique para pular ou arraste as bordas do verso #
              {safeSelectedIdx + 1}
            </span>
            <button
              type="button"
              onClick={() => setZoomAroundSelected((z) => !z)}
              className="cursor-pointer rounded border border-zinc-700 px-2 py-0.5 font-semibold text-zinc-200 hover:border-amber-400"
            >
              {zoomAroundSelected ? 'Ver música inteira' : 'Zoom ±20s'}
            </button>
          </div>

          <div
            ref={timelineRef}
            onClick={handleTimelineClick}
            className="relative h-20 w-full cursor-crosshair overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 select-none"
          >
            {/* Barras da forma de onda */}
            <div className="flex h-full w-full items-center gap-[1px] px-1">
              {visiblePeaks.map((peak, i) => (
                <div
                  key={i}
                  className="flex-1 rounded-xs bg-sky-400/55"
                  style={{ height: `${Math.max(8, Math.round(peak * 90))}%` }}
                />
              ))}
            </div>

            {/* Região do verso selecionado + alças arrastáveis */}
            {selectedLine && selectedEndPct > selectedStartPct && (
              <div
                className="absolute inset-y-0 border-x-2 border-amber-400 bg-amber-500/20"
                style={{
                  left: `${selectedStartPct}%`,
                  width: `${Math.max(1, selectedEndPct - selectedStartPct)}%`,
                }}
              >
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragModeRef.current = 'start';
                  }}
                  title="Arraste para ajustar Início"
                  className="absolute inset-y-0 -left-2 w-4 cursor-ew-resize bg-amber-400/80"
                />
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragModeRef.current = 'end';
                  }}
                  title="Arraste para ajustar Fim"
                  className="absolute inset-y-0 -right-2 w-4 cursor-ew-resize bg-amber-400/80"
                />
              </div>
            )}

            {/* Agulha de reprodução */}
            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
              style={{ left: `${cursorPct}%` }}
            />
          </div>
        </div>

        {/* Modo Sincronizar Ouvindo (Tap-to-Sync) */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-white">
            <input
              type="checkbox"
              checked={tapMode}
              onChange={(e) => setTapMode(e.target.checked)}
              className="accent-amber-500"
            />
            Modo Sincronizar Ouvindo (Espaço = Início · Enter = Fim e próximo verso)
          </label>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleMarkStart(safeSelectedIdx)}
              className="cursor-pointer rounded-lg border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/25"
            >
              Marcar Início (Espaço)
            </button>
            <button
              type="button"
              onClick={() => handleMarkEnd(safeSelectedIdx, true)}
              className="cursor-pointer rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25"
            >
              Marcar Fim (Enter)
            </button>
          </div>
        </div>
      </div>

      {/* Lista de versos editável com barra fixa de tempo ao vivo + cards de lacuna */}
      <div className="max-h-[560px] space-y-2 overflow-y-auto pr-1">
        <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-700 bg-zinc-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void togglePlay()}
              className="cursor-pointer rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-black text-zinc-950 hover:bg-amber-400"
            >
              {playing ? '⏸ Pausar' : '▶ Ouvir'}
            </button>
            <button
              type="button"
              onClick={() => seekToMs(currentTimeMs - 3_000)}
              className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-semibold text-zinc-200 hover:bg-zinc-800"
            >
              -3s
            </button>
            <button
              type="button"
              onClick={() => seekToMs(currentTimeMs + 3_000)}
              className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-semibold text-zinc-200 hover:bg-zinc-800"
            >
              +3s
            </button>
            <span className="ml-1 rounded-lg border border-amber-500/40 bg-zinc-950 px-2.5 py-1 font-mono text-sm font-black text-amber-300">
              {formatTimecode(currentTimeMs)}{' '}
              <span className="text-xs font-normal text-zinc-500">
                / {formatTimecode(durationMs)}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="max-w-[230px] truncate text-[11px] text-zinc-300">
              {currentLineAtPlayhead
                ? `Tocando #${currentLineAtPlayhead.index + 1}: ${currentLineAtPlayhead.text}`
                : 'Sem verso neste segundo'}
            </span>
            <button
              type="button"
              onClick={() => {
                const { doc: nextDoc, insertedIndex } = insertVerseAtTime(
                  lyrics,
                  currentTimeMs,
                );
                pendingFocusIdxRef.current = insertedIndex;
                onChange(nextDoc);
                setSelectedIdx(insertedIndex);
              }}
              className="cursor-pointer rounded-lg bg-sky-500 px-2.5 py-1.5 text-[11px] font-extrabold text-zinc-950 hover:bg-sky-400"
            >
              + Verso em {formatTimecode(currentTimeMs)}
            </button>
          </div>
        </div>

        {lyrics.lines.map((line, idx) => {
          const lineStatus = syncReport?.lineStatuses.find((s) => s.lineIndex === idx);
          if (onlyWarnings && lineStatus?.status !== 'warning') {
            return null;
          }
          const isSelected = idx === safeSelectedIdx;
          const isCurrent =
            currentTimeMs >= line.startMs && currentTimeMs <= line.endMs;
          const startFieldKey = `${idx}:start`;
          const endFieldKey = `${idx}:end`;

          const nextLine = idx + 1 < lyrics.lines.length ? lyrics.lines[idx + 1] : undefined;
          const gapMs = nextLine ? nextLine.startMs - line.endMs : 0;
          const gapPhrases =
            !onlyWarnings && nextLine && gapMs >= 4_000
              ? pendingAudioPhrases.filter(
                  ({ phrase }) =>
                    phrase.startMs >= line.endMs - 600 &&
                    phrase.endMs <= nextLine.startMs + 600,
                )
              : [];

          return (
            <div key={`${idx}-${line.index}`} className="space-y-2">
              <div
                ref={(node) => {
                  if (node) rowRefs.current.set(idx, node);
                  else rowRefs.current.delete(idx);
                }}
                onClick={() => setSelectedIdx(idx)}
                className={`space-y-2 rounded-xl border p-3 text-xs transition ${
                  isSelected
                    ? 'border-amber-500 bg-amber-500/10'
                    : isCurrent
                      ? 'border-emerald-500/50 bg-emerald-500/10'
                      : 'border-zinc-800 bg-zinc-950'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedIdx(idx);
                      void playFromMs(Math.max(0, line.startMs - 400));
                    }}
                    title="Tocar a partir deste verso"
                    className="cursor-pointer rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-black text-zinc-950 hover:bg-amber-400"
                  >
                    ▶ #{idx + 1}
                  </button>

                  {lineStatus && (
                    <span
                      title={lineStatus.reason ?? `Confiança ${lineStatus.confidence}%`}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        lineStatus.status === 'verified'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : lineStatus.status === 'repaired'
                            ? 'bg-sky-500/15 text-sky-300'
                            : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {lineStatus.status === 'verified'
                        ? 'OK'
                        : lineStatus.status === 'repaired'
                          ? 'Auto-corrigido'
                          : 'Revisar'}
                    </span>
                  )}

                  <input
                    ref={(node) => {
                      if (node) inputRefs.current.set(idx, node);
                      else inputRefs.current.delete(idx);
                    }}
                    type="text"
                    value={line.text}
                    onChange={(e) =>
                      onChange(updateVerseTiming(lyrics, idx, { text: e.target.value }))
                    }
                    className="min-w-[180px] flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-white"
                  />

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowWordsForIdx((cur) => (cur === idx ? null : idx));
                    }}
                    className="cursor-pointer rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                  >
                    Palavras
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextDoc = insertVerseAfter(lyrics, idx, { startMs: currentTimeMs });
                      pendingFocusIdxRef.current = idx + 1;
                      onChange(nextDoc);
                      setSelectedIdx(idx + 1);
                    }}
                    className="cursor-pointer rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                  >
                    + Verso
                  </button>
                <button
                  type="button"
                  disabled={lyrics.lines.length <= 1}
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(removeVerseAt(lyrics, idx));
                  }}
                  className="cursor-pointer rounded border border-zinc-800 px-2 py-1 text-[11px] text-rose-300 hover:border-rose-500/40 disabled:opacity-30"
                >
                  Remover
                </button>
              </div>

              {/* Controles fáceis de Início e Fim */}
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2 py-1">
                  <span className="w-11 font-bold text-zinc-400">Início</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange(
                        updateVerseTiming(lyrics, idx, { startMs: line.startMs - 100 }),
                      );
                    }}
                    className="cursor-pointer rounded border border-zinc-700 px-1.5 py-0.5 hover:bg-zinc-800"
                  >
                    -0.1s
                  </button>
                  <input
                    type="text"
                    value={
                      editingField?.key === startFieldKey
                        ? editingField.value
                        : formatTimecode(line.startMs)
                    }
                    onFocus={() =>
                      setEditingField({
                        key: startFieldKey,
                        value: formatTimecode(line.startMs),
                      })
                    }
                    onChange={(e) =>
                      setEditingField({ key: startFieldKey, value: e.target.value })
                    }
                    onBlur={() => {
                      if (editingField?.key === startFieldKey) {
                        const parsed = parseTimecode(editingField.value);
                        if (parsed !== null) {
                          onChange(updateVerseTiming(lyrics, idx, { startMs: parsed }));
                        }
                        setEditingField(null);
                      }
                    }}
                    className="w-20 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-center font-mono text-white"
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange(
                        updateVerseTiming(lyrics, idx, { startMs: line.startMs + 100 }),
                      );
                    }}
                    className="cursor-pointer rounded border border-zinc-700 px-1.5 py-0.5 hover:bg-zinc-800"
                  >
                    +0.1s
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleMarkStart(idx);
                    }}
                    className="ml-auto cursor-pointer rounded bg-sky-500/20 px-2 py-0.5 font-bold text-sky-300 hover:bg-sky-500/30"
                  >
                    Agora
                  </button>
                </div>

                <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2 py-1">
                  <span className="w-8 font-bold text-zinc-400">Fim</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange(updateVerseTiming(lyrics, idx, { endMs: line.endMs - 100 }));
                    }}
                    className="cursor-pointer rounded border border-zinc-700 px-1.5 py-0.5 hover:bg-zinc-800"
                  >
                    -0.1s
                  </button>
                  <input
                    type="text"
                    value={
                      editingField?.key === endFieldKey
                        ? editingField.value
                        : formatTimecode(line.endMs)
                    }
                    onFocus={() =>
                      setEditingField({
                        key: endFieldKey,
                        value: formatTimecode(line.endMs),
                      })
                    }
                    onChange={(e) =>
                      setEditingField({ key: endFieldKey, value: e.target.value })
                    }
                    onBlur={() => {
                      if (editingField?.key === endFieldKey) {
                        const parsed = parseTimecode(editingField.value);
                        if (parsed !== null) {
                          onChange(updateVerseTiming(lyrics, idx, { endMs: parsed }));
                        }
                        setEditingField(null);
                      }
                    }}
                    className="w-20 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-center font-mono text-white"
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange(updateVerseTiming(lyrics, idx, { endMs: line.endMs + 100 }));
                    }}
                    className="cursor-pointer rounded border border-zinc-700 px-1.5 py-0.5 hover:bg-zinc-800"
                  >
                    +0.1s
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleMarkEnd(idx, false);
                    }}
                    className="ml-auto cursor-pointer rounded bg-emerald-500/20 px-2 py-0.5 font-bold text-emerald-300 hover:bg-emerald-500/30"
                  >
                    Agora
                  </button>
                </div>
              </div>

              {/* Palavras opcionais para ajuste fino */}
              {showWordsForIdx === idx && (
                <div className="flex flex-wrap gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/50 p-2">
                  {line.words.map((w, wIdx) => (
                    <span
                      key={`${wIdx}-${w.text}`}
                      className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-300"
                    >
                      {w.text}{' '}
                      <span className="font-mono text-zinc-500">
                        ({formatTimecode(w.t0)}–{formatTimecode(w.t1)})
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Card inline de lacuna entre versos (com trechos cantados detectados ali) */}
            {!onlyWarnings && nextLine && gapMs >= 4_000 && (
              <div className="space-y-2 rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-amber-300">
                    Lacuna de {(gapMs / 1000).toFixed(1)}s ({formatTimecode(line.endMs)} →{' '}
                    {formatTimecode(nextLine.startMs)})
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void playFromMs(line.endMs)}
                      className="cursor-pointer rounded border border-amber-500/40 bg-zinc-950 px-2 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-500/20"
                    >
                      ▶ Ouvir lacuna
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const insideGap =
                          currentTimeMs >= line.endMs + 20 &&
                          currentTimeMs <= nextLine.startMs - 250;
                        const insertAt = insideGap ? currentTimeMs : line.endMs + 30;
                        const { doc: nextDoc, insertedIndex } = insertVerseAtTime(
                          lyrics,
                          insertAt,
                        );
                        pendingFocusIdxRef.current = insertedIndex;
                        onChange(nextDoc);
                        setSelectedIdx(insertedIndex);
                      }}
                      className="cursor-pointer rounded bg-sky-500 px-2.5 py-1 text-[11px] font-extrabold text-zinc-950 hover:bg-sky-400"
                    >
                      + Novo verso aqui
                    </button>
                    {gapPhrases.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const itemsToInsert = gapPhrases.map(({ phrase, key }) => ({
                            startMs: phrase.startMs,
                            endMs: phrase.endMs,
                            text:
                              (
                                phraseDrafts[key] ??
                                phrase.suggestedLine ??
                                phrase.heardText
                              ).trim() || phrase.heardText,
                          }));
                          const nextDoc = insertMultipleVerses(lyrics, itemsToInsert);
                          onChange(nextDoc);
                          setDismissedPhraseKeys((prev) => [
                            ...prev,
                            ...gapPhrases.map((g) => g.key),
                          ]);
                        }}
                        className="cursor-pointer rounded bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-zinc-950 hover:bg-amber-400"
                      >
                        + Inserir todos ({gapPhrases.length})
                      </button>
                    )}
                  </div>
                </div>

                {gapPhrases.length > 0 && (
                  <div className="space-y-1.5">
                    {gapPhrases.map(({ phrase, key }) => {
                      const draftValue =
                        phraseDrafts[key] ?? phrase.suggestedLine ?? phrase.heardText;
                      return (
                        <div
                          key={key}
                          className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/20 bg-zinc-950/80 px-2.5 py-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => void playFromMs(phrase.startMs)}
                            className="shrink-0 cursor-pointer font-mono text-[11px] font-bold text-amber-300 underline"
                          >
                            ▶ {formatTimecode(phrase.startMs)}–{formatTimecode(phrase.endMs)}
                          </button>
                          <input
                            type="text"
                            value={draftValue}
                            onChange={(e) =>
                              setPhraseDrafts((prev) => ({
                                ...prev,
                                [key]: e.target.value,
                              }))
                            }
                            className="min-w-[180px] flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-white"
                          />
                          <button
                            type="button"
                            disabled={!draftValue.trim()}
                            onClick={() => {
                              const finalText = draftValue.trim();
                              if (!finalText) return;
                              const { doc: nextDoc, insertedIndex } = insertVerseAtTime(
                                lyrics,
                                phrase.startMs,
                                phrase.endMs,
                                finalText,
                              );
                              pendingFocusIdxRef.current = insertedIndex;
                              onChange(nextDoc);
                              setSelectedIdx(insertedIndex);
                              setDismissedPhraseKeys((prev) => [...prev, key]);
                            }}
                            className="shrink-0 cursor-pointer rounded bg-amber-500 px-2 py-1 text-[11px] font-extrabold text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                          >
                            + Inserir
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDismissedPhraseKeys((prev) => [...prev, key])
                            }
                            className="shrink-0 cursor-pointer rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                          >
                            Ignorar
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          );
        })}
      </div>

      {/* Ações finais */}
      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void onSave()}
          className={`cursor-pointer rounded-xl px-5 py-2.5 text-xs font-extrabold transition disabled:opacity-50 ${
            hasUnsavedChanges
              ? 'bg-amber-400 text-zinc-950 ring-2 ring-amber-300/60 hover:bg-amber-300'
              : 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
          }`}
        >
          {saving
            ? 'Salvando...'
            : hasUnsavedChanges
              ? 'Salvar Sincronização (alterações não salvas)'
              : 'Salvar Sincronização'}
        </button>
        <button
          type="button"
          onClick={onNextStep}
          className="cursor-pointer rounded-xl border border-zinc-700 bg-zinc-800 px-5 py-2.5 text-xs font-bold text-white"
        >
          Avançar para Contrato →
        </button>
      </div>
    </div>
  );
}
