import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonCreated } from '@/lib/http';
import { downloadYouTubeAudioToLocalMedia } from '@/lib/youtube-downloader';

const DEMO_COMPOSER_ID = 'composer-demo-1';

const youtubeImportSchema = z.object({
  url: z.string().trim().min(10, 'Informe o link completo do vídeo no YouTube.'),
  language: z.enum(['auto', 'pt-BR', 'en-US', 'es-ES']).optional().default('auto'),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { url, language } = youtubeImportSchema.parse(body);

    const trackId = randomUUID();
    const downloaded = await downloadYouTubeAudioToLocalMedia(trackId, DEMO_COMPOSER_ID, url);

    const service = getComposerPortalService();
    const track = service.createTrackFromYouTubeImport(DEMO_COMPOSER_ID, {
      trackId,
      rawAudioKey: downloaded.rawAudioKey,
      title: downloaded.title,
      artistDisplay: downloaded.artistDisplay,
      durationMs: downloaded.durationMs,
      sourceUrl: downloaded.sourceUrl,
      language,
    });

    return jsonCreated({
      track,
      downloaded,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
