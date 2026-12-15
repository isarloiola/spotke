'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RetroArcadeBackdrop } from './RetroArcadeBackdrop';
import { PhoneMicPanel } from './PhoneMicPanel';

interface PublicUserView {
  id: string;
  name: string;
  email: string;
}

interface CatalogItem {
  trackId: string;
  title: string;
  artistDisplay: string;
  composerHandle: string;
  genre: string;
  isOriginal: boolean;
  durationMs: number;
  socialLinks: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
}

interface QueueItemView {
  id: string;
  trackId: string;
  trackTitle: string;
  artistDisplay: string;
  composerHandle: string;
  isOriginal: boolean;
  socialLinks: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
  singerName: string;
  tableLabel?: string;
  status: string;
  position: number;
}

interface QueueSnapshot {
  bar: {
    id: string;
    slug: string;
    name: string;
    moderationMode: boolean;
    maxActiveRequestsPerGuest: number;
  };
  nowPlaying: QueueItemView | null;
  queued: QueueItemView[];
  pendingApproval: QueueItemView[];
  lastCompleted: QueueItemView | null;
  myActiveRequestsCount: number;
}

export interface MesaClientProps {
  barSlug: string;
  initialTable?: string;
}

const INTRO_STORAGE_KEY = 'spotke_retro_intro_seen_v1';

const LOGO_BLOCKS = [
  '#00f0ff',
  '#ffe600',
  '#ff2a6d',
  '#39ff14',
  '#b829ff',
  '#ff7a00',
] as const;

