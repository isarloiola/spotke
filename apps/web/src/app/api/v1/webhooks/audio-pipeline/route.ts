import { NextResponse } from 'next/server';
import { audioPipelineWebhookSchema } from '@spotke/shared';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';
import { verifyPipelineSignature } from '@/lib/webhook-hmac';

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const ts = request.headers.get('x-spotke-timestamp');
    const sig = request.headers.get('x-spotke-signature');

    if (!verifyPipelineSignature(rawBody, ts, sig)) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_WEBHOOK_SIGNATURE',
            message: 'Assinatura HMAC do worker inválida ou expirada.',
          },
        },
        { status: 401 },
      );
    }

    const payload = audioPipelineWebhookSchema.parse(JSON.parse(rawBody));
    const service = getComposerPortalService();
    const track = service.handlePipelineWebhook(payload);
    return jsonOk({ track });
  } catch (err) {
    return handleApiError(err);
  }
}
