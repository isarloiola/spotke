'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type BatchStatus = 'running' | 'completed' | 'cancelled' | 'interrupted';
type BatchItemStatus =
  | 'pending'
  | 'downloading'
  | 'enriching_artist'
  | 'fetching_lyrics'
  | 'processing_gpu'
  | 'done'
  | 'failed'
  | 'skipped';

interface BatchItemView {
  index: number;
  videoId: string;
  url: string;
  title: string;
  artistDisplay: string;
  durationSec: number | null;
  status: BatchItemStatus;
  trackId: string | null;
  lyricsSource: 'lrclib' | 'lyrics.ovh' | 'whisper-auto' | 'none';
  message: string;
  error: string | null;
}

interface BatchJobView {
  id: string;
  sourceUrl: string;
  isPlaylist: boolean;
  playlistTitle: string;
  genre: string;
  language: string;
  skipExisting: boolean;
  autoProcess: boolean;
  status: BatchStatus;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  items: BatchItemView[];
}

interface PlaylistPreviewView {
  isPlaylist: boolean;
  isChannelPlaylists?: boolean;
  playlistTitle: string;
  totalFound: number;
  newCount: number;
  existingCount: number;
  excludedPlaylists?: string[];
  excludedCounts?: {
    unavailable: number;
    duplicate: number;
    duration_out_of_range: number;
    non_music_title: number;
  };
  entries: Array<{
    videoId: string;
    url: string;
    title: string;
    artistDisplay: string;
    durationSec: number | null;
    playlistTitle?: string;
    alreadyImported: boolean;
  }>;
}

interface YouTubeBatchImporterProps {
  onTracksUpdated: () => void;
  onOpenTrack: (trackId: string) => void;
}

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Automático (IA detecta)' },
  { value: 'pt-BR', label: 'Português (pt-BR)' },
  { value: 'en-US', label: 'Inglês (en-US)' },
  { value: 'es-ES', label: 'Espanhol (es-ES)' },
  { value: 'en+es', label: 'Bilíngue: Inglês + Espanhol' },
  { value: 'pt+en', label: 'Bilíngue: Português + Inglês' },
  { value: 'pt+es', label: 'Bilíngue: Português + Espanhol' },
] as const;

const STATUS_BADGE: Record<BatchItemStatus, { label: string; cls: string }> = {
  pending: { label: 'Na fila', cls: 'bg-zinc-800 text-zinc-300' },
  downloading: { label: 'Baixando MP3', cls: 'bg-sky-500/20 text-sky-300' },
  enriching_artist: { label: 'Buscando artista', cls: 'bg-fuchsia-500/20 text-fuchsia-300' },
  fetching_lyrics: { label: 'Buscando letra', cls: 'bg-indigo-500/20 text-indigo-300' },
  processing_gpu: { label: 'GTX 1050 Ti', cls: 'bg-amber-500/20 text-amber-300' },
  done: { label: 'Pronta p/ revisar', cls: 'bg-emerald-500/20 text-emerald-300' },
  failed: { label: 'Falhou', cls: 'bg-rose-500/20 text-rose-300' },
  skipped: { label: 'Pulada', cls: 'bg-zinc-800 text-zinc-500' },
};

const LYRICS_SOURCE_LABEL: Record<BatchItemView['lyricsSource'], string> = {
  lrclib: 'Letra: LRCLIB',
  'lyrics.ovh': 'Letra: lyrics.ovh',
  'whisper-auto': 'Letra: Whisper IA',
  none: '',
};

