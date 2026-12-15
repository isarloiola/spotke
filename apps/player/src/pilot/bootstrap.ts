import { generateUuidV4 } from '@spotke/shared';
import { buildDemoPilotTracks } from '@spotke/audio-engine';
import {
  getPlayerDb,
  type BarPromotionBanner,
  type CachedTrackRecord,
  type LocalQueueItem,
  type PlayerConfigState,
} from '../storage/db.js';
import { hasStemMedia, saveStemMedia } from '../storage/opfs.js';

export const CURRENT_PILOT_SEED_VERSION = 3;

export interface PilotBootstrapResult {
  config: PlayerConfigState;
  catalog: CachedTrackRecord[];
  queue: LocalQueueItem[];
  promotions: BarPromotionBanner[];
}

const DEFAULT_PROMOTIONS: BarPromotionBanner[] = [
  {
    id: 'promo-double-chopp',
    title: 'Double Chopp até as 21h',
    subtitle: 'Peça na mesa e ganhe 1 ficha extra para cantar músicas autorais!',
    badge: 'Promoção da Casa',
    displaySeconds: 12,
  },
  {
    id: 'promo-compositor-local',
    title: 'Noite de Talentos Spotkê',
    subtitle: 'Escaneie o QR Code ao lado, escolha sua música e acompanhe a fila pelo celular.',
    badge: 'Karaokê Interativo',
    displaySeconds: 12,
  },
];

const DEFAULT_CONFIG: PlayerConfigState = {
  key: 'config',
  barName: 'Bar Piloto Spotkê',
  barSlug: 'bar-piloto',
  paired: true,
  pilotSeeded: true,
  pilotSeedVersion: CURRENT_PILOT_SEED_VERSION,
};

let inFlightBootstrap: Promise<PilotBootstrapResult> | null = null;

async function runPilotBootstrap(): Promise<PilotBootstrapResult> {
  const db = await getPlayerDb();
  const existingConfig = await db.get('player_state', 'config');

  const alreadyImportedPackage = Boolean(existingConfig?.lastImportedPackageId);
  if (
    !alreadyImportedPackage &&
    (!existingConfig?.pilotSeeded || (existingConfig.pilotSeedVersion ?? 1) < CURRENT_PILOT_SEED_VERSION)
  ) {
    const demos = buildDemoPilotTracks();
    const nowIso = new Date().toISOString();

    for (const demo of demos) {
      // Atualiza sempre os stems na versão nova para incluir a música completa de 2m24s.
      try {
        const needsWrite =
          (existingConfig?.pilotSeedVersion ?? 1) < CURRENT_PILOT_SEED_VERSION ||
          !(await hasStemMedia(demo.trackId));
        if (needsWrite) {
          await saveStemMedia(demo.trackId, 'instrumental', demo.instrumentalWav);
          await saveStemMedia(demo.trackId, 'vocals', demo.vocalsWav);
        }
      } catch (err) {
        console.warn('[bootstrap] falha ao gravar mídia demo no OPFS/IDB:', demo.trackId, err);
      }

      await db.put('catalog', {
        trackId: demo.trackId,
        title: demo.title,
        artistDisplay: demo.artistDisplay,
        composerHandle: demo.composerHandle,
        genre: demo.genre,
        isOriginal: demo.isOriginal,
        durationMs: demo.durationMs,
        lufsIntegrated: demo.lufsIntegrated,
        defaultPitchSemitones: 0,
        lyrics: demo.lyrics,
        cachedAt: nowIso,
      });
    }

    const existingPromos = await db.getAll('promotions');
    if (existingPromos.length === 0) {
      for (const promo of DEFAULT_PROMOTIONS) {
        await db.put('promotions', promo);
      }
    }

    const existingQueue = await db.getAll('queue');
    if (existingQueue.length === 0 && demos[0] && demos[1]) {
      await db.put('queue', {
        id: generateUuidV4(),
        trackId: demos[0].trackId,
        singerName: 'Mesa 04 — Lucas',
        tableLabel: 'Mesa 04',
        pitchSemitones: 0,
        addedAt: new Date(Date.now()).toISOString(),
      });
      await db.put('queue', {
        id: generateUuidV4(),
        trackId: demos[1].trackId,
        singerName: 'Mesa 09 — Camila',
        tableLabel: 'Mesa 09',
        pitchSemitones: 0,
        addedAt: new Date(Date.now() + 10).toISOString(),
      });
    }

    await db.put('player_state', {
      ...(existingConfig ?? DEFAULT_CONFIG),
      pilotSeeded: true,
      pilotSeedVersion: CURRENT_PILOT_SEED_VERSION,
    });
  }

  const [config, catalog, queueRaw, promotions] = await Promise.all([
    db.get('player_state', 'config'),
    db.getAll('catalog'),
    db.getAll('queue'),
    db.getAll('promotions'),
  ]);

  const queue = [...queueRaw].sort((a, b) => a.addedAt.localeCompare(b.addedAt));

  return {
    config: config ?? DEFAULT_CONFIG,
    catalog,
    queue,
    promotions,
  };
}

/**
 * Inicializa o armazenamento local (IndexedDB + OPFS) com a música completa (2m24s)
 * e todas as 4 faixas do catálogo piloto para funcionar instantaneamente offline ou conectado.
 * Protegido com single-flight contra corrida dupla do React StrictMode.
 */
export function bootstrapPilotPlayer(): Promise<PilotBootstrapResult> {
  if (!inFlightBootstrap) {
    inFlightBootstrap = runPilotBootstrap().finally(() => {
      inFlightBootstrap = null;
    });
  }
  return inFlightBootstrap;
}

export function createFallbackBootstrapResult(): PilotBootstrapResult {
  return {
    config: { ...DEFAULT_CONFIG },
    catalog: [],
    queue: [],
    promotions: [...DEFAULT_PROMOTIONS],
  };
}
