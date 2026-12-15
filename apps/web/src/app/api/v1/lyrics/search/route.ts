import { z } from 'zod';
import { handleApiError, jsonOk } from '@/lib/http';
import { searchTrackLyrics } from '@/lib/lyrics-lookup';

const lyricsSearchBodySchema = z.object({
  title: z.string().trim().min(2, 'Informe o título da música para buscar a letra.').max(160),
  artist: z.string().trim().max(120).optional(),
  durationMs: z.number().positive().optional().nullable(),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = lyricsSearchBodySchema.parse(body);
    const result = await searchTrackLyrics(input);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
