#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  createSpotkePackage,
  lyricsDocumentSchema,
  trackOriginSchema,
} from '../packages/shared/dist/index.js';

function parseArgs(argv) {
  const args = {
    bar: null,
    demo: false,
    mode: 'delta',
    out: '',
    createdBy: 'CLI Estúdio Spotkê',
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--demo') {
      args.demo = true;
      args.bar = null;
    } else if (token === '--bar' && argv[i + 1]) {
      args.bar = argv[++i];
    } else if (token === '--mode' && argv[i + 1]) {
      args.mode = argv[++i] === 'full' ? 'full' : 'delta';
    } else if (token === '--out' && argv[i + 1]) {
      args.out = argv[++i];
    } else if (token === '--created-by' && argv[i + 1]) {
      args.createdBy = argv[++i];
    }
  }
  return args;
}

function reconstructBarState(exportsList, targetBarId) {
  const history = exportsList
    .filter((e) => (e.targetBarId ?? null) === (targetBarId ?? null))
    .sort((a, b) => a.catalogVersion - b.catalogVersion);
  const knownTracks = new Map();
  const deliveredTombstones = new Map();

  for (const exp of history) {
    if (exp.mode === 'full') {
      knownTracks.clear();
      deliveredTombstones.clear();
    }
    for (const t of exp.includedTracks ?? []) {
      knownTracks.set(t.trackId, t.trackVersion);
      deliveredTombstones.delete(t.trackId);
    }
    for (const id of exp.tombstoneTrackIds ?? []) {
      knownTracks.delete(id);
      deliveredTombstones.set(id, exp.catalogVersion);
    }
  }
  return { knownTracks, deliveredTombstones, lastExport: history[history.length - 1] ?? null };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const statePath = process.env.SPOTKE_STATE_FILE
    ? path.resolve(process.env.SPOTKE_STATE_FILE)
    : path.join(repoRoot, 'data', 'studio-state.json');
  const mediaRoot = process.env.SPOTKE_MEDIA_DIR
    ? path.resolve(process.env.SPOTKE_MEDIA_DIR)
    : path.join(repoRoot, 'data', 'media');

  if (!existsSync(statePath)) {
    console.error(`Estado local não encontrado em ${statePath}. Publique músicas pelo Estúdio (/compositor) antes de exportar.`);
    process.exit(1);
  }

  const state = JSON.parse(readFileSync(statePath, 'utf8').replace(/^\uFEFF/, ''));
  const bars = [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      slug: 'bar-piloto',
      name: 'Bar Piloto Spotkê',
    },
    ...(Array.isArray(state.customBars) ? state.customBars : []),
  ];

  let targetBarId = null;
  let targetBarName = 'Demonstração Spotkê';
  if (!opts.demo && opts.bar) {
    const match = bars.find((b) => b.id === opts.bar || b.slug === opts.bar);
    if (!match) {
      console.error(`Bar "${opts.bar}" não encontrado.`);
      process.exit(1);
    }
    targetBarId = match.id;
    targetBarName = match.name;
  }

  const { knownTracks, deliveredTombstones, lastExport } = reconstructBarState(
    state.exports ?? [],
    targetBarId,
  );

  const selectedTracks = [];
  for (const track of state.tracks ?? []) {
    if (track.status !== 'published') continue;
    if (!trackOriginSchema.safeParse(track.origin).success) continue;
    if (!lyricsDocumentSchema.safeParse(track.lyrics).success) continue;

    const instPath = path.join(mediaRoot, track.instrumentalKey ?? `tracks/${track.id}/instrumental.m4a`);
    if (!existsSync(instPath)) continue;

    const version = track.catalogVersion ?? 1;
    if (opts.mode === 'delta') {
      const known = knownTracks.get(track.id);
      if (known !== undefined && version <= known) continue;
    }

    const vocPath = path.join(mediaRoot, track.vocalsKey ?? `tracks/${track.id}/vocals.m4a`);
    const coverPath = path.join(mediaRoot, track.coverKey ?? `tracks/${track.id}/cover.jpg`);
    selectedTracks.push({
      trackId: track.id,
      title: track.title,
      artistDisplay: track.artistDisplay,
      composerHandle: track.composerHandle ?? '',
      genre: track.genre,
      musicalKey: track.detectedMusicalKey ?? track.musicalKey ?? 'Original',
      durationMs: track.durationMs ?? track.lyrics.durationMs,
      trackVersion: version,
      isOriginal: Boolean(track.isOriginal),
      lufsIntegrated: track.lufsIntegrated ?? -14,
      language: track.language ?? track.lyrics.language ?? 'pt-BR',
      origin: track.origin,
      socialLinks: track.socialLinks ?? {},
      lyrics: track.lyrics,
      instrumentalBytes: new Uint8Array(readFileSync(instPath)),
      guideVocalBytes: existsSync(vocPath) ? new Uint8Array(readFileSync(vocPath)) : null,
      coverBytes: existsSync(coverPath) ? new Uint8Array(readFileSync(coverPath)) : null,
    });
  }

  const selectedTombstones = (state.tombstones ?? []).filter((tomb) => {
    if (knownTracks.has(tomb.trackId)) return true;
    const prev = deliveredTombstones.get(tomb.trackId);
    if (prev === undefined) return Boolean(lastExport);
    return tomb.trackVersion > prev;
  });

  if (selectedTracks.length === 0 && selectedTombstones.length === 0) {
    console.log('Nenhuma alteração pendente para exportar.');
    process.exit(0);
  }

  const catalogVersion = state.nextCatalogVersion ?? 1;
  const packageId = randomUUID();
  const createdAt = new Date().toISOString();
  const created = await createSpotkePackage({
    packageId,
    createdAt,
    createdBy: opts.createdBy,
    catalogVersion,
    mode: opts.mode,
    targetBarId,
    targetBarName,
    tracks: selectedTracks,
    tombstones: selectedTombstones,
  });

  const outFile = opts.out
    ? path.resolve(opts.out)
    : path.join(repoRoot, 'exports', `spotke-${targetBarId ? 'bar' : 'demo'}-v${catalogVersion}-${opts.mode}.spotke`);
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, created.bytes);

  state.exports = [
    ...(state.exports ?? []),
    {
      packageId,
      targetBarId,
      targetBarName,
      catalogVersion,
      mode: opts.mode,
      createdBy: opts.createdBy,
      includedTracks: selectedTracks.map((t) => ({
        trackId: t.trackId,
        trackVersion: t.trackVersion,
        title: t.title,
      })),
      tombstoneTrackIds: selectedTombstones.map((t) => t.trackId),
      trackCount: selectedTracks.length,
      tombstoneCount: selectedTombstones.length,
      fileSizeBytes: created.sizeBytes,
      createdAt,
    },
  ];
  state.nextCatalogVersion = catalogVersion + 1;

  const tmp = `${statePath}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  renameSync(tmp, statePath);

  const pkgSha = createHash('sha256').update(created.bytes).digest('hex');
  console.log(`Pacote gerado: ${outFile}`);
  console.log(`catalogVersion=${catalogVersion} | faixas=${selectedTracks.length} | tombstones=${selectedTombstones.length} | tamanho=${created.sizeBytes} bytes | sha256=${pkgSha}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
