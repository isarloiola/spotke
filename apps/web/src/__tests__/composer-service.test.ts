import { describe, expect, it } from 'vitest';
import { getBarOperationsService } from '../lib/bar-service';
import {
  buildDigitalContractText,
  ComposerPortalService,
  DIGITAL_CONTRACT_VERSION,
  sha256Hex,
} from '../lib/composer-service';
import { createR2PresignedPutUrl } from '../lib/r2-storage';
import { signPipelinePayload, verifyPipelineSignature } from '../lib/webhook-hmac';

describe('Sprint 3 — Portal do Compositor, Webhook HMAC e Publicação', () => {
  it('executa ciclo completo: rascunho -> processamento -> revisão -> contrato/splits -> catálogo do bar', async () => {
    const composerService = new ComposerPortalService();
    const { track, upload } = composerService.createTrackDraft('composer-1', {
      title: 'Sertanejo da Serra',
      artistDisplay: 'Dupla Raiz',
      genre: 'Sertanejo / Modão',
      isOriginal: true,
      rawLyricsText: 'Amanheceu na serra\nCanta com a viola na mao',
      uploadFilename: 'serra.wav',
      uploadContentType: 'audio/wav',
      uploadSizeBytes: 12_500_000,
      hasSeparateInstrumental: false,
    });

    expect(track.status).toBe('draft');
    expect(upload.objectKey).toContain(track.id);

    const processed = await composerService.startTrackProcessing(track.id);
    expect(processed.track.status).toBe('ready_for_review');
    expect(processed.track.lufsIntegrated).toBe(-14);
    expect(processed.track.lyrics?.lines).toHaveLength(2);

    // Ajuste de letra pelo editor
    const adjustedLyrics = structuredClone(processed.track.lyrics!);
    adjustedLyrics.lines[0]!.section = 'intro-verso';
    const reviewed = composerService.updateTrackLyrics(track.id, adjustedLyrics);
    expect(reviewed.lyrics?.lines[0]?.section).toBe('intro-verso');

    // Contrato digital + splits 70/30
    const contractText = buildDigitalContractText({
      title: reviewed.title,
      artistDisplay: reviewed.artistDisplay,
      ecadAffiliated: false,
    });
    const published = composerService.publishTrack(track.id, '11111111-1111-4111-8111-111111111111', '127.0.0.1', {
      contractVersion: DIGITAL_CONTRACT_VERSION,
      contractSha256: sha256Hex(contractText),
      ecadAssociationDeclared: false,
      oneStopConfirmed: true,
      splits: [
        { recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 7_000 },
        { invitedEmail: 'parceiro@spotke.com.br', shareBps: 3_000 },
      ],
    });

    expect(published.status).toBe('published');
    expect(published.contract?.contractVersion).toBe(DIGITAL_CONTRACT_VERSION);
    expect(published.splits).toHaveLength(2);

    // Deve estar imediatamente pesquisável no catálogo do bar
    const barSearch = await getBarOperationsService().searchCatalog('bar-piloto', {
      q: 'Sertanejo da Serra',
      onlyOriginals: true,
      limit: 10,
      offset: 0,
    });
    expect(barSearch.items.some((i) => i.trackId === track.id)).toBe(true);
  });

  it('bloqueia música comercial por audio fingerprinting e impede publicação', async () => {
    const composerService = new ComposerPortalService();
    const { track } = composerService.createTrackDraft('composer-2', {
      title: 'Cópia Comercial',
      artistDisplay: 'Teste Fraude',
      genre: 'Pop',
      isOriginal: true,
      rawLyricsText: 'Letra qualquer de teste com mais de dez caracteres',
      uploadFilename: 'copia.mp3',
      uploadContentType: 'audio/mpeg',
      uploadSizeBytes: 5_000_000,
      hasSeparateInstrumental: false,
    });

    const result = await composerService.startTrackProcessing(track.id, {
      simulateCommercialBlock: true,
    });
    expect(result.track.status).toBe('blocked_copyright');

    expect(() =>
      composerService.publishTrack(track.id, '11111111-1111-4111-8111-111111111111', '127.0.0.1', {
        contractVersion: DIGITAL_CONTRACT_VERSION,
        contractSha256: 'a'.repeat(64),
        ecadAssociationDeclared: false,
        oneStopConfirmed: true,
        splits: [
          { recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 10_000 },
        ],
      }),
    ).toThrow(/copyright/i);
  });

  it('valida assinatura HMAC-SHA256 com proteção anti-replay e geração SigV4 R2', () => {
    const rawBody = '{"jobId":"j1","status":"succeeded"}';
    const ts = 1_700_000_000;
    const secret = 'segredo-super-forte-32-chars-spotke';
    const sig = signPipelinePayload(rawBody, ts, secret);

    expect(
      verifyPipelineSignature(rawBody, String(ts), sig, secret, { nowSec: ts + 60 }),
    ).toBe(true);
    expect(
      verifyPipelineSignature(rawBody, String(ts), sig, secret, { nowSec: ts + 600 }),
    ).toBe(false);
    expect(
      verifyPipelineSignature(rawBody, String(ts), `${sig}x`, secret, { nowSec: ts + 10 }),
    ).toBe(false);

    // Sem credenciais R2 no ambiente, retorna fallback local-pilot
    const localUrl = createR2PresignedPutUrl({
      objectKey: 'raw/u1/t1/musica.wav',
      contentType: 'audio/wav',
    });
    expect(localUrl.mode).toBe('local-pilot');
  });
});
