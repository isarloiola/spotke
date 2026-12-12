import { describe, expect, it } from 'vitest';
import {
  allocateProportionally,
  calculateAvailableAt,
  calculateBarMonthlyRoyalties,
  computeLedgerBalancesCents,
  evaluatePlayEventsForRoyalty,
  getMinimumValidPlayMs,
  validateSplits,
  type PlayEventCandidate,
} from '../domain/royalties.js';

function makePlayEvent(overrides: Partial<PlayEventCandidate> = {}): PlayEventCandidate {
  return {
    clientEventId: 'ev-1',
    barId: 'bar-1',
    deviceId: 'dev-1',
    trackId: 'track-1',
    startedAt: new Date('2026-12-11T23:00:00.000Z'), // 20:00 BRT
    playedMs: 90_000,
    trackDurationMs: 180_000,
    deviceActive: true,
    barSubscriptionActive: true,
    trackEligibleForRoyalty: true,
    ...overrides,
  };
}

describe('Motor puro de Royalties e Splits', () => {
  it('calcula duração mínima de execução para faixas normais e faixas curtas', () => {
    expect(getMinimumValidPlayMs(180_000)).toBe(60_000);
    expect(getMinimumValidPlayMs(80_000)).toBe(40_000);
    expect(() => getMinimumValidPlayMs(0)).toThrow();
  });

  it('valida splits somando exatamente 10.000 bps sem destinatários repetidos', () => {
    expect(() =>
      validateSplits([
        { recipientId: 'a', shareBps: 3334 },
        { recipientId: 'b', shareBps: 3333 },
        { recipientId: 'c', shareBps: 3333 },
      ]),
    ).not.toThrow();

    expect(() =>
      validateSplits([
        { recipientId: 'a', shareBps: 5000 },
        { recipientId: 'a', shareBps: 5000 },
      ]),
    ).toThrow();

    expect(() => validateSplits([{ recipientId: 'a', shareBps: 9999 }])).toThrow();
  });

  it('aplica idempotência (Outbox duplicado), elegibilidade e teto de 3/dia por faixa e bar', () => {
    const events: PlayEventCandidate[] = [
      makePlayEvent({ clientEventId: 'ev-1', startedAt: new Date('2026-12-11T22:00:00Z') }),
      // Reenvio duplicado do Outbox
      makePlayEvent({ clientEventId: 'ev-1', startedAt: new Date('2026-12-11T22:00:00Z') }),
      // 2a execução válida (ainda mesma noite operacional: 01:00 UTC = 22:00 BRT)
      makePlayEvent({ clientEventId: 'ev-2', startedAt: new Date('2026-12-12T01:00:00Z') }),
      // 3a execução válida (04:00 UTC = 01:00 BRT, antes da virada operacional de 06:00 BRT)
      makePlayEvent({ clientEventId: 'ev-3', startedAt: new Date('2026-12-12T04:00:00Z') }),
      // 4a execução na mesma noite operacional -> bloqueada pelo teto diário
      makePlayEvent({ clientEventId: 'ev-4', startedAt: new Date('2026-12-12T05:00:00Z') }),
      // Dia operacional seguinte (23:00 BRT de 12/12 = 02:00 UTC de 13/12) -> válida novamente
      makePlayEvent({ clientEventId: 'ev-5', startedAt: new Date('2026-12-13T02:00:00Z') }),
      // Abaixo da duração mínima
      makePlayEvent({
        clientEventId: 'ev-6',
        startedAt: new Date('2026-12-13T03:00:00Z'),
        playedMs: 59_999,
      }),
      // Bar sem assinatura ativa
      makePlayEvent({
        clientEventId: 'ev-7',
        startedAt: new Date('2026-12-13T04:00:00Z'),
        barSubscriptionActive: false,
      }),
    ];

    const evaluated = evaluatePlayEventsForRoyalty(events);
    const byId = new Map(evaluated.map((e) => [e.clientEventId, e]));

    // ev-1 aparece duas vezes (1 válida, 1 duplicada)
    expect(evaluated.filter((e) => e.clientEventId === 'ev-1' && e.isValidForRoyalty)).toHaveLength(1);
    expect(
      evaluated.filter(
        (e) => e.clientEventId === 'ev-1' && e.invalidationReason === 'duplicate_client_event',
      ),
    ).toHaveLength(1);

    expect(byId.get('ev-2')?.isValidForRoyalty).toBe(true);
    expect(byId.get('ev-3')?.isValidForRoyalty).toBe(true);
    expect(byId.get('ev-4')?.invalidationReason).toBe('daily_track_bar_cap_reached');
    expect(byId.get('ev-5')?.isValidForRoyalty).toBe(true);
    expect(byId.get('ev-6')?.invalidationReason).toBe('below_minimum_play_duration');
    expect(byId.get('ev-7')?.invalidationReason).toBe('inactive_bar_subscription');
  });

  it('distribui centavos residuais deterministicamente sem perder 1 centavo', () => {
    // 100 centavos entre 3 partes iguais -> 34, 33, 33 (desempate por id ascendente)
    const alloc = allocateProportionally(100n, [
      { id: 'c', weight: 1n },
      { id: 'a', weight: 1n },
      { id: 'b', weight: 1n },
    ]);

    expect(alloc).toEqual([
      { id: 'c', amountCents: 33n },
      { id: 'a', amountCents: 34n },
      { id: 'b', amountCents: 33n },
    ]);

    const sum = alloc.reduce((acc, item) => acc + item.amountCents, 0n);
    expect(sum).toBe(100n);
  });

  it('calcula o pool mensal por bar com splits e conserva exatamente os centavos', () => {
    const result = calculateBarMonthlyRoyalties({
      barId: 'bar-1',
      netRevenueCents: 24_900n, // R$ 249,00
      poolRateBps: 4_000, // 40% -> R$ 99,60 = 9.960 centavos
      tracks: [
        {
          trackId: 'track-1',
          validPlaysCount: 2n,
          splits: [
            { recipientId: 'comp-a', shareBps: 7_000 },
            { recipientId: 'comp-b', shareBps: 3_000 },
          ],
        },
        {
          trackId: 'track-2',
          validPlaysCount: 1n,
          splits: [
            { recipientId: 'comp-a', shareBps: 5_000 },
            { recipientId: 'comp-c', shareBps: 5_000 },
          ],
        },
      ],
    });

    expect(result.poolTotalCents).toBe(9_960n);
    expect(result.distributedCents).toBe(9_960n);
    expect(result.unallocatedRemainderCents).toBe(0n);

    // track-1 recebe 2/3 de 9960 = 6640 -> comp-a 70% (4648) + comp-b 30% (1992)
    // track-2 recebe 1/3 de 9960 = 3320 -> comp-a 50% (1660) + comp-c 50% (1660)
    expect(result.recipientTotals.get('comp-a')).toBe(4_648n + 1_660n);
    expect(result.recipientTotals.get('comp-b')).toBe(1_992n);
    expect(result.recipientTotals.get('comp-c')).toBe(1_660n);

    const totalRecipients = Array.from(result.recipientTotals.values()).reduce((a, b) => a + b, 0n);
    expect(totalRecipients).toBe(result.poolTotalCents);
  });

  it('trata bar com zero execuções válidas no mês sem divisão por zero', () => {
    const result = calculateBarMonthlyRoyalties({
      barId: 'bar-sem-plays',
      netRevenueCents: 24_900n,
      poolRateBps: 3_500,
      tracks: [
        {
          trackId: 'track-1',
          validPlaysCount: 0n,
          splits: [{ recipientId: 'comp-a', shareBps: 10_000 }],
        },
      ],
    });

    expect(result.poolTotalCents).toBe(8_715n);
    expect(result.distributedCents).toBe(0n);
    expect(result.unallocatedRemainderCents).toBe(8_715n);
    expect(result.recipientTotals.size).toBe(0);
  });

  it('respeita carência de 45-60 dias ao computar saldo disponível vs pendente no ledger', () => {
    const closedAt = new Date('2026-12-01T00:00:00.000Z');
    const availableAt45 = calculateAvailableAt(closedAt, 45);
    expect(availableAt45.toISOString()).toBe('2027-01-15T00:00:00.000Z');
    expect(() => calculateAvailableAt(closedAt, 30)).toThrow();

    const balancesBeforeRelease = computeLedgerBalancesCents(
      [
        {
          entryType: 'royalty_credit',
          amountCents: 10_000n,
          availableAt: new Date('2026-11-01T00:00:00.000Z'),
        },
        {
          entryType: 'royalty_credit',
          amountCents: 5_000n,
          availableAt: availableAt45,
        },
        {
          entryType: 'payout_debit',
          amountCents: -4_000n,
          availableAt: new Date('2026-12-10T00:00:00.000Z'),
        },
      ],
      new Date('2026-12-15T00:00:00.000Z'),
    );

    expect(balancesBeforeRelease.availableCents).toBe(6_000n);
    expect(balancesBeforeRelease.pendingCents).toBe(5_000n);
    expect(balancesBeforeRelease.totalCents).toBe(11_000n);
  });
});
