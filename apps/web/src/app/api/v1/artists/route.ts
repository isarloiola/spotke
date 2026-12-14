import { z } from 'zod';
import { getArtistDirectoryService } from '@/lib/artist-directory';
import { handleApiError, jsonCreated, jsonOk } from '@/lib/http';

const upsertArtistSchema = z.object({
  name: z.string().trim().min(2, 'Nome do artista deve ter pelo menos 2 caracteres.').max(120),
  instagramHandle: z.string().trim().max(120).optional().nullable(),
  spotifyUrl: z.string().trim().max(240).optional().nullable(),
  tiktokUrl: z.string().trim().max(240).optional().nullable(),
  genre: z.string().trim().max(80).optional().nullable(),
  pictureUrl: z.string().trim().max(300).optional().nullable(),
  isOriginal: z.boolean().optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim();
    const includeOnline = url.searchParams.get('online') === '1';

    const service = getArtistDirectoryService();
    const local = service.searchLocal(q, 10);

    if (!includeOnline || q.length < 2) {
      return jsonOk({
        artists: local,
        localCount: local.length,
        onlineCount: 0,
      });
    }

    const onlineRaw = await service.searchOnline(q, 6);
    const localKeys = new Set(local.map((a) => a.normalizedName));
    const online = onlineRaw.filter((a) => !localKeys.has(a.normalizedName));

    return jsonOk({
      artists: [...local, ...online],
      localCount: local.length,
      onlineCount: online.length,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = upsertArtistSchema.parse(body);
    const service = getArtistDirectoryService();
    const artist = service.upsertArtist(parsed);
    return jsonCreated({ artist });
  } catch (err) {
    return handleApiError(err);
  }
}
