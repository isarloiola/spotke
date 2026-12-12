# Spotkê — Metodologia de Sprints e Playbook para `/goal`

Este documento define a metodologia de execução por **Sprints** do **Spotkê** (`spotke`), estruturada para que os fundadores e o Antigravity (incluindo execuções autônomas via `/goal`) entreguem o MVP e sua blindagem de escala com previsibilidade, qualidade e zero conflito no repositório.

---

## 1. Metodologia de Trabalho (Dupla + `/goal`)

### Princípios operacionais

1. **Uma Sprint = Um objetivo verificável de ponta a ponta:** Cada sprint entrega software testável em um escopo fechado (em ciclos de ~1 semana ou 1 execução focada de `/goal`).
2. **Fluxo Git estrito (branches + PR):**
   - Nunca desenvolver diretamente na `main`.
   - Cada sprint (ou sub-módulo paralelo entre os fundadores) roda em sua própria branch: `feat/sprint-0-monorepo`, `feat/sprint-1-player`, `feat/sprint-2-mesa-qr`, etc.
   - Commits semânticos obrigatórios: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`.
   - Integração na `main` somente via Pull Request após passar nos critérios do **Definition of Done (DoD)**.
3. **Alinhamento contínuo de contexto:** Toda mudança de modelo de dados, variável de ambiente ou decisão técnica relevante atualiza `docs/arquitetura.md` e `.env.example` na mesma branch.
4. **Prioridade de negócio (Fase 0 -> Fase 1):** A sequência de sprints foi ordenada para colocar o **Player do Bar funcionando offline** já na Sprint 1 (habilitando as **2 noites piloto artesanais** da Fase 0 enquanto as demais sprints avançam).

---

## 2. Definition of Ready (DoR) e Definition of Done (DoD)

### Definition of Ready (antes de iniciar `/goal` em uma sprint)
- A sprint possui branch própria criada a partir da `main` atualizada (`git pull`).
- Escopo, pacotes afetados e critérios de aceite da sprint estão claros neste documento e consistentes com [docs/arquitetura.md](arquitetura.md).
- Pré-requisitos de ambiente (runtimes ou variáveis mockadas para testes locais) estão definidos.

### Definition of Done (critérios objetivos para encerrar a sprint)
Uma sprint ou tarefa `/goal` **só é considerada concluída** quando todos os itens abaixo forem verificados:
1. `pnpm typecheck` passando sem erros em todos os pacotes/apps afetados.
2. `pnpm lint` passando sem erros.
3. `pnpm test` executando testes unitários/integração das regras críticas criadas na sprint, com 100% de aprovação.
4. `pnpm build` concluído com sucesso.
5. Interface, copy e mensagens voltadas ao usuário final 100% em **Português do Brasil (PT-BR)**.
6. Nenhum segredo, token real ou arquivo `.env` commitado; `.env.example` atualizado caso novas variáveis tenham surgido.
7. `docs/arquitetura.md` e `docs/sprints.md` atualizados caso tenha havido ajuste técnico ou conclusão de marcos.

---

## 3. Backlog das Sprints (Sprint 0 a Sprint 5)

### Sprint 0 — Fundação do Monorepo, Domínio Financeiro e Banco de Dados
**Objetivo:** Montar a espinha dorsal do monorepo TypeScript, o schema completo do banco e o núcleo puro de cálculo de splits/royalties testado antes de construir UI.

- **Entregáveis:**
  - Configuração de `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, ESLint/Prettier e scripts raiz (`dev`, `build`, `lint`, `typecheck`, `test`).
  - `packages/shared`:
    - Schemas Zod de entrada/saída da API e contrato completo de `lyrics.json` (`schemaVersion: 1`).
    - Motor puro determinístico de splits (`SUM = 10000 bps`) e distribuição de royalties por pool de bar (incluindo algoritmo determinístico de centavos residuais, teto de 3 execuções/dia por faixa/bar e regra de duração mínima `min(60s, 50%)`), com suíte abrangente de testes unitários (`Vitest`).
  - `packages/db`:
    - Schema Drizzle ORM das 15 tabelas descritas em `docs/arquitetura.md` (com `bigint` em centavos, `integer` em `bps`, constraints, índices GIN `pg_trgm` + `unaccent` e definição de particionamento mensal de `play_events` e `composer_engagement_events`).
    - Cliente Postgres configurado para **Supavisor / PgBouncer Transaction mode** (`prepare: false`).
  - `.env.example` documentando todas as variáveis previstas e workflow `.github/workflows/ci.yml` rodando `typecheck`, `lint`, `test` e `build`.
