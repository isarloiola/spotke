import { randomUUID } from 'node:crypto';
import {
  calculateAvailableAt,
  calculateBarMonthlyRoyalties,
  computeLedgerBalancesCents,
  DEFAULT_MIN_PAYOUT_CENTS,
  DEFAULT_POOL_RATE_BPS,
  DEFAULT_ROYALTY_HOLD_DAYS,
  evaluatePlayEventsForRoyalty,
  type LedgerEntryType,
  type PayoutStatus,
  type PlayEventCandidate,
  type SplitAllocationInput,
  type SubscriptionStatus,
} from '@spotke/shared';
import { AsaasClient } from './asaas-client';
import { DomainError, getBarOperationsService } from './bar-service';

export interface BarCycleCloseInput {
  competenceMonth: string;
  barId: string;
  barName?: string;
  city?: string;
  netRevenueCents: bigint;
  poolRateBps?: number;
  playEvents: PlayEventCandidate[];
  trackSplitsByTrackId: Map<string, SplitAllocationInput[]>;
  closedAt?: Date;
  holdDays?: number;
}

export interface RoyaltyBarPoolRecord {
  id: string;
  competenceMonth: string;
  barId: string;
  barName: string;
  city: string;
  netRevenueCents: bigint;
  poolRateBps: number;
  poolTotalCents: bigint;
  distributedCents: bigint;
  validPlaysCount: number;
  closedAt: string;
}

export interface LedgerEntryRecord {
  id: string;
  profileId: string;
  entryType: LedgerEntryType;
  amountCents: bigint;
  royaltyBarPoolId: string | null;
  payoutRequestId: string | null;
  description: string;
  availableAt: string;
  createdAt: string;
}

export interface PayoutRequestRecord {
  id: string;
  profileId: string;
  amountCents: bigint;
  pixKeyMasked: string;
  status: PayoutStatus;
  asaasTransferId: string;
  requestedAt: string;
  paidAt: string | null;
}

export interface AsaasWebhookEventInput {
  id: string;
  event:
    | 'PAYMENT_RECEIVED'
    | 'PAYMENT_CONFIRMED'
    | 'PAYMENT_OVERDUE'
    | 'SUBSCRIPTION_DELETED'
    | 'TRANSFER_DONE'
    | 'TRANSFER_FAILED'
    | 'TRANSFER_CANCELLED';
  subscription?: {
    id?: string;
    externalReference?: string;
  };
  payment?: {
    subscription?: string;
    externalReference?: string;
  };
  transfer?: {
    id: string;
    status?: string;
  };
}

function maskPixKey(pixKey: string): string {
  const trimmed = pixKey.trim();
  if (trimmed.length <= 4) return '****';
  return `${trimmed.slice(0, 3)}***${trimmed.slice(-2)}`;
}

export class RoyaltiesLedgerService {
  private readonly barPools = new Map<string, RoyaltyBarPoolRecord>();
  private readonly ledgerEntries: LedgerEntryRecord[] = [];
  private readonly payoutRequests = new Map<string, PayoutRequestRecord>();
  private readonly processedWebhookEventIds = new Set<string>();
  private readonly playsByCity = new Map<string, number>();
  private readonly playsByBar = new Map<string, { barName: string; city: string; plays: number }>();

  constructor(private readonly asaasClient: AsaasClient = new AsaasClient()) {
    this.seedDemoHistory();
  }

