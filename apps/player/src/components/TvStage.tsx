import { memo } from 'react';
import type { KaraokeEngineState } from '@spotke/audio-engine';
import { KaraokeLyricsView, QrCodeSvg } from '@spotke/ui';
import type {
  BarPromotionBanner,
  CachedTrackRecord,
  LocalQueueItem,
} from '../storage/db.js';
import type { StorageDiagnostics } from '../storage/opfs.js';

export type StageMode = 'playing' | 'stories' | 'intermission';

export interface TvStageProps {
  barName: string;
  barSlug: string;
  qrBaseUrl: string | null;
  isOnline: boolean;
  syncConnected: boolean;
  isPaired: boolean;
  stageMode: StageMode;
  currentItem: LocalQueueItem | null;
  currentTrack: CachedTrackRecord | null;
  lastFinishedTrack: CachedTrackRecord | null;
  lastFinishedSinger: string | null;
  upcomingQueue: Array<{ item: LocalQueueItem; track: CachedTrackRecord | undefined }>;
  activePromotion: BarPromotionBanner | null;
  engineState: KaraokeEngineState;
  cachedTracksCount: number;
  pendingOutboxCount: number;
  storageDiagnostics: StorageDiagnostics | null;
  applauseCount: number;
  onStartPlayback: () => void;
  onToggleOperator: () => void;
  onTriggerApplause: () => void;
  onNextFromStories: () => void;
}

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

