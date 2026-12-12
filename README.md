# Spotkê (`spotke`)

Plataforma B2B de **karaokê interativo para bares e restaurantes**, conectando estabelecimentos assinantes a compositores independentes que disponibilizam suas músicas para serem cantadas ao vivo e remuneradas por execuções.

## Visão Geral do Projeto

- **Para bares e restaurantes (assinantes):** sistema moderno de karaokê que roda sem hardware proprietário caro, com cache offline, controle de tom, fila via QR Code na mesa e espaço para promoções do próprio bar na tela — focado em aumentar tempo de permanência e consumo em dias mais fracos.
- **Para compositores e artistas:** upload de músicas com geração assistida de playback/letras sincronizadas (incluindo kit de vídeo vertical para divulgação), visibilidade ao vivo nos bares e remuneração transparente via pool de receita.

Para entender a estratégia completa, riscos, aquisição inicial e roadmap, leia [docs/plano-de-negocio.md](docs/plano-de-negocio.md). Para os detalhes técnicos da stack, modelo de dados, escalabilidade e APIs, leia [docs/arquitetura.md](docs/arquitetura.md). Para acompanhar a metodologia de execução e o backlog das Sprints (incluindo prompts para `/goal`), leia [docs/sprints.md](docs/sprints.md).

## Estrutura Atual do Repositório

```text
spotke/
├── apps/
│   ├── web/                  # Portal, painel do bar e experiência da mesa
│   └── player/               # Player do bar (offline-first)
├── packages/                 # Código compartilhado (audio-engine, db, shared, ui)
├── workers/
│   └── audio-pipeline/       # Pipeline de áudio; kit local em local-1050ti/
├── docs/                     # Negócio, arquitetura, deploy e sprints
├── AGENTS.md                 # Contexto e regras para o Antigravity
└── README.md                 # Visão geral e guia de colaboração
```

## Estado atual e próximo passo (dez/2026)

- O protótipo já roda: `typecheck`, `lint`, `build` (web + player) e os
  testes passaram na revisão de 12/12/2026. Ainda **não** é produção:
  faltam persistência real no lugar dos dados em memória, autenticação de
  compositor sem IDs de demonstração e ingestão sem fallback simulado.
- A direção do catálogo é **músicas existentes**: o usuário entra com
  MP3/WAV/FLAC e a IA separa voz x instrumental e sincroniza a letra.
  Não gerar músicas novas com IA.
- A separação em massa roda localmente na GTX 1050 Ti do Isar (Pascal,
  4 GB), com o kit em
  [`workers/audio-pipeline/local-1050ti/`](workers/audio-pipeline/local-1050ti/README.md):
  MDX-Net Inst HQ 3, versões fixadas da linha CUDA 12.1, segment 256,
  batch 1. **Não atualizar** PyTorch/ONNX Runtime para versões novas
  (cu128+/CUDA 13), porque elas abandonaram Pascal e a GPU para de ser
  usada.
- Teste já feito: “Tudo Sobre Você / Morada” (8min27) separada com esse
  modelo em CPU em 15min24. Falta validar na 1050 Ti: rodar 1 música
  curta, confirmar `CUDAExecutionProvider` no
  `audio-separator --env_info` e só depois deixar o lote rodando.
- Etapa seguinte do pipeline: letra sincronizada sobre o vocal separado
  (Whisper/WhisperX), gerando `lyrics.json` no formato do player.

## Como Trabalhar em Dupla (Git + Antigravity)

Como o histórico de chat do Antigravity é local em cada máquina, todo conhecimento importante do projeto deve ficar versionado aqui no repositório:

1. **Contexto compartilhado:** Sempre mantenha `AGENTS.md` e a pasta `docs/` atualizados com decisões de produto e arquitetura (especialmente [docs/arquitetura.md](docs/arquitetura.md)). Assim, ao clonar ou dar `git pull`, o Antigravity de ambos os fundadores terá o mesmo contexto.
2. **Branches separadas:** Evitem desenvolver simultaneamente direto na `main`. Criem branches por funcionalidade (ex.: `feat/player-bar`, `feat/portal-compositor`) e integrem via Pull Request no GitHub.
3. **Segredos protegidos:** Nunca façam commit de arquivos `.env` ou chaves de API. Quando criarem variáveis de ambiente, documentem apenas os nomes em um `.env.example`.
4. **Sincronização frequente:** Antes de iniciar uma nova sessão com o Antigravity, rodem `git pull` na `main` para garantir que o agente leia a versão mais recente do projeto.
