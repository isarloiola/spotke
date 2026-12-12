'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PITCH_MAX_SEMITONES, PITCH_MIN_SEMITONES } from '@spotke/shared';

interface CatalogItem {
  trackId: string;
  title: string;
  artistDisplay: string;
  composerHandle: string;
  genre: string;
  isOriginal: boolean;
  durationMs: number;
  socialLinks: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
}

interface QueueItemView {
  id: string;
  trackId: string;
  trackTitle: string;
  artistDisplay: string;
  composerHandle: string;
  isOriginal: boolean;
  socialLinks: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
  singerName: string;
  tableLabel?: string;
  pitchSemitones: number;
  status: string;
  position: number;
}

interface QueueSnapshot {
  bar: {
    id: string;
    slug: string;
    name: string;
    moderationMode: boolean;
    maxActiveRequestsPerGuest: number;
  };
  nowPlaying: QueueItemView | null;
  queued: QueueItemView[];
  pendingApproval: QueueItemView[];
  lastCompleted: QueueItemView | null;
  myActiveRequestsCount: number;
}

export interface MesaClientProps {
  barSlug: string;
  initialTable?: string;
}

function formatDuration(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function MesaClient({ barSlug, initialTable = '' }: MesaClientProps) {
  const [singerName, setSingerName] = useState('');
  const [tableLabel, setTableLabel] = useState(initialTable);
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyOriginals, setOnlyOriginals] = useState(false);
  const [selectedPitch, setSelectedPitch] = useState(0);

  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [applausePulse, setApplausePulse] = useState<number>(0);
  const [engagedPlatform, setEngagedPlatform] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchCatalog = useCallback(
    async (q: string, originals: boolean) => {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (originals) params.set('onlyOriginals', 'true');
      const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/catalog?${params}`);
      if (res.ok) {
        const data = (await res.json()) as { items: CatalogItem[] };
        setCatalog(data.items);
      }
    },
    [barSlug],
  );

  const fetchQueue = useCallback(async () => {
    const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as QueueSnapshot;
      setQueue(data);
    }
  }, [barSlug]);

  useEffect(() => {
    try {
      const savedName = localStorage.getItem('spotke_guest_name');
      if (savedName) setSingerName(savedName);
    } catch {
      // Ignora restrição de storage
    }
    void fetchQueue();
    void fetchCatalog('', false);
  }, [fetchCatalog, fetchQueue]);

  // Busca com debounce suave
  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      void fetchCatalog(searchQuery, onlyOriginals);
    }, 180);
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [searchQuery, onlyOriginals, fetchCatalog]);

  // Atualizações ao vivo via Broadcast SSE
  useEffect(() => {
    const es = new EventSource(`/api/v1/bars/${encodeURIComponent(barSlug)}/stream`);
    es.addEventListener('queue.updated', () => {
      void fetchQueue();
    });
    es.addEventListener('applause.burst', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as { count?: number };
        setApplausePulse((prev) => prev + (payload.count ?? 1));
      } catch {
        // Ignora payload malformado
      }
    });
    return () => {
      es.close();
    };
  }, [barSlug, fetchQueue]);

  const handleRequestTrack = async (track: CatalogItem) => {
    const cleanName = singerName.trim();
    if (!cleanName) {
      setFeedback({ type: 'err', text: 'Digite seu nome ou apelido acima antes de pedir!' });
      return;
    }

    try {
      localStorage.setItem('spotke_guest_name', cleanName);
    } catch {
      // Ignora
    }

    setSubmittingId(track.trackId);
    setFeedback(null);

    try {
      const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackId: track.trackId,
          singerName: cleanName,
          tableLabel: tableLabel.trim() || undefined,
          pitchSemitones: selectedPitch,
        }),
      });

      const body = (await res.json()) as {
        item?: QueueItemView;
        error?: { message?: string };
      };

      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: body.error?.message ?? 'Não foi possível adicionar a música.',
        });
      } else {
        setFeedback({
          type: 'ok',
          text:
            body.item?.status === 'pending_approval'
              ? `"${track.title}" enviada para aprovação do garçom!`
              : `"${track.title}" entrou na fila!`,
        });
        await fetchQueue();
      }
    } catch {
      setFeedback({ type: 'err', text: 'Falha de conexão com o bar. Tente novamente.' });
    } finally {
      setSubmittingId(null);
    }
  };

  const handleApplause = async () => {
    try {
      await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/applause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queueItemId: queue?.nowPlaying?.id,
          count: 1,
        }),
      });
      setApplausePulse((c) => c + 1);
    } catch {
      // Silencioso para não travar interação
    }
  };

  const handleSocialClick = async (
    trackId: string,
    platform: 'instagram' | 'spotify' | 'tiktok',
    url?: string,
  ) => {
    if (!queue) return;
    setEngagedPlatform(platform);
    try {
      await fetch('/api/v1/engagement/click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barId: queue.bar.id,
          trackId,
          targetPlatform: platform,
        }),
      });
    } catch {
      // Não bloqueia abertura do perfil
    }
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const featuredComposerItem =
    (queue?.nowPlaying?.isOriginal ? queue.nowPlaying : null) ??
    (queue?.lastCompleted?.isOriginal ? queue.lastCompleted : null);

  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col gap-5 px-4 py-6 pb-16">
      <header className="flex items-center justify-between rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3">
        <div>
          <span className="text-[11px] font-bold tracking-widest text-amber-400 uppercase">
            Spotkê Mesa · Sem App
          </span>
          <h1 className="text-lg font-extrabold text-white">
            {queue?.bar.name ?? 'Karaokê do Bar'}
          </h1>
        </div>
        <div className="text-right text-xs text-zinc-400">
          <p>{queue?.queued.length ?? 0} na fila</p>
          <p>
            Seus pedidos: {queue?.myActiveRequestsCount ?? 0}/
            {queue?.bar.maxActiveRequestsPerGuest ?? 2}
          </p>
        </div>
      </header>

      {/* Tocando agora + Aplausos */}
      <section className="rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/10 to-zinc-900 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[11px] font-bold tracking-widest text-amber-300 uppercase">
              No palco agora
            </span>
            {queue?.nowPlaying ? (
              <>
                <p className="truncate text-base font-extrabold text-white">
                  {queue.nowPlaying.trackTitle}
                </p>
                <p className="text-xs text-zinc-300">
                  Cantando: <strong>{queue.nowPlaying.singerName}</strong>
                  {queue.nowPlaying.tableLabel ? ` (${queue.nowPlaying.tableLabel})` : ''}
                </p>
              </>
            ) : (
              <p className="text-sm text-zinc-300">
                Palco livre! Escolha uma música abaixo para abrir a noite.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleApplause()}
            className="shrink-0 cursor-pointer rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-zinc-950 shadow transition active:scale-95"
          >
            Aplaudir ({applausePulse})
          </button>
        </div>
      </section>

      {/* Card pós-música autoral para seguir o compositor */}
      {featuredComposerItem && (
        <section className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
          <p className="text-[11px] font-bold tracking-widest text-emerald-300 uppercase">
            Descubra o compositor independente
          </p>
          <p className="mt-1 text-sm text-zinc-200">
            Curtiu <strong>{featuredComposerItem.trackTitle}</strong> de{' '}
            <strong>{featuredComposerItem.artistDisplay}</strong> ({featuredComposerItem.composerHandle}
            )?
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {featuredComposerItem.socialLinks.instagram && (
              <button
                type="button"
                onClick={() =>
                  void handleSocialClick(
                    featuredComposerItem.trackId,
                    'instagram',
                    featuredComposerItem.socialLinks.instagram,
                  )
                }
                className="cursor-pointer rounded-lg border border-emerald-400/40 bg-zinc-950/70 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-zinc-900"
              >
                Seguir no Instagram
              </button>
            )}
            {featuredComposerItem.socialLinks.spotify && (
              <button
                type="button"
                onClick={() =>
                  void handleSocialClick(
                    featuredComposerItem.trackId,
                    'spotify',
                    featuredComposerItem.socialLinks.spotify,
                  )
                }
                className="cursor-pointer rounded-lg border border-emerald-400/40 bg-zinc-950/70 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-zinc-900"
              >
                Ouvir no Spotify
              </button>
            )}
            {featuredComposerItem.socialLinks.tiktok && (
              <button
                type="button"
                onClick={() =>
                  void handleSocialClick(
                    featuredComposerItem.trackId,
                    'tiktok',
                    featuredComposerItem.socialLinks.tiktok,
                  )
                }
                className="cursor-pointer rounded-lg border border-emerald-400/40 bg-zinc-950/70 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-zinc-900"
              >
                Ver no TikTok
              </button>
            )}
          </div>
          {engagedPlatform && (
            <p className="mt-2 text-[11px] text-emerald-300">
              Clique registrado no {engagedPlatform} — obrigado por apoiar artistas independentes!
            </p>
          )}
        </section>
      )}

      {/* Identificação rápida sem senha */}
      <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
        <div className="grid grid-cols-3 gap-2">
          <input
            type="text"
            placeholder="Seu nome *"
            value={singerName}
            onChange={(e) => setSingerName(e.target.value)}
            className="col-span-2 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500"
          />
          <input
            type="text"
            placeholder="Mesa"
            value={tableLabel}
            onChange={(e) => setTableLabel(e.target.value)}
            className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500"
          />
        </div>

        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>Tom desejado ao pedir:</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedPitch <= PITCH_MIN_SEMITONES}
              onClick={() => setSelectedPitch((p) => Math.max(PITCH_MIN_SEMITONES, p - 1))}
              className="cursor-pointer rounded border border-zinc-700 px-2.5 py-1 font-bold text-white disabled:opacity-40"
            >
              -1
            </button>
            <span className="w-10 text-center font-bold text-amber-400">
              {selectedPitch > 0 ? `+${selectedPitch}` : selectedPitch} st
            </span>
            <button
              type="button"
              disabled={selectedPitch >= PITCH_MAX_SEMITONES}
              onClick={() => setSelectedPitch((p) => Math.min(PITCH_MAX_SEMITONES, p + 1))}
              className="cursor-pointer rounded border border-zinc-700 px-2.5 py-1 font-bold text-white disabled:opacity-40"
            >
              +1
            </button>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Busca e catálogo */}
      <section className="space-y-3">
        <div className="flex gap-2">
          <input
            type="search"
            placeholder="Buscar música, artista ou trecho..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="flex-1 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm text-white placeholder:text-zinc-500"
          />
          <button
            type="button"
            onClick={() => setOnlyOriginals((v) => !v)}
            className={`cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold transition ${
              onlyOriginals
                ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                : 'border-zinc-700 bg-zinc-900 text-zinc-300'
            }`}
          >
            Autorais
          </button>
        </div>

        <div className="space-y-2">
          {catalog.length === 0 ? (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 text-center text-sm text-zinc-400">
              Nenhuma música encontrada para essa busca.
            </p>
          ) : (
            catalog.map((track) => (
              <div
                key={track.trackId}
                className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-extrabold text-white">{track.title}</p>
                    {track.isOriginal && (
                      <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 uppercase">
                        Autoral
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-zinc-400">
                    {track.artistDisplay} · {track.genre} · {formatDuration(track.durationMs)}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={submittingId === track.trackId}
                  onClick={() => void handleRequestTrack(track)}
                  className="shrink-0 cursor-pointer rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-zinc-950 transition hover:bg-amber-400 disabled:opacity-50"
                >
                  {submittingId === track.trackId ? 'Enviando...' : 'Pedir'}
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Ordem da fila */}
      <section className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4">
        <h2 className="text-xs font-bold tracking-widest text-zinc-400 uppercase">
          Próximos na fila ({queue?.queued.length ?? 0})
        </h2>
        {!queue || queue.queued.length === 0 ? (
          <p className="text-sm text-zinc-500">Ninguém aguardando na fila ainda.</p>
        ) : (
          <ol className="space-y-2">
            {queue.queued.map((item, idx) => (
              <li
                key={item.id}
                className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="mr-2 font-black text-amber-400">#{idx + 1}</span>
                  <span className="font-bold text-white">{item.trackTitle}</span>
                  <span className="text-zinc-400"> — {item.singerName}</span>
                </div>
                {item.pitchSemitones !== 0 && (
                  <span className="shrink-0 text-zinc-400">
                    Tom {item.pitchSemitones > 0 ? `+${item.pitchSemitones}` : item.pitchSemitones}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
