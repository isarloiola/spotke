import { useEffect, useRef, useState } from 'react';
import type { KaraokeEngineState } from '@spotke/audio-engine';
import type { CachedTrackRecord, PlayerConfigState } from '../storage/db.js';
import type { StorageDiagnostics } from '../storage/opfs.js';
import {
  isLicenseNoticeExpired,
  type PackageImportSummary,
} from '../storage/package-manager.js';

export interface OperatorDockProps {
  open: boolean;
  isOnline: boolean;
  syncConnected: boolean;
  isPaired: boolean;
  apiBaseUrl: string;
  pairingCode: string | null;
  engineState: KaraokeEngineState;
  catalog: CachedTrackRecord[];
  playerConfig: PlayerConfigState | null;
  packageStatus: {
    type: 'ok' | 'err';
    message: string;
    summary?: PackageImportSummary;
  } | null;
  packageBusy: boolean;
  storageDiagnostics: StorageDiagnostics | null;
  pendingOutboxCount: number;
  lastSyncMessage: string | null;
  onClose: () => void;
  onImportPackage: (file: File) => void;
  onExportBackup: () => void;
  onPlay: () => void;
  onPause: () => void;
  onRestart: () => void;
  onSkip: () => void;
  onChangeVocalGuide: (gain: number) => void;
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
  playerConfig,
  packageStatus,
  packageBusy,
  storageDiagnostics,
  pendingOutboxCount,
  lastSyncMessage,
  onClose,
  onImportPackage,
  onExportBackup,
  onPlay,
  onPause,
  onRestart,
  onSkip,
  onChangeVocalGuide,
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setApiUrlInput(apiBaseUrl);
  }, [apiBaseUrl]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const licenseExpired = isLicenseNoticeExpired(playerConfig?.licenseNotice);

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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="operator-dock-title"
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-zinc-800 bg-zinc-950 p-6 text-zinc-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
          <div>
            <h2 id="operator-dock-title" className="text-lg font-extrabold text-white">
              Bastidores da TV
            </h2>
            <p className="text-xs text-zinc-400">
              A fila anda sozinha — use apenas em ajustes ou emergência (tecla O)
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
          {/* Importação e Backup Local (.spotke) */}
          <section className="space-y-3 rounded-xl border border-amber-500/35 bg-amber-500/5 p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold tracking-wider text-amber-300 uppercase">
                Pacotes Offline (.spotke)
              </h3>
              <span className="rounded bg-zinc-900 px-2 py-0.5 text-[11px] font-bold text-zinc-200">
                Catálogo v{playerConfig?.importedCatalogVersion ?? 0} · {catalog.length} faixa(s)
              </span>
            </div>

            {licenseExpired && (
              <div className="rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-[11px] text-amber-200">
                Aviso administrativo: a licença informada no último pacote venceu em{' '}
                {new Date(playerConfig!.licenseNotice!.expiresAt!).toLocaleDateString('pt-BR')}. O
                player continua funcionando normalmente durante a noite.
              </div>
            )}

            <p className="text-[11px] text-zinc-400">
              {playerConfig?.lastImportedAt
                ? `Última atualização em ${new Date(playerConfig.lastImportedAt).toLocaleString('pt-BR')}`
                : 'Importe um arquivo .spotke por pen drive para tocar 100% sem internet.'}
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".spotke,.zip"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onImportPackage(file);
                }
                e.target.value = '';
              }}
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={packageBusy}
                onClick={() => fileInputRef.current?.click()}
                className="cursor-pointer rounded-lg bg-amber-500 px-3 py-2 font-extrabold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {packageBusy ? 'Processando...' : 'Importar pacote'}
              </button>
              <button
                type="button"
                disabled={packageBusy || catalog.length === 0}
                onClick={onExportBackup}
                className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-bold text-zinc-100 hover:border-sky-400 disabled:opacity-40"
              >
                Exportar backup
              </button>
            </div>

            {packageStatus && (
              <div
                role={packageStatus.type === 'err' ? 'alert' : 'status'}
                aria-live="polite"
                className={`rounded-lg border px-3 py-2 text-[11px] ${
                  packageStatus.type === 'ok'
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                }`}
              >
                <p className="font-bold">{packageStatus.message}</p>
                {packageStatus.summary?.warnings.map((w, idx) => (
                  <p key={idx} className="mt-1 text-amber-300">
                    {w}
                  </p>
                ))}
              </div>
            )}
          </section>

          {/* Transporte de emergência */}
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
                  Retomar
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
                Pular Música Atual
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
              aria-label="Volume da guia vocal"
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
                aria-label="URL do servidor Spotkê"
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
            {apiBaseUrl && (
              <button
                type="button"
                onClick={() => {
                  setApiUrlInput('');
                  onSaveApiUrl('');
                }}
                className="cursor-pointer text-[11px] text-zinc-400 underline hover:text-zinc-200"
              >
                Modo 100% Offline (limpar URL do servidor)
              </button>
            )}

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
              Adicionar Pedido pelo Balcão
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
              · Armazenamento:{' '}
              <strong className="text-zinc-200">
                {storageDiagnostics?.persisted ? 'Protegido' : 'Padrão'}
              </strong>{' '}
              ({storageDiagnostics?.backend ?? 'verificando'}) · {catalog.length} faixas em cache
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
            {lastSyncMessage && (
              <p role="status" aria-live="polite" className="text-[11px] text-zinc-400">
                {lastSyncMessage}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
