import { useState } from 'react';
import type { KaraokeEngineState } from '@spotke/audio-engine';
import { PITCH_MAX_SEMITONES, PITCH_MIN_SEMITONES } from '@spotke/shared';
import type { CachedTrackRecord } from '../storage/db.js';
import type { StorageDiagnostics } from '../storage/opfs.js';

export interface OperatorDockProps {
  open: boolean;
  isOnline: boolean;
  syncConnected: boolean;
  isPaired: boolean;
  apiBaseUrl: string;
  pairingCode: string | null;
  engineState: KaraokeEngineState;
  catalog: CachedTrackRecord[];
  storageDiagnostics: StorageDiagnostics | null;
  pendingOutboxCount: number;
  lastSyncMessage: string | null;
  onClose: () => void;
  onPlay: () => void;
  onPause: () => void;
  onRestart: () => void;
  onSkip: () => void;
  onChangeVocalGuide: (gain: number) => void;
  onChangePitch: (semitones: number) => void;
  onAddTrackToQueue: (trackId: string, singerName: string, tableLabel: string) => void;
  onFlushOutbox: () => void;
  onSaveApiUrl: (url: string) => void;
  onStartPairing: () => void;
  onUnpairDevice: () => void;
}

export function OperatorDock({
  open,
  isOnline,
  syncConnected,
  isPaired,
  apiBaseUrl,
  pairingCode,
  engineState,
  catalog,
  storageDiagnostics,
  pendingOutboxCount,
  lastSyncMessage,
  onClose,
  onPlay,
  onPause,
  onRestart,
  onSkip,
  onChangeVocalGuide,
  onChangePitch,
  onAddTrackToQueue,
  onFlushOutbox,
  onSaveApiUrl,
  onStartPairing,
  onUnpairDevice,
}: OperatorDockProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [singerName, setSingerName] = useState('');
  const [tableLabel, setTableLabel] = useState('Mesa 01');
  const [apiUrlInput, setApiUrlInput] = useState(apiBaseUrl);

  if (!open) return null;

  const filteredCatalog = catalog.filter((track) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      track.title.toLowerCase().includes(q) ||
      track.artistDisplay.toLowerCase().includes(q) ||
      track.genre.toLowerCase().includes(q)
    );
  });

  const vocalPct = Math.round(engineState.vocalGuideGain * 100);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-md flex-col border-l border-zinc-800 bg-zinc-950 p-6 text-zinc-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
          <div>
            <h2 className="text-lg font-extrabold text-white">Painel do Operador / Garçom</h2>
            <p className="text-xs text-zinc-400">
              Controles instantâneos locais (atalho: tecla O)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-800"
          >
            Fechar
          </button>
        </div>

        <div className="mt-5 flex-1 space-y-6 overflow-y-auto pr-1">
          {/* Transporte */}
          <section className="space-y-2">
            <h3 className="text-xs font-bold tracking-wider text-zinc-400 uppercase">
              Controle de Reprodução
            </h3>
            <div className="grid grid-cols-4 gap-2">
              {engineState.status === 'playing' ? (
                <button
                  type="button"
                  onClick={onPause}
                  className="cursor-pointer rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-zinc-950 hover:bg-amber-400"
                >
                  Pausar
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onPlay}
                  className="cursor-pointer rounded-lg bg-emerald-500 px-3 py-2 text-xs font-bold text-zinc-950 hover:bg-emerald-400"
                >
                  Tocar
                </button>
              )}
              <button
                type="button"
                onClick={onRestart}
                className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold hover:bg-zinc-800"
              >
                Reiniciar
              </button>
              <button
                type="button"
                onClick={onSkip}
                className="col-span-2 cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold hover:bg-zinc-800"
              >
                Pular / Encerrar Faixa
              </button>
            </div>
          </section>

          {/* Guia vocal independente */}
          <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wider text-zinc-300 uppercase">
                Volume da Guia Vocal
              </h3>
              <span className="text-sm font-bold text-amber-400">{vocalPct}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={vocalPct}
              onChange={(e) => onChangeVocalGuide(Number(e.target.value) / 100)}
              className="w-full accent-amber-500"
            />
            <div className="grid grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={() => onChangeVocalGuide(0)}
                className="cursor-pointer rounded border border-zinc-700 py-1 text-xs hover:bg-zinc-800"
              >
                Sem Guia (0%)
              </button>
              <button
                type="button"
                onClick={() => onChangeVocalGuide(0.25)}
                className="cursor-pointer rounded border border-zinc-700 py-1 text-xs hover:bg-zinc-800"
              >
                Suave (25%)
              </button>
              <button
                type="button"
                onClick={() => onChangeVocalGuide(0.75)}
                className="cursor-pointer rounded border border-zinc-700 py-1 text-xs hover:bg-zinc-800"
              >
                Apoio (75%)
              </button>
            </div>
          </section>

          {/* Controle de Tom */}
          <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wider text-zinc-300 uppercase">
                Controle de Tom (Semitons)
              </h3>
              <span className="text-sm font-bold text-amber-400">
                {engineState.pitchSemitones > 0
                  ? `+${engineState.pitchSemitones}`
                  : engineState.pitchSemitones}{' '}
                st
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={engineState.pitchSemitones <= PITCH_MIN_SEMITONES}
                onClick={() => onChangePitch(engineState.pitchSemitones - 1)}
                className="flex-1 cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 py-2 text-sm font-bold hover:bg-zinc-800 disabled:opacity-40"
              >
                -1 Tom
              </button>
              <button
                type="button"
                onClick={() => onChangePitch(0)}
                className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold hover:bg-zinc-800"
              >
                Original (0)
              </button>
              <button
                type="button"
                disabled={engineState.pitchSemitones >= PITCH_MAX_SEMITONES}
                onClick={() => onChangePitch(engineState.pitchSemitones + 1)}
                className="flex-1 cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 py-2 text-sm font-bold hover:bg-zinc-800 disabled:opacity-40"
              >
                +1 Tom
              </button>
            </div>
            <p className="text-[11px] text-zinc-400">
              Motor de tom: <code className="text-zinc-300">{engineState.capabilities.pitchBackend}</code>
              {!engineState.capabilities.pitchShiftingAvailable &&
                ' (AudioWorklet indisponível neste ambiente)'}
            </p>
          </section>

          {/* Conexão ao vivo & Pareamento com /bar */}
          <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold tracking-wider text-zinc-300 uppercase">
                Conexão &amp; Pareamento do Bar
              </h3>
              <span className={syncConnected ? 'font-bold text-emerald-400' : 'text-amber-400'}>
                {syncConnected ? 'Ao vivo' : 'Offline'}
              </span>
            </div>

            <div className="flex gap-2">
              <input
                type="url"
                placeholder="http://localhost:3000"
                value={apiUrlInput}
                onChange={(e) => setApiUrlInput(e.target.value)}
                className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
              />
              <button
                type="button"
                onClick={() => onSaveApiUrl(apiUrlInput)}
                className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 font-semibold hover:border-amber-500"
              >
                Conectar
              </button>
            </div>

            {isPaired ? (
              <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
                <span className="font-semibold text-emerald-300">
                  TV pareada (Heartbeat + Outbox ativos)
                </span>
                <button
                  type="button"
                  onClick={onUnpairDevice}
                  className="cursor-pointer text-[11px] text-zinc-400 underline"
                >
                  Desvincular
                </button>
              </div>
            ) : pairingCode ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-center">
                <p className="text-[11px] text-amber-200">
                  Digite este código em <strong>/bar → Parear TV Box</strong>:
                </p>
                <p className="mt-1 text-2xl font-black tracking-[0.25em] text-amber-400">
                  {pairingCode}
                </p>
              </div>
            ) : (
              <button
                type="button"
                onClick={onStartPairing}
                className="w-full cursor-pointer rounded-lg bg-sky-500 py-2 font-extrabold text-zinc-950 hover:bg-sky-400"
              >
                Gerar Código de Pareamento (6 dígitos)
              </button>
            )}
          </section>

          {/* Adição manual offline */}
          <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <h3 className="text-xs font-bold tracking-wider text-zinc-300 uppercase">
              Adicionar Pedido (Catálogo Local)
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Nome do cantor"
                value={singerName}
                onChange={(e) => setSingerName(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-white placeholder:text-zinc-500"
              />
              <input
                type="text"
                placeholder="Mesa (ex.: Mesa 05)"
                value={tableLabel}
                onChange={(e) => setTableLabel(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-white placeholder:text-zinc-500"
              />
            </div>
            <input
              type="search"
              placeholder="Buscar música ou artista em cache..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-white placeholder:text-zinc-500"
            />
            <div className="max-h-40 space-y-2 overflow-y-auto">
              {filteredCatalog.map((track) => (
                <div
                  key={track.trackId}
                  className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2"
                >
                  <div className="min-w-0 pr-2">
                    <p className="truncate text-xs font-bold text-white">{track.title}</p>
                    <p className="truncate text-[11px] text-zinc-400">
                      {track.artistDisplay} · {track.genre}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onAddTrackToQueue(
                        track.trackId,
                        singerName.trim() || 'Balcão',
                        tableLabel.trim() || 'Salão',
                      )
                    }
                    className="shrink-0 cursor-pointer rounded bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-zinc-950 hover:bg-amber-400"
                  >
                    + Fila
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Diagnóstico Offline & Outbox */}
          <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-xs">
            <h3 className="font-bold tracking-wider text-zinc-300 uppercase">
              Diagnóstico Offline &amp; Outbox
            </h3>
            <p className="text-zinc-400">
              Rede: <strong className="text-zinc-200">{isOnline ? 'Conectado' : 'Offline'}</strong>{' '}
              · Persistência:{' '}
              <strong className="text-zinc-200">
                {storageDiagnostics?.persisted ? 'Protegida' : 'Padrão'}
              </strong>{' '}
              ({storageDiagnostics?.backend ?? 'verificando'})
            </p>
            <p className="text-zinc-400">
              Eventos de execução pendentes no Outbox:{' '}
              <strong className="text-amber-400">{pendingOutboxCount}</strong>
            </p>
            <button
              type="button"
              onClick={onFlushOutbox}
              className="w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-950 py-2 font-semibold text-zinc-200 hover:border-amber-500"
            >
              Sincronizar Outbox Agora
            </button>
            {lastSyncMessage && <p className="text-[11px] text-zinc-400">{lastSyncMessage}</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
