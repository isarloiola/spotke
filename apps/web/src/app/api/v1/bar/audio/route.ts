import { z } from 'zod';
import { getBarOperationsService } from '@/lib/bar-service';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

const patchBarAudioSchema = z.object({
  barSlug: z.string().trim().min(1).default('bar-piloto'),
  musicGain: z.number().finite().min(0).max(1.25).optional(),
  vocalGuideGain: z.number().finite().min(0).max(1).optional(),
  reverbWet: z.number().finite().min(0).max(0.6).optional(),
  reverbPreset: z.enum(['dry', 'pub', 'stage', 'hall']).optional(),
  pitchSemitones: z.number().int().min(-4).max(4).optional(),
  phoneMicEnabled: z.boolean().optional(),
  phoneMicGain: z.number().finite().min(0).max(2).optional(),
  resetDefaults: z.boolean().optional(),
  physicalMicGuide: z
    .object({
      micChannelLabel: z.string().max(80).optional(),
      micGainHint: z.string().max(140).optional(),
      micReverbHint: z.string().max(140).optional(),
      notes: z.string().max(280).optional(),
    })
    .optional(),
});

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
};

export async function GET(request: Request) {
  try {
    getComposerPortalService();
    const url = new URL(request.url);
    const barSlug = url.searchParams.get('barSlug') ?? 'bar-piloto';
    const service = getBarOperationsService();
    const settings = service.getAudioSettings(barSlug);
    return jsonOk({ settings }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    getComposerPortalService();
    const body = await request.json();
    const input = patchBarAudioSchema.parse(body);
    const service = getBarOperationsService();
    const settings = await service.updateAudioSettings(input.barSlug, input);
    return jsonOk({ settings }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleApiError(err);
  }
}
