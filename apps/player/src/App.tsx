import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DualStemKaraokeEngine,
  synthesizeFallbackTrackStems,
  type KaraokeEngineState,
} from '@spotke/audio-engine';
import { OperatorDock } from './components/OperatorDock.js';
import { TvStage, type StageMode } from './components/TvStage.js';
import {
  claimDevicePairing,
  computeJitteredIntervalMs,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_HEARTBEAT_JITTER_MAX_MS,
  fetchBarPromotions,
  fetchBarQueue,
  fetchPublicCatalogManifest,
  getEffectiveApiBaseUrl,
  getPlayerSyncConfigFromEnv,
  getSavedDeviceToken,
  notifyQueueItemAction,
  saveCustomApiBaseUrl,
  saveDeviceToken,
  sendPlayEventsBatch,
  sendPlayerHeartbeat,
  startDevicePairing,
  type RemoteQueueSnapshot,
} from './network/sync-client.js';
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
  saveStemMedia,
  type StorageDiagnostics,
} from './storage/opfs.js';
import { PlayEventOutbox } from './storage/outbox.js';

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

  const [apiBaseUrl, setApiBaseUrl] = useState<string>(() => getEffectiveApiBaseUrl() ?? '');
  const [syncConnected, setSyncConnected] = useState(false);
  const [isPaired, setIsPaired] = useState(() => Boolean(getSavedDeviceToken()));
  const [pairingCode, setPairingCode] = useState<string | null>(null);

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
  const catalogRef = useRef<CachedTrackRecord[]>([]);
  catalogRef.current = catalog;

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

  const rebuildOutboxClient = useCallback(() => {
    const syncConfig = getPlayerSyncConfigFromEnv();
    outboxRef.current = new PlayEventOutbox(
      syncConfig
        ? {
            sendBatch: (events) => sendPlayEventsBatch(syncConfig, events),
          }
        : undefined,
    );
  }, []);

  const syncCatalogFromServer = useCallback(async (baseUrl: string) => {
    if (!baseUrl) return;
    try {
      const manifest = await fetchPublicCatalogManifest(baseUrl, 0);
      const db = await getPlayerDb();
      const existing = new Map((await db.getAll('catalog')).map((t) => [t.trackId, t]));

      for (const remoteTrack of manifest.tracks) {
        const local = existing.get(remoteTrack.trackId);
        if (!local || (remoteTrack.lyrics && remoteTrack.catalogVersion > 1)) {
          const lyrics = remoteTrack.lyrics ?? local?.lyrics;
          if (!lyrics) continue;

          const updatedRecord: CachedTrackRecord = {
            trackId: remoteTrack.trackId,
            title: remoteTrack.title,
            artistDisplay: remoteTrack.artistDisplay,
            composerHandle: remoteTrack.composerHandle ?? local?.composerHandle ?? '@compositor',
            genre: remoteTrack.genre,
            isOriginal: remoteTrack.isOriginal,
            durationMs: remoteTrack.durationMs,
            lufsIntegrated: local?.lufsIntegrated ?? -14.0,
            lyrics,
            cachedAt: new Date().toISOString(),
          };
          await db.put('catalog', updatedRecord);
          existing.set(remoteTrack.trackId, updatedRecord);
        }
      }

      setCatalog(Array.from(existing.values()));
    } catch {
      // Mantém catálogo local offline
    }
  }, []);

  const applyRemoteQueueSnapshot = useCallback(async (snapshot: RemoteQueueSnapshot) => {
    setBarName(snapshot.bar.name);
    const merged: LocalQueueItem[] = [];
    if (snapshot.nowPlaying) {
      merged.push({
        id: snapshot.nowPlaying.id,
        trackId: snapshot.nowPlaying.trackId,
        singerName: snapshot.nowPlaying.singerName,
        tableLabel: snapshot.nowPlaying.tableLabel,
        pitchSemitones: snapshot.nowPlaying.pitchSemitones,
        addedAt: snapshot.nowPlaying.createdAt,
      });
    }
    for (const q of snapshot.queued) {
      merged.push({
        id: q.id,
        trackId: q.trackId,
        singerName: q.singerName,
        tableLabel: q.tableLabel,
        pitchSemitones: q.pitchSemitones,
        addedAt: q.createdAt,
      });
    }

    const db = await getPlayerDb();
    const tx = db.transaction('queue', 'readwrite');
    await tx.store.clear();
    for (const item of merged) {
      await tx.store.put(item);
    }
    await tx.done;

    setQueue(merged);
    if (snapshot.nowPlaying) {
      setStageMode('playing');
    }
  }, []);

  const syncPromotionsFromServer = useCallback(async (baseUrl: string, slug: string) => {
    if (!baseUrl) return;
    try {
      const res = await fetchBarPromotions(baseUrl, slug);
      const active = res.promotions.filter((p) => p.isActive);
      const db = await getPlayerDb();
      const tx = db.transaction('promotions', 'readwrite');
      await tx.store.clear();
      for (const p of active) {
        await tx.store.put({
          id: p.id,
          title: p.title,
          subtitle: p.subtitle,
          badge: p.badge,
          displaySeconds: p.displaySeconds,
        });
      }
      await tx.done;
      if (active.length > 0) {
        setPromotions(active);
      }
    } catch {
      // Mantém banners em cache
    }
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
      await outboxRef.current.flush();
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
    if (apiBaseUrl) {
      void notifyQueueItemAction(apiBaseUrl, finishedItem.id, 'complete').catch(() => undefined);
    }

    loadedItemIdRef.current = null;
    currentStartedAtRef.current = null;
    setLastFinishedTrack(finishedTrack);
    setLastFinishedSinger(finishedItem.singerName);
    setStageMode('stories');
  }, [queue, catalogMap, apiBaseUrl, recordCompletedOrSkippedPlay, removeQueueItem]);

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
    rebuildOutboxClient();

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
  }, [rebuildOutboxClient, refreshOutboxCount]);

  // Sincronização em tempo real com apps/web (SSE + REST inicial)
  useEffect(() => {
    if (loading || !apiBaseUrl) {
      setSyncConnected(false);
      return;
    }

    let disposed = false;
    void (async () => {
      try {
        const [snapshot] = await Promise.all([
          fetchBarQueue(apiBaseUrl, barSlug),
          syncPromotionsFromServer(apiBaseUrl, barSlug),
          syncCatalogFromServer(apiBaseUrl),
        ]);
        if (!disposed) {
          await applyRemoteQueueSnapshot(snapshot);
          setSyncConnected(true);
        }
      } catch {
        if (!disposed) setSyncConnected(false);
      }
    })();

    const streamUrl = `${apiBaseUrl.replace(/\/+$/, '')}/api/v1/bars/${encodeURIComponent(barSlug)}/stream`;
    const es = new EventSource(streamUrl);

    es.addEventListener('connected', () => {
      if (!disposed) setSyncConnected(true);
    });

    es.addEventListener('queue.updated', () => {
      void fetchBarQueue(apiBaseUrl, barSlug)
        .then((snap) => {
          if (!disposed) return applyRemoteQueueSnapshot(snap);
        })
        .catch(() => undefined);
    });

    es.addEventListener('applause.burst', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as { count?: number };
        setApplauseCount((c) => c + (payload.count ?? 1));
      } catch {
        // Ignora
      }
    });

    es.addEventListener('promotions.updated', () => {
      void syncPromotionsFromServer(apiBaseUrl, barSlug);
    });

    es.addEventListener('catalog.updated', () => {
      void syncCatalogFromServer(apiBaseUrl);
    });

    es.onerror = () => {
      if (!disposed) setSyncConnected(false);
    };

    return () => {
      disposed = true;
      es.close();
    };
  }, [
    loading,
    apiBaseUrl,
    barSlug,
    applyRemoteQueueSnapshot,
    syncCatalogFromServer,
    syncPromotionsFromServer,
  ]);

  // Heartbeat com Jitter (anti-thundering herd) quando a TV estiver pareada
  useEffect(() => {
    const syncConfig = getPlayerSyncConfigFromEnv();
    if (!syncConfig || !isPaired) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let active = true;

    const scheduleNext = (delayMs: number) => {
      if (!active) return;
      timer = setTimeout(() => {
        void sendPlayerHeartbeat(syncConfig, {
          appVersion: '0.1.0',
          cachedTracksCount: catalogRef.current.length,
          isOfflineQueueActive: !syncConnected,
        })
          .then(() => outboxRef.current?.flush())
          .then(() => refreshOutboxCount())
          .catch(() => undefined)
          .finally(() => {
            scheduleNext(
              computeJitteredIntervalMs(
                DEFAULT_HEARTBEAT_INTERVAL_MS,
                DEFAULT_HEARTBEAT_JITTER_MAX_MS,
              ),
            );
          });
      }, delayMs);
    };

    scheduleNext(2_000);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [isPaired, syncConnected, refreshOutboxCount]);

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

  // Atualização otimizada do cursor da letra (~30fps) para poupar CPU em TV Box
  useEffect(() => {
    if (engineState.status !== 'playing') return;
    const interval = setInterval(() => {
      if (engineRef.current) {
        setEngineState(engineRef.current.getState());
      }
    }, 33);
    return () => clearInterval(interval);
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

    let [instBuf, vocBuf] = await Promise.all([
      loadStemMedia(item.trackId, 'instrumental'),
      loadStemMedia(item.trackId, 'vocals'),
    ]);

    // Se a faixa foi recém-publicada no /compositor sem stems R2, sintetiza fallback sincronizado!
    if (!instBuf || !vocBuf) {
      const track = catalogRef.current.find((t) => t.trackId === item.trackId);
      if (!track) return false;
      const generated = synthesizeFallbackTrackStems(track.lyrics);
      await Promise.all([
        saveStemMedia(item.trackId, 'instrumental', generated.instrumentalWav),
        saveStemMedia(item.trackId, 'vocals', generated.vocalsWav),
      ]);
      instBuf = generated.instrumentalWav;
      vocBuf = generated.vocalsWav;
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
    setApplauseCount(0);
    setStageMode('playing');
    await engineRef.current.play();

    if (apiBaseUrl) {
      void notifyQueueItemAction(apiBaseUrl, currentItem.id, 'start_playing').catch(() => undefined);
    }
  }, [currentItem, apiBaseUrl, loadCurrentItemIfNeeded]);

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
      if (apiBaseUrl) {
        void notifyQueueItemAction(apiBaseUrl, currentItem.id, 'skip').catch(() => undefined);
      }
    }

    loadedItemIdRef.current = null;
    currentStartedAtRef.current = null;
    setStageMode('intermission');
  }, [currentItem, apiBaseUrl, recordCompletedOrSkippedPlay, removeQueueItem]);

  const handleAddTrackToQueue = useCallback(
    async (trackId: string, singerName: string, tableLabel: string) => {
      if (apiBaseUrl) {
        try {
          const res = await fetch(
            `${apiBaseUrl.replace(/\/+$/, '')}/api/v1/bars/${encodeURIComponent(barSlug)}/queue`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                trackId,
                singerName,
                tableLabel,
                pitchSemitones: engineState.pitchSemitones,
              }),
            },
          );
          if (res.ok) {
            const snap = await fetchBarQueue(apiBaseUrl, barSlug);
            await applyRemoteQueueSnapshot(snap);
            return;
          }
        } catch {
          // Cai para fila offline local se servidor inacessível
        }
      }

      const db = await getPlayerDb();
      const newItem: LocalQueueItem = {
        id: crypto.randomUUID(),
        trackId,
        singerName,
        tableLabel,
        pitchSemitones: engineState.pitchSemitones,
        addedAt: new Date().toISOString(),
      };
      await db.put('queue', newItem);
      setQueue((prev) => [...prev, newItem]);
    },
    [apiBaseUrl, barSlug, engineState.pitchSemitones, applyRemoteQueueSnapshot],
  );

  const handleFlushOutbox = useCallback(async () => {
    if (!outboxRef.current) return;
    const result = await outboxRef.current.flush();
    await refreshOutboxCount();
    setLastSyncMessage(
      result.remainingCount > 0
        ? isPaired
          ? `Pendente (${result.remainingCount}): ${result.lastError ?? 'aguardando conexão.'}`
          : `${result.remainingCount} evento(s) salvo(s) localmente. Pareie a TV no Painel do Operador para enviar.`
        : 'Outbox zerado e sincronizado com o servidor.',
    );
  }, [isPaired, refreshOutboxCount]);

  const handleStartPairing = useCallback(async () => {
    if (!apiBaseUrl) {
      setLastSyncMessage('Informe a URL do servidor antes de gerar código.');
      return;
    }
    try {
      const res = await startDevicePairing(apiBaseUrl);
      setPairingCode(res.pairingCode);

      // Faz polling suave a cada 2s até o dono do bar confirmar em /bar
      const poll = setInterval(() => {
        void claimDevicePairing(apiBaseUrl, res.pairingCode)
          .then((claim) => {
            if (claim.paired && claim.deviceToken) {
              clearInterval(poll);
              saveDeviceToken(claim.deviceToken);
              setIsPaired(true);
              setPairingCode(null);
              rebuildOutboxClient();
              setLastSyncMessage('TV pareada com sucesso!');
            }
          })
          .catch(() => clearInterval(poll));
      }, 2000);
    } catch {
      setLastSyncMessage('Não foi possível conectar ao servidor para parear.');
    }
  }, [apiBaseUrl, rebuildOutboxClient]);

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
        qrBaseUrl={apiBaseUrl || null}
        isOnline={isOnline}
        syncConnected={syncConnected}
        isPaired={isPaired}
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
        syncConnected={syncConnected}
        isPaired={isPaired}
        apiBaseUrl={apiBaseUrl}
        pairingCode={pairingCode}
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
        onSaveApiUrl={(url) => {
          saveCustomApiBaseUrl(url);
          setApiBaseUrl(getEffectiveApiBaseUrl() ?? '');
        }}
        onStartPairing={() => void handleStartPairing()}
        onUnpairDevice={() => {
          saveDeviceToken(null);
          setIsPaired(false);
          rebuildOutboxClient();
        }}
      />
    </div>
  );
}
