import { memo, useEffect, useMemo, useState } from 'react';

interface WallpaperScene {
  id: string;
  name: string;
  baseBg: string;
  orbOne: string;
  orbTwo: string;
  beam: string;
}

const WALLPAPER_SCENES: readonly WallpaperScene[] = [
  {
    id: 'noite-boteco',
    name: 'Noite no Boteco',
    baseBg: 'radial-gradient(circle at 20% 25%, #3b1d06 0%, #140904 52%, #050507 100%)',
    orbOne: 'radial-gradient(circle, rgba(245,158,11,0.42) 0%, rgba(245,158,11,0) 70%)',
    orbTwo: 'radial-gradient(circle, rgba(234,88,12,0.34) 0%, rgba(234,88,12,0) 72%)',
    beam: 'linear-gradient(125deg, rgba(251,191,36,0.16) 0%, rgba(251,191,36,0) 65%)',
  },
  {
    id: 'palco-neon',
    name: 'Palco Neon',
    baseBg: 'radial-gradient(circle at 75% 20%, #2e093d 0%, #0d0826 55%, #04040a 100%)',
    orbOne: 'radial-gradient(circle, rgba(236,72,153,0.38) 0%, rgba(236,72,153,0) 70%)',
    orbTwo: 'radial-gradient(circle, rgba(34,211,238,0.32) 0%, rgba(34,211,238,0) 72%)',
    beam: 'linear-gradient(115deg, rgba(168,85,247,0.18) 0%, rgba(34,211,238,0) 65%)',
  },
  {
    id: 'aurora-tropical',
    name: 'Aurora Tropical',
    baseBg: 'radial-gradient(circle at 30% 75%, #042f2e 0%, #071929 55%, #04060c 100%)',
    orbOne: 'radial-gradient(circle, rgba(16,185,129,0.38) 0%, rgba(16,185,129,0) 70%)',
    orbTwo: 'radial-gradient(circle, rgba(56,189,248,0.30) 0%, rgba(56,189,248,0) 72%)',
    beam: 'linear-gradient(130deg, rgba(45,212,191,0.16) 0%, rgba(56,189,248,0) 68%)',
  },
  {
    id: 'por-do-sol-acustico',
    name: 'Pôr do Sol Acústico',
    baseBg: 'radial-gradient(circle at 50% 25%, #431420 0%, #1c0b24 52%, #050508 100%)',
    orbOne: 'radial-gradient(circle, rgba(251,113,133,0.36) 0%, rgba(251,113,133,0) 70%)',
    orbTwo: 'radial-gradient(circle, rgba(251,146,60,0.34) 0%, rgba(251,146,60,0) 72%)',
    beam: 'linear-gradient(120deg, rgba(244,114,182,0.15) 0%, rgba(251,146,60,0) 66%)',
  },
  {
    id: 'show-estadio',
    name: 'Show de Estádio',
    baseBg: 'radial-gradient(circle at 60% 30%, #0c1f4d 0%, #070d24 56%, #04050a 100%)',
    orbOne: 'radial-gradient(circle, rgba(59,130,246,0.38) 0%, rgba(59,130,246,0) 70%)',
    orbTwo: 'radial-gradient(circle, rgba(250,204,21,0.28) 0%, rgba(250,204,21,0) 72%)',
    beam: 'linear-gradient(135deg, rgba(96,165,250,0.2) 0%, rgba(250,204,21,0) 65%)',
  },
  {
    id: 'vinil-retro',
    name: 'Vinil Retrô',
    baseBg: 'radial-gradient(circle at 40% 40%, #3d0916 0%, #17060b 54%, #050406 100%)',
    orbOne: 'radial-gradient(circle, rgba(225,29,72,0.35) 0%, rgba(225,29,72,0) 70%)',
    orbTwo: 'radial-gradient(circle, rgba(245,158,11,0.32) 0%, rgba(245,158,11,0) 72%)',
    beam: 'linear-gradient(110deg, rgba(244,63,94,0.16) 0%, rgba(251,191,36,0) 65%)',
  },
];

