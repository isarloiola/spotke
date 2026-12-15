import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  DEFAULT_MAX_ACTIVE_REQUESTS_PER_GUEST,
  getMinimumValidPlayMs,
  type CatalogSearchQuery,
  type EngagementPlatform,
  type EnqueueTrackInput,
  type PlayEventInput,
  type PlayerHeartbeatInput,
  type QueueItemStatus,
  type SubscriptionStatus,
} from '@spotke/shared';
import {
  InMemoryCatalogSearchProvider,
  type SearchableTrack,
} from './catalog-search';
import {
  ApplauseAggregator,
  BarRealtimeBroadcaster,
} from './realtime-broadcast';

const DEMO_SEED_TRACK_IDS = [
  '11111111-1111-4111-8111-111111111101',
  '22222222-2222-4222-8222-222222222202',
  '33333333-3333-4333-8333-333333333303',
  '44444444-4444-4444-8444-444444444404',
] as const;

export interface BarRecord {
  id: string;
  slug: string;
  name: string;
  city: string;
  state: string;
  subscriptionActive: boolean;
  moderationMode: boolean;
  maxActiveRequestsPerGuest: number;
}

export interface BarDeviceRecord {
  id: string;
  barId: string;
  name: string;
  deviceTokenHash: string;
  appVersion: string | null;
  cachedTracksCount: number;
  lastHeartbeatAt: string | null;
  revokedAt: string | null;
}

export interface PendingPairingRecord {
  pairingCode: string;
  expiresAtMs: number;
  confirmedBarId: string | null;
  deviceId: string | null;
  issuedToken: string | null;
}

export interface PromotionRecord {
  id: string;
  barId: string;
  title: string;
  subtitle: string;
  badge: string;
  displaySeconds: number;
  isActive: boolean;
}

export interface QueueItemRecord {
  id: string;
  barId: string;
  trackId: string;
  trackTitle: string;
  artistDisplay: string;
  composerHandle: string;
  isOriginal: boolean;
  socialLinks: SearchableTrack['socialLinks'];
  guestSessionId: string;
  singerName: string;
  tableLabel?: string;
  pitchSemitones: number;
  status: QueueItemStatus;
  position: number;
  createdAt: string;
}

export interface RecordedPlayEvent {
  clientEventId: string;
  barId: string;
  deviceId: string;
  trackId: string;
  playedMs: number;
  isValidForRoyalty: boolean;
  invalidationReason: string | null;
  createdAt: string;
}

export interface EngagementEventRecord {
  id: string;
  barId: string;
  trackId: string;
  targetPlatform: EngagementPlatform;
  guestSessionId: string;
  createdAt: string;
}

export type QueueAction =
  | 'approve'
  | 'start_playing'
  | 'complete'
  | 'skip'
  | 'cancel'
  | 'move_up';

export type BarReverbPreset = 'dry' | 'pub' | 'stage' | 'hall';

export interface PhysicalMicGuide {
  micChannelLabel: string;
  micGainHint: string;
  micReverbHint: string;
  notes: string;
}

export interface BarAudioSettings {
  barId: string;
  barSlug: string;
  musicGain: number;
  vocalGuideGain: number;
  reverbWet: number;
  reverbPreset: BarReverbPreset;
  pitchSemitones: number;
  /** Modo experimental: celular do cliente como microfone (WebRTC, com atraso). */
  phoneMicEnabled: boolean;
  phoneMicGain: number;
  physicalMicGuide: PhysicalMicGuide;
  updatedAt: string;
}

export interface MicSignalMessage {
  clientId: string;
  role: 'phone' | 'player';
  kind: 'offer' | 'answer' | 'candidate' | 'hangup';
  data?: unknown;
}

export interface UpdateBarAudioInput {
  musicGain?: number;
  vocalGuideGain?: number;
  reverbWet?: number;
  reverbPreset?: BarReverbPreset;
  pitchSemitones?: number;
  phoneMicEnabled?: boolean;
  phoneMicGain?: number;
  resetDefaults?: boolean;
  physicalMicGuide?: Partial<PhysicalMicGuide>;
}

export function hashDeviceToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function generatePairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[(bytes[i] ?? 0) % alphabet.length];
  }
  return code;
}

export class DomainError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
  ) {
    super(message);
  }
}

export class BarOperationsService {
  readonly broadcaster = new BarRealtimeBroadcaster();
  readonly applauseAggregator = new ApplauseAggregator(this.broadcaster, 1000);

