import {
  generateUuidV4,
  playEventInputSchema,
  playEventsBatchInputSchema,
  type PlayEventInput,
} from '@spotke/shared';
import { getPlayerDb, type PendingPlayEventRecord } from './db.js';

export interface OutboxStore {
  getAll(): Promise<PendingPlayEventRecord[]>;
  put(record: PendingPlayEventRecord): Promise<void>;
  deleteMany(ids: readonly string[]): Promise<void>;
}

export function createIndexedDbOutboxStore(): OutboxStore {
  return {
    async getAll() {
      const db = await getPlayerDb();
      return db.getAll('pending_play_events');
    },
    async put(record) {
      const db = await getPlayerDb();
      await db.put('pending_play_events', record);
    },
    async deleteMany(ids) {
      const db = await getPlayerDb();
      const tx = db.transaction('pending_play_events', 'readwrite');
      for (const id of ids) {
        await tx.store.delete(id);
      }
      await tx.done;
    },
  };
}

export interface PlayEventOutboxOptions {
  store?: OutboxStore;
  batchSize?: number;
  sendBatch?: (events: PlayEventInput[]) => Promise<void>;
}

/**
 * Outbox offline-first para registrar execuções na TV do bar com `clientEventId` (UUID v4)
 * idempotente, persistindo no IndexedDB durante quedas de rede e drenando em lotes.
 */
export class PlayEventOutbox {
  private readonly store: OutboxStore;
  private readonly batchSize: number;
  private readonly sendBatchFn?: (events: PlayEventInput[]) => Promise<void>;

  constructor(options: PlayEventOutboxOptions = {}) {
    this.store = options.store ?? createIndexedDbOutboxStore();
    this.batchSize = Math.max(1, Math.min(200, options.batchSize ?? 200));
    this.sendBatchFn = options.sendBatch;
  }

  async enqueue(
    input: Omit<PlayEventInput, 'clientEventId'> & { clientEventId?: string },
  ): Promise<PendingPlayEventRecord> {
    const clientEventId = input.clientEventId ?? generateUuidV4();
    const payload = playEventInputSchema.parse({
      ...input,
      clientEventId,
    });

    const record: PendingPlayEventRecord = {
      clientEventId,
      payload,
      attempts: 0,
      createdAt: new Date().toISOString(),
    };

    await this.store.put(record);
    return record;
  }

  async listPending(): Promise<PendingPlayEventRecord[]> {
    const all = await this.store.getAll();
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async countPending(): Promise<number> {
    const all = await this.store.getAll();
    return all.length;
  }

  async flush(): Promise<{ sentCount: number; remainingCount: number; lastError?: string }> {
    const pending = await this.listPending();
    if (pending.length === 0) {
      return { sentCount: 0, remainingCount: 0 };
    }

    if (!this.sendBatchFn) {
      // Sem endpoint configurado (ex.: Modo Piloto local), preserva no Outbox até conectar.
      return { sentCount: 0, remainingCount: pending.length };
    }

    let sentCount = 0;

    for (let i = 0; i < pending.length; i += this.batchSize) {
      const chunk = pending.slice(i, i + this.batchSize);
      const parsed = playEventsBatchInputSchema.parse({
        events: chunk.map((item) => item.payload),
      });

      try {
        await this.sendBatchFn(parsed.events);
        await this.store.deleteMany(chunk.map((c) => c.clientEventId));
        sentCount += chunk.length;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Falha de rede ao enviar Outbox';
        for (const item of chunk) {
          await this.store.put({
            ...item,
            attempts: item.attempts + 1,
            lastError: message,
          });
        }
        const remaining = await this.countPending();
        return { sentCount, remainingCount: remaining, lastError: message };
      }
    }

    const remainingCount = await this.countPending();
    return { sentCount, remainingCount };
  }
}
