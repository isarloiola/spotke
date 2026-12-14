import type { CSSProperties } from 'react';
import type { LyricsDocument } from '@spotke/shared';
import { computeKaraokeState } from './timing.js';

export interface KaraokeLyricsViewProps {
  lyrics: LyricsDocument;
  currentTimeMs: number;
  accentColor?: string;
  className?: string;
}

function formatSectionLabel(section?: string): string | null {
  if (!section) return null;
  return section.replace(/-/g, ' ').toUpperCase();
}

export function KaraokeLyricsView({
  lyrics,
  currentTimeMs,
  accentColor = '#f59e0b',
  className = '',
}: KaraokeLyricsViewProps) {
  const state = computeKaraokeState(lyrics, currentTimeMs);
  const sectionLabel = formatSectionLabel(
    state.activeLine?.section ?? state.nextLine?.section,
  );

  return (
    <div
      className={`flex flex-col items-center justify-center text-center select-none px-6 py-4 ${className}`}
    >
      {sectionLabel && (
        <span
          className="mb-4 inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold tracking-widest uppercase"
          style={{
            borderColor: 'rgba(255,255,255,0.16)',
            backgroundColor: 'rgba(255,255,255,0.06)',
            color: '#e4e4e7',
          }}
        >
          {sectionLabel}
        </span>
      )}

      {state.activeBreak ? (
        <div className="my-4 flex flex-col items-center gap-4">
          <div className="text-sm font-medium tracking-widest text-zinc-400 uppercase">
            Pausa Instrumental — Prepare-se
          </div>
          {state.activeBreak.showCountdown && (
            <div
              className="flex h-20 w-20 items-center justify-center rounded-full border-4 text-4xl font-extrabold text-white shadow-lg"
              style={{
                borderColor: accentColor,
                backgroundColor: 'rgba(24,24,27,0.85)',
              }}
            >
              {state.activeBreak.countdownSeconds}
            </div>
          )}
        </div>
      ) : state.activeLine ? (
        <div className="max-w-5xl leading-tight">
          <p
            className="flex flex-wrap justify-center gap-x-3 gap-y-2 text-4xl font-extrabold tracking-tight sm:text-5xl lg:text-6xl"
            style={{ columnGap: '0.32em', rowGap: '0.18em' }}
          >
            {state.activeLine.words.map((word, idx) => {
              const pct = Math.round(word.fillRatio * 100);
              const style: CSSProperties =
                word.status === 'past'
                  ? { color: accentColor }
                  : word.status === 'upcoming'
                    ? { color: '#f4f4f5' }
                    : {
                        backgroundImage: `linear-gradient(90deg, ${accentColor} ${pct}%, #f4f4f5 ${pct}%)`,
                        WebkitBackgroundClip: 'text',
                        backgroundClip: 'text',
                        color: 'transparent',
                      };

              return (
                <span key={`${state.activeLine?.index}-${idx}-${word.text}`} style={style}>
                  {word.text}
                </span>
              );
            })}
          </p>
        </div>
      ) : null}

      {state.nextLine && (
        <div className="mt-8 max-w-4xl">
          <span className="mb-1 block text-xs font-medium tracking-widest text-zinc-500 uppercase">
            A seguir
          </span>
          <p className="text-xl font-semibold text-zinc-400 sm:text-2xl lg:text-3xl">
            {state.nextLine.text}
          </p>
        </div>
      )}
    </div>
  );
}