  private seedDemoHistory(): void {
    const composerId = '11111111-1111-4111-8111-111111111111';
    const trackId = '11111111-1111-4111-8111-111111111101';

    // Ciclo de outubro/2026 ja liberado (> 45 dias) para permitir testar saque Pix imediatamente
    const octClosed = new Date('2026-10-05T03:00:00.000Z');
    this.closeBarCycle({
      competenceMonth: '2026-10',
      barId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      barName: 'Bar Piloto Spotkê',
      city: 'São Paulo - SP',
      netRevenueCents: 24_900n,
      poolRateBps: 4_000,
      closedAt: octClosed,
      holdDays: 45,
      playEvents: [
        {
          clientEventId: 'seed-oct-1',
          barId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
          deviceId: 'dev-1',
          trackId,
          startedAt: new Date('2026-10-12T23:00:00.000Z'),
          playedMs: 120_000,
          trackDurationMs: 180_000,
          deviceActive: true,
          barSubscriptionActive: true,
          trackEligibleForRoyalty: true,
        },
        {
          clientEventId: 'seed-oct-2',
          barId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
          deviceId: 'dev-1',
          trackId,
          startedAt: new Date('2026-10-19T23:00:00.000Z'),
          playedMs: 150_000,
          trackDurationMs: 180_000,
          deviceActive: true,
          barSubscriptionActive: true,
          trackEligibleForRoyalty: true,
        },
      ],
      trackSplitsByTrackId: new Map([[trackId, [{ recipientId: composerId, shareBps: 10_000 }]]]),
    });

    // Ciclo de novembro/2026 ainda em carencia de 45 dias (mostra saldo retido vs liberado)
    const novClosed = new Date('2026-12-01T03:00:00.000Z');
    this.closeBarCycle({
      competenceMonth: '2026-11',
      barId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
      barName: 'Espetaria da Praça',
      city: 'Belo Horizonte - MG',
      netRevenueCents: 24_900n,
      poolRateBps: 3_500,
      closedAt: novClosed,
      holdDays: 45,
      playEvents: [
        {
          clientEventId: 'seed-nov-1',
          barId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
          deviceId: 'dev-2',
          trackId,
          startedAt: new Date('2026-11-20T23:00:00.000Z'),
          playedMs: 140_000,
          trackDurationMs: 180_000,
          deviceActive: true,
          barSubscriptionActive: true,
          trackEligibleForRoyalty: true,
        },
      ],
      trackSplitsByTrackId: new Map([[trackId, [{ recipientId: composerId, shareBps: 10_000 }]]]),
    });
  }

  /**
   * Fecha o pool de um único bar em um mês de competência de forma estritamente idempotente
   * pela chave `(competenceMonth, barId)`.
   */
  closeBarCycle(input: BarCycleCloseInput): {
    pool: RoyaltyBarPoolRecord;
    alreadyClosed: boolean;
    createdEntriesCount: number;
  } {
    const poolKey = `${input.competenceMonth}::${input.barId}`;
    const existing = this.barPools.get(poolKey);
    if (existing) {
      return {
        pool: existing,
        alreadyClosed: true,
        createdEntriesCount: 0,
      };
    }

    const closedAt = input.closedAt ?? new Date();
    const holdDays = input.holdDays ?? DEFAULT_ROYALTY_HOLD_DAYS;
    const poolRateBps = input.poolRateBps ?? DEFAULT_POOL_RATE_BPS;
    const availableAt = calculateAvailableAt(closedAt, holdDays);

    const evaluated = evaluatePlayEventsForRoyalty(input.playEvents);
    const validCountsByTrack = new Map<string, bigint>();
    let validPlaysTotal = 0;

    for (const ev of evaluated) {
      if (!ev.isValidForRoyalty) continue;
      validPlaysTotal++;
      validCountsByTrack.set(ev.trackId, (validCountsByTrack.get(ev.trackId) ?? 0n) + 1n);
    }

    const tracksInput = Array.from(validCountsByTrack.entries()).map(([trackId, count]) => {
      const splits = input.trackSplitsByTrackId.get(trackId);
      if (!splits) {
        throw new DomainError(`Splits ausentes para faixa ${trackId}`, 400, 'SPLITS_MISSING');
      }
      return {
        trackId,
        validPlaysCount: count,
        splits,
      };
    });

    const calculation = calculateBarMonthlyRoyalties({
      barId: input.barId,
      netRevenueCents: input.netRevenueCents,
      poolRateBps,
      tracks: tracksInput,
    });

    const barName = input.barName ?? input.barId;
    const city = input.city ?? 'Brasil';
    const poolRecord: RoyaltyBarPoolRecord = {
      id: randomUUID(),
      competenceMonth: input.competenceMonth,
      barId: input.barId,
      barName,
      city,
      netRevenueCents: input.netRevenueCents,
      poolRateBps,
      poolTotalCents: calculation.poolTotalCents,
      distributedCents: calculation.distributedCents,
      validPlaysCount: validPlaysTotal,
      closedAt: closedAt.toISOString(),
    };

    this.barPools.set(poolKey, poolRecord);

    if (validPlaysTotal > 0) {
      this.playsByCity.set(city, (this.playsByCity.get(city) ?? 0) + validPlaysTotal);
      const currentBarStat = this.playsByBar.get(input.barId) ?? {
        barName,
        city,
        plays: 0,
      };
      currentBarStat.plays += validPlaysTotal;
      this.playsByBar.set(input.barId, currentBarStat);
    }

    let createdEntriesCount = 0;
    for (const [profileId, amountCents] of calculation.recipientTotals.entries()) {
      if (amountCents <= 0n) continue;
      this.ledgerEntries.push({
        id: randomUUID(),
        profileId,
        entryType: 'royalty_credit',
        amountCents,
        royaltyBarPoolId: poolRecord.id,
        payoutRequestId: null,
        description: `Royalties ${input.competenceMonth} — ${barName} (${city})`,
        availableAt: availableAt.toISOString(),
        createdAt: closedAt.toISOString(),
      });
      createdEntriesCount++;
    }

    return {
      pool: poolRecord,
      alreadyClosed: false,
      createdEntriesCount,
    };
  }