  private readonly bars = new Map<string, BarRecord>();
  private readonly tracks = new Map<string, SearchableTrack>();
  private readonly devices = new Map<string, BarDeviceRecord>();
  private readonly pairings = new Map<string, PendingPairingRecord>();
  private readonly promotions = new Map<string, PromotionRecord>();
  private readonly audioSettings = new Map<string, BarAudioSettings>();
  private readonly queue: QueueItemRecord[] = [];
  private readonly playEvents = new Map<string, RecordedPlayEvent>();
  private readonly engagementEvents: EngagementEventRecord[] = [];
  private readonly searchProvider: InMemoryCatalogSearchProvider;

  constructor() {
    this.searchProvider = new InMemoryCatalogSearchProvider(() => Array.from(this.tracks.values()));
    this.seedDefaults();
  }

  private seedDefaults(): void {
    const pilotBarId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    this.bars.set(pilotBarId, {
      id: pilotBarId,
      slug: 'bar-piloto',
      name: 'Bar Piloto Spotkê',
      city: 'São Paulo',
      state: 'SP',
      subscriptionActive: true,
      moderationMode: false,
      maxActiveRequestsPerGuest: DEFAULT_MAX_ACTIVE_REQUESTS_PER_GUEST,
    });

    const seedTracks: SearchableTrack[] = [
      {
        trackId: '11111111-1111-4111-8111-111111111101',
        title: 'Noite no Boteco (Versão Completa)',
        artistDisplay: 'João da Viola',
        composerHandle: '@joaodaviola',
        genre: 'Sertanejo / Modão',
        isOriginal: true,
        durationMs: 144_000,
        catalogVersion: 2,
        defaultPitchSemitones: 0,
        musicalKey: 'Sol Maior (G)',
        lyricsSnippet:
          'Quinta feira chegou e o bar ja abriu canta comigo que hoje a noite e nossa',
        socialLinks: {
          instagram: 'https://instagram.com/joaodaviola',
          spotify: 'https://open.spotify.com',
          tiktok: 'https://tiktok.com/@joaodaviola',
        },
      },
      {
        trackId: '22222222-2222-4222-8222-222222222202',
        title: 'Samba da Esquina (Piloto)',
        artistDisplay: 'Marina Ribeiro',
        composerHandle: '@marinaribeiro',
        genre: 'Pagode / Samba',
        isOriginal: true,
        durationMs: 32_000,
        catalogVersion: 2,
        defaultPitchSemitones: 0,
        musicalKey: 'Ré Maior (D)',
        lyricsSnippet: 'Na roda de samba o sorriso aparece bate na palma da mao',
        socialLinks: {
          instagram: 'https://instagram.com/marinaribeiro',
          spotify: 'https://open.spotify.com',
        },
      },
      {
        trackId: '33333333-3333-4333-8333-333333333303',
        title: 'Coração de Neon',
        artistDisplay: 'Banda Estrada Real',
        composerHandle: '@bandaestradareal',
        genre: 'Pop Rock / MPB',
        isOriginal: true,
        durationMs: 34_000,
        catalogVersion: 2,
        defaultPitchSemitones: 0,
        musicalKey: 'Lá Menor (Am)',
        lyricsSnippet: 'Luz da cidade acende o refrao na madrugada',
        socialLinks: {
          instagram: 'https://instagram.com/bandaestradareal',
          tiktok: 'https://tiktok.com/@bandaestradareal',
        },
      },
      {
        trackId: '44444444-4444-4444-8444-444444444404',
        title: 'Chão de Estrelas (Clássico)',
        artistDisplay: 'Acervo Nacional',
        composerHandle: '@acervonacional',
        genre: 'MPB',
        isOriginal: false,
        durationMs: 30_000,
        catalogVersion: 2,
        defaultPitchSemitones: 0,
        musicalKey: 'Dó Maior (C)',
        lyricsSnippet: 'Minha vida era um palco iluminado',
        socialLinks: {},
      },
    ];

    for (const track of seedTracks) {
      this.tracks.set(track.trackId, track);
    }

    this.promotions.set('promo-1', {
      id: 'promo-1',
      barId: pilotBarId,
      title: 'Double Chopp até as 21h',
      subtitle: 'Peça na mesa e ganhe prioridade cantando músicas autorais!',
      badge: 'Promoção da Casa',
      displaySeconds: 12,
      isActive: true,
    });
    this.promotions.set('promo-2', {
      id: 'promo-2',
      barId: pilotBarId,
      title: 'Porção de Fritas + Balde 5 Long Necks',
      subtitle: 'Oferta especial de quinta a sábado.',
      badge: 'Combo da Noite',
      displaySeconds: 10,
      isActive: true,
    });
  }

  getBarBySlug(slug: string): BarRecord {
    for (const bar of this.bars.values()) {
      if (bar.slug === slug) return bar;
    }
    throw new DomainError(`Bar "${slug}" não encontrado.`, 404, 'BAR_NOT_FOUND');
  }