function formatSec(sec: number | null): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function YouTubeBatchImporter({
  onTracksUpdated,
  onOpenTrack,
}: YouTubeBatchImporterProps) {
  const [url, setUrl] = useState('');
  const [genre, setGenre] = useState('Repertório');
  const [language, setLanguage] = useState('auto');
  const [maxItems, setMaxItems] = useState(50);
  const [skipExisting, setSkipExisting] = useState(true);

  const [preview, setPreview] = useState<PlaylistPreviewView | null>(null);
  const [batches, setBatches] = useState<BatchJobView[]>([]);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [startBusy, setStartBusy] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const lastDoneCountRef = useRef(0);
  const onTracksUpdatedRef = useRef(onTracksUpdated);
  onTracksUpdatedRef.current = onTracksUpdated;

  const fetchBatches = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/tracks/youtube-batch', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { batches?: BatchJobView[] };
      const list = data.batches ?? [];
      setBatches(list);

      const doneSum = list.reduce(
        (acc, b) => acc + b.items.filter((i) => i.status === 'done').length,
        0,
      );
      if (doneSum > lastDoneCountRef.current) {
        lastDoneCountRef.current = doneSum;
        onTracksUpdatedRef.current();
      } else if (lastDoneCountRef.current === 0 && doneSum > 0) {
        lastDoneCountRef.current = doneSum;
      }
    } catch {
      // Silencioso no polling em background
    }
  }, []);

  useEffect(() => {
    void fetchBatches();
  }, [fetchBatches]);

  const hasRunningBatch = batches.some((b) => b.status === 'running');

  useEffect(() => {
    if (!hasRunningBatch) return;
    const timer = setInterval(() => {
      void fetchBatches();
    }, 2_500);
    return () => clearInterval(timer);
  }, [hasRunningBatch, fetchBatches]);

  const handlePreview = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setPreview(null);
    setPreviewBusy(true);
    try {
      const res = await fetch('/api/v1/tracks/youtube-batch/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), maxItems }),
      });
      const data = (await res.json()) as {
        preview?: PlaylistPreviewView;
        error?: { message?: string };
      };
      if (!res.ok || !data.preview) {
        throw new Error(data.error?.message ?? 'Não foi possível ler o link do YouTube.');
      }
      setPreview(data.preview);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao inspecionar link do YouTube.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleStartBatch = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setStartBusy(true);
    try {
      const res = await fetch('/api/v1/tracks/youtube-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: url.trim(),
          genre: genre.trim() || 'Repertório',
          language,
          maxItems,
          skipExisting,
          autoProcess: true,
        }),
      });
      const data = (await res.json()) as {
        batch?: BatchJobView;
        error?: { message?: string };
      };
      if (!res.ok || !data.batch) {
        throw new Error(data.error?.message ?? 'Não foi possível iniciar o lote do YouTube.');
      }
      setPreview(null);
      setUrl('');
      setInfoMsg(
        `Lote iniciado com ${data.batch.items.length} música(s). O processamento na GTX 1050 Ti vai rodar em segundo plano e salvar tudo para revisão.`,
      );
      await fetchBatches();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao iniciar importação em lote.');
    } finally {
      setStartBusy(false);
    }
  };

  const handleCancelBatch = async (batchId: string) => {
    setCancelBusy(true);
    try {
      const res = await fetch(`/api/v1/tracks/youtube-batch/${encodeURIComponent(batchId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setInfoMsg('Cancelamento solicitado. Aguarde a interrupção da faixa atual.');
        await fetchBatches();
      }
    } finally {
      setCancelBusy(false);
    }
  };

  const latestBatch = batches[0] ?? null;
  const doneCount =
    latestBatch?.items.filter((i) => i.status === 'done').length ?? 0;
  const failedCount =
    latestBatch?.items.filter((i) => i.status === 'failed').length ?? 0;
  const skippedCount =
    latestBatch?.items.filter((i) => i.status === 'skipped').length ?? 0;
  const totalCount = latestBatch?.items.length ?? 0;
  const finishedCount = doneCount + failedCount + skippedCount;
  const overallPct =
    totalCount > 0 ? Math.round((finishedCount / totalCount) * 100) : 0;

  return (
    <section className="space-y-4 rounded-2xl border border-amber-500/35 bg-gradient-to-br from-amber-500/10 via-zinc-950 to-zinc-950 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="text-[10px] font-bold tracking-widest text-amber-400 uppercase">
            YouTube &amp; Playlists em Lote (GTX 1050 Ti)
          </span>
          <h3 className="text-lg font-black text-white">
            Baixar Playlist ou Música do YouTube e Converter Automaticamente
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            Cole um link de música ou playlist inteira. O estúdio baixa o MP3, busca a letra (ou
            transcreve com Whisper IA se não achar), separa voz x instrumental, normaliza (-14 LUFS)
            e salva tudo em <strong>Pronta para revisão</strong> para você apenas conferir depois.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      {infoMsg && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200"
        >
          {infoMsg}
        </div>
      )}

      <div className="space-y-3">
        <div>
          <label
            htmlFor="youtube-batch-url"
            className="mb-1 block text-xs font-bold text-zinc-300"
          >
            Link do vídeo ou playlist do YouTube *
          </label>
          <input
            id="youtube-batch-url"
            type="url"
            placeholder="https://www.youtube.com/@usuario/playlists ou .../playlist?list=..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label
              htmlFor="youtube-batch-language"
              className="mb-1 block text-[11px] font-bold text-zinc-400"
            >
              Idioma das letras
            </label>
            <select
              id="youtube-batch-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="youtube-batch-genre"
              className="mb-1 block text-[11px] font-bold text-zinc-400"
            >
              Gênero padrão
            </label>
            <input
              id="youtube-batch-genre"
              type="text"
              maxLength={60}
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
            />
          </div>

          <div>
            <label
              htmlFor="youtube-batch-max"
              className="mb-1 block text-[11px] font-bold text-zinc-400"
            >
              Máximo de músicas
            </label>
            <input
              id="youtube-batch-max"
              type="number"
              min={1}
              max={1000}
              value={maxItems}
              onChange={(e) =>
                setMaxItems(Math.max(1, Math.min(1000, Number(e.target.value) || 50)))
              }
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={skipExisting}
              onChange={(e) => setSkipExisting(e.target.checked)}
              className="accent-amber-500"
            />
            Pular músicas que já estão no estúdio
          </label>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={previewBusy || startBusy || url.trim().length < 10}
              onClick={() => void handlePreview()}
              className="cursor-pointer rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-bold text-zinc-200 transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {previewBusy ? 'Lendo link...' : 'Pré-visualizar Playlist'}
            </button>
            <button
              type="button"
              disabled={startBusy || previewBusy || url.trim().length < 10}
              onClick={() => void handleStartBatch()}
              className="cursor-pointer rounded-xl bg-amber-500 px-4 py-2 text-xs font-black text-zinc-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {startBusy
                ? 'Iniciando lote...'
                : 'Baixar, Converter e Salvar Tudo'}
            </button>
          </div>
        </div>
      </div>

      {/* Pré-visualização antes de iniciar */}
      {preview && (
        <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-black text-white">{preview.playlistTitle}</p>
              <p className="text-zinc-400">
                {preview.totalFound} música(s) válida(s) ·{' '}
                <span className="text-emerald-300">{preview.newCount} nova(s)</span>
                {preview.existingCount > 0 && (
                  <>
                    {' '}
                    · <span className="text-zinc-400">{preview.existingCount} já importada(s)</span>
                  </>
                )}
              </p>
              {((preview.excludedPlaylists?.length ?? 0) > 0 ||
                (preview.excludedCounts &&
                  preview.excludedCounts.non_music_title +
                    preview.excludedCounts.duration_out_of_range >
                    0)) && (
                <p className="mt-0.5 text-[11px] text-amber-300/90">
                  Filtrado automaticamente:{' '}
                  {preview.excludedPlaylists && preview.excludedPlaylists.length > 0
                    ? `playlists ignoradas (${preview.excludedPlaylists.join(', ')})`
                    : ''}
                  {preview.excludedCounts &&
                  preview.excludedCounts.non_music_title +
                    preview.excludedCounts.duration_out_of_range >
                    0
                    ? ` · ${preview.excludedCounts.non_music_title} não-música(s) · ${preview.excludedCounts.duration_out_of_range} fora da duração`
                    : ''}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="text-[11px] text-zinc-400 hover:text-zinc-200"
            >
              Ocultar prévia
            </button>
          </div>

          <ul className="max-h-48 space-y-1 overflow-y-auto pr-1">
            {preview.entries.map((entry, idx) => (
              <li
                key={`${entry.url}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-lg bg-zinc-950/80 px-2.5 py-1.5"
              >
                <span className="truncate text-zinc-200">
                  {idx + 1}. {entry.artistDisplay} — {entry.title}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-[11px]">
                  {entry.durationSec ? (
                    <span className="text-zinc-500">{formatSec(entry.durationSec)}</span>
                  ) : null}
                  {entry.alreadyImported ? (
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-400">
                      Já no estúdio
                    </span>
                  ) : (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                      Nova
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Acompanhamento do lote mais recente */}
      {latestBatch && (
        <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-black text-white">
                Lote atual: {latestBatch.playlistTitle}
              </p>
              <p className="text-[11px] text-zinc-400">
                {doneCount}/{totalCount} pronta(s) para revisar
                {failedCount > 0 ? ` · ${failedCount} falha(s)` : ''}
                {skippedCount > 0 ? ` · ${skippedCount} pulada(s)` : ''} · Status:{' '}
                <strong className="text-zinc-200">
                  {latestBatch.status === 'running'
                    ? 'Convertendo em fila'
                    : latestBatch.status === 'completed'
                      ? 'Concluído'
                      : latestBatch.status === 'cancelled'
                        ? 'Cancelado'
                        : 'Interrompido'}
                </strong>
              </p>
            </div>

            {latestBatch.status === 'running' && (
              <button
                type="button"
                disabled={cancelBusy || latestBatch.cancelRequested}
                onClick={() => void handleCancelBatch(latestBatch.id)}
                className="cursor-pointer rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-[11px] font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
              >
                {latestBatch.cancelRequested ? 'Cancelando...' : 'Cancelar Lote'}
              </button>
            )}
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full bg-amber-400 transition-all duration-500"
              style={{ width: `${overallPct}%` }}
            />
          </div>

          <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {latestBatch.items.map((item) => {
              const badge = STATUS_BADGE[item.status];
              const lyrLabel = LYRICS_SOURCE_LABEL[item.lyricsSource];
              return (
                <li
                  key={`${latestBatch.id}-${item.index}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/70 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-bold text-zinc-100">
                        {item.index}. {item.artistDisplay} — {item.title}
                      </span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {lyrLabel && (
                        <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                          {lyrLabel}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-400">{item.message}</p>
                  </div>

                  {item.trackId && (item.status === 'done' || item.status === 'skipped') && (
                    <button
                      type="button"
                      onClick={() => onOpenTrack(item.trackId!)}
                      className="cursor-pointer rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      Revisar / Corrigir
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
