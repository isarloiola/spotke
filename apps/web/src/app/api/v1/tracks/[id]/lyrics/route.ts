import { updateLyricsInputSchema } from '@spotke/shared';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body = await request.json();
    const input = updateLyricsInputSchema.parse(body);

    const service = getComposerPortalService();
    const track = service.updateTrackLyrics(id, input.lyrics, {
      defaultPitchSemitones: input.defaultPitchSemitones,
      musicalKey: input.musicalKey,
    });
    return jsonOk({ track });
  } catch (err) {
    return handleApiError(err);
  }
}