- **Critério de Aceite:** Todos os testes unitários do motor financeiro e validação Zod passam; `pnpm typecheck && pnpm lint && pnpm test && pnpm build` verde no repositório limpo.

---

### Sprint 1 — Motor de Áudio (`packages/audio-engine`) e Player do Bar Offline-First (`apps/player`)
**Objetivo:** Entregar o Player do Bar leve e 100% funcional offline em navegador/TV Box, já utilizável nas **noites piloto da Fase 0** com catálogo local/R2.

- **Entregáveis:**
  - `packages/audio-engine`:
    - Reprodução dual-stem (`instrumental` + `vocals`) sincronizada em um único `AudioContext.currentTime`.
    - `GainNode` independente para guia vocal (`0.0` a `1.0`) e saída master normalizada.
    - `AudioWorklet` + WASM para *pitch shifting* pós-mix (`-4` a `+4` semitons) sem alterar BPM/sincronismo, com fallback seguro caso o navegador não suporte `AudioWorklet`.
    - Proibição estrita de qualquer acesso a `getUserMedia` / microfone no código.
  - `packages/ui`:
    - Componente de letra karaokê palavra por palavra (*sweep* suave por `t0`/`t1`), indicação de estrofe e contagem regressiva em pausas instrumentais.
  - `apps/player` (Vite + React PWA):
    - Service Worker (`Workbox`) + `navigator.storage.persist()` + cache binário em **OPFS** + catálogo/fila/Outbox (`pending_play_events` com `client_event_id`) em **IndexedDB**.
    - Tela de TV (letra em destaque, QR Code da mesa, próximo da fila, espaço para banner promocional do bar e tela pós-música "Momento Stories").
    - Painel rápido de operador/garçom na TV (play/pause/skip, ajuste de tom, volume da guia vocal, adição manual offline).
    - Modo de demonstração/piloto local com faixa de teste normalizada para validar tudo sem depender de backend completo.
- **Critério de Aceite:** Player carrega offline após o primeiro acesso (simulando queda de rede no DevTools), toca os 2 stems em fase, altera pitch sem perder sincronismo da letra e grava `pending_play_events` no IndexedDB.

---

### Sprint 2 — Web App da Mesa (QR Code), Painel do Bar e Realtime Broadcast
**Objetivo:** Conectar os clientes da mesa via QR Code à TV do bar em tempo real sem exigir download de app nem login do cliente.

- **Entregáveis:**
  - `apps/web` (Next.js App Router + rotas `/api/v1` com Zod e tratamento padronizado de erros).
  - Web App da Mesa (`/m/[barSlug]`):
    - Identificação leve sem senha (`guest_session_id` + nome/apelido + mesa opcional).
    - Busca tolerante a acentos via `CatalogSearchProvider` (implementação inicial Postgres `pg_trgm` + `unaccent`), com filtro por **"Música Autoral"**.
    - Fila de pedidos com limites anti-spam por sessão/mesa, suporte a modo livre vs. modo moderado e prevenção de repetição imediata.
    - **Supabase Realtime Broadcast** (`bar:<barId>`) disparado pelas rotas da API (**proibido usar `Postgres Changes`**) para atualizar fila em tempo real e enviar aplausos agregados em janelas de `1s`.
    - Card pós-música autoral com botões rastreados (`POST /api/v1/engagement/click`) para seguir o compositor no Instagram/Spotify/TikTok.
  - Painel do Bar (`/bar/*`):
    - Pareamento de TV Box por código de 6 dígitos (`device_token` com hash SHA-256 em `bar_devices`).
    - Gestão de fila (aprovar/pular/reordenar), cadastro de banners promocionais (`bar_promotions`) e alternância do modo de moderação.
  - Integração do `apps/player` com `/api/v1/player/sync`, `/heartbeat` e `/play-events/batch` (drenagem do Outbox offline).
- **Critério de Aceite:** Cliente escaneia/abre `/m/bar-teste`, pede música, a fila atualiza via Broadcast na TV, o player reproduz, drena `play_events` de forma idempotente e o botão de aplauso reflete na TV.

---

### Sprint 3 — Portal do Compositor e Pipeline Automático de Áudio/IA
**Objetivo:** Permitir que compositores independentes subam músicas, tenham validação antifraude + separação + sincronização automática e publiquem com contrato e splits.