  getBarById(barId: string): BarRecord {
    const bar = this.bars.get(barId);
    if (!bar) {
      throw new DomainError('Bar não encontrado.', 404, 'BAR_NOT_FOUND');
    }
    return bar;
  }

  listBars(): BarRecord[] {
    return Array.from(this.bars.values());
  }

  getCustomBars(): BarRecord[] {
    const pilotId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    return Array.from(this.bars.values()).filter((b) => b.id !== pilotId);
  }

  hydrateCustomBars(bars: BarRecord[]): void {
    for (const bar of bars) {
      if (bar?.id && bar.slug && bar.name) {
        this.bars.set(bar.id, bar);
      }
    }
  }

  createBar(input: {
    id?: string;
    name: string;
    slug?: string;
    city?: string;
    state?: string;
  }): BarRecord {
    const cleanName = input.name.trim();
    if (cleanName.length < 2) {
      throw new DomainError('Nome do bar deve ter ao menos 2 caracteres.', 400, 'INVALID_BAR_NAME');
    }

    const baseSlug = (input.slug?.trim() || cleanName)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const slug = baseSlug || `bar-${randomUUID().slice(0, 6)}`;

    for (const existing of this.bars.values()) {
      if (existing.slug === slug) {
        throw new DomainError(`Já existe um bar com slug "${slug}".`, 409, 'BAR_SLUG_EXISTS');
      }
    }

    const bar: BarRecord = {
      id: input.id ?? randomUUID(),
      slug,
      name: cleanName,
      city: input.city?.trim() || 'Brasil',
      state: input.state?.trim().toUpperCase().slice(0, 2) || 'BR',
      subscriptionActive: true,
      moderationMode: false,
      maxActiveRequestsPerGuest: DEFAULT_MAX_ACTIVE_REQUESTS_PER_GUEST,
    };

    this.bars.set(bar.id, bar);
    return bar;
  }

  setBarSubscriptionStatus(barId: string, status: SubscriptionStatus): BarRecord {
    const bar = this.getBarById(barId);
    bar.subscriptionActive = status === 'active' || status === 'trial';
    return bar;
  }

  /**
   * Publica ou atualiza uma faixa aprovada no Portal do Compositor para o catálogo dos bares.
   */
  upsertPublishedTrack(track: SearchableTrack): void {
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
    if (!isTestEnv && track.hasRealAudio) {
      for (const demoId of DEMO_SEED_TRACK_IDS) {
        this.tracks.delete(demoId);
      }
    }
    this.tracks.set(track.trackId, track);
    for (const bar of this.bars.values()) {
      void this.broadcaster.publish(bar.id, 'catalog.updated', {
        trackId: track.trackId,
        catalogVersion: track.catalogVersion,
      });
    }
  }

  /**
   * Remove uma faixa do catálogo dos bares, cancela pedidos ativos dela na fila
   * e promove a próxima música se ela estiver tocando no palco.
   */
  removeTrack(trackId: string): boolean {
    if (!this.tracks.has(trackId)) {
      return false;
    }

    this.tracks.delete(trackId);

    const affectedBarIds = new Set<string>();
    for (const item of this.queue) {
      if (
        item.trackId === trackId &&
        (item.status === 'playing' ||
          item.status === 'queued' ||
          item.status === 'pending_approval')
      ) {
        item.status = 'canceled';
        affectedBarIds.add(item.barId);
      }
    }

    for (const barId of affectedBarIds) {
      this.promoteNextIfIdle(barId);
      void this.broadcaster.publish(barId, 'queue.updated', {
        action: 'track_deleted',
        trackId,
      });
    }

    for (const bar of this.bars.values()) {
      void this.broadcaster.publish(bar.id, 'catalog.updated', {
        action: 'deleted',
        trackId,
      });
    }

    return true;
  }

  /**
   * Retorna todas as TVs pareadas na plataforma (usado para monitoramento operacional).
   */
  listAllDevices(): Array<Omit<BarDeviceRecord, 'deviceTokenHash'> & { barName: string }> {
    return Array.from(this.devices.values()).map(({ deviceTokenHash: _hidden, ...safe }) => ({
      ...safe,
      barName: this.bars.get(safe.barId)?.name ?? safe.barId,
    }));
  }

