import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    let lyricsText: string | undefined;
    try {
      const body = (await request.json()) as { lyricsText?: unknown };
      if (typeof body?.lyricsText === 'string' && body.lyricsText.trim()) {
        lyricsText = body.lyricsText;
      }
    } catch {
      // Body vazio ou opcional é permitido
    }
    const service = getComposerPortalService();
    const result = await service.realignTrackWithAi(id, lyricsText);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
