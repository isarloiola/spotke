'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { QrCodeSvg } from '@spotke/ui';

interface QueueItemView {
  id: string;
  trackTitle: string;
  artistDisplay: string;
  singerName: string;
  tableLabel?: string;
  status: string;
}

interface QueueSnapshot {
  bar: {
    id: string;
    slug: string;
    name: string;
    moderationMode: boolean;
  };
  nowPlaying: QueueItemView | null;
  queued: QueueItemView[];
  pendingApproval: QueueItemView[];
}

interface BarDeviceView {
  id: string;
  name: string;
  appVersion: string | null;
  cachedTracksCount: number;
  lastHeartbeatAt: string | null;
}

interface PromotionView {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  displaySeconds: number;
  isActive: boolean;
}

interface CatalogTrackView {
  trackId: string;
  title: string;
  artistDisplay: string;
  genre: string;
  isOriginal: boolean;
  hasRealAudio?: boolean;
  musicalKey?: string;
}

export function BarPanelClient({ barSlug = 'bar-piloto' }: { barSlug?: string }) {
  const router = useRouter();
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [devices, setDevices] = useState<BarDeviceView[]>([]);
  const [promotions, setPromotions] = useState<PromotionView[]>([]);
  const [moderationMode, setModerationMode] = useState(false);

  const [pairingCode, setPairingCode] = useState('');
  const [deviceName, setDeviceName] = useState('TV Salão Principal');
  const [promoTitle, setPromoTitle] = useState('');
  const [promoSubtitle, setPromoSubtitle] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogTrackView[]>([]);
  const [confirmDeleteTrackId, setConfirmDeleteTrackId] = useState<string | null>(null);
  const [deletingTrackId, setDeletingTrackId] = useState<string | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [youtubeLanguage, setYoutubeLanguage] = useState<'auto' | 'pt-BR' | 'en-US' | 'es-ES'>(
    'auto',
  );
  const [downloadingYouTube, setDownloadingYouTube] = useState(false);
  const [youtubeError, setYoutubeError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const [qRes, dRes, pRes, cRes] = await Promise.all([
      fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, { cache: 'no-store' }),
      fetch(`/api/v1/bar/devices/pair/confirm?barSlug=${encodeURIComponent(barSlug)}`, {
        cache: 'no-store',
      }),
      fetch(`/api/v1/bar/promotions?barSlug=${encodeURIComponent(barSlug)}`, { cache: 'no-store' }),
      fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/catalog?limit=100`, { cache: 'no-store' }),
    ]);

    if (qRes.ok) {
      const qData = (await qRes.json()) as QueueSnapshot;
      setQueue(qData);
      setModerationMode(qData.bar.moderationMode);
    }
    if (dRes.ok) {
      const dData = (await dRes.json()) as { devices: BarDeviceView[] };
      setDevices(dData.devices);
    }
    if (pRes.ok) {
      const pData = (await pRes.json()) as {
        moderationMode: boolean;
        promotions: PromotionView[];
      };
      setPromotions(pData.promotions);
      setModerationMode(pData.moderationMode);
    }
    if (cRes.ok) {
      const cData = (await cRes.json()) as { items: CatalogTrackView[] };
      setCatalog(cData.items);
    }
  }, [barSlug]);

  useEffect(() => {
    void loadAll();
    const es = new EventSource(`/api/v1/bars/${encodeURIComponent(barSlug)}/stream`);
    es.addEventListener('queue.updated', () => void loadAll());
    es.addEventListener('promotions.updated', () => void loadAll());
    es.addEventListener('catalog.updated', () => void loadAll());
    return () => es.close();
  }, [barSlug, loadAll]);

  const handleQueueAction = async (
    itemId: string,
    action: 'approve' | 'skip' | 'cancel' | 'move_up',
  ) => {
    await fetch(`/api/v1/bar/queue/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    await loadAll();
  };

  const handleToggleModeration = async () => {
    const next = !moderationMode;
    const res = await fetch('/api/v1/bar/promotions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'set_moderation',
        barSlug,
        moderationMode: next,
      }),
    });
    if (res.ok) {
      setModerationMode(next);
      setStatusMessage(next ? 'Fila em modo moderado.' : 'Fila em modo livre.');
      await loadAll();
    }
  };

  const handlePairDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    const res = await fetch('/api/v1/bar/devices/pair/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        barSlug,
        pairingCode: pairingCode.trim().toUpperCase(),
        deviceName: deviceName.trim() || 'TV Principal',
      }),
    });

    const data = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setStatusMessage(data.error?.message ?? 'Erro ao parear TV.');
      return;
    }

    setPairingCode('');
    setStatusMessage('TV pareada com sucesso!');
    await loadAll();
  };

  const handleCreatePromotion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoTitle.trim() || !promoSubtitle.trim()) return;

    const res = await fetch('/api/v1/bar/promotions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        barSlug,
        title: promoTitle.trim(),
        subtitle: promoSubtitle.trim(),
      }),
    });

    if (res.ok) {
      setPromoTitle('');
      setPromoSubtitle('');
      setStatusMessage('Banner promocional adicionado na rotação da TV.');
      await loadAll();
    }
  };

  const handleTogglePromo = async (promotionId: string) => {
    await fetch('/api/v1/bar/promotions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'toggle_promotion', promotionId }),
    });
    await loadAll();
  };

  const handleDeleteCatalogTrack = async (track: CatalogTrackView) => {
    setStatusMessage(null);
    setDeletingTrackId(track.trackId);
    try {
      const res = await fetch(`/api/v1/tracks/${encodeURIComponent(track.trackId)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setStatusMessage(data.error?.message ?? 'Erro ao excluir música do catálogo.');
        return;
      }
      setConfirmDeleteTrackId(null);
      setStatusMessage(`Música "${track.title}" excluída do catálogo.`);
      await loadAll();
    } catch {
      setStatusMessage('Falha de comunicação ao excluir música do catálogo.');
    } finally {
      setDeletingTrackId(null);
    }
  };

  const handleImportFromYouTube = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!youtubeUrl.trim()) return;
    setYoutubeError(null);
    setStatusMessage(null);
    setDownloadingYouTube(true);

    try {
      const res = await fetch('/api/v1/tracks/youtube-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: youtubeUrl.trim(),
          language: youtubeLanguage,
        }),
      });
      const data = (await res.json()) as {
        track?: { id: string; title: string };
        error?: { message?: string };
      };
      if (!res.ok || !data.track) {
        setYoutubeError(
          data.error?.message ?? 'Não foi possível baixar o áudio deste link do YouTube.',
        );
        return;
      }

      router.push(`/compositor?trackId=${encodeURIComponent(data.track.id)}&step=lyrics`);
    } catch {
      setYoutubeError('Falha de comunicação ao baixar áudio do YouTube.');
    } finally {
      setDownloadingYouTube(false);
    }
  };

  const [mesaUrl, setMesaUrl] = useState(`https://app.spotke.com.br/m/${barSlug}`);

  useEffect(() => {
    setMesaUrl(`${window.location.origin}/m/${barSlug}`);
  }, [barSlug]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <span className="text-xs font-bold tracking-widest text-emerald-400 uppercase">
            Painel do Estabelecimento
          </span>
          <h1 className="text-3xl font-black text-white">{queue?.bar.name ?? 'Spotkê Bar'}</h1>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void handleToggleModeration()}
            className={`cursor-pointer rounded-xl border px-4 py-2 text-xs font-bold transition ${
              moderationMode
                ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                : 'border-zinc-700 bg-zinc-900 text-zinc-200'
            }`}
          >
            {moderationMode ? 'Modo Moderado: Ativo' : 'Modo Livre: Ativo'}
          </button>
          <a
            href="/compositor"
            className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-bold text-sky-300 hover:bg-sky-500/25"
          >
            Portal / Estúdio →
          </a>
          <a
            href={`/m/${barSlug}`}
            target="_blank"
            rel="noreferrer"
            className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-zinc-950 hover:bg-amber-400"
          >
            Abrir Web App da Mesa
          </a>
        </div>
      </header>

      {statusMessage && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-sm text-emerald-200">
          {statusMessage}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Coluna esquerda: Fila do Karaokê + Catálogo do Bar */}
        <div className="space-y-6 lg:col-span-7">
          <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-extrabold text-white">Fila do Karaokê</h2>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Fila Automática Ativa — a TV inicia e avança sozinha
            </span>
          </div>

          {queue?.nowPlaying && (
            <div className="flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
              <div>
                <span className="text-[11px] font-bold text-amber-300 uppercase">
                  No palco agora (automático)
                </span>
                <p className="text-base font-extrabold text-white">{queue.nowPlaying.trackTitle}</p>
                <p className="text-xs text-zinc-300">
                  {queue.nowPlaying.singerName}
                  {queue.nowPlaying.tableLabel ? ` · ${queue.nowPlaying.tableLabel}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleQueueAction(queue.nowPlaying!.id, 'skip')}
                className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-amber-500"
              >
                Pular (emergência)
              </button>
            </div>
          )}

          {queue && queue.pendingApproval.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold tracking-wider text-amber-400 uppercase">
                Aguardando Aprovação ({queue.pendingApproval.length})
              </h3>
              {queue.pendingApproval.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3"
                >
                  <div>
                    <p className="text-sm font-bold text-white">{item.trackTitle}</p>
                    <p className="text-xs text-zinc-400">
                      {item.singerName} {item.tableLabel ? `· ${item.tableLabel}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleQueueAction(item.id, 'approve')}
                      className="cursor-pointer rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-zinc-950"
                    >
                      Aprovar
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQueueAction(item.id, 'cancel')}
                      className="cursor-pointer rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300"
                    >
                      Recusar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <h3 className="text-xs font-bold tracking-wider text-zinc-400 uppercase">
              A seguir ({queue?.queued.length ?? 0})
            </h3>
            {!queue || queue.queued.length === 0 ? (
              <p className="text-sm text-zinc-500">Sem pedidos aguardando no momento.</p>
            ) : (
              queue.queued.map((item, idx) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3"
                >
                  <div>
                    <p className="text-sm font-bold text-white">
                      <span className="mr-2 text-amber-400">#{idx + 1}</span>
                      {item.trackTitle}
                    </p>
                    <p className="text-xs text-zinc-400">
                      {item.singerName} {item.tableLabel ? `· ${item.tableLabel}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-1.5 text-xs">
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleQueueAction(item.id, 'move_up')}
                        className="cursor-pointer rounded border border-zinc-700 px-2.5 py-1 text-zinc-200 hover:bg-zinc-800"
                      >
                        Subir
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleQueueAction(item.id, 'cancel')}
                      className="cursor-pointer rounded border border-zinc-700 px-2.5 py-1 text-zinc-400 hover:border-rose-500/40 hover:text-rose-300"
                    >
                      Remover
                    </button>
                  </div>
                </div>
                ))
              )}
            </div>
          </section>

          <section className="space-y-3 rounded-2xl border border-sky-500/35 bg-sky-500/5 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[10px] font-bold tracking-widest text-sky-400 uppercase">
                  Inserir Música (YouTube → Karaokê IA)
                </span>
                <h2 className="text-lg font-extrabold text-white">
                  Baixar MP3 do YouTube e Sincronizar
                </h2>
              </div>
              <span className="rounded-full bg-sky-500/15 px-2.5 py-1 text-[10px] font-bold text-sky-300">
                PT-BR · Inglês · Espanhol
              </span>
            </div>

            <form onSubmit={(e) => void handleImportFromYouTube(e)} className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-12">
                <input
                  type="url"
                  required
                  placeholder="Cole o link do YouTube (ex.: https://www.youtube.com/watch?v=...)"
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white sm:col-span-8"
                />
                <select
                  value={youtubeLanguage}
                  onChange={(e) =>
                    setYoutubeLanguage(
                      e.target.value as 'auto' | 'pt-BR' | 'en-US' | 'es-ES',
                    )
                  }
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-white sm:col-span-4"
                >
                  <option value="auto">Idioma: Automático</option>
                  <option value="pt-BR">Português (PT-BR)</option>
                  <option value="en-US">Inglês (EN)</option>
                  <option value="es-ES">Espanhol (ES)</option>
                </select>
              </div>

              {youtubeError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                  {youtubeError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-zinc-400">
                  Baixa o MP3 e já abre a tela para colar a letra e rodar a GTX 1050 Ti. Use apenas
                  obras autorizadas/licenciadas em operação comercial (ECAD).
                </p>
                <button
                  type="submit"
                  disabled={downloadingYouTube}
                  className="cursor-pointer rounded-xl bg-sky-500 px-4 py-2 text-xs font-extrabold text-zinc-950 transition hover:bg-sky-400 disabled:opacity-50"
                >
                  {downloadingYouTube
                    ? 'Baixando áudio MP3 do YouTube...'
                    : 'Baixar MP3 e Inserir Letra →'}
                </button>
              </div>
            </form>
          </section>

          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold text-white">
                Catálogo do Bar ({catalog.length})
              </h2>
              <span className="text-xs text-zinc-400">
                Exclua músicas de teste para limpar a busca e o Player
              </span>
            </div>

            {catalog.length === 0 ? (
              <p className="text-sm text-zinc-500">Nenhuma música disponível neste bar.</p>
            ) : (
              <div className="space-y-2">
                {catalog.map((track) => (
                  <div
                    key={track.trackId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-white">{track.title}</p>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                            track.hasRealAudio
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-zinc-800 text-zinc-300'
                          }`}
                        >
                          {track.hasRealAudio ? 'Áudio Real' : 'Demo'}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400">
                        {track.artistDisplay} · {track.genre}
                        {track.musicalKey ? ` · ${track.musicalKey}` : ''}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 text-xs">
                      {confirmDeleteTrackId === track.trackId ? (
                        <>
                          <button
                            type="button"
                            disabled={deletingTrackId === track.trackId}
                            onClick={() => void handleDeleteCatalogTrack(track)}
                            className="cursor-pointer rounded-lg bg-rose-500 px-2.5 py-1 font-extrabold text-white hover:bg-rose-400 disabled:opacity-50"
                          >
                            {deletingTrackId === track.trackId ? 'Excluindo...' : 'Confirmar'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingTrackId === track.trackId}
                            onClick={() => setConfirmDeleteTrackId(null)}
                            className="cursor-pointer rounded-lg border border-zinc-700 px-2.5 py-1 font-bold text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTrackId(track.trackId)}
                          className="cursor-pointer rounded-lg border border-zinc-700 px-2.5 py-1 font-bold text-rose-400 hover:border-rose-500/50 hover:text-rose-300"
                        >
                          Excluir
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Coluna direita: Pareamento TV Box + Banners + QR Code */}
        <div className="space-y-6 lg:col-span-5">
          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
            <h2 className="text-base font-extrabold text-white">Parear TV Box / Player</h2>
            <form onSubmit={(e) => void handlePairDevice(e)} className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  maxLength={6}
                  placeholder="Código (6 dígitos)"
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value.toUpperCase())}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm uppercase text-white"
                />
                <input
                  type="text"
                  placeholder="Nome da TV"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <button
                type="submit"
                className="w-full cursor-pointer rounded-xl bg-emerald-500 py-2 text-xs font-extrabold text-zinc-950 hover:bg-emerald-400"
              >
                Confirmar Pareamento da TV
              </button>
            </form>

            {devices.length > 0 && (
              <div className="space-y-1.5 pt-2">
                <p className="text-xs font-bold text-zinc-400 uppercase">TVs Conectadas</p>
                {devices.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
                  >
                    <span className="font-semibold text-white">{d.name}</span>
                    <span className="text-zinc-400">
                      {d.lastHeartbeatAt ? `Online (${d.cachedTracksCount} faixas)` : 'Aguardando sync'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
            <h2 className="text-base font-extrabold text-white">Banners Promocionais na TV</h2>
            <form onSubmit={(e) => void handleCreatePromotion(e)} className="space-y-2">
              <input
                type="text"
                placeholder="Título (ex.: Double Chopp até 21h)"
                value={promoTitle}
                onChange={(e) => setPromoTitle(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              />
              <input
                type="text"
                placeholder="Subtítulo ou regra da promoção"
                value={promoSubtitle}
                onChange={(e) => setPromoSubtitle(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              />
              <button
                type="submit"
                className="w-full cursor-pointer rounded-xl border border-zinc-700 bg-zinc-800 py-2 text-xs font-bold text-white hover:border-amber-500"
              >
                + Adicionar Banner
              </button>
            </form>

            <div className="space-y-2">
              {promotions.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 pr-2">
                    <p className="truncate font-bold text-white">{p.title}</p>
                    <p className="truncate text-zinc-400">{p.subtitle}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleTogglePromo(p.id)}
                    className={`shrink-0 cursor-pointer rounded px-2 py-1 font-bold ${
                      p.isActive
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    {p.isActive ? 'Ativo' : 'Pausado'}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="flex items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
            <QrCodeSvg value={mesaUrl} size={96} title="QR Code das mesas" />
            <div className="min-w-0 text-xs">
              <p className="font-bold text-amber-400 uppercase">QR Code das Mesas</p>
              <p className="mt-1 text-zinc-300">
                Imprima e cole nas mesas para os clientes pedirem músicas sem app.
              </p>
              <p className="mt-1 break-all text-zinc-500">{mesaUrl}</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
