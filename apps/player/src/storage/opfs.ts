import { getPlayerDb } from './db.js';

export type MediaStemKind = 'instrumental' | 'vocals';

export interface StorageDiagnostics {
  persisted: boolean;
  backend: 'opfs' | 'indexeddb-fallback';
  usageMb: number | null;
  quotaMb: number | null;
}

function makeMediaKey(trackId: string, stem: MediaStemKind): string {
  return `${trackId}__${stem}.wav`;
}

async function tryGetOpfsMediaDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== 'function'
  ) {
    return null;
  }

  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle('spotke-media', { create });
  } catch {
    return null;
  }
}

export async function requestPersistentStorageAndInspect(): Promise<StorageDiagnostics> {
  let persisted = false;
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      persisted = await navigator.storage.persist();
    } catch {
      persisted = false;
    }
  }

  const opfsDir = await tryGetOpfsMediaDir(true);
  let usageMb: number | null = null;
  let quotaMb: number | null = null;

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') {
        usageMb = Math.round((est.usage / (1024 * 1024)) * 10) / 10;
      }
      if (typeof est.quota === 'number') {
        quotaMb = Math.round(est.quota / (1024 * 1024));
      }
    } catch {
      // Ignora indisponibilidade de estimate
    }
  }

  return {
    persisted,
    backend: opfsDir ? 'opfs' : 'indexeddb-fallback',
    usageMb,
    quotaMb,
  };
}

/**
 * Armazena e recupera os stems de áudio em OPFS (Origin Private File System),
 * com fallback transparente para IndexedDB quando OPFS não for suportado.
 */
export async function saveStemMedia(
  trackId: string,
  stem: MediaStemKind,
  buffer: ArrayBuffer,
): Promise<void> {
  const filename = makeMediaKey(trackId, stem);
  const opfsDir = await tryGetOpfsMediaDir(true);

  if (opfsDir) {
    try {
      const fileHandle = await opfsDir.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(buffer);
      await writable.close();
      return;
    } catch {
      // Cai para IndexedDB em caso de falha de escrita OPFS (ex.: modo privado restritivo)
    }
  }

  const db = await getPlayerDb();
  await db.put('media_blobs', {
    key: filename,
    buffer: buffer.slice(0),
    updatedAt: new Date().toISOString(),
  });
}

export async function loadStemMedia(
  trackId: string,
  stem: MediaStemKind,
): Promise<ArrayBuffer | null> {
  const filename = makeMediaKey(trackId, stem);
  const opfsDir = await tryGetOpfsMediaDir(false);

  if (opfsDir) {
    try {
      const fileHandle = await opfsDir.getFileHandle(filename, { create: false });
      const file = await fileHandle.getFile();
      return await file.arrayBuffer();
    } catch {
      // Tenta fallback IndexedDB se não existir no OPFS
    }
  }

  const db = await getPlayerDb();
  const record = await db.get('media_blobs', filename);
  return record ? record.buffer.slice(0) : null;
}

export async function hasStemMedia(trackId: string): Promise<boolean> {
  const [inst, voc] = await Promise.all([
    loadStemMedia(trackId, 'instrumental'),
    loadStemMedia(trackId, 'vocals'),
  ]);
  return Boolean(inst && voc);
}

export async function deleteStemMedia(trackId: string): Promise<void> {
  const opfsDir = await tryGetOpfsMediaDir(false);
  const db = await getPlayerDb();

  for (const stem of ['instrumental', 'vocals'] as const) {
    const filename = makeMediaKey(trackId, stem);
    if (opfsDir) {
      try {
        await opfsDir.removeEntry(filename);
      } catch {
        // Ignora caso o arquivo não exista no OPFS
      }
    }
    try {
      await db.delete('media_blobs', filename);
    } catch {
      // Ignora caso o blob não exista no IndexedDB
    }
  }
}
