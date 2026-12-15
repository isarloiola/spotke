'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BPS_SCALE, type LyricsDocument } from '@spotke/shared';
import type { TrackSyncReport } from '@/lib/local-gpu-runner';
import { formatTimecode } from '@/lib/lyrics-editor-utils';
import { ArtistPicker, type ArtistSuggestion } from './ArtistPicker';
import { LyricsSyncStudio } from './LyricsSyncStudio';

interface TrackJobView {
  id: string;
  jobType: string;
  status: string;
  fingerprintProvider?: string;
  errorMessage?: string;
}

interface ProcessingProgressView {
  stage: string;
  percent: number;
  message: string;
  usedGpu?: boolean;
  error?: string | null;
}

interface TrackContractView {
  contractVersion: string;
  contractSha256: string;
  ecadAssociationDeclared: boolean;
  signedAt: string;
}

interface TrackOriginView {
  uploadedBy: string;
  rightsSource: 'artist_owner' | 'bar_repertoire';
  authorizedAt: string;
  notes?: string;
}

interface ComposerTrackView {
  id: string;
  title: string;
  artistDisplay: string;
  composerHandle: string;
  genre: string;
  language?: string;
  rawAudioKey?: string | null;
  sourceUrl?: string | null;
  isOriginal?: boolean;
  socialLinks?: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
  musicalKey?: string;
  detectedMusicalKey?: string | null;
  detectedBpm?: number | null;
  waveformPeaks?: number[] | null;
  alignmentMethod?: string | null;
  syncReport?: TrackSyncReport | null;
  hasRealAudio?: boolean;
  processingProgress?: ProcessingProgressView | null;
  status: string;
  durationMs: number | null;
  lufsIntegrated: number | null;
  truePeakDbtp: number | null;
  verticalVideoKey: string | null;
  verticalVideoStatus: 'idle' | 'queued' | 'ready';
  origin?: TrackOriginView | null;
  lyrics: LyricsDocument | null;
  contract: TrackContractView | null;
  jobs: TrackJobView[];
}

type SupportedAudioMime =
  | 'audio/wav'
  | 'audio/x-wav'
  | 'audio/flac'
  | 'audio/mpeg'
  | 'audio/mp4'
  | 'audio/aac'
  | 'audio/ogg';

function inferAudioContentType(file: File | null): SupportedAudioMime {
  if (!file) return 'audio/wav';
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'flac') return 'audio/flac';
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'aac') return 'audio/aac';
  if (ext === 'ogg') return 'audio/ogg';
  if (ext === 'wav') return 'audio/wav';

  const t = file.type.toLowerCase();
  if (t === 'audio/mp3' || t === 'audio/mpeg') return 'audio/mpeg';
  if (t === 'audio/x-m4a' || t === 'audio/mp4') return 'audio/mp4';
  if (t === 'audio/flac') return 'audio/flac';
  if (t === 'audio/aac') return 'audio/aac';
  if (t === 'audio/ogg') return 'audio/ogg';
  if (t === 'audio/x-wav') return 'audio/x-wav';
  return 'audio/wav';
}

