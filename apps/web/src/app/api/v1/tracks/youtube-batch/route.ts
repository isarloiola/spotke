import { z } from 'zod';
import { handleApiError, jsonCreated, jsonOk } from '@/lib/http';
import { getYouTubeBatchService } from '@/lib/youtube-batch-service';

const startBatchSchema = z.object({
  url: z.string().trim().min(5, 'Informe o link do YouTube ou playlist.'),
  genre: z.string().trim().min(1).max(60).optional(),
  language: z.string().trim().min(1).max(20).optional(),
  maxItems: z.number().int().min(1).max(1000).optional(),
  filterNonMusic: z.boolean().optional(),
  skipExisting: z.boolean().optional(),
  autoProcess: z.boolean().optional(),
});

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET() {
  try {
    const batches = getYouTubeBatchService().listBatches();
    return jsonOk({ batches }, { headers: NO_STORE });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = startBatchSchema.parse(body);
    const batch = await getYouTubeBatchService().startBatch(input);
    return jsonCreated({ batch }, { headers: NO_STORE });
  } catch (err) {
    return handleApiError(err);
  }
}
