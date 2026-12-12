import { buildDemoPilotTracks } from '@spotke/audio-engine';
import {
  getPlayerDb,
  type BarPromotionBanner,
  type CachedTrackRecord,
  type LocalQueueItem,
  type PlayerConfigState,
} from '../storage/db.js';
import { hasStemMedia, saveStemMedia } from '../storage/opfs.js';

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
};

/**
 * Inicializa o armazenamento local (IndexedDB + OPFS) com as faixas demo sintetizadas
 * e banners do bar para que o player funcione 100% offline desde a primeira abertura.
 */
export async function bootstrapPilotPlayer(): Promise<PilotBootstrapResult> {
  const db = await getPlayerDb();
  const existingConfig = await db.get('player_state', 'config');

  if (!existingConfig?.pilotSeeded) {
    const demos = buildDemoPilotTracks();
    const nowIso = new Date().toISOString();

    for (const demo of demos) {
      const alreadyHasStems = await hasStemMedia(demo.trackId);
      if (!alreadyHasStems) {
        await saveStemMedia(demo.trackId, 'instrumental', demo.instrumentalWav);
        await saveStemMedia(demo.trackId, 'vocals', demo.vocalsWav);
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
        lyrics: demo.lyrics,
        cachedAt: nowIso,
      });
    }

    for (const promo of DEFAULT_PROMOTIONS) {
      await db.put('promotions', promo);
    }

    const existingQueue = await db.getAll('queue');
    if (existingQueue.length === 0 && demos[0] && demos[1]) {
      await db.put('queue', {
        id: crypto.randomUUID(),
        trackId: demos[0].trackId,
        singerName: 'Mesa 04 — Lucas',
        tableLabel: 'Mesa 04',
        pitchSemitones: 0,
        addedAt: new Date(Date.now()).toISOString(),
      });
      await db.put('queue', {
        id: crypto.randomUUID(),
        trackId: demos[1].trackId,
        singerName: 'Mesa 09 — Camila',
        tableLabel: 'Mesa 09',
        pitchSemitones: 0,
        addedAt: new Date(Date.now() + 10).toISOString(),
      });
    }

    await db.put('player_state', DEFAULT_CONFIG);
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
