import { describe, expect, it } from 'vitest';
import { verifyAsaasWebhookToken } from '../lib/asaas-client';
import { getBarOperationsService } from '../lib/bar-service';
import {
  buildDigitalContractText,
  ComposerPortalService,
  DIGITAL_CONTRACT_VERSION,
  sha256Hex,
} from '../lib/composer-service';
import { RoyaltiesLedgerService } from '../lib/royalties-service';

describe('Sprint 4 — Motor Batch de Royalties, Ledger, Asaas Pix e Kit Vertical 9:16', () => {
  it('fecha ciclo mensal em lote por bar com idempotência e respeita carência de 45 dias', async () => {
    const ledger = new RoyaltiesLedgerService();
    const profileA = 'aaaaaaaa-0000-4000-8000-000000000001';
    const profileB = 'bbbbbbbb-0000-4000-8000-000000000002';
    const trackId = '11111111-1111-4111-8111-111111111101';
    const closedAt = new Date('2026-12-01T00:00:00.000Z');

    const splitsMap = new Map([
      [
        trackId,
        [
          { recipientId: profileA, shareBps: 7_000 },
          { recipientId: profileB, shareBps: 3_000 },
        ],
      ],
    ]);

    const batch1 = ledger.closeMonthlyCycleBatch('2026-12', [
      {
        barId: 'bar-alpha',
        barName: 'Bar Alpha',
        city: 'Goiânia - GO',
        netRevenueCents: 24_900n,
        poolRateBps: 4_000, // 9.960 centavos
        closedAt,
        holdDays: 45,
        playEvents: [
          {
            clientEventId: 'play-alpha-1',
            barId: 'bar-alpha',
            deviceId: 'dev-alpha',
            trackId,
            startedAt: new Date('2026-12-10T23:00:00.000Z'),
            playedMs: 120_000,
            trackDurationMs: 180_000,
            deviceActive: true,
            barSubscriptionActive: true,
            trackEligibleForRoyalty: true,
          },
        ],
        trackSplitsByTrackId: splitsMap,
      },
    ]);

    expect(batch1.newlyClosedCount).toBe(1);
    expect(batch1.totalPoolCents).toBe('9960');
    expect(batch1.totalDistributedCents).toBe('9960');

    // Reexecucao do mesmo mes/bar deve ser totalmente idempotente
    const batch2 = ledger.closeMonthlyCycleBatch('2026-12', [
      {
        barId: 'bar-alpha',
        netRevenueCents: 24_900n,
        poolRateBps: 4_000,
        closedAt,
        playEvents: [],
        trackSplitsByTrackId: splitsMap,
      },
    ]);
    expect(batch2.newlyClosedCount).toBe(0);
    expect(batch2.skippedAlreadyClosedCount).toBe(1);

    // Antes dos 45 dias (em 15/12/2026), saldo esta em carencia e saque deve falhar
    const dashBefore = ledger.getComposerDashboard(profileA, new Date('2026-12-15T00:00:00.000Z'));
    expect(dashBefore.balances.availableCents).toBe('0');
    expect(dashBefore.balances.pendingCents).toBe('6972'); // 70% de 9.960

    await expect(
      ledger.requestPixPayout(
        profileA,
        5_000n,
        'alpha@pix.com.br',
        new Date('2026-12-15T00:00:00.000Z'),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_AVAILABLE_BALANCE' });

    // Apos 45 dias (em 20/01/2027), saque Pix e aprovado
    const releaseDate = new Date('2027-01-20T00:00:00.000Z');
    const payout = await ledger.requestPixPayout(
      profileA,
      5_000n,
      'alpha@pix.com.br',
      releaseDate,
    );
    expect(payout.status).toBe('processing');

    const dashAfterPayout = ledger.getComposerDashboard(profileA, releaseDate);
    expect(dashAfterPayout.balances.availableCents).toBe('1972'); // 6972 - 5000
  });

  it('processa webhooks Asaas com idempotência, estorno automático em falha Pix e status do bar', async () => {
    expect(verifyAsaasWebhookToken('tok-123', 'tok-123')).toBe(true);
    expect(verifyAsaasWebhookToken('tok-err', 'tok-123')).toBe(false);

    const ledger = new RoyaltiesLedgerService();
    const composerId = '11111111-1111-4111-8111-111111111111';
    const now = new Date('2026-12-12T00:00:00.000Z');
    const beforeAvailable = BigInt(ledger.getComposerDashboard(composerId, now).balances.availableCents);

    const payout = await ledger.requestPixPayout(composerId, 5_000n, '12345678900', now);
    expect(BigInt(ledger.getComposerDashboard(composerId, now).balances.availableCents)).toBe(
      beforeAvailable - 5_000n,
    );

    // Falha no Pix -> deve estornar automaticamente no ledger append-only
    const failedEvent = ledger.handleAsaasWebhook({
      id: 'evt-transfer-fail-1',
      event: 'TRANSFER_FAILED',
      transfer: { id: payout.asaasTransferId },
    });
    expect(failedEvent.updatedPayoutStatus).toBe('failed');
    expect(BigInt(ledger.getComposerDashboard(composerId, now).balances.availableCents)).toBe(
      beforeAvailable,
    );

    // Reenvio duplicado do mesmo webhook nao pode creditar duas vezes
    const dupEvent = ledger.handleAsaasWebhook({
      id: 'evt-transfer-fail-1',
      event: 'TRANSFER_FAILED',
      transfer: { id: payout.asaasTransferId },
    });
    expect(dupEvent.duplicate).toBe(true);
    expect(BigInt(ledger.getComposerDashboard(composerId, now).balances.availableCents)).toBe(
      beforeAvailable,
    );

    // Webhook de inadimplencia desativa bar e pagamento reativa
    const barId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    ledger.handleAsaasWebhook({
      id: 'evt-overdue-1',
      event: 'PAYMENT_OVERDUE',
      payment: { externalReference: barId },
    });
    expect(getBarOperationsService().getBarById(barId).subscriptionActive).toBe(false);

    ledger.handleAsaasWebhook({
      id: 'evt-paid-1',
      event: 'PAYMENT_RECEIVED',
      payment: { externalReference: barId },
    });
    expect(getBarOperationsService().getBarById(barId).subscriptionActive).toBe(true);
  });

  it('gera Kit Vídeo Karaokê Vertical 9:16 após publicação da música', async () => {
    const composer = new ComposerPortalService();
    const { track } = composer.createTrackDraft('composer-kit', {
      title: 'Refrão do Verão',
      artistDisplay: 'Banda Sol',
      genre: 'Axé / Pop',
      isOriginal: true,
      rawLyricsText: 'Primeira estrofe\nRefrao: Canta alto com a galera',
      uploadFilename: 'verao.wav',
      uploadContentType: 'audio/wav',
      uploadSizeBytes: 8_000_000,
      hasSeparateInstrumental: false,
    });

    await composer.startTrackProcessing(track.id);
    const contractText = buildDigitalContractText({
      title: track.title,
      artistDisplay: track.artistDisplay,
      ecadAffiliated: false,
    });

    composer.publishTrack(track.id, '11111111-1111-4111-8111-111111111111', '127.0.0.1', {
      contractVersion: DIGITAL_CONTRACT_VERSION,
      contractSha256: sha256Hex(contractText),
      ecadAssociationDeclared: false,
      oneStopConfirmed: true,
      splits: [{ recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 10_000 }],
    });

    const kitResult = composer.requestVerticalKit(track.id);
    expect(kitResult.track.status).toBe('published');
    expect(kitResult.track.verticalVideoStatus).toBe('ready');
    expect(kitResult.track.verticalVideoKey).toBe(`tracks/${track.id}/kit_vertical_9x16.mp4`);
  });
});
