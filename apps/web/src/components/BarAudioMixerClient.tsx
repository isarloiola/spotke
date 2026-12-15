'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

export type BarReverbPreset = 'dry' | 'pub' | 'stage' | 'hall';

export interface PhysicalMicGuide {
  micChannelLabel: string;
  micGainHint: string;
  micReverbHint: string;
  notes: string;
}

export interface BarAudioSettingsDto {
  barId: string;
  barSlug: string;
  musicGain: number;
  vocalGuideGain: number;
  reverbWet: number;
  reverbPreset: BarReverbPreset;
  pitchSemitones: number;
  phoneMicEnabled: boolean;
  phoneMicGain: number;
  physicalMicGuide: PhysicalMicGuide;
  updatedAt: string;
}

export interface MixerNowPlayingInfo {
  trackTitle: string;
  artistDisplay: string;
  singerName: string;
  tableLabel?: string;
}

interface BarAudioMixerClientProps {
  barSlug?: string;
  embedded?: boolean;
  nowPlaying?: MixerNowPlayingInfo | null;
}

const REVERB_PRESETS: Array<{
  id: BarReverbPreset;
  label: string;
  desc: string;
}> = [
  { id: 'dry', label: 'Seco', desc: 'Sem ambiência extra' },
  { id: 'pub', label: 'Bar', desc: 'Sala média íntima' },
  { id: 'stage', label: 'Palco', desc: 'Presença de show' },
  { id: 'hall', label: 'Salão', desc: 'Cauda longa ampla' },
];

const PITCH_STEPS = [-4, -3, -2, -1, 0, 1, 2, 3, 4] as const;

function formatPitchLabel(semitones: number): string {
  if (semitones === 0) return 'Tom Original (0)';
  return semitones > 0 ? `+${semitones} semitom(s)` : `${semitones} semitom(s)`;
}