  /**
   * Gera manifesto delta cacheável na CDN para reduzir carga em picos (19h).
   */
  getPublicCatalogManifest(sinceVersion = 0) {
    const allTracks = Array.from(this.tracks.values());
    const delta = allTracks.filter((t) => t.catalogVersion > sinceVersion);
    const latestCatalogVersion = allTracks.reduce(
      (max, t) => Math.max(max, t.catalogVersion),
      0,
    );
    const etag = `"spotke-manifest-v${latestCatalogVersion}-n${allTracks.length}"`;

    return {
      schemaVersion: 1,
      sinceVersion,
      latestCatalogVersion,
      recommendedSyncJitterMaxSec: 180,
      etag,
      tracks: delta.map((t) => ({
        trackId: t.trackId,
        title: t.title,
        artistDisplay: t.artistDisplay,
        composerHandle: t.composerHandle,
        genre: t.genre,
        isOriginal: t.isOriginal,
        durationMs: t.durationMs,
        catalogVersion: t.catalogVersion,
        defaultPitchSemitones: t.defaultPitchSemitones ?? 0,
        musicalKey: t.detectedMusicalKey ?? t.musicalKey,
        detectedMusicalKey: t.detectedMusicalKey ?? t.musicalKey,
        detectedBpm: t.detectedBpm,
        hasRealAudio: Boolean(t.hasRealAudio),
        instrumentalUrl: t.hasRealAudio
          ? (t.instrumentalUrl ?? `/api/v1/tracks/${t.trackId}/media?stem=instrumental`)
          : undefined,
        vocalsUrl: t.hasRealAudio
          ? (t.vocalsUrl ?? `/api/v1/tracks/${t.trackId}/media?stem=vocals`)
          : undefined,
        lyrics: t.lyrics,
        instrumentalKey: `tracks/${t.trackId}/instrumental.m4a`,
        vocalsKey: `tracks/${t.trackId}/vocals.m4a`,
        lyricsKey: `tracks/${t.trackId}/lyrics.json`,
      })),
    };
  }

  async searchCatalog(barSlug: string, query: CatalogSearchQuery) {
    const bar = this.getBarBySlug(barSlug);
    const result = await this.searchProvider.search({
      barId: bar.id,
      query: query.q,
      genre: query.genre,
      onlyOriginals: query.onlyOriginals,
      limit: query.limit,
      offset: query.offset,
    });

    const itemsWithMeta = result.items.map((item) => {
      const full = this.tracks.get(item.trackId);
      return {
        ...item,
        defaultPitchSemitones: full?.defaultPitchSemitones ?? 0,
        musicalKey: full?.detectedMusicalKey ?? full?.musicalKey,
        detectedMusicalKey: full?.detectedMusicalKey ?? full?.musicalKey,
        detectedBpm: full?.detectedBpm,
        hasRealAudio: Boolean(full?.hasRealAudio),
        composerHandle: full?.composerHandle ?? '',
        socialLinks: full?.socialLinks ?? {},
      };
    });

    return {
      bar: {
        id: bar.id,
        slug: bar.slug,
        name: bar.name,
        moderationMode: bar.moderationMode,
      },
      items: itemsWithMeta,
      totalEstimate: result.totalEstimate,
      provider: result.provider,
    };
  }

  getQueueSnapshot(barSlug: string, guestSessionId?: string) {
    const bar = this.getBarBySlug(barSlug);
    const activeStatuses = new Set<QueueItemStatus>([
      'playing',
      'queued',
      'pending_approval',
    ]);

    const items = this.queue
      .filter((q) => q.barId === bar.id && activeStatuses.has(q.status))
      .sort((a, b) => {
        if (a.status === 'playing' && b.status !== 'playing') return -1;
        if (b.status === 'playing' && a.status !== 'playing') return 1;
        return a.position - b.position;
      });

    const recentlyCompleted = this.queue
      .filter((q) => q.barId === bar.id && q.status === 'completed')
      .slice(-1)[0] ?? null;

    const myItems = guestSessionId
      ? items.filter((i) => i.guestSessionId === guestSessionId)
      : [];

    return {
      bar: {
        id: bar.id,
        slug: bar.slug,
        name: bar.name,
        moderationMode: bar.moderationMode,
        maxActiveRequestsPerGuest: bar.maxActiveRequestsPerGuest,
      },
      nowPlaying: items.find((i) => i.status === 'playing') ?? null,
      queued: items.filter((i) => i.status === 'queued'),
      pendingApproval: items.filter((i) => i.status === 'pending_approval'),
      lastCompleted: recentlyCompleted,
      myActiveRequestsCount: myItems.length,
    };
  }

  private ensureAudioSettings(bar: BarRecord): BarAudioSettings {
    // Singleton global pode ter sido criado antes deste campo existir (hot reload)
    if (!this.audioSettings) {
      (this as unknown as { audioSettings: Map<string, BarAudioSettings> }).audioSettings =
        new Map();
    }
    const existing = this.audioSettings.get(bar.id);
    if (existing) {
      return existing;
    }

    const created: BarAudioSettings = {
      barId: bar.id,
      barSlug: bar.slug,
      musicGain: 1,
      vocalGuideGain: 0.25,
      reverbWet: 0,
      reverbPreset: 'dry',
      pitchSemitones: 0,
      phoneMicEnabled: false,
      phoneMicGain: 1,
      physicalMicGuide: {
        micChannelLabel: 'Canais 1 e 2 (Mic A / Mic B)',
        micGainHint: 'Ganho de entrada em 12h (sem bater no pico vermelho)',
        micReverbHint: 'FX / Echo do canal entre 25% e 35% direto na mesa',
        notes:
          'Ligue os microfones direto na mesa de som ou caixa ativa com a saída da TV Box para manter latência zero.',
      },
      updatedAt: new Date().toISOString(),
    };
    this.audioSettings.set(bar.id, created);
    return created;
  }

