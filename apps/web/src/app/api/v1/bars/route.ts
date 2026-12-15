import { z } from 'zod';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonCreated, jsonOk } from '@/lib/http';

const createBarSchema = z.object({
  name: z.string().trim().min(2, 'Nome do bar obrigatório (mín. 2 caracteres).').max(100),
  slug: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(2).optional(),
});

export async function GET() {
  try {
    const bars = getComposerPortalService().getBarService().listBars();
    return jsonOk({ bars });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = createBarSchema.parse(body);
    const composer = getComposerPortalService();
    const bar = composer.getBarService().createBar(input);
    composer.persistState();
    return jsonCreated({ bar });
  } catch (err) {
    return handleApiError(err);
  }
}