  /**
   * Executa o fechamento mensal em lote particionado por `(competenceMonth, barId)`.
   */
  closeMonthlyCycleBatch(
    competenceMonth: string,
    barInputs: readonly Omit<BarCycleCloseInput, 'competenceMonth'>[],
  ) {
    const results = barInputs.map((bar) =>
      this.closeBarCycle({
        ...bar,
        competenceMonth,
      }),
    );

    return {
      competenceMonth,
      processedBarsCount: results.length,
      newlyClosedCount: results.filter((r) => !r.alreadyClosed).length,
      skippedAlreadyClosedCount: results.filter((r) => r.alreadyClosed).length,
      totalPoolCents: results.reduce((acc, r) => acc + r.pool.poolTotalCents, 0n).toString(),
      totalDistributedCents: results
        .reduce((acc, r) => acc + r.pool.distributedCents, 0n)
        .toString(),
    };
  }

  getComposerDashboard(profileId: string, now: Date = new Date()) {
    const entries = this.ledgerEntries
      .filter((e) => e.profileId === profileId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const balances = computeLedgerBalancesCents(
      entries.map((e) => ({
        entryType: e.entryType,
        amountCents: e.amountCents,
        availableAt: new Date(e.availableAt),
      })),
      now,
    );

    const payouts = Array.from(this.payoutRequests.values())
      .filter((p) => p.profileId === profileId)
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));

