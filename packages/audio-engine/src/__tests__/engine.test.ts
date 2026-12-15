import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { lyricsDocumentSchema } from '@spotke/shared';
import { describe, expect, it, vi } from 'vitest';
import { buildDemoPilotTracks, synthesizeFallbackTrackStems } from '../demo/synth-demo-tracks.js';
import { DualStemKaraokeEngine } from '../engine.js';

interface MockSourceRecord {
  startedAt: number | undefined;
  offset: number | undefined;
  stopped: boolean;
  onended: (() => void) | null;
}

function createMockAudioContext() {
  const sources: MockSourceRecord[] = [];
  const gainNodes: Array<{ gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> } }> = [];
  let currentTime = 10;

  const ctx = {
    state: 'running' as AudioContextState,
    get currentTime() {
      return currentTime;
    },
    destination: {},
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    decodeAudioData: vi.fn(async (buf: ArrayBuffer) => ({
      duration: buf.byteLength > 0 ? 24 : 0,
      length: 44100 * 24,
      numberOfChannels: 2,
      sampleRate: 44100,
    })),
    createGain: vi.fn(() => {
      const node = {
        gain: {
          value: 1,
          setTargetAtTime: vi.fn((v: number) => {
            node.gain.value = v;
          }),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      gainNodes.push(node);
      return node;
    }),
    createBufferSource: vi.fn(() => {
      const record: MockSourceRecord = {
        startedAt: undefined,
        offset: undefined,
        stopped: false,
        onended: null,
      };
      sources.push(record);
      return {
        buffer: null as AudioBuffer | null,
        set onended(fn: (() => void) | null) {
          record.onended = fn;
        },
        get onended() {
          return record.onended;
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn((when?: number, offset?: number) => {
          record.startedAt = when;
          record.offset = offset;
        }),
        stop: vi.fn(() => {
          record.stopped = true;
        }),
      };
    }),
  };

  return {
    ctx: ctx as unknown as AudioContext,
    sources,
    gainNodes,
    advanceTime: (sec: number) => {
      currentTime += sec;
    },
  };
}

function collectTsFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__') continue;
      files.push(...collectTsFiles(full));
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      files.push(full);
    }
  }
  return files;
}

describe('DualStemKaraokeEngine e faixas piloto', () => {
  it('reproduz instrumental e guia vocal exatamente no mesmo timestamp e faz fallback sem AudioWorklet', async () => {
    const mock = createMockAudioContext();
    const engine = new DualStemKaraokeEngine({
      createAudioContext: () => mock.ctx,
    });

    await engine.loadStems(new ArrayBuffer(64), new ArrayBuffer(64));
    expect(engine.getState().status).toBe('ready');
    expect(engine.getState().capabilities.pitchShiftingAvailable).toBe(false);
    expect(engine.getState().capabilities.pitchBackend).toBe('bypass-fallback');

    engine.setInstrumentalGain(1.5); // deve limitar a 1.25
    engine.setVocalGuideGain(0.4);
    engine.setReverb(0.9, 'stage'); // deve limitar a 0.6
    engine.setPitchSemitones(12); // deve limitar a +4
    expect(engine.getState().instrumentalGain).toBe(1.25);
    expect(engine.getState().pitchSemitones).toBe(4);
    expect(engine.getState().vocalGuideGain).toBe(0.4);
    expect(engine.getState().reverbWet).toBe(0.6);
    expect(engine.getState().reverbPreset).toBe('stage');

    await engine.play();
    expect(mock.sources).toHaveLength(2);
    expect(mock.sources[0]?.startedAt).toBe(mock.sources[1]?.startedAt);
    expect(mock.sources[0]?.offset).toBe(0);

    mock.advanceTime(5.02);
    expect(engine.getCurrentTimeMs()).toBe(5000);

    engine.pause();
    expect(engine.getState().status).toBe('paused');
    expect(engine.getCurrentTimeMs()).toBe(5000);

    await engine.seek(12_000);
    expect(engine.getCurrentTimeMs()).toBe(12_000);

    await engine.dispose();
  });

  it('reproduz normalmente faixas com apenas instrumental (sem guide-vocal.m4a)', async () => {
    const mock = createMockAudioContext();
    const engine = new DualStemKaraokeEngine({
      createAudioContext: () => mock.ctx,
    });

    await engine.loadStems(new ArrayBuffer(64), null);
    expect(engine.getState().status).toBe('ready');
    expect(engine.getState().durationMs).toBe(24_000);

    await engine.play();
    expect(mock.sources).toHaveLength(1);
    mock.advanceTime(2.02);
    expect(engine.getCurrentTimeMs()).toBe(2000);

    await engine.dispose();
  });

  it('gera faixas demo piloto incluindo música completa de 2m24s (144s) e stems de fallback', () => {
    const demos = buildDemoPilotTracks();
    expect(demos).toHaveLength(4);
    expect(demos[0]?.durationMs).toBe(144_000);
    expect(demos[0]?.lyrics.lines).toHaveLength(20);
    expect(demos[0]?.lyrics.instrumentalBreaks).toHaveLength(2);

    for (const demo of demos) {
      expect(() => lyricsDocumentSchema.parse(demo.lyrics)).not.toThrow();
      const header = new TextDecoder().decode(demo.instrumentalWav.slice(0, 4));
      expect(header).toBe('RIFF');
      expect(demo.vocalsWav.byteLength).toBe(demo.instrumentalWav.byteLength);
      expect(demo.lufsIntegrated).toBe(-14);
    }

    const fallback = synthesizeFallbackTrackStems(demos[1]!.lyrics);
    expect(new TextDecoder().decode(fallback.instrumentalWav.slice(0, 4))).toBe('RIFF');
    expect(fallback.vocalsWav.byteLength).toBe(fallback.instrumentalWav.byteLength);
  });

  it('nunca contém chamadas de captura de microfone (getUserMedia / mediaDevices) no motor', () => {
    const srcDir = join(process.cwd(), 'src');
    const files = collectTsFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/\bgetUserMedia\b/);
      expect(content).not.toMatch(/\bmediaDevices\b/);
    }
  });
});
