# Spotkê — separação local na GTX 1050 Ti

Kit para separar voz x instrumental de músicas existentes (MP3/WAV/FLAC) em
massa, localmente, sem GPU na nuvem. Pensado para a GTX 1050 Ti (Pascal,
compute 6.1, 4 GB de VRAM) com i5 de 4ª geração e 16 GB de RAM.

## Por que versões fixadas

O CUDA 13 removeu Pascal, e builds recentes do PyTorch (cu128 em diante)
também largaram essa geração. Instalar "o mais novo" faz a GPU simplesmente
não ser usada — ou dá erro de kernel. A receita abaixo fixa versões da linha
CUDA 12.1, que ainda enxergam a 1050 Ti.

## Instalação (Windows, PowerShell)

Pré-requisitos: Python 3.11 e FFmpeg no PATH (`winget install Gyan.FFmpeg`).

```powershell
cd workers\audio-pipeline\local-1050ti
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
# PyTorch da linha cu121 (ainda suporta Pascal) — NÃO troque por cu128/cu130
pip install torch==2.4.1+cu121 --index-url https://download.pytorch.org/whl/cu121
# ONNX Runtime fixado: versões novas pedem CUDA 13
pip install onnxruntime-gpu==1.19.2
pip install "audio-separator[gpu]==0.30.0"
audio-separator --env_info
```

No `--env_info`, o que importa é aparecer `CUDAExecutionProvider available`.
Se não aparecer, adicione a pasta de DLLs do PyTorch ao PATH da sessão e
teste de novo:

```powershell
$env:PATH = "$PWD\.venv\Lib\site-packages\torch\lib;$env:PATH"
audio-separator --env_info
```

## Processar em massa

1. Jogue os MP3/WAV/FLAC na pasta `entrada` (criada pelo script; ignorada
   pelo Git).
2. Rode: `.\processar.ps1`
3. Cada música ganha uma subpasta em `saida` com instrumental e vocal em
   FLAC.
4. Rodar de novo pula o que já tem os dois stems — pode deixar a fila
   trabalhando à noite e retomar depois. Resultado parcial (um stem só)
   é reprocessado.

O script usa o modelo `UVR-MDX-NET-Inst_HQ_3.onnx` (MDX-Net leve, pensado
para karaokê), com `mdx_segment_size=256` e batch 1, tamanho seguro para os
4 GB. Se der falta de memória de vídeo em alguma música longa, baixe o
segment size para 128 no script — fica um pouco mais lento, mas cabe.

## Expectativa realista

- A 1050 Ti está abaixo do mínimo que o UVR recomenda para GPU (GTX 1060
  6 GB), então trate como "funciona com segment pequeno", não como máquina
  de produção rápida.
- Teste primeiro com 1 música curta e confira o log: se ele disser que
  caiu para CPU, o problema é instalação/CUDA, não a música.
- BS-RoFormer fica para depois (ou para a nuvem): nos 4 GB ele tende a
  estourar memória ou ficar lento demais para lote.
- Letra sincronizada é a etapa seguinte (Whisper no vocal separado); este
  kit resolve só voz x instrumental.
- Referência de qualidade/tempo: a música de teste "Tudo Sobre Você /
  Morada" (8min27) foi separada com este mesmo modelo em CPU em 15min24;
  na 1050 Ti deve cair bastante.

## Para o Antigravity continuar daqui

Ao abrir este repositório no PC do Isar, leia primeiro a seção 5 do
`AGENTS.md` da raiz. Resumo do que não pode mudar sem testar:

1. Não atualize `torch`, `onnxruntime-gpu` nem `audio-separator` para
   versões mais novas: a linha CUDA 12.1 fixada acima é a última que
   enxerga a GTX 1050 Ti (Pascal).
2. Antes de qualquer lote, rode `audio-separator --env_info`, confirme
   `CUDAExecutionProvider available` e separe 1 música curta conferindo
   no log que foi GPU, não CPU.
3. Lote é com `.\processar.ps1` (MDX-Net Inst HQ 3, segment 256,
   batch 1). Faltou VRAM: segment 128. Nada de BS-RoFormer em lote nos
   4 GB.
4. Nunca commite `entrada/`, `saida/`, `.venv/` ou arquivos de modelo.
5. Depois que a separação estiver validada na GPU, a próxima entrega é
   a letra sincronizada (Whisper medium/small ou WhisperX sobre o vocal
   separado) gerando `lyrics.json`, e a normalização dos stems para
   -14 LUFS.
