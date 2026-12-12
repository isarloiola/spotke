'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BPS_SCALE,
  PITCH_MAX_SEMITONES,
  PITCH_MIN_SEMITONES,
  type LyricsDocument,
} from '@spotke/shared';
import { KaraokeLyricsView } from '@spotke/ui';

interface TrackJobView {
  id: string;
  jobType: string;
  status: string;
  fingerprintProvider?: string;
}

interface TrackContractView {
  contractVersion: string;
  contractSha256: string;
  ecadAssociationDeclared: boolean;
  signedAt: string;
}

interface ComposerTrackView {
  id: string;
  title: string;
  artistDisplay: string;
  composerHandle: string;
  genre: string;
  defaultPitchSemitones?: number;
  musicalKey?: string;
  status: string;
  durationMs: number | null;
  lufsIntegrated: number | null;
  truePeakDbtp: number | null;
  verticalVideoKey: string | null;
  verticalVideoStatus: 'idle' | 'queued' | 'ready';
  lyrics: LyricsDocument | null;
  contract: TrackContractView | null;
  jobs: TrackJobView[];
}

interface SplitRow {
  recipient: string;
  percentage: number;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  draft: { label: 'Rascunho', color: 'bg-zinc-800 text-zinc-300' },
  processing: { label: 'Processando IA', color: 'bg-sky-500/20 text-sky-300' },
  blocked_copyright: {
    label: 'Bloqueada — Copyright',
    color: 'bg-rose-500/20 text-rose-300',
  },
  ready_for_review: {
    label: 'Pronta para Revisão',
    color: 'bg-amber-500/20 text-amber-300',
  },
  published: { label: 'Publicada nos Bares', color: 'bg-emerald-500/20 text-emerald-300' },
  archived: { label: 'Arquivada', color: 'bg-zinc-800 text-zinc-400' },
};