  private resetPitchForNextSinger(barId: string): void {
    const bar = this.bars.get(barId);
    if (!bar) return;
    const settings = this.ensureAudioSettings(bar);
    if (settings.pitchSemitones === 0) return;

    settings.pitchSemitones = 0;
    settings.updatedAt = new Date().toISOString();
    void this.broadcaster.publish(bar.id, 'audio.updated', {
      reason: 'next_singer_reset',
      settings: {
        ...settings,
        physicalMicGuide: { ...settings.physicalMicGuide },
      },
    });
  }

  private promoteNextIfIdle(barId: string): QueueItemRecord | null {
    const alreadyPlaying = this.queue.find(
      (q) => q.barId === barId && q.status === 'playing',
    );
    if (alreadyPlaying) return alreadyPlaying;

    const nextQueued = this.queue
      .filter((q) => q.barId === barId && q.status === 'queued')
      .sort((a, b) => a.position - b.position)[0];

    if (!nextQueued) return null;
    nextQueued.status = 'playing';
    this.resetPitchForNextSinger(barId);
    return nextQueued;
  }

  async enqueueFromMesa(
    barSlug: string,
    guestSessionId: string,
    input: EnqueueTrackInput,
  ): Promise<QueueItemRecord> {
    const bar = this.getBarBySlug(barSlug);
    const track = this.tracks.get(input.trackId);
    if (!track) {
      throw new DomainError('Música não encontrada no catálogo.', 404, 'TRACK_NOT_FOUND');
    }

    const activeForGuest = this.queue.filter(
      (q) =>
        q.barId === bar.id &&
        q.guestSessionId === guestSessionId &&
        (q.status === 'queued' || q.status === 'pending_approval' || q.status === 'playing'),
    );

    if (activeForGuest.length >= bar.maxActiveRequestsPerGuest) {
      throw new DomainError(
        `Limite de ${bar.maxActiveRequestsPerGuest} músicas ativas na fila por mesa atingido. Aguarde a sua vez!`,
        429,
        'GUEST_QUEUE_LIMIT_REACHED',
      );
    }

    const duplicateTrackInQueue = this.queue.find(
      (q) =>
        q.barId === bar.id &&
        q.trackId === input.trackId &&
        (q.status === 'queued' || q.status === 'pending_approval' || q.status === 'playing'),
    );

    if (duplicateTrackInQueue) {
      throw new DomainError(
        'Esta música já está na fila agora. Escolha outra para cantar!',
        409,
        'TRACK_ALREADY_QUEUED',
      );
    }

    const maxPos = this.queue
      .filter((q) => q.barId === bar.id)
      .reduce((max, q) => Math.max(max, q.position), 0);

    const item: QueueItemRecord = {
      id: randomUUID(),
      barId: bar.id,
      trackId: track.trackId,
      trackTitle: track.title,
      artistDisplay: track.artistDisplay,
      composerHandle: track.composerHandle,
      isOriginal: track.isOriginal,
      socialLinks: track.socialLinks,
      guestSessionId,
      singerName: input.singerName,
      tableLabel: input.tableLabel,
      pitchSemitones: track.defaultPitchSemitones ?? 0,
      status: bar.moderationMode ? 'pending_approval' : 'queued',
      position: maxPos + 1,
      createdAt: new Date().toISOString(),
    };

    this.queue.push(item);

    if (!bar.moderationMode) {
      this.promoteNextIfIdle(bar.id);
    }

    await this.broadcaster.publish(bar.id, 'queue.updated', {
      action: 'enqueued',
      itemId: item.id,
      status: item.status,
    });

    return item;
  }

