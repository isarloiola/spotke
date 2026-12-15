'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_ADMIN_PROFILE } from '@/lib/admin-profile';
import type { ExportPreviewResult } from '@/lib/package-export-service';
import type { CatalogExportRecord } from '@/lib/studio-persistence';

interface BarOption {
  id: string;
  slug: string;
  name: string;
  city: string;
  state: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PackageExportClient() {
  const [bars, setBars] = useState<BarOption[]>([]);
  const [selectedBarId, setSelectedBarId] = useState<string>('');
  const [mode, setMode] = useState<'full' | 'delta'>('full');
  const [createdBy, setCreatedBy] = useState<string>(DEFAULT_ADMIN_PROFILE.handle);
  const [preview, setPreview] = useState<ExportPreviewResult | null>(null);
  const [history, setHistory] = useState<CatalogExportRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const [newBarName, setNewBarName] = useState('');
  const [newBarCity, setNewBarCity] = useState('');
  const [creatingBar, setCreatingBar] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [lastExportSummary, setLastExportSummary] = useState<{
    filename: string;
    sizeBytes: number;
    trackCount: number;
    tombstoneCount: number;
    catalogVersion: number;
    packageId: string;
  } | null>(null);

  const loadPreview = useCallback(async (barId: string, exportMode: 'full' | 'delta') => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ mode: exportMode });
      if (barId) qs.set('targetBarId', barId);
      const res = await fetch(`/api/v1/packages/export?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        bars: BarOption[];
        preview: ExportPreviewResult;
        history: CatalogExportRecord[];
      };
      setBars(data.bars);
      setPreview(data.preview);
      setHistory(data.history);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPreview(selectedBarId, mode);
  }, [selectedBarId, mode, loadPreview]);

  const handleCreateBar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBarName.trim()) return;
    setCreatingBar(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/bars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newBarName.trim(),
          city: newBarCity.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { bar?: BarOption; error?: { message?: string } };
      if (!res.ok || !data.bar) {
        setFeedback({ type: 'err', text: data.error?.message ?? 'Erro ao cadastrar bar.' });
        return;
      }
      setNewBarName('');
      setNewBarCity('');
      setSelectedBarId(data.bar.id);
      setFeedback({ type: 'ok', text: `Bar "${data.bar.name}" cadastrado para exportações.` });
      await loadPreview(data.bar.id, mode);
    } finally {
      setCreatingBar(false);
    }
  };

  const handleExportPackage = async () => {
    setFeedback(null);
    setExporting(true);
    try {
      const res = await fetch('/api/v1/packages/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBarId: selectedBarId || null,
          mode,
          createdBy: createdBy.trim() || DEFAULT_ADMIN_PROFILE.handle,
        }),
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setFeedback({
          type: 'err',
          text: errData.error?.message ?? 'Não foi possível gerar o pacote .spotke.',
        });
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const filenameMatch = /filename="([^"]+)"/.exec(disposition);
      const filename = filenameMatch?.[1] ?? `spotke-v${preview?.nextCatalogVersion ?? 1}.spotke`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      const summary = {
        filename,
        sizeBytes: Number(res.headers.get('X-Spotke-File-Size') ?? blob.size),
        trackCount: Number(res.headers.get('X-Spotke-Track-Count') ?? 0),
        tombstoneCount: Number(res.headers.get('X-Spotke-Tombstone-Count') ?? 0),
        catalogVersion: Number(res.headers.get('X-Spotke-Catalog-Version') ?? 0),
        packageId: res.headers.get('X-Spotke-Package-Id') ?? '',
      };

      setLastExportSummary(summary);
      setFeedback({
        type: 'ok',
        text: `Pacote "${summary.filename}" gerado com sucesso (${formatBytes(summary.sizeBytes)} · ${summary.trackCount} faixas · ${summary.tombstoneCount} remoções).`,
      });
      await loadPreview(selectedBarId, mode);
    } catch {
      setFeedback({ type: 'err', text: 'Falha de comunicação ao exportar pacote .spotke.' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <span className="text-xs font-bold tracking-widest text-amber-400 uppercase">
            Spotkê · Distribuição Offline-First (.spotke)
          </span>
          <h1 className="text-3xl font-black text-white">Exportar Pacote .spotke</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Gere o arquivo ZIP fechado no seu PC e leve por pen drive ou download para o Player do
            bar rodar 100% sem internet.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/compositor"
            className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-bold text-sky-300 hover:bg-sky-500/25"
          >
            ← Portal / Estúdio
          </Link>
          <Link
            href="/bar"
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
          >
            Painel do Bar →
          </Link>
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
        {/* Configuração e disparo da exportação */}
        <section className="space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 lg:col-span-5">
          <div className="space-y-3">
            <h2 className="text-sm font-extrabold tracking-wider text-white uppercase">
              1. Destino &amp; Modo do Pacote
            </h2>

            <div>
              <label
                htmlFor="spotke-export-bar"
                className="mb-1 block text-xs font-bold text-zinc-400"
              >
                Estabelecimento / Destino
              </label>
              <select
                id="spotke-export-bar"
                value={selectedBarId}
                onChange={(e) => setSelectedBarId(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm font-semibold text-white"
              >
                <option value="">Pacote de Demonstração (Sem bar específico)</option>
                {bars.map((bar) => (
                  <option key={bar.id} value={bar.id}>
                    {bar.name} ({bar.city}/{bar.state})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('full')}
                className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                  mode === 'full'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                    : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                }`}
              >
                <p className="text-xs font-extrabold uppercase">Pacote Completo</p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Todas as faixas elegíveis + remoções atuais.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setMode('delta')}
                className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                  mode === 'delta'
                    ? 'border-sky-500 bg-sky-500/15 text-sky-200'
                    : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                }`}
              >
                <p className="text-xs font-extrabold uppercase">Pacote Delta</p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Só novas, editadas e removidas desde a última vez.
                </p>
              </button>
            </div>

            <div>
              <label
                htmlFor="spotke-export-created-by"
                className="mb-1 block text-xs font-bold text-zinc-400"
              >
                Responsável pela Exportação (manifest.createdBy)
              </label>
              <input
                id="spotke-export-created-by"
                type="text"
                value={createdBy}
                onChange={(e) => setCreatedBy(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <button
              type="button"
              aria-busy={exporting}
              disabled={
                exporting ||
                loading ||
                !preview ||
                (preview.tracksToInclude.length === 0 && preview.tombstonesToInclude.length === 0)
              }
              onClick={() => void handleExportPackage()}
              className="w-full cursor-pointer rounded-xl bg-amber-500 py-3.5 text-sm font-black text-zinc-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {exporting
                ? 'Empacotando stems, lyrics.json e SHA-256...'
                : `Gerar e Baixar .spotke (v${preview?.nextCatalogVersion ?? '?'})`}
            </button>

            {lastExportSummary && (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                <p className="font-bold">Último pacote gerado: {lastExportSummary.filename}</p>
                <p className="mt-1 text-emerald-300/90">
                  Tamanho final: <strong>{formatBytes(lastExportSummary.sizeBytes)}</strong> ·{' '}
                  {lastExportSummary.trackCount} faixa(s) · {lastExportSummary.tombstoneCount}{' '}
                  tombstone(s) · catálogo v{lastExportSummary.catalogVersion}
                </p>
              </div>
            )}
          </div>

          {/* Cadastro rápido de novo bar */}
          <form onSubmit={(e) => void handleCreateBar(e)} className="space-y-2 border-t border-zinc-800 pt-4">
            <h3 className="text-xs font-bold tracking-wider text-zinc-400 uppercase">
              Cadastrar Novo Bar para Delta Independente
            </h3>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                placeholder="Nome do Bar"
                value={newBarName}
                onChange={(e) => setNewBarName(e.target.value)}
                className="col-span-2 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
              <input
                type="text"
                placeholder="Cidade"
                value={newBarCity}
                onChange={(e) => setNewBarCity(e.target.value)}
                className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              disabled={creatingBar}
              className="w-full cursor-pointer rounded-xl border border-zinc-700 bg-zinc-950 py-2 text-xs font-bold text-zinc-200 hover:border-amber-500"
            >
              {creatingBar ? 'Cadastrando...' : '+ Cadastrar Bar'}
            </button>
          </form>
        </section>

        {/* Prévia detalhada e histórico */}
        <div className="space-y-6 lg:col-span-7">
          <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold tracking-wider text-white uppercase">
                2. Prévia do Pacote
              </h2>
              {preview && (
                <span className="rounded-full border border-zinc-700 bg-zinc-950 px-3 py-1 text-xs font-bold text-amber-300">
                  {preview.tracksToInclude.length} música(s) · {preview.tombstonesToInclude.length}{' '}
                  remoção(ões)
                </span>
              )}
            </div>

            {preview?.lastExportForBar ? (
              <p className="text-xs text-zinc-400">
                Última exportação para <strong>{preview.targetBarName}</strong>: versão{' '}
                <strong>v{preview.lastExportForBar.catalogVersion}</strong> (
                {preview.lastExportForBar.mode}) em{' '}
                {new Date(preview.lastExportForBar.createdAt).toLocaleString('pt-BR')}.
              </p>
            ) : (
              <p className="text-xs text-zinc-400">
                Nenhuma exportação anterior registrada para este destino.
              </p>
            )}

            {loading ? (
              <p className="text-sm text-zinc-400">Verificando elegibilidade e arquivos em disco...</p>
            ) : !preview ? (
              <p className="text-sm text-rose-300">Não foi possível carregar a prévia.</p>
            ) : (
              <>
                <div className="space-y-2">
                  <p className="text-xs font-bold text-emerald-300 uppercase">
                    Faixas que entrarão neste .spotke ({preview.tracksToInclude.length})
                  </p>
                  {preview.tracksToInclude.length === 0 ? (
                    <p className="rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-xs text-zinc-400">
                      {mode === 'delta'
                        ? 'Este bar já está atualizado com todas as faixas elegíveis.'
                        : 'Nenhuma faixa publicada com origem registrada e áudio processado pronta para exportação.'}
                    </p>
                  ) : (
                    preview.tracksToInclude.map((t) => (
                      <div
                        key={t.trackId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-bold text-white">{t.title}</p>
                          <p className="text-zinc-400">
                            {t.artistDisplay} · v{t.trackVersion} ·{' '}
                            {t.hasGuideVocal ? 'Com guia vocal' : 'Só instrumental'}
                            {t.hasCover ? ' · Com capa' : ''}
                          </p>
                        </div>
                        <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300 uppercase">
                          {t.changeKind === 'new'
                            ? 'Nova'
                            : t.changeKind === 'updated'
                              ? 'Atualizada'
                              : 'Completa'}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {preview.tombstonesToInclude.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-rose-300 uppercase">
                      Tombstones — Faixas a Remover no Bar ({preview.tombstonesToInclude.length})
                    </p>
                    {preview.tombstonesToInclude.map((tomb) => (
                      <div
                        key={tomb.trackId}
                        className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200"
                      >
                        <span>
                          {tomb.reason ?? `Track ${tomb.trackId}`} (v{tomb.trackVersion})
                        </span>
                        <span className="font-mono text-[10px]">removed: true</span>
                      </div>
                    ))}
                  </div>
                )}

                {preview.skippedTracks.length > 0 && (
                  <div className="space-y-2 border-t border-zinc-800 pt-3">
                    <p className="text-xs font-bold text-zinc-400 uppercase">
                      Fora do pacote (bloqueadas pelas regras) ({preview.skippedTracks.length})
                    </p>
                    <div className="max-h-40 space-y-1.5 overflow-y-auto">
                      {preview.skippedTracks.map((skip) => (
                        <div
                          key={skip.trackId}
                          className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs"
                        >
                          <span className="font-semibold text-zinc-200">{skip.title}</span>{' '}
                          <span className="text-zinc-500">— {skip.reason}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
            <h2 className="text-sm font-extrabold tracking-wider text-white uppercase">
              Histórico de Exportações ({history.length})
            </h2>
            {history.length === 0 ? (
              <p className="text-xs text-zinc-500">Nenhum pacote gerado neste estúdio ainda.</p>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto">
                {history.map((exp) => (
                  <div
                    key={exp.packageId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-bold text-white">
                        v{exp.catalogVersion} · {exp.targetBarName ?? 'Demonstração'} ({exp.mode})
                      </p>
                      <p className="text-zinc-400">
                        {new Date(exp.createdAt).toLocaleString('pt-BR')} ·{' '}
                        <span className="font-mono">{exp.packageId.slice(0, 8)}</span>
                      </p>
                    </div>
                    <div className="text-right text-zinc-300">
                      <p className="font-bold">
                        {exp.trackCount} faixa(s) · {exp.tombstoneCount} remoção(ões)
                      </p>
                      <p className="text-zinc-500">{formatBytes(exp.fileSizeBytes)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
