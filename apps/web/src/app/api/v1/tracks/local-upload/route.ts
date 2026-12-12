import { NextResponse } from 'next/server';

export async function PUT(request: Request) {
  const url = new URL(request.url);
  const key = url.searchParams.get('key') ?? 'unknown';
  await request.arrayBuffer();
  return NextResponse.json({ uploaded: true, key, mode: 'local-pilot' }, { status: 200 });
}
