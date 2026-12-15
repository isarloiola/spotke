import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center gap-8 px-6 py-12">
      <div className="space-y-3">
        <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-bold tracking-widest text-amber-300 uppercase">
          Spotkê · Karaokê Autônomo
        </span>
        <h1 className="text-4xl font-black tracking-tight text-white sm:text-5xl">
          Karaokê interativo para bares e compositores independentes
        </h1>
        <p className="max-w-2xl text-base text-zinc-400">
          A fila anda sozinha e a TV inicia em tela cheia com wallpapers animados. Clientes pedem no
          celular com ou sem conta, sem ajustes técnicos, enquanto o artista define o tom oficial
          da obra.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href="/m/bar-piloto?table=Mesa%2004"
          className="group rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 transition hover:border-amber-500"
        >
          <p className="text-xs font-bold tracking-widest text-amber-400 uppercase">
            Cliente na Mesa (QR Code)
          </p>
          <h2 className="mt-2 text-2xl font-extrabold text-white group-hover:text-amber-300">
            Web App da Mesa →
          </h2>
          <p className="mt-2 text-sm text-zinc-400">
            Busca instantânea sem baixar aplicativo, entrada na fila, aplausos ao vivo e links
            para seguir o compositor.
          </p>
        </Link>

        <Link
          href="/bar"
          className="group rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 transition hover:border-emerald-500"
        >
          <p className="text-xs font-bold tracking-widest text-emerald-400 uppercase">
            Dono do Bar / Garçom
          </p>
          <h2 className="mt-2 text-2xl font-extrabold text-white group-hover:text-emerald-300">
            Painel do Bar →
          </h2>
          <p className="mt-2 text-sm text-zinc-400">
            Modere a fila em tempo real, pareie dispositivos da TV por código e gerencie banners
            promocionais.
          </p>
        </Link>

        <Link
          href="/compositor"
          className="group rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 transition hover:border-sky-500"
        >
          <p className="text-xs font-bold tracking-widest text-sky-400 uppercase">
            Compositores &amp; Artistas
          </p>
          <h2 className="mt-2 text-2xl font-extrabold text-white group-hover:text-sky-300">
            Portal do Compositor →
          </h2>
          <p className="mt-2 text-sm text-zinc-400">
            Upload de músicas autorais ou repertório autorizado, sincronização na GTX 1050 Ti,
            splits e contrato digital.
          </p>
        </Link>

        <Link
          href="/pacotes"
          className="group rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 transition hover:border-amber-400"
        >
          <p className="text-xs font-bold tracking-widest text-amber-300 uppercase">
            Distribuição Local-First
          </p>
          <h2 className="mt-2 text-2xl font-extrabold text-white group-hover:text-amber-200">
            Pacotes .spotke →
          </h2>
          <p className="mt-2 text-sm text-zinc-400">
            Exporte pacotes completos ou delta por bar para levar por pen drive e tocar 100%
            offline.
          </p>
        </Link>
      </div>
    </main>
  );
}
