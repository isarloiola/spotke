import { getBarOperationsService } from '@/lib/bar-service';
import { handleApiError } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ barSlug: string }> },
) {
  try {
    const { barSlug } = await context.params;
    const service = getBarOperationsService();
    const bar = service.getBarBySlug(barSlug);
    const encoder = new TextEncoder();

    let cleanup = () => {};

    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        let heartbeat: ReturnType<typeof setInterval> | null = null;
        let unsubscribe = () => {};

        cleanup = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          unsubscribe();
          try {
            controller.close();
          } catch {
            // Stream já encerrado
          }
        };

        const send = (eventName: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          } catch {
            cleanup();
          }
        };

        send('connected', { barId: bar.id, channel: `bar:${bar.id}` });

        unsubscribe = service.broadcaster.subscribeLocal(bar.id, (msg) => {
          send(msg.event, msg.payload);
        });

        heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(': ping\n\n'));
          } catch {
            cleanup();
          }
        }, 20_000);

        request.signal.addEventListener('abort', cleanup, { once: true });
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
