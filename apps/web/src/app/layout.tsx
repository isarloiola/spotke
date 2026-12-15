import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Spotkê — Karaokê Interativo para Bares',
  description:
    'Plataforma B2B de karaokê para bares e restaurantes, conectando público e compositores independentes.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        <a
          href="#conteudo-principal"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-amber-500 focus:px-4 focus:py-2 focus:text-xs focus:font-extrabold focus:text-zinc-950"
        >
          Pular para o conteúdo principal
        </a>
        <div id="conteudo-principal">{children}</div>
      </body>
    </html>
  );
}