function cleanTitleFromFilename(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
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
  const [uploadLanguage, setUploadLanguage] = useState<'auto' | 'pt-BR' | 'en-US' | 'es-ES'>(
    'auto',
  );
  const [uploadIsOriginal, setUploadIsOriginal] = useState(true);
  const [uploadRightsSource, setUploadRightsSource] = useState<'artist_owner' | 'bar_repertoire'>(
    'artist_owner',
  );
  const [uploadOriginBy, setUploadOriginBy] = useState('Isar Loiola');
  const [uploadOriginNotes, setUploadOriginNotes] = useState('');
  const [draftLyricsInput, setDraftLyricsInput] = useState('');
  const [startingDraftProcess, setStartingDraftProcess] = useState(false);
  const draftLyricsInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [rawLyricsText, setRawLyricsText] = useState('');
  const [hasSeparateInstrumental, setHasSeparateInstrumental] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [instrumentalFile, setInstrumentalFile] = useState<File | null>(null);
  const [localAudioUrl, setLocalAudioUrl] = useState<string | null>(null);
  const [localAudioDurationMs, setLocalAudioDurationMs] = useState<number | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [processingTrackId, setProcessingTrackId] = useState<string | null>(null);

  // Estado do Estúdio de Sincronização e Edição de Metadados
  const [draftLyrics, setDraftLyrics] = useState<LyricsDocument | null>(null);
  const [hasUnsavedLyrics, setHasUnsavedLyrics] = useState(false);
  const [savingLyrics, setSavingLyrics] = useState(false);
  const [showMetadataEditor, setShowMetadataEditor] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editHandle, setEditHandle] = useState('');
  const [editGenre, setEditGenre] = useState('');
  const [editLanguage, setEditLanguage] = useState('auto');
  const [editIsOriginal, setEditIsOriginal] = useState(true);
  const [editSpotifyUrl, setEditSpotifyUrl] = useState('');
  const [editTiktokUrl, setEditTiktokUrl] = useState('');
  const [savingMetadata, setSavingMetadata] = useState(false);
  const prevSelectedTrackIdRef = useRef<string | null>(null);

  // Estado de splits, origem/autorização & contrato digital
  const [splits, setSplits] = useState<SplitRow[]>([
    { recipient: '11111111-1111-4111-8111-111111111111', percentage: 100 },
  ]);
  const [publishRightsSource, setPublishRightsSource] = useState<'artist_owner' | 'bar_repertoire'>(
    'artist_owner',
  );
  const [publishOriginBy, setPublishOriginBy] = useState('Isar Loiola');
  const [publishOriginNotes, setPublishOriginNotes] = useState('');
  const [ecadAffiliated, setEcadAffiliated] = useState(false);
  const [oneStopConfirmed, setOneStopConfirmed] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingTrackId, setDeletingTrackId] = useState<string | null>(null);

  const loadTracks = useCallback(async () => {
    const res = await fetch('/api/v1/tracks', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { tracks: ComposerTrackView[] };
      setTracks(data.tracks);
      const params =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const requestedId = params?.get('trackId');
      if (requestedId && data.tracks.some((t) => t.id === requestedId)) {
        setSelectedId((cur) => cur ?? requestedId);
      } else if (!selectedId && data.tracks[0]) {
        setSelectedId(data.tracks[0].id);
        setDraftLyrics(data.tracks[0].lyrics);
      }
    }
  }, [selectedId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const requestedId = params.get('trackId');
    const step = params.get('step');
    if (requestedId) {
      setSelectedId(requestedId);
    }
    if (step === 'lyrics') {
      setActiveTab('upload');
    }
  }, []);

  useEffect(() => {
    void loadTracks();
  }, [loadTracks]);

  const selectedTrack = useMemo(
    () => tracks.find((t) => t.id === selectedId) ?? null,
    [tracks, selectedId],
  );

  useEffect(() => {
    if (!selectedTrack) {
      prevSelectedTrackIdRef.current = null;
      return;
    }

    const trackChanged = prevSelectedTrackIdRef.current !== selectedTrack.id;
    prevSelectedTrackIdRef.current = selectedTrack.id;

    if (trackChanged || !hasUnsavedLyrics) {
      setDraftLyrics(selectedTrack.lyrics);
      if (trackChanged) {
        setHasUnsavedLyrics(false);
      }
    }

    if (trackChanged || !showMetadataEditor) {
      setEditTitle(selectedTrack.title);
      setEditArtist(selectedTrack.artistDisplay);
      setEditHandle(selectedTrack.composerHandle ?? '');
      setEditGenre(selectedTrack.genre);
      setEditLanguage(selectedTrack.language ?? 'auto');
      setEditIsOriginal(selectedTrack.isOriginal ?? true);
      setEditSpotifyUrl(selectedTrack.socialLinks?.spotify ?? '');
      setEditTiktokUrl(selectedTrack.socialLinks?.tiktok ?? '');
      if (selectedTrack.origin) {
        setPublishRightsSource(selectedTrack.origin.rightsSource);
        setPublishOriginBy(selectedTrack.origin.uploadedBy);
        setPublishOriginNotes(selectedTrack.origin.notes ?? '');
      } else {
        setPublishRightsSource(selectedTrack.isOriginal === false ? 'bar_repertoire' : 'artist_owner');
        setPublishOriginBy(selectedTrack.artistDisplay || 'Isar Loiola');
        setPublishOriginNotes('');
      }
    }

    if (
      trackChanged &&
      selectedTrack.status === 'draft' &&
      selectedTrack.rawAudioKey &&
      !selectedTrack.lyrics
    ) {
      setDraftLyricsInput('');
      setActiveTab('upload');
      setTimeout(() => draftLyricsInputRef.current?.focus(), 60);
    }
  }, [selectedTrack, hasUnsavedLyrics, showMetadataEditor]);

  // Gerencia URL temporária para pré-escuta local na tela de Upload
  useEffect(() => {
    if (!selectedFile) {
      setLocalAudioUrl(null);
      setLocalAudioDurationMs(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setLocalAudioUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  // Polling ao vivo quando a GTX 1050 Ti está processando uma faixa enviada
  useEffect(() => {
    if (!processingTrackId) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await fetch(`/api/v1/tracks/${processingTrackId}`, { cache: 'no-store' });
        if (!res.ok || !active) return;
        const data = (await res.json()) as { track?: ComposerTrackView };
        const updated = data.track;
        if (!updated || !active) return;

        setTracks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));

        if (updated.status === 'ready_for_review' || updated.status === 'published') {
          setProcessingTrackId(null);
          await loadTracks();
          setSelectedId(updated.id);
          setDraftLyrics(updated.lyrics);
          setHasUnsavedLyrics(false);
          setActiveTab('review');
          const isAiAligned =
            updated.alignmentMethod === 'whisper-verified-align' ||
            updated.alignmentMethod === 'whisper-forced-align';
          setFeedback({
            type: 'ok',
            text: `${
              isAiAligned
                ? 'Sincronização automática verificada por IA (Whisper) concluída!'
                : 'Separação concluída na GTX 1050 Ti!'
            } Tom detectado: ${updated.detectedMusicalKey ?? 'Original'} · ${
              updated.detectedBpm ?? '--'
            } BPM.`,
          });
        } else if (updated.status === 'draft' && updated.processingProgress?.stage === 'failed') {
          setProcessingTrackId(null);
          setFeedback({
            type: 'err',
            text: updated.processingProgress.message || 'Erro ao separar áudio na GPU.',
          });
        }
      } catch {
        // Continua polling no próximo ciclo
      }
    };

    const timer = setInterval(() => {
      void poll();
    }, 1200);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [processingTrackId, loadTracks]);

  const handleSelectAudioFile = (file: File | null) => {
    setSelectedFile(file);
    if (file && !title.trim()) {
      setTitle(cleanTitleFromFilename(file.name));
    }
  };

  const handleUploadAndProcess = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setUploading(true);

    try {
      const filename = selectedFile?.name || 'guia-demo.wav';
      const contentType = inferAudioContentType(selectedFile);
      const sizeBytes = selectedFile?.size || 4_200_000;
      const instContentType = instrumentalFile
        ? inferAudioContentType(instrumentalFile)
        : undefined;

      const createRes = await fetch('/api/v1/tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          artistDisplay,
          composerHandle,
          genre,
          language: uploadLanguage,
          isOriginal: uploadIsOriginal,
          rawLyricsText,
          uploadFilename: filename,
          uploadContentType: contentType,
          uploadSizeBytes: sizeBytes,
          hasSeparateInstrumental,
          providedInstrumentalFilename:
            hasSeparateInstrumental && instrumentalFile ? instrumentalFile.name : undefined,
          providedInstrumentalContentType:
            hasSeparateInstrumental && instrumentalFile ? instContentType : undefined,
          origin: {
            uploadedBy: uploadOriginBy.trim() || artistDisplay.trim() || 'Estúdio Local',
            rightsSource: uploadRightsSource,
            authorizedAt: new Date().toISOString(),
            notes: uploadOriginNotes.trim() || undefined,
          },
        }),
      });

      const created = (await createRes.json()) as {
        track?: ComposerTrackView;
        upload?: { uploadUrl: string };
        instrumentalUpload?: { uploadUrl: string } | null;
        error?: { message?: string };
      };

      if (!createRes.ok || !created.track || !created.upload) {
        setFeedback({
          type: 'err',
          text: created.error?.message ?? 'Não foi possível criar o rascunho.',
        });
        return;
      }

      // Envia arquivo principal para disco/R2
      const filePayload = selectedFile ?? new Blob(['RIFF-demo'], { type: contentType });
      await fetch(created.upload.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: filePayload,
      });

      if (hasSeparateInstrumental && instrumentalFile && created.instrumentalUpload) {
        await fetch(created.instrumentalUpload.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': instContentType ?? 'audio/wav' },
          body: instrumentalFile,
        });
      }

      // Dispara pipeline real na GTX 1050 Ti (ou simulador caso não haja arquivo/GPU)
      const procRes = await fetch(`/api/v1/tracks/${created.track.id}/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const procData = (await procRes.json()) as {
        track?: ComposerTrackView;
        target?: string;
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
      setTitle('');
      setRawLyricsText('');
      setSelectedFile(null);
      setInstrumentalFile(null);

      if (procData.track.status === 'processing') {
        setProcessingTrackId(procData.track.id);
        setFeedback({
          type: 'ok',
          text: `Música "${procData.track.title}" enviada! Separando voz e instrumental na GTX 1050 Ti...`,
        });
      } else {
        setActiveTab('review');
        setFeedback({
          type: 'ok',
          text: `Música "${procData.track.title}" pronta para sincronizar!`,
        });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Falha de comunicação ao enviar música.' });
    } finally {
      setUploading(false);
    }
  };

  const handleSaveLyrics = async () => {
    if (!selectedTrack || !draftLyrics) return;
    setFeedback(null);
    setSavingLyrics(true);
    try {
      const res = await fetch(`/api/v1/tracks/${selectedTrack.id}/lyrics`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lyrics: draftLyrics }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error?.message ?? 'Erro ao salvar timestamps.' });
        return;
      }
      await loadTracks();
      setHasUnsavedLyrics(false);
      setFeedback({ type: 'ok', text: 'Sincronização da letra salva com sucesso!' });
    } finally {
      setSavingLyrics(false);
    }
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTrack) return;
    setFeedback(null);
    setSavingMetadata(true);
    try {
      const res = await fetch(`/api/v1/tracks/${encodeURIComponent(selectedTrack.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle.trim(),
          artistDisplay: editArtist.trim(),
          composerHandle: editHandle.trim(),
          genre: editGenre.trim(),
          language: editLanguage,
          isOriginal: editIsOriginal,
          spotifyUrl: editSpotifyUrl.trim() || null,
          tiktokUrl: editTiktokUrl.trim() || null,
        }),
      });
      const data = (await res.json()) as {
        track?: ComposerTrackView;
        error?: { message?: string };
      };
      if (!res.ok || !data.track) {
        setFeedback({
          type: 'err',
          text: data.error?.message ?? 'Erro ao atualizar dados da música.',
        });
        return;
      }

      setTracks((prev) => prev.map((t) => (t.id === data.track!.id ? data.track! : t)));
      setShowMetadataEditor(false);
      setFeedback({
        type: 'ok',
        text: `Dados atualizados! "${data.track.title}" — ${data.track.artistDisplay} (${data.track.composerHandle || 'sem @'}) salvo sem perder sua sincronização.`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Falha de comunicação ao salvar dados da música.' });
    } finally {
      setSavingMetadata(false);
    }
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
          origin: {
            uploadedBy:
              publishOriginBy.trim() || selectedTrack.artistDisplay || 'Estúdio Local',
            rightsSource: publishRightsSource,
            authorizedAt: selectedTrack.origin?.authorizedAt ?? new Date().toISOString(),
            notes: publishOriginNotes.trim() || undefined,
          },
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

  const handleRealignTrack = async (trackId: string) => {
    setFeedback(null);
    try {
      const lyricsText = draftLyrics?.lines
        .map((l) => l.text.trim())
        .filter(Boolean)
        .join('\n');
      const res = await fetch(`/api/v1/tracks/${encodeURIComponent(trackId)}/realign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(lyricsText ? { lyricsText } : {}),
      });
      const data = (await res.json()) as {
        track?: ComposerTrackView;
        error?: { message?: string };
      };
      if (!res.ok || !data.track) {
        setFeedback({
          type: 'err',
          text: data.error?.message ?? 'Não foi possível iniciar a re-sincronização por IA.',
        });
        return;
      }

      setProcessingTrackId(data.track.id);
      await loadTracks();
      setFeedback({
        type: 'ok',
        text: 'Sincronizando letra e voz automaticamente na GTX 1050 Ti (Whisper small)...',
      });
    } catch {
      setFeedback({ type: 'err', text: 'Falha de comunicação ao iniciar re-sincronização.' });
    }
  };

  const handleProcessImportedDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTrack) return;
    setFeedback(null);
    setStartingDraftProcess(true);
    try {
      const res = await fetch(
        `/api/v1/tracks/${encodeURIComponent(selectedTrack.id)}/process`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rawLyricsText: draftLyricsInput,
            title: editTitle.trim() || selectedTrack.title,
            artistDisplay: editArtist.trim() || selectedTrack.artistDisplay,
            composerHandle: editHandle.trim(),
            genre: editGenre.trim() || selectedTrack.genre,
            language: editLanguage,
            isOriginal: editIsOriginal,
            spotifyUrl: editSpotifyUrl.trim() || null,
            tiktokUrl: editTiktokUrl.trim() || null,
          }),
        },
      );
      const data = (await res.json()) as {
        track?: ComposerTrackView;
        error?: { message?: string };
      };
      if (!res.ok || !data.track) {
        setFeedback({
          type: 'err',
          text: data.error?.message ?? 'Erro ao iniciar processamento na GPU.',
        });
        return;
      }
      await loadTracks();
      setSelectedId(data.track.id);
      if (data.track.status === 'processing') {
        setProcessingTrackId(data.track.id);
        setFeedback({
          type: 'ok',
          text: `Separando voz x instrumental e sincronizando "${data.track.title}" na GTX 1050 Ti...`,
        });
      } else {
        setActiveTab('review');
      }
    } catch {
      setFeedback({ type: 'err', text: 'Falha de comunicação ao enviar letra para a IA.' });
    } finally {
      setStartingDraftProcess(false);
    }
  };

  const handleDeleteTrack = async (track: ComposerTrackView) => {
    setFeedback(null);
    setDeletingTrackId(track.id);
    try {
      const res = await fetch(`/api/v1/tracks/${encodeURIComponent(track.id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: data.error?.message ?? 'Não foi possível excluir a música.',
        });
        return;
      }

      setConfirmDeleteId(null);
      if (processingTrackId === track.id) {
        setProcessingTrackId(null);
      }

      const remaining = tracks.filter((t) => t.id !== track.id);
      setTracks(remaining);
      if (selectedId === track.id) {
        const nextTrack = remaining[0] ?? null;
        setSelectedId(nextTrack?.id ?? null);
        setDraftLyrics(nextTrack?.lyrics ?? null);
        if (!nextTrack) {
          setActiveTab('upload');
        }
      }

      await loadTracks();
      setFeedback({
        type: 'ok',
        text: `Música "${track.title}" excluída com sucesso.`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Falha de comunicação ao excluir música.' });
    } finally {
      setDeletingTrackId(null);
    }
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
            href="/pacotes"
            className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-300 hover:bg-amber-500/25"
          >
            Exportar .spotke →
          </Link>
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
          role={feedback.type === 'err' ? 'alert' : 'status'}
          aria-live="polite"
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
                <div
                  key={track.id}
                  className={`rounded-2xl border p-4 transition ${
                    isSelected
                      ? 'border-sky-500 bg-sky-500/10'
                      : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(track.id);
                      if (track.status === 'draft' && track.rawAudioKey && !track.lyrics) {
                        setActiveTab('upload');
                      } else if (activeTab === 'upload') {
                        setActiveTab('review');
                      }
                    }}
                    className="w-full cursor-pointer text-left"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-extrabold text-white">{track.title}</p>
                      <span className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold ${badge.color}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">
                      {track.artistDisplay} · {track.genre}
                      {track.detectedMusicalKey ? ` · ${track.detectedMusicalKey}` : ''}
                      {track.detectedBpm ? ` · ${track.detectedBpm} BPM` : ''}
                    </p>
                    {track.status === 'processing' && track.processingProgress && (
                      <div className="mt-2 space-y-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                          <div
                            className="h-full bg-sky-400 transition-all duration-500"
                            style={{ width: `${track.processingProgress.percent}%` }}
                          />
                        </div>
                        <p className="text-[10px] text-sky-300">
                          {track.processingProgress.percent}% — {track.processingProgress.message}
                        </p>
                      </div>
                    )}
                    {track.lufsIntegrated !== null && (
                      <p className="mt-1 text-[11px] text-zinc-500">
                        {track.hasRealAudio ? 'Áudio Real GPU · ' : ''}
                        {track.lufsIntegrated} LUFS / {track.truePeakDbtp} dBTP
                      </p>
                    )}
                  </button>

                  <div className="mt-3 flex items-center justify-end gap-2 border-t border-zinc-800/80 pt-2">
                    {confirmDeleteId === track.id ? (
                      <>
                        <button
                          type="button"
                          disabled={deletingTrackId === track.id}
                          onClick={() => void handleDeleteTrack(track)}
                          className="cursor-pointer rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-extrabold text-white transition hover:bg-rose-400 disabled:opacity-50"
                        >
                          {deletingTrackId === track.id ? 'Excluindo...' : 'Confirmar exclusão'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingTrackId === track.id}
                          onClick={() => setConfirmDeleteId(null)}
                          className="cursor-pointer rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] font-bold text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(track.id)}
                        className="cursor-pointer text-[11px] font-bold text-rose-400 hover:text-rose-300"
                      >
                        Excluir
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Área principal */}
        <section className="space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-4">
            <div className="flex gap-2">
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
                2. Estúdio de Sincronização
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

            {selectedTrack && activeTab !== 'upload' && (
              <button
                type="button"
                onClick={() => setShowMetadataEditor((v) => !v)}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  showMetadataEditor
                    ? 'border-amber-500 bg-amber-500/20 text-amber-200'
                    : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-amber-500/60'
                }`}
              >
                {showMetadataEditor ? 'Fechar edição de artista' : 'Editar artista / dados'}
              </button>
            )}
          </div>

          {selectedTrack && activeTab !== 'upload' && showMetadataEditor && (
            <form
              onSubmit={(e) => void handleSaveMetadata(e)}
              className="space-y-3 rounded-2xl border border-amber-500/30 bg-zinc-950/90 p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-extrabold text-amber-300 uppercase">
                  Editar Dados da Música &amp; Artista (sem perder a sincronização)
                </p>
                <span className="text-[11px] text-zinc-400">
                  Salvar aqui também guarda o artista na base do Spotkê.
                </span>
              </div>

              <ArtistPicker
                compact
                query={editArtist}
                onSelectArtist={(artist: ArtistSuggestion) => {
                  setEditArtist(artist.name);
                  if (artist.instagramHandle) setEditHandle(artist.instagramHandle);
                  if (artist.spotifyUrl) setEditSpotifyUrl(artist.spotifyUrl);
                  if (artist.tiktokUrl) setEditTiktokUrl(artist.tiktokUrl);
                  if (artist.genre) setEditGenre(artist.genre);
                  setEditIsOriginal(artist.isOriginal);
                }}
              />

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-zinc-400">Título da música *</span>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-zinc-400">Nome do artista *</span>
                  <input
                    type="text"
                    required
                    value={editArtist}
                    onChange={(e) => setEditArtist(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-zinc-400">@Instagram oficial</span>
                  <input
                    type="text"
                    placeholder="@moradaoficial"
                    value={editHandle}
                    onChange={(e) => setEditHandle(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-zinc-400">Gênero musical *</span>
                  <input
                    type="text"
                    required
                    value={editGenre}
                    onChange={(e) => setEditGenre(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-zinc-400">Idioma da música (Whisper)</span>
                  <select
                    value={editLanguage}
                    onChange={(e) => setEditLanguage(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  >
                    <option value="auto">Automático (PT / EN / ES)</option>
                    <option value="pt-BR">Português (PT-BR)</option>
                    <option value="en-US">Inglês (EN)</option>
                    <option value="es-ES">Espanhol (ES)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-zinc-400">Link Spotify (opcional)</span>
                  <input
                    type="text"
                    placeholder="https://open.spotify.com/artist/..."
                    value={editSpotifyUrl}
                    onChange={(e) => setEditSpotifyUrl(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-zinc-400">Link TikTok (opcional)</span>
                  <input
                    type="text"
                    placeholder="https://tiktok.com/@..."
                    value={editTiktokUrl}
                    onChange={(e) => setEditTiktokUrl(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={editIsOriginal}
                    onChange={(e) => setEditIsOriginal(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Música autoral (desmarque se for artista famoso / acervo externo)
                </label>
                <button
                  type="submit"
                  disabled={savingMetadata}
                  className="cursor-pointer rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {savingMetadata ? 'Salvando...' : 'Salvar dados da música'}
                </button>
              </div>
            </form>
          )}

          {activeTab === 'upload' && (
            <div className="space-y-4">
              {/* Painel ao vivo quando a GTX 1050 Ti estiver processando */}
              {processingTrackId &&
                (() => {
                  const procTrack = tracks.find((t) => t.id === processingTrackId);
                  const prog = procTrack?.processingProgress;
                  if (!procTrack || procTrack.status !== 'processing') return null;
                  return (
                    <div className="space-y-2 rounded-2xl border border-sky-500/40 bg-sky-500/10 p-4">
                      <div className="flex items-center justify-between text-xs font-bold text-sky-200">
                        <span>Processando &ldquo;{procTrack.title}&rdquo; na GTX 1050 Ti</span>
                        <span>{prog?.percent ?? 5}%</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                        <div
                          className="h-full bg-sky-400 transition-all duration-500"
                          style={{ width: `${prog?.percent ?? 5}%` }}
                        />
                      </div>
                      <p className="text-xs text-sky-300">
                        {prog?.message ?? 'Preparando separação de voz e instrumental...'}
                      </p>
                    </div>
                  );
                })()}

              {/* Rascunho de áudio local aguardando letra + IA */}
              {selectedTrack &&
                selectedTrack.status === 'draft' &&
                selectedTrack.rawAudioKey &&
                !selectedTrack.lyrics && (
                  <form
                    onSubmit={(e) => void handleProcessImportedDraft(e)}
                    className="space-y-4 rounded-2xl border border-emerald-500/40 bg-emerald-500/5 p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold tracking-widest text-emerald-400 uppercase">
                          Áudio MP3 Pronto · Passo 2 de 2
                        </span>
                        <h3 className="text-lg font-black text-white">
                          Cole a letra de &ldquo;{selectedTrack.title}&rdquo; e inicie a IA
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedId(null)}
                        className="cursor-pointer rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                      >
                        Enviar outro arquivo
                      </button>
                    </div>

                    <audio
                      controls
                      src={`/api/v1/tracks/${encodeURIComponent(selectedTrack.id)}/media?stem=original`}
                      className="h-10 w-full"
                    />

                    <ArtistPicker
                      compact
                      query={editArtist}
                      onSelectArtist={(artist: ArtistSuggestion) => {
                        setEditArtist(artist.name);
                        if (artist.instagramHandle) setEditHandle(artist.instagramHandle);
                        if (artist.spotifyUrl) setEditSpotifyUrl(artist.spotifyUrl);
                        if (artist.tiktokUrl) setEditTiktokUrl(artist.tiktokUrl);
                        if (artist.genre) setEditGenre(artist.genre);
                        setEditIsOriginal(artist.isOriginal);
                      }}
                    />

                    <div className="grid gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        placeholder="Título da música *"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Nome artístico *"
                        value={editArtist}
                        onChange={(e) => setEditArtist(e.target.value)}
                        className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                      />
                      <input
                        type="text"
                        placeholder="@Instagram"
                        value={editHandle}
                        onChange={(e) => setEditHandle(e.target.value)}
                        className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          placeholder="Gênero *"
                          value={editGenre}
                          onChange={(e) => setEditGenre(e.target.value)}
                          className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                        />
                        <select
                          value={editLanguage}
                          onChange={(e) => setEditLanguage(e.target.value)}
                          className="rounded-xl border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs font-bold text-white"
                        >
                          <option value="auto">Idioma: Auto</option>
                          <option value="pt-BR">Português</option>
                          <option value="en-US">Inglês (EN)</option>
                          <option value="es-ES">Espanhol</option>
                        </select>
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        checked={editIsOriginal}
                        onChange={(e) => setEditIsOriginal(e.target.checked)}
                        className="accent-amber-500"
                      />
                      Música autoral do compositor (desmarque para artista famoso / acervo externo)
                    </label>

                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-300">
                        Letra completa (um verso por linha — suporta Português, Inglês e Espanhol) *
                      </label>
                      <textarea
                        ref={draftLyricsInputRef}
                        required
                        rows={8}
                        placeholder={
                          'Cole aqui a letra completa da música...\nEx.: Don\'t stop believin\'\nHold on to that feelin\''
                        }
                        value={draftLyricsInput}
                        onChange={(e) => setDraftLyricsInput(e.target.value)}
                        className="w-full rounded-xl border border-emerald-500/40 bg-zinc-950 p-3 text-sm text-white"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={startingDraftProcess}
                      className="w-full cursor-pointer rounded-xl bg-emerald-500 py-3 text-sm font-extrabold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
                    >
                      {startingDraftProcess
                        ? 'Iniciando GTX 1050 Ti...'
                        : 'Separar Voz x Instrumental e Sincronizar com IA (GTX 1050 Ti)'}
                    </button>
                  </form>
                )}

              {(!selectedTrack || selectedTrack.status !== 'draft' || Boolean(selectedTrack.lyrics)) && (
                <>
                  <form onSubmit={(e) => void handleUploadAndProcess(e)} className="space-y-4">
                {/* Dropzone de arquivo */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    const file = e.dataTransfer.files?.[0] ?? null;
                    if (file) handleSelectAudioFile(file);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-5 text-center transition ${
                    isDraggingFile
                      ? 'border-sky-400 bg-sky-500/15'
                      : 'border-zinc-700 bg-zinc-950/70'
                  }`}
                >
                  <label className="block cursor-pointer space-y-2">
                    <span className="inline-block rounded-full bg-sky-500/20 px-3 py-1 text-[11px] font-bold text-sky-300">
                      MP3, WAV, FLAC, M4A ou OGG (até 150 MB)
                    </span>
                    <p className="text-sm font-bold text-white">
                      {selectedFile
                        ? selectedFile.name
                        : 'Arraste a música aqui ou clique para escolher'}
                    </p>
                    {selectedFile && (
                      <p className="text-xs text-zinc-400">
                        {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                        {localAudioDurationMs
                          ? ` · Duração real: ${formatTimecode(localAudioDurationMs)}`
                          : ''}
                      </p>
                    )}
                    <input
                      type="file"
                      accept="audio/*"
                      onChange={(e) => handleSelectAudioFile(e.target.files?.[0] ?? null)}
                      className="sr-only"
                    />
                  </label>

                  {localAudioUrl && (
                    <div className="mt-3">
                      <audio
                        controls
                        src={localAudioUrl}
                        onLoadedMetadata={(e) => {
                          const sec = e.currentTarget.duration;
                          if (Number.isFinite(sec) && sec > 0) {
                            setLocalAudioDurationMs(Math.round(sec * 1000));
                          }
                        }}
                        className="mx-auto h-9 w-full max-w-md"
                      />
                    </div>
                  )}
                </div>

                <ArtistPicker
                  query={artistDisplay}
                  onSelectArtist={(artist: ArtistSuggestion) => {
                    setArtistDisplay(artist.name);
                    if (artist.instagramHandle) setComposerHandle(artist.instagramHandle);
                    if (artist.genre) setGenre(artist.genre);
                    setUploadIsOriginal(artist.isOriginal);
                  }}
                />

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
                  <select
                    value={uploadLanguage}
                    onChange={(e) =>
                      setUploadLanguage(
                        e.target.value as 'auto' | 'pt-BR' | 'en-US' | 'es-ES',
                      )
                    }
                    className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-white sm:col-span-2"
                  >
                    <option value="auto">Idioma da música: Detectar automaticamente (PT / EN / ES)</option>
                    <option value="pt-BR">Idioma: Português (PT-BR)</option>
                    <option value="en-US">Idioma: Inglês (EN)</option>
                    <option value="es-ES">Idioma: Espanhol (ES)</option>
                  </select>
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={uploadIsOriginal}
                    onChange={(e) => setUploadIsOriginal(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Música autoral do compositor (desmarque se for repertório autorizado do bar)
                </label>

                <div className="grid gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-zinc-400">
                      Origem / Autorização (obrigatório para exportar .spotke) *
                    </label>
                    <select
                      value={uploadRightsSource}
                      onChange={(e) =>
                        setUploadRightsSource(
                          e.target.value as 'artist_owner' | 'bar_repertoire',
                        )
                      }
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs font-semibold text-white"
                    >
                      <option value="artist_owner">Artista dono da obra (Autoral)</option>
                      <option value="bar_repertoire">Repertório autorizado do bar</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-zinc-400">
                      Quem enviou / Responsável *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Nome de quem enviou"
                      value={uploadOriginBy}
                      onChange={(e) => setUploadOriginBy(e.target.value)}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs text-white"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Observação / Nº do termo ou observação (opcional)"
                    value={uploadOriginNotes}
                    onChange={(e) => setUploadOriginNotes(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs text-white sm:col-span-2"
                  />
                </div>

                <p className="text-[11px] text-zinc-400">
                  Tom e BPM serão identificados automaticamente a partir do áudio real após o envio.
                </p>

                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={hasSeparateInstrumental}
                    onChange={(e) => setHasSeparateInstrumental(e.target.checked)}
                  />
                  Já possuo o playback instrumental separado (pular separação na GPU)
                </label>

                {hasSeparateInstrumental && (
                  <div>
                    <label className="mb-1 block text-xs font-bold text-zinc-400">
                      Arquivo do playback instrumental pronto *
                    </label>
                    <input
                      type="file"
                      accept="audio/*"
                      required
                      onChange={(e) => setInstrumentalFile(e.target.files?.[0] ?? null)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-bold text-zinc-400">
                    Letra completa (um verso por linha; linhas vazias separam blocos) *
                  </label>
                  <textarea
                    required
                    rows={7}
                    placeholder={
                      'Hoje a mesa do bar vai ouvir minha voz\nRefrão: Canta comigo até o sol nascer'
                    }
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
                    ? 'Enviando arquivo e iniciando GTX 1050 Ti...'
                    : 'Enviar Música e Separar Voz x Instrumental'}
                </button>
              </form>
                </>
              )}
            </div>
          )}

          {activeTab === 'review' && (
            <div className="space-y-4">
              {selectedTrack?.status === 'processing' ? (
                <div className="space-y-3 rounded-2xl border border-sky-500/40 bg-sky-500/10 p-6 text-center">
                  <p className="text-sm font-extrabold text-sky-200">
                    Separando voz e instrumental na GTX 1050 Ti...
                  </p>
                  <div className="mx-auto h-2 w-full max-w-md overflow-hidden rounded-full bg-zinc-900">
                    <div
                      className="h-full bg-sky-400 transition-all duration-500"
                      style={{ width: `${selectedTrack.processingProgress?.percent ?? 10}%` }}
                    />
                  </div>
                  <p className="text-xs text-sky-300">
                    {selectedTrack.processingProgress?.message ??
                      'Aguarde — o Estúdio abrirá automaticamente quando concluir.'}
                  </p>
                </div>
              ) : !selectedTrack || !draftLyrics ? (
                <p className="text-sm text-zinc-400">
                  Selecione uma música já processada ao lado ou envie uma nova faixa.
                </p>
              ) : (
                <LyricsSyncStudio
                  trackId={selectedTrack.id}
                  hasRealAudio={Boolean(selectedTrack.hasRealAudio)}
                  detectedMusicalKey={
                    selectedTrack.detectedMusicalKey ?? selectedTrack.musicalKey
                  }
                  detectedBpm={selectedTrack.detectedBpm}
                  lufsIntegrated={selectedTrack.lufsIntegrated}
                  waveformPeaks={selectedTrack.waveformPeaks}
                  alignmentMethod={selectedTrack.alignmentMethod}
                  syncReport={selectedTrack.syncReport}
                  lyrics={draftLyrics}
                  onChange={(next) => {
                    setDraftLyrics(next);
                    setHasUnsavedLyrics(true);
                  }}
                  onSave={handleSaveLyrics}
                  onRealignAi={() => handleRealignTrack(selectedTrack.id)}
                  realigning={processingTrackId === selectedTrack.id}
                  hasUnsavedChanges={hasUnsavedLyrics}
                  onNextStep={() => setActiveTab('publish')}
                  saving={savingLyrics}
                />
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

                  <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-xs">
                    <p className="font-bold text-sky-300 uppercase">
                      Origem e Autorização para Pacote .spotke
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <select
                        value={publishRightsSource}
                        onChange={(e) =>
                          setPublishRightsSource(
                            e.target.value as 'artist_owner' | 'bar_repertoire',
                          )
                        }
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-white"
                      >
                        <option value="artist_owner">Artista dono da obra (Autoral)</option>
                        <option value="bar_repertoire">Repertório autorizado do bar</option>
                      </select>
                      <input
                        type="text"
                        required
                        placeholder="Quem enviou / titular responsável *"
                        value={publishOriginBy}
                        onChange={(e) => setPublishOriginBy(e.target.value)}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
                      />
                      <input
                        type="text"
                        placeholder="Observação / referência de autorização (opcional)"
                        value={publishOriginNotes}
                        onChange={(e) => setPublishOriginNotes(e.target.value)}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white sm:col-span-2"
                      />
                    </div>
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
