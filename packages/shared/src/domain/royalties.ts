import {
  BPS_SCALE,
  DEFAULT_ROYALTY_HOLD_DAYS,
  MAX_POOL_RATE_BPS,
  MAX_ROYALTY_HOLD_DAYS,
  MIN_POOL_RATE_BPS,
  MIN_ROYALTY_HOLD_DAYS,
  ROYALTY_DAILY_TRACK_BAR_CAP,
  ROYALTY_MIN_DURATION_RATIO,
  ROYALTY_MIN_PLAY_MS,
  type LedgerEntryType,
} from '../constants.js';

export interface SplitAllocationInput {
  recipientId: string;
  shareBps: number;
}

export interface PlayEventCandidate {
  clientEventId: string;
  barId: string;
  deviceId: string;
  trackId: string;
  startedAt: Date;
  playedMs: number;
  trackDurationMs: number;
  deviceActive: boolean;
  barSubscriptionActive: boolean;
  trackEligibleForRoyalty: boolean;
}

export type PlayInvalidationReason =
  | 'duplicate_client_event'
  | 'revoked_or_unknown_device'
  | 'inactive_bar_subscription'
  | 'ineligible_track'
  | 'below_minimum_play_duration'
  | 'daily_track_bar_cap_reached';

export interface EvaluatedPlayEvent {
  clientEventId: string;
  barId: string;
  trackId: string;
  operationalDay: string;
  isValidForRoyalty: boolean;
  invalidationReason: PlayInvalidationReason | null;
}

export interface WeightedItem {
  id: string;
  weight: bigint;
}

export interface AllocatedItem {
  id: string;
  amountCents: bigint;
}

export interface TrackWithSplits {
  trackId: string;
  validPlaysCount: bigint;
  weightMultiplier?: bigint;
  splits: SplitAllocationInput[];
}

export interface BarRoyaltyCalculationInput {
  barId: string;
  netRevenueCents: bigint;
  poolRateBps: number;
  tracks: TrackWithSplits[];
}

export interface TrackRoyaltyDistribution {
  trackId: string;
  grossCents: bigint;
  weight: bigint;
  recipientAllocations: AllocatedItem[];
}

export interface BarRoyaltyCalculationResult {
  barId: string;
  netRevenueCents: bigint;
  poolRateBps: number;
  poolTotalCents: bigint;
  distributedCents: bigint;
  unallocatedRemainderCents: bigint;
  totalWeight: bigint;
  trackDistributions: TrackRoyaltyDistribution[];
  recipientTotals: Map<string, bigint>;
}

export interface LedgerBalanceEntry {
  entryType: LedgerEntryType;
  amountCents: bigint;
  availableAt: Date;
}

/**
 * Retorna a duração mínima reproduzida (em ms) exigida para que uma execução
 * conte para royalties: `min(60.000ms, floor(durationMs * 0.5))`.
 */
export function getMinimumValidPlayMs(trackDurationMs: number): number {
  if (!Number.isFinite(trackDurationMs) || trackDurationMs <= 0) {
    throw new Error('trackDurationMs deve ser um número positivo');
  }
  return Math.min(ROYALTY_MIN_PLAY_MS, Math.floor(trackDurationMs * ROYALTY_MIN_DURATION_RATIO));
}

/**
 * Converte um instante UTC para o dia operacional no fuso de Brasília (-03:00),
 * ajustando a virada do dia para evitar quebra artificial no meio da madrugada do bar.
 * Virada operacional padrão às 06:00 BRT (09:00 UTC).
 */