function formatDuration(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function MesaClient({ barSlug, initialTable = '' }: MesaClientProps) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<PublicUserView | null>(null);
  const [introSeen, setIntroSeen] = useState(true);
  const [introStep, setIntroStep] = useState<1 | 2>(1);

  const [tableLabel, setTableLabel] = useState(initialTable);
  const [activeTab, setActiveTab] = useState<'songs' | 'queue'>('songs');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyOriginals, setOnlyOriginals] = useState(false);

  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [applausePulse, setApplausePulse] = useState(0);
  const [engagedPlatform, setEngagedPlatform] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  // Interatividade Tetris / Luzes
  const [burstCount, setBurstCount] = useState(0);
  const [lightSpeedBoost, setLightSpeedBoost] = useState(false);
  const boostTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Login / Criar Conta obrigatório
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerArcadePulse = useCallback(() => {
    setBurstCount((c) => c + 1);
    setLightSpeedBoost(true);
    if (boostTimerRef.current) clearTimeout(boostTimerRef.current);
    boostTimerRef.current = setTimeout(() => {
      setLightSpeedBoost(false);
    }, 1500);
  }, []);

  const fetchCatalog = useCallback(
    async (q: string, originals: boolean) => {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (originals) params.set('onlyOriginals', 'true');
      const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/catalog?${params}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as { items: CatalogItem[] };
        setCatalog(data.items);
      }
    },
    [barSlug],
  );

  const fetchQueue = useCallback(async () => {
    const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as QueueSnapshot;
      setQueue(data);
    }
  }, [barSlug]);

  const fetchMe = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/auth/me', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { user: PublicUserView | null };
        setUser(data.user);
      }
    } catch {
      setUser(null);
    } finally {
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    try {
      // Remove eventual nome antigo salvo sem conta
      localStorage.removeItem('spotke_guest_name');
      const seen = localStorage.getItem(INTRO_STORAGE_KEY) === '1';
      setIntroSeen(seen);
    } catch {
      setIntroSeen(false);
    }
    void fetchMe();
    void fetchQueue();
    void fetchCatalog('', false);
  }, [fetchMe, fetchCatalog, fetchQueue]);

  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      void fetchCatalog(searchQuery, onlyOriginals);
    }, 180);
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [searchQuery, onlyOriginals, fetchCatalog]);

  useEffect(() => {
    const es = new EventSource(`/api/v1/bars/${encodeURIComponent(barSlug)}/stream`);
    es.addEventListener('queue.updated', () => {
      void fetchQueue();
    });
    es.addEventListener('catalog.updated', () => {
      void fetchCatalog(searchQuery, onlyOriginals);
    });
    es.addEventListener('applause.burst', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as { count?: number };
        setApplausePulse((prev) => prev + (payload.count ?? 1));
      } catch {
        // Ignora
      }
    });
    return () => {
      es.close();
    };
  }, [barSlug, fetchQueue, fetchCatalog, searchQuery, onlyOriginals]);

  const completeIntro = () => {
    try {
      localStorage.setItem(INTRO_STORAGE_KEY, '1');
    } catch {
      // Ignora
    }
    triggerArcadePulse();
    setIntroSeen(true);
  };

  const performLogin = async (email: string, password: string) => {
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = (await res.json()) as {
        user?: PublicUserView;
        error?: { message?: string };
      };
      if (!res.ok || !data.user) {
        setAuthError(data.error?.message ?? 'E-mail ou senha incorretos.');
        return;
      }
      setUser(data.user);
      setAuthPassword('');
      triggerArcadePulse();
      await fetchQueue();
    } catch {
      setAuthError('Falha de conexão ao entrar.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authMode === 'login') {
      await performLogin(authEmail, authPassword);
      return;
    }

    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: authName.trim(),
          email: authEmail.trim(),
          password: authPassword,
        }),
      });
      const data = (await res.json()) as {
        user?: PublicUserView;
        error?: { message?: string };
      };
      if (!res.ok || !data.user) {
        setAuthError(data.error?.message ?? 'Não foi possível criar conta.');
        return;
      }
      setUser(data.user);
      setAuthPassword('');
      triggerArcadePulse();
      await fetchQueue();
    } catch {
      setAuthError('Falha de conexão ao criar conta.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/v1/auth/logout', { method: 'POST' });
    setUser(null);
    setFeedback(null);
    await fetchQueue();
  };

  const handleRequestTrack = async (track: CatalogItem) => {
    if (!user) return;
    setSubmittingId(track.trackId);
    setFeedback(null);

    try {
      const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackId: track.trackId,
          singerName: user.name,
          tableLabel: tableLabel.trim() || undefined,
        }),
      });

      const body = (await res.json()) as {
        item?: QueueItemView;
        error?: { message?: string; code?: string };
      };

      if (res.status === 401) {
        setUser(null);
        setFeedback({ type: 'err', text: 'Sua sessão expirou. Entre novamente.' });
        return;
      }

      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: body.error?.message ?? 'Não foi possível pedir esta música.',
        });
      } else {
        triggerArcadePulse();
        setFeedback({
          type: 'ok',
          text:
            body.item?.status === 'playing'
              ? `"${track.title}" VAI COMEÇAR NA TV! PREPARE-SE!`
              : body.item?.status === 'pending_approval'
                ? `"${track.title}" ENVIADA PARA LIBERAÇÃO DO BAR.`
                : `"${track.title}" ADICIONADA NA FILA!`,
        });
        await fetchQueue();
      }
    } catch {
      setFeedback({ type: 'err', text: 'Falha de conexão com o bar. Tente novamente.' });
    } finally {
      setSubmittingId(null);
    }
  };

  const handleApplause = async () => {
    triggerArcadePulse();
    try {
      await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/applause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queueItemId: queue?.nowPlaying?.id,
          count: 1,
        }),
      });
      setApplausePulse((c) => c + 1);
    } catch {
      // Não bloqueia animação local
    }
  };

  const handleSocialClick = async (
    trackId: string,
    platform: 'instagram' | 'spotify' | 'tiktok',
    url?: string,
  ) => {
    if (!queue) return;
    setEngagedPlatform(platform);
    try {
      await fetch('/api/v1/engagement/click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barId: queue.bar.id,
          trackId,
          targetPlatform: platform,
        }),
      });
    } catch {
      // Não bloqueia abertura do perfil
    }
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const featuredComposerItem =
    (queue?.nowPlaying?.isOriginal ? queue.nowPlaying : null) ??
    (queue?.lastCompleted?.isOriginal ? queue.lastCompleted : null);

  const totalQueueCount = (queue?.queued.length ?? 0) + (queue?.nowPlaying ? 1 : 0);

  return (
    <div className="relative min-h-screen bg-[#09090b] font-mono text-zinc-100">
      <RetroArcadeBackdrop burstCount={burstCount} lightSpeedBoost={lightSpeedBoost} />

      <div className="relative z-20 mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6 pb-16">
        {!authReady ? (
          <div className="retro-box my-auto border-[#00f0ff] bg-[#111118] p-6 text-center">
            <p className="animate-retro-blink text-sm font-black tracking-widest text-[#ffe600] uppercase">
              CARREGANDO SISTEMA...
            </p>
          </div>
        ) : !introSeen && !user ? (
          /* INTRODUÇÃO DE PRIMEIRO ACESSO */
          <section className="my-auto space-y-5">
            {introStep === 1 ? (
              <div className="retro-box border-[#00f0ff] bg-[#111118] p-6 text-center">
                <div className="mb-4 flex justify-center gap-1.5">
                  {LOGO_BLOCKS.map((color, idx) => (
                    <span
                      key={idx}
                      className="h-5 w-5 border-2 border-black"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
                <p className="text-xs font-black tracking-[0.25em] text-[#00f0ff] uppercase">
                  {queue?.bar.name ?? 'SPOTKÊ BAR'}
                </p>
                <h1 className="mt-2 text-5xl font-black tracking-tight text-[#ffe600]">SPOTKÊ</h1>
                <p className="mt-2 text-xs font-bold tracking-widest text-zinc-300 uppercase">
                  KARAOKÊ ARCADE // JUKEBOX AO VIVO
                </p>

                <div className="my-6 grid grid-cols-4 gap-1 border-2 border-zinc-800 bg-black p-2">
                  <div className="h-3 bg-[#00f0ff]" />
                  <div className="h-3 bg-[#00f0ff]" />
                  <div className="h-3 bg-[#ffe600]" />
                  <div className="h-3 bg-zinc-900" />
                  <div className="h-3 bg-zinc-900" />
                  <div className="h-3 bg-[#ff2a6d]" />
                  <div className="h-3 bg-[#ffe600]" />
                  <div className="h-3 bg-[#39ff14]" />
                  <div className="h-3 bg-[#b829ff]" />
                  <div className="h-3 bg-[#ff2a6d]" />
                  <div className="h-3 bg-[#ff2a6d]" />
                  <div className="h-3 bg-[#39ff14]" />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    triggerArcadePulse();
                    setIntroStep(2);
                  }}
                  className="retro-btn animate-retro-blink w-full cursor-pointer border-black bg-[#ffe600] py-4 text-sm font-black tracking-widest text-black uppercase hover:bg-[#fff04d]"
                >
                  [ APERTE START ]
                </button>
              </div>
            ) : (
              <div className="retro-box border-[#ffe600] bg-[#111118] p-6">
                <p className="text-xs font-black tracking-widest text-[#00f0ff] uppercase">
                  COMO FUNCIONA
                </p>
                <div className="mt-4 space-y-3">
                  <div className="border-2 border-[#00f0ff] bg-black p-3">
                    <p className="text-xs font-black text-[#00f0ff]">01 // CRIE SUA CONTA</p>
                    <p className="mt-1 text-xs text-zinc-300">
                      Seu nome fica salvo e aparece direto na tela da TV.
                    </p>
                  </div>
                  <div className="border-2 border-[#ffe600] bg-black p-3">
                    <p className="text-xs font-black text-[#ffe600]">02 // ESCOLHA A MÚSICA</p>
                    <p className="mt-1 text-xs text-zinc-300">
                      Busque no catálogo e aperte CANTAR com um toque.
                    </p>
                  </div>
                  <div className="border-2 border-[#39ff14] bg-black p-3">
                    <p className="text-xs font-black text-[#39ff14]">03 // SUBA AO PALCO</p>
                    <p className="mt-1 text-xs text-zinc-300">
                      A fila anda sozinha e a TV chama você com contagem de 8s.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={completeIntro}
                  className="retro-btn mt-5 w-full cursor-pointer border-black bg-[#39ff14] py-3.5 text-sm font-black tracking-widest text-black uppercase hover:bg-[#5eff3d]"
                >
                  [ IR PARA CONTA &gt; ]
                </button>
              </div>
            )}
          </section>
        ) : !user ? (
          /* PORTÃO OBRIGATÓRIO: ENTRAR OU CRIAR CONTA */
          <section className="my-auto space-y-4">
            <header className="retro-box border-[#00f0ff] bg-[#111118] p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-black tracking-widest text-[#00f0ff] uppercase">
                    ACESSO DO CANTOR
                  </p>
                  <h1 className="text-xl font-black text-[#ffe600]">
                    {queue?.bar.name ?? 'SPOTKÊ BAR'}
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIntroStep(1);
                    setIntroSeen(false);
                  }}
                  className="retro-btn cursor-pointer border-zinc-700 bg-black px-2.5 py-1.5 text-[10px] font-bold text-zinc-300 uppercase hover:border-[#00f0ff]"
                >
                  REVER INTRO
                </button>
              </div>
            </header>

            <div className="retro-box border-[#ffe600] bg-[#111118] p-5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setAuthError(null);
                  }}
                  className={`retro-btn cursor-pointer py-2.5 text-xs font-black uppercase ${
                    authMode === 'login'
                      ? 'border-black bg-[#ffe600] text-black'
                      : 'border-zinc-700 bg-black text-zinc-400 hover:text-white'
                  }`}
                >
                  [ ENTRAR ]
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setAuthError(null);
                  }}
                  className={`retro-btn cursor-pointer py-2.5 text-xs font-black uppercase ${
                    authMode === 'register'
                      ? 'border-black bg-[#00f0ff] text-black'
                      : 'border-zinc-700 bg-black text-zinc-400 hover:text-white'
                  }`}
                >
                  [ CRIAR CONTA ]
                </button>
              </div>

              {authError && (
                <div className="mt-4 border-2 border-[#ff2a6d] bg-black px-3 py-2 text-xs font-bold text-[#ff2a6d]">
                  ERRO: {authError}
                </div>
              )}

              <form onSubmit={(e) => void handleAuthSubmit(e)} className="mt-4 space-y-3">
                {authMode === 'register' && (
                  <input
                    type="text"
                    required
                    placeholder="SEU NOME *"
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    className="w-full border-2 border-zinc-700 bg-black px-3.5 py-3 text-sm font-bold text-white placeholder:text-zinc-500 focus:border-[#00f0ff] focus:outline-none"
                  />
                )}
                <input
                  type="email"
                  required
                  placeholder="E-MAIL *"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  className="w-full border-2 border-zinc-700 bg-black px-3.5 py-3 text-sm font-bold text-white placeholder:text-zinc-500 focus:border-[#00f0ff] focus:outline-none"
                />
                <input
                  type="password"
                  required
                  minLength={authMode === 'register' ? 6 : 1}
                  placeholder={authMode === 'register' ? 'SENHA (MÍN. 6) *' : 'SENHA *'}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  className="w-full border-2 border-zinc-700 bg-black px-3.5 py-3 text-sm font-bold text-white placeholder:text-zinc-500 focus:border-[#00f0ff] focus:outline-none"
                />

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="retro-btn w-full cursor-pointer border-black bg-[#39ff14] py-3.5 text-sm font-black tracking-wider text-black uppercase hover:bg-[#61ff47] disabled:opacity-50"
                >
                  {authSubmitting
                    ? 'CARREGANDO...'
                    : authMode === 'register'
                      ? '[ CRIAR CONTA E ENTRAR ]'
                      : '[ ENTRAR ]'}
                </button>
              </form>

              <div className="mt-5 border-t-2 border-zinc-800 pt-4">
                <button
                  type="button"
                  disabled={authSubmitting}
                  onClick={() => void performLogin('isar@spotke.com.br', '123456')}
                  className="retro-btn w-full cursor-pointer border-[#00f0ff] bg-black py-2.5 text-xs font-black tracking-wider text-[#00f0ff] uppercase hover:bg-[#00f0ff] hover:text-black disabled:opacity-50"
                >
                  [ CONTA TESTE: ISAR ]
                </button>
                <p className="mt-2 text-center text-[11px] text-zinc-500">
                  TESTE: isar@spotke.com.br // SENHA: 123456
                </p>
              </div>
            </div>
          </section>
        ) : (
          /* APP PRINCIPAL PÓS-LOGIN */
          <>
            {/* Cabeçalho Arcade */}
            <header className="retro-box flex items-center justify-between gap-2 border-[#00f0ff] bg-[#111118] px-3.5 py-3">
              <div className="min-w-0">
                <p className="text-[10px] font-black tracking-widest text-[#00f0ff] uppercase">
                  P1 // {user.name}
                </p>
                <h1 className="truncate text-base font-black text-[#ffe600]">
                  {queue?.bar.name ?? 'SPOTKÊ BAR'}
                </h1>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={triggerArcadePulse}
                  className="retro-btn cursor-pointer border-[#b829ff] bg-black px-2.5 py-1.5 text-[11px] font-black text-[#b829ff] uppercase hover:bg-[#b829ff] hover:text-black"
                >
                  [ +BLOCO ]
                </button>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="retro-btn cursor-pointer border-zinc-700 bg-black px-2.5 py-1.5 text-[11px] font-bold text-zinc-300 uppercase hover:border-[#ff2a6d] hover:text-[#ff2a6d]"
                >
                  SAIR
                </button>
              </div>
            </header>

            {/* Monitor NO PALCO AGORA */}
            <section className="retro-box border-[#ffe600] bg-[#111118] p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-2.5 w-2.5 bg-[#39ff14]" />
                    <span className="text-[11px] font-black tracking-widest text-[#39ff14] uppercase">
                      NO PALCO AGORA
                    </span>
                  </div>
                  {queue?.nowPlaying ? (
                    <>
                      <p className="mt-1 truncate text-base font-black text-white">
                        {queue.nowPlaying.trackTitle}
                      </p>
                      <p className="text-xs font-bold text-[#00f0ff]">
                        CANTOR: {queue.nowPlaying.singerName}
                        {queue.nowPlaying.tableLabel ? ` [${queue.nowPlaying.tableLabel}]` : ''}
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-xs font-bold text-zinc-300">
                      PALCO LIVRE // ESCOLHA UMA MÚSICA ABAIXO
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleApplause()}
                  className="retro-btn shrink-0 cursor-pointer border-black bg-[#ff2a6d] px-3.5 py-2.5 text-xs font-black text-white uppercase hover:bg-[#ff4d84]"
                >
                  APLAUDIR {applausePulse > 0 ? `(${applausePulse})` : ''}
                </button>
              </div>
            </section>

            {/* Compositor Autoral */}
            {featuredComposerItem && (
              <section className="retro-box border-[#39ff14] bg-[#111118] p-3.5">
                <p className="text-[10px] font-black tracking-widest text-[#39ff14] uppercase">
                  [ ARTISTA AUTORAL ]
                </p>
                <p className="mt-1 text-xs text-zinc-200">
                  <strong>{featuredComposerItem.trackTitle}</strong> //{' '}
                  {featuredComposerItem.artistDisplay} ({featuredComposerItem.composerHandle})
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {featuredComposerItem.socialLinks.instagram && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleSocialClick(
                          featuredComposerItem.trackId,
                          'instagram',
                          featuredComposerItem.socialLinks.instagram,
                        )
                      }
                      className="retro-btn cursor-pointer border-[#39ff14] bg-black px-3 py-1.5 text-[11px] font-black text-[#39ff14] uppercase"
                    >
                      [ INSTAGRAM ]
                    </button>
                  )}
                  {featuredComposerItem.socialLinks.spotify && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleSocialClick(
                          featuredComposerItem.trackId,
                          'spotify',
                          featuredComposerItem.socialLinks.spotify,
                        )
                      }
                      className="retro-btn cursor-pointer border-[#39ff14] bg-black px-3 py-1.5 text-[11px] font-black text-[#39ff14] uppercase"
                    >
                      [ SPOTIFY ]
                    </button>
                  )}
                  {featuredComposerItem.socialLinks.tiktok && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleSocialClick(
                          featuredComposerItem.trackId,
                          'tiktok',
                          featuredComposerItem.socialLinks.tiktok,
                        )
                      }
                      className="retro-btn cursor-pointer border-[#39ff14] bg-black px-3 py-1.5 text-[11px] font-black text-[#39ff14] uppercase"
                    >
                      [ TIKTOK ]
                    </button>
                  )}
                </div>
                {engagedPlatform && (
                  <p className="mt-2 text-[10px] font-bold text-[#39ff14] uppercase">
                    CLIQUE REGISTRADO NO {engagedPlatform}.
                  </p>
                )}
              </section>
            )}

            {feedback && (
              <div
                className={`retro-box px-4 py-3 text-xs font-black uppercase ${
                  feedback.type === 'ok'
                    ? 'border-[#39ff14] bg-black text-[#39ff14]'
                    : 'border-[#ff2a6d] bg-black text-[#ff2a6d]'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Abas Quadradas */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('songs')}
                className={`retro-btn cursor-pointer py-3 text-xs font-black uppercase ${
                  activeTab === 'songs'
                    ? 'border-black bg-[#ffe600] text-black'
                    : 'border-zinc-700 bg-[#111118] text-zinc-300 hover:border-[#ffe600]'
                }`}
              >
                [ MÚSICAS ]
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('queue')}
                className={`retro-btn cursor-pointer py-3 text-xs font-black uppercase ${
                  activeTab === 'queue'
                    ? 'border-black bg-[#00f0ff] text-black'
                    : 'border-zinc-700 bg-[#111118] text-zinc-300 hover:border-[#00f0ff]'
                }`}
              >
                [ FILA ({totalQueueCount}) ]
              </button>
            </div>

            {activeTab === 'songs' ? (
              <section className="space-y-3">
                {/* Busca + Mesa + Filtro */}
                <div className="grid grid-cols-12 gap-2">
                  <input
                    type="search"
                    placeholder="BUSCAR MÚSICA OU ARTISTA..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="col-span-8 border-2 border-zinc-700 bg-[#111118] px-3 py-2.5 text-xs font-bold text-white placeholder:text-zinc-500 focus:border-[#00f0ff] focus:outline-none"
                  />
                  <input
                    type="text"
                    placeholder="MESA"
                    value={tableLabel}
                    onChange={(e) => setTableLabel(e.target.value)}
                    className="col-span-4 border-2 border-zinc-700 bg-[#111118] px-3 py-2.5 text-xs font-bold text-white placeholder:text-zinc-500 focus:border-[#ffe600] focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-zinc-400 uppercase">
                    CATÁLOGO ({catalog.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setOnlyOriginals((v) => !v)}
                    className={`retro-btn cursor-pointer px-3 py-1.5 text-[11px] font-black uppercase ${
                      onlyOriginals
                        ? 'border-black bg-[#39ff14] text-black'
                        : 'border-zinc-700 bg-[#111118] text-zinc-300'
                    }`}
                  >
                    {onlyOriginals ? '[ * AUTORAIS ]' : '[ AUTORAIS ]'}
                  </button>
                </div>

                {/* Lista Retrô de Músicas */}
                <div className="space-y-2.5">
                  {catalog.length === 0 ? (
                    <div className="retro-box border-zinc-700 bg-[#111118] p-5 text-center text-xs font-bold text-zinc-400 uppercase">
                      NENHUMA MÚSICA ENCONTRADA.
                    </div>
                  ) : (
                    catalog.map((track) => (
                      <div
                        key={track.trackId}
                        className="retro-box flex items-center justify-between gap-3 border-zinc-700 bg-[#111118] p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-sm font-black text-white">{track.title}</p>
                            {track.isOriginal && (
                              <span className="shrink-0 border border-[#ffe600] bg-black px-1.5 py-0.5 text-[9px] font-black text-[#ffe600] uppercase">
                                AUTORAL
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-zinc-400">
                            {track.artistDisplay} // {formatDuration(track.durationMs)}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={submittingId === track.trackId}
                          onClick={() => void handleRequestTrack(track)}
                          className="retro-btn shrink-0 cursor-pointer border-black bg-[#00f0ff] px-3.5 py-2 text-xs font-black text-black uppercase hover:bg-[#5ef6ff] disabled:opacity-50"
                        >
                          {submittingId === track.trackId ? '...' : 'CANTAR'}
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            ) : (
              <section className="retro-box space-y-3 border-[#00f0ff] bg-[#111118] p-4">
                <div className="flex items-center justify-between border-b-2 border-zinc-800 pb-2 text-xs font-bold uppercase">
                  <span className="text-zinc-400">SEUS PEDIDOS ATIVOS</span>
                  <span className="text-[#ffe600]">
                    {queue?.myActiveRequestsCount ?? 0}/{queue?.bar.maxActiveRequestsPerGuest ?? 2}
                  </span>
                </div>

                {!queue || (!queue.nowPlaying && queue.queued.length === 0) ? (
                  <p className="py-6 text-center text-xs font-bold text-zinc-500 uppercase">
                    FILA VAZIA // ESCOLHA NA ABA MÚSICAS
                  </p>
                ) : (
                  <ol className="space-y-2">
                    {queue.nowPlaying && (
                      <li className="flex items-center justify-between border-2 border-[#39ff14] bg-black px-3 py-2.5 text-xs">
                        <div className="min-w-0">
                          <span className="mr-2 font-black text-[#39ff14] uppercase">AGORA</span>
                          <span className="font-black text-white">
                            {queue.nowPlaying.trackTitle}
                          </span>
                          <span className="text-zinc-400"> // {queue.nowPlaying.singerName}</span>
                        </div>
                      </li>
                    )}
                    {queue.queued.map((item, idx) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between border-2 border-zinc-800 bg-black px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="mr-2 font-black text-[#ffe600]">
                            #{String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="font-bold text-white">{item.trackTitle}</span>
                          <span className="text-zinc-400"> // {item.singerName}</span>
                        </div>
                        {item.tableLabel && (
                          <span className="shrink-0 text-[10px] font-bold text-[#00f0ff] uppercase">
                            {item.tableLabel}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}

            <PhoneMicPanel barSlug={barSlug} />

            {/* Rodapé do Cardápio: Chamada para Compositores */}
            <footer className="retro-box mt-2 border-[#b829ff] bg-[#111118] p-4">
              <p className="text-[10px] font-black tracking-widest text-[#b829ff] uppercase">
                [ VOCÊ COMPÕE MÚSICAS? ]
              </p>
              <p className="mt-1 text-xs font-bold text-white">
                COLOQUE SUAS MÚSICAS NO SPOTKÊ!
              </p>
              <p className="mt-1 text-[11px] text-zinc-300">
                Envie sua obra, defina o tom oficial e receba royalties via Pix toda vez que o
                público cantar nos bares.
              </p>
              <a
                href="/compositor"
                className="retro-btn mt-3 inline-block cursor-pointer border-black bg-[#b829ff] px-3.5 py-2 text-[11px] font-black text-black uppercase hover:bg-[#cf6bff]"
              >
                [ ENVIAR MINHA MÚSICA &gt; ]
              </a>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
