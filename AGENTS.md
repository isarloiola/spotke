# Spotkê (`spotke`) — Contexto e Regras do Projeto

Este arquivo fornece o contexto compartilhado do projeto **Spotkê** para qualquer instância do Antigravity (ou colaborador) que abrir este repositório.

## 1. Visão do Produto e Modelo de Negócio

- **Nome do projeto:** Spotkê (`spotke`)
- **Proposta:** Sistema completo de karaokê B2B por assinatura para bares, restaurantes, pubs e espetarias, abastecido por compositores que disponibilizam suas músicas para serem cantadas no local.
- **Documento mestre de estratégia:** Consulte sempre [`docs/plano-de-negocio.md`](docs/plano-de-negocio.md) para detalhes sobre riscos (incluindo catálogo conhecido vs. autoral e direitos autorais/ECAD no Brasil), estratégia de aquisição, monetização e roadmap.

## 2. Os 4 Módulos Planejados do Sistema

1. **Portal do Compositor:** Upload da música e letra, separação automática de voz/instrumental e sincronização de letra palavra por palavra com revisão manual rápida, contrato digital com divisão de coautores (*splits*), geração de kit vertical para divulgação (Reels/TikTok), painel de execuções e repasses via Pix.
2. **Player do Bar (Offline-first):** Aplicação leve para TV Box Android, navegador ou Smart TV. Deve operar com cache local/modo offline (internet de bar é instável), controle de tom (*pitch shifting*), volume independente da guia vocal, fila moderada e espaço na tela para banners promocionais do próprio bar.
3. **Web App da Mesa (QR Code):** Experiência web responsiva **sem necessidade de instalar aplicativo**. O cliente escaneia o QR Code na TV ou na mesa, busca músicas, entra na fila, acompanha a ordem, reage/aplaude quem cantou e recebe um link para seguir o compositor ao final de músicas autorais.
4. **Motor de Royalties (Pool de Receita):** Distribuição proporcional baseada em um **Pool de Receita** (ex.: 30% a 40% da assinatura líquida de cada bar dividida proporcionalmente pelas execuções válidas naquele bar no mês), garantindo previsibilidade de margem e proteção contra fraudes.

## 3. Restrições Críticas e Boas Práticas do Domínio

- **Latência de microfone:** Nunca rotear áudio de microfone ao vivo pelo navegador/app do player. O microfone deve sempre entrar fisicamente na mesa de som/caixa junto com a saída de áudio do player para evitar delay.
- **Normalização de áudio:** Toda faixa processada na plataforma deve ser normalizada automaticamente para um padrão consistente (ex.: `-14 LUFS`) para evitar picos ou quedas bruscas de volume nos bares.
- **Resiliência offline no bar:** O Player do Bar nunca pode travar a noite do estabelecimento se a internet oscilar; músicas da fila e catálogo essencial precisam de cache local.
- **Antifraude no upload e nos royalties:** Nunca pagar valor fixo por execução acima da margem da assinatura. Prever verificação por *audio fingerprinting* no upload para impedir registro indevido de obras de terceiros e janela de retenção antes do primeiro saque.
- **Direitos autorais (Brasil / ECAD):** Qualquer fluxo de contrato, termo de adesão ou licenciamento no sistema deve deixar explícito o escopo de obra, fonograma, sincronização e vínculo ou não com associações de gestão coletiva.

## 4. Diretrizes de Colaboração e Código

- **Idioma:** Toda a interface do usuário, copy de produto, documentação e mensagens voltadas aos usuários finais devem ser escritas em **Português do Brasil (PT-BR)**.
- **Segurança:** Nunca commitar credenciais, tokens, chaves de API ou arquivos `.env`. Sempre manter `.env.example` atualizado quando novas variáveis surgirem.
- **Fluxo com Git:** Trabalhar em branches separadas por tarefa/módulo (`feat/...`, `fix/...`) e abrir Pull Request para a `main`.
- **Evolução da documentação:** Toda decisão técnica relevante (stack escolhida, modelo de dados, integrações de IA, infraestrutura e contratos de API) deve ser registrada em `docs/arquitetura.md` assim que definida.

## 5. Pipeline Local de Separação (GPU do Isar)

Contexto para continuar o trabalho de catálogo no PC do Isar sem perder o
que já foi decidido e testado:

- **Hardware:** GTX 1050 Ti (Pascal, compute 6.1, 4 GB de VRAM), i5 de
  4ª geração, 16 GB de RAM, Windows + PowerShell.
- **Direção do catálogo:** músicas **existentes**, fornecidas em
  MP3/WAV/FLAC. A IA separa voz x instrumental e depois sincroniza a
  letra. Não gerar músicas novas com IA.
- **Kit pronto:** [`workers/audio-pipeline/local-1050ti/`](workers/audio-pipeline/local-1050ti/README.md)
  com `processar.ps1` para lote: joga os arquivos em `entrada/`, roda o
  script e cada música ganha subpasta em `saida/` com instrumental e
  vocal em FLAC. Rodar de novo pula o que já tem os dois stems e
  reprocessa resultado parcial. `entrada/`, `saida/`, `.venv/` e modelos
  nunca vão para o Git.
