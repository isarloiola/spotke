'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BPS_SCALE, type LyricsDocument } from '@spotke/shared';
import type { TrackSyncReport } from '@/lib/local-gpu-runner';
import { DEFAULT_ADMIN_PROFILE } from '@/lib/admin-profile';
import type { LyricsSearchCandidate } from '@/lib/lyrics-lookup';
import { formatTimecode } from '@/lib/lyrics-editor-utils';
import { ArtistPicker, type ArtistSuggestion } from './ArtistPicker';
import { LyricsSyncStudio } from './LyricsSyncStudio';
import { YouTubeBatchImporter } from './YouTubeBatchImporter';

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

interface ArtistCreditView {
  name: string;
  instagramHandle?: string;
  spotifyUrl?: string;
  tiktokUrl?: string;
  pictureUrl?: string;
}

interface ComposerTrackView {
  id: string;
  title: string;
  artistDisplay: string;
  artists?: ArtistCreditView[];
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

const QUICK_GENRES = [
  'Pop',
  'Rap / Trap',
  'Rock',
  'Sertanejo',
  'Pagode / Samba',
  'MPB',
  'Gospel / Worship',
  'Eletrônica',
  'Funk',
] as const;

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Detectar automaticamente (PT / EN / ES)' },
  { value: 'pt-BR', label: 'Português (PT-BR)' },
  { value: 'en-US', label: 'Inglês (EN)' },
  { value: 'es-ES', label: 'Espanhol (ES)' },
  { value: 'en+es', label: 'Bilíngue — Inglês + Espanhol (EN + ES)' },
  { value: 'pt+en', label: 'Bilíngue — Português + Inglês (PT + EN)' },
  { value: 'pt+es', label: 'Bilíngue — Português + Espanhol (PT + ES)' },
  { value: 'multi', label: 'Multilíngue (2+ idiomas misturados)' },
] as const;

function formatArtistsDisplayLocal(artists: readonly ArtistCreditView[]): string {
  const names = artists.map((a) => a.name.trim()).filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

function appendArtistCredit(
  current: readonly ArtistCreditView[],
  candidate: ArtistCreditView,
): ArtistCreditView[] {
  const cleanName = candidate.name.trim();
  if (!cleanName) return [...current];
  const key = cleanName.toLowerCase();
  if (current.some((item) => item.name.trim().toLowerCase() === key)) {
    return [...current];
  }
  return [
    ...current,
    {
      name: cleanName,
      instagramHandle: candidate.instagramHandle?.trim() || undefined,
      spotifyUrl: candidate.spotifyUrl?.trim() || undefined,
      tiktokUrl: candidate.tiktokUrl?.trim() || undefined,
      pictureUrl: candidate.pictureUrl?.trim() || undefined,
    },
  ];
}

function SelectedArtistsChips({
  artists,
  onRemove,
}: {
  artists: readonly ArtistCreditView[];
  onRemove: (index: number) => void;
}) {
  if (artists.length === 0) return null;
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap gap-2">
        {artists.map((artist, idx) => (
          <div
            key={`${artist.name}-${idx}`}
            className="inline-flex items-center gap-2 rounded-full border border-sky-500/40 bg-sky-500/10 py-1 pr-2 pl-1.5 text-xs"
          >
            {artist.pictureUrl ? (
              <img
                src={artist.pictureUrl}
                alt={artist.name}
                className="h-5 w-5 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500/20 text-[10px] font-black text-sky-200">
                {artist.name.slice(0, 2).toUpperCase()}
              </span>
            )}
            <span className="font-bold text-white">{artist.name}</span>
            {artist.instagramHandle && (
              <span className="text-[11px] text-sky-300">{artist.instagramHandle}</span>
            )}
            <button
              type="button"
              onClick={() => onRemove(idx)}
              aria-label={`Remover artista ${artist.name}`}
              className="cursor-pointer rounded-full px-1.5 text-xs font-bold text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              ×
            </button>
          </div>
        ))}
      </div>
      {artists.length >= 2 && (
        <p className="text-[11px] text-emerald-300">
          Exibição no cardápio: <strong>{formatArtistsDisplayLocal(artists)}</strong>
        </p>
      )}
    </div>
  );
}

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

function parseAudioFilename(name: string): { artist: string | null; title: string } {
  const cleaned = name
    .replace(/\.[^.]+$/, '')
    .replace(/downloaded[_\s-]+by[_\s-]+.+$/i, '')
    .replace(
      /[[(]?(?:clipe\s+oficial|official\s+music\s+video|official\s+video|official\s+audio|lyric\s+video|audio\s+oficial)[\])]?/gi,
      ' ',
    )
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const dashMatch = /^(.+?)\s+[-–—]\s+(.+)$/.exec(cleaned);
  if (dashMatch && dashMatch[1] && dashMatch[2]) {
    return {
      artist: dashMatch[1].trim(),
      title: dashMatch[2].trim(),
    };
  }

  return {
    artist: null,
    title: cleaned.replace(/[-–—]+/g, ' ').replace(/\s+/g, ' ').trim(),
  };
}

