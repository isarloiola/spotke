import { NextResponse } from 'next/server';
import { handleApiError } from '@/lib/http';
import { saveLocalMediaFile } from '@/lib/local-media-storage';

export async function PUT(request: Request) {
  try {
    const url = new URL(request.url);
    const key = url.searchParams.get('key') ?? '';
    const buf = new Uint8Array(await request.arrayBuffer());
    const saved = await saveLocalMediaFile(key, buf);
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
