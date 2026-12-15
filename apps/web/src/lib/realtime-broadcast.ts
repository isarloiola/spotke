export type BarBroadcastEventName =
  | 'queue.updated'
  | 'applause.burst'
  | 'promotions.updated'
  | 'catalog.updated'
  | 'audio.updated'
  | 'mic.signal';

export interface BarBroadcastMessage {
  event: BarBroadcastEventName;
  barId: string;
  payload: Record<string, unknown>;
  sentAt: string;
}

type LocalSubscriber = (msg: BarBroadcastMessage) => void;

/**
 * Emissor exclusivamente baseado em Broadcast em memória (pub/sub), nunca usando
 * `Postgres Changes`. Em produção com Supabase configurado, publica via REST Broadcast
 * no canal `bar:<barId>`; localmente/em testes distribui via barramento SSE em memória.
 */
export class BarRealtimeBroadcaster {
  private readonly subscribers = new Map<string, Set<LocalSubscriber>>();

  subscribeLocal(barId: string, listener: LocalSubscriber): () => void {
    let set = this.subscribers.get(barId);
    if (!set) {
      set = new Set();
      this.subscribers.set(barId, set);
    }
    set.add(listener);

    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.subscribers.delete(barId);
      }
    };
  }

  async publish(
    barId: string,
    event: BarBroadcastEventName,
    payload: Record<string, unknown>,
  ): Promise<BarBroadcastMessage> {
    const message: BarBroadcastMessage = {
      event,
      barId,
      payload,
      sentAt: new Date().toISOString(),
    };

    const listeners = this.subscribers.get(barId);
    if (listeners) {
      for (const listener of listeners) {
        listener(message);
      }
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (supabaseUrl && serviceKey) {
      try {
        await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
          },
          body: JSON.stringify({
            messages: [
              {
                topic: `bar:${barId}`,
                event,
                payload: message.payload,
              },
            ],
          }),
        });
      } catch {
        // Não derruba a requisição caso o canal externo oscile; estado permanece consistente na API.
      }
    }

    return message;
  }
}

/**
 * Agrega aplausos por bar em janelas curtas (padrão 1.000ms) para evitar tempestade
 * de mensagens WebSocket quando dezenas de celulares aplaudem simultaneamente.
 */
export class ApplauseAggregator {
  private readonly buffers = new Map<
    string,
    { count: number; queueItemId?: string; timer: ReturnType<typeof setTimeout> | null }
  >();

  constructor(
    private readonly broadcaster: BarRealtimeBroadcaster,
    private readonly windowMs = 1000,
  ) {}

  enqueue(barId: string, count: number, queueItemId?: string): { queuedTotalInWindow: number } {
    let bucket = this.buffers.get(barId);
    if (!bucket) {
      bucket = { count: 0, queueItemId, timer: null };
      this.buffers.set(barId, bucket);
    }

    bucket.count += count;
    if (queueItemId) {
      bucket.queueItemId = queueItemId;
    }

    if (!bucket.timer) {
      bucket.timer = setTimeout(() => {
        void this.flushBar(barId);
      }, this.windowMs);
    }

    return { queuedTotalInWindow: bucket.count };
  }

  async flushBar(barId: string): Promise<number> {
    const bucket = this.buffers.get(barId);
    if (!bucket) return 0;

    if (bucket.timer) {
      clearTimeout(bucket.timer);
    }
    this.buffers.delete(barId);

    if (bucket.count > 0) {
      await this.broadcaster.publish(barId, 'applause.burst', {
        count: bucket.count,
        queueItemId: bucket.queueItemId ?? null,
      });
    }

    return bucket.count;
  }
}
