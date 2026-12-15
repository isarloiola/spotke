import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { generateUuidV4 } from '@spotke/shared';
import {
  DualStemKaraokeEngine,
  synthesizeFallbackTrackStems,
  type KaraokeEngineState,
} from '@spotke/audio-engine';
import { OperatorDock } from './components/OperatorDock.js';
import {
  TvStage,
  type ApplauseBurstVisual,
  type StageMode,
} from './components/TvStage.js';
import {
  claimDevicePairing,
  computeJitteredIntervalMs,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_HEARTBEAT_JITTER_MAX_MS,
  fetchBarAudioSettings,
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
  type RemoteBarAudioSettings,
  type RemoteQueueSnapshot,
} from './network/sync-client.js';
import {
  bootstrapPilotPlayer,
  createFallbackBootstrapResult,
} from './pilot/bootstrap.js';
import {
  getPlayerDb,
  type BarPromotionBanner,
  type CachedTrackRecord,
  type LocalQueueItem,
  type PlayerConfigState,
} from './storage/db.js';
import {
  deleteStemMedia,
  loadTrackAsset,
  requestPersistentStorageAndInspect,
  saveStemMedia,
  type StorageDiagnostics,
} from './storage/opfs.js';
import {
  exportLocalLibraryBackup,
  importSpotkePackage,
  type PackageImportSummary,
} from './storage/package-manager.js';
import { PlayEventOutbox } from './storage/outbox.js';
import { PhoneMicReceiver, type PhoneMicSignal } from './network/phone-mic.js';

const INITIAL_ENGINE_STATE: KaraokeEngineState = {
  status: 'idle',
  currentTimeMs: 0,
  durationMs: 0,
  instrumentalGain: 1,
  vocalGuideGain: 0.25,
  masterVolume: 0.9,
  pitchSemitones: 0,
  reverbWet: 0,
  reverbPreset: 'dry',
  capabilities: {
    pitchShiftingAvailable: false,
    pitchBackend: 'bypass-fallback',
  },
};

const APPLAUSE_EMOJIS = ['👏', '🔥', '⭐', '🎤'] as const;
const STORIES_AUTO_SECONDS = 6;
const INTRO_AUTO_SECONDS = 8;
const INTRO_ANNOUNCEMENT_MS = INTRO_AUTO_SECONDS * 1_000;