interface SplitRow {
  recipient: string;
  percentage: number;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  draft: { label: 'Rascunho', color: 'bg-zinc-800 text-zinc-300 border border-zinc-700' },
  processing: {
    label: 'Processando IA',
    color: 'bg-sky-500/20 text-sky-300 border border-sky-500/30',
  },
  blocked_copyright: {
    label: 'Bloqueada — Copyright',
    color: 'bg-rose-500/20 text-rose-300 border border-rose-500/30',
  },
  ready_for_review: {
    label: 'Pronta para Revisão',
    color: 'bg-amber-500/15 text-amber-300 border border-amber-500/30',
  },
  published: {
    label: 'Publicada nos Bares',
    color: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
  },
  archived: { label: 'Arquivada', color: 'bg-zinc-800 text-zinc-400 border border-zinc-700' },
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
  const [catalogFilter, setCatalogFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'upload' | 'review' | 'publish'>('upload');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Estado do formulário de Upload (sem pré-carregamentos fictícios)
  const [title, setTitle] = useState('');
  const [artistDisplay, setArtistDisplay] = useState('');
  const [uploadArtists, setUploadArtists] = useState<ArtistCreditView[]>([]);
  const [composerHandle, setComposerHandle] = useState('');
  const [genre, setGenre] = useState('');
  const [uploadLanguage, setUploadLanguage] = useState<string>('auto');
  const [uploadSpotifyUrl, setUploadSpotifyUrl] = useState('');
  const [uploadTiktokUrl, setUploadTiktokUrl] = useState('');
  const [uploadArtistPicture, setUploadArtistPicture] = useState('');
  const [uploadIsOriginal, setUploadIsOriginal] = useState(true);
  const [uploadRightsSource, setUploadRightsSource] = useState<'artist_owner' | 'bar_repertoire'>(
    'artist_owner',
  );
  const [uploadOriginBy, setUploadOriginBy] = useState<string>(DEFAULT_ADMIN_PROFILE.handle);
  const [uploadOriginNotes, setUploadOriginNotes] = useState('');
  const [draftLyricsInput, setDraftLyricsInput] = useState('');
  const [startingDraftProcess, setStartingDraftProcess] = useState(false);
  const draftLyricsInputRef = useRef<HTMLTextAreaElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const hasInitializedSelectionRef = useRef(false);
  const [rawLyricsText, setRawLyricsText] = useState('');
  const [searchingLyrics, setSearchingLyrics] = useState(false);
  const [lyricsCandidates, setLyricsCandidates] = useState<LyricsSearchCandidate[]>([]);
  const [selectedLyricsCandidateId, setSelectedLyricsCandidateId] = useState<string | null>(null);
  const [lyricsLookupNote, setLyricsLookupNote] = useState<string | null>(null);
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
  const [editArtists, setEditArtists] = useState<ArtistCreditView[]>([]);
  const [editHandle, setEditHandle] = useState('');
  const [editGenre, setEditGenre] = useState('');
  const [editLanguage, setEditLanguage] = useState('auto');
  const [editIsOriginal, setEditIsOriginal] = useState(true);
  const [editSpotifyUrl, setEditSpotifyUrl] = useState('');
  const [editTiktokUrl, setEditTiktokUrl] = useState('');
  const [editArtistPicture, setEditArtistPicture] = useState('');
  const [savingMetadata, setSavingMetadata] = useState(false);
  const prevSelectedTrackIdRef = useRef<string | null>(null);

  // Estado de splits, origem/autorização & contrato digital
  const [splits, setSplits] = useState<SplitRow[]>([
    { recipient: `${DEFAULT_ADMIN_PROFILE.handle}@spotke.local`, percentage: 100 },
  ]);
  const [publishRightsSource, setPublishRightsSource] = useState<'artist_owner' | 'bar_repertoire'>(
    'artist_owner',
  );
  const [publishOriginBy, setPublishOriginBy] = useState<string>(DEFAULT_ADMIN_PROFILE.handle);
  const [publishOriginNotes, setPublishOriginNotes] = useState('');
  const [ecadAffiliated, setEcadAffiliated] = useState(false);
  const [oneStopConfirmed, setOneStopConfirmed] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [quickPublishingId, setQuickPublishingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingTrackId, setDeletingTrackId] = useState<string | null>(null);

  const loadTracks = useCallback(async () => {
    const res = await fetch('/api/v1/tracks', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { tracks: ComposerTrackView[] };
      setTracks(data.tracks);

      if (!hasInitializedSelectionRef.current) {
        hasInitializedSelectionRef.current = true;
        const params =
          typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
        const requestedId = params?.get('trackId');
        const step = params?.get('step');

        if (requestedId && data.tracks.some((t) => t.id === requestedId)) {
          const target = data.tracks.find((t) => t.id === requestedId)!;
          setSelectedId(target.id);
          setDraftLyrics(target.lyrics);
          if (step === 'lyrics' || (target.status === 'draft' && target.rawAudioKey && !target.lyrics)) {
            setActiveTab('upload');
          } else {
            setActiveTab('review');
          }
        } else if (data.tracks[0]) {
          const first = data.tracks[0];
          setSelectedId(first.id);
          setDraftLyrics(first.lyrics);
          if (first.status !== 'draft' || first.lyrics) {
            setActiveTab('review');
          } else {
            setActiveTab('upload');
          }
        } else {
          setActiveTab('upload');
        }
      }
    }
  }, []);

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

  const filteredTracks = useMemo(() => {
    const q = catalogFilter.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artistDisplay.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q),
    );
  }, [tracks, catalogFilter]);

  const rawLyricsLineCount = useMemo(
    () =>
      rawLyricsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean).length,
    [rawLyricsText],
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
        setLyricsCandidates([]);
        setSelectedLyricsCandidateId(null);
        setLyricsLookupNote(null);
      }
    }

    if (trackChanged || !showMetadataEditor) {
      setEditTitle(selectedTrack.title);
      const initialCredits: ArtistCreditView[] =
        selectedTrack.artists && selectedTrack.artists.length > 0
          ? selectedTrack.artists
          : selectedTrack.artistDisplay
            ? [
                {
                  name: selectedTrack.artistDisplay,
                  instagramHandle: selectedTrack.composerHandle || undefined,
                  spotifyUrl: selectedTrack.socialLinks?.spotify,
                  tiktokUrl: selectedTrack.socialLinks?.tiktok,
                },
              ]
            : [];
      setEditArtists(initialCredits);
      setEditArtist('');
      setEditHandle(selectedTrack.composerHandle ?? '');
      setEditGenre(selectedTrack.genre);
      setEditLanguage(selectedTrack.language ?? 'auto');
      setEditIsOriginal(selectedTrack.isOriginal ?? true);
      setEditSpotifyUrl(selectedTrack.socialLinks?.spotify ?? '');
      setEditTiktokUrl(selectedTrack.socialLinks?.tiktok ?? '');
      setEditArtistPicture('');
      if (selectedTrack.origin) {
        setPublishRightsSource(selectedTrack.origin.rightsSource);
        setPublishOriginBy(selectedTrack.origin.uploadedBy);
        setPublishOriginNotes(selectedTrack.origin.notes ?? '');
      } else {
        setPublishRightsSource(selectedTrack.isOriginal === false ? 'bar_repertoire' : 'artist_owner');
        setPublishOriginBy(DEFAULT_ADMIN_PROFILE.handle);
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

  const startNewUploadForm = () => {
    hasInitializedSelectionRef.current = true;
    setSelectedId(null);
    setTitle('');
    setArtistDisplay('');
    setUploadArtists([]);
    setComposerHandle('');
    setGenre('');
    setUploadLanguage('auto');
    setUploadSpotifyUrl('');
    setUploadTiktokUrl('');
    setUploadArtistPicture('');
    setUploadIsOriginal(true);
    setUploadRightsSource('artist_owner');
    setUploadOriginBy(DEFAULT_ADMIN_PROFILE.handle);
    setUploadOriginNotes('');
    setRawLyricsText('');
    setLyricsCandidates([]);
    setSelectedLyricsCandidateId(null);
    setLyricsLookupNote(null);
    setSelectedFile(null);
    setInstrumentalFile(null);
    if (audioInputRef.current) {
      audioInputRef.current.value = '';
    }
    setHasSeparateInstrumental(false);
    setActiveTab('upload');
    setFeedback(null);
  };

  const handleLookupLyrics = async (mode: 'upload' | 'draft') => {
    const targetTitle = mode === 'upload' ? title.trim() : editTitle.trim();
    const targetArtist =
      mode === 'upload'
        ? uploadArtists[0]?.name || artistDisplay.trim()
        : editArtists[0]?.name || editArtist.trim() || selectedTrack?.artistDisplay || '';
    const targetDurationMs =
      mode === 'upload' ? localAudioDurationMs : (selectedTrack?.durationMs ?? null);

    if (targetTitle.length < 2) {
      const msg = 'Informe o título da música acima (ou selecione o arquivo) antes de buscar a letra.';
      setLyricsLookupNote(msg);
      setFeedback({ type: 'err', text: msg });
      return;
    }

    setSearchingLyrics(true);
    setLyricsLookupNote(`Buscando letra de "${targetTitle}"...`);
    setFeedback(null);

    try {
      const res = await fetch('/api/v1/lyrics/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: targetTitle,
          artist: targetArtist || undefined,
          durationMs: targetDurationMs ?? undefined,
        }),
      });
      const data = (await res.json()) as {
        best?: LyricsSearchCandidate | null;
        candidates?: LyricsSearchCandidate[];
        error?: { message?: string };
      };

      if (!res.ok) {
        const errMsg = data.error?.message ?? 'Não foi possível buscar a letra agora.';
        setLyricsLookupNote(errMsg);
        setFeedback({ type: 'err', text: errMsg });
        return;
      }

      const list = Array.isArray(data.candidates) ? data.candidates : [];
      setLyricsCandidates(list);

      if (!data.best) {
        setSelectedLyricsCandidateId(null);
        setLyricsLookupNote(
          `Nenhuma letra encontrada online para "${targetTitle}". Cole a letra manualmente abaixo.`,
        );
        return;
      }

      setSelectedLyricsCandidateId(data.best.id);
      if (mode === 'upload') {
        setRawLyricsText(data.best.lyrics);
      } else {
        setDraftLyricsInput(data.best.lyrics);
      }
      const durText = data.best.durationSec ? ` · ${formatTimecode(data.best.durationSec * 1000)}` : '';
      setLyricsLookupNote(
        `Letra encontrada: "${data.best.title}" — ${data.best.artist}${durText} (${data.best.source}). Confira se os versos batem com seu áudio.`,
      );
    } catch {
      setLyricsLookupNote('Falha de comunicação ao buscar a letra online.');
    } finally {
      setSearchingLyrics(false);
    }
  };

  const handleSelectAudioFile = (file: File | null) => {
    setSelectedFile(file);
    if (!file) {
      if (audioInputRef.current) {
        audioInputRef.current.value = '';
      }
      return;
    }
    const parsed = parseAudioFilename(file.name);
    if (!title.trim() && parsed.title) {
      setTitle(parsed.title);
    }
    if (!artistDisplay.trim() && parsed.artist) {
      setArtistDisplay(parsed.artist);
    }
  };

  const handleSelectUploadArtist = (artist: ArtistSuggestion) => {
    const wasEmpty = uploadArtists.length === 0;
    const credit: ArtistCreditView = {
      name: artist.name,
      instagramHandle: artist.instagramHandle || undefined,
      spotifyUrl: artist.spotifyUrl || undefined,
      tiktokUrl: artist.tiktokUrl || undefined,
      pictureUrl: artist.pictureUrl || undefined,
    };
    setUploadArtists((prev) => appendArtistCredit(prev, credit));
    setArtistDisplay('');
    setUploadArtistPicture('');

    if (wasEmpty) {
      setComposerHandle(artist.instagramHandle || '');
      setUploadSpotifyUrl(artist.spotifyUrl || '');
      setUploadTiktokUrl(artist.tiktokUrl || '');
      if (artist.genre) setGenre(artist.genre);
      setUploadIsOriginal(artist.isOriginal);
      setUploadRightsSource(artist.isOriginal ? 'artist_owner' : 'bar_repertoire');
    } else {
      if (!composerHandle.trim() && artist.instagramHandle) setComposerHandle(artist.instagramHandle);
      if (!uploadSpotifyUrl.trim() && artist.spotifyUrl) setUploadSpotifyUrl(artist.spotifyUrl);
      if (!uploadTiktokUrl.trim() && artist.tiktokUrl) setUploadTiktokUrl(artist.tiktokUrl);
      if (!genre.trim() && artist.genre) setGenre(artist.genre);
    }
  };

  const handleAddManualUploadArtist = () => {
    const clean = artistDisplay.trim();
    if (!clean) return;
    setUploadArtists((prev) =>
      appendArtistCredit(prev, {
        name: clean,
        instagramHandle: composerHandle.trim() || undefined,
        spotifyUrl: uploadSpotifyUrl.trim() || undefined,
        tiktokUrl: uploadTiktokUrl.trim() || undefined,
      }),
    );
    setArtistDisplay('');
    setUploadArtistPicture('');
  };

  const handleSelectEditArtist = (artist: ArtistSuggestion) => {
    const wasEmpty = editArtists.length === 0;
    const credit: ArtistCreditView = {
      name: artist.name,
      instagramHandle: artist.instagramHandle || undefined,
      spotifyUrl: artist.spotifyUrl || undefined,
      tiktokUrl: artist.tiktokUrl || undefined,
      pictureUrl: artist.pictureUrl || undefined,
    };
    setEditArtists((prev) => appendArtistCredit(prev, credit));
    setEditArtist('');
    setEditArtistPicture('');

    if (wasEmpty) {
      setEditHandle(artist.instagramHandle || '');
      setEditSpotifyUrl(artist.spotifyUrl || '');
      setEditTiktokUrl(artist.tiktokUrl || '');
      if (artist.genre) setEditGenre(artist.genre);
      setEditIsOriginal(artist.isOriginal);
    } else {
      if (!editHandle.trim() && artist.instagramHandle) setEditHandle(artist.instagramHandle);
      if (!editSpotifyUrl.trim() && artist.spotifyUrl) setEditSpotifyUrl(artist.spotifyUrl);
      if (!editTiktokUrl.trim() && artist.tiktokUrl) setEditTiktokUrl(artist.tiktokUrl);
      if (!editGenre.trim() && artist.genre) setEditGenre(artist.genre);
    }
  };

  const handleAddManualEditArtist = () => {
    const clean = editArtist.trim();
    if (!clean) return;
    setEditArtists((prev) =>
      appendArtistCredit(prev, {
        name: clean,
        instagramHandle: editHandle.trim() || undefined,
        spotifyUrl: editSpotifyUrl.trim() || undefined,
        tiktokUrl: editTiktokUrl.trim() || undefined,
      }),
    );
    setEditArtist('');
    setEditArtistPicture('');
  };

  const handleUploadAndProcess = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!selectedFile) {
      setFeedback({
        type: 'err',
        text: 'Selecione o arquivo de áudio (MP3, WAV, FLAC, M4A ou OGG) antes de enviar.',
      });
      return;
    }

    const effectiveUploadArtists = artistDisplay.trim()
      ? appendArtistCredit(uploadArtists, {
          name: artistDisplay.trim(),
          instagramHandle: composerHandle.trim() || undefined,
          spotifyUrl: uploadSpotifyUrl.trim() || undefined,
          tiktokUrl: uploadTiktokUrl.trim() || undefined,
          pictureUrl: uploadArtistPicture.trim() || undefined,
        })
      : uploadArtists;
    const effectiveArtistDisplay = formatArtistsDisplayLocal(effectiveUploadArtists);
    if (!effectiveArtistDisplay) {
      setFeedback({
        type: 'err',
        text: 'Informe ou selecione ao menos 1 artista antes de enviar.',
      });
      return;
    }

    setUploading(true);

    try {
      const filename = selectedFile.name;
      const contentType = inferAudioContentType(selectedFile);
      const sizeBytes = selectedFile.size;
      const instContentType = instrumentalFile
        ? inferAudioContentType(instrumentalFile)
        : undefined;

      const createRes = await fetch('/api/v1/tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          artistDisplay: effectiveArtistDisplay,
          artists: effectiveUploadArtists,
          composerHandle: composerHandle.trim(),
          genre: genre.trim(),
          language: uploadLanguage,
          spotifyUrl: uploadSpotifyUrl.trim() || null,
          tiktokUrl: uploadTiktokUrl.trim() || null,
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
            uploadedBy: uploadOriginBy.trim() || DEFAULT_ADMIN_PROFILE.handle,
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
          text: created.error?.message ?? 'Não foi possível criar o cadastro da música.',
        });
        return;
      }

      const uploadPutRes = await fetch(created.upload.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: selectedFile,
      });
      if (!uploadPutRes.ok) {
        setFeedback({ type: 'err', text: 'Falha ao gravar o arquivo de áudio no estúdio.' });
        return;
      }

      if (hasSeparateInstrumental && instrumentalFile && created.instrumentalUpload) {
        await fetch(created.instrumentalUpload.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': instContentType ?? 'audio/wav' },
          body: instrumentalFile,
        });
      }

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
      setArtistDisplay('');
      setUploadArtists([]);
      setRawLyricsText('');
      setSelectedFile(null);
      setInstrumentalFile(null);
      if (audioInputRef.current) {
        audioInputRef.current.value = '';
      }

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
          text: `Música "${procData.track.title}" pronta para revisar no Estúdio de Sincronização!`,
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
    const effectiveEditArtists = editArtist.trim()
      ? appendArtistCredit(editArtists, {
          name: editArtist.trim(),
          instagramHandle: editHandle.trim() || undefined,
          spotifyUrl: editSpotifyUrl.trim() || undefined,
          tiktokUrl: editTiktokUrl.trim() || undefined,
          pictureUrl: editArtistPicture.trim() || undefined,
        })
      : editArtists;
    const effectiveEditDisplay = formatArtistsDisplayLocal(effectiveEditArtists);

    try {
      const res = await fetch(`/api/v1/tracks/${encodeURIComponent(selectedTrack.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle.trim(),
          artistDisplay: effectiveEditDisplay || selectedTrack.artistDisplay,
          artists: effectiveEditArtists.length > 0 ? effectiveEditArtists : undefined,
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
        text: `Dados atualizados! "${data.track.title}" — ${data.track.artistDisplay} salvo sem perder a sincronização.`,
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
            uploadedBy: publishOriginBy.trim() || DEFAULT_ADMIN_PROFILE.handle,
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
        text: `Publicada! "${selectedTrack.title}" já pode ser incluída no pacote .spotke (/pacotes).`,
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
    const effectiveDraftArtists = editArtist.trim()
      ? appendArtistCredit(editArtists, {
          name: editArtist.trim(),
          instagramHandle: editHandle.trim() || undefined,
          spotifyUrl: editSpotifyUrl.trim() || undefined,
          tiktokUrl: editTiktokUrl.trim() || undefined,
        })
      : editArtists;
    const effectiveDraftDisplay = formatArtistsDisplayLocal(effectiveDraftArtists);

    try {
      const res = await fetch(
        `/api/v1/tracks/${encodeURIComponent(selectedTrack.id)}/process`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rawLyricsText: draftLyricsInput,
            title: editTitle.trim() || selectedTrack.title,
            artistDisplay: effectiveDraftDisplay || selectedTrack.artistDisplay,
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

  const handleSyncCatalog = async (trackId?: string) => {
    setFeedback(null);
    if (trackId) {
      setQuickPublishingId(trackId);
    } else {
      setSyncingCatalog(true);
    }

    try {
      const res = await fetch('/api/v1/tracks/sync-catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackId,
          adminHandle: DEFAULT_ADMIN_PROFILE.handle,
        }),
      });
      const data = (await res.json()) as {
        publishedCount?: number;
        syncedCount?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: data.error?.message ?? 'Erro ao sincronizar músicas com o cardápio.',
        });
        return;
      }

      await loadTracks();
      if (trackId) {
        setFeedback({
          type: 'ok',
          text: 'Música publicada e sincronizada com o cardápio (/m/bar-piloto) em tempo real!',
        });
      } else {
        setFeedback({
          type: 'ok',
          text: `Cardápio sincronizado! ${data.syncedCount ?? 0} música(s) ativa(s) no bar (${data.publishedCount ?? 0} publicada(s) agora).`,
        });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Falha de comunicação ao sincronizar cardápio.' });
    } finally {
      setSyncingCatalog(false);
      setQuickPublishingId(null);
    }
  };

  const readyToPublishCount = useMemo(
    () => tracks.filter((t) => t.status === 'ready_for_review' && Boolean(t.lyrics)).length,
    [tracks],
  );

  const activeTrackSummary = selectedTrack && (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 px-4 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="truncate text-base font-black text-white">{selectedTrack.title}</h2>
          <span
            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
              (STATUS_LABELS[selectedTrack.status] ?? STATUS_LABELS.draft)!.color
            }`}
          >
            {(STATUS_LABELS[selectedTrack.status] ?? { label: selectedTrack.status }).label}
          </span>
        </div>
        <p className="mt-0.5 text-xs text-zinc-400">
          {selectedTrack.artistDisplay}
          {selectedTrack.composerHandle ? ` · ${selectedTrack.composerHandle}` : ''} ·{' '}
          {selectedTrack.genre}
          {selectedTrack.detectedMusicalKey ? ` · ${selectedTrack.detectedMusicalKey}` : ''}
          {selectedTrack.detectedBpm ? ` · ${selectedTrack.detectedBpm} BPM` : ''}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {selectedTrack.status === 'ready_for_review' && selectedTrack.lyrics && (
          <button
            type="button"
            disabled={quickPublishingId === selectedTrack.id}
            onClick={() => void handleSyncCatalog(selectedTrack.id)}
            className="cursor-pointer rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-extrabold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {quickPublishingId === selectedTrack.id
              ? 'Publicando...'
              : 'Publicar no Cardápio'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowMetadataEditor((v) => !v)}
          className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
            showMetadataEditor
              ? 'border-amber-500 bg-amber-500/20 text-amber-200'
              : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-amber-500/60'
          }`}
        >
          {showMetadataEditor ? 'Fechar edição de artista' : 'Editar artista / dados'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold tracking-widest text-sky-400 uppercase">
              Spotkê · Estúdio de Catálogo
            </span>
            <span
              title={`${DEFAULT_ADMIN_PROFILE.roleLabel} conectado: ${DEFAULT_ADMIN_PROFILE.handle}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Admin · {DEFAULT_ADMIN_PROFILE.handle}
            </span>
          </div>
          <h1 className="mt-0.5 text-2xl font-black tracking-tight text-white sm:text-3xl">
            Envio, Sincronização e Direitos
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Separe voz × instrumental localmente na GPU, revise verso a verso e exporte para os
            bares em pacotes <code className="text-zinc-300">.spotke</code>.
          </p>
        </div>
        <nav aria-label="Atalhos do estúdio" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={startNewUploadForm}
            className="cursor-pointer rounded-xl bg-sky-500 px-4 py-2 text-xs font-extrabold text-zinc-950 transition hover:bg-sky-400"
          >
            + Nova Música
          </button>
          <button
            type="button"
            disabled={syncingCatalog || tracks.length === 0}
            onClick={() => void handleSyncCatalog()}
            className={`cursor-pointer rounded-xl px-4 py-2 text-xs font-extrabold transition disabled:opacity-50 ${
              readyToPublishCount > 0
                ? 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
            }`}
          >
            {syncingCatalog
              ? 'Sincronizando...'
              : readyToPublishCount > 0
                ? `Sincronizar Cardápio (${readyToPublishCount})`
                : 'Sincronizar Cardápio'}
          </button>
          <a
            href="/m/bar-piloto"
            target="_blank"
            rel="noreferrer"
            className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-bold text-amber-300 transition hover:border-amber-500"
          >
            Ver Cardápio ↗
          </a>
          <Link
            href="/pacotes"
            className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-300 transition hover:bg-amber-500/25"
          >
            Exportar .spotke →
          </Link>
          <Link
            href="/compositor/royalties"
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25"
          >
            Meus Royalties &amp; Pix →
          </Link>
          <Link
            href="/bar"
            className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-bold text-zinc-200 transition hover:border-zinc-500"
          >
            Painel do Bar
          </Link>
        </nav>
      </header>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          aria-live="polite"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="cursor-pointer rounded px-2 py-0.5 text-xs opacity-70 hover:bg-black/20 hover:opacity-100"
          >
            ×
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Lista lateral do catálogo */}
        <aside className="space-y-3 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold tracking-widest text-zinc-400 uppercase">
              Catálogo ({tracks.length})
            </h2>
          </div>

          {tracks.length > 0 && (
            <div>
              <label htmlFor="catalog-filter" className="sr-only">
                Filtrar músicas do catálogo
              </label>
              <input
                id="catalog-filter"
                type="search"
                placeholder="Filtrar por música, artista ou gênero..."
                value={catalogFilter}
                onChange={(e) => setCatalogFilter(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
              />
            </div>
          )}

          {tracks.length === 0 ? (
            <div className="space-y-3 rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 p-6 text-center">
              <p className="text-sm font-bold text-white">Nenhuma música cadastrada ainda</p>
              <p className="text-xs text-zinc-400">
                Envie seu primeiro arquivo MP3/WAV/FLAC ao lado para separar voz e instrumental.
              </p>
              <button
                type="button"
                onClick={startNewUploadForm}
                className="cursor-pointer rounded-xl bg-sky-500 px-4 py-2 text-xs font-extrabold text-zinc-950 hover:bg-sky-400"
              >
                Enviar primeira música
              </button>
            </div>
          ) : filteredTracks.length === 0 ? (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-xs text-zinc-400">
              Nenhuma música encontrada para &ldquo;{catalogFilter}&rdquo;.
            </p>
          ) : (
            <div className="space-y-2">
              {filteredTracks.map((track) => {
                const badge = STATUS_LABELS[track.status] ?? {
                  label: track.status,
                  color: 'bg-zinc-800 text-zinc-300 border border-zinc-700',
                };
                const isSelected = track.id === selectedId;

                return (
                  <div
                    key={track.id}
                    className={`rounded-2xl border p-4 transition ${
                      isSelected
                        ? 'border-sky-500 bg-sky-500/10 shadow-lg shadow-sky-950/30'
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
                        <span
                          className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold ${badge.color}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-zinc-300">
                        {track.artistDisplay}
                        {track.composerHandle ? (
                          <span className="text-zinc-500"> · {track.composerHandle}</span>
                        ) : null}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] text-zinc-400">
                        <span className="rounded bg-zinc-950 px-2 py-0.5">{track.genre}</span>
                        {track.detectedMusicalKey && (
                          <span className="rounded bg-zinc-950 px-2 py-0.5">
                            {track.detectedMusicalKey}
                          </span>
                        )}
                        {track.detectedBpm && (
                          <span className="rounded bg-zinc-950 px-2 py-0.5">
                            {track.detectedBpm} BPM
                          </span>
                        )}
                        {track.syncReport?.overallConfidence !== undefined && (
                          <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                            Sync {track.syncReport.overallConfidence}%
                          </span>
                        )}
                      </div>
                      {track.status === 'processing' && track.processingProgress && (
                        <div className="mt-2.5 space-y-1">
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
                        <p className="mt-2 text-[11px] text-zinc-500">
                          {track.hasRealAudio ? 'Áudio Real GPU · ' : ''}
                          {track.lufsIntegrated} LUFS / {track.truePeakDbtp} dBTP
                        </p>
                      )}
                    </button>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
                      <div>
                        {track.status === 'ready_for_review' && track.lyrics && (
                          <button
                            type="button"
                            disabled={quickPublishingId === track.id}
                            onClick={() => void handleSyncCatalog(track.id)}
                            className="cursor-pointer rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                          >
                            {quickPublishingId === track.id
                              ? 'Publicando...'
                              : 'Publicar no Cardápio'}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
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
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Área principal com stepper */}
        <section className="space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 sm:p-6 lg:col-span-8">
          <div
            role="tablist"
            aria-label="Etapas de preparação da música"
            className="grid grid-cols-3 gap-2 border-b border-zinc-800 pb-4"
          >
            {[
              { id: 'upload' as const, step: '1', label: 'Áudio & Metadados' },
              { id: 'review' as const, step: '2', label: 'Estúdio de Sincronização' },
              { id: 'publish' as const, step: '3', label: 'Direitos & Publicação' },
            ].map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    active
                      ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                      : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-black ${
                      active ? 'bg-zinc-950 text-white' : 'bg-zinc-800 text-zinc-300'
                    }`}
                  >
                    {tab.step}
                  </span>
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab !== 'upload' && activeTrackSummary}

          {selectedTrack && activeTab !== 'upload' && showMetadataEditor && (
            <form
              onSubmit={(e) => void handleSaveMetadata(e)}
              className="space-y-4 rounded-2xl border border-amber-500/30 bg-zinc-950/90 p-5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-extrabold text-amber-300 uppercase">
                  Editar Artista e Dados da Música (mantém a sincronização)
                </p>
                <span className="text-[11px] text-zinc-400">
                  Ao salvar, o artista também fica guardado para próximas músicas.
                </span>
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="edit-artist-input"
                    className="text-[11px] font-bold text-zinc-300"
                  >
                    Artista(s) / Banda *
                  </label>
                  {editArtist.trim().length >= 2 && (
                    <button
                      type="button"
                      onClick={handleAddManualEditArtist}
                      className="cursor-pointer rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      + Adicionar &ldquo;{editArtist.trim()}&rdquo;
                    </button>
                  )}
                </div>
                <ArtistPicker
                  compact
                  inputId="edit-artist-input"
                  required={editArtists.length === 0}
                  placeholder={
                    editArtists.length > 0
                      ? 'Adicionar outro artista / feat...'
                      : 'Ex.: Lil Peep, Lil Tracy, MORADA...'
                  }
                  value={editArtist}
                  selectedPictureUrl={editArtistPicture}
                  onChange={(name) => {
                    setEditArtist(name);
                    setEditArtistPicture('');
                  }}
                  onSelectArtist={handleSelectEditArtist}
                />
                <SelectedArtistsChips
                  artists={editArtists}
                  onRemove={(idx) =>
                    setEditArtists((prev) => prev.filter((_, i) => i !== idx))
                  }
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="edit-title-input"
                    className="mb-1 block text-[11px] font-bold text-zinc-400"
                  >
                    Título da música *
                  </label>
                  <input
                    id="edit-title-input"
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-handle-input"
                    className="mb-1 block text-[11px] font-bold text-zinc-400"
                  >
                    @Instagram oficial
                  </label>
                  <input
                    id="edit-handle-input"
                    type="text"
                    placeholder="@artista"
                    value={editHandle}
                    onChange={(e) => setEditHandle(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white placeholder:text-zinc-600"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="edit-genre-input"
                    className="mb-1 block text-[11px] font-bold text-zinc-400"
                  >
                    Gênero musical *
                  </label>
                  <input
                    id="edit-genre-input"
                    type="text"
                    required
                    placeholder="Ex.: Rap / Trap, Pop, Gospel..."
                    value={editGenre}
                    onChange={(e) => setEditGenre(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {QUICK_GENRES.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setEditGenre(item)}
                        className={`cursor-pointer rounded-lg border px-2 py-0.5 text-[10px] font-bold transition ${
                          editGenre.toLowerCase() === item.toLowerCase()
                            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="edit-lang-select"
                    className="mb-1 block text-[11px] font-bold text-zinc-400"
                  >
                    Idioma da letra (Whisper)
                  </label>
                  <select
                    id="edit-lang-select"
                    value={editLanguage}
                    onChange={(e) => setEditLanguage(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                  >
                    {LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="edit-spotify-input"
                    className="mb-1 block text-[11px] font-bold text-zinc-400"
                  >
                    Link Spotify (opcional)
                  </label>
                  <input
                    id="edit-spotify-input"
                    type="text"
                    placeholder="https://open.spotify.com/artist/..."
                    value={editSpotifyUrl}
                    onChange={(e) => setEditSpotifyUrl(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white placeholder:text-zinc-600"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="edit-tiktok-input"
                    className="mb-1 block text-[11px] font-bold text-zinc-400"
                  >
                    Link TikTok (opcional)
                  </label>
                  <input
                    id="edit-tiktok-input"
                    type="text"
                    placeholder="https://tiktok.com/@..."
                    value={editTiktokUrl}
                    onChange={(e) => setEditTiktokUrl(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white placeholder:text-zinc-600"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={editIsOriginal}
                    onChange={(e) => setEditIsOriginal(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Música autoral (desmarque se for artista famoso / repertório do bar)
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
            <div className="space-y-5">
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

              <YouTubeBatchImporter
                onTracksUpdated={() => void loadTracks()}
                onOpenTrack={(trackId) => {
                  setSelectedId(trackId);
                  setActiveTab('review');
                }}
              />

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
                          Áudio salvo · Falta apenas a letra
                        </span>
                        <h3 className="text-lg font-black text-white">
                          Concluir &ldquo;{selectedTrack.title}&rdquo;
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={startNewUploadForm}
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

                    <div>
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="draft-artist-input"
                          className="text-[11px] font-bold text-zinc-300"
                        >
                          Artista(s) / Banda *
                        </label>
                        {editArtist.trim().length >= 2 && (
                          <button
                            type="button"
                            onClick={handleAddManualEditArtist}
                            className="cursor-pointer rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                          >
                            + Adicionar &ldquo;{editArtist.trim()}&rdquo;
                          </button>
                        )}
                      </div>
                      <ArtistPicker
                        compact
                        inputId="draft-artist-input"
                        required={editArtists.length === 0}
                        placeholder={
                          editArtists.length > 0
                            ? 'Adicionar outro artista / feat...'
                            : 'Ex.: Lil Peep, Lil Tracy, MORADA...'
                        }
                        value={editArtist}
                        selectedPictureUrl={editArtistPicture}
                        onChange={(name) => {
                          setEditArtist(name);
                          setEditArtistPicture('');
                        }}
                        onSelectArtist={handleSelectEditArtist}
                      />
                      <SelectedArtistsChips
                        artists={editArtists}
                        onRemove={(idx) =>
                          setEditArtists((prev) => prev.filter((_, i) => i !== idx))
                        }
                      />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="draft-title-input"
                          className="mb-1 block text-[11px] font-bold text-zinc-400"
                        >
                          Título da música *
                        </label>
                        <input
                          id="draft-title-input"
                          type="text"
                          required
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="draft-handle-input"
                          className="mb-1 block text-[11px] font-bold text-zinc-400"
                        >
                          @Instagram oficial
                        </label>
                        <input
                          id="draft-handle-input"
                          type="text"
                          placeholder="@artista"
                          value={editHandle}
                          onChange={(e) => setEditHandle(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="draft-genre-input"
                          className="mb-1 block text-[11px] font-bold text-zinc-400"
                        >
                          Gênero musical *
                        </label>
                        <input
                          id="draft-genre-input"
                          type="text"
                          required
                          value={editGenre}
                          onChange={(e) => setEditGenre(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="draft-lang-select"
                          className="mb-1 block text-[11px] font-bold text-zinc-400"
                        >
                          Idioma (Whisper)
                        </label>
                        <select
                          id="draft-lang-select"
                          value={editLanguage}
                          onChange={(e) => setEditLanguage(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                        >
                          {LANGUAGE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="draft-lyrics-textarea"
                          className="text-xs font-bold text-zinc-300"
                        >
                          Letra completa (um verso por linha — Português, Inglês ou Espanhol) *
                        </label>
                        <button
                          type="button"
                          disabled={searchingLyrics}
                          onClick={() => void handleLookupLyrics('draft')}
                          className="cursor-pointer rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1 text-[11px] font-extrabold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                        >
                          {searchingLyrics ? 'Buscando letra...' : 'Buscar letra com IA'}
                        </button>
                      </div>
                      {lyricsLookupNote && (
                        <p className="mb-2 text-[11px] text-sky-300" aria-live="polite">
                          {lyricsLookupNote}
                        </p>
                      )}
                      {lyricsCandidates.length > 1 && (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {lyricsCandidates.map((cand, idx) => (
                            <button
                              key={cand.id}
                              type="button"
                              onClick={() => {
                                setSelectedLyricsCandidateId(cand.id);
                                setDraftLyricsInput(cand.lyrics);
                              }}
                              className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[10px] font-bold transition ${
                                selectedLyricsCandidateId === cand.id
                                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600'
                              }`}
                            >
                              Versão {idx + 1}
                              {cand.durationSec ? ` · ${formatTimecode(cand.durationSec * 1000)}` : ''}
                            </button>
                          ))}
                        </div>
                      )}
                      <textarea
                        id="draft-lyrics-textarea"
                        ref={draftLyricsInputRef}
                        required
                        rows={8}
                        placeholder={'Cole aqui a letra completa da música...'}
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
                        : 'Separar Voz x Instrumental e Sincronizar com IA'}
                    </button>
                  </form>
                )}

              {(!selectedTrack || selectedTrack.status !== 'draft' || Boolean(selectedTrack.lyrics)) && (
                <form onSubmit={(e) => void handleUploadAndProcess(e)} className="space-y-5">
                  {/* Bloco 1: Arquivo de Áudio */}
                  <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 sm:p-5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-xs font-extrabold tracking-wider text-zinc-200 uppercase">
                        1. Arquivo de Áudio
                      </h2>
                      <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-bold text-sky-300">
                        MP3, WAV, FLAC, M4A ou OGG · até 150 MB
                      </span>
                    </div>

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
                          : selectedFile
                            ? 'border-emerald-500/50 bg-emerald-500/5'
                            : 'border-zinc-700 bg-zinc-900/50 hover:border-zinc-600'
                      }`}
                    >
                      <label htmlFor="upload-audio-file" className="block cursor-pointer space-y-2">
                        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-sky-500/15 text-sky-300">
                          <svg
                            aria-hidden="true"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            className="h-5 w-5"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2z"
                            />
                          </svg>
                        </div>
                        <p className="text-sm font-bold text-white">
                          {selectedFile
                            ? selectedFile.name
                            : 'Arraste a música aqui ou clique para selecionar do computador'}
                        </p>
                        {selectedFile ? (
                          <p className="text-xs text-emerald-300">
                            {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                            {localAudioDurationMs
                              ? ` · Duração: ${formatTimecode(localAudioDurationMs)}`
                              : ''}
                          </p>
                        ) : (
                          <p className="text-xs text-zinc-400">
                            Tom e BPM serão detectados automaticamente após a separação.
                          </p>
                        )}
                        <input
                          id="upload-audio-file"
                          ref={audioInputRef}
                          type="file"
                          accept="audio/*"
                          onChange={(e) => handleSelectAudioFile(e.target.files?.[0] ?? null)}
                          className="sr-only"
                        />
                      </label>

                      {localAudioUrl && (
                        <div className="mt-4 flex flex-col items-center gap-2">
                          <audio
                            controls
                            src={localAudioUrl}
                            onLoadedMetadata={(e) => {
                              const sec = e.currentTarget.duration;
                              if (Number.isFinite(sec) && sec > 0) {
                                setLocalAudioDurationMs(Math.round(sec * 1000));
                              }
                            }}
                            className="h-9 w-full max-w-md"
                          />
                          <button
                            type="button"
                            onClick={() => handleSelectAudioFile(null)}
                            className="cursor-pointer rounded-lg border border-zinc-700 px-3 py-1 text-[11px] font-bold text-zinc-300 hover:border-zinc-500 hover:text-white"
                          >
                            Trocar / Remover arquivo
                          </button>
                        </div>
                      )}
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        checked={hasSeparateInstrumental}
                        onChange={(e) => setHasSeparateInstrumental(e.target.checked)}
                        className="accent-sky-500"
                      />
                      Já possuo o playback instrumental separado (pular separação na GPU)
                    </label>

                    {hasSeparateInstrumental && (
                      <div>
                        <label
                          htmlFor="upload-instrumental-file"
                          className="mb-1 block text-xs font-bold text-zinc-400"
                        >
                          Arquivo do playback instrumental pronto *
                        </label>
                        <input
                          id="upload-instrumental-file"
                          type="file"
                          accept="audio/*"
                          required
                          onChange={(e) => setInstrumentalFile(e.target.files?.[0] ?? null)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300"
                        />
                      </div>
                    )}
                  </div>

                  {/* Bloco 2: Artista e Metadados */}
                  <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 sm:p-5">
                    <div>
                      <h2 className="text-xs font-extrabold tracking-wider text-zinc-200 uppercase">
                        2. Artista e Dados da Música
                      </h2>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        Digite o nome artístico e clique em <strong>Procurar artista</strong> para
                        puxar foto, @Instagram e Spotify automaticamente.
                      </p>
                    </div>

                    <div>
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="upload-artist-input"
                          className="text-xs font-bold text-zinc-300"
                        >
                          Artista(s) / Banda *
                        </label>
                        {artistDisplay.trim().length >= 2 && (
                          <button
                            type="button"
                            onClick={handleAddManualUploadArtist}
                            className="cursor-pointer rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                          >
                            + Adicionar &ldquo;{artistDisplay.trim()}&rdquo;
                          </button>
                        )}
                      </div>
                      <ArtistPicker
                        inputId="upload-artist-input"
                        required={uploadArtists.length === 0}
                        placeholder={
                          uploadArtists.length > 0
                            ? 'Adicionar outro artista / feat (opcional)...'
                            : 'Ex.: Lil Peep, Lil Tracy, Bad Bunny, MORADA...'
                        }
                        value={artistDisplay}
                        selectedPictureUrl={uploadArtistPicture}
                        onChange={(name) => {
                          setArtistDisplay(name);
                          setUploadArtistPicture('');
                        }}
                        onSelectArtist={handleSelectUploadArtist}
                      />
                      <SelectedArtistsChips
                        artists={uploadArtists}
                        onRemove={(idx) =>
                          setUploadArtists((prev) => prev.filter((_, i) => i !== idx))
                        }
                      />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="upload-title-input"
                          className="mb-1 block text-xs font-bold text-zinc-300"
                        >
                          Título da música *
                        </label>
                        <input
                          id="upload-title-input"
                          type="text"
                          required
                          placeholder="Ex.: Star Shopping, É Tudo Sobre Você"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="upload-handle-input"
                          className="mb-1 block text-xs font-bold text-zinc-300"
                        >
                          @Instagram do artista
                        </label>
                        <input
                          id="upload-handle-input"
                          type="text"
                          placeholder="@artista (opcional)"
                          value={composerHandle}
                          onChange={(e) => setComposerHandle(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="upload-genre-input"
                          className="mb-1 block text-xs font-bold text-zinc-300"
                        >
                          Gênero musical *
                        </label>
                        <input
                          id="upload-genre-input"
                          type="text"
                          required
                          placeholder="Escolha abaixo ou digite"
                          value={genre}
                          onChange={(e) => setGenre(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="upload-language-select"
                          className="mb-1 block text-xs font-bold text-zinc-300"
                        >
                          Idioma cantado (Whisper IA)
                        </label>
                        <select
                          id="upload-language-select"
                          value={uploadLanguage}
                          onChange={(e) => setUploadLanguage(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-white focus:border-sky-400 focus:outline-none"
                        >
                          {LANGUAGE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5" aria-label="Sugestões rápidas de gênero">
                      {QUICK_GENRES.map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setGenre(item)}
                          className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                            genre.toLowerCase() === item.toLowerCase()
                              ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                          }`}
                        >
                          {item}
                        </button>
                      ))}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="upload-spotify-input"
                          className="mb-1 block text-[11px] font-bold text-zinc-400"
                        >
                          Spotify (opcional)
                        </label>
                        <input
                          id="upload-spotify-input"
                          type="text"
                          placeholder="https://open.spotify.com/artist/..."
                          value={uploadSpotifyUrl}
                          onChange={(e) => setUploadSpotifyUrl(e.target.value)}
                          className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder:text-zinc-600"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="upload-tiktok-input"
                          className="mb-1 block text-[11px] font-bold text-zinc-400"
                        >
                          TikTok (opcional)
                        </label>
                        <input
                          id="upload-tiktok-input"
                          type="text"
                          placeholder="https://tiktok.com/@..."
                          value={uploadTiktokUrl}
                          onChange={(e) => setUploadTiktokUrl(e.target.value)}
                          className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder:text-zinc-600"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Bloco 3: Origem e Direitos */}
                  <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 sm:p-5">
                    <div>
                      <h2 className="text-xs font-extrabold tracking-wider text-zinc-200 uppercase">
                        3. Origem e Autorização (para pacotes .spotke)
                      </h2>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setUploadRightsSource('artist_owner');
                          setUploadIsOriginal(true);
                        }}
                        className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                          uploadRightsSource === 'artist_owner'
                            ? 'border-emerald-500/60 bg-emerald-500/10'
                            : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-700'
                        }`}
                      >
                        <p className="text-xs font-extrabold text-white">
                          Artista dono da obra (Autoral)
                        </p>
                        <p className="mt-0.5 text-[11px] text-zinc-400">
                          Obra enviada ou licenciada diretamente pelo compositor/titular.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setUploadRightsSource('bar_repertoire');
                          setUploadIsOriginal(false);
                        }}
                        className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                          uploadRightsSource === 'bar_repertoire'
                            ? 'border-sky-500/60 bg-sky-500/10'
                            : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-700'
                        }`}
                      >
                        <p className="text-xs font-extrabold text-white">
                          Repertório autorizado do bar
                        </p>
                        <p className="mt-0.5 text-[11px] text-zinc-400">
                          Acervo licenciado para o bar ou catálogo externo autorizado.
                        </p>
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="upload-origin-by"
                          className="mb-1 block text-xs font-bold text-zinc-300"
                        >
                          Responsável pelo envio *
                        </label>
                        <input
                          id="upload-origin-by"
                          type="text"
                          required
                          placeholder="Seu nome ou nome do estúdio/bar"
                          value={uploadOriginBy}
                          onChange={(e) => setUploadOriginBy(e.target.value)}
                          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white placeholder:text-zinc-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="upload-origin-notes"
                          className="mb-1 block text-xs font-bold text-zinc-400"
                        >
                          Observação / Nº do termo (opcional)
                        </label>
                        <input
                          id="upload-origin-notes"
                          type="text"
                          placeholder="Ex.: Autorização assinada em 14/12"
                          value={uploadOriginNotes}
                          onChange={(e) => setUploadOriginNotes(e.target.value)}
                          className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder:text-zinc-600"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Bloco 4: Letra Completa */}
                  <div className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="upload-lyrics-textarea"
                        className="text-xs font-extrabold tracking-wider text-zinc-200 uppercase"
                      >
                        4. Letra Completa (um verso por linha) *
                      </label>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-zinc-900 px-2 py-0.5 text-[11px] font-bold text-zinc-400">
                          {rawLyricsLineCount} {rawLyricsLineCount === 1 ? 'verso' : 'versos'}
                        </span>
                        <button
                          type="button"
                          disabled={searchingLyrics}
                          onClick={() => void handleLookupLyrics('upload')}
                          className="cursor-pointer rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1 text-[11px] font-extrabold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                        >
                          {searchingLyrics ? 'Buscando letra...' : 'Buscar letra com IA'}
                        </button>
                      </div>
                    </div>

                    {lyricsLookupNote && (
                      <p className="text-[11px] text-sky-300" aria-live="polite">
                        {lyricsLookupNote}
                      </p>
                    )}

                    {lyricsCandidates.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-bold text-zinc-500 uppercase">
                          Versões encontradas:
                        </span>
                        {lyricsCandidates.map((cand, idx) => (
                          <button
                            key={cand.id}
                            type="button"
                            onClick={() => {
                              setSelectedLyricsCandidateId(cand.id);
                              setRawLyricsText(cand.lyrics);
                            }}
                            className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[10px] font-bold transition ${
                              selectedLyricsCandidateId === cand.id
                                ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                                : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600'
                            }`}
                          >
                            Versão {idx + 1} · {cand.artist}
                            {cand.durationSec ? ` (${formatTimecode(cand.durationSec * 1000)})` : ''}
                          </button>
                        ))}
                      </div>
                    )}

                    <textarea
                      id="upload-lyrics-textarea"
                      required
                      rows={8}
                      placeholder={
                        'Cole aqui toda a letra cantada ou clique em "Buscar letra com IA" acima.\nLinhas em branco separam estrofes.'
                      }
                      value={rawLyricsText}
                      onChange={(e) => setRawLyricsText(e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={uploading}
                    className="w-full cursor-pointer rounded-xl bg-sky-500 py-3.5 text-sm font-extrabold text-zinc-950 transition hover:bg-sky-400 disabled:opacity-50"
                  >
                    {uploading
                      ? 'Enviando áudio e iniciando GTX 1050 Ti...'
                      : 'Enviar e Processar na GTX 1050 Ti'}
                  </button>
                </form>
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
                <div className="rounded-2xl border border-dashed border-zinc-800 p-8 text-center">
                  <p className="text-sm font-bold text-white">Nenhuma música selecionada para revisão</p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Escolha uma música processada no catálogo ao lado ou envie uma nova faixa.
                  </p>
                </div>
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
                <p className="text-sm text-zinc-400">Selecione uma faixa no catálogo ao lado.</p>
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
                          placeholder="E-mail do titular ou UUID do perfil"
                          value={row.recipient}
                          onChange={(e) =>
                            setSplits((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, recipient: e.target.value } : item,
                              ),
                            )
                          }
                          className="col-span-8 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white placeholder:text-zinc-500"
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
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white placeholder:text-zinc-500"
                      />
                      <input
                        type="text"
                        placeholder="Observação / referência de autorização (opcional)"
                        value={publishOriginNotes}
                        onChange={(e) => setPublishOriginNotes(e.target.value)}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white placeholder:text-zinc-600 sm:col-span-2"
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
