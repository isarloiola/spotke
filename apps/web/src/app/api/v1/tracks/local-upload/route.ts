import { NextResponse } from 'next/server';
import { handleApiError } from '@/lib/http';
import { sanitizeObjectKey, saveLocalMediaFile } from '@/lib/local-media-storage';

const MAX_LOCAL_UPLOAD_BYTES = 150 * 1024 * 1024;

export async function PUT(request: Request) {
  try {
    const url = new URL(request.url);
    const key = url.searchParams.get('key') ?? '';
    const safeKey = sanitizeObjectKey(key);

    if (!safeKey.startsWith('raw/') && !safeKey.startsWith('tracks/')) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_MEDIA_KEY',
            message: 'Chave de mídia deve pertencer aos diretórios raw/ ou tracks/.',
          },
        },
        { status: 400 },
      );
    }

    const declaredLength = Number(request.headers.get('content-length') ?? '0');
    if (Number.isFinite(declaredLength) && declaredLength > MAX_LOCAL_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          error: {
            code: 'PAYLOAD_TOO_LARGE',
            message: 'Arquivo excede o limite máximo de 150 MB.',
          },
        },
        { status: 413 },
      );
    }

    const buf = new Uint8Array(await request.arrayBuffer());
    if (buf.byteLength === 0) {
      return NextResponse.json(
        { error: { code: 'EMPTY_UPLOAD', message: 'Arquivo enviado está vazio.' } },
        { status: 400 },
      );
    }
    if (buf.byteLength > MAX_LOCAL_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          error: {
            code: 'PAYLOAD_TOO_LARGE',
            message: 'Arquivo excede o limite máximo de 150 MB.',
          },
        },
        { status: 413 },
      );
    }

    const saved = await saveLocalMediaFile(safeKey, buf);
    return NextResponse.json(
      {
        uploaded: true,
        key: saved.objectKey,
        sizeBytes: saved.sizeBytes,
        mode: 'local-disk',
      },
      { status: 200 },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