async function computeSha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function ComposerPortalClient() {
  const [tracks, setTracks] = useState<ComposerTrackView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'upload' | 'review' | 'publish'>('review');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Estado do formulário de Upload
  const [title, setTitle] = useState('');
  const [artistDisplay, setArtistDisplay] = useState('João da Viola');
  const [composerHandle, setComposerHandle] = useState('@joaodaviola');
  const [genre, setGenre] = useState('Sertanejo / Modão');
  const [musicalKey, setMusicalKey] = useState('Sol Maior (G)');
  const [defaultPitchSemitones, setDefaultPitchSemitones] = useState(0);
  const [rawLyricsText, setRawLyricsText] = useState('');
  const [hasSeparateInstrumental, setHasSeparateInstrumental] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Estado da revisão rápida de letra e afinação
  const [draftLyrics, setDraftLyrics] = useState<LyricsDocument | null>(null);
  const [draftMusicalKey, setDraftMusicalKey] = useState('Original (0 st)');
  const [draftPitchSemitones, setDraftPitchSemitones] = useState(0);
  const [previewTimeMs, setPreviewTimeMs] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);

  // Estado de splits & contrato digital
  const [splits, setSplits] = useState<SplitRow[]>([
    { recipient: '11111111-1111-4111-8111-111111111111', percentage: 100 },
  ]);
  const [ecadAffiliated, setEcadAffiliated] = useState(false);
  const [oneStopConfirmed, setOneStopConfirmed] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const loadTracks = useCallback(async () => {
    const res = await fetch('/api/v1/tracks', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { tracks: ComposerTrackView[] };
      setTracks(data.tracks);
      if (!selectedId && data.tracks[0]) {
        setSelectedId(data.tracks[0].id);
        setDraftLyrics(data.tracks[0].lyrics);
      }
    }
  }, [selectedId]);

  useEffect(() => {
    void loadTracks();
  }, [loadTracks]);

  const selectedTrack = useMemo(
    () => tracks.find((t) => t.id === selectedId) ?? null,
    [tracks, selectedId],
  );

  useEffect(() => {
    if (selectedTrack) {
      setDraftLyrics(selectedTrack.lyrics);
      setDraftMusicalKey(selectedTrack.musicalKey ?? 'Original (0 st)');
      setDraftPitchSemitones(selectedTrack.defaultPitchSemitones ?? 0);
      setPreviewTimeMs(0);
      setPreviewPlaying(false);
    }
  }, [selectedTrack]);

  // Cursor de prévia da letra sincronizada
  useEffect(() => {
    if (!previewPlaying || !draftLyrics) return;
    const timer = setInterval(() => {
      setPreviewTimeMs((prev) => {
        const next = prev + 80;
        if (next >= draftLyrics.durationMs) {
          setPreviewPlaying(false);
          return 0;
        }
        return next;
      });
    }, 80);
    return () => clearInterval(timer);
  }, [previewPlaying, draftLyrics]);

  const handleUploadAndProcess = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setUploading(true);

    try {
      const filename = selectedFile?.name || 'guia-demo.wav';
      const contentType =
        selectedFile?.type && selectedFile.type.startsWith('audio/')
          ? selectedFile.type
          : 'audio/wav';
      const sizeBytes = selectedFile?.size || 4_200_000;

      const createRes = await fetch('/api/v1/tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          artistDisplay,
          composerHandle,
          genre,
          isOriginal: true,
          defaultPitchSemitones,
          musicalKey,
          rawLyricsText,
          uploadFilename: filename,
          uploadContentType: contentType,
          uploadSizeBytes: sizeBytes,
          hasSeparateInstrumental,
        }),
      });

      const created = (await createRes.json()) as {
        track?: ComposerTrackView;
        upload?: { uploadUrl: string };
        error?: { message?: string };
      };

      if (!createRes.ok || !created.track || !created.upload) {
        setFeedback({
          type: 'err',
          text: created.error?.message ?? 'Não foi possível criar o rascunho.',
        });
        return;
      }

      // Envia arquivo para Presigned URL (R2 em produção ou endpoint local em dev)
      const filePayload = selectedFile ?? new Blob(['RIFF-demo'], { type: contentType });
      await fetch(created.upload.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: filePayload,
      });

      // Dispara pipeline de IA (fingerprinting, stems, -14 LUFS, alinhamento PT-BR)
      const procRes = await fetch(`/api/v1/tracks/${created.track.id}/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const procData = (await procRes.json()) as {
        track?: ComposerTrackView;
        error?: { message?: string };
      };

      if (!procRes.ok || !procData.track) {
        setFeedback({
          type: 'err',
          text: procData.error?.message ?? 'Erro ao processar áudio.',
        });
        return;
      }

      await loadTracks();
      setSelectedId(procData.track.id);
      setActiveTab('review');
      setTitle('');
      setRawLyricsText('');
      setSelectedFile(null);
      setFeedback({
        type: 'ok',
        text: `Música "${procData.track.title}" processada (-14 LUFS) e pronta para revisão rápida!`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Falha de comunicação ao enviar música.' });
    } finally {
      setUploading(false);
    }
  };

  const shiftLineTiming = (lineIndex: number, deltaMs: number) => {
    if (!draftLyrics) return;
    const cloned = structuredClone(draftLyrics);
    const line = cloned.lines[lineIndex];
    if (!line) return;

    const minAllowed = lineIndex > 0 ? (cloned.lines[lineIndex - 1]?.endMs ?? 0) : 0;
    const maxAllowed =
      lineIndex + 1 < cloned.lines.length
        ? (cloned.lines[lineIndex + 1]?.startMs ?? cloned.durationMs)
        : cloned.durationMs;

    const nextStart = Math.max(minAllowed, line.startMs + deltaMs);
    const span = line.endMs - line.startMs;
    const nextEnd = Math.min(maxAllowed, nextStart + span);
    if (nextEnd <= nextStart) return;

    const actualDelta = nextStart - line.startMs;
    line.startMs = nextStart;
    line.endMs = nextEnd;
    line.words = line.words.map((w) => ({
      ...w,
      t0: Math.max(nextStart, Math.min(nextEnd, w.t0 + actualDelta)),
      t1: Math.max(nextStart, Math.min(nextEnd, w.t1 + actualDelta)),
    }));
    setDraftLyrics(cloned);
  };

  const handleSaveLyrics = async () => {
    if (!selectedTrack || !draftLyrics) return;
    setFeedback(null);
    const res = await fetch(`/api/v1/tracks/${selectedTrack.id}/lyrics`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lyrics: draftLyrics,
        defaultPitchSemitones: draftPitchSemitones,
        musicalKey: draftMusicalKey,
      }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setFeedback({ type: 'err', text: data.error?.message ?? 'Erro ao salvar timestamps.' });
      return;
    }
    await loadTracks();
    setFeedback({ type: 'ok', text: 'Sincronização da letra salva com sucesso!' });
  };

  const totalPercentage = splits.reduce((acc, s) => acc + (Number(s.percentage) || 0), 0);

  const contractPreviewText = selectedTrack
    ? [
        'TERMO DE LICENCIAMENTO DE OBRA, FONOGRAMA E SINCRONIZAÇÃO — spotke-licenciamento-v1.0',
        `Obra/Fonograma: "${selectedTrack.title}" — ${selectedTrack.artistDisplay}`,
        'Escopo: reprodução interativa em bares assinantes Spotkê + vídeo vertical 9:16 (Lei nº 9.610/98).',
        ecadAffiliated
          ? 'Vínculo ECAD: Titular declara filiação ativa a associação de gestão coletiva.'
          : 'Vínculo ECAD: Titular declara gestão individual direta (sem vínculo associativo).',
      ].join('\n')
    : '';

  const handlePublishTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTrack) return;
    setFeedback(null);
    setPublishing(true);

    try {
      const normalizedSplits = splits.map((row) => {
        const bps = Math.round(row.percentage * 100);
        const isUuid =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            row.recipient.trim(),
          );
        return isUuid
          ? { recipientProfileId: row.recipient.trim(), shareBps: bps }
          : { invitedEmail: row.recipient.trim(), shareBps: bps };
      });

      const contractSha256 = await computeSha256Hex(contractPreviewText);

      const res = await fetch(`/api/v1/tracks/${selectedTrack.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractVersion: 'spotke-licenciamento-v1.0',
          contractSha256,
          ecadAssociationDeclared: ecadAffiliated,
          oneStopConfirmed,
          splits: normalizedSplits,
        }),
      });

      const data = (await res.json()) as {
        track?: ComposerTrackView;
        error?: { message?: string };
      };
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: data.error?.message ?? 'Erro ao publicar música.',
        });
        return;
      }

      await loadTracks();
      setFeedback({
        type: 'ok',
        text: `Publicado! "${selectedTrack.title}" já aparece na busca dos bares (/m/bar-piloto).`,
      });
    } finally {
      setPublishing(false);
    }
  };

  const handleGenerateVerticalKit = async (trackId: string) => {
    setFeedback(null);
    const res = await fetch(`/api/v1/tracks/${trackId}/vertical-kit`, {
      method: 'POST',
    });
    const data = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: data.error?.message ?? 'Erro ao gerar Kit Vídeo Karaokê 9:16.',
      });
      return;
    }
    await loadTracks();
    setFeedback({
      type: 'ok',
      text: 'Kit Vídeo Karaokê Vertical 9:16 (1080×1920, -14 LUFS) gerado para Reels e TikTok!',
    });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <span className="text-xs font-bold tracking-widest text-sky-400 uppercase">
            Spotkê · Portal do Compositor
          </span>
          <h1 className="text-3xl font-black text-white">Envio, Sincronização e Direitos</h1>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`cursor-pointer rounded-xl px-4 py-2 text-xs font-extrabold transition ${
              activeTab === 'upload'
                ? 'bg-sky-500 text-zinc-950'
                : 'border border-zinc-700 bg-zinc-900 text-zinc-200'
            }`}
          >
            + Nova Música
          </button>
          <Link
            href="/compositor/royalties"
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
          >
            Meus Royalties &amp; Pix →
          </Link>
          <a
            href="/m/bar-piloto"
            target="_blank"
            rel="noreferrer"
            className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-bold text-amber-300 hover:border-amber-500"
          >
            Ver Catálogo na Mesa →
          </a>
        </div>
      </header>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Lista lateral de faixas */}
        <aside className="space-y-3 lg:col-span-4">
          <h2 className="text-xs font-bold tracking-widest text-zinc-400 uppercase">
            Minhas Músicas ({tracks.length})
          </h2>
          <div className="space-y-2">
            {tracks.map((track) => {
              const badge = STATUS_LABELS[track.status] ?? {
                label: track.status,
                color: 'bg-zinc-800 text-zinc-300',
              };
              const isSelected = track.id === selectedId;

              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(track.id);
                    if (activeTab === 'upload') setActiveTab('review');
                  }}
                  className={`w-full cursor-pointer rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? 'border-sky-500 bg-sky-500/10'
                      : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-extrabold text-white">{track.title}</p>
                    <span className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold ${badge.color}`}>
                      {badge.label}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-400">
                    {track.artistDisplay} · {track.genre}
                    {track.musicalKey ? ` · Tom: ${track.musicalKey}` : ''}
                  </p>
                  {track.lufsIntegrated !== null && (
                    <p className="mt-1 text-[11px] text-zinc-500">
                      Normalizada: {track.lufsIntegrated} LUFS / {track.truePeakDbtp} dBTP
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Área principal */}
        <section className="space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 lg:col-span-8">
          <div className="flex gap-2 border-b border-zinc-800 pb-4">
            <button
              type="button"
              onClick={() => setActiveTab('upload')}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold ${
                activeTab === 'upload' ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400'
              }`}
            >
              1. Upload &amp; IA
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('review')}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold ${
                activeTab === 'review' ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400'
              }`}
            >
              2. Revisão da Letra (2 min)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('publish')}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold ${
                activeTab === 'publish' ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400'
              }`}
            >
              3. Splits &amp; Contrato Digital
            </button>
          </div>

          {activeTab === 'upload' && (
            <form onSubmit={(e) => void handleUploadAndProcess(e)} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  placeholder="Título da música *"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Nome artístico *"
                  value={artistDisplay}
                  onChange={(e) => setArtistDisplay(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  placeholder="@Instagram"
                  value={composerHandle}
                  onChange={(e) => setComposerHandle(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Gênero musical *"
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  placeholder="Tom da música (ex.: Sol Maior (G))"
                  value={musicalKey}
                  onChange={(e) => setMusicalKey(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
                <div className="flex items-center justify-between rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300">
                  <span>Ajuste padrão do playback:</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={defaultPitchSemitones <= PITCH_MIN_SEMITONES}
                      onClick={() =>
                        setDefaultPitchSemitones((p) => Math.max(PITCH_MIN_SEMITONES, p - 1))
                      }
                      className="cursor-pointer rounded border border-zinc-700 px-2 py-0.5 font-bold text-white disabled:opacity-40"
                    >
                      -1
                    </button>
                    <span className="w-12 text-center font-bold text-amber-400">
                      {defaultPitchSemitones > 0
                        ? `+${defaultPitchSemitones}`
                        : defaultPitchSemitones}{' '}
                      st
                    </span>
                    <button
                      type="button"
                      disabled={defaultPitchSemitones >= PITCH_MAX_SEMITONES}
                      onClick={() =>
                        setDefaultPitchSemitones((p) => Math.min(PITCH_MAX_SEMITONES, p + 1))
                      }
                      className="cursor-pointer rounded border border-zinc-700 px-2 py-0.5 font-bold text-white disabled:opacity-40"
                    >
                      +1
                    </button>
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={hasSeparateInstrumental}
                  onChange={(e) => setHasSeparateInstrumental(e.target.checked)}
                />
                Já possuo o playback instrumental separado (pular separação por IA)
              </label>

              <div>
                <label className="mb-1 block text-xs font-bold text-zinc-400">
                  Arquivo de áudio (WAV, FLAC ou MP3 — até 150 MB)
                </label>
                <input
                  type="file"
                  accept="audio/*"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-zinc-400">
                  Letra completa (uma frase por linha para alinhamento forçado PT-BR) *
                </label>
                <textarea
                  required
                  rows={6}
                  placeholder={'Hoje a mesa do bar vai ouvir minha voz\nRefrão: Canta comigo até o sol nascer'}
                  value={rawLyricsText}
                  onChange={(e) => setRawLyricsText(e.target.value)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-white"
                />
              </div>

              <button
                type="submit"
                disabled={uploading}
                className="w-full cursor-pointer rounded-xl bg-sky-500 py-3 text-sm font-extrabold text-zinc-950 transition hover:bg-sky-400 disabled:opacity-50"
              >
                {uploading
                  ? 'Enviando e processando (-14 LUFS + Fingerprint)...'
                  : 'Enviar Música e Processar com IA'}
              </button>
            </form>
          )}

          {activeTab === 'review' && (
            <div className="space-y-4">
              {!selectedTrack || !draftLyrics ? (
                <p className="text-sm text-zinc-400">
                  Selecione uma música já processada ao lado ou envie uma nova faixa.
                </p>
              ) : (
                <>
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-4">
                    <KaraokeLyricsView lyrics={draftLyrics} currentTimeMs={previewTimeMs} />
                    <div className="mt-4 flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setPreviewPlaying((p) => !p)}
                        className="cursor-pointer rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-zinc-950"
                      >
                        {previewPlaying ? 'Pausar Prévia' : 'Testar Letra na TV'}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={draftLyrics.durationMs}
                        value={previewTimeMs}
                        onChange={(e) => setPreviewTimeMs(Number(e.target.value))}
                        className="flex-1 accent-amber-500"
                      />
                      <span className="text-xs text-zinc-400">
                        {Math.round(previewTimeMs / 1000)}s / {Math.round(draftLyrics.durationMs / 1000)}s
                      </span>
                    </div>
                  </div>

                  <div className="grid gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-zinc-400 uppercase">
                        Tom oficial definido pelo artista
                      </label>
                      <input
                        type="text"
                        placeholder="Ex.: Dó Maior (C), Lá Menor (Am)"
                        value={draftMusicalKey}
                        onChange={(e) => setDraftMusicalKey(e.target.value)}
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-zinc-400 uppercase">
                        Afinação padrão do playback no bar
                      </label>
                      <div className="flex items-center justify-between rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs">
                        <button
                          type="button"
                          disabled={draftPitchSemitones <= PITCH_MIN_SEMITONES}
                          onClick={() =>
                            setDraftPitchSemitones((p) => Math.max(PITCH_MIN_SEMITONES, p - 1))
                          }
                          className="cursor-pointer rounded border border-zinc-700 px-2.5 py-0.5 font-bold text-white disabled:opacity-40"
                        >
                          -1 st
                        </button>
                        <span className="font-bold text-amber-400">
                          {draftPitchSemitones > 0
                            ? `+${draftPitchSemitones}`
                            : draftPitchSemitones}{' '}
                          st
                        </span>
                        <button
                          type="button"
                          disabled={draftPitchSemitones >= PITCH_MAX_SEMITONES}
                          onClick={() =>
                            setDraftPitchSemitones((p) => Math.min(PITCH_MAX_SEMITONES, p + 1))
                          }
                          className="cursor-pointer rounded border border-zinc-700 px-2.5 py-0.5 font-bold text-white disabled:opacity-40"
                        >
                          +1 st
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                    {draftLyrics.lines.map((line) => (
                      <div
                        key={line.index}
                        className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-bold text-white">{line.text}</p>
                          <p className="text-zinc-500">
                            {(line.startMs / 1000).toFixed(2)}s → {(line.endMs / 1000).toFixed(2)}s
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => shiftLineTiming(line.index, -100)}
                            className="cursor-pointer rounded border border-zinc-700 px-2 py-1 hover:bg-zinc-800"
                          >
                            -100ms
                          </button>
                          <button
                            type="button"
                            onClick={() => shiftLineTiming(line.index, 100)}
                            className="cursor-pointer rounded border border-zinc-700 px-2 py-1 hover:bg-zinc-800"
                          >
                            +100ms
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSaveLyrics()}
                      className="cursor-pointer rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-extrabold text-zinc-950 hover:bg-emerald-400"
                    >
                      Salvar Sincronização
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('publish')}
                      className="cursor-pointer rounded-xl border border-zinc-700 bg-zinc-800 px-5 py-2.5 text-xs font-bold text-white"
                    >
                      Avançar para Contrato →
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'publish' && (
            <form onSubmit={(e) => void handlePublishTrack(e)} className="space-y-4">
              {!selectedTrack ? (
                <p className="text-sm text-zinc-400">Selecione uma faixa primeiro.</p>
              ) : (
                <>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold tracking-wider text-zinc-300 uppercase">
                        Divisão de Coautores (Splits = {totalPercentage.toFixed(2)}% /{' '}
                        {Math.round(totalPercentage * 100)} de {BPS_SCALE} bps)
                      </h3>
                      <button
                        type="button"
                        onClick={() =>
                          setSplits((prev) => [...prev, { recipient: '', percentage: 0 }])
                        }
                        className="cursor-pointer rounded border border-zinc-700 px-2.5 py-1 text-xs hover:bg-zinc-800"
                      >
                        + Coautor
                      </button>
                    </div>

                    {splits.map((row, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2">
                        <input
                          type="text"
                          required
                          placeholder="UUID do perfil ou e-mail do coautor"
                          value={row.recipient}
                          onChange={(e) =>
                            setSplits((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, recipient: e.target.value } : item,
                              ),
                            )
                          }
                          className="col-span-8 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white"
                        />
                        <input
                          type="number"
                          min={0.01}
                          max={100}
                          step={0.01}
                          required
                          value={row.percentage}
                          onChange={(e) =>
                            setSplits((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, percentage: Number(e.target.value) }
                                  : item,
                              ),
                            )
                          }
                          className="col-span-3 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={splits.length <= 1}
                          onClick={() =>
                            setSplits((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="col-span-1 cursor-pointer rounded-xl border border-zinc-800 text-xs text-zinc-400 disabled:opacity-30"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-xs text-zinc-300">
                    <p className="font-bold text-amber-300 uppercase">
                      Contrato Digital de Licenciamento (Brasil / Lei 9.610/98)
                    </p>
                    <pre className="whitespace-pre-wrap font-sans text-zinc-400">
                      {contractPreviewText}
                    </pre>
                  </div>

                  <label className="flex items-start gap-2 text-xs text-zinc-300">
                    <input
                      type="checkbox"
                      checked={ecadAffiliated}
                      onChange={(e) => setEcadAffiliated(e.target.checked)}
                    />
                    Sou filiado(a) a alguma associação de gestão coletiva integrante do ECAD (UBC,
                    Abramus, Amar, etc.).
                  </label>

                  <label className="flex items-start gap-2 text-xs text-zinc-200">
                    <input
                      type="checkbox"
                      required
                      checked={oneStopConfirmed}
                      onChange={(e) => setOneStopConfirmed(e.target.checked)}
                    />
                    Confirmo ser titular ou possuir autorização integral (one-stop) da obra, do
                    fonograma e da sincronização da letra para execução nos bares Spotkê.
                  </label>

                  <button
                    type="submit"
                    disabled={publishing || Math.round(totalPercentage * 100) !== BPS_SCALE}
                    className="w-full cursor-pointer rounded-xl bg-emerald-500 py-3 text-sm font-extrabold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-40"
                  >
                    {publishing
                      ? 'Registrando contrato e publicando...'
                      : 'Assinar Contrato e Publicar nos Bares'}
                  </button>

                  {selectedTrack.status === 'published' && (
                    <div className="mt-4 space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 text-xs">
                      <p className="font-bold text-sky-300 uppercase">
                        Kit Vídeo Karaokê Vertical 9:16 (Reels / TikTok)
                      </p>
                      <p className="text-zinc-300">
                        Gera automaticamente MP4 1080×1920 do refrão com instrumental -14 LUFS e
                        letra sincronizada para seus fãs cantarem em dueto.
                      </p>
                      {selectedTrack.verticalVideoStatus === 'ready' ? (
                        <p className="font-bold text-emerald-300">
                          Pronto! Arquivo gerado: <code>{selectedTrack.verticalVideoKey}</code>
                        </p>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleGenerateVerticalKit(selectedTrack.id)}
                          className="cursor-pointer rounded-lg bg-sky-500 px-4 py-2 font-extrabold text-zinc-950 hover:bg-sky-400"
                        >
                          Gerar Kit Vídeo Karaokê 9:16
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
