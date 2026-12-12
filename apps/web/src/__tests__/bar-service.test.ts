import { describe, expect, it } from 'vitest';
import {
  BarOperationsService,
  DomainError,
  hashDeviceToken,
} from '../lib/bar-service';
import { createSignedGuestToken, verifySignedGuestToken } from '../lib/guest-session';
import { normalizeSearchText } from '../lib/catalog-search';

describe('Sprint 2 — Mesa QR, Painel do Bar e Realtime Broadcast', () => {
  it('busca catálogo de forma tolerante a acentos e filtra músicas autorais', async () => {
    const service = new BarOperationsService();

    expect(normalizeSearchText('Coração de Neon')).toBe('coracao de neon');

    const res = await service.searchCatalog('bar-piloto', {
      q: 'coracao',
      onlyOriginals: true,
      limit: 20,
      offset: 0,
    });
    expect(res.items.some((t) => t.title === 'Coração de Neon')).toBe(true);

    const onlyOrig = await service.searchCatalog('bar-piloto', {
      onlyOriginals: true,
      limit: 20,
      offset: 0,
    });
    expect(onlyOrig.items.every((t) => t.isOriginal)).toBe(true);
  });

  it('impõe limite anti-spam de 2 pedidos ativos por convidado, bloqueia duplicatas e suporta modo moderado', async () => {
    const service = new BarOperationsService();
    const guestId = 'guest-mesa-4';

    await service.enqueueFromMesa('bar-piloto', guestId, {
      trackId: '11111111-1111-4111-8111-111111111101',
      singerName: 'Lucas',
      pitchSemitones: 0,
    });

    // Mesma faixa na fila deve ser rejeitada
    await expect(
      service.enqueueFromMesa('bar-piloto', 'outro-guest', {
        trackId: '11111111-1111-4111-8111-111111111101',
        singerName: 'Ana',
        pitchSemitones: 0,
      }),
    ).rejects.toThrowError(DomainError);

    // Segundo pedido do mesmo convidado ok
    await service.enqueueFromMesa('bar-piloto', guestId, {
      trackId: '22222222-2222-4222-8222-222222222202',
      singerName: 'Lucas',
      pitchSemitones: 1,
    });

    // Terceiro pedido ativo do mesmo convidado deve ser bloqueado (limite = 2)
    await expect(
      service.enqueueFromMesa('bar-piloto', guestId, {
        trackId: '33333333-3333-4333-8333-333333333303',
        singerName: 'Lucas',
        pitchSemitones: 0,
      }),
    ).rejects.toMatchObject({ code: 'GUEST_QUEUE_LIMIT_REACHED' });

    // Ativa modo moderado e outro convidado envia pedido -> vai para pending_approval
    await service.setModerationMode('bar-piloto', true);
    const moderatedItem = await service.enqueueFromMesa('bar-piloto', 'guest-mesa-8', {
      trackId: '33333333-3333-4333-8333-333333333303',
      singerName: 'Camila',
      pitchSemitones: -1,
    });
    expect(moderatedItem.status).toBe('pending_approval');

    const approved = await service.updateQueueItem(moderatedItem.id, 'approve');
    expect(approved.status).toBe('queued');
  });

  it('pareia dispositivo por código de 6 dígitos armazenando apenas SHA-256 do token e aceita Outbox idempotente', async () => {
    const service = new BarOperationsService();

    const started = service.startDevicePairing();
    expect(started.pairingCode).toMatch(/^[A-Z0-9]{6}$/);

    service.confirmDevicePairing('bar-piloto', started.pairingCode, 'TV Box Salão');
    const claimed = service.claimDevicePairingToken(started.pairingCode);
    expect(claimed.paired).toBe(true);
    expect(claimed.deviceToken).toBeDefined();

    // Segunda tentativa de claim do mesmo código não reemite token
    const secondClaim = service.claimDevicePairingToken(started.pairingCode);
    expect(secondClaim.paired).toBe(false);

    const device = service.authenticateDevice(claimed.deviceToken);
    expect(device.deviceTokenHash).toBe(hashDeviceToken(claimed.deviceToken!));

    const hb = service.recordHeartbeat(device, {
      appVersion: '0.1.0',
      cachedTracksCount: 2,
      isOfflineQueueActive: true,
    });
    expect(hb.lastHeartbeatAt).not.toBeNull();

    const sync = service.getPlayerSync(device, 0);
    expect(sync.tracks.length).toBeGreaterThanOrEqual(4);

    const eventId = '99999999-9999-4999-8999-999999999999';
    const batch1 = service.ingestPlayEventsBatch(device, [
      {
        clientEventId: eventId,
        trackId: '11111111-1111-4111-8111-111111111101',
        queueItemId: null,
        startedAt: '2026-12-11T22:00:00.000Z',
        endedAt: '2026-12-11T22:00:24.000Z',
        playedMs: 24_000,
      },
    ]);
    expect(batch1.insertedCount).toBe(1);
    expect(batch1.duplicateCount).toBe(0);

    // Reenvio idempotente do mesmo clientEventId
    const batch2 = service.ingestPlayEventsBatch(device, [
      {
        clientEventId: eventId,
        trackId: '11111111-1111-4111-8111-111111111101',
        queueItemId: null,
        startedAt: '2026-12-11T22:00:00.000Z',
        endedAt: '2026-12-11T22:00:24.000Z',
        playedMs: 24_000,
      },
    ]);
    expect(batch2.insertedCount).toBe(0);
    expect(batch2.duplicateCount).toBe(1);
  });

  it('agrega aplausos em janela de Broadcast, assina sessão de mesa e registra cliques sociais', async () => {
    const service = new BarOperationsService();
    const bar = service.getBarBySlug('bar-piloto');
    const receivedEvents: Array<{ event: string; payload: Record<string, unknown> }> = [];

    const unsubscribe = service.broadcaster.subscribeLocal(bar.id, (msg) => {
      receivedEvents.push({ event: msg.event, payload: msg.payload });
    });

    service.recordApplause('bar-piloto', 2);
    service.recordApplause('bar-piloto', 3);
    const flushedCount = await service.applauseAggregator.flushBar(bar.id);
    expect(flushedCount).toBe(5);
    expect(receivedEvents).toHaveLength(1);
    expect(receivedEvents[0]?.event).toBe('applause.burst');
    expect(receivedEvents[0]?.payload.count).toBe(5);

    unsubscribe();

    const signed = createSignedGuestToken('guest-123');
    expect(verifySignedGuestToken(signed.token)).toBe('guest-123');
    expect(verifySignedGuestToken(`${signed.token}tamper`)).toBeNull();

    const click = service.recordEngagementClick(
      bar.id,
      '11111111-1111-4111-8111-111111111101',
      'instagram',
      'guest-123',
    );
    expect(click.targetPlatform).toBe('instagram');
    expect(service.listEngagementEvents('11111111-1111-4111-8111-111111111101')).toHaveLength(1);
  });

  it('inicia fila automaticamente sem clicar em chamar, avança sozinho ao concluir e respeita o tom do artista', async () => {
    const service = new BarOperationsService();

    service.upsertPublishedTrack({
      trackId: '88888888-8888-4888-8888-888888888808',
      title: 'Faixa Tom Definido pelo Artista',
      artistDisplay: 'Compositor Autoral',
      composerHandle: '@compositor',
      genre: 'MPB',
      isOriginal: true,
      durationMs: 90_000,
      catalogVersion: 3,
      defaultPitchSemitones: -2,
      musicalKey: 'Lá Menor (Am)',
      socialLinks: {},
    });

    // Primeiro pedido com palco livre já nasce em playing e aplica o tom (-2) do artista
    const first = await service.enqueueFromMesa('bar-piloto', 'guest-auto-1', {
      trackId: '88888888-8888-4888-8888-888888888808',
      singerName: 'Rafael',
      pitchSemitones: 3, // tentativa ignorada: artista fixou em -2
    });
    expect(first.status).toBe('playing');
    expect(first.pitchSemitones).toBe(-2);

    // Segundo pedido entra na fila aguardando
    const second = await service.enqueueFromMesa('bar-piloto', 'guest-auto-2', {
      trackId: '22222222-2222-4222-8222-222222222202',
      singerName: 'Bianca',
      pitchSemitones: 0,
    });
    expect(second.status).toBe('queued');

    // Ao concluir a primeira música, a segunda é promovida automaticamente para playing
    await service.updateQueueItem(first.id, 'complete');
    const snapAfterComplete = service.getQueueSnapshot('bar-piloto');
    expect(snapAfterComplete.nowPlaying?.id).toBe(second.id);
    expect(snapAfterComplete.nowPlaying?.status).toBe('playing');
    expect(snapAfterComplete.queued).toHaveLength(0);
  });
});
