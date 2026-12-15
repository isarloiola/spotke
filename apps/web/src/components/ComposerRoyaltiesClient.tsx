'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

interface DashboardResponse {
  profileId: string;
  balances: {
    availableCents: string;
    pendingCents: string;
    totalCents: string;
    minPayoutCents: string;
  };
  playsByCity: Array<{ city: string; plays: number }>;
  playsByBar: Array<{ barId: string; barName: string; city: string; plays: number }>;
  cycles: Array<{
    id: string;
    competenceMonth: string;
    barName: string;
    city: string;
    poolTotalCents: string;
    distributedCents: string;
    validPlaysCount: number;
  }>;
  ledgerEntries: Array<{
    id: string;
    entryType: string;
    amountCents: string;
    description: string;
    availableAt: string;
    createdAt: string;
    isReleased: boolean;
  }>;
  payoutRequests: Array<{
    id: string;
    amountCents: string;
    pixKeyMasked: string;
    status: string;
    asaasTransferId: string;
    requestedAt: string;
  }>;
}

function formatBrl(centsStr: string): string {
  const cents = Number(centsStr || '0');
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}

const ENTRY_TYPE_LABELS: Record<string, string> = {
  royalty_credit: 'Crédito de Royalties',
  adjustment: 'Estorno / Ajuste',
  payout_debit: 'Saque via Pix',
};

const PAYOUT_STATUS_LABELS: Record<string, string> = {
  requested: 'Solicitado',
  processing: 'Processando (Asaas)',
  paid: 'Pago via Pix',
  failed: 'Falhou (Estornado)',
};

