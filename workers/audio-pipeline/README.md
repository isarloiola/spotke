# Spotkê — `workers/audio-pipeline`

Worker Python GPU responsável pelo pipeline assíncrono de áudio das músicas enviadas no **Portal do Compositor**:

1. Validação técnica com `FFmpeg` (duração, taxa de amostragem e canais).
2. Verificação antifraude via *audio fingerprinting* (`ACRCloud` ou `AudD`) bloqueando fonogramas comerciais (`blocked_copyright`).
3. Separação de stems (`HTDemucs` / `BS-RoFormer`), com **bypass automático** quando o compositor já envia instrumental separado.
4. Normalização *two-pass* para **`-14.0 LUFS`** com teto de **`-1.0 dBTP`**, aplicando o **mesmo ganho linear** no instrumental e na voz-guia para preservar o equilíbrio da mix.
5. Alinhamento forçado palavra por palavra em Português do Brasil (`WhisperX`/CTC) gerando `lyrics.json` v1.
6. Transcodificação AAC/Opus + upload no `Cloudflare R2` + callback autenticado por `HMAC-SHA256` para `/api/v1/webhooks/audio-pipeline`.

## Testes locais (sem necessidade de GPU)

```powershell
py -m unittest discover -s workers/audio-pipeline/tests -v
```