  async updateQueueItem(itemId: string, action: QueueAction): Promise<QueueItemRecord> {
    const item = this.queue.find((q) => q.id === itemId);
    if (!item) {
      throw new DomainError('Item da fila não encontrado.', 404, 'QUEUE_ITEM_NOT_FOUND');
    }

    switch (action) {
      case 'approve':
        item.status = 'queued';
        this.promoteNextIfIdle(item.barId);
        break;
      case 'start_playing':
        for (const existing of this.queue) {
          if (existing.id !== item.id && existing.barId === item.barId && existing.status === 'playing') {
            existing.status = 'completed';
          }
        }
        item.status = 'playing';
        this.resetPitchForNextSinger(item.barId);
        break;
      case 'complete':
        item.status = 'completed';
        this.promoteNextIfIdle(item.barId);
        break;
      case 'skip':
        item.status = 'skipped';
        this.promoteNextIfIdle(item.barId);
        break;
      case 'cancel':
        item.status = 'canceled';
        this.promoteNextIfIdle(item.barId);
        break;
      case 'move_up': {
        const siblings = this.queue
          .filter((q) => q.barId === item.barId && q.status === 'queued')
          .sort((a, b) => a.position - b.position);
        const idx = siblings.findIndex((s) => s.id === item.id);
        if (idx > 0) {
          const prev = siblings[idx - 1];
          if (prev) {
            const tmp = prev.position;
            prev.position = item.position;
            item.position = tmp;
          }
        }
        break;
      }
    }

    await this.broadcaster.publish(item.barId, 'queue.updated', {
      action,
      itemId: item.id,
      status: item.status,
    });

    return item;
  }

  recordApplause(barSlug: string, count: number, queueItemId?: string) {
    const bar = this.getBarBySlug(barSlug);
    const result = this.applauseAggregator.enqueue(bar.id, count, queueItemId);
    return {
      barId: bar.id,
      accepted: true,
      queuedTotalInWindow: result.queuedTotalInWindow,
    };
  }

  recordEngagementClick(
    barId: string,
    trackId: string,
    targetPlatform: EngagementPlatform,
    guestSessionId: string,
  ): EngagementEventRecord {
    this.getBarById(barId);
    const track = this.tracks.get(trackId);
    if (!track) {
      throw new DomainError('Música não encontrada.', 404, 'TRACK_NOT_FOUND');
    }

    const record: EngagementEventRecord = {
      id: randomUUID(),
      barId,
      trackId,
      targetPlatform,
      guestSessionId,
      createdAt: new Date().toISOString(),
    };
    this.engagementEvents.push(record);
    return record;
  }

  listEngagementEvents(trackId?: string): EngagementEventRecord[] {
    if (!trackId) return [...this.engagementEvents];
    return this.engagementEvents.filter((e) => e.trackId === trackId);
  }

  // ---------------------------------------------------------------------------
  // Pareamento e operação do Player do Bar
  // ---------------------------------------------------------------------------