const BOKEH_DOTS = [
  { left: '12%', top: '22%', size: 12, delay: '0s' },
  { left: '28%', top: '68%', size: 18, delay: '-4s' },
  { left: '46%', top: '18%', size: 10, delay: '-7s' },
  { left: '66%', top: '76%', size: 22, delay: '-2s' },
  { left: '84%', top: '34%', size: 14, delay: '-9s' },
  { left: '90%', top: '80%', size: 10, delay: '-12s' },
] as const;

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export interface AmbientWallpapersProps {
  moodSeed?: string;
  dimForLyrics?: boolean;
  applauseCount?: number;
}

export const AmbientWallpapers = memo(function AmbientWallpapers({
  moodSeed = '',
  dimForLyrics = false,
  applauseCount = 0,
}: AmbientWallpapersProps) {
  const [tickIndex, setTickIndex] = useState(0);
  const [pulseActive, setPulseActive] = useState(false);

  // Alterna suavemente entre os 6 wallpapers a cada 22 segundos
  useEffect(() => {
    const timer = setInterval(() => {
      setTickIndex((prev) => (prev + 1) % WALLPAPER_SCENES.length);
    }, 22_000);
    return () => clearInterval(timer);
  }, []);

  // Reage com um pulso luminoso quando chegam aplausos da plateia
  useEffect(() => {
    if (applauseCount <= 0) return;
    setPulseActive(true);
    const t = setTimeout(() => setPulseActive(false), 900);
    return () => clearTimeout(t);
  }, [applauseCount]);

  const activeSceneIndex = useMemo(() => {
    const offset = moodSeed ? hashString(moodSeed) % WALLPAPER_SCENES.length : 0;
    return (offset + tickIndex) % WALLPAPER_SCENES.length;
  }, [moodSeed, tickIndex]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden bg-black">
      {WALLPAPER_SCENES.map((scene, idx) => {
        const isActive = idx === activeSceneIndex;
        return (
          <div
            key={scene.id}
            className="absolute inset-0 transition-opacity duration-[2500ms] ease-in-out"
            style={{
              opacity: isActive ? 1 : 0,
              background: scene.baseBg,
            }}
          >
            {/* Orbe luminoso superior esquerdo */}
            <div
              className="animate-ambient-drift absolute -top-32 -left-32 h-[65vh] w-[65vw] rounded-full blur-3xl"
              style={{ background: scene.orbOne }}
            />
            {/* Orbe luminoso inferior direito */}
            <div
              className="animate-ambient-drift absolute -right-32 -bottom-32 h-[60vh] w-[60vw] rounded-full blur-3xl"
              style={{
                background: scene.orbTwo,
                animationDelay: '-10s',
              }}
            />
            {/* Feixe diagonal de palco */}
            <div
              className="animate-ambient-beam absolute inset-y-0 -left-1/4 w-[140vw] blur-2xl"
              style={{ background: scene.beam }}
            />
          </div>
        );
      })}

      {/* Partículas bokeh leves */}
      <div className="absolute inset-0">
        {BOKEH_DOTS.map((dot, idx) => (
          <div
            key={idx}
            className="animate-ambient-drift absolute rounded-full bg-white/15 blur-[1px]"
            style={{
              left: dot.left,
              top: dot.top,
              width: dot.size,
              height: dot.size,
              animationDelay: dot.delay,
            }}
          />
        ))}
      </div>

      {/* Pulso de aplausos ao vivo */}
      <div
        className="absolute inset-0 bg-amber-400/12 transition-opacity duration-700"
        style={{ opacity: pulseActive ? 1 : 0 }}
      />

      {/* Vinheta cinematográfica para leitura confortável da letra */}
      <div
        className="absolute inset-0 transition-opacity duration-1000"
        style={{
          background:
            'radial-gradient(circle at center, rgba(4,4,8,0.18) 0%, rgba(4,4,8,0.72) 100%)',
          opacity: dimForLyrics ? 1 : 0.65,
        }}
      />
    </div>
  );
});