export function ComposerRoyaltiesClient() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [pixKey, setPixKey] = useState('');
  const [amountReais, setAmountReais] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadDashboard = useCallback(async () => {
    const res = await fetch('/api/v1/composer/royalties', { cache: 'no-store' });
    if (res.ok) {
      setData((await res.json()) as DashboardResponse);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleRequestPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);

    try {
      const amountCents = Math.round(Number(amountReais.replace(',', '.')) * 100);
      const res = await fetch('/api/v1/composer/payouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountCents, pixKey }),
      });

      const body = (await res.json()) as {
        payout?: { asaasTransferId: string };
        error?: { message?: string };
      };

      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: body.error?.message ?? 'Não foi possível solicitar o saque Pix.',
        });
        return;
      }

      setFeedback({
        type: 'ok',
        text: `Saque Pix solicitado via Asaas (${body.payout?.asaasTransferId})!`,
      });
      await loadDashboard();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSimulateCycleClose = async () => {
    setFeedback(null);
    const res = await fetch('/api/v1/admin/royalties/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        competenceMonth: '2026-12',
        barName: 'Bar Piloto Spotkê',
        city: 'São Paulo - SP',
        netRevenueCents: 24_900,
        poolRateBps: 3_500,
        validPlaysCount: 3,
      }),
    });
    const body = (await res.json()) as {
      newlyClosedCount?: number;
      skippedAlreadyClosedCount?: number;
    };
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text:
          body.newlyClosedCount && body.newlyClosedCount > 0
            ? 'Fechamento de 2026-12 concluído! Novo crédito entrou em carência de 45 dias.'
            : 'Ciclo 2026-12 já havia sido fechado anteriormente (idempotente — sem duplicar créditos).',
      });
      await loadDashboard();
    }
  };

  const maxCityPlays = Math.max(1, ...(data?.playsByCity.map((c) => c.plays) ?? [1]));

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <span className="text-xs font-bold tracking-widest text-emerald-400 uppercase">
            Spotkê · Motor de Royalties &amp; Pix
          </span>
          <h1 className="text-3xl font-black text-white">Painel Financeiro do Compositor</h1>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleSimulateCycleClose()}
            className="cursor-pointer rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-bold text-amber-300 hover:border-amber-500"
          >
            Simular Fechamento 2026-12
          </button>
          <Link
            href="/compositor"
            className="rounded-xl bg-zinc-100 px-4 py-2 text-xs font-extrabold text-zinc-950 hover:bg-zinc-200"
          >
            ← Voltar ao Portal
          </Link>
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

      {/* Cards de saldo */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
          <p className="text-xs font-bold tracking-wider text-emerald-300 uppercase">
            Saldo Liberado para Pix
          </p>
          <p className="mt-2 text-3xl font-black text-white">
            {formatBrl(data?.balances.availableCents ?? '0')}
          </p>
          <p className="mt-1 text-xs text-zinc-300">
            Mínimo para saque: {formatBrl(data?.balances.minPayoutCents ?? '5000')}
          </p>
        </div>

        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5">
          <p className="text-xs font-bold tracking-wider text-amber-300 uppercase">
            Em Carência (45–60 dias)
          </p>
          <p className="mt-2 text-3xl font-black text-white">
            {formatBrl(data?.balances.pendingCents ?? '0')}
          </p>
          <p className="mt-1 text-xs text-zinc-300">
            Proteção antifraude antes da liberação
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
          <p className="text-xs font-bold tracking-wider text-zinc-400 uppercase">
            Saldo Total no Ledger
          </p>
          <p className="mt-2 text-3xl font-black text-white">
            {formatBrl(data?.balances.totalCents ?? '0')}
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            Pool por bar (30%–40% da assinatura líquida)
          </p>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Saque Pix + Execuções por cidade */}
        <div className="space-y-6 lg:col-span-5">
          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
            <h2 className="text-base font-extrabold text-white">Solicitar Repasse via Pix</h2>
            <form onSubmit={(e) => void handleRequestPayout(e)} className="space-y-3">
              <div>
                <label htmlFor="pix-key-input" className="mb-1 block text-xs text-zinc-400">
                  Chave Pix (CPF, e-mail, telefone ou aleatória)
                </label>
                <input
                  id="pix-key-input"
                  type="text"
                  required
                  placeholder="Chave Pix (e-mail, CPF/CNPJ, telefone ou aleatória)"
                  value={pixKey}
                  onChange={(e) => setPixKey(e.target.value)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500"
                />
              </div>
              <div>
                <label htmlFor="pix-amount-input" className="mb-1 block text-xs text-zinc-400">
                  Valor do saque (R$)
                </label>
                <input
                  id="pix-amount-input"
                  type="text"
                  required
                  placeholder="0,00"
                  value={amountReais}
                  onChange={(e) => setAmountReais(e.target.value)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full cursor-pointer rounded-xl bg-emerald-500 py-2.5 text-sm font-extrabold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {submitting ? 'Enviando para Asaas...' : 'Solicitar Saque via Pix'}
              </button>
            </form>

            {data && data.payoutRequests.length > 0 && (
              <div className="space-y-2 border-t border-zinc-800 pt-3">
                <p className="text-xs font-bold text-zinc-400 uppercase">Últimos Saques</p>
                {data.payoutRequests.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-white">{formatBrl(p.amountCents)}</p>
                      <p className="text-zinc-400">Pix {p.pixKeyMasked}</p>
                    </div>
                    <span className="rounded bg-zinc-800 px-2 py-0.5 font-semibold text-zinc-200">
                      {PAYOUT_STATUS_LABELS[p.status] ?? p.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
            <h2 className="text-base font-extrabold text-white">Execuções Válidas por Cidade</h2>
            <div className="space-y-2.5">
              {data?.playsByCity.map((row) => (
                <div key={row.city} className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="font-semibold text-zinc-200">{row.city}</span>
                    <span className="font-bold text-amber-400">{row.plays} execuções</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full bg-amber-500"
                      style={{ width: `${Math.round((row.plays / maxCityPlays) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Extrato Contábil Imutável */}
        <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 lg:col-span-7">
          <div>
            <h2 className="text-base font-extrabold text-white">
              Extrato Contábil Imutável (Ledger)
            </h2>
            <p className="text-xs text-zinc-400">
              Lançamentos append-only auditáveis por bar, ciclo mensal e janela de carência.
            </p>
          </div>

          <div className="space-y-2">
            {data?.ledgerEntries.map((entry) => {
              const positive = Number(entry.amountCents) > 0;
              return (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">{entry.description}</p>
                    <p className="text-zinc-400">
                      {ENTRY_TYPE_LABELS[entry.entryType] ?? entry.entryType} · Liberação:{' '}
                      {new Date(entry.availableAt).toLocaleDateString('pt-BR')}{' '}
                      {entry.isReleased ? '(Liberado)' : '(Em carência)'}
                    </p>
                  </div>
                  <span
                    className={`text-sm font-black ${
                      positive ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {positive ? `+${formatBrl(entry.amountCents)}` : formatBrl(entry.amountCents)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
