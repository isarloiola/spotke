import { describe, expect, it } from 'vitest';
import { UserAuthService } from '../lib/auth-service';
import { BarOperationsService, DomainError } from '../lib/bar-service';
import {
  buildDigitalContractText,
  ComposerPortalService,
  DIGITAL_CONTRACT_VERSION,
  sha256Hex,
} from '../lib/composer-service';
import {
  evaluateBarDevicesHealth,
  formatStructuredLog,
  isCriticalBarWindowBrt,
} from '../lib/observability';
import {
  getClientRateLimitKey,
  rateLimitExceededResponse,
  SlidingWindowRateLimiter,
} from '../lib/rate-limiter';
import { resolveAllowedCorsOrigin } from '../middleware';
import { RoyaltiesLedgerService } from '../lib/royalties-service';

describe('Sprint 5 — Fluxos E2E Ponta a Ponta, Rate Limiting e Observabilidade', () => {
  it('E2E 1 & 2: pareia TV, busca catálogo na mesa sem acentos, enfileira, aplaude, drena Outbox e aplica rate limiting 429', async () => {
    const barService = new BarOperationsService();

    // 1. Pareamento TV Box
    const pairStart = barService.startDevicePairing();
    barService.confirmDevicePairing('bar-piloto', pairStart.pairingCode, 'TV Box Palco');
    const claim = barService.claimDevicePairingToken(pairStart.pairingCode);
    expect(claim.paired).toBe(true);
    const device = barService.authenticateDevice(claim.deviceToken);

    // 2. Manifesto CDN + heartbeat
    const manifest = barService.getPublicCatalogManifest(0);
    expect(manifest.tracks.length).toBeGreaterThanOrEqual(4);
    expect(manifest.recommendedSyncJitterMaxSec).toBe(180);

    barService.recordHeartbeat(device, {
      appVersion: '0.1.0',
      cachedTracksCount: manifest.tracks.length,
      isOfflineQueueActive: false,
    });

    // 3. Cliente da mesa busca sem acento, entra na fila e aplaude
    const catalog = await barService.searchCatalog('bar-piloto', {
      q: 'coracao',
      limit: 10,
      offset: 0,
    });
    expect(catalog.items[0]?.title).toBe('Coração de Neon');

    const queueItem = await barService.enqueueFromMesa('bar-piloto', 'guest-e2e-1', {
      trackId: catalog.items[0]!.trackId,
      singerName: 'Carla',
      tableLabel: 'Mesa 07',
      pitchSemitones: 2,
    });
    expect(queueItem.status).toBe('playing');
    expect(queueItem.pitchSemitones).toBe(0);

    barService.recordApplause('bar-piloto', 4, queueItem.id);
    const burst = await barService.applauseAggregator.flushBar(barService.getBarBySlug('bar-piloto').id);
    expect(burst).toBe(4);

    // 4. Outbox idempotente após conclusão da faixa
    const batch = barService.ingestPlayEventsBatch(device, [
      {
        clientEventId: 'e2e-play-1',
        trackId: catalog.items[0]!.trackId,
        queueItemId: queueItem.id,
        startedAt: '2026-12-11T23:00:00.000Z',
        endedAt: '2026-12-11T23:03:00.000Z',
        playedMs: 180_000,
      },
      {
        clientEventId: 'e2e-play-1', // duplicado intencional
        trackId: catalog.items[0]!.trackId,
        queueItemId: queueItem.id,
        startedAt: '2026-12-11T23:00:00.000Z',
        endedAt: '2026-12-11T23:03:00.000Z',
        playedMs: 180_000,
      },
    ]);
    expect(batch.insertedCount).toBe(1);
    expect(batch.duplicateCount).toBe(1);

    // 5. Rate limiter HTTP 429 protegendo rotas da mesa contra spam
    const limiter = new SlidingWindowRateLimiter();
    const fakeReq = new Request('https://spotke.local/api/v1/bars/bar-piloto/queue', {
      headers: { 'x-forwarded-for': '192.168.1.50' },
    });
    const key = getClientRateLimitKey(fakeReq, 'queue:bar-piloto');
    expect(limiter.consume(key, 2, 60_000, 1000).allowed).toBe(true);
    expect(limiter.consume(key, 2, 60_000, 2000).allowed).toBe(true);
    const blocked = limiter.consume(key, 2, 60_000, 3000);
    expect(blocked.allowed).toBe(false);
    const res429 = rateLimitExceededResponse(blocked);
    expect(res429.status).toBe(429);

    // Verifica remoção de buckets expirados para evitar vazamento de memória
    expect(limiter.bucketCount).toBe(1);
    expect(limiter.pruneExpired(60_000, 120_000)).toBe(1);
    expect(limiter.bucketCount).toBe(0);
  });

  it('E2E 3: compositor sobe música -> publica com splits -> fechamento mensal -> saque Pix + kit 9:16', async () => {
    const composer = new ComposerPortalService();
    const ledger = new RoyaltiesLedgerService();
    const authorA = 'aaaaaaaa-1111-4111-8111-111111111111';
    const authorB = 'bbbbbbbb-2222-4222-8222-222222222222';

    const { track } = composer.createTrackDraft(authorA, {
      title: 'E2E Moda Sertaneja',
      artistDisplay: 'Dupla E2E',
      genre: 'Sertanejo / Modão',
      isOriginal: true,
      rawLyricsText: 'Verso um da estrada\nRefrao: Canta no boteco ate raiar',
      uploadFilename: 'e2e.wav',
      uploadContentType: 'audio/wav',
      uploadSizeBytes: 10_000_000,
      hasSeparateInstrumental: false,
    });

    await composer.startTrackProcessing(track.id);
    const contractText = buildDigitalContractText({
      title: track.title,
      artistDisplay: track.artistDisplay,
      ecadAffiliated: false,
    });

    const published = composer.publishTrack(track.id, authorA, '127.0.0.1', {
      contractVersion: DIGITAL_CONTRACT_VERSION,
      contractSha256: sha256Hex(contractText),
      ecadAssociationDeclared: false,
      oneStopConfirmed: true,
      splits: [
        { recipientProfileId: authorA, shareBps: 6_000 },
        { recipientProfileId: authorB, shareBps: 4_000 },
      ],
    });
    expect(published.status).toBe('published');

    const kit = composer.requestVerticalKit(track.id);
    expect(kit.track.verticalVideoStatus).toBe('ready');

    // Fechamento do mes de dezembro com 100% do pool indo para essa musica
    const closeDate = new Date('2027-01-02T03:00:00.000Z');
    const summary = ledger.closeMonthlyCycleBatch('2027-01-e2e', [
      {
        barId: 'bar-e2e',
        barName: 'Espetaria E2E',
        city: 'Curitiba - PR',
        netRevenueCents: 25_000n,
        poolRateBps: 4_000, // R$ 100,00 = 10.000 centavos
        closedAt: closeDate,
        holdDays: 45,
        playEvents: [
          {
            clientEventId: 'e2e-ev-1',
            barId: 'bar-e2e',
            deviceId: 'dev-e2e',
            trackId: track.id,
            startedAt: new Date('2026-12-20T23:00:00.000Z'),
            playedMs: 120_000,
            trackDurationMs: 165_000,
            deviceActive: true,
            barSubscriptionActive: true,
            trackEligibleForRoyalty: true,
          },
        ],
        trackSplitsByTrackId: new Map([
          [
            track.id,
            [
              { recipientId: authorA, shareBps: 6_000 },
              { recipientId: authorB, shareBps: 4_000 },
            ],
          ],
        ]),
      },
    ]);

    expect(summary.totalDistributedCents).toBe('10000');

    // Apos 45 dias, autor A (60% = R$ 60,00) saca R$ 55,00 via Pix
    const after45Days = new Date('2027-02-20T03:00:00.000Z');
    const payout = await ledger.requestPixPayout(authorA, 5_500n, 'e2e@pix.com.br', after45Days);
    ledger.handleAsaasWebhook({
      id: 'evt-e2e-done',
      event: 'TRANSFER_DONE',
      transfer: { id: payout.asaasTransferId },
    });

    const dashA = ledger.getComposerDashboard(authorA, after45Days);
    expect(dashA.balances.availableCents).toBe('500'); // 6000 - 5500
    expect(dashA.payoutRequests[0]?.status).toBe('paid');
  });

  it('Observabilidade: redacta PII nos logs estruturados e alerta dispositivos offline na janela qui-sab 19h-23h BRT', () => {
    const logLine = formatStructuredLog('info', 'payout_requested', {
      profileId: 'user-1',
      pixKey: '12345678900',
      cpf: '123.456.789-00',
      deviceToken: 'spk_dev_secret',
      amountCents: 5000,
    });
    expect(logLine).not.toContain('12345678900');
    expect(logLine).not.toContain('spk_dev_secret');
    expect(logLine).toContain('[REDACTED]');

    // Sexta-feira 20:30 BRT = 23:30 UTC (2026-12-11 e sexta-feira!)
    const fridayPeakUtc = new Date('2026-12-11T23:30:00.000Z');
    expect(isCriticalBarWindowBrt(fridayPeakUtc)).toBe(true);

    // Terca-feira 14:00 BRT = 17:00 UTC
    const tuesdayAfternoonUtc = new Date('2026-12-08T17:00:00.000Z');
    expect(isCriticalBarWindowBrt(tuesdayAfternoonUtc)).toBe(false);

    const health = evaluateBarDevicesHealth(
      [
        {
          id: 'dev-off',
          barId: 'bar-1',
          barName: 'Bar Piloto',
          name: 'TV Salão',
          lastHeartbeatAt: new Date(fridayPeakUtc.getTime() - 10 * 60 * 1000).toISOString(),
          revokedAt: null,
        },
      ],
      fridayPeakUtc,
    );

    expect(health.status).toBe('degraded');
    expect(health.isCriticalBarWindow).toBe(true);
    expect(health.alerts[0]?.severity).toBe('critical');
  });

  it('CORS de produção permite apenas origens seguras/LAN e Broadcast emite catalog.updated', () => {
    expect(resolveAllowedCorsOrigin('http://localhost:5173')).toBe('http://localhost:5173');
    expect(resolveAllowedCorsOrigin('http://192.168.0.15:5173')).toBe('http://192.168.0.15:5173');
    expect(resolveAllowedCorsOrigin('https://evil.example.com')).toBeNull();

    const service = new BarOperationsService();
    const bar = service.getBarBySlug('bar-piloto');
    const events: string[] = [];
    const unsub = service.broadcaster.subscribeLocal(bar.id, (m) => events.push(m.event));

    service.upsertPublishedTrack({
      trackId: '77777777-7777-4777-8777-777777777777',
      title: 'Nova Moda Ao Vivo',
      artistDisplay: 'Teste',
      composerHandle: '@teste',
      genre: 'Sertanejo',
      isOriginal: true,
      durationMs: 120_000,
      catalogVersion: 5,
      socialLinks: {},
    });

    expect(events).toContain('catalog.updated');
    unsub();
  });

  it('Autenticação mobile: cadastra conta, bloqueia duplicidade, valida senha e assina token de sessão', () => {
    const auth = new UserAuthService();

    const created = auth.register({
      name: 'Mariana Costa',
      email: 'mariana@spotke.com.br',
      password: 'minhasenha123',
    });
    expect(created.name).toBe('Mariana Costa');
    expect((created as unknown as Record<string, unknown>).passwordHash).toBeUndefined();

    expect(() =>
      auth.register({
        name: 'Outra Mariana',
        email: 'MARIANA@spotke.com.br',
        password: 'outrasenha',
      }),
    ).toThrowError(DomainError);

    expect(() =>
      auth.login({
        email: 'mariana@spotke.com.br',
        password: 'errada',
      }),
    ).toThrowError(DomainError);

    const logged = auth.login({
      email: 'mariana@spotke.com.br',
      password: 'minhasenha123',
    });
    expect(logged.id).toBe(created.id);

    const token = auth.createSessionToken(logged.id);
    expect(auth.verifySessionToken(token)).toBe(logged.id);
    expect(auth.verifySessionToken(`${token}adulterado`)).toBeNull();

    const testUser = auth.login({
      email: 'isar@spotke.com.br',
      password: '123456',
    });
    expect(testUser.name).toBe('Isar');
  });
});