export const TvStage = memo(function TvStage({
  barName,
  barSlug,
  qrBaseUrl,
  isOnline,
  syncConnected,
  isPaired,
  stageMode,
  currentItem,
  currentTrack,
  lastFinishedTrack,
  lastFinishedSinger,
  upcomingQueue,
  activePromotion,
  engineState,
  cachedTracksCount,
  pendingOutboxCount,
  storageDiagnostics,
  applauseCount,
  onStartPlayback,
  onToggleOperator,
  onTriggerApplause,
  onNextFromStories,
}: TvStageProps) {
  const effectiveBase = (qrBaseUrl ?? 'https://app.spotke.com.br').replace(/\/+$/, '');
  const qrUrl = `${effectiveBase}/m/${barSlug}`;
  const progressPct =
    engineState.durationMs > 0
      ? Math.min(100, Math.round((engineState.currentTimeMs / engineState.durationMs) * 1000) / 10)
      : 0;

  return (
    <div className="relative flex h-full w-full flex-col justify-between bg-radial from-zinc-900 via-zinc-950 to-black text-zinc-100">
      {/* Barra superior discreta */}
      <header className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-950/70 px-6 py-3 backdrop-blur">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 text-sm font-black text-zinc-950">
              SK
            </span>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">{barName}</h1>
              <p className="text-xs text-zinc-400">
                Spotkê Player · Áudio normalizado -14 LUFS · Mic direto na mesa de som
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium ${
              syncConnected
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : isOnline
                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                syncConnected ? 'bg-emerald-400' : isOnline ? 'bg-sky-400' : 'bg-amber-400'
              }`}
            />
            {syncConnected
              ? isPaired
                ? 'Sincronizado (Pareado)'
                : 'Sincronizado ao vivo'
              : isOnline
                ? 'Cache Local (Aguardando servidor)'
                : 'Modo Offline Ativo'}
          </span>

          <span className="rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-zinc-300">
            Cache {storageDiagnostics?.backend === 'opfs' ? 'OPFS' : 'Local'}: {cachedTracksCount}{' '}
            faixas
          </span>

          {applauseCount > 0 && (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 font-bold text-amber-300">
              Aplausos: {applauseCount}
            </span>
          )}

          {pendingOutboxCount > 0 && (
            <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-sky-300">
              Outbox pendente: {pendingOutboxCount}
            </span>
          )}

          <button
            type="button"
            onClick={onToggleOperator}
            className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 font-semibold text-zinc-100 transition hover:border-amber-500 hover:bg-zinc-700"
          >
            Operador (O)
          </button>
        </div>
      </header>

      {/* Área principal 16:9 + QR Code lateral */}
      <main className="grid flex-1 grid-cols-12 gap-6 overflow-hidden px-8 py-6">
        <section className="col-span-9 flex flex-col justify-between rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-6 shadow-2xl">
          {stageMode === 'playing' && currentTrack ? (
            <>
              <div className="flex items-center justify-between border-b border-zinc-800/70 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-bold tracking-wide text-amber-300 uppercase">
                      {currentTrack.isOriginal ? 'Música Autoral' : 'Catálogo'}
                    </span>
                    <span className="text-xs text-zinc-400">{currentTrack.genre}</span>
                  </div>
                  <h2 className="mt-1 text-2xl font-extrabold text-white">
                    {currentTrack.title}{' '}
                    <span className="font-medium text-zinc-400">— {currentTrack.artistDisplay}</span>
                  </h2>
                </div>

                <div className="text-right">
                  <p className="text-xs tracking-wider text-zinc-400 uppercase">Cantando agora</p>
                  <p className="text-lg font-bold text-amber-400">
                    {currentItem?.singerName ?? 'Cantor Convidado'}
                  </p>
                  <p className="text-xs text-zinc-400">
                    Tom: {engineState.pitchSemitones > 0 ? `+${engineState.pitchSemitones}` : engineState.pitchSemitones}{' '}
                    st · Guia: {Math.round(engineState.vocalGuideGain * 100)}%
                  </p>
                </div>
              </div>

              <div className="flex flex-1 items-center justify-center">
                {engineState.status === 'ready' || engineState.status === 'idle' ? (
                  <div className="flex flex-col items-center gap-4 text-center">
                    <p className="text-lg text-zinc-300">
                      Faixa pronta no cache local ({formatMs(currentTrack.durationMs)}).
                    </p>
                    <button
                      type="button"
                      onClick={onStartPlayback}
                      className="cursor-pointer rounded-xl bg-amber-500 px-8 py-4 text-xl font-extrabold text-zinc-950 shadow-lg transition hover:bg-amber-400"
                    >
                      Iniciar Karaokê Agora
                    </button>
                  </div>
                ) : (
                  <KaraokeLyricsView
                    lyrics={currentTrack.lyrics}
                    currentTimeMs={engineState.currentTimeMs}
                  />
                )}
              </div>

              <div className="space-y-2 pt-4">
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full bg-amber-500 transition-all duration-100"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span>{formatMs(engineState.currentTimeMs)}</span>
                  <span>
                    Compositor: <strong className="text-zinc-200">{currentTrack.composerHandle}</strong>
                  </span>
                  <span>{formatMs(engineState.durationMs || currentTrack.durationMs)}</span>
                </div>
              </div>
            </>
          ) : stageMode === 'stories' && lastFinishedTrack ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-4 py-1 text-xs font-bold tracking-widest text-amber-300 uppercase">
                Momento Stories — Obrigado por cantar!
              </span>
              <h2 className="text-4xl font-black text-white">
                {lastFinishedSinger ?? 'Show no palco!'}
              </h2>
              <p className="max-w-2xl text-xl text-zinc-300">
                Você cantou <strong className="text-white">{lastFinishedTrack.title}</strong>,
                composição de{' '}
                <strong className="text-amber-400">
                  {lastFinishedTrack.artistDisplay} ({lastFinishedTrack.composerHandle})
                </strong>
                .
              </p>

              <div className="flex items-center gap-6 rounded-2xl border border-zinc-800 bg-zinc-950/70 px-8 py-5">
                <div className="text-center">
                  <p className="text-xs text-zinc-400 uppercase">Aplausos da casa</p>
                  <p className="text-4xl font-black text-amber-400">{applauseCount}</p>
                </div>
                <div className="h-12 w-px bg-zinc-800" />
                <button
                  type="button"
                  onClick={onTriggerApplause}
                  className="cursor-pointer rounded-xl border border-amber-500/50 bg-amber-500/20 px-5 py-3 text-sm font-bold text-amber-200 transition hover:bg-amber-500/30"
                >
                  + Aplaudir
                </button>
                <button
                  type="button"
                  onClick={onNextFromStories}
                  className="cursor-pointer rounded-xl bg-white px-5 py-3 text-sm font-bold text-zinc-950 transition hover:bg-zinc-200"
                >
                  Chamar Próxima Música
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-4 py-1 text-xs font-bold tracking-widest text-emerald-300 uppercase">
                {activePromotion?.badge ?? 'Spotkê Karaokê'}
              </span>
              <h2 className="max-w-3xl text-5xl font-black tracking-tight text-white">
                {activePromotion?.title ?? 'Peça sua música pelo QR Code!'}
              </h2>
              <p className="max-w-2xl text-xl text-zinc-300">
                {activePromotion?.subtitle ??
                  'Escaneie o código ao lado com a câmera do celular — sem baixar aplicativo.'}
              </p>
              {currentTrack ? (
                <button
                  type="button"
                  onClick={onStartPlayback}
                  className="mt-2 cursor-pointer rounded-xl bg-amber-500 px-8 py-4 text-lg font-extrabold text-zinc-950 shadow-lg transition hover:bg-amber-400"
                >
                  Tocar Próxima da Fila: {currentTrack.title}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onToggleOperator}
                  className="mt-2 cursor-pointer rounded-xl border border-zinc-700 bg-zinc-800 px-6 py-3 text-sm font-semibold text-zinc-100 hover:border-amber-500"
                >
                  Fila vazia — Abrir Painel do Operador (O)
                </button>
              )}
            </div>
          )}
        </section>

        {/* Coluna lateral direita: QR Code da mesa + Banner do bar */}
        <aside className="col-span-3 flex flex-col justify-between gap-4">
          <div className="flex flex-col items-center rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 text-center">
            <span className="text-xs font-bold tracking-widest text-amber-400 uppercase">
              Entre na fila sem app
            </span>
            <p className="mt-1 text-sm font-semibold text-white">Escaneie o QR Code na mesa</p>
            <div className="my-4">
              <QrCodeSvg value={qrUrl} size={152} title={`QR Code do ${barName}`} />
            </div>
            <p className="text-xs break-all text-zinc-400">{qrUrl}</p>
          </div>

          <div className="flex-1 rounded-2xl border border-amber-500/25 bg-gradient-to-br from-amber-500/15 to-zinc-900 p-5">
            <span className="text-[11px] font-bold tracking-widest text-amber-300 uppercase">
              {activePromotion?.badge ?? 'Promoção do Bar'}
            </span>
            <h3 className="mt-2 text-lg font-extrabold text-white">
              {activePromotion?.title ?? 'Double Chopp'}
            </h3>
            <p className="mt-1 text-sm text-zinc-300">
              {activePromotion?.subtitle ?? 'Aproveite o melhor da noite cantando no Spotkê.'}
            </p>
            <p className="mt-4 border-t border-zinc-800 pt-3 text-[11px] text-zinc-400">
              É compositor? Cadastre sua música em spotke.com.br e receba royalties.
            </p>
          </div>
        </aside>
      </main>

      {/* Rodapé: Próximos da fila */}
      <footer className="flex items-center justify-between border-t border-zinc-800/80 bg-zinc-950/90 px-8 py-3">
        <div className="flex items-center gap-4 overflow-hidden">
          <span className="shrink-0 text-xs font-bold tracking-widest text-zinc-400 uppercase">
            Próximos na fila:
          </span>
          {upcomingQueue.length === 0 ? (
            <span className="text-sm text-zinc-500">Nenhum pedido aguardando na fila.</span>
          ) : (
            <div className="flex items-center gap-3 overflow-hidden">
              {upcomingQueue.slice(0, 4).map(({ item, track }, idx) => (
                <div
                  key={item.id}
                  className="flex shrink-0 items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm"
                >
                  <span className="font-bold text-amber-400">#{idx + 1}</span>
                  <span className="font-semibold text-white">
                    {track?.title ?? 'Faixa em cache'}
                  </span>
                  <span className="text-xs text-zinc-400">({item.singerName})</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <span className="shrink-0 text-xs text-zinc-500">
          Leve o Spotkê para o seu bar · spotke.com.br
        </span>
      </footer>
    </div>
  );
});
