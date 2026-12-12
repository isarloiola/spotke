import { publishTrackInputSchema } from '@spotke/shared';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

const DEMO_SIGNER_ID = '11111111-1111-4111-8111-111111111111';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body = await request.json();
    const input = publishTrackInputSchema.parse(body);
    const forwardedFor = request.headers.get('x-forwarded-for');
    const signedIp = forwardedFor?.split(',')[0]?.trim() || '127.0.0.1';

    const service = getComposerPortalService();
    const track = service.publishTrack(id, DEMO_SIGNER_ID, signedIp, input);
    return jsonOk({ track });
  } catch (err) {
    return handleApiError(err);
  }
}
