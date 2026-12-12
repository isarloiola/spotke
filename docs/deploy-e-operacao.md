# Spotkê — Guia de Deploy em Produção e Operação

Este documento consolida os passos de implantação, configuração de segredos e rotina operacional do **Spotkê** para rodar com estabilidade nas noites de movimento dos bares (quinta a sábado, 19h–23h BRT).

---

## 1. Mapa de Serviços em Produção

| Componente | Onde Publicar | Diretório no Monorepo |
| :--- | :--- | :--- |
| **Portal Web, Mesa QR, Painel do Bar e API `/api/v1`** | Vercel | `apps/web` |
| **Player do Bar (PWA Offline-First)** | Cloudflare Pages | `apps/player` |
| **Banco de Dados, Auth e Realtime Broadcast** | Supabase (Região `sa-east-1` / São Paulo) | `packages/db` |
| **Mídia (Stems, `lyrics.json`, Vídeos 9:16 e Banners)** | Cloudflare R2 + Domínio CDN | — |
| **Pipeline GPU (Demucs, `-14 LUFS`, WhisperX, Vídeo 9:16)** | Modal ou RunPod Serverless | `workers/audio-pipeline` |

---

## 2. Passo a Passo de Implantação

### 2.1 Banco de Dados (Supabase + Drizzle)
1. Crie o projeto no Supabase na região **São Paulo (`sa-east-1`)**.
2. Copie a URL **Transaction Pooler (porta `6543`)** para `DATABASE_URL` e a **Session/Direct (porta `5432`)** para `DATABASE_DIRECT_URL`.
3. Aplique a migration inicial e o DDL complementar de busca/particionamento:
   ```powershell
   pnpm --filter @spotke/db db:migrate
   ```
   Em seguida execute [packages/db/sql/0001_extensions_indexes_and_partitioning.sql](../packages/db/sql/0001_extensions_indexes_and_partitioning.sql) no SQL Editor do Supabase para ativar `pg_trgm`, `unaccent` e o índice GIN de busca tolerante a acentos.

### 2.2 Cloudflare R2
1. Crie os buckets `spotke-raw-uploads` (privado) e `spotke-media` (conectado a domínio CDN com cache).
2. Configure CORS no bucket `spotke-raw-uploads` permitindo `PUT` a partir do domínio de produção do `apps/web` para os uploads diretos com Presigned URL.

### 2.3 Worker Python GPU (`workers/audio-pipeline`)
1. Faça deploy no **Modal** usando [workers/audio-pipeline/modal_app.py](../workers/audio-pipeline/modal_app.py) ou em container GPU usando [workers/audio-pipeline/Dockerfile](../workers/audio-pipeline/Dockerfile).
2. Defina o mesmo segredo forte em `AUDIO_PIPELINE_WEBHOOK_SECRET` tanto no Worker quanto na Vercel (autenticação HMAC-SHA256 com janela anti-replay de 300s).

### 2.4 Webhooks Asaas (Cobrança B2B e Pix)
1. No painel Asaas, aponte o webhook para `https://app.spotke.com.br/api/v1/webhooks/asaas`.
2. Configure o token de segurança igual a `ASAAS_WEBHOOK_TOKEN`.

### 2.5 Frontend + API (`apps/web` na Vercel) e Player (`apps/player` no Cloudflare Pages)
- **Vercel (`apps/web`):** Root Directory `apps/web`, Build Command `cd ../.. && pnpm turbo run build --filter=@spotke/web`. Preencher todas as variáveis de [.env.example](../.env.example).
- **Cloudflare Pages (`apps/player`):** Build Command `pnpm install && pnpm --filter @spotke/player build`, Output Directory `apps/player/dist`, definindo `VITE_API_BASE_URL=https://app.spotke.com.br`.

---

## 3. Monitoramento na Janela Crítica (Qui–Sáb, 19h–23h BRT)

- **Health Check operacional:** `GET /api/v1/admin/health` verifica o `lastHeartbeatAt` de todas as TVs pareadas.
- Durante quinta, sexta e sábado entre 19h e 23h (horário de Brasília), qualquer TV Box sem heartbeat há mais de 3 minutos gera alerta **`critical`** (`status: "degraded"`).
- **Logs e Sentry:** Todos os logs estruturados passam por redação automática de PII (`pixKey`, `cpf`, `cnpj`, `deviceToken`, `authorization`, `secret`). Configure `SENTRY_DSN` e `NEXT_PUBLIC_SENTRY_DSN` antes de abrir para bares pagantes.

---

## 4. Checklist Pré-Lançamento (Go-Live)

- [ ] Nenhuma credencial ou arquivo `.env` commitado no repositório.
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` e `py -m unittest` 100% verdes.
- [ ] Validação manual em TV Box real (cabo de áudio na mini mesa de som física com microfones em paralelo, sem capturar microfone pelo navegador).
- [ ] Teste de queda de internet no bar confirmando reprodução contínua pelo cache OPFS + drenagem posterior do Outbox.
- [ ] Contrato digital de adesão revisado por assessoria jurídica (Lei nº 9.610/98 e escopo ECAD).
