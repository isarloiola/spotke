import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { getComposerPortalService } from '@/lib/composer-service';
import { handleApiError } from '@/lib/http';
import { resolveMediaFilePath } from '@/lib/local-media-storage';

const MIME_BY_EXT: Record<string, string> = {
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
};

function getContentTypeForFile(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const url = new URL(request.url);
    const stem = url.searchParams.get('stem') ?? 'instrumental';

    if (stem !== 'instrumental' && stem !== 'vocals' && stem !== 'original') {
      return NextResponse.json(
        { error: { code: 'INVALID_STEM', message: 'Parâmetro stem inválido.' } },
        { status: 400 },
      );
    }

    let objectKey: string | null = null;
    try {
      const track = getComposerPortalService().getTrackById(id);
      if (stem === 'instrumental') {
        objectKey = track.instrumentalKey ?? `tracks/${id}/instrumental.m4a`;
      } else if (stem === 'vocals') {
        objectKey = track.vocalsKey ?? `tracks/${id}/vocals.m4a`;
      } else {
        objectKey = track.rawAudioKey;
      }
    } catch {
      if (stem === 'instrumental' || stem === 'vocals') {
        objectKey = `tracks/${id}/${stem}.m4a`;
      }
    }

    if (!objectKey) {
      return NextResponse.json(
        { error: { code: 'MEDIA_NOT_FOUND', message: 'Arquivo de áudio não encontrado.' } },
        { status: 404 },
      );
    }

    const filePath = resolveMediaFilePath(objectKey);
    let fileStat: ReturnType<typeof statSync>;
    try {
      fileStat = statSync(filePath);
    } catch {
      return NextResponse.json(
        { error: { code: 'MEDIA_NOT_FOUND', message: 'Stem ainda não gerado em disco.' } },
        { status: 404 },
      );
    }

    if (!fileStat.isFile() || fileStat.size <= 0) {
      return NextResponse.json(
        { error: { code: 'MEDIA_NOT_FOUND', message: 'Arquivo de áudio vazio.' } },
        { status: 404 },
      );
    }

    const totalSize = fileStat.size;
    const contentType = getContentTypeForFile(filePath);
    const rangeHeader = request.headers.get('range');

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!match) {
        return new NextResponse(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${totalSize}` },
        });
      }

      const startRaw = match[1] ?? '';
      const endRaw = match[2] ?? '';
      let start = startRaw ? Number.parseInt(startRaw, 10) : 0;
      let end = endRaw ? Number.parseInt(endRaw, 10) : totalSize - 1;

      if (!startRaw && endRaw) {
        // Suffix byte range: bytes=-500
        const suffixLength = Number.parseInt(endRaw, 10);
        start = Math.max(0, totalSize - suffixLength);
        end = totalSize - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        return new NextResponse(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${totalSize}` },
        });
      }

      end = Math.min(end, totalSize - 1);
      const chunkSize = end - start + 1;
      const stream = createReadStream(filePath, { start, end });

      return new NextResponse(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(chunkSize),
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    const fullStream = createReadStream(filePath);
    return new NextResponse(Readable.toWeb(fullStream) as ReadableStream<Uint8Array>, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(totalSize),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
