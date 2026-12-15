import { trackOriginSchema } from '@spotke/shared';
import { z } from 'zod';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError, jsonOk } from '@/lib/http';

const trackArtistCreditSchema = z.object({
  name: z.string().trim().min(1).max(120),
  instagramHandle: z.string().trim().max(120).optional(),
  spotifyUrl: z.string().trim().max(240).optional(),
  tiktokUrl: z.string().trim().max(240).optional(),
  pictureUrl: z.string().trim().max(300).optional(),
});

const updateTrackMetadataSchema = z.object({
  title: z.string().trim().min(2, 'Título deve ter pelo menos 2 caracteres.').max(140).optional(),
  artistDisplay: z
    .string()
    .trim()
    .min(2, 'Nome do artista deve ter pelo menos 2 caracteres.')
    .max(120)
    .optional(),
  artists: z.array(trackArtistCreditSchema).max(10).optional(),
  composerHandle: z.string().trim().max(120).optional(),
  genre: z.string().trim().min(2, 'Gênero deve ter pelo menos 2 caracteres.').max(80).optional(),
  language: z.string().trim().min(2).max(16).optional(),
  isOriginal: z.boolean().optional(),
  spotifyUrl: z.string().trim().max(240).optional().nullable(),
  tiktokUrl: z.string().trim().max(240).optional().nullable(),
  origin: trackOriginSchema.optional().nullable(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const service = getComposerPortalService();
    return jsonOk({ track: service.getTrackById(id) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body = await request.json();
    const patch = updateTrackMetadataSchema.parse(body);
    const service = getComposerPortalService();
    const track = service.updateTrackMetadata(id, patch);
    return jsonOk({ track });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const service = getComposerPortalService();
    const result = await service.deleteTrack(id);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