- **Entregáveis:**
  - `workers/audio-pipeline` (Python 3.11+, containerizado para Modal/RunPod Serverless):
    - Validação FFmpeg (duração, sample rate, canais).
    - Integração com `ACRCloud` / `AudD` para bloqueio de fonogramas comerciais (`blocked_copyright`).
    - Separação de stems (`HTDemucs` / `BS-RoFormer`, com bypass caso o compositor envie o instrumental isolado).
    - Normalização *two-pass* para `-14 LUFS` / `-1.0 dBTP` preservando ganho relativo entre instrumental e voz-guia.
    - Alinhamento forçado palavra por palavra em PT-BR (`WhisperX`/CTC) exportando `lyrics.json`.
    - Transcodificação para AAC/Opus e callback autenticado por `HMAC-SHA256`.
  - Portal do Compositor em `apps/web` (`/compositor/*`):
    - Upload direto para `Cloudflare R2` via Presigned PUT URL.
    - Fila durável de disparo de jobs (`QStash` / `Cloudflare Queues` ou abstração de fila com retry).
    - Editor visual de revisão rápida de timestamps de `lyrics.json` reutilizando `packages/ui` + `packages/audio-engine`.
    - Cadastro de coautores (`track_splits` somando `10000 bps`) e aceite versionado de contrato digital (`track_contracts`) com declaração explícita de vínculo ECAD/gestão individual (Lei 9.610/98).
- **Critério de Aceite:** Upload de faixa gera `instrumental`, `vocals` em `-14 LUFS` e `lyrics.json` válido; editor permite ajustar timestamps e publicar a faixa no catálogo dos bares.

---

### Sprint 4 — Motor de Royalties, Ledger, Pix (Asaas) e Kit Vertical 9:16
**Objetivo:** Fechar o ciclo econômico do marketplace com apuração mensal por bar, ledger auditável, cobrança B2B, saque Pix e ferramenta viral de divulgação para o compositor.

- **Entregáveis:**
  - Job batch idempotente de fechamento mensal particionado por `(cycle_id, bar_id)`, gerando `royalty_bar_pools` e lançamentos `ledger_entries` (*append-only*) com janela de carência de 45–60 dias (`available_at`).
  - Integração **Asaas** (`/api/v1/webhooks/asaas` com validação de assinatura):
    - Assinaturas recorrentes dos bares (`active`, `past_due`, `canceled`).
    - Solicitação e liquidação de saque via Pix para compositores (`payout_requests` + débito no ledger).
  - Painel financeiro do compositor (`/compositor/royalties`): saldo liberado vs. em carência, gráfico de execuções por cidade/bar e histórico de repasses.
  - Job assíncrono no `workers/audio-pipeline` para gerar **Kit Vertical 9:16** (MP4 H.264 `1080x1920` com letra sincronizada e @ do compositor) pronto para Reels/TikTok após publicação da música.
- **Critério de Aceite:** Simulação de ciclo mensal com múltiplos bares e coautores fecha sem discrepância de centavos, respeita carência de 45 dias no saque e webhook Asaas atualiza assinatura e saque de forma idempotente.

---

### Sprint 5 — Hardening de Produção, Observabilidade e Prontidão de Escala
**Objetivo:** Preparar a plataforma para operação comercial contínua (quinta a sábado, 19h–23h) e validar o caminho de escala de 50 para 500+ bares.

- **Entregáveis:**
  - Rate limiting distribuído nas rotas públicas de `/m/[barSlug]` (`/queue`, `/applause`, `/catalog`).
  - Manifesto delta estático no R2/CDN com *jitter* aleatório no sync/heartbeat do player (mitigação de *thundering herd* às 19h).
  - Integração `Sentry` (Next.js, Player PWA, Worker Python) + logs estruturados JSON + alerta operacional para dispositivos offline na janela crítica qui–sáb 19h–23h.
  - Testes E2E automatizados cobrindo os 3 fluxos críticos: (1) pareamento + cache offline do player, (2) pedido via QR Code -> execução -> Outbox batch, (3) publicação de faixa -> fechamento de ciclo -> saldo no ledger.
  - Verificação da migração/abstração de `CatalogSearchProvider` e documentação final de operação/deploy.
- **Critério de Aceite:** Suíte E2E verde, alertas de heartbeat validados em staging, checklist de segurança (RLS, HMAC, segredos, `.env.example`) 100% revisado.

---

## 4. Como Disparar Cada Sprint com `/goal`

