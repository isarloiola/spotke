import { catalogSearchQuerySchema } from '@spotke/shared';
import { getBarOperationsService } from '@/lib/bar-service';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';
import {
  getClientRateLimitKey,
  getMesaRateLimiter,
  rateLimitExceededResponse,
} from '@/lib/rate-limiter';

export async function GET(
  request: Request,
  context: { params: Promise<{ barSlug: string }> },
) {
  try {
    const { barSlug } = await context.params;
    const rateDecision = getMesaRateLimiter().consume(
      getClientRateLimitKey(request, `catalog:${barSlug}`),
      60,
      60_000,
    );
    if (!rateDecision.allowed) {
      return rateLimitExceededResponse(rateDecision);
    }

    const url = new URL(request.url);
    const query = catalogSearchQuerySchema.parse({
      q: url.searchParams.get('q') ?? undefined,
      genre: url.searchParams.get('genre') ?? undefined,
      onlyOriginals: url.searchParams.get('onlyOriginals') ?? undefined,
      limit: url.searchParams.get('limit') ?? undefined,
      offset: url.searchParams.get('offset') ?? undefined,
    });

    // Garante hidratação do catálogo salvo em disco antes de responder em cold-start
    getComposerPortalService();
    const service = getBarOperationsService();
    const result = await service.searchCatalog(barSlug, query);
    return jsonOk(result, {
      headers: {
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
