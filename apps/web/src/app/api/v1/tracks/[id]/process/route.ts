import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      simulateCommercialBlock?: boolean;
      rawLyricsText?: string;
      title?: string;
      artistDisplay?: string;
      composerHandle?: string;
      genre?: string;
      language?: string;
      isOriginal?: boolean;
      spotifyUrl?: string | null;
      tiktokUrl?: string | null;
    };
    const service = getComposerPortalService();
    const result = await service.startTrackProcessing(id, {
      simulateCommercialBlock: Boolean(body.simulateCommercialBlock),
      rawLyricsText: typeof body.rawLyricsText === 'string' ? body.rawLyricsText : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      artistDisplay: typeof body.artistDisplay === 'string' ? body.artistDisplay : undefined,
      composerHandle: typeof body.composerHandle === 'string' ? body.composerHandle : undefined,
      genre: typeof body.genre === 'string' ? body.genre : undefined,
      language: typeof body.language === 'string' ? body.language : undefined,
      isOriginal: typeof body.isOriginal === 'boolean' ? body.isOriginal : undefined,
      spotifyUrl: body.spotifyUrl,
      tiktokUrl: body.tiktokUrl,
    });
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