export function getOperationalDayBrt(startedAt: Date): string {
  const operationalShiftMs = 9 * 60 * 60 * 1000;
  const shifted = new Date(startedAt.getTime() - operationalShiftMs);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Valida que os splits somam exatamente 10.000 bps e não repetem destinatários.
 */
export function validateSplits(splits: readonly SplitAllocationInput[]): void {
  if (splits.length === 0) {
    throw new Error('Ao menos um split deve ser informado');
  }

  let totalBps = 0;
  const seen = new Set<string>();

  for (const split of splits) {
    if (!Number.isInteger(split.shareBps) || split.shareBps <= 0 || split.shareBps > BPS_SCALE) {
      throw new Error(`shareBps inválido para ${split.recipientId}: ${split.shareBps}`);
    }
    if (seen.has(split.recipientId)) {
      throw new Error(`Destinatário duplicado nos splits: ${split.recipientId}`);
    }
    seen.add(split.recipientId);
    totalBps += split.shareBps;
  }

  if (totalBps !== BPS_SCALE) {
    throw new Error(`Soma dos splits deve ser ${BPS_SCALE} bps (recebido: ${totalBps})`);
  }
}

/**
 * Avalia um lote de eventos de execução aplicando deduplicação idempotente,
 * regras de elegibilidade e teto antifraude diário por (barId, trackId, operationalDay).
 */
export function evaluatePlayEventsForRoyalty(
  events: readonly PlayEventCandidate[],
  options?: { dailyTrackBarCap?: number },
): EvaluatedPlayEvent[] {
  const dailyCap = options?.dailyTrackBarCap ?? ROYALTY_DAILY_TRACK_BAR_CAP;
  if (!Number.isInteger(dailyCap) || dailyCap < 1) {
    throw new Error('dailyTrackBarCap deve ser inteiro positivo');
  }

  // Ordenação determinística garante que o resultado independa da ordem de chegada do Outbox.
  const ordered = [...events].sort((a, b) => {
    const timeDiff = a.startedAt.getTime() - b.startedAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    return a.clientEventId.localeCompare(b.clientEventId);
  });

  const seenClientEvents = new Set<string>();
  const dailyTrackBarCounts = new Map<string, number>();
  const results: EvaluatedPlayEvent[] = [];

  for (const ev of ordered) {
    const operationalDay = getOperationalDayBrt(ev.startedAt);

    if (seenClientEvents.has(ev.clientEventId)) {
      results.push({
        clientEventId: ev.clientEventId,
        barId: ev.barId,
        trackId: ev.trackId,
        operationalDay,
        isValidForRoyalty: false,
        invalidationReason: 'duplicate_client_event',
      });
      continue;
    }
    seenClientEvents.add(ev.clientEventId);

    if (!ev.deviceActive) {
      results.push({
        clientEventId: ev.clientEventId,
        barId: ev.barId,
        trackId: ev.trackId,
        operationalDay,
        isValidForRoyalty: false,
        invalidationReason: 'revoked_or_unknown_device',
      });
      continue;
    }

    if (!ev.barSubscriptionActive) {
      results.push({
        clientEventId: ev.clientEventId,
        barId: ev.barId,
        trackId: ev.trackId,
        operationalDay,
        isValidForRoyalty: false,
        invalidationReason: 'inactive_bar_subscription',
      });
      continue;
    }

    if (!ev.trackEligibleForRoyalty) {
      results.push({
        clientEventId: ev.clientEventId,
        barId: ev.barId,
        trackId: ev.trackId,
        operationalDay,
        isValidForRoyalty: false,
        invalidationReason: 'ineligible_track',
      });
      continue;
    }

    const minPlayMs = getMinimumValidPlayMs(ev.trackDurationMs);
    if (ev.playedMs < minPlayMs) {
      results.push({
        clientEventId: ev.clientEventId,
        barId: ev.barId,
        trackId: ev.trackId,
        operationalDay,
        isValidForRoyalty: false,
        invalidationReason: 'below_minimum_play_duration',
      });
      continue;
    }

    const capKey = `${ev.barId}::${ev.trackId}::${operationalDay}`;
    const currentCount = dailyTrackBarCounts.get(capKey) ?? 0;
    if (currentCount >= dailyCap) {
      results.push({
        clientEventId: ev.clientEventId,
        barId: ev.barId,
        trackId: ev.trackId,
        operationalDay,
        isValidForRoyalty: false,
        invalidationReason: 'daily_track_bar_cap_reached',
      });
      continue;
    }

    dailyTrackBarCounts.set(capKey, currentCount + 1);
    results.push({
      clientEventId: ev.clientEventId,
      barId: ev.barId,
      trackId: ev.trackId,
      operationalDay,
      isValidForRoyalty: true,
      invalidationReason: null,
    });
  }

  return results;
}

/**
 * Divide um total inteiro em centavos proporcionalmente aos pesos usando BigInt
 * e Largest Remainder Method com desempate determinístico por `id` ascendente.
 * Garante conservação exata: a soma alocada sempre iguala `totalCents`.
 */
export function allocateProportionally(
  totalCents: bigint,
  items: readonly WeightedItem[],
): AllocatedItem[] {
  if (totalCents < 0n) {
    throw new Error('totalCents não pode ser negativo');
  }
  if (items.length === 0) {
    return [];
  }

  let totalWeight = 0n;
  for (const item of items) {
    if (item.weight < 0n) {
      throw new Error(`Peso negativo para ${item.id}`);
    }
    totalWeight += item.weight;
  }

  if (totalWeight === 0n || totalCents === 0n) {
    return items.map((item) => ({ id: item.id, amountCents: 0n }));
  }

  const work = items.map((item, originalIndex) => {
    const numerator = totalCents * item.weight;
    const baseCents = numerator / totalWeight;
    const remainder = numerator % totalWeight;
    return {
      id: item.id,
      originalIndex,
      baseCents,
      remainder,
    };
  });

  let allocatedSum = 0n;
  for (const entry of work) {
    allocatedSum += entry.baseCents;
  }

  let leftoverCents = totalCents - allocatedSum;

  if (leftoverCents > 0n) {
    const byRemainder = [...work].sort((a, b) => {
      if (b.remainder > a.remainder) return 1;
      if (b.remainder < a.remainder) return -1;
      return a.id.localeCompare(b.id);
    });

    for (let i = 0; i < byRemainder.length && leftoverCents > 0n; i++) {
      const target = byRemainder[i];
      if (!target) continue;
      target.baseCents += 1n;
      leftoverCents -= 1n;
    }
  }

  work.sort((a, b) => a.originalIndex - b.originalIndex);
  return work.map((entry) => ({
    id: entry.id,
    amountCents: entry.baseCents,
  }));
}

/**
 * Calcula a distribuição mensal do Pool de Receita de um bar específico entre
 * faixas válidas e seus respectivos coautores (`track_splits`), sem subsídio cruzado.
 */
export function calculateBarMonthlyRoyalties(
  input: BarRoyaltyCalculationInput,
): BarRoyaltyCalculationResult {
  if (input.netRevenueCents < 0n) {
    throw new Error('netRevenueCents não pode ser negativo');
  }
  if (
    !Number.isInteger(input.poolRateBps) ||
    input.poolRateBps < MIN_POOL_RATE_BPS ||
    input.poolRateBps > MAX_POOL_RATE_BPS
  ) {
    throw new Error(
      `poolRateBps deve estar entre ${MIN_POOL_RATE_BPS} e ${MAX_POOL_RATE_BPS} (recebido: ${input.poolRateBps})`,
    );
  }

  const poolTotalCents = (input.netRevenueCents * BigInt(input.poolRateBps)) / BigInt(BPS_SCALE);

  const trackWeights: WeightedItem[] = [];
  for (const track of input.tracks) {
    validateSplits(track.splits);
    if (track.validPlaysCount < 0n) {
      throw new Error(`validPlaysCount negativo para faixa ${track.trackId}`);
    }
    const multiplier = track.weightMultiplier ?? 1n;
    if (multiplier < 0n) {
      throw new Error(`weightMultiplier negativo para faixa ${track.trackId}`);
    }
    trackWeights.push({
      id: track.trackId,
      weight: track.validPlaysCount * multiplier,
    });
  }

  const totalWeight = trackWeights.reduce((acc, item) => acc + item.weight, 0n);

  if (totalWeight === 0n || poolTotalCents === 0n) {
    return {
      barId: input.barId,
      netRevenueCents: input.netRevenueCents,
      poolRateBps: input.poolRateBps,
      poolTotalCents,
      distributedCents: 0n,
      unallocatedRemainderCents: poolTotalCents,
      totalWeight,
      trackDistributions: input.tracks.map((track) => ({
        trackId: track.trackId,
        grossCents: 0n,
        weight: 0n,
        recipientAllocations: track.splits.map((split) => ({
          id: split.recipientId,
          amountCents: 0n,
        })),
      })),
      recipientTotals: new Map<string, bigint>(),
    };
  }

  const trackAllocations = allocateProportionally(poolTotalCents, trackWeights);
  const trackById = new Map(input.tracks.map((t) => [t.trackId, t]));
  const weightById = new Map(trackWeights.map((w) => [w.id, w.weight]));

  const trackDistributions: TrackRoyaltyDistribution[] = [];
  const recipientTotals = new Map<string, bigint>();
  let distributedCents = 0n;

  for (const trackAlloc of trackAllocations) {
    const track = trackById.get(trackAlloc.id);
    if (!track) continue;

    const splitAllocations = allocateProportionally(
      trackAlloc.amountCents,
      track.splits.map((s) => ({
        id: s.recipientId,
        weight: BigInt(s.shareBps),
      })),
    );

    for (const recipientAlloc of splitAllocations) {
      if (recipientAlloc.amountCents > 0n) {
        const current = recipientTotals.get(recipientAlloc.id) ?? 0n;
        recipientTotals.set(recipientAlloc.id, current + recipientAlloc.amountCents);
      }
    }

    distributedCents += trackAlloc.amountCents;
    trackDistributions.push({
      trackId: track.trackId,
      grossCents: trackAlloc.amountCents,
      weight: weightById.get(track.trackId) ?? 0n,
      recipientAllocations: splitAllocations,
    });
  }

  return {
    barId: input.barId,
    netRevenueCents: input.netRevenueCents,
    poolRateBps: input.poolRateBps,
    poolTotalCents,
    distributedCents,
    unallocatedRemainderCents: poolTotalCents - distributedCents,
    totalWeight,
    trackDistributions,
    recipientTotals,
  };
}

/**
 * Calcula a data de liberação para saque após o fechamento do ciclo (carência 45-60 dias).
 */
export function calculateAvailableAt(
  cycleClosedAt: Date,
  holdDays: number = DEFAULT_ROYALTY_HOLD_DAYS,
): Date {
  if (!Number.isInteger(holdDays) || holdDays < MIN_ROYALTY_HOLD_DAYS || holdDays > MAX_ROYALTY_HOLD_DAYS) {
    throw new Error(
      `holdDays deve estar entre ${MIN_ROYALTY_HOLD_DAYS} e ${MAX_ROYALTY_HOLD_DAYS} dias`,
    );
  }
  const msPerDay = 24 * 60 * 60 * 1000;
  return new Date(cycleClosedAt.getTime() + holdDays * msPerDay);
}

/**
 * Soma saldo liberado para saque (`availableAt <= now`) e saldo ainda em carência no ledger.
 */
export function computeLedgerBalancesCents(
  entries: readonly LedgerBalanceEntry[],
  now: Date = new Date(),
): { availableCents: bigint; pendingCents: bigint; totalCents: bigint } {
  let availableCents = 0n;
  let pendingCents = 0n;

  for (const entry of entries) {
    if (entry.entryType === 'payout_debit' || entry.availableAt.getTime() <= now.getTime()) {
      availableCents += entry.amountCents;
    } else {
      pendingCents += entry.amountCents;
    }
  }

  return {
    availableCents,
    pendingCents,
    totalCents: availableCents + pendingCents,
  };
}