  startDevicePairing(): { pairingCode: string; expiresAt: string } {
    const pairingCode = generatePairingCode();
    const expiresAtMs = Date.now() + 10 * 60 * 1000;
    this.pairings.set(pairingCode, {
      pairingCode,
      expiresAtMs,
      confirmedBarId: null,
      deviceId: null,
      issuedToken: null,
    });

    return {
      pairingCode,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  confirmDevicePairing(barSlug: string, pairingCode: string, deviceName: string) {
    const bar = this.getBarBySlug(barSlug);
    const pending = this.pairings.get(pairingCode.toUpperCase());
    if (!pending || pending.expiresAtMs < Date.now()) {
      throw new DomainError(
        'Código de pareamento inválido ou expirado.',
        404,
        'PAIRING_CODE_INVALID',
      );
    }

    const rawToken = `spk_dev_${randomBytes(24).toString('hex')}`;
    const device: BarDeviceRecord = {
      id: randomUUID(),
      barId: bar.id,
      name: deviceName,
      deviceTokenHash: hashDeviceToken(rawToken),
      appVersion: null,
      cachedTracksCount: 0,
      lastHeartbeatAt: null,
      revokedAt: null,
    };

    this.devices.set(device.id, device);
    pending.confirmedBarId = bar.id;
    pending.deviceId = device.id;
    pending.issuedToken = rawToken;

    return {
      deviceId: device.id,
      barId: bar.id,
      name: device.name,
    };
  }

  claimDevicePairingToken(pairingCode: string): {
    paired: boolean;
    deviceId?: string;
    barId?: string;
    deviceToken?: string;
  } {
    const pending = this.pairings.get(pairingCode.toUpperCase());
    if (!pending || pending.expiresAtMs < Date.now()) {
      throw new DomainError('Código de pareamento expirado.', 404, 'PAIRING_CODE_INVALID');
    }

    if (!pending.issuedToken || !pending.confirmedBarId || !pending.deviceId) {
      return { paired: false };
    }

    const token = pending.issuedToken;
    // O token em texto puro é entregue apenas uma vez no claim; apenas o hash fica armazenado.
    pending.issuedToken = null;

    return {
      paired: true,
      deviceId: pending.deviceId,
      barId: pending.confirmedBarId,
      deviceToken: token,
    };
  }

  authenticateDevice(rawToken: string | undefined): BarDeviceRecord {
    if (!rawToken) {
      throw new DomainError('Token do dispositivo ausente.', 401, 'DEVICE_UNAUTHORIZED');
    }
    const tokenHash = hashDeviceToken(rawToken);
    for (const device of this.devices.values()) {
      if (device.deviceTokenHash === tokenHash && !device.revokedAt) {
        return device;
      }
    }
    throw new DomainError('Dispositivo não autorizado ou revogado.', 401, 'DEVICE_UNAUTHORIZED');
  }

  listDevices(barSlug: string): Array<Omit<BarDeviceRecord, 'deviceTokenHash'>> {
    const bar = this.getBarBySlug(barSlug);
    return Array.from(this.devices.values())
      .filter((d) => d.barId === bar.id)
      .map(({ deviceTokenHash: _hidden, ...safe }) => safe);
  }

  recordHeartbeat(device: BarDeviceRecord, input: PlayerHeartbeatInput) {
    device.appVersion = input.appVersion;
    device.cachedTracksCount = input.cachedTracksCount;
    device.lastHeartbeatAt = new Date().toISOString();
    return {
      deviceId: device.id,
      barId: device.barId,
      lastHeartbeatAt: device.lastHeartbeatAt,
    };
  }

  getPlayerSync(device: BarDeviceRecord, sinceVersion = 0) {
    const bar = this.getBarById(device.barId);
    const tracks = Array.from(this.tracks.values()).filter(
      (t) => t.catalogVersion > sinceVersion,
    );
    const activePromotions = Array.from(this.promotions.values()).filter(
      (p) => p.barId === bar.id && p.isActive,
    );
    const queue = this.getQueueSnapshot(bar.slug);

    return {
      bar: { id: bar.id, slug: bar.slug, name: bar.name },
      latestCatalogVersion: tracks.reduce((max, t) => Math.max(max, t.catalogVersion), sinceVersion),
      tracks,
      promotions: activePromotions,
      queue,
    };
  }

  ingestPlayEventsBatch(device: BarDeviceRecord, events: readonly PlayEventInput[]) {
    const bar = this.getBarById(device.barId);
    let inserted = 0;
    let duplicates = 0;

    for (const ev of events) {
      if (this.playEvents.has(ev.clientEventId)) {
        duplicates++;
        continue;
      }

      const track = this.tracks.get(ev.trackId);
      let isValid = false;
      let reason: string | null = null;

      if (!bar.subscriptionActive) {
        reason = 'inactive_bar_subscription';
      } else if (!track || !track.isOriginal) {
        reason = 'ineligible_track';
      } else if (ev.playedMs < getMinimumValidPlayMs(track.durationMs)) {
        reason = 'below_minimum_play_duration';
      } else {
        isValid = true;
      }

      this.playEvents.set(ev.clientEventId, {
        clientEventId: ev.clientEventId,
        barId: bar.id,
        deviceId: device.id,
        trackId: ev.trackId,
        playedMs: ev.playedMs,
        isValidForRoyalty: isValid,
        invalidationReason: reason,
        createdAt: new Date().toISOString(),
      });
      inserted++;
    }

    return {
      acceptedCount: events.length,
      insertedCount: inserted,
      duplicateCount: duplicates,
    };
  }

  // ---------------------------------------------------------------------------
  // Promoções e configurações do Bar
  // ---------------------------------------------------------------------------

  listPromotions(barSlug: string): PromotionRecord[] {
    const bar = this.getBarBySlug(barSlug);
    return Array.from(this.promotions.values()).filter((p) => p.barId === bar.id);
  }

  async createPromotion(
    barSlug: string,
    input: { title: string; subtitle: string; badge?: string; displaySeconds?: number },
  ): Promise<PromotionRecord> {
    const bar = this.getBarBySlug(barSlug);
    const promo: PromotionRecord = {
      id: randomUUID(),
      barId: bar.id,
      title: input.title,
      subtitle: input.subtitle,
      badge: input.badge ?? 'Promoção da Casa',
      displaySeconds: input.displaySeconds ?? 10,
      isActive: true,
    };
    this.promotions.set(promo.id, promo);
    await this.broadcaster.publish(bar.id, 'promotions.updated', { promoId: promo.id });
    return promo;
  }

  async togglePromotion(promotionId: string): Promise<PromotionRecord> {
    const promo = this.promotions.get(promotionId);
    if (!promo) {
      throw new DomainError('Promoção não encontrada.', 404, 'PROMO_NOT_FOUND');
    }
    promo.isActive = !promo.isActive;
    await this.broadcaster.publish(promo.barId, 'promotions.updated', {
      promoId: promo.id,
      isActive: promo.isActive,
    });
    return promo;
  }

  async setModerationMode(barSlug: string, enabled: boolean): Promise<BarRecord> {
    const bar = this.getBarBySlug(barSlug);
    bar.moderationMode = enabled;
    await this.broadcaster.publish(bar.id, 'queue.updated', {
      action: 'moderation_toggled',
      moderationMode: enabled,
    });
    return bar;
  }

  async relayMicSignal(barSlug: string, msg: MicSignalMessage): Promise<void> {
    const bar = this.getBarBySlug(barSlug);
    const settings = this.ensureAudioSettings(bar);
    if (!settings.phoneMicEnabled && msg.kind !== 'hangup') {
      throw new DomainError(
        'O microfone pelo celular está desativado neste bar.',
        403,
        'PHONE_MIC_DISABLED',
      );
    }
    await this.broadcaster.publish(bar.id, 'mic.signal', { ...msg });
  }

  getAudioSettings(barSlug: string): BarAudioSettings {
    const bar = this.getBarBySlug(barSlug);
    const current = this.ensureAudioSettings(bar);
    return {
      ...current,
      physicalMicGuide: { ...current.physicalMicGuide },
    };
  }

  async updateAudioSettings(
    barSlug: string,
    input: UpdateBarAudioInput,
  ): Promise<BarAudioSettings> {
    const bar = this.getBarBySlug(barSlug);
    const current = this.ensureAudioSettings(bar);

    if (input.resetDefaults) {
      current.musicGain = 1;
      current.vocalGuideGain = 0.25;
      current.reverbWet = 0;
      current.reverbPreset = 'dry';
      current.pitchSemitones = 0;
      current.phoneMicGain = 1;
    }

    if (typeof input.phoneMicEnabled === 'boolean') {
      current.phoneMicEnabled = input.phoneMicEnabled;
    }

    if (typeof input.phoneMicGain === 'number' && Number.isFinite(input.phoneMicGain)) {
      current.phoneMicGain = Math.max(0, Math.min(2, Math.round(input.phoneMicGain * 100) / 100));
    }

    if (typeof input.musicGain === 'number' && Number.isFinite(input.musicGain)) {
      current.musicGain = Math.max(0, Math.min(1.25, Math.round(input.musicGain * 100) / 100));
    }

    if (typeof input.vocalGuideGain === 'number' && Number.isFinite(input.vocalGuideGain)) {
      current.vocalGuideGain = Math.max(
        0,
        Math.min(1, Math.round(input.vocalGuideGain * 100) / 100),
      );
    }

    if (typeof input.reverbWet === 'number' && Number.isFinite(input.reverbWet)) {
      current.reverbWet = Math.max(0, Math.min(0.6, Math.round(input.reverbWet * 100) / 100));
    }

    if (input.reverbPreset) {
      current.reverbPreset = input.reverbPreset;
    }

    if (typeof input.pitchSemitones === 'number' && Number.isFinite(input.pitchSemitones)) {
      current.pitchSemitones = Math.max(-4, Math.min(4, Math.round(input.pitchSemitones)));
    }

    if (input.physicalMicGuide) {
      if (typeof input.physicalMicGuide.micChannelLabel === 'string') {
        current.physicalMicGuide.micChannelLabel = input.physicalMicGuide.micChannelLabel.trim().slice(0, 80);
      }
      if (typeof input.physicalMicGuide.micGainHint === 'string') {
        current.physicalMicGuide.micGainHint = input.physicalMicGuide.micGainHint.trim().slice(0, 140);
      }
      if (typeof input.physicalMicGuide.micReverbHint === 'string') {
        current.physicalMicGuide.micReverbHint = input.physicalMicGuide.micReverbHint.trim().slice(0, 140);
      }
      if (typeof input.physicalMicGuide.notes === 'string') {
        current.physicalMicGuide.notes = input.physicalMicGuide.notes.trim().slice(0, 280);
      }
    }

    current.updatedAt = new Date().toISOString();

    const snapshot: BarAudioSettings = {
      ...current,
      physicalMicGuide: { ...current.physicalMicGuide },
    };

    await this.broadcaster.publish(bar.id, 'audio.updated', {
      reason: 'operator_patch',
      settings: snapshot,
    });

    return snapshot;
  }
}

const globalForSpotke = globalThis as unknown as {
  __spotkeBarService?: BarOperationsService;
};

export function getBarOperationsService(): BarOperationsService {
  if (!globalForSpotke.__spotkeBarService) {
    globalForSpotke.__spotkeBarService = new BarOperationsService();
  } else if (
    Object.getPrototypeOf(globalForSpotke.__spotkeBarService) !==
    BarOperationsService.prototype
  ) {
    Object.setPrototypeOf(
      globalForSpotke.__spotkeBarService,
      BarOperationsService.prototype,
    );
  }
  return globalForSpotke.__spotkeBarService;
}