export function BarAudioMixerClient({
  barSlug = 'bar-piloto',
  embedded = false,
  nowPlaying: externalNowPlaying,
}: BarAudioMixerClientProps) {
  const [settings, setSettings] = useState<BarAudioSettingsDto | null>(null);
  const [standaloneNowPlaying, setStandaloneNowPlaying] =
    useState<MixerNowPlayingInfo | null>(null);
  const [barName, setBarName] = useState('Spotkê Bar');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [guideDraft, setGuideDraft] = useState<PhysicalMicGuide>({
    micChannelLabel: '',
    micGainHint: '',
    micReverbHint: '',
    notes: '',
  });
  const [guideDirty, setGuideDirty] = useState(false);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guideDirtyRef = useRef(false);
  guideDirtyRef.current = guideDirty;

  const currentNowPlaying = embedded ? (externalNowPlaying ?? null) : standaloneNowPlaying;

  const hydrateFromSettings = useCallback((next: BarAudioSettingsDto) => {
    setSettings(next);
    if (!guideDirtyRef.current) {
      setGuideDraft(next.physicalMicGuide);
    }
  }, []);

  const fetchInitial = useCallback(async () => {
    try {
      const audioRes = await fetch(
        `/api/v1/bar/audio?barSlug=${encodeURIComponent(barSlug)}`,
        { cache: 'no-store' },
      );
      if (audioRes.ok) {
        const audioData = (await audioRes.json()) as { settings: BarAudioSettingsDto };
        hydrateFromSettings(audioData.settings);
      } else {
        setErrorMsg('Servidor não respondeu às configurações de áudio. Recarregue a página.');
      }

      if (!embedded) {
        const queueRes = await fetch(
          `/api/v1/bars/${encodeURIComponent(barSlug)}/queue`,
          { cache: 'no-store' },
        );
        if (queueRes.ok) {
          const queueData = (await queueRes.json()) as {
            bar?: { name?: string };
            nowPlaying?: MixerNowPlayingInfo | null;
          };
          if (queueData.bar?.name) setBarName(queueData.bar.name);
          setStandaloneNowPlaying(queueData.nowPlaying ?? null);
        }
      }
    } catch {
      setErrorMsg('Não foi possível carregar as configurações de áudio agora.');
    } finally {
      setLoading(false);
    }
  }, [barSlug, embedded, hydrateFromSettings]);

  useEffect(() => {
    void fetchInitial();

    const stream = new EventSource(`/api/v1/bars/${encodeURIComponent(barSlug)}/stream`);
    stream.addEventListener('audio.updated', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as {
          settings?: BarAudioSettingsDto;
        };
        if (payload?.settings) {
          hydrateFromSettings(payload.settings);
        }
      } catch {
        // Ignora evento malformado
      }
    });

    if (!embedded) {
      stream.addEventListener('queue.updated', () => {
        void fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, {
          cache: 'no-store',
        })
          .then((res) => (res.ok ? res.json() : null))
          .then((data: { nowPlaying?: MixerNowPlayingInfo | null } | null) => {
            if (data) setStandaloneNowPlaying(data.nowPlaying ?? null);
          })
          .catch(() => undefined);
      });
    }

    return () => {
      stream.close();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [barSlug, embedded, fetchInitial, hydrateFromSettings]);

  const sendPatch = useCallback(
    async (
      patch: {
        musicGain?: number;
        vocalGuideGain?: number;
        reverbWet?: number;
        reverbPreset?: BarReverbPreset;
        pitchSemitones?: number;
        phoneMicEnabled?: boolean;
        phoneMicGain?: number;
        resetDefaults?: boolean;
        physicalMicGuide?: PhysicalMicGuide;
      },
      feedbackText?: string,
    ) => {
      setSaving(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/v1/bar/audio', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barSlug, ...patch }),
        });
        const data = (await res.json()) as {
          settings?: BarAudioSettingsDto;
          error?: { message?: string };
        };
        if (!res.ok || !data.settings) {
          throw new Error(data.error?.message ?? 'Erro ao aplicar ajuste de som.');
        }
        if (patch.physicalMicGuide) {
          setGuideDirty(false);
        }
        hydrateFromSettings(data.settings);
        if (feedbackText) {
          setStatusMsg(feedbackText);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao atualizar mesa.');
      } finally {
        setSaving(false);
      }
    },
    [barSlug, hydrateFromSettings],
  );

  const scheduleSliderPatch = useCallback(
    (patch: { musicGain?: number; vocalGuideGain?: number; reverbWet?: number; reverbPreset?: BarReverbPreset }) => {
      setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        void sendPatch(patch);
      }, 110);
    },
    [sendPatch],
  );

  const handleStepPitch = useCallback(
    (nextPitch: number) => {
      if (!settings) return;
      const clamped = Math.max(-4, Math.min(4, Math.round(nextPitch)));
      setSettings({ ...settings, pitchSemitones: clamped });
      void sendPatch(
        { pitchSemitones: clamped },
        `Tom atualizado para ${formatPitchLabel(clamped)}.`,
      );
    },
    [sendPatch, settings],
  );

  const handleSelectPreset = useCallback(
    (preset: BarReverbPreset) => {
      if (!settings) return;
      const nextWet =
        preset === 'dry'
          ? 0
          : settings.reverbWet === 0
            ? 0.2
            : settings.reverbWet;
      setSettings({ ...settings, reverbPreset: preset, reverbWet: nextWet });
      void sendPatch(
        { reverbPreset: preset, reverbWet: nextWet },
        preset === 'dry' ? 'Reverb desligado (Seco).' : `Ambiência ${preset.toUpperCase()} aplicada.`,
      );
    },
    [sendPatch, settings],
  );

  const handleRestoreDefaults = useCallback(() => {
    void sendPatch({ resetDefaults: true }, 'Padrão de áudio do bar restaurado.');
  }, [sendPatch]);

  const handleSaveMicGuide = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      void sendPatch(
        { physicalMicGuide: guideDraft },
        'Referência da mesa física salva com sucesso.',
      );
    },
    [guideDraft, sendPatch],
  );

  if (loading || !settings) {
    return (
      <div className={embedded ? 'py-10 text-center text-zinc-400' : 'mx-auto max-w-6xl px-6 py-10 text-zinc-400'}>
        {loading ? 'Carregando mesa de som e microfone...' : (errorMsg ?? 'Mesa de som indisponível no momento.')}
      </div>
    );
  }

  const musicPct = Math.round(settings.musicGain * 100);
  const vocalPct = Math.round(settings.vocalGuideGain * 100);
  const reverbPct = Math.round(settings.reverbWet * 100);

  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-6xl space-y-6 px-6 py-8'}>
      {!embedded && (
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
          <div>
            <span className="text-xs font-bold tracking-widest text-emerald-400 uppercase">
              Mesa de Som & Microfone
            </span>
            <h1 className="text-3xl font-black text-white">{barName}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/bar"
              className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-zinc-800"
            >
              ← Voltar para Fila & Operação
            </Link>
          </div>
        </header>
      )}

      {(statusMsg || errorMsg) && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-sm ${
            errorMsg
              ? 'border-red-800/60 bg-red-950/50 text-red-200'
              : 'border-emerald-700/60 bg-emerald-950/40 text-emerald-200'
          }`}
        >
          <span>{errorMsg ?? statusMsg}</span>
          <button
            type="button"
            onClick={() => {
              setStatusMsg(null);
              setErrorMsg(null);
            }}
            className="text-xs font-semibold opacity-80 hover:opacity-100"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Faixa atual + Controle de Tom */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold tracking-wider text-amber-400 uppercase">
              Tom da Música Atual (Pitch em Tempo Real)
            </p>
            {currentNowPlaying ? (
              <div className="mt-1">
                <h2 className="text-xl font-black text-white">
                  {currentNowPlaying.trackTitle}
                </h2>
                <p className="text-sm text-zinc-400">
                  {currentNowPlaying.artistDisplay} · Cantando:{' '}
                  <strong className="text-zinc-200">{currentNowPlaying.singerName}</strong>
                  {currentNowPlaying.tableLabel ? ` (${currentNowPlaying.tableLabel})` : ''}
                </p>
              </div>
            ) : (
              <p className="mt-1 text-sm text-zinc-400">
                Nenhuma música tocando agora — ajustes ficam salvos para o palco.
              </p>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                saving
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-emerald-500/15 text-emerald-300'
              }`}
            >
              {saving ? 'Sincronizando TV...' : 'Sincronizado com o Palco'}
            </span>
            <button
              type="button"
              onClick={handleRestoreDefaults}
              className="rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-xs font-bold text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800"
            >
              Restaurar Padrão do Bar
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-4 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={settings.pitchSemitones <= -4}
              onClick={() => handleStepPitch(settings.pitchSemitones - 1)}
              className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-black text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              − Descer Tom
            </button>

            <button
              type="button"
              onClick={() => handleStepPitch(0)}
              className={`rounded-xl border px-4 py-2.5 text-sm font-bold ${
                settings.pitchSemitones === 0
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
              }`}
            >
              Original (0)
            </button>

            <button
              type="button"
              disabled={settings.pitchSemitones >= 4}
              onClick={() => handleStepPitch(settings.pitchSemitones + 1)}
              className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-black text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              + Subir Tom
            </button>
          </div>

          <div className="flex flex-col items-start gap-2 md:items-end">
            <span className="text-lg font-black text-amber-300">
              {formatPitchLabel(settings.pitchSemitones)}
            </span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Escala direta de semitons">
              {PITCH_STEPS.map((step) => {
                const active = settings.pitchSemitones === step;
                return (
                  <button
                    key={step}
                    type="button"
                    onClick={() => handleStepPitch(step)}
                    aria-pressed={active}
                    className={`h-8 min-w-[2.1rem] rounded-lg px-2 text-xs font-bold transition ${
                      active
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
                    }`}
                  >
                    {step > 0 ? `+${step}` : step}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <p className="mt-2.5 text-xs text-zinc-500">
          O tom volta automaticamente para Original (0) quando a próxima música da fila entra no palco.
        </p>
      </section>

      {/* Canais da Mesa: Ganho da Música, Ganho da Voz Guia, Reverb */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Canal 1: Ganho da Música */}
        <section className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold tracking-wider text-emerald-400 uppercase">
                Canal 1 · Instrumental
              </span>
              <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-sm font-black text-emerald-300">
                {musicPct}%
              </span>
            </div>
            <h3 className="mt-1 text-lg font-bold text-white">Ganho da Música</h3>
            <p className="mt-1 text-xs text-zinc-400">
              Volume da base instrumental na TV sem alterar o microfone da mesa física.
            </p>

            <div className="mt-5 space-y-3">
              <label htmlFor="mixer-music-gain" className="sr-only">
                Ganho da Música
              </label>
              <input
                id="mixer-music-gain"
                type="range"
                min={0}
                max={1.25}
                step={0.05}
                value={settings.musicGain}
                onChange={(e) => scheduleSliderPatch({ musicGain: Number(e.target.value) })}
                className="w-full accent-emerald-500"
              />
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 via-emerald-400 to-amber-400 transition-all"
                  style={{ width: `${Math.min(100, Math.round((settings.musicGain / 1.25) * 100))}%` }}
                />
              </div>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-4 gap-1.5">
            {[
              { label: 'Mudo', value: 0 },
              { label: '80%', value: 0.8 },
              { label: '100%', value: 1 },
              { label: '115%', value: 1.15 },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  void sendPatch({ musicGain: preset.value }, `Ganho da música em ${preset.label}.`)
                }
                className={`rounded-lg border py-1.5 text-xs font-bold ${
                  Math.abs(settings.musicGain - preset.value) < 0.02
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </section>

        {/* Canal 2: Ganho da Guia Vocal */}
        <section className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold tracking-wider text-cyan-400 uppercase">
                Canal 2 · Guia Vocal
              </span>
              <span className="rounded-lg bg-cyan-500/15 px-2.5 py-1 text-sm font-black text-cyan-300">
                {vocalPct}%
              </span>
            </div>
            <h3 className="mt-1 text-lg font-bold text-white">Ganho da Voz (Guia)</h3>
            <p className="mt-1 text-xs text-zinc-400">
              Volume da voz original de apoio na faixa para ajudar quem está cantando.
            </p>

            <div className="mt-5 space-y-3">
              <label htmlFor="mixer-vocal-gain" className="sr-only">
                Ganho da Voz Guia
              </label>
              <input
                id="mixer-vocal-gain"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.vocalGuideGain}
                onChange={(e) => scheduleSliderPatch({ vocalGuideGain: Number(e.target.value) })}
                className="w-full accent-cyan-500"
              />
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-sky-400 transition-all"
                  style={{ width: `${vocalPct}%` }}
                />
              </div>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-4 gap-1.5">
            {[
              { label: '0%', value: 0 },
              { label: '25%', value: 0.25 },
              { label: '55%', value: 0.55 },
              { label: '100%', value: 1 },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  void sendPatch(
                    { vocalGuideGain: preset.value },
                    `Ganho da voz guia em ${preset.label}.`,
                  )
                }
                className={`rounded-lg border py-1.5 text-xs font-bold ${
                  Math.abs(settings.vocalGuideGain - preset.value) < 0.02
                    ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </section>

        {/* Canal 3: Reverb / Ambiência */}
        <section className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold tracking-wider text-violet-400 uppercase">
                Canal 3 · Ambiência
              </span>
              <span className="rounded-lg bg-violet-500/15 px-2.5 py-1 text-sm font-black text-violet-300">
                {settings.reverbPreset === 'dry' ? 'Seco' : `${reverbPct}%`}
              </span>
            </div>
            <h3 className="mt-1 text-lg font-bold text-white">Reverb do Palco</h3>
            <p className="mt-1 text-xs text-zinc-400">
              Adiciona espacialidade à música reproduzida pela TV para colar com a sala.
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2">
              {REVERB_PRESETS.map((preset) => {
                const active = settings.reverbPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    aria-pressed={active}
                    className={`rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? 'border-violet-500 bg-violet-500/20 text-white'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    <div className="text-xs font-bold">{preset.label}</div>
                    <div className="text-[11px] text-zinc-400">{preset.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <label htmlFor="mixer-reverb-wet">Intensidade (Wet)</label>
              <span>{reverbPct}% (máx. 60%)</span>
            </div>
            <input
              id="mixer-reverb-wet"
              type="range"
              min={0}
              max={0.6}
              step={0.02}
              value={settings.reverbPreset === 'dry' ? 0 : settings.reverbWet}
              onChange={(e) => {
                const nextWet = Number(e.target.value);
                const nextPreset: BarReverbPreset =
                  nextWet === 0
                    ? 'dry'
                    : settings.reverbPreset === 'dry'
                      ? 'pub'
                      : settings.reverbPreset;
                scheduleSliderPatch({ reverbWet: nextWet, reverbPreset: nextPreset });
              }}
              className="w-full accent-violet-500"
            />
          </div>
        </section>
      </div>

      {/* Microfone pelo celular (experimental) */}
      <section className="rounded-2xl border border-amber-500/30 bg-zinc-900/60 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <span className="text-xs font-bold tracking-wider text-amber-400 uppercase">
              Experimental · Com atraso
            </span>
            <h3 className="mt-1 text-xl font-black text-white">Microfone pelo celular do cliente</h3>
            <p className="mt-1 text-sm text-zinc-400">
              Libera no cardápio o botão "Usar celular como microfone". A voz vai por Wi-Fi até a TV
              (≈ 0,2 a 0,4 s de atraso). Para uso sério, prefira microfone ligado direto no PC ou na
              mesa. O celular só transmite em conexão segura (HTTPS).
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-3 text-sm font-bold text-zinc-200">
            <input
              type="checkbox"
              checked={settings.phoneMicEnabled}
              onChange={(e) =>
                void sendPatch(
                  { phoneMicEnabled: e.target.checked },
                  e.target.checked
                    ? 'Microfone pelo celular liberado no cardápio.'
                    : 'Microfone pelo celular desativado.',
                )
              }
              className="h-5 w-5 accent-amber-500"
            />
            {settings.phoneMicEnabled ? 'Ativado' : 'Desativado'}
          </label>
        </div>
        <div className="mt-4">
          <label htmlFor="phone-mic-gain" className="flex justify-between text-xs text-zinc-400">
            <span>Volume da voz do celular na TV</span>
            <span>{Math.round(settings.phoneMicGain * 100)}%</span>
          </label>
          <input
            id="phone-mic-gain"
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={settings.phoneMicGain}
            onChange={(e) => {
              const v = Number(e.target.value);
              setSettings({ ...settings, phoneMicGain: v });
              if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
              debounceTimerRef.current = setTimeout(() => void sendPatch({ phoneMicGain: v }), 110);
            }}
            className="mt-1 w-full accent-amber-500"
          />
        </div>
      </section>

      {/* Guia do Microfone Físico — Regra crítica de Latência Zero */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 pb-4">
          <div>
            <span className="text-xs font-bold tracking-wider text-emerald-400 uppercase">
              Arquitetura de Latência Zero
            </span>
            <h3 className="mt-1 text-xl font-black text-white">
              Configuração dos Microfones Físicos (Mesa de Som Analógica)
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              Os microfones nunca passam pelo navegador ou pela TV Box para evitar atraso (delay).
              Eles entram direto na mesa analógica junto com a saída P2/HDMI da TV.
            </p>
          </div>
        </div>

        {/* Diagrama de ligação */}
        <div className="mt-5 grid gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-xs md:grid-cols-5 md:items-center">
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
            <div className="font-bold text-emerald-300">1. Microfones (A / B)</div>
            <div className="mt-1 text-zinc-400">Cabos XLR ou P10 direto nos canais da mesa física</div>
          </div>
          <div className="hidden text-center font-bold text-zinc-500 md:block">+</div>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
            <div className="font-bold text-amber-300">2. Saída da TV / Player</div>
            <div className="mt-1 text-zinc-400">Cabo P2/RCA para o canal Line Stereo da mesa</div>
          </div>
          <div className="hidden text-center font-bold text-zinc-500 md:block">→</div>
          <div className="rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-3">
            <div className="font-bold text-white">3. Mesa de Som + Caixas</div>
            <div className="mt-1 text-emerald-200">Ganho e Reverb de voz em tempo real (0 ms de atraso)</div>
          </div>
        </div>

        {/* Passo a passo: fone condensador na entrada P2 (Rosa) da placa-mãe */}
        <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <h4 className="text-sm font-black text-amber-300">
            Sem mesa de som? Fone condensador no P2 da placa-mãe (Ouvir este dispositivo)
          </h4>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-zinc-300">
            <li>Plugue o fone na entrada de microfone (rosa) do PC.</li>
            <li>
              Painel de Som do Windows → aba <strong>Gravação</strong> → duplo clique em{' '}
              <strong>Microfone</strong>.
            </li>
            <li>
              Aba <strong>Ouvir</strong> → marque <strong>Ouvir este dispositivo</strong> e escolha a
              saída das caixas/TV → <strong>Aplicar</strong>.
            </li>
            <li>
              Aba <strong>Níveis</strong> → ajuste o microfone e, se a voz estiver baixa, o{' '}
              <strong>Reforço do microfone</strong> (+10 a +20 dB para condensador).
            </li>
            <li>
              Use fones fechados ou fique longe das caixas para evitar microfonia (apito).
            </li>
          </ol>
          <p className="mt-2 text-xs text-zinc-400">
            O Windows faz esse roteamento, não o navegador: o atraso é baixo. O reverb, ganho da voz
            e tom deste painel afetam só a música; o ajuste do seu microfone fica nos Níveis do
            Windows.
          </p>
        </div>

        {/* Formulário editável de presets anotados da mesa física */}
        <form onSubmit={handleSaveMicGuide} className="mt-5 grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="guide-channels" className="block text-xs font-semibold text-zinc-300">
              Canais dos Microfones na Mesa
            </label>
            <input
              id="guide-channels"
              type="text"
              maxLength={80}
              value={guideDraft.micChannelLabel}
              onChange={(e) => {
                setGuideDirty(true);
                setGuideDraft((g) => ({ ...g, micChannelLabel: e.target.value }));
              }}
              className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label htmlFor="guide-gain" className="block text-xs font-semibold text-zinc-300">
              Referência de Ganho (Trim) na Mesa Física
            </label>
            <input
              id="guide-gain"
              type="text"
              maxLength={140}
              value={guideDraft.micGainHint}
              onChange={(e) => {
                setGuideDirty(true);
                setGuideDraft((g) => ({ ...g, micGainHint: e.target.value }));
              }}
              className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label htmlFor="guide-reverb" className="block text-xs font-semibold text-zinc-300">
              Referência de Reverb / FX do Microfone na Mesa
            </label>
            <input
              id="guide-reverb"
              type="text"
              maxLength={140}
              value={guideDraft.micReverbHint}
              onChange={(e) => {
                setGuideDirty(true);
                setGuideDraft((g) => ({ ...g, micReverbHint: e.target.value }));
              }}
              className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label htmlFor="guide-notes" className="block text-xs font-semibold text-zinc-300">
              Observações para a Equipe do Bar
            </label>
            <input
              id="guide-notes"
              type="text"
              maxLength={280}
              value={guideDraft.notes}
              onChange={(e) => {
                setGuideDirty(true);
                setGuideDraft((g) => ({ ...g, notes: e.target.value }));
              }}
              className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
          </div>

          <div className="flex items-center justify-end gap-3 md:col-span-2">
            {guideDirty && (
              <span className="text-xs text-amber-300">Alterações não salvas no guia físico</span>
            )}
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              Salvar Referência da Mesa Física
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
