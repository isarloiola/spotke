import { z } from 'zod';
import { handleApiError, jsonOk } from '@/lib/http';
import { getYouTubeBatchService } from '@/lib/youtube-batch-service';

const previewSchema = z.object({
  url: z.string().trim().min(5, 'Informe o link do YouTube ou playlist.'),
  maxItems: z.number().int().min(1).max(1000).optional(),
  filterNonMusic: z.boolean().optional(),
});

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = previewSchema.parse(body);
    const preview = await getYouTubeBatchService().previewSource(
      input.url,
      input.maxItems ?? 50,
      input.filterNonMusic ?? true,
    );
    return jsonOk({ preview }, { headers: NO_STORE });
  } catch (err) {
    return handleApiError(err);
  }
}