export function App() {
  const [loading, setLoading] = useState(true);
  const [barName, setBarName] = useState('Bar Piloto Spotkê');
  const [barSlug, setBarSlug] = useState('bar-piloto');
  const [playerConfig, setPlayerConfig] = useState<PlayerConfigState | null>(null);
  const [catalog, setCatalog] = useState<CachedTrackRecord[]>([]);
  const [queue, setQueue] = useState<LocalQueueItem[]>([]);
  const [promotions, setPromotions] = useState<BarPromotionBanner[]>([]);
  const [promoIdx, setPromoIdx] = useState(0);
  const [packageStatus, setPackageStatus] = useState<{
    type: 'ok' | 'err';
    message: string;
    summary?: PackageImportSummary;
  } | null>(null);
  const [packageBusy, setPackageBusy] = useState(false);

  const [apiBaseUrl, setApiBaseUrl] = useState<string>(() => getEffectiveApiBaseUrl() ?? '');
  const [syncConnected, setSyncConnected] = useState(false);
  const [isPaired, setIsPaired] = useState(() => Boolean(getSavedDeviceToken()));
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [operatorOpen, setOperatorOpen] = useState(false);
  const [stageMode, setStageMode] = useState<StageMode>('intermission');
  const [introCountdownSec, setIntroCountdownSec] = useState(INTRO_AUTO_SECONDS);
  const [storiesCountdownSec, setStoriesCountdownSec] = useState(STORIES_AUTO_SECONDS);

  const [engineState, setEngineState] = useState<KaraokeEngineState>(INITIAL_ENGINE_STATE);
  const [storageDiagnostics, setStorageDiagnostics] = useState<StorageDiagnostics | null>(null);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);

  const [lastFinishedTrack, setLastFinishedTrack] = useState<CachedTrackRecord | null>(null);
  const [lastFinishedSinger, setLastFinishedSinger] = useState<string | null>(null);
  const [applauseCount, setApplauseCount] = useState(0);
  const [applauseBursts, setApplauseBursts] = useState<ApplauseBurstVisual[]>([]);

  const engineRef = useRef<DualStemKaraokeEngine | null>(null);
  const outboxRef = useRef<PlayEventOutbox | null>(null);
  const pairingPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const currentStartedAtRef = useRef<string | null>(null);
  const loadedItemIdRef = useRef<string | null>(null);
  const autoStartingItemIdRef = useRef<string | null>(null);
  const barAudioSettingsRef = useRef<RemoteBarAudioSettings | null>(null);
  const phoneMicRef = useRef<PhoneMicReceiver | null>(null);

  const catalogRef = useRef<CachedTrackRecord[]>([]);
  catalogRef.current = catalog;
  const queueRef = useRef<LocalQueueItem[]>([]);
  queueRef.current = queue;
  const stageModeRef = useRef<StageMode>(stageMode);
  stageModeRef.current = stageMode;

  const catalogMap = useMemo(
    () => new Map(catalog.map((track) => [track.trackId, track])),
    [catalog],
  );

  const currentItem = queue[0] ?? null;
  const currentTrack = currentItem ? (catalogMap.get(currentItem.trackId) ?? null) : null;
  const currentItemId = currentItem?.id ?? null;
  const currentTrackReady = Boolean(currentTrack);
  const isStoriesMode = stageMode === 'stories';

  const currentItemRef = useRef<LocalQueueItem | null>(null);
  currentItemRef.current = currentItem;

  const nextItem = useMemo(() => {
    const item = queue[1];
    if (!item) return null;
    return {
      item,
      track: catalogMap.get(item.trackId),
    };
  }, [queue, catalogMap]);

  const spawnApplauseVisual = useCallback((count = 1) => {
    const visualCount = Math.min(8, Math.max(1, count));
    const created: ApplauseBurstVisual[] = [];
    for (let i = 0; i < visualCount; i++) {
      created.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${i}`,
        emoji: APPLAUSE_EMOJIS[Math.floor(Math.random() * APPLAUSE_EMOJIS.length)] ?? '👏',
        leftPct: 10 + Math.round(Math.random() * 80),
      });
    }
    setApplauseBursts((prev) => [...prev.slice(-24), ...created]);
    const ids = new Set(created.map((c) => c.id));
    setTimeout(() => {
      setApplauseBursts((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 2_600);
  }, []);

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
        const localVer = local?.trackVersion ?? local?.catalogVersion ?? (local ? 1 : 0);
        const becameRealAudio = Boolean(remoteTrack.hasRealAudio) && !local?.hasRealAudio;
        const versionChanged = remoteTrack.catalogVersion > localVer;

        if (!local || versionChanged || (becameRealAudio && local.source !== 'spotke-package')) {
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
            catalogVersion: remoteTrack.catalogVersion,
            defaultPitchSemitones: 0,
            musicalKey: remoteTrack.musicalKey,
            hasRealAudio: Boolean(remoteTrack.hasRealAudio),
            instrumentalUrl: remoteTrack.instrumentalUrl,
            vocalsUrl: remoteTrack.vocalsUrl,
            lyrics,
            cachedAt: new Date().toISOString(),
          };
          await db.put('catalog', updatedRecord);
          existing.set(remoteTrack.trackId, updatedRecord);

          // Pré-baixa stems reais para o cache OPFS offline assim que uma faixa real é publicada
          if (
            remoteTrack.hasRealAudio &&
            remoteTrack.instrumentalUrl &&
            remoteTrack.vocalsUrl &&
            becameRealAudio
          ) {
            const cleanBase = baseUrl.replace(/\/+$/, '');
            void Promise.all([
              fetch(`${cleanBase}${remoteTrack.instrumentalUrl}`),
              fetch(`${cleanBase}${remoteTrack.vocalsUrl}`),
            ])
              .then(async ([instRes, vocRes]) => {
                if (!instRes.ok || !vocRes.ok) return;
                const [instBuf, vocBuf] = await Promise.all([
                  instRes.arrayBuffer(),
                  vocRes.arrayBuffer(),
                ]);
                await Promise.all([
                  saveStemMedia(remoteTrack.trackId, 'instrumental', instBuf),
                  saveStemMedia(remoteTrack.trackId, 'vocals', vocBuf),
                ]);
              })
              .catch(() => undefined);
          }
        }
      }

      // Remove do cache offline local apenas faixas vindas do servidor (nunca faixas de pacotes .spotke)
      const remoteIds = new Set(manifest.tracks.map((t) => t.trackId));
      for (const [localId, localRec] of Array.from(existing.entries())) {
        if (localRec.source === 'spotke-package') continue;
        if (!remoteIds.has(localId)) {
          await db.delete('catalog', localId);
          existing.delete(localId);
          void deleteStemMedia(localId, localRec.mediaRevision);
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

    const newHeadId = merged[0]?.id ?? null;
    if (loadedItemIdRef.current && loadedItemIdRef.current !== newHeadId) {
      // A música em execução foi pulada/alterada remotamente no painel do bar
      engineRef.current?.stop();
      loadedItemIdRef.current = null;
      autoStartingItemIdRef.current = null;
      currentStartedAtRef.current = null;
      if (!newHeadId && stageModeRef.current !== 'stories') {
        setStageMode('intermission');
      }
    }

    setQueue(merged);
  }, []);

  const applyBarAudioSettings = useCallback((settings: RemoteBarAudioSettings) => {
    barAudioSettingsRef.current = settings;
    const phoneMic = phoneMicRef.current;
    if (phoneMic) {
      phoneMic.setGain(settings.phoneMicGain ?? 1);
      if (!settings.phoneMicEnabled) phoneMic.dispose();
    }
    const engine = engineRef.current;
    if (!engine) return;
    engine.setInstrumentalGain(settings.musicGain);
    engine.setVocalGuideGain(settings.vocalGuideGain);
    engine.setReverb(settings.reverbWet, settings.reverbPreset);
    engine.setPitchSemitones(settings.pitchSemitones);
  }, []);

  const syncAudioSettingsFromServer = useCallback(
    async (baseUrl: string, slug: string) => {
      if (!baseUrl) return;
      try {
        const settings = await fetchBarAudioSettings(baseUrl, slug);
        applyBarAudioSettings(settings);
      } catch {
        // Mantém últimos ajustes de áudio locais em modo offline
      }
    },
    [applyBarAudioSettings],
  );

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
      setPromotions(active);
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
    const finishedItem = queueRef.current[0];
    if (!finishedItem) return;

    const finishedTrack = catalogRef.current.find((t) => t.trackId === finishedItem.trackId) ?? null;
    const duration = engineRef.current?.getState().durationMs ?? finishedTrack?.durationMs ?? 0;

    await recordCompletedOrSkippedPlay(finishedItem, duration);
    await removeQueueItem(finishedItem.id);
    if (apiBaseUrl) {
      void notifyQueueItemAction(apiBaseUrl, finishedItem.id, 'complete').catch(() => undefined);
    }

    loadedItemIdRef.current = null;
    autoStartingItemIdRef.current = null;
    currentStartedAtRef.current = null;
    setLastFinishedTrack(finishedTrack);
    setLastFinishedSinger(finishedItem.singerName);
    setStoriesCountdownSec(STORIES_AUTO_SECONDS);
    setStageMode('stories');
  }, [apiBaseUrl, recordCompletedOrSkippedPlay, removeQueueItem]);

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

    void requestPersistentStorageAndInspect()
      .then((diag) => {
        if (active) setStorageDiagnostics(diag);
      })
      .catch(() => undefined);

    void (async () => {
      let bootTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        const boot = await Promise.race([
          bootstrapPilotPlayer(),
          new Promise<never>((_, reject) => {
            bootTimer = setTimeout(
              () => reject(new Error('Tempo limite ao inicializar banco local do player.')),
              8_000,
            );
          }),
        ]);

        if (!active) return;
        setPlayerConfig(boot.config);
        setBarName(boot.config.barName);
        setBarSlug(boot.config.barSlug);
        setCatalog(boot.catalog);
        setQueue(boot.queue);
        setPromotions(boot.promotions);
        await refreshOutboxCount().catch(() => undefined);
      } catch (err) {
        console.error('[player] falha no boot:', err);
        if (!active) return;
        const fallback = createFallbackBootstrapResult();
        setPlayerConfig(fallback.config);
        setBarName(fallback.config.barName);
        setBarSlug(fallback.config.barSlug);
        setCatalog(fallback.catalog);
        setQueue(fallback.queue);
        setPromotions(fallback.promotions);
        setLastSyncMessage('Palco iniciado em modo de recuperação local.');
      } finally {
        if (bootTimer) clearTimeout(bootTimer);
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (pairingPollRef.current) {
        clearInterval(pairingPollRef.current);
        pairingPollRef.current = null;
      }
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
          syncAudioSettingsFromServer(apiBaseUrl, barSlug),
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
        const count = payload.count ?? 1;
        setApplauseCount((c) => c + count);
        spawnApplauseVisual(count);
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

    const phoneMic = new PhoneMicReceiver({
      sendSignal: async (msg) => {
        await fetch(`${apiBaseUrl.replace(/\/+$/, '')}/api/v1/bar/mic/signal`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barSlug, role: 'player', ...msg }),
        });
      },
    });
    phoneMic.setGain(barAudioSettingsRef.current?.phoneMicGain ?? 1);
    phoneMicRef.current = phoneMic;

    es.addEventListener('mic.signal', (ev) => {
      try {
        if (!barAudioSettingsRef.current?.phoneMicEnabled) return;
        const msg = JSON.parse((ev as MessageEvent<string>).data) as PhoneMicSignal;
        void phoneMic.handleSignal(msg).catch(() => undefined);
      } catch {
        // sinal inválido
      }
    });

    es.addEventListener('audio.updated', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as {
          settings?: RemoteBarAudioSettings;
        };
        if (payload?.settings) {
          applyBarAudioSettings(payload.settings);
          return;
        }
      } catch {
        // Faz fallback para consulta REST
      }
      void syncAudioSettingsFromServer(apiBaseUrl, barSlug);
    });

    es.onerror = () => {
      if (!disposed) setSyncConnected(false);
    };

    return () => {
      disposed = true;
      es.close();
      phoneMic.dispose();
      phoneMicRef.current = null;
    };
  }, [
    loading,
    apiBaseUrl,
    barSlug,
    applyRemoteQueueSnapshot,
    applyBarAudioSettings,
    syncAudioSettingsFromServer,
    syncCatalogFromServer,
    syncPromotionsFromServer,
    spawnApplauseVisual,
  ]);

  // Heartbeat com Jitter quando TV pareada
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

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Navegador pode restringir fullscreen fora de ambiente compatível
    }
  }, []);

  // Monitoramento online/offline + atalhos O (Operador) e F (Tela cheia) + fullscreenchange
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'o') {
        setOperatorOpen((prev) => !prev);
      } else if (key === 'f') {
        void handleToggleFullscreen();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [handleToggleFullscreen]);

  // Atualização otimizada do cursor da letra (~30fps)
  useEffect(() => {
    if (engineState.status !== 'playing') return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (engineRef.current) {
        const next = engineRef.current.getState();
        setEngineState((prev) =>
          prev.currentTimeMs === next.currentTimeMs && prev.status === next.status ? prev : next,
        );
      }
    }, 33);
    return () => clearInterval(interval);
  }, [engineState.status]);

  // Rotação contínua de promoções na TV (tanto em espera quanto durante músicas)
  useEffect(() => {
    if (promotions.length <= 1) return;
    const timer = setInterval(() => {
      setPromoIdx((prev) => (prev + 1) % promotions.length);
    }, 10_000);
    return () => clearInterval(timer);
  }, [promotions.length]);

  // Contagem regressiva visível na tela durante a chamada do cantor (8s)
  useEffect(() => {
    if (stageMode !== 'intro') return;
    const timer = setInterval(() => {
      setIntroCountdownSec((prev) => Math.max(0, prev - 1));
    }, 1_000);
    return () => clearInterval(timer);
  }, [stageMode]);

  // Contagem regressiva automática no modo Stories (6s -> avança sozinho)
  useEffect(() => {
    if (stageMode !== 'stories') return;
    const timer = setInterval(() => {
      setStoriesCountdownSec((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setStageMode(queueRef.current[0] ? 'intro' : 'intermission');
          return 0;
        }
        return prev - 1;
      });
    }, 1_000);
    return () => clearInterval(timer);
  }, [stageMode]);

  const loadCurrentItemIfNeeded = useCallback(
    async (item: LocalQueueItem) => {
      const engine = engineRef.current;
      if (!engine) return false;
      if (loadedItemIdRef.current === item.id && engine.getState().status !== 'idle') {
        return true;
      }

      const track = catalogRef.current.find((t) => t.trackId === item.trackId);
      if (!track) return false;

      let [instBuf, vocBuf] = await Promise.all([
        loadTrackAsset(item.trackId, 'instrumental', track.mediaRevision),
        loadTrackAsset(item.trackId, 'vocals', track.mediaRevision),
      ]);

      if (instBuf && instBuf.byteLength > 0) {
        await engine.loadStems(instBuf, vocBuf);
        const liveAudio = barAudioSettingsRef.current;
        if (liveAudio) {
          engine.setInstrumentalGain(liveAudio.musicGain);
          engine.setVocalGuideGain(liveAudio.vocalGuideGain);
          engine.setReverb(liveAudio.reverbWet, liveAudio.reverbPreset);
          engine.setPitchSemitones(liveAudio.pitchSemitones);
        } else {
          engine.setPitchSemitones(0);
        }
        loadedItemIdRef.current = item.id;
        return true;
      }

      if (track.hasRealAudio && track.instrumentalUrl) {
        const effectiveBase = (apiBaseUrl || getEffectiveApiBaseUrl() || '').replace(/\/+$/, '');
        if (!effectiveBase) return false;
        const instRes = await fetch(`${effectiveBase}${track.instrumentalUrl}`);
        if (!instRes.ok) {
          return false;
        }
        const downloadedInst = await instRes.arrayBuffer();
        await saveStemMedia(item.trackId, 'instrumental', downloadedInst);
        instBuf = downloadedInst;

        if (track.vocalsUrl) {
          const vocRes = await fetch(`${effectiveBase}${track.vocalsUrl}`).catch(() => null);
          if (vocRes?.ok) {
            const downloadedVoc = await vocRes.arrayBuffer();
            await saveStemMedia(item.trackId, 'vocals', downloadedVoc);
            vocBuf = downloadedVoc;
          }
        }
      }

      if (!instBuf) {
        if (track.hasRealAudio) return false;
        const generated = synthesizeFallbackTrackStems(track.lyrics);
        await Promise.all([
          saveStemMedia(item.trackId, 'instrumental', generated.instrumentalWav),
          saveStemMedia(item.trackId, 'vocals', generated.vocalsWav),
        ]);
        instBuf = generated.instrumentalWav;
        vocBuf = generated.vocalsWav;
      }

      await engine.loadStems(instBuf, vocBuf);
      const liveAudio = barAudioSettingsRef.current;
      if (liveAudio) {
        engine.setInstrumentalGain(liveAudio.musicGain);
        engine.setVocalGuideGain(liveAudio.vocalGuideGain);
        engine.setReverb(liveAudio.reverbWet, liveAudio.reverbPreset);
        engine.setPitchSemitones(liveAudio.pitchSemitones);
      } else {
        engine.setPitchSemitones(0);
      }
      loadedItemIdRef.current = item.id;
      return true;
    },
    [apiBaseUrl],
  );

  // Reprodução 100% automática: detecta música na cabeça da fila e inicia sozinho
  useEffect(() => {
    if (loading || !audioUnlocked || isStoriesMode) return;
    if (!currentItemId) {
      if (stageModeRef.current !== 'intermission') {
        setStageMode('intermission');
      }
      return;
    }
    if (!currentTrackReady) {
      return;
    }

    const engineStatus = engineRef.current?.getState().status;
    if (
      autoStartingItemIdRef.current === currentItemId ||
      (loadedItemIdRef.current === currentItemId &&
        (engineStatus === 'playing' || engineStatus === 'paused'))
    ) {
      return;
    }

    const itemToStart = currentItemRef.current;
    if (!itemToStart) return;

    let cancelled = false;
    autoStartingItemIdRef.current = itemToStart.id;
    setIntroCountdownSec(INTRO_AUTO_SECONDS);
    setStageMode('intro');

    void (async () => {
      try {
        const [loaded] = await Promise.all([
          loadCurrentItemIfNeeded(itemToStart),
          new Promise<void>((resolve) => {
            setTimeout(resolve, INTRO_ANNOUNCEMENT_MS);
          }),
        ]);

        if (cancelled || !loaded || queueRef.current[0]?.id !== itemToStart.id) {
          return;
        }

        currentStartedAtRef.current = new Date().toISOString();
        setApplauseCount(0);
        setStageMode('playing');
        await engineRef.current?.play();

        if (apiBaseUrl) {
          void notifyQueueItemAction(apiBaseUrl, itemToStart.id, 'start_playing').catch(
            () => undefined,
          );
        }
      } catch {
        // Permite nova tentativa caso haja erro transitório
      } finally {
        if (autoStartingItemIdRef.current === itemToStart.id) {
          autoStartingItemIdRef.current = null;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    loading,
    audioUnlocked,
    isStoriesMode,
    currentItemId,
    currentTrackReady,
    apiBaseUrl,
    loadCurrentItemIfNeeded,
  ]);

  const handleUnlockStage = useCallback(async () => {
    try {
      await engineRef.current?.unlockAudio();
    } catch {
      // Segue mesmo se navegador exigir novo ciclo
    }
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      }
    } catch {
      // Fullscreen opcional se bloqueado pelo ambiente
    }
    setAudioUnlocked(true);
  }, []);

  const handleStartOrResume = useCallback(async () => {
    if (!currentItem || !engineRef.current) return;
    const ok = await loadCurrentItemIfNeeded(currentItem);
    if (!ok) return;
    if (!currentStartedAtRef.current) {
      currentStartedAtRef.current = new Date().toISOString();
    }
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
      if (apiBaseUrl) {
        void notifyQueueItemAction(apiBaseUrl, currentItem.id, 'skip').catch(() => undefined);
      }
    }

    loadedItemIdRef.current = null;
    autoStartingItemIdRef.current = null;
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
              headers: {
                'Content-Type': 'application/json',
                'X-Spotke-Operator': '1',
              },
              body: JSON.stringify({
                trackId,
                singerName,
                tableLabel,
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
      const track = catalogRef.current.find((t) => t.trackId === trackId);
      const newItem: LocalQueueItem = {
        id: generateUuidV4(),
        trackId,
        singerName,
        tableLabel,
        pitchSemitones: track?.defaultPitchSemitones ?? 0,
        addedAt: new Date().toISOString(),
      };
      await db.put('queue', newItem);
      setQueue((prev) => [...prev, newItem]);
    },
    [apiBaseUrl, barSlug, applyRemoteQueueSnapshot],
  );

  const handleFlushOutbox = useCallback(async () => {
    if (!outboxRef.current) return;
    const result = await outboxRef.current.flush();
    await refreshOutboxCount();
    setLastSyncMessage(
      result.remainingCount > 0
        ? isPaired
          ? `Pendente (${result.remainingCount}): ${result.lastError ?? 'aguardando conexão.'}`
          : `${result.remainingCount} evento(s) salvo(s) localmente. Pareie a TV no painel Bastidores para enviar.`
        : 'Outbox zerado e sincronizado com o servidor.',
    );
  }, [isPaired, refreshOutboxCount]);

  const handleStartPairing = useCallback(async () => {
    if (!apiBaseUrl) {
      setLastSyncMessage('Informe a URL do servidor antes de gerar código.');
      return;
    }
    if (pairingPollRef.current) {
      clearInterval(pairingPollRef.current);
      pairingPollRef.current = null;
    }
    try {
      const res = await startDevicePairing(apiBaseUrl);
      setPairingCode(res.pairingCode);

      const startedAt = Date.now();
      const poll = setInterval(() => {
        if (Date.now() - startedAt > 10 * 60 * 1000) {
          clearInterval(poll);
          if (pairingPollRef.current === poll) pairingPollRef.current = null;
          setPairingCode(null);
          return;
        }
        void claimDevicePairing(apiBaseUrl, res.pairingCode)
          .then((claim) => {
            if (claim.paired && claim.deviceToken) {
              clearInterval(poll);
              if (pairingPollRef.current === poll) pairingPollRef.current = null;
              saveDeviceToken(claim.deviceToken);
              setIsPaired(true);
              setPairingCode(null);
              rebuildOutboxClient();
              setLastSyncMessage('TV pareada com sucesso!');
            }
          })
          .catch(() => {
            clearInterval(poll);
            if (pairingPollRef.current === poll) pairingPollRef.current = null;
          });
      }, 2000);
      pairingPollRef.current = poll;
    } catch {
      setLastSyncMessage('Não foi possível conectar ao servidor para parear.');
    }
  }, [apiBaseUrl, rebuildOutboxClient]);

  const handleImportSpotkePackage = useCallback(async (file: File) => {
    setPackageBusy(true);
    setPackageStatus(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const summary = await importSpotkePackage(bytes);

      const db = await getPlayerDb();
      const [nextCatalog, nextQueueRaw, nextConfig, nextDiag] = await Promise.all([
        db.getAll('catalog'),
        db.getAll('queue'),
        db.get('player_state', 'config'),
        requestPersistentStorageAndInspect(),
      ]);

      const nextQueue = [...nextQueueRaw].sort((a, b) => a.addedAt.localeCompare(b.addedAt));
      setCatalog(nextCatalog);
      setQueue(nextQueue);
      setStorageDiagnostics(nextDiag);
      if (nextConfig) {
        setPlayerConfig(nextConfig);
        setBarName(nextConfig.barName);
      }

      // Se a música tocando agora foi removida por tombstone, encerra e avança
      const activeHead = queueRef.current[0];
      if (activeHead && !nextCatalog.some((t) => t.trackId === activeHead.trackId)) {
        engineRef.current?.stop();
        loadedItemIdRef.current = null;
        autoStartingItemIdRef.current = null;
        currentStartedAtRef.current = null;
        setStageMode('intermission');
      }

      setPackageStatus({
        type: 'ok',
        summary,
        message: `Importação concluída: ${summary.added} novas, ${summary.updated} atualizadas, ${summary.removed} removidas, ${summary.ignored} ignoradas.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível importar o pacote .spotke. Catálogo anterior mantido intacto.';
      setPackageStatus({
        type: 'err',
        message: msg,
      });
    } finally {
      setPackageBusy(false);
    }
  }, []);

  const handleExportBackup = useCallback(async () => {
    setPackageBusy(true);
    setPackageStatus(null);
    try {
      const backup = await exportLocalLibraryBackup();
      const copy = new Uint8Array(backup.bytes.byteLength);
      copy.set(backup.bytes);
      const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = backup.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      const mb = (backup.sizeBytes / (1024 * 1024)).toFixed(2);
      setPackageStatus({
        type: 'ok',
        message: `Backup "${backup.filename}" exportado (${backup.trackCount} faixa(s) · ${mb} MB).`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível gerar o backup local.';
      setPackageStatus({
        type: 'err',
        message: msg,
      });
    } finally {
      setPackageBusy(false);
    }
  }, []);

  if (loading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-black text-zinc-200">
        <p className="text-lg font-semibold">Preparando palco...</p>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden">
      <TvStage
        barName={barName}
        barSlug={barSlug}
        qrBaseUrl={apiBaseUrl || null}
        syncConnected={syncConnected}
        audioUnlocked={audioUnlocked}
        isFullscreen={isFullscreen}
        stageMode={stageMode}
        currentItem={currentItem}
        currentTrack={currentTrack}
        lastFinishedTrack={lastFinishedTrack}
        lastFinishedSinger={lastFinishedSinger}
        nextItem={nextItem}
        activePromotion={promotions[promoIdx] ?? null}
        engineState={engineState}
        applauseCount={applauseCount}
        applauseBursts={applauseBursts}
        introCountdownSec={introCountdownSec}
        storiesCountdownSec={storiesCountdownSec}
        onUnlockStage={() => void handleUnlockStage()}
        onToggleFullscreen={() => void handleToggleFullscreen()}
        onToggleOperator={() => setOperatorOpen((prev) => !prev)}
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
        playerConfig={playerConfig}
        packageStatus={packageStatus}
        packageBusy={packageBusy}
        storageDiagnostics={storageDiagnostics}
        pendingOutboxCount={pendingOutboxCount}
        lastSyncMessage={lastSyncMessage}
        onClose={() => setOperatorOpen(false)}
        onImportPackage={(file) => void handleImportSpotkePackage(file)}
        onExportBackup={() => void handleExportBackup()}
        onPlay={() => void handleStartOrResume()}
        onPause={handlePause}
        onRestart={() => void handleRestart()}
        onSkip={() => void handleSkip()}
        onChangeVocalGuide={(gain) => engineRef.current?.setVocalGuideGain(gain)}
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
          if (pairingPollRef.current) {
            clearInterval(pairingPollRef.current);
            pairingPollRef.current = null;
          }
          setPairingCode(null);
          saveDeviceToken(null);
          setIsPaired(false);
          rebuildOutboxClient();
        }}
      />
    </div>
  );
}