    return {
      profileId,
      balances: {
        availableCents: balances.availableCents.toString(),
        pendingCents: balances.pendingCents.toString(),
        totalCents: balances.totalCents.toString(),
        minPayoutCents: DEFAULT_MIN_PAYOUT_CENTS.toString(),
      },
      playsByCity: Array.from(this.playsByCity.entries()).map(([city, plays]) => ({
        city,
        plays,
      })),
      playsByBar: Array.from(this.playsByBar.entries()).map(([barId, info]) => ({
        barId,
        ...info,
      })),
      cycles: Array.from(this.barPools.values()).map((p) => ({
        ...p,
        netRevenueCents: p.netRevenueCents.toString(),
        poolTotalCents: p.poolTotalCents.toString(),
        distributedCents: p.distributedCents.toString(),
      })),
      ledgerEntries: entries.map((e) => ({
        ...e,
        amountCents: e.amountCents.toString(),
        isReleased: new Date(e.availableAt).getTime() <= now.getTime(),
      })),
      payoutRequests: payouts.map((p) => ({
        ...p,
        amountCents: p.amountCents.toString(),
      })),
    };
  }

  async requestPixPayout(
    profileId: string,
    amountCents: bigint,
    pixKey: string,
    now: Date = new Date(),
  ): Promise<PayoutRequestRecord> {
    if (!pixKey.trim()) {
      throw new DomainError('Informe sua chave Pix para receber o saque.', 400, 'PIX_KEY_REQUIRED');
    }
    if (amountCents < DEFAULT_MIN_PAYOUT_CENTS) {
      throw new DomainError(
        `Valor mínimo para saque via Pix é R$ ${(Number(DEFAULT_MIN_PAYOUT_CENTS) / 100).toFixed(2)}.`,
        400,
        'BELOW_MINIMUM_PAYOUT',
      );
    }

    const entries = this.ledgerEntries.filter((e) => e.profileId === profileId);
    const balances = computeLedgerBalancesCents(
      entries.map((e) => ({
        entryType: e.entryType,
        amountCents: e.amountCents,
        availableAt: new Date(e.availableAt),
      })),
      now,
    );

    if (amountCents > balances.availableCents) {
      throw new DomainError(
        'Saldo liberado insuficiente (valores recentes aguardam o fim da carência de 45–60 dias).',
        409,
        'INSUFFICIENT_AVAILABLE_BALANCE',
      );
    }

    const transfer = await this.asaasClient.createPixTransfer({
      valueReais: Number(amountCents) / 100,
      pixAddressKey: pixKey.trim(),
      description: `Spotkê Royalties — Saque Pix (${profileId.slice(0, 8)})`,
    });

    const payoutId = randomUUID();
    const nowIso = now.toISOString();
    const status: PayoutStatus =
      transfer.status === 'DONE' ? 'paid' : transfer.status === 'FAILED' ? 'failed' : 'processing';

    const payout: PayoutRequestRecord = {
      id: payoutId,
      profileId,
      amountCents,
      pixKeyMasked: maskPixKey(pixKey),
      status,
      asaasTransferId: transfer.transferId,
      requestedAt: nowIso,
      paidAt: status === 'paid' ? nowIso : null,
    };

    this.payoutRequests.set(payout.id, payout);
    this.ledgerEntries.push({
      id: randomUUID(),
      profileId,
      entryType: 'payout_debit',
      amountCents: -amountCents,
      royaltyBarPoolId: null,
      payoutRequestId: payout.id,
      description: `Solicitação de saque Pix (${payout.pixKeyMasked})`,
      availableAt: nowIso,
      createdAt: nowIso,
    });

    return payout;
  }

  /**
   * Processa webhooks do Asaas com deduplicação idempotente por `event.id`,
   * atualizando assinaturas dos bares e liquidação/estorno de Pix no ledger.
   */
  handleAsaasWebhook(event: AsaasWebhookEventInput): {
    processed: boolean;
    duplicate: boolean;
    updatedBarStatus?: SubscriptionStatus;
    updatedPayoutStatus?: PayoutStatus;
  } {
    if (this.processedWebhookEventIds.has(event.id)) {
      return { processed: false, duplicate: true };
    }
    this.processedWebhookEventIds.add(event.id);

    const barService = getBarOperationsService();

    if (
      event.event === 'PAYMENT_RECEIVED' ||
      event.event === 'PAYMENT_CONFIRMED' ||
      event.event === 'PAYMENT_OVERDUE' ||
      event.event === 'SUBSCRIPTION_DELETED'
    ) {
      const targetBarId =
        event.subscription?.externalReference ??
        event.payment?.externalReference ??
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

      const nextStatus: SubscriptionStatus =
        event.event === 'PAYMENT_OVERDUE'
          ? 'past_due'
          : event.event === 'SUBSCRIPTION_DELETED'
            ? 'canceled'
            : 'active';

      barService.setBarSubscriptionStatus(targetBarId, nextStatus);
      return {
        processed: true,
        duplicate: false,
        updatedBarStatus: nextStatus,
      };
    }

    if (
      (event.event === 'TRANSFER_DONE' ||
        event.event === 'TRANSFER_FAILED' ||
        event.event === 'TRANSFER_CANCELLED') &&
      event.transfer?.id
    ) {
      for (const payout of this.payoutRequests.values()) {
        if (payout.asaasTransferId !== event.transfer.id) continue;

        if (event.event === 'TRANSFER_DONE') {
          payout.status = 'paid';
          payout.paidAt = new Date().toISOString();
        } else if (payout.status !== 'failed') {
          payout.status = 'failed';
          // Estorno compensatorio append-only no ledger para devolver o saldo ao compositor
          // mantendo a mesma disponibilidade imediata de quando o saque foi solicitado.
          const nowIso = new Date().toISOString();
          this.ledgerEntries.push({
            id: randomUUID(),
            profileId: payout.profileId,
            entryType: 'adjustment',
            amountCents: payout.amountCents,
            royaltyBarPoolId: null,
            payoutRequestId: payout.id,
            description: `Estorno automático — falha na transferência Pix (${payout.asaasTransferId})`,
            availableAt: payout.requestedAt,
            createdAt: nowIso,
          });
        }

        return {
          processed: true,
          duplicate: false,
          updatedPayoutStatus: payout.status,
        };
      }
    }

    return { processed: true, duplicate: false };
  }
}

const globalForRoyalties = globalThis as unknown as {
  __spotkeRoyaltiesService?: RoyaltiesLedgerService;
};

export function getRoyaltiesLedgerService(): RoyaltiesLedgerService {
  if (!globalForRoyalties.__spotkeRoyaltiesService) {
    globalForRoyalties.__spotkeRoyaltiesService = new RoyaltiesLedgerService();
  }
  return globalForRoyalties.__spotkeRoyaltiesService;
}
