import { describe, expect, it } from 'vitest';
import {
  authLoginInputSchema,
  authRegisterInputSchema,
  catalogSearchQuerySchema,
  createTrackInputSchema,
  enqueueTrackInputSchema,
  pairConfirmInputSchema,
  playEventsBatchInputSchema,
  publishTrackInputSchema,
} from '../schemas/api.js';

describe('API Zod schemas', () => {
  it('aceita publishTrackInputSchema quando splits somam exatamente 10.000 bps', () => {
    const result = publishTrackInputSchema.safeParse({
      contractVersion: 'v1.0',
      contractSha256: 'a'.repeat(64),
      ecadAssociationDeclared: false,
      oneStopConfirmed: true,
      splits: [
        { recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 7000 },
        { invitedEmail: 'parceiro@spotke.com.br', shareBps: 3000 },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('rejeita publishTrackInputSchema quando splits não somam 10.000 bps ou repetem coautor', () => {
    const wrongSum = publishTrackInputSchema.safeParse({
      contractVersion: 'v1.0',
      contractSha256: 'a'.repeat(64),
      ecadAssociationDeclared: true,
      oneStopConfirmed: true,
      splits: [{ recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 9000 }],
    });
    expect(wrongSum.success).toBe(false);

    const duplicate = publishTrackInputSchema.safeParse({
      contractVersion: 'v1.0',
      contractSha256: 'a'.repeat(64),
      ecadAssociationDeclared: false,
      oneStopConfirmed: true,
      splits: [
        { invitedEmail: 'Duplicado@spotke.com.br', shareBps: 5000 },
        { invitedEmail: 'duplicado@spotke.com.br', shareBps: 5000 },
      ],
    });
    expect(duplicate.success).toBe(false);
  });

  it('valida limites de tamanho de upload e pitch no pedido da fila', () => {
    expect(
      createTrackInputSchema.safeParse({
        title: 'Modão do Bairro',
        artistDisplay: 'João da Viola',
        genre: 'Sertanejo',
        rawLyricsText: 'Letra completa com mais de dez caracteres',
        uploadFilename: 'modao.wav',
        uploadContentType: 'audio/wav',
        uploadSizeBytes: 200 * 1024 * 1024,
      }).success,
    ).toBe(false);

    expect(
      enqueueTrackInputSchema.safeParse({
        trackId: '11111111-1111-4111-8111-111111111111',
        singerName: 'Maria',
        pitchSemitones: 5,
      }).success,
    ).toBe(false);

    expect(
      enqueueTrackInputSchema.safeParse({
        trackId: '11111111-1111-4111-8111-111111111111',
        singerName: 'Maria',
        pitchSemitones: -2,
      }).success,
    ).toBe(true);

    expect(
      createTrackInputSchema.parse({
        title: 'Modão Autoral',
        artistDisplay: 'João da Viola',
        genre: 'Sertanejo',
        rawLyricsText: 'Letra completa com mais de dez caracteres',
        uploadFilename: 'modao.wav',
        uploadContentType: 'audio/wav',
        uploadSizeBytes: 5_000_000,
        defaultPitchSemitones: -1,
        musicalKey: 'Sol Maior (G)',
      }).defaultPitchSemitones,
    ).toBe(-1);
  });

  it('valida schemas de cadastro e login do Web App mobile', () => {
    expect(
      authRegisterInputSchema.safeParse({
        name: 'Lucas Silva',
        email: 'lucas@spotke.com.br',
        password: '123',
      }).success,
    ).toBe(false);

    expect(
      authRegisterInputSchema.safeParse({
        name: 'Lucas Silva',
        email: 'lucas@spotke.com.br',
        password: 'segredo123',
      }).success,
    ).toBe(true);

    expect(
      authLoginInputSchema.safeParse({
        email: 'email-invalido',
        password: '123',
      }).success,
    ).toBe(false);

    expect(
      authLoginInputSchema.safeParse({
        email: 'lucas@spotke.com.br',
        password: 'segredo123',
      }).success,
    ).toBe(true);
  });

  it('normaliza código de pareamento e valida batch de play_events', () => {
    const pair = pairConfirmInputSchema.parse({ pairingCode: ' k7m9p2 ' });
    expect(pair.pairingCode).toBe('K7M9P2');

    const batch = playEventsBatchInputSchema.safeParse({
      events: [
        {
          clientEventId: '22222222-2222-4222-8222-222222222222',
          trackId: '11111111-1111-4111-8111-111111111111',
          startedAt: '2026-12-11T22:00:00.000Z',
          endedAt: '2026-12-11T22:03:00.000Z',
          playedMs: 180000,
        },
      ],
    });
    expect(batch.success).toBe(true);
  });

  it('permite limit=100 na busca do catálogo (/bar) e rejeita acima de 200', () => {
    expect(catalogSearchQuerySchema.parse({ limit: 100 }).limit).toBe(100);
    expect(catalogSearchQuerySchema.safeParse({ limit: 201 }).success).toBe(false);
  });
});
