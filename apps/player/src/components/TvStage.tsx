import { memo, useEffect, useState } from 'react';
import type { KaraokeEngineState } from '@spotke/audio-engine';
import { KaraokeLyricsView, QrCodeSvg } from '@spotke/ui';
import type {
  BarPromotionBanner,
  CachedTrackRecord,
  LocalQueueItem,
} from '../storage/db.js';
import { AmbientWallpapers } from './AmbientWallpapers.js';

export type StageMode = 'playing' | 'intro' | 'stories' | 'intermission';

export interface ApplauseBurstVisual {
  id: string;
  emoji: string;
  leftPct: number;
}

export interface TvStageProps {
  barName: string;
  barSlug: string;
  qrBaseUrl: string | null;
  syncConnected: boolean;
  audioUnlocked: boolean;
  isFullscreen: boolean;
  stageMode: StageMode;
  currentItem: LocalQueueItem | null;
  currentTrack: CachedTrackRecord | null;
  lastFinishedTrack: CachedTrackRecord | null;
  lastFinishedSinger: string | null;
  nextItem: { item: LocalQueueItem; track: CachedTrackRecord | undefined } | null;
  activePromotion: BarPromotionBanner | null;
  engineState: KaraokeEngineState;
  applauseCount: number;
  applauseBursts: ApplauseBurstVisual[];
  introCountdownSec: number;
  storiesCountdownSec: number;
  onUnlockStage: () => void;
  onToggleFullscreen: () => void;
  onToggleOperator: () => void;
}

