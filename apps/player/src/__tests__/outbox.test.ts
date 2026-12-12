import { describe, expect, it } from 'vitest';
import type { PlayEventInput } from '@spotke/shared';
import type { PendingPlayEventRecord } from '../storage/db.js';
import { PlayEventOutbox, type OutboxStore } from '../storage/outbox.js';

function createMemoryOutboxStore(): OutboxStore {
  const map = new Map<string, PendingPlayEventRecord>();
  return {
    async getAll() {
      return Array.from(map.values());
    },
    async put(record) {
      map.set(record.clientEventId, record);
    },
    async deleteMany(ids) {
      for (const id of ids) {
        map.delete(id);
      }
    },
  };
}

describe('PlayEventOutbox (Offline-First)', () => {
  it('gera clientEventId UUID v4 idempotente e mantém eventos retidos se envio falhar offline', async () => {
    const store = createMemoryOutboxStore();
    const outbox = new PlayEventOutbox({
      store,
      sendBatch: async () => {
        throw new Error('Sem conexão com a internet');
      },
    });

    const record = await outbox.enqueue({
      trackId: '11111111-1111-4111-8111-111111111101',
      queueItemId: null,
      startedAt: '2026-12-11T22:00:00.000Z',
      endedAt: '2026-12-11T22:02:00.000Z',
      playedMs: 120_000,
    });

    expect(record.clientEventId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const failedFlush = await outbox.flush();
    expect(failedFlush.sentCount).toBe(0);
    expect(failedFlush.remainingCount).toBe(1);
    expect(failedFlush.lastError).toContain('Sem conexão');

    const pending = await outbox.listPending();
    expect(pending[0]?.attempts).toBe(1);
  });

  it('drena eventos em lotes e limpa o store após confirmação do servidor', async () => {
    const store = createMemoryOutboxStore();
    const receivedBatches: PlayEventInput[][] = [];

    const outbox = new PlayEventOutbox({
      store,
      batchSize: 2,
      sendBatch: async (events) => {
        receivedBatches.push(events);
      },
    });

    for (let i = 0; i < 3; i++) {
      await outbox.enqueue({
        trackId: '11111111-1111-4111-8111-111111111101',
        queueItemId: null,
        startedAt: `2026-12-11T22:0${i}:00.000Z`,
        endedAt: `2026-12-11T22:0${i}:45.000Z`,
        playedMs: 45_000,
      });
    }

    expect(await outbox.countPending()).toBe(3);

    const okFlush = await outbox.flush();
    expect(okFlush.sentCount).toBe(3);
    expect(okFlush.remainingCount).toBe(0);
    expect(receivedBatches).toHaveLength(2);
    expect(receivedBatches[0]).toHaveLength(2);
    expect(receivedBatches[1]).toHaveLength(1);
  });
});