### Pré-requisitos de ambiente local observados
- **Node.js:** já instalado (`v24.15.0`).
- **`pnpm`:** habilitar antes da Sprint 0 via `corepack enable` (ou instalação global do `pnpm`) para executar comandos do monorepo.
- **Python 3.11+ & FFmpeg:** necessários apenas a partir da **Sprint 3** (`workers/audio-pipeline`).

### Prompt recomendado para iniciar a Sprint 0 com `/goal`

> `/goal Execute a Sprint 0 descrita em docs/sprints.md em uma nova branch feat/sprint-0-monorepo a partir da main: habilite o pnpm se necessário, crie a estrutura do monorepo (pnpm-workspace.yaml, turbo.json, tsconfig.base.json, .env.example e CI), implemente packages/shared (schemas Zod, contrato lyrics.json e motor puro de splits/royalties com testes unitários completos no Vitest) e packages/db (schema Drizzle das 15 tabelas de docs/arquitetura.md com Supavisor prepare: false). Só encerre quando pnpm typecheck, pnpm lint, pnpm test e pnpm build passarem 100%.`

### Boas práticas ao usar `/goal` nas sprints seguintes
- Sempre cite **explicitamente o número da Sprint**, a **branch `feat/sprint-X-...`** e os **critérios do DoD** (`typecheck`, `lint`, `test`, `build`).
- Ao final de cada `/goal`, revise o diff da branch, abra o Pull Request para a `main` e faça `git pull` na outra máquina para manter ambos os fundadores sincronizados.

---

## 5. Status das Sprints e Pendências de Validação Manual

- **Sprint 0 (`feat/sprint-0-monorepo`):** Concluída (DoD automatizado verde — `typecheck`, `lint`, `test` e `build`).
- **Sprint 1 (`feat/sprint-1-player`):** Concluída no DoD automatizado (29/29 testes verdes e PWA compilado).
  - `[ ] PENDENTE — Validação manual em navegador/TV Box`: executar `pnpm --filter @spotke/player dev`, abrir `http://localhost:5173`, clicar em **Iniciar Karaokê Agora**, testar slider da guia vocal (`0%`–`100%`), controle de tom (`-4` a `+4`), painel do operador (tecla `O`) e simular modo offline no DevTools (confirmar reprodução sem rede e retenção no Outbox).
- **Sprint 2 (`feat/sprint-2-mesa-qr`):** Concluída no DoD automatizado (33/33 testes verdes e `next build` aprovado).
  - `[ ] PENDENTE — Validação manual em navegador`: executar `pnpm --filter @spotke/web dev`, abrir `http://localhost:3000/m/bar-piloto` (pedir música, aplaudir, clicar em seguir compositor) e `http://localhost:3000/bar` (moderar fila, parear código e criar banner promocional).
- **Sprint 3 (`feat/sprint-3-compositor`):** Concluída no DoD automatizado (Portal do Compositor + `workers/audio-pipeline` Python).
  - `[ ] PENDENTE — Validação manual e infraestrutura externa`: testar `http://localhost:3000/compositor` no navegador (upload simulado, revisão rápida da letra e assinatura de contrato + splits) e configurar credenciais reais de `R2_*`, `ACRCLOUD_*`/`AUDD_*` e deploy GPU no Modal/RunPod (`workers/audio-pipeline/Dockerfile` ou `modal_app.py`).
- **Sprint 4 (`feat/sprint-4-royalties-asaas`):** Concluída no DoD automatizado (Motor batch de royalties, ledger *append-only*, Asaas Pix e gerador Kit Vídeo Karaokê 9:16).
  - `[ ] PENDENTE — Validação manual e Sandbox Asaas`: testar `http://localhost:3000/compositor/royalties` no navegador (saque Pix simulado e fechamento 2026-12), configurar `ASAAS_API_KEY` + `ASAAS_WEBHOOK_TOKEN` no sandbox Asaas e validar render FFmpeg MP4 1080×1920 no container GPU.
- **Sprint 5 (`feat/sprint-5-hardening`):** Concluída no DoD automatizado (Rate limiting nas rotas públicas da mesa, manifesto CDN com `ETag` + jitter no player, logs JSON com redação de PII, endpoint de saúde `/api/v1/admin/health` para janela qui–sáb 19h–23h BRT, testes E2E e guia de deploy).
  - `[ ] PENDENTE — Go-Live em Produção`: seguir [docs/deploy-e-operacao.md](deploy-e-operacao.md) para provisionar Supabase, R2, Vercel, Cloudflare Pages, Modal/RunPod e Sentry antes da entrada de bares pagantes.
