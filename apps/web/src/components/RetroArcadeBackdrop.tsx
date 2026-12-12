'use client';

import { useEffect, useRef } from 'react';

export interface RetroArcadeBackdropProps {
  burstCount: number;
  lightSpeedBoost: boolean;
}

const TETROMINO_SHAPES: readonly number[][][] = [
  [[1, 1, 1, 1]], // I
  [
    [1, 1],
    [1, 1],
  ], // O
  [
    [0, 1, 0],
    [1, 1, 1],
  ], // T
  [
    [0, 1, 1],
    [1, 1, 0],
  ], // S
  [
    [1, 1, 0],
    [0, 1, 1],
  ], // Z
  [
    [1, 0, 0],
    [1, 1, 1],
  ], // J
  [
    [0, 0, 1],
    [1, 1, 1],
  ], // L
];

const ARCADE_COLORS = [
  '#00f0ff',
  '#ffe600',
  '#b829ff',
  '#39ff14',
  '#ff2a6d',
  '#3b82f6',
  '#ff7a00',
] as const;

const LED_COLORS = ['#00f0ff', '#ffe600', '#ff2a6d', '#39ff14', '#b829ff', '#ff7a00'] as const;

interface ActivePiece {
  shape: number[][];
  color: string;
  col: number;
  row: number;
}

function rotateMatrix(matrix: number[][]): number[][] {
  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 0;
  const rotated: number[][] = Array.from({ length: cols }, () => Array(rows).fill(0) as number[]);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      rotated[c]![rows - 1 - r] = matrix[r]?.[c] ?? 0;
    }
  }
  return rotated;
}