const SMART_QR_MESSAGES = [
  'Palco aberto! Escaneie e cante agora',
  'Escolha sua música no celular — começa sozinho!',
  'Sem baixar app: aponte a câmera e entre na fila',
] as const;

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
  syncConnected,
  audioUnlocked,
  isFullscreen,
  stageMode,
  currentItem,
  currentTrack,
  lastFinishedTrack,
  lastFinishedSinger,
  nextItem,
  activePromotion,
  engineState,
  applauseCount,
  applauseBursts,
  introCountdownSec,
  storiesCountdownSec,
  onUnlockStage,
  onToggleFullscreen,
  onToggleOperator,
}: TvStageProps) {
  const [qrMsgIdx, setQrMsgIdx] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setQrMsgIdx((prev) => (prev + 1) % SMART_QR_MESSAGES.length);
    }, 9_000);
    return () => clearInterval(timer);
  }, []);

  const effectiveBase = (qrBaseUrl ?? 'https://app.spotke.com.br').replace(/\/+$/, '');
  const qrUrl = `${effectiveBase}/m/${barSlug}`;
  const totalDurationMs = engineState.durationMs || currentTrack?.durationMs || 0;
  const remainingMs = Math.max(0, totalDurationMs - engineState.currentTimeMs);
  const progressPct =
    totalDurationMs > 0
      ? Math.min(100, Math.round((engineState.currentTimeMs / totalDurationMs) * 1000) / 10)
      : 0;
  const highlightNextSoon = stageMode === 'playing' && Boolean(nextItem) && remainingMs > 0 && remainingMs <= 25_000;

  return (
    <div className="fixed inset-0 h-screen w-screen overflow-hidden bg-black text-zinc-100 select-none">
      {/* Wallpapers animados rotativos */}
      <AmbientWallpapers
        moodSeed={currentTrack ? `${currentTrack.genre}:${currentTrack.trackId}` : barSlug}
        dimForLyrics={stageMode === 'playing'}
        applauseCount={applauseCount}
      />

      {/* Partículas flutuantes de aplausos ao vivo */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-20 overflow-hidden">
        {applauseBursts.map((burst) => (
          <span
            key={burst.id}
            className="animate-float-up-fade absolute bottom-12 text-4xl drop-shadow-lg sm:text-5xl"
            style={{ left: `${burst.leftPct}%` }}
          >
            {burst.emoji}
          </span>
        ))}
      </div>

      {/* Botões discretos de bastidor — visíveis apenas ao passar o mouse no canto superior direito */}
      <div className="fixed top-4 right-4 z-40 flex items-center gap-2 opacity-0 transition-opacity duration-300 hover:opacity-95 focus-within:opacity-95">
        <button
          type="button"
          onClick={onToggleFullscreen}
          title="Tela Cheia (F)"
          aria-label={isFullscreen ? 'Sair da tela cheia (F)' : 'Ativar tela cheia (F)'}
          className="cursor-pointer rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-semibold text-zinc-200 backdrop-blur-md transition hover:border-amber-400"
        >
          {isFullscreen ? 'Sair Tela Cheia' : 'Tela Cheia'}
        </button>
        <button
          type="button"
          onClick={onToggleOperator}
          title="Bastidores / Operador (O)"
          aria-label="Abrir painel de bastidores e pacotes offline (O)"
          className="cursor-pointer rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-semibold text-zinc-200 backdrop-blur-md transition hover:border-amber-400"
        >
          ⚙
        </button>
      </div>

      {/* Conteúdo principal 100% tela cheia */}
      <main className="relative z-10 flex h-full w-full flex-col justify-between p-8 sm:p-10">
        {stageMode === 'playing' && currentTrack ? (
          <>
            {/* Topo mínimo: música + cantor com equalizador */}
            <header className="flex items-center justify-between gap-6">
              <div className="flex items-center gap-3.5 rounded-2xl border border-white/10 bg-black/45 px-5 py-3 backdrop-blur-md">
                <div className="flex h-6 items-end gap-1" aria-hidden="true">
                  <span className="animate-eq-bar h-5 w-1 rounded-full bg-amber-400" />
                  <span
                    className="animate-eq-bar h-6 w-1 rounded-full bg-amber-300"
                    style={{ animationDelay: '-0.25s' }}
                  />
                  <span
                    className="animate-eq-bar h-4 w-1 rounded-full bg-amber-500"
                    style={{ animationDelay: '-0.5s' }}
                  />
                  <span
                    className="animate-eq-bar h-5 w-1 rounded-full bg-amber-400"
                    style={{ animationDelay: '-0.15s' }}
                  />
                </div>
                <div>
                  <h1 className="text-lg font-extrabold tracking-tight text-white sm:text-xl">
                    {currentTrack.title}
                  </h1>
                  <p className="text-xs text-zinc-300 sm:text-sm">
                    {currentTrack.artistDisplay}
                    {currentTrack.isOriginal ? ' · Autoral' : ''}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-amber-400/25 bg-black/45 px-5 py-3 text-right backdrop-blur-md">
                <p className="text-[11px] font-bold tracking-widest text-amber-300 uppercase">
                  No palco agora
                </p>
                <p className="text-xl font-black text-white sm:text-2xl">
                  {currentItem?.singerName ?? 'Cantor Convidado'}
                </p>
              </div>
            </header>

            {/* Centro absoluto: Letra sincronizada */}
            <section className="flex flex-1 items-center justify-center px-4">
              <KaraokeLyricsView
                lyrics={currentTrack.lyrics}
                currentTimeMs={engineState.currentTimeMs}
              />
            </section>

            {/* Rodapé inteligente: Promoção + Progresso + A seguir + QR discreto */}
            <footer className="grid grid-cols-12 items-end gap-5">
              {/* Promoção flutuante discreta */}
              <div className="col-span-4">
                {activePromotion && (
                  <div className="rounded-2xl border border-white/10 bg-black/50 px-4 py-3 backdrop-blur-md transition-all duration-700">
                    <span className="text-[10px] font-extrabold tracking-widest text-amber-300 uppercase">
                      {activePromotion.badge}
                    </span>
                    <p className="truncate text-sm font-bold text-white">{activePromotion.title}</p>
                    <p className="truncate text-xs text-zinc-300">{activePromotion.subtitle}</p>
                  </div>
                )}
              </div>

              {/* Barra de progresso elegante */}
              <div className="col-span-4 space-y-1.5 pb-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-amber-400 transition-all duration-150"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs font-medium text-zinc-300">
                  <span>{formatMs(engineState.currentTimeMs)}</span>
                  <span className="text-zinc-400">
                    {currentTrack.isOriginal ? currentTrack.composerHandle : barName}
                  </span>
                  <span>{formatMs(totalDurationMs)}</span>
                </div>
              </div>

              {/* Próxima música + QR compacto */}
              <div className="col-span-4 flex items-end justify-end gap-3">
                {nextItem && (
                  <div
                    className={`max-w-[230px] rounded-2xl border px-4 py-2.5 backdrop-blur-md transition-all duration-500 ${
                      highlightNextSoon
                        ? 'animate-soft-breathe border-amber-400/60 bg-amber-500/20 shadow-lg'
                        : 'border-white/10 bg-black/50'
                    }`}
                  >
                    <p className="text-[10px] font-extrabold tracking-widest text-amber-300 uppercase">
                      {highlightNextSoon ? 'Prepare-se! A seguir' : 'A seguir'}
                    </p>
                    <p className="truncate text-sm font-bold text-white">
                      {nextItem.track?.title ?? 'Música na fila'}
                    </p>
                    <p className="truncate text-xs text-zinc-300">{nextItem.item.singerName}</p>
                  </div>
                )}

                <div className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-black/55 p-2.5 backdrop-blur-md">
                  <QrCodeSvg value={qrUrl} size={64} title="QR Code para pedir música" />
                  <div className="hidden pr-1 xl:block">
                    <p className="text-[10px] font-extrabold tracking-wider text-amber-300 uppercase">
                      Peça pelo celular
                    </p>
                    <p className="max-w-[96px] text-[11px] leading-tight text-zinc-300">
                      Aponte a câmera e cante!
                    </p>
                  </div>
                </div>
              </div>
            </footer>
          </>
        ) : stageMode === 'intro' && currentItem && currentTrack ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <span className="animate-soft-breathe border-2 border-amber-400 bg-amber-500 px-6 py-2 text-sm font-black tracking-widest text-zinc-950 uppercase shadow-lg sm:text-base">
              CHEGOU A SUA VEZ! SUBA AO PALCO!
            </span>

            <h2 className="mt-6 text-6xl font-black tracking-tight text-white drop-shadow-xl sm:text-8xl">
              {currentItem.singerName}
            </h2>
            {currentItem.tableLabel && (
              <p className="mt-2 text-2xl font-extrabold tracking-wide text-amber-300 uppercase">
                {currentItem.tableLabel}
              </p>
            )}

            <div className="mt-7 border border-white/20 bg-black/55 px-10 py-6 backdrop-blur-md">
              <p className="text-3xl font-extrabold text-white sm:text-4xl">{currentTrack.title}</p>
              <p className="mt-1 text-lg text-zinc-300">{currentTrack.artistDisplay}</p>
            </div>

            <div className="mt-8 flex flex-col items-center gap-3">
              <div className="flex items-center gap-4">
                <span className="flex h-20 w-20 items-center justify-center border-2 border-amber-400 bg-zinc-950/90 text-5xl font-black text-amber-400 shadow-2xl">
                  {introCountdownSec}
                </span>
                <div className="text-left">
                  <p className="text-xs font-bold tracking-widest text-amber-300 uppercase">
                    Pegue o microfone!
                  </p>
                  <p className="text-xl font-extrabold text-white">
                    {introCountdownSec > 0
                      ? `Começando em ${introCountdownSec}s...`
                      : 'Começando agora!'}
                  </p>
                </div>
              </div>
              <div className="h-2 w-80 overflow-hidden bg-white/15">
                <div
                  className="h-full bg-amber-400 transition-all duration-1000 ease-linear"
                  style={{
                    width: `${Math.min(100, Math.max(0, ((8 - introCountdownSec) / 8) * 100))}%`,
                  }}
                />
              </div>
            </div>
          </div>
        ) : stageMode === 'stories' && lastFinishedTrack ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
            <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-5 py-1.5 text-xs font-black tracking-widest text-emerald-300 uppercase">
              Show no palco!
            </span>
            <h2 className="text-5xl font-black text-white sm:text-7xl">
              {lastFinishedSinger ?? 'Mandou muito bem!'}
            </h2>
            <p className="max-w-3xl text-2xl text-zinc-200">
              Cantou <strong className="text-white">{lastFinishedTrack.title}</strong>
              {lastFinishedTrack.isOriginal ? (
                <>
                  {' '}
                  · Obra autoral de{' '}
                  <strong className="text-amber-300">
                    {lastFinishedTrack.artistDisplay} ({lastFinishedTrack.composerHandle})
                  </strong>
                </>
              ) : (
                <> · {lastFinishedTrack.artistDisplay}</>
              )}
            </p>

            <div className="flex items-center gap-8 rounded-3xl border border-white/15 bg-black/50 px-10 py-6 backdrop-blur-md">
              <div>
                <p className="text-xs font-bold tracking-wider text-zinc-400 uppercase">
                  Aplausos ao vivo
                </p>
                <p className="mt-1 text-5xl font-black text-amber-400">{applauseCount}</p>
              </div>
              <div className="h-14 w-px bg-white/15" />
              <div className="text-left">
                <p className="text-xs font-bold tracking-wider text-zinc-400 uppercase">
                  {currentItem ? 'A seguir no palco em' : 'Voltando para promoções em'}
                </p>
                <p className="mt-1 text-4xl font-black text-white">{storiesCountdownSec}s</p>
                {currentItem && (
                  <p className="mt-1 text-base font-bold text-amber-300">
                    {currentItem.singerName} — {currentTrack?.title ?? 'Próxima música'}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* Modo Espera / Showcase de Promoções + QR Code vivo */
          <>
            <header className="flex items-center justify-between">
              <div className="flex items-center gap-3 rounded-full border border-white/10 bg-black/40 px-4 py-2 backdrop-blur-md">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    syncConnected ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span className="text-sm font-extrabold tracking-tight text-white">{barName}</span>
              </div>

              {nextItem && (
                <div className="rounded-full border border-amber-400/30 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-200 backdrop-blur-md">
                  Na fila: {nextItem.item.singerName} · {nextItem.track?.title ?? 'Música'}
                </div>
              )}
            </header>

            <section className="grid flex-1 grid-cols-12 items-center gap-8 py-4">
              {/* Showcase principal de promoções da casa */}
              <div className="col-span-12 lg:col-span-7">
                {activePromotion ? (
                  <div
                    key={activePromotion.id}
                    className="relative overflow-hidden rounded-[2rem] border border-white/15 bg-black/45 p-10 shadow-2xl backdrop-blur-xl transition-all duration-700"
                  >
                    <span className="inline-flex rounded-full bg-amber-500 px-4 py-1 text-xs font-black tracking-widest text-zinc-950 uppercase">
                      {activePromotion.badge}
                    </span>
                    <h2 className="mt-6 text-4xl leading-tight font-black text-white sm:text-6xl">
                      {activePromotion.title}
                    </h2>
                    <p className="mt-4 max-w-2xl text-xl text-zinc-200 sm:text-2xl">
                      {activePromotion.subtitle}
                    </p>
                    <div className="mt-8 h-1 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        key={`prog-${activePromotion.id}`}
                        className="animate-promo-progress h-full bg-amber-400"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[2rem] border border-white/15 bg-black/45 p-10 backdrop-blur-xl">
                    <h2 className="text-5xl font-black text-white">Palco Aberto Spotkê</h2>
                    <p className="mt-3 text-xl text-zinc-300">
                      Escolha sua música pelo celular — quando chegar sua vez, a TV começa sozinha.
                    </p>
                  </div>
                )}
              </div>

              {/* Card vivo do QR Code */}
              <div className="col-span-12 flex justify-center lg:col-span-5">
                <div className="animate-soft-breathe flex flex-col items-center gap-5 rounded-[2rem] border border-white/15 bg-black/55 p-8 text-center shadow-2xl backdrop-blur-xl">
                  <QrCodeSvg value={qrUrl} size={230} title="Escaneie para cantar" />
                  <div className="space-y-1.5">
                    <p className="text-xs font-black tracking-widest text-amber-300 uppercase">
                      Karaokê da Mesa
                    </p>
                    <p className="max-w-xs text-xl font-extrabold text-white transition-all duration-500">
                      {SMART_QR_MESSAGES[qrMsgIdx]}
                    </p>
                  </div>
                </div>
              </div>
            </section>

            <footer className="flex items-center justify-between text-xs text-zinc-400">
              <span>{barName} · Karaokê Autônomo</span>
              <span>Áudio pronto · Peça pelo QR Code a qualquer momento</span>
            </footer>
          </>
        )}
      </main>

      {/* Overlay inicial de 1 toque para liberar áudio + entrar em tela cheia */}
      {!audioUnlocked && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-md">
          <div className="flex max-w-lg flex-col items-center gap-5 rounded-[2rem] border border-amber-400/30 bg-zinc-950/85 p-10 text-center shadow-2xl">
            <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-4 py-1 text-xs font-black tracking-widest text-amber-300 uppercase">
              {barName}
            </span>
            <h2 className="text-3xl font-black text-white sm:text-4xl">
              Palco pronto para a noite
            </h2>
            <p className="text-sm text-zinc-300">
              Um toque ativa o som e coloca a TV em tela cheia. Depois disso, as músicas iniciam e
              avançam sozinhas conforme os pedidos das mesas.
            </p>
            <button
              type="button"
              onClick={onUnlockStage}
              className="w-full cursor-pointer rounded-2xl bg-amber-500 px-8 py-4 text-lg font-black text-zinc-950 shadow-xl transition hover:bg-amber-400 active:scale-95"
            >
              Abrir Palco em Tela Cheia
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
