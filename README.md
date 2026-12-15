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
├── scripts/
│   └── export-spotke.mjs     # CLI para exportação de pacotes .spotke (full/delta)
├── workers/
│   └── audio-pipeline/       # Pipeline de áudio; kit local em local-1050ti/
├── docs/                     # Negócio, arquitetura, deploy e sprints
├── .env.example              # Template oficial de variáveis de ambiente
├── AGENTS.md                 # Contexto e regras para o Antigravity
└── README.md                 # Visão geral e guia de colaboração
```

## Comandos Rápidos

```powershell
# Instalar dependências (workspace pnpm)
pnpm install

# Rodar portal web (:3000) + player offline (:5173) em desenvolvimento
# Sobe em HTTPS (certificado autoassinado gerado em certs/, ignorado pelo Git).
# Acesse por https://<IP-do-PC>:3000 e aceite o aviso do certificado uma vez em cada aparelho.
pnpm dev

# Verificação completa de qualidade
pnpm typecheck
pnpm lint
pnpm test
pnpm build

# Exportar pacotes .spotke pelo terminal
pnpm package:export --demo --mode full --out .\exports\demo.spotke
pnpm package:export --bar bar-piloto --mode delta --out .\exports\bar-piloto-delta.spotke

# Importar e converter todas as músicas de um perfil (/playlists) ou playlist do YouTube em segundo plano
pnpm youtube:import -- --url https://www.youtube.com/@justhokage22b/playlists
```

## Mapa de Rotas Principais

### Aplicações & Páginas

| App / Porta | Rota | Público | Função |
| :--- | :--- | :--- | :--- |
| `apps/player` (`:5173`) | `/` | TV do Bar | Player PWA offline-first em tela cheia, wallpapers, fila autônoma e Bastidores (`O`) para importar/exportar `.spotke` |
| `apps/web` (`:3000`) | `/` | Geral | Hub inicial com links para Mesa, Painel do Bar, Portal e Pacotes `.spotke` |
| `apps/web` (`:3000`) | `/compositor` | Compositor / Curador | Upload MP3/WAV/FLAC, origem/autorização, separação GTX 1050 Ti, Estúdio de Letra e contrato digital |
| `apps/web` (`:3000`) | `/compositor/royalties` | Compositor | Extrato de execuções, saldo em carência/liberado e solicitação de Pix |
| `apps/web` (`:3000`) | `/bar` | Dono do Bar / Garçom | Fila ao vivo, catálogo do bar, pareamento de TVs, banners e QR Code das mesas; aba **Mesa de Som & Microfone** |
| `apps/web` (`:3000`) | `/bar/audio` | Dono do Bar | Mesa de som em tempo real: tom (-4..+4), ganho da música e da guia vocal, reverb (Seco/Bar/Palco/Salão), guia de microfone físico e modo experimental de microfone pelo celular |
| `apps/web` (`:3000`) | `/pacotes` | Operação / Curador | Cadastro de bares de destino, prévia de elegibilidade, exportação `.spotke` completo/delta e histórico |
| `apps/web` (`:3000`) | `/m/[barSlug]` | Cliente na Mesa (QR Code) | Busca de músicas sem app, pedidos na fila, aplausos ao vivo e links do compositor |

### Principais Endpoints REST (`/api/v1` em `apps/web`)

| Grupo | Rotas |
| :--- | :--- |
| **Pacotes `.spotke` & Bares** | `GET/POST /api/v1/packages/export`, `GET/POST /api/v1/bars` |
| **Estúdio & Faixas** | `GET/POST /api/v1/tracks`, `PUT /api/v1/tracks/local-upload`, `GET/PATCH/DELETE /api/v1/tracks/:id`, `POST /api/v1/tracks/:id/process`, `PATCH /api/v1/tracks/:id/lyrics`, `POST /api/v1/tracks/:id/realign`, `POST /api/v1/tracks/:id/publish`, `GET /api/v1/tracks/:id/media`, `POST /api/v1/tracks/:id/vertical-kit`, `GET /api/v1/artists`, `POST /api/v1/tracks/youtube-batch/preview`, `GET/POST /api/v1/tracks/youtube-batch`, `GET/DELETE /api/v1/tracks/youtube-batch/:batchId` |
| **Mesa QR & Tempo Real** | `GET /api/v1/bars/:barSlug/catalog`, `GET/POST /api/v1/bars/:barSlug/queue`, `POST /api/v1/bars/:barSlug/applause`, `GET /api/v1/bars/:barSlug/stream` (SSE), `POST /api/v1/engagement/click`, `GET/POST /api/v1/auth/*` |
| **Bar, Player & Saúde** | `POST /api/v1/player/pair/start`, `GET/POST /api/v1/bar/devices/pair/confirm`, `GET/POST/PATCH /api/v1/bar/promotions`, `GET/PATCH /api/v1/bar/audio` (mesa de som; evento SSE `audio.updated`), `POST /api/v1/bar/mic/signal` (sinalização WebRTC do microfone pelo celular; evento SSE `mic.signal`), `PATCH /api/v1/bar/queue/:itemId`, `GET /api/v1/catalog/manifest`, `GET /api/v1/player/sync`, `POST /api/v1/player/heartbeat`, `POST /api/v1/player/play-events/batch`, `GET /api/v1/admin/health` |

## Estado atual e modelo local-first (dez/2026)

- **Operação 100% offline-first com pacotes `.spotke`:** o processamento e a curadoria rodam localmente no PC (GTX 1050 Ti + Estúdio Web em `/compositor`), geram um pacote fechado `.spotke` (ZIP com `manifest.json`, áudios `.m4a`, `lyrics.json`, `cover.jpg` opcional, digests SHA-256 e tombstones) que é levado por pen drive ou download e importado direto no `Player do Bar` (`apps/player`) sem depender de internet nem servidor na hora do show.
- **Direção e regras do catálogo:** músicas **existentes** fornecidas pelo artista dono da obra ou repertório autorizado do bar (MP3/WAV/FLAC) com origem/autorização registrada. Não usar YouTube nem músicas geradas por IA.
- **Pipeline local GPU (GTX 1050 Ti):** kit em [`workers/audio-pipeline/local-1050ti/`](workers/audio-pipeline/local-1050ti/README.md) com versões fixadas da linha CUDA 12.1 (`torch==2.4.1+cu121`, `onnxruntime-gpu==1.19.2`, `audio-separator[gpu]==0.30.0`, Python 3.11). **Não atualizar** para CUDA 13 / cu128+, pois abandonaram Pascal.
- **Persistência local em disco:** o estúdio salva faixas, origens, tombstones e histórico de exportações por bar em `data/studio-state.json` e mídias em `data/media/` (ambos ignorados pelo Git, assim como `*.spotke` e `exports/`).

## Como Exportar, Importar e Restaurar Backup (`.spotke`)

### 1. Exportar pacotes no seu PC (`apps/web` ou CLI)

Somente faixas **publicadas**, com **origem/autorização registrada** (artista dono da obra ou repertório do bar) e `instrumental.m4a` em disco entram no pacote.

**Pela interface web (`/pacotes`):**
1. Suba os servidores locais (`pnpm dev`) e acesse `http://localhost:3000/pacotes` (ou pelo botão **Exportar .spotke →** no Portal do Compositor / Painel do Bar).
2. Escolha o **bar de destino** (ou *Pacote de Demonstração*).
3. Selecione **Pacote Completo** (primeira instalação ou pacote avulso) ou **Pacote Delta** (inclui somente faixas novas, atualizadas e tombstones de músicas removidas desde a última exportação daquele bar).
4. Clique em **Gerar e Baixar .spotke** e confira o tamanho final e o resumo gerado.

**Pela linha de comando (CLI):**
```powershell
# Pacote completo de demonstração
pnpm package:export --demo --mode full --out .\exports\demo.spotke

# Pacote delta apenas com alterações para o bar-piloto
pnpm package:export --bar bar-piloto --mode delta --out .\exports\bar-piloto-delta.spotke
```

### 2. Importar no Player do Bar (100% offline)

1. Abra o `Player do Bar` (`http://localhost:5173` ou build PWA instalado na TV Box/Mini PC do bar).
2. Pressione a tecla **`O`** (ou clique no ícone **⚙** no canto superior direito) para abrir os **Bastidores da TV**.
3. Na seção **Pacotes Offline (.spotke)**, clique em **Importar pacote** e selecione o arquivo `.spotke` do pen drive/pasta local.
4. O player valida `formatVersion`, estrutura do `manifest.json`, `lyrics.json` e o **SHA-256 de todos os arquivos** antes de alterar o catálogo:
   - Se **1 byte** estiver corrompido ou a versão for incompatível, o pacote inteiro é recusado e a biblioteca atual continua tocando normalmente.
   - Se passar, a gravação ocorre de forma transacional e idempotente (versão maior atualiza; versão igual ou menor é ignorada sem duplicar; tombstones removem a faixa e seus arquivos locais).
   - Ao final, aparece o resumo: `X novas, Y atualizadas, Z removidas, W ignoradas`.

### 3. Exportar e restaurar backup em outra máquina

1. Nos **Bastidores da TV** (`O`) do player antigo, clique em **Exportar backup** na seção **Pacotes Offline (.spotke)**. Será baixado um arquivo completo `spotke-backup-<bar>-v<N>.spotke` com toda a biblioteca local.
2. Na máquina nova, abra o `Player do Bar`, pressione **`O`** → **Importar pacote** e selecione o arquivo `.spotke` de backup para restaurar todas as faixas, letras e stems offline.

## Como Trabalhar em Dupla (Git + Antigravity)

Como o histórico de chat do Antigravity é local em cada máquina, todo conhecimento importante do projeto deve ficar versionado aqui no repositório:

1. **Contexto compartilhado:** Sempre mantenha `AGENTS.md` e a pasta `docs/` atualizados com decisões de produto e arquitetura (especialmente [docs/arquitetura.md](docs/arquitetura.md)). Assim, ao clonar ou dar `git pull`, o Antigravity de ambos os fundadores terá o mesmo contexto.
2. **Branches separadas:** Evitem desenvolver simultaneamente direto na `main`. Criem branches por funcionalidade (ex.: `feat/player-bar`, `feat/portal-compositor`) e integrem via Pull Request no GitHub.
3. **Segredos protegidos:** Nunca façam commit de arquivos `.env` ou chaves de API. Quando criarem variáveis de ambiente, documentem apenas os nomes em um `.env.example`.
4. **Sincronização frequente:** Antes de iniciar uma nova sessão com o Antigravity, rodem `git pull` na `main` para garantir que o agente leia a versão mais recente do projeto.