export function RetroArcadeBackdrop({ burstCount, lightSpeedBoost }: RetroArcadeBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boostRef = useRef(lightSpeedBoost);
  boostRef.current = lightSpeedBoost;
  const extraSpawnQueueRef = useRef(0);
  const prevBurstRef = useRef(burstCount);

  useEffect(() => {
    if (burstCount > prevBurstRef.current) {
      extraSpawnQueueRef.current = Math.min(3, extraSpawnQueueRef.current + 1);
    }
    prevBurstRef.current = burstCount;
  }, [burstCount]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const CELL = 24;
    let cols = 16;
    let rows = 28;
    let grid: Array<Array<string | null>> = [];
    const flashRows = new Set<number>();
    let flashTicks = 0;
    let activePiece: ActivePiece | null = null;
    let tickHandle: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const resetGrid = () => {
      cols = Math.max(10, Math.floor(window.innerWidth / CELL));
      rows = Math.max(16, Math.floor(window.innerHeight / CELL));
      canvas.width = cols * CELL;
      canvas.height = rows * CELL;
      grid = Array.from({ length: rows }, () => Array<string | null>(cols).fill(null));
      activePiece = null;
    };

    const spawnPiece = (): ActivePiece => {
      const idx = Math.floor(Math.random() * TETROMINO_SHAPES.length);
      let shape = TETROMINO_SHAPES[idx] ?? [[1, 1]];
      const rotations = Math.floor(Math.random() * 4);
      for (let r = 0; r < rotations; r++) {
        shape = rotateMatrix(shape);
      }
      const maxCol = Math.max(0, cols - (shape[0]?.length ?? 1));
      return {
        shape,
        color: ARCADE_COLORS[idx] ?? '#00f0ff',
        col: Math.floor(Math.random() * (maxCol + 1)),
        row: -2,
      };
    };

    const collides = (piece: ActivePiece, dr: number, dc: number, testShape = piece.shape) => {
      for (let r = 0; r < testShape.length; r++) {
        for (let c = 0; c < (testShape[r]?.length ?? 0); c++) {
          if (!testShape[r]?.[c]) continue;
          const nr = piece.row + r + dr;
          const nc = piece.col + c + dc;
          if (nc < 0 || nc >= cols || nr >= rows) return true;
          if (nr >= 0 && grid[nr]?.[nc]) return true;
        }
      }
      return false;
    };

    const lockPiece = (piece: ActivePiece) => {
      for (let r = 0; r < piece.shape.length; r++) {
        for (let c = 0; c < (piece.shape[r]?.length ?? 0); c++) {
          if (!piece.shape[r]?.[c]) continue;
          const gr = piece.row + r;
          const gc = piece.col + c;
          if (gr >= 0 && gr < rows && gc >= 0 && gc < cols) {
            grid[gr]![gc] = piece.color;
          }
        }
      }

      // Detecta linhas completas para efeito LINE CLEAR
      for (let r = 0; r < rows; r++) {
        if (grid[r]?.every(Boolean)) {
          flashRows.add(r);
          flashTicks = 3;
        }
      }

      // Mantém pilha abaixo de 50% da altura para o conteúdo ficar sempre nítido
      const ceilingRow = Math.floor(rows * 0.48);
      const reachedCeiling = grid[ceilingRow]?.some(Boolean);
      if (reachedCeiling) {
        grid = Array.from({ length: rows }, () => Array<string | null>(cols).fill(null));
        flashRows.clear();
      }
    };

    const drawBlock = (x: number, y: number, color: string, alpha = 0.24) => {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
      ctx.globalAlpha = Math.min(1, alpha + 0.16);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x + 2, y + 2, CELL - 6, 3);
      ctx.fillRect(x + 2, y + 2, 3, CELL - 6);
      ctx.globalAlpha = 1;
    };

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Grade quadriculada retrô bem sutil
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.lineWidth = 1;
      for (let c = 0; c <= cols; c++) {
        ctx.beginPath();
        ctx.moveTo(c * CELL, 0);
        ctx.lineTo(c * CELL, canvas.height);
        ctx.stroke();
      }
      for (let r = 0; r <= rows; r++) {
        ctx.beginPath();
        ctx.moveTo(0, r * CELL);
        ctx.lineTo(canvas.width, r * CELL);
        ctx.stroke();
      }

      for (let r = 0; r < rows; r++) {
        const isFlashing = flashRows.has(r) && flashTicks > 0;
        for (let c = 0; c < cols; c++) {
          const cellColor = grid[r]?.[c];
          if (cellColor) {
            drawBlock(
              c * CELL,
              r * CELL,
              isFlashing ? '#ffffff' : cellColor,
              isFlashing ? 0.55 : 0.22,
            );
          }
        }
      }

      if (activePiece) {
        for (let r = 0; r < activePiece.shape.length; r++) {
          for (let c = 0; c < (activePiece.shape[r]?.length ?? 0); c++) {
            if (!activePiece.shape[r]?.[c]) continue;
            const gr = activePiece.row + r;
            const gc = activePiece.col + c;
            if (gr >= 0 && gc >= 0) {
              drawBlock(gc * CELL, gr * CELL, activePiece.color, 0.32);
            }
          }
        }
      }
    };

    const step = () => {
      if (stopped) return;

      if (flashTicks > 0) {
        flashTicks -= 1;
        if (flashTicks === 0 && flashRows.size > 0) {
          const remaining = grid.filter((_, idx) => !flashRows.has(idx));
          while (remaining.length < rows) {
            remaining.unshift(Array<string | null>(cols).fill(null));
          }
          grid = remaining;
          flashRows.clear();
        }
        render();
        tickHandle = setTimeout(step, 90);
        return;
      }

      if (!activePiece) {
        activePiece = spawnPiece();
      } else if (extraSpawnQueueRef.current > 0) {
        extraSpawnQueueRef.current -= 1;
        const rotated = rotateMatrix(activePiece.shape);
        if (!collides(activePiece, 0, 0, rotated)) {
          activePiece.shape = rotated;
        }
        const dc = Math.random() > 0.5 ? 1 : -1;
        if (!collides(activePiece, 0, dc)) {
          activePiece.col += dc;
        }
      }

      if (activePiece) {
        if (!collides(activePiece, 1, 0)) {
          activePiece.row += 1;
          if (Math.random() < 0.08) {
            const shift = Math.random() > 0.5 ? 1 : -1;
            if (!collides(activePiece, 0, shift)) activePiece.col += shift;
          }
        } else {
          lockPiece(activePiece);
          activePiece = spawnPiece();
        }
      }

      render();
      tickHandle = setTimeout(step, boostRef.current ? 70 : 145);
    };

    resetGrid();
    // Pré-semeia algumas peças no rodapé para já abrir com visual arcade preenchido
    for (let i = 0; i < 4; i++) {
      const p = spawnPiece();
      p.row = rows - 4 - Math.floor(Math.random() * 3);
      if (!collides(p, 0, 0)) {
        lockPiece(p);
      }
    }
    render();

    if (!prefersReducedMotion) {
      tickHandle = setTimeout(step, 140);
    }

    const onResize = () => {
      resetGrid();
      render();
    };
    window.addEventListener('resize', onResize);

    return () => {
      stopped = true;
      if (tickHandle) clearTimeout(tickHandle);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#09090b]">
      {/* Canvas Tetris retrô interativo */}
      <canvas ref={canvasRef} className="h-full w-full" />

      {/* Fileira superior de LEDs quadrados */}
      <div className="fixed top-0 right-0 left-0 z-10 flex h-2.5 justify-between gap-1 bg-black px-1 py-0.5">
        {Array.from({ length: 18 }).map((_, idx) => (
          <span
            key={idx}
            className="animate-retro-led flex-1"
            style={{
              backgroundColor: LED_COLORS[idx % LED_COLORS.length],
              animationDelay: `${(idx % 6) * -180}ms`,
              animationDuration: lightSpeedBoost ? '380ms' : '1100ms',
            }}
          />
        ))}
      </div>

      {/* Fileira inferior de LEDs quadrados */}
      <div className="fixed right-0 bottom-0 left-0 z-10 flex h-2.5 justify-between gap-1 bg-black px-1 py-0.5">
        {Array.from({ length: 18 }).map((_, idx) => (
          <span
            key={idx}
            className="animate-retro-led flex-1"
            style={{
              backgroundColor: LED_COLORS[(idx + 3) % LED_COLORS.length],
              animationDelay: `${((idx + 2) % 6) * -180}ms`,
              animationDuration: lightSpeedBoost ? '380ms' : '1100ms',
            }}
          />
        ))}
      </div>

      {/* Scanlines CRT sutis */}
      <div className="retro-scanlines fixed inset-0 z-10" />
    </div>
  );
}