- **Modelo e parâmetros:** `UVR-MDX-NET-Inst_HQ_3.onnx` (MDX-Net) via
  `audio-separator`, `mdx_segment_size=256`, batch 1. Se faltar VRAM em
  música longa, baixar o segment size para 128. BS-RoFormer não é para
  lote nos 4 GB (estoura memória ou fica lento demais); fica para nuvem
  ou teste pontual de qualidade.
- **Versões fixadas — não atualizar:** `torch==2.4.1+cu121`,
  `onnxruntime-gpu==1.19.2`, `audio-separator[gpu]==0.30.0`, Python 3.11.
  CUDA 13 e PyTorch cu128+ abandonaram Pascal: instalar “o mais novo” faz
  a 1050 Ti não ser usada ou dá erro de kernel. Se algo pedir upgrade,
  recusar e manter a linha CUDA 12.1.
- **Validação antes do lote:** rodar `audio-separator --env_info` e
  confirmar `CUDAExecutionProvider available`; depois separar 1 música
  curta e conferir no log que rodou em GPU, não em CPU. Só então deixar
  o lote trabalhando (pode rodar à noite e retomar, o script é
  idempotente).
- **Referência já medida:** “Tudo Sobre Você / Morada” (8min27, MP3
  183 kbps) foi separada com esse mesmo modelo em CPU em 15min24,
  gerando instrumental e vocal utilizáveis. Na 1050 Ti o tempo deve cair
  bastante; registrar o tempo real aqui quando medir.
- **Próxima etapa depois da separação:** letra sincronizada sobre o
  vocal separado (Whisper medium/small ou WhisperX; large fica no limite
  dos 4 GB), gerando `lyrics.json` com timestamps por palavra no formato
  que o player consome, e normalização para -14 LUFS dos stems finais.

## 6. Modelo Local-First e Pacotes `.spotke` (Sem Dependência de Servidor)

- **Regra de catálogo:** apenas músicas existentes fornecidas pelo artista
  dono da obra ou repertório autorizado do bar (MP3/WAV/FLAC) com origem/autorização
  registrada — com a exceção autorizada na seção 8 para preparação em lote no estúdio local.
- **Persistência local do estúdio:** `data/studio-state.json` (faixas, origens,
  tombstones, bares customizados e histórico de exportações) e `data/media/`
  ficam apenas em disco local (ignorados pelo Git, junto com `*.spotke` e `exports/`).
- **Exportação no PC (`apps/web` e CLI):** tela `/pacotes` e script
  `pnpm package:export` geram pacotes `.spotke` completos ou *delta* por
  `targetBarId`, com tombstones (`removed: true`) para exclusões.
- **Importação transacional no Bar (`apps/player`):** painel **Bastidores da TV**
  (tecla `O`) valida `formatVersion`, `manifest.json`, `lyrics.json` e SHA-256
  de todos os arquivos em memória (com proteção anti-ZIP-bomb) antes de gravar
  no OPFS/IndexedDB em revisão isolada, aplica commit atômico, suporta faixas
  sem `guide-vocal.m4a` e gera backup completo com **Exportar backup**.
- **Licença não-bloqueante:** avisos de vencimento de licença aparecem apenas
  no painel administrativo de bastidores e **nunca** travam a reprodução no bar.

## 7. Exceção autorizada: microfone pelo celular (experimental)

O dono do projeto autorizou, em dez/2026, um modo **experimental e desligado por padrão** de microfone pelo celular do cliente (WebRTC), com atraso aceito. A regra do §3 continua valendo para o caminho padrão: o motor de áudio e o player nunca capturam microfone; só o cardápio (`PhoneMicPanel`) usa `getUserMedia` e apenas quando o dono do bar liga a opção. Detalhes em `docs/arquitetura.md` §12.

## 8. Exceção autorizada: importador de link e playlist do YouTube em lote (estúdio local)

O dono do projeto autorizou, em dez/2026, o importador local do YouTube (vídeo único e **playlist completa**) no estúdio (`/compositor`) via `yt-dlp` + `FFmpeg` + GTX 1050 Ti:

- Cada faixa da playlist é baixada em MP3 local (`data/media/`), tem a letra buscada automaticamente (LRCLIB / lyrics.ovh) ou transcrita via Whisper quando ausente, passa pela separação MDX-Net na GTX 1050 Ti (1 por vez), normalização para `-14 LUFS` e sincronização palavra por palavra.
- Toda faixa importada por lote é salva em `data/studio-state.json` com status `ready_for_review` (**nunca** publicada automaticamente no cardápio nem exportada direto), para que o operador revise letra, metadados e origem/autorização antes de publicar ou gerar pacotes `.spotke`.
- Áudios baixados, estado do lote (`data/youtube-batches.json`), stems e pacotes `.spotke` ficam apenas em disco local (ignorados pelo Git) e as versões CUDA 12.1 fixadas na seção 5 continuam inalteradas.
