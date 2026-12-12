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

    const stream = new ReadableStream({
      start(controller) {
        const send = (eventName: string, data: unknown) => {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`),
          );
        };

        send('connected', { barId: bar.id, channel: `bar:${bar.id}` });

        const unsubscribe = service.broadcaster.subscribeLocal(bar.id, (msg) => {
          send(msg.event, msg.payload);
        });

        const heartbeat = setInterval(() => {
          controller.enqueue(encoder.encode(': ping\n\n'));
        }, 20_000);

        request.signal.addEventListener('abort', () => {
          clearInterval(heartbeat);
          unsubscribe();
          try {
            controller.close();
          } catch {
            // Stream já fechado
          }
        });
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
