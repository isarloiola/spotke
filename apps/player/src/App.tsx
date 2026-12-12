import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DualStemKaraokeEngine, type KaraokeEngineState } from '@spotke/audio-engine';
import { OperatorDock } from './components/OperatorDock.js';
import { TvStage, type StageMode } from './components/TvStage.js';
import { bootstrapPilotPlayer } from './pilot/bootstrap.js';
import {
  getPlayerDb,
  type BarPromotionBanner,
  type CachedTrackRecord,
  type LocalQueueItem,
} from './storage/db.js';
import {
  loadStemMedia,
  requestPersistentStorageAndInspect,
  type StorageDiagnostics,
} from './storage/opfs.js';
import { PlayEventOutbox } from './storage/outbox.js';
import { getPlayerSyncConfigFromEnv, sendPlayEventsBatch } from './network/sync-client.js';

const INITIAL_ENGINE_STATE: KaraokeEngineState = {
  status: 'idle',
  currentTimeMs: 0,
  durationMs: 0,
  vocalGuideGain: 0.25,
  masterVolume: 0.9,
  pitchSemitones: 0,
  capabilities: {
    pitchShiftingAvailable: false,
    pitchBackend: 'bypass-fallback',
  },
};

export function App() {
  const [loading, setLoading] = useState(true);
  const [barName, setBarName] = useState('Bar Piloto Spotkê');
  const [barSlug, setBarSlug] = useState('bar-piloto');
  const [catalog, setCatalog] = useState<CachedTrackRecord[]>([]);
  const [queue, setQueue] = useState<LocalQueueItem[]>([]);
  const [promotions, setPromotions] = useState<BarPromotionBanner[]>([]);
  const [promoIdx, setPromoIdx] = useState(0);

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [operatorOpen, setOperatorOpen] = useState(false);
  const [stageMode, setStageMode] = useState<StageMode>('intermission');
  const [engineState, setEngineState] = useState<KaraokeEngineState>(INITIAL_ENGINE_STATE);
  const [storageDiagnostics, setStorageDiagnostics] = useState<StorageDiagnostics | null>(null);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);

  const [lastFinishedTrack, setLastFinishedTrack] = useState<CachedTrackRecord | null>(null);
  const [lastFinishedSinger, setLastFinishedSinger] = useState<string | null>(null);
  const [applauseCount, setApplauseCount] = useState(0);

  const engineRef = useRef<DualStemKaraokeEngine | null>(null);
  const outboxRef = useRef<PlayEventOutbox | null>(null);
  const currentStartedAtRef = useRef<string | null>(null);
  const loadedItemIdRef = useRef<string | null>(null);

  const catalogMap = useMemo(
    () => new Map(catalog.map((track) => [track.trackId, track])),
    [catalog],
  );

  const currentItem = queue[0] ?? null;
  const currentTrack = currentItem ? (catalogMap.get(currentItem.trackId) ?? null) : null;

  const upcomingQueue = useMemo(
    () =>
      queue.slice(1).map((item) => ({
        item,
        track: catalogMap.get(item.trackId),
      })),
    [queue, catalogMap],
  );

  const refreshOutboxCount = useCallback(async () => {
    if (!outboxRef.current) return;
    const count = await outboxRef.current.countPending();
    setPendingOutboxCount(count);
  }, []);

  const recordCompletedOrSkippedPlay = useCallback(
    async (item: LocalQueueItem, playedMs: number) => {
      if (!outboxRef.current) return;
      const startedAt =
        currentStartedAtRef.current ?? new Date(Date.now() - Math.max(0, playedMs)).toISOString();
      await outboxRef.current.enqueue({
        trackId: item.trackId,
        queueItemId: null,
        startedAt,
        endedAt: new Date().toISOString(),
        playedMs: Math.max(0, Math.round(playedMs)),
      });
      await refreshOutboxCount();
    },
    [refreshOutboxCount],
  );

  const removeQueueItem = useCallback(async (itemId: string) => {
    const db = await getPlayerDb();
    await db.delete('queue', itemId);
    setQueue((prev) => prev.filter((q) => q.id !== itemId));
  }, []);

  const handleTrackNaturalEnd = useCallback(async () => {
    const finishedItem = queue[0];
    if (!finishedItem) return;

    const finishedTrack = catalogMap.get(finishedItem.trackId) ?? null;
    const duration = engineRef.current?.getState().durationMs ?? finishedTrack?.durationMs ?? 0;

    await recordCompletedOrSkippedPlay(finishedItem, duration);
    await removeQueueItem(finishedItem.id);
    loadedItemIdRef.current = null;
    currentStartedAtRef.current = null;

    setLastFinishedTrack(finishedTrack);
    setLastFinishedSinger(finishedItem.singerName);
    setApplauseCount(12);
    setStageMode('stories');
  }, [queue, catalogMap, recordCompletedOrSkippedPlay, removeQueueItem]);

  const handleTrackEndRef = useRef(handleTrackNaturalEnd);
  handleTrackEndRef.current = handleTrackNaturalEnd;

  // Boot offline-first + motor Web Audio
  useEffect(() => {
    let active = true;
    const engine = new DualStemKaraokeEngine({
      onEnded: () => {
        void handleTrackEndRef.current();
      },
    });
    engineRef.current = engine;
    const syncConfig = getPlayerSyncConfigFromEnv();
    outboxRef.current = new PlayEventOutbox(
      syncConfig
        ? {
            sendBatch: (events) => sendPlayEventsBatch(syncConfig, events),
          }
        : undefined,
    );

    const unsubscribe = engine.subscribe((state) => {
      if (active) setEngineState(state);
    });

    void (async () => {
      const [diag, boot] = await Promise.all([
        requestPersistentStorageAndInspect(),
        bootstrapPilotPlayer(),
      ]);

      if (!active) return;
      setStorageDiagnostics(diag);
      setBarName(boot.config.barName);
      setBarSlug(boot.config.barSlug);
      setCatalog(boot.catalog);
      setQueue(boot.queue);
      setPromotions(boot.promotions);
      await refreshOutboxCount();
      setLoading(false);
    })();

    return () => {
      active = false;
      unsubscribe();
      void engine.dispose();
    };
  }, [refreshOutboxCount]);

  // Monitoramento online/offline + atalho tecla O
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() === 'o' &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        setOperatorOpen((prev) => !prev);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Atualização de cursor da letra em 30fps enquanto toca
  useEffect(() => {
    if (engineState.status !== 'playing') return;
    let rafId = 0;
    const tick = () => {
      if (engineRef.current) {
        setEngineState(engineRef.current.getState());
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [engineState.status]);

  // Rotação de banners promocionais no intervalo
  useEffect(() => {
    if (stageMode !== 'intermission' || promotions.length <= 1) return;
    const timer = setInterval(() => {
      setPromoIdx((prev) => (prev + 1) % promotions.length);
    }, 10_000);
    return () => clearInterval(timer);
  }, [stageMode, promotions.length]);

  const loadCurrentItemIfNeeded = useCallback(async (item: LocalQueueItem) => {
    const engine = engineRef.current;
    if (!engine) return false;
    if (loadedItemIdRef.current === item.id && engine.getState().status !== 'idle') {
      return true;
    }

    const [instBuf, vocBuf] = await Promise.all([
      loadStemMedia(item.trackId, 'instrumental'),
      loadStemMedia(item.trackId, 'vocals'),
    ]);

    if (!instBuf || !vocBuf) {
      return false;
    }

    await engine.loadStems(instBuf, vocBuf);
    engine.setPitchSemitones(item.pitchSemitones);
    loadedItemIdRef.current = item.id;
    return true;
  }, []);

  const handleStartPlayback = useCallback(async () => {
    if (!currentItem || !engineRef.current) return;
    const ok = await loadCurrentItemIfNeeded(currentItem);
    if (!ok) return;

    currentStartedAtRef.current = new Date().toISOString();
    setStageMode('playing');
    await engineRef.current.play();
  }, [currentItem, loadCurrentItemIfNeeded]);

  const handlePause = useCallback(() => {
    engineRef.current?.pause();
  }, []);

  const handleRestart = useCallback(async () => {
    if (!engineRef.current) return;
    await engineRef.current.seek(0);
    if (engineRef.current.getState().status !== 'playing') {
      await engineRef.current.play();
    }
  }, []);

  const handleSkip = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const playedMs = engine.getCurrentTimeMs();
    engine.stop();

    if (currentItem) {
      await recordCompletedOrSkippedPlay(currentItem, playedMs);
      await removeQueueItem(currentItem.id);
    }

    loadedItemIdRef.current = null;
    currentStartedAtRef.current = null;
    setStageMode('intermission');
  }, [currentItem, recordCompletedOrSkippedPlay, removeQueueItem]);

  const handleAddTrackToQueue = useCallback(
    async (trackId: string, singerName: string, tableLabel: string) => {
      const db = await getPlayerDb();
      const newItem: LocalQueueItem = {
        id: crypto.randomUUID(),
        trackId,
        singerName,
        tableLabel,
        pitchSemitones: 0,
        addedAt: new Date().toISOString(),
      };
      await db.put('queue', newItem);
      setQueue((prev) => [...prev, newItem]);
    },
    [],
  );

  const handleFlushOutbox = useCallback(async () => {
    if (!outboxRef.current) return;
    const result = await outboxRef.current.flush();
    await refreshOutboxCount();
    setLastSyncMessage(
      result.remainingCount > 0
        ? `Modo piloto local: ${result.remainingCount} evento(s) salvo(s) com segurança no IndexedDB.`
        : 'Outbox zerado e sincronizado.',
    );
  }, [refreshOutboxCount]);

  if (loading) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-zinc-950 text-zinc-200">
        <p className="text-lg font-semibold">Carregando catálogo offline e motor de áudio...</p>
      </div>
    );
  }

  return (
    <div className="h-full w-full overflow-hidden">
      <TvStage
        barName={barName}
        barSlug={barSlug}
        isOnline={isOnline}
        stageMode={stageMode}
        currentItem={currentItem}
        currentTrack={currentTrack}
        lastFinishedTrack={lastFinishedTrack}
        lastFinishedSinger={lastFinishedSinger}
        upcomingQueue={upcomingQueue}
        activePromotion={promotions[promoIdx] ?? null}
        engineState={engineState}
        cachedTracksCount={catalog.length}
        pendingOutboxCount={pendingOutboxCount}
        storageDiagnostics={storageDiagnostics}
        applauseCount={applauseCount}
        onStartPlayback={() => void handleStartPlayback()}
        onToggleOperator={() => setOperatorOpen((prev) => !prev)}
        onTriggerApplause={() => setApplauseCount((c) => c + 1)}
        onNextFromStories={() => {
          setStageMode(currentItem ? 'playing' : 'intermission');
          if (currentItem) {
            void handleStartPlayback();
          }
        }}
      />

      <OperatorDock
        open={operatorOpen}
        isOnline={isOnline}
        engineState={engineState}
        catalog={catalog}
        storageDiagnostics={storageDiagnostics}
        pendingOutboxCount={pendingOutboxCount}
        lastSyncMessage={lastSyncMessage}
        onClose={() => setOperatorOpen(false)}
        onPlay={() => void handleStartPlayback()}
        onPause={handlePause}
        onRestart={() => void handleRestart()}
        onSkip={() => void handleSkip()}
        onChangeVocalGuide={(gain) => engineRef.current?.setVocalGuideGain(gain)}
        onChangePitch={(semitones) => engineRef.current?.setPitchSemitones(semitones)}
        onAddTrackToQueue={(trackId, singer, table) =>
          void handleAddTrackToQueue(trackId, singer, table)
        }
        onFlushOutbox={() => void handleFlushOutbox()}
      />
    </div>
  );
}
