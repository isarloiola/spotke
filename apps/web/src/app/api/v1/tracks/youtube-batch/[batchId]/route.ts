import { handleApiError, jsonOk } from '@/lib/http';
import { getYouTubeBatchService } from '@/lib/youtube-batch-service';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(
  _request: Request,
  context: { params: Promise<{ batchId: string }> },
) {
  try {
    const { batchId } = await context.params;
    const batch = getYouTubeBatchService().getBatch(batchId);
    return jsonOk({ batch }, { headers: NO_STORE });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ batchId: string }> },
) {
  try {
    const { batchId } = await context.params;
    const batch = getYouTubeBatchService().cancelBatch(batchId);
    return jsonOk({ batch }, { headers: NO_STORE });
  } catch (err) {
    return handleApiError(err);
  }
}
