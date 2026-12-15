'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type PhoneMicStatus = 'idle' | 'asking' | 'connecting' | 'live' | 'error';

interface PhoneMicPanelProps {
  barSlug: string;
}

interface SignalPayload {
  clientId: string;
  role: 'phone' | 'player';
  kind: 'offer' | 'answer' | 'candidate' | 'hangup';
  data?: unknown;
}

function newClientId(): string {
  return `ph-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

/**
 * Modo EXPERIMENTAL (exceção autorizada ao AGENTS.md §3): usa o celular como microfone
 * via WebRTC. Há atraso perceptível (≈150–400 ms); o caminho recomendado continua sendo
 * microfone ligado fisicamente na mesa/PC. Desligado por padrão e controlado pelo painel do bar.
 */
export function PhoneMicPanel({ barSlug }: PhoneMicPanelProps) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<PhoneMicStatus>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const clientIdRef = useRef(newClientId());
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const hasRemoteRef = useRef(false);

  const sendSignal = useCallback(
    async (kind: SignalPayload['kind'], data?: unknown) => {
      await fetch('/api/v1/bar/mic/signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barSlug,
          clientId: clientIdRef.current,
          role: 'phone',
          kind,
          data,
        }),
      });
    },
    [barSlug],
  );

  const stop = useCallback(
    (notify: boolean) => {
      if (notify) void sendSignal('hangup').catch(() => undefined);
      pcRef.current?.close();
      pcRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      pendingCandidatesRef.current = [];
      hasRemoteRef.current = false;
      setStatus('idle');
    },
    [sendSignal],
  );

  useEffect(() => {
    let cancelled = false;
    const loadSettings = async () => {
      try {
        const res = await fetch(`/api/v1/bar/audio?barSlug=${encodeURIComponent(barSlug)}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as { settings: { phoneMicEnabled: boolean } };
        if (!cancelled) {
          setEnabled(Boolean(data.settings.phoneMicEnabled));
          if (!data.settings.phoneMicEnabled) stop(false);
        }
      } catch {
        // mantém estado
      }
    };
    void loadSettings();

    const es = new EventSource(`/api/v1/bars/${encodeURIComponent(barSlug)}/stream`);
    es.addEventListener('audio.updated', () => void loadSettings());
    es.addEventListener('mic.signal', (ev) => {
      try {
        const msg = JSON.parse((ev as MessageEvent<string>).data) as SignalPayload;
        if (msg.role !== 'player' || msg.clientId !== clientIdRef.current) return;
        const pc = pcRef.current;
        if (!pc) return;
        if (msg.kind === 'answer') {
          void pc
            .setRemoteDescription(msg.data as RTCSessionDescriptionInit)
            .then(async () => {
              hasRemoteRef.current = true;
              for (const c of pendingCandidatesRef.current) await pc.addIceCandidate(c);
              pendingCandidatesRef.current = [];
            })
            .catch(() => undefined);
        } else if (msg.kind === 'candidate') {
          const cand = msg.data as RTCIceCandidateInit;
          if (hasRemoteRef.current) void pc.addIceCandidate(cand).catch(() => undefined);
          else pendingCandidatesRef.current.push(cand);
        } else if (msg.kind === 'hangup') {
          setMessage('A TV encerrou a conexão do microfone.');
          stop(false);
        }
      } catch {
        // sinal inválido
      }
    });

    return () => {
      cancelled = true;
      es.close();
    };
  }, [barSlug, stop]);

  useEffect(() => {
    const onLeave = () => stop(true);
    window.addEventListener('pagehide', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      stop(false);
    };
  }, [stop]);

  const start = useCallback(async () => {
    setMessage(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setMessage(
        'Seu navegador bloqueou o microfone. Ele só funciona em conexão segura (HTTPS) — peça ao bar para abrir o endereço seguro.',
      );
      return;
    }
    try {
      setStatus('asking');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
          channelCount: 1,
        },
      });
      streamRef.current = stream;
      setStatus('connecting');

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      pcRef.current = pc;
      for (const track of stream.getAudioTracks()) pc.addTrack(track, stream);

      pc.onicecandidate = (e) => {
        if (e.candidate) void sendSignal('candidate', e.candidate.toJSON()).catch(() => undefined);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') setStatus('live');
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          setMessage('Conexão com a TV perdida. Toque para tentar de novo.');
          stop(false);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendSignal('offer', { type: offer.type, sdp: offer.sdp });
      setMessage('Conectando com a TV...');
    } catch (err) {
      stop(false);
      setStatus('error');
      setMessage(
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Permissão do microfone negada.'
          : 'Não foi possível iniciar o microfone do celular.',
      );
    }
  }, [sendSignal, stop]);

  if (!enabled) return null;

  const busy = status === 'asking' || status === 'connecting';

  return (
    <section
      className="retro-box mt-2 border-[#ffd23f] bg-[#111118] p-4"
      aria-label="Microfone pelo celular (experimental)"
    >
      <p className="text-xs font-black tracking-widest text-[#ffd23f] uppercase">
        Microfone pelo celular · Experimental
      </p>
      <p className="mt-1 text-xs text-zinc-300">
        Use seu celular como microfone. Pode ter atraso na voz (≈0,2 a 0,4 s) e microfonia: fique
        longe das caixas ou use fone de ouvido.
      </p>

      {status === 'live' ? (
        <button
          type="button"
          onClick={() => stop(true)}
          className="mt-3 w-full border-2 border-[#ff3b6b] bg-[#ff3b6b]/20 px-4 py-3 text-sm font-black text-white uppercase"
        >
          ● No ar — Toque para desligar
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void start()}
          className="mt-3 w-full border-2 border-[#ffd23f] bg-[#ffd23f] px-4 py-3 text-sm font-black text-black uppercase disabled:opacity-60"
        >
          {busy ? 'Conectando...' : 'Usar celular como microfone'}
        </button>
      )}

      {message && (
        <p role="status" aria-live="polite" className="mt-2 text-xs text-amber-200">
          {message}
        </p>
      )}
    </section>
  );
}
