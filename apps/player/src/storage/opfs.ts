import { getPlayerDb } from './db.js';

export type MediaStemKind = 'instrumental' | 'vocals' | 'cover';

export interface StorageDiagnostics {
  persisted: boolean;
  backend: 'opfs' | 'indexeddb-fallback';
  usageMb: number | null;
  quotaMb: number | null;
}

function makeMediaKey(trackId: string, stem: MediaStemKind, revision?: string): string {
  const revPart = revision ? `__rev_${revision.replace(/[^a-zA-Z0-9_-]/g, '_')}` : '';
  if (stem === 'cover') {
    return `${trackId}${revPart}__cover.jpg`;
  }
  return `${trackId}${revPart}__${stem}.audio`;
}

function makeLegacyMediaKey(trackId: string, stem: 'instrumental' | 'vocals'): string {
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

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), timeoutMs);
    promise
      .then((value) => resolve(value))
      .catch(() => resolve(fallback))
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  });
}

export async function requestPersistentStorageAndInspect(
  timeoutMs = 2_000,
): Promise<StorageDiagnostics> {
  let persisted = false;
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    persisted = await withTimeout(navigator.storage.persist(), timeoutMs, false);
  }

  const opfsDir = await withTimeout(tryGetOpfsMediaDir(true), timeoutMs, null);
  let usageMb: number | null = null;
  let quotaMb: number | null = null;

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    const est = await withTimeout(navigator.storage.estimate(), timeoutMs, null);
    if (est) {
      if (typeof est.usage === 'number') {
        usageMb = Math.round((est.usage / (1024 * 1024)) * 10) / 10;
      }
      if (typeof est.quota === 'number') {
        quotaMb = Math.round(est.quota / (1024 * 1024));
      }
    }
  }

  return {
    persisted,
    backend: opfsDir ? 'opfs' : 'indexeddb-fallback',
    usageMb,
    quotaMb,
  };
}

async function writeBlobByKey(filename: string, buffer: ArrayBuffer): Promise<void> {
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

async function readBlobByKey(filename: string): Promise<ArrayBuffer | null> {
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

async function deleteBlobByKey(filename: string): Promise<void> {
  const opfsDir = await tryGetOpfsMediaDir(false);
  const db = await getPlayerDb();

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

export async function saveTrackAsset(
  trackId: string,
  stem: MediaStemKind,
  buffer: ArrayBuffer,
  revision?: string,
): Promise<void> {
  if (!revision && (stem === 'instrumental' || stem === 'vocals')) {
    await writeBlobByKey(makeLegacyMediaKey(trackId, stem), buffer);
    return;
  }
  await writeBlobByKey(makeMediaKey(trackId, stem, revision), buffer);
}

export async function loadTrackAsset(
  trackId: string,
  stem: MediaStemKind,
  revision?: string,
): Promise<ArrayBuffer | null> {
  if (revision) {
    const revData = await readBlobByKey(makeMediaKey(trackId, stem, revision));
    if (revData) return revData;
  }
  if (stem === 'instrumental' || stem === 'vocals') {
    const legacy = await readBlobByKey(makeLegacyMediaKey(trackId, stem));
    if (legacy) return legacy;
  }
  return readBlobByKey(makeMediaKey(trackId, stem));
}

export async function deleteTrackAssetRevision(trackId: string, revision?: string): Promise<void> {
  for (const stem of ['instrumental', 'vocals', 'cover'] as const) {
    if (revision) {
      await deleteBlobByKey(makeMediaKey(trackId, stem, revision));
    } else {
      await deleteBlobByKey(makeMediaKey(trackId, stem));
      if (stem === 'instrumental' || stem === 'vocals') {
        await deleteBlobByKey(makeLegacyMediaKey(trackId, stem));
      }
    }
  }
}

/**
 * Armazena e recupera os stems de áudio em OPFS (Origin Private File System),
 * com fallback transparente para IndexedDB quando OPFS não for suportado.
 */
export async function saveStemMedia(
  trackId: string,
  stem: 'instrumental' | 'vocals',
  buffer: ArrayBuffer,
): Promise<void> {
  await saveTrackAsset(trackId, stem, buffer);
}

export async function loadStemMedia(
  trackId: string,
  stem: 'instrumental' | 'vocals',
): Promise<ArrayBuffer | null> {
  return loadTrackAsset(trackId, stem);
}

export async function hasStemMedia(trackId: string, revision?: string): Promise<boolean> {
  const inst = await loadTrackAsset(trackId, 'instrumental', revision);
  return Boolean(inst && inst.byteLength > 0);
}

export async function deleteStemMedia(trackId: string, revision?: string): Promise<void> {
  await deleteTrackAssetRevision(trackId, revision);
  if (revision) {
    // Limpa também entradas legadas caso existam
    await deleteTrackAssetRevision(trackId);
  }
}
