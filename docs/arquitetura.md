# Spotkê — Arquitetura do Sistema

Este documento define a arquitetura técnica oficial do **Spotkê** (`spotke`) para o MVP (Fase 1) e sua evolução até a escala nacional (Fases 2 e 3), em conformidade com o plano estratégico em [plano-de-negocio.md](plano-de-negocio.md) e com as restrições de domínio definidas em [AGENTS.md](../AGENTS.md).

---

## 1. Princípios Arquiteturais e Restrições de Domínio

As decisões abaixo orientam toda a engenharia do Spotkê desde o dia 1:

1. **Zero latência de microfone (regra física obrigatória):** O navegador e o `Player do Bar` **nunca** capturam ou roteiam áudio de microfone ao vivo. O áudio da TV Box/computador sai por P2/HDMI/interface para uma mini mesa de som analógica ou caixa amplificada, onde os microfones sem fio entram fisicamente em paralelo. O software atua exclusivamente como reprodutor de stems e interface visual.
2. **Offline-first real no estabelecimento:** A internet de bares oscila nos horários de pico (quinta a sábado, 19h–23h). Uma vez pareado e sincronizado, o `Player do Bar` precisa tocar a fila, o catálogo essencial em cache local, ajustar tom (*pitch*) e alternar o volume da voz-guia mesmo com queda total de internet, registrando execuções em fila local (*Outbox*) para sincronização posterior.
3. **Normalização acústica padronizada (`-14 LUFS`):** Todo áudio entregue aos bares passa por normalização *two-pass* para `-14 LUFS` integrados com teto de `-1.0 dBTP` (*True Peak*), preservando o ganho relativo entre instrumental e voz-guia para evitar picos súbitos ou quedas de volume no som do bar.
4. **Economia unitária protegida (Pool de Receita + Antifraude):** O sistema nunca paga valor fixo por execução acima da assinatura. Os repasses são calculados mensalmente sobre um percentual líquido da assinatura de cada bar (30%–40%), com verificação antifraude de *audio fingerprinting* no upload, detecção de repetição anômala e carência de 45–60 dias antes do primeiro saque.
5. **Rastreabilidade jurídica (ECAD e Lei 9.610/98):** Todo upload de música registra versão exata do contrato digital aceito, hash do documento, IP/timestamp, divisão de coautores em *basis points* (`share_bps` somando `10000`), titularidade da obra e do fonograma, além da declaração de vínculo ou não a associações de gestão coletiva (UBC, Abramus, etc.).
6. **Separação de superfície crítica:** O `Player do Bar` é uma aplicação estática isolada, extremamente leve para rodar em TV Box Android de entrada ou mini PC, sem carregar o bundle administrativo do Portal do Compositor ou SSR do Next.js.

---

## 2. Stack Tecnológica e Infraestrutura (Decisões Arquiteturais)

A escolha prioriza velocidade de entrega por uma dupla de fundadores, custo mensal mínimo no início e ausência de taxas ocultas de tráfego de mídia.

| Camada / Componente | Tecnologia Escolhida | Papel na Arquitetura | Justificativa para o MVP Enxuto |
| :--- | :--- | :--- | :--- |
| **Monorepo** | `pnpm` + `Turborepo` | Orquestração de workspaces, build e tipos compartilhados | Compartilha schemas Zod, tipos Drizzle e motor de áudio entre apps sem duplicação. |
| **Portal Web + API + Mesa QR** | `Next.js` (App Router, TypeScript) na Vercel | Portal do Compositor, Painel do Bar, Web App da Mesa (`/m/[barSlug]`) e API `/api/v1` | SSR/SEO para páginas públicas, rotas de API tipadas e deploy contínuo sem gerenciar servidor. |
| **Player do Bar (Offline-First)** | `Vite` + `React` + PWA (`Workbox` + `OPFS` + `IndexedDB`) na Cloudflare Pages | Aplicação exclusiva da TV do bar | Bundle enxuto, boot instantâneo, controle total de Service Worker/OPFS e baixo uso de RAM em TV Box. |
| **Motor de Áudio no Browser** | `Web Audio API` + `AudioWorklet` (WASM) | Reprodução sincronizada de 2 stems, mix de guia vocal e *pitch shifting* em tempo real | Permite ajuste de `-4` a `+4` semitons sem alterar a velocidade da música nem o sincronismo da letra. |
| **Banco, Auth e Tempo Real** | `Supabase` (`PostgreSQL` + `Auth` + `Realtime Broadcast`) + `Drizzle ORM` | Persistência relacional via Supavisor, RLS, autenticação e pub/sub em memória para fila/aplausos | Elimina gestão de Postgres/Redis separados; `pg_trgm` + `unaccent` entregam busca rápida; Drizzle garante migrations versionadas. |
| **Armazenamento de Mídia e CDN** | `Cloudflare R2` | Armazenamento de áudios brutos, stems AAC/Opus, `lyrics.json`, banners e vídeos 9:16 | **Zero taxa de egress** (download de catálogo pelos bares não gera surpresa na fatura). |
| **Pipeline de Áudio e IA** | `Python 3.11+` + `FFmpeg` + `Demucs`/`BS-RoFormer` + `WhisperX`/CTC em GPU sob demanda (`Modal` ou `RunPod Serverless`) | Separação de voz/instrumental, normalização `-14 LUFS`, alinhamento palavra por palavra e render de vídeo vertical | Paga apenas pelos segundos de GPU consumidos no processamento de cada upload, sem GPU ociosa 24h. |
| **Antifraude de Upload** | `ACRCloud` ou `AudD` | *Audio fingerprinting* contra catálogo fonográfico comercial | Impede cadastro indevido de fonogramas de terceiros na plataforma. |
| **Pagamentos e Repasses Pix** | `Asaas` (ou provedor equivalente com split/Pix API) | Cobrança recorrente B2B (Pix/boleto/cartão) dos bares e envio de Pix aos compositores | API brasileira madura, webhooks nativos para inadimplência e transferências Pix automatizadas. |
| **Observabilidade** | `Sentry` + Logs estruturados JSON | Rastreamento de erros de frontend/API/worker e heartbeat dos players | Alerta proativo na janela crítica dos bares (quinta a sábado, 19h–23h). |

---

## 3. Visão Geral da Arquitetura

O diagrama abaixo representa os fluxos entre os atores em campo (compositor, dono do bar, TV Box e clientes na mesa), os serviços web e o pipeline assíncrono de áudio.

```mermaid
flowchart TD
    Compositor["Compositor (Browser)"] -->|"Upload, splits, revisão de letra"| WebApp["apps/web (Next.js + API v1 / Vercel)"]
    DonoBar["Dono do Bar / Garçom (Browser)"] -->|"Gestão de assinatura, banners e fila"| WebApp
    ClienteMesa["Cliente na Mesa (QR Code / Browser)"] -->|"Busca, pedido na fila, aplausos, seguir artista"| WebApp

    PlayerBar["apps/player (PWA Offline-First / TV Box)"] -->|"Auth dispositivo, sync catálogo e Outbox"| WebApp
    PlayerBar -->|"Download de stems AAC/Opus e lyrics.json"| R2["Cloudflare R2 + CDN"]
    PlayerBar <-->|"WebSockets: fila, controle e aplausos"| Realtime["Supabase Realtime"]
    ClienteMesa <-->|"WebSockets: fila ao vivo e reações"| Realtime

    WebApp -->|"Presigned PUT/GET URLs"| R2
    WebApp -->|"Leitura/Escrita + Drizzle ORM"| Postgres["Supabase PostgreSQL + Auth"]
    WebApp -->|"Dispara job assíncrono (HTTP + HMAC)"| WorkerGPU["workers/audio-pipeline (Python GPU / Modal ou RunPod)"]

    WorkerGPU -->|"Baixa áudio bruto e grava stems/vídeo"| R2
    WorkerGPU -->|"Verifica obra comercial"| Fingerprint["ACRCloud / AudD (Audio Fingerprinting)"]
    WorkerGPU -->|"Callback de status e métricas"| WebApp

    WebApp -->|"Assinaturas B2B e Pix de repasse"| Asaas["Asaas (Pagamentos e Pix)"]
    Asaas -->|"Webhooks de cobrança e liquidação"| WebApp
```

---

## 4. Estrutura do Monorepo

O código será organizado em um monorepo gerenciado com `pnpm` workspaces e `Turborepo`:

```text
spotke/
├── apps/
│   ├── web/                          # Next.js App Router (Portal do Compositor, Painel do Bar, Web App da Mesa e API /api/v1)
│   └── player/                       # Vite + React PWA offline-first exclusivo para TV Box / Smart TV / Mini PC
├── packages/
│   ├── db/                           # Schema Drizzle ORM, migrations SQL, seeds e cliente Postgres tipado
│   ├── shared/                       # Schemas Zod, DTOs, constantes de negócio, cálculo de splits e formato lyrics.json
│   ├── audio-engine/                 # Motor Web Audio API (dual-stem, GainNode guia vocal e AudioWorklet WASM de pitch)
│   └── ui/                           # Design system compartilhado (componentes base, tokens PT-BR e leitor de letra karaokê)
├── workers/
│   └── audio-pipeline/               # Serviço Python containerizado (FFmpeg, Demucs/BS-RoFormer, WhisperX, Render 9:16)
├── docs/
│   ├── plano-de-negocio.md           # Estratégia de negócio, aquisição, riscos e roadmap
│   └── arquitetura.md                # Este documento de arquitetura técnica
├── .env.example                      # Catálogo completo de variáveis de ambiente (sem segredos)
├── AGENTS.md                         # Contexto e regras do repositório
└── README.md                         # Guia de uso e colaboração
```

### Por que separar `apps/player` de `apps/web`?

- **Resiliência offline:** O `apps/player` é compilado como conjunto estático previsível e servido na borda via Cloudflare Pages com Service Worker pré-cacheador (`Workbox`). Atualizações do Portal do Compositor ou da interface da mesa não quebram o cache da TV dos bares.
- **Orçamento de memória em TV Box:** TV Boxes Android baratas (~R$ 200) têm entre 2 GB e 4 GB de RAM compartilhada. Manter o player isolado evita hidratação SSR desnecessária e reserva memória para buffers de áudio decodificados e OPFS.
- **Reuso visual:** O componente de renderização de letra sincronizada (karaokê palavra por palavra) reside em `packages/ui` e `packages/audio-engine`, garantindo que a prévia de revisão no Portal do Compositor reproduza exatamente o mesmo comportamento visual da TV do bar.

---

## 5. Arquitetura Detalhada dos 4 Módulos

### 5.1 Portal do Compositor e Pipeline de Áudio/IA

O compositor envia o áudio (mix completo ou par `mix + instrumental`) e a letra em texto puro, informa os dados autorais/coautores e recebe a faixa processada para revisão rápida antes da publicação.

```mermaid
sequenceDiagram
    actor C as Compositor
    participant W as "apps/web (API v1)"
    participant R2 as "Cloudflare R2"
    participant DB as "PostgreSQL (Supabase)"
    participant GPU as "Worker Python GPU"
    participant FP as "ACRCloud / AudD"

    C->>W: POST /api/v1/tracks (metadados + letra)
    W->>DB: Cria track (status=draft) e audio_job (queued)
    W->>R2: Gera Presigned PUT URL (raw audio)
    W-->>C: Retorna trackId e uploadUrl
    C->>R2: Upload direto do arquivo WAV/FLAC/MP3
    C->>W: POST /api/v1/tracks/:id/process
    W->>GPU: Dispara pipeline (jobId, trackId, inputKey)

    GPU->>R2: Baixa áudio bruto
    GPU->>GPU: FFmpeg valida duração, sample rate e canais
    GPU->>FP: Consulta fingerprint dos primeiros trechos
    alt Match comercial sem autorização
        GPU->>W: Webhook callback (status=blocked_copyright)
        W->>DB: Atualiza track (blocked_copyright) e registra match
    else Obra liberada para processamento
        GPU->>GPU: Separa stems (instrumental + vocals) ou usa instrumental enviado
        GPU->>GPU: Normalização 2-pass para -14 LUFS / -1.0 dBTP (preserva ganho relativo)
        GPU->>GPU: Alinhamento forçado palavra por palavra (WhisperX/CTC PT-BR)
        GPU->>GPU: Transcodifica instrumental.m4a e vocals.m4a (AAC-LC / Opus)
        GPU->>R2: Salva stems, waveform.json e lyrics.json
        GPU->>W: Webhook callback (status=ready_for_review)
        W->>DB: Atualiza track e audio_job
    end

    C->>W: Revisa/ajusta timestamps no editor (2 min) e aceita contrato + splits
    W->>DB: Persiste track_contracts, track_splits (sum=10000 bps) e publica (status=published)
    W->>GPU: Dispara job assíncrono de kit vertical 9:16 (Reels/TikTok)
```

#### Detalhes técnicos críticos do pipeline de áudio

1. **Preservação de ganho entre stems:** A medição de loudness (`-14 LUFS`, `LRA`, `True Peak`) é calculada sobre a soma `instrumental + vocals` (mix de referência). O mesmo fator de ganho linear calculado para atingir `-14 LUFS` na soma é aplicado igualmente aos dois stems separados. Assim, quando a guia vocal está em `100%` no bar, o volume equivale exatamente a `-14 LUFS`; quando o cantor desliga a guia vocal (`0%`), o instrumental não sofre compressão nem salto artificial de volume.
2. **Qualidade de separação:** O pipeline utiliza `BS-RoFormer` ou `HTDemucs` (`htdemucs_ft`) quando o compositor envia apenas uma faixa mista. Se o compositor já possuir a base instrumental isolada e a faixa guia, o pipeline permite envio dual-track, evitando artefatos de separação.
3. **Alinhamento forçado (Forced Alignment) em PT-BR:** Em vez de depender apenas de transcrição livre (que erra gírias e rimas), a letra informada pelo compositor é usada como texto-âncora para alinhamento fonético forçado sobre o stem vocal (`WhisperX` / `wav2vec2` PT-BR). O resultado sai diretamente no formato `lyrics.json` com timestamps por palavra (`t0`, `t1` em milissegundos).
4. **Kit Vertical (Reels/TikTok):** Após a publicação, um job separado gera um vídeo `1080x1920` (MP4 H.264 + AAC) com capa, nome da música, `@compositor`, letra sincronizada animada e chamada *"Cante minha música nos bares parceiros Spotkê"*.
5. **Separação local em lote (pré-produção):** Para montar a base inicial de músicas existentes sem custo de GPU na nuvem, há um kit local em [`workers/audio-pipeline/local-1050ti/`](../workers/audio-pipeline/local-1050ti/README.md) que separa voz/instrumental em massa com MDX-Net Inst HQ 3 (`audio-separator`) numa GTX 1050 Ti (Pascal, 4 GB), com versões fixadas da linha CUDA 12.1 — CUDA 13/PyTorch cu128+ não suportam mais essa geração. É ferramenta de preparação de catálogo, não substitui o worker de produção (BS-RoFormer/HTDemucs + WhisperX).

---

### 5.2 Player do Bar (Offline-First e Motor de Áudio)

#### Topologia física de áudio no bar

```mermaid
flowchart LR
    TVBox["TV Box / Mini PC (apps/player)"] -->|"HDMI (Vídeo TV) + P2/RCA (Áudio)"| Mesa["Mini Mesa de Som / Caixa Amplificada"]
    Mic1["Microfone Sem Fio 1"] -->|"Entrada física direta (0 ms software)"| Mesa
    Mic2["Microfone Sem Fio 2"] -->|"Entrada física direta (0 ms software)"| Mesa
    Mesa -->|"Saída amplificada"| Caixas["Caixas de Som do Bar"]
    TVBox -->|"Somente imagem HDMI"| TV["TV do Salão (Letra + QR Code + Banners)"]
```

#### Pareamento e autenticação do dispositivo

- Cada bar possui uma conta de estabelecimento e pode parear 1 ou mais dispositivos (`bar_devices`).
- Na primeira abertura, o `apps/player` exibe um **código curto de 6 caracteres** (ex.: `K7M-9P2`) e solicita registro via `/api/v1/player/pair/start`.
- O dono do bar digita o código no painel web autenticado (`/bar/dispositivos`). A API emite um `device_token` opaco de alta entropia, armazena apenas seu hash SHA-256 em `bar_devices` e o player persiste o token localmente para autenticar chamadas e canais Realtime.

#### Motor de áudio no browser (`packages/audio-engine`)

- **Reprodução Dual-Stem em fase:** Os arquivos `instrumental` e `vocals` são carregados em buffers/streams alinhados sob um único `AudioContext.currentTime`, garantindo sincronismo sub-10ms entre instrumental, voz-guia e cursor da letra.
- **Controle independente da guia vocal:**
  - `instrumental` -> `GainNode(1.0)`
  - `vocals` -> `GainNode(0.0 a 1.0)` (ajuste fino do garçom ou padrão do bar, ex.: `0.25` no início da música e `0.0` se o cliente preferir sem guia).
- **Controle de tom (*Pitch Shifting*) sem alterar o BPM:** Os dois stems somam em um nó mixador que alimenta um único `AudioWorkletNode` rodando um algoritmo de *phase vocoder / WSOLA* compilado em **WASM** (`SoundTouch` ou `Signalsmith Stretch`), operando de `-4` a `+4` semitons. Aplicar o pitch shift no sinal pós-mix reduz pela metade o uso de CPU na TV Box e elimina qualquer risco de defasagem entre voz e base.
- **Proteção contra falha:** Se o dispositivo não suportar `AudioWorklet` (fallback raro em WebView antigo), o motor degrada graciosamente para `<audio>` HTML5 padrão do instrumental sem *pitch shifting*, exibindo aviso discreto no painel de diagnóstico.

#### Persistência offline, pré-cache e Outbox Pattern

1. **Armazenamento persistente:** No boot, o player solicita `navigator.storage.persist()` para impedir que o Chromium limpe o cache automaticamente.
   - **OPFS (Origin Private File System):** armazena arquivos binários de áudio (`instrumental`, `vocals`) e vídeos/imagens de banners promocionais.
   - **IndexedDB:** armazena o catálogo pesquisável do bar, `lyrics.json`, fila local e a tabela `pending_play_events` (*Outbox*).
2. **Estratégia de sincronização em 3 camadas:**
   - **Manifesto delta:** ao conectar ou a cada 15 minutos, o player consulta `GET /api/v1/player/sync?since=<cursor>` e baixa apenas faixas novas/atualizadas e banners ativos do bar.
   - **Pacote essencial offline (100 a 200 faixas):** em segundo plano, mantém em OPFS as faixas mais tocadas e o pacote curado inicial do bar (~800 MB a 1,5 GB em Opus/AAC 128 kbps — compatível com qualquer TV Box de 16 GB+).
   - **Prefetch prioritário da fila:** assim que uma música entra nos próximos 3 itens da fila, o download dos stems e de `lyrics.json` ganha prioridade máxima antes de iniciar a reprodução.
3. **Outbox Pattern de execuções:** Todo início e conclusão de música grava um evento local com `client_event_id` (UUID v4 gerado no player). Se a internet cair durante a noite, os eventos permanecem no IndexedDB e são reenviados em lote (`POST /api/v1/player/play-events/batch`) assim que a conexão voltar.

---

### 5.3 Web App da Mesa (QR Code)

- **Acesso sem fricção:** O QR Code exibido permanentemente no canto da TV e nos displays das mesas aponta para `https://app.spotke.com.br/m/<barSlug>` (com parâmetro opcional `?table=12`). Não exige download nem criação de conta/senha.
- **Identificação leve de sessão:** Ao abrir, o cliente informa apenas **nome/apelido** (e número da mesa opcional), recebendo um `guest_session_id` assinado em cookie/localStorage.
- **Busca instantânea tolerante a acentos:** Endpoint `GET /api/v1/bars/:barSlug/catalog?q=...` apoiado por índices GIN `pg_trgm` + `unaccent` no PostgreSQL (cobre erros de digitação, busca por título, compositor, gênero ou trecho da letra) e filtro rápido por selo **"Música Autoral / Vale Pontos"** ou gênero.
- **Regras anti-spam na fila:**
  - Limite configurável por bar (padrão: máximo **2 músicas ativas na fila por `guest_session_id`**).
  - Suporte a **modo fila livre** (entra direto respeitando limite) ou **modo moderado** (aguarda aprovação em 1 clique pelo garçom/operador no painel ou player).
  - Prevenção de repetição imediata (cooldown configurável para a mesma música na mesma noite).
- **Tempo real e interação:** Via **Supabase Realtime Broadcast** (`channel: bar:<barId>`, pub/sub em memória disparado pela API — **nunca `Postgres Changes`** em `queue_items` ou `applause`), o celular atualiza a posição na fila sem polling, exibe botão **"Aplaudir"** ao vivo (agregado em janela de 1s com *throttling* cliente/servidor) e mostra notificação quando faltam 1 música para a vez do cliente. Acima de 500 bares simultâneos, esse canal migra para **Cloudflare Durable Objects** (1 sala isolada por `barId`).
- **Conversão ao fim de músicas autorais ("Momento Stories" + Seguir Compositor):** Ao término de uma faixa autoral, tanto a TV quanto o Web App da Mesa exibem o cartão do compositor com pontuação/aplausos e botões rastreados (`POST /api/v1/engagement/click`) para seguir no Instagram, Spotify ou TikTok.
- **Degradação se o bar perder internet:** Se a TV perder conexão com o Supabase, ela continua tocando toda a fila já recebida + catálogo em cache OPFS e alterna para modo controle local na TV (garçom/operador adiciona da lista local) exibindo aviso discreto até o retorno da rede.

---

### 5.4 Motor de Royalties (Pool de Receita) e Ledger Contábil

O motor financeiro é implementado como serviço transacional idempotente no backend, isolando eventos operacionais de lançamentos contábeis imutáveis.

#### Critérios de execução válida (`is_valid_for_royalty`)

Um `play_event` reportado pelo `apps/player` só entra no cálculo de royalties se atender simultaneamente a:
1. `device_id` válido, pertencente ao `bar_id` e não revogado;
2. `bar` com assinatura em status `active` no período do evento (excluindo períodos de teste gratuito sem receita líquida, salvo regra explícita de bônus financiado pela plataforma);
3. Tempo efetivamente reproduzido `played_ms >= min(60_000, floor(duration_ms * 0.5))`;
4. Idempotência por `client_event_id` (reenvios do Outbox nunca duplicam contagem);
5. **Teto antifraude por faixa/bar/dia:** máximo de `3` execuções válidas da mesma `track_id` no mesmo `bar_id` em um dia operacional (execuções extras continuam funcionando no karaokê, mas não recebem peso no pool).

#### Fórmula de fechamento mensal (por bar, sem subsídio cruzado)

Para cada `bar_id` e ciclo mensal `YYYY-MM`:

1. Define-se a **receita líquida do bar** (`net_revenue_cents`): valor efetivamente pago da assinatura no mês descontando taxas do gateway e impostos diretos configurados no ciclo.
2. Calcula-se o **pool do bar**:
   $$\text{pool\_bar\_cents} = \left\lfloor \text{net\_revenue\_cents} \times \text{pool\_rate\_bps} / 10000 \right\rfloor$$
   onde `pool_rate_bps` inicia entre `3000` (30%) e `4000` (40%).
3. Soma-se o total de pontos válidos do bar no mês ($\text{total\_weight}$), onde cada execução válida pode ter peso `1` (ou multiplicador futuro para "Compositor Fundador", sempre normalizado dentro do próprio pool do bar para nunca estourar `pool_bar_cents`).
4. Para cada faixa $i$ com $w_i$ pontos no bar:
   $$\text{track\_gross\_cents}_i = \left\lfloor \text{pool\_bar\_cents} \times \frac{w_i}{\text{total\_weight}} \right\rfloor$$
5. Cada `track_gross_cents_i` é distribuído entre os coautores conforme `track_splits.share_bps` (`SUM = 10000`). Centavos residuais de arredondamento por piso (`floor`) são alocados deterministicamente (1 centavo por vez, ordenando pelos maiores restos fracionários e desempate por `recipient_id`) para que a soma distribuída feche exatamente centavo a centavo.
6. Se um bar teve receita líquida no mês mas **zero execuções válidas** (ex.: só tocou faixas de domínio público/não elegíveis ou ficou fechado), a política configurável do ciclo define retenção na reserva da plataforma ou alocação transparente, registrada em `royalty_bar_pools`.

#### Ledger contábil e janela de carência

- **Ledger append-only (`ledger_entries`):** Nenhum saldo é editado diretamente (`UPDATE`). Todo crédito de fechamento mensal (`royalty_credit`), ajuste/estorno (`adjustment`) ou saque (`payout_debit`) gera uma linha imutável.
- **Carência antifraude:** Todo crédito entra com `available_at = cycle_closed_at + 45 days` (configurável até 60 dias para novos compositores). O endpoint de saque só permite resgate até o somatório de entradas onde `available_at <= now()` e desde que atinja o valor mínimo de transferência Pix (ex.: R$ 50,00).

---

## 6. Modelo de Dados (PostgreSQL + Drizzle ORM)

Todos os identificadores financeiros são armazenados em **centavos inteiros (`bigint`)** e percentuais de divisão em **basis points (`integer`, onde `10000 = 100,00%`)**.

```mermaid
erDiagram
    profiles ||--o{ tracks : compoe
    profiles ||--o{ track_splits : recebe
    profiles ||--o{ track_contracts : assina
    profiles ||--o{ ledger_entries : possui
    profiles ||--o{ payout_requests : solicita
    profiles ||--o{ bars : administra

    bars ||--o{ bar_devices : pareia
    bars ||--o{ bar_promotions : exibe
    bars ||--o{ queue_items : enfileira
    bars ||--o{ play_events : registra
    bars ||--o{ royalty_bar_pools : alimenta

    tracks ||--o{ track_splits : divide
    tracks ||--o{ track_contracts : vincula
    tracks ||--o{ audio_jobs : processa
    tracks ||--o{ queue_items : referencia
    tracks ||--o{ play_events : executa
    tracks ||--o{ composer_engagement_events : gera

    royalty_cycles ||--o{ royalty_bar_pools : agrupa
    royalty_bar_pools ||--o{ ledger_entries : origina
    payout_requests ||--o{ ledger_entries : debita
```

### Descrição das entidades principais

| Tabela | Responsabilidade e Campos-Chave | Constraints / Índices Críticos |
| :--- | :--- | :--- |
| `profiles` | Usuários (compositores, donos de bar, admins): `id` (UUID Auth), `role`, `display_name`, `artist_slug`, `document_hash`, `pix_key_encrypted`, `social_links` (`jsonb`), `is_founding_composer`, `ecad_affiliated` | `UNIQUE(artist_slug)` |
| `bars` | Estabelecimentos assinantes: `id`, `owner_id`, `name`, `slug`, `subscription_status` (`trial`/`active`/`past_due`/`canceled`), `asaas_customer_id`, `asaas_subscription_id`, `moderation_mode`, `max_active_requests_per_guest` | `UNIQUE(slug)` |
| `bar_devices` | TV Boxes / Players pareados: `id`, `bar_id`, `pairing_code`, `device_token_hash`, `name`, `app_version`, `last_heartbeat_at`, `cached_tracks_count`, `revoked_at` | `UNIQUE(device_token_hash)` |
| `bar_promotions` | Banners promocionais do bar exibidos entre músicas: `id`, `bar_id`, `title`, `image_key`, `display_seconds`, `schedule_rule` (`jsonb`), `is_active` | Índice `(bar_id, is_active)` |
| `tracks` | Catálogo de músicas: `id`, `owner_id`, `title`, `artist_display`, `genre`, `is_original`, `duration_ms`, `lufs_integrated`, `true_peak_dbtp`, `status` (`draft`/`processing`/`blocked_copyright`/`ready_for_review`/`published`/`archived`), `instrumental_key`, `vocals_key`, `lyrics_key`, `vertical_video_key`, `catalog_version` | Índice GIN `pg_trgm` em `unaccent(title || ' ' || artist_display)` |
| `track_splits` | Divisão de direitos entre coautores: `id`, `track_id`, `recipient_profile_id`, `invited_email`, `share_bps`, `accepted_at` | `CHECK (share_bps > 0 AND share_bps <= 10000)`; validação transacional de `SUM(share_bps) = 10000` na publicação |
| `track_contracts` | Registro jurídico imutável: `id`, `track_id`, `signer_profile_id`, `contract_version`, `contract_sha256`, `ecad_association_declared`, `one_stop_confirmed`, `signed_ip`, `signed_at` | Append-only (sem `UPDATE`/`DELETE` via aplicação) |
| `audio_jobs` | Fila/histórico de processamento Python GPU: `id`, `track_id`, `job_type` (`stem_and_align`/`vertical_video`), `status`, `fingerprint_provider`, `fingerprint_match` (`jsonb`), `error_message`, `started_at`, `finished_at` | Índice `(track_id, created_at DESC)` |
| `queue_items` | Fila do karaokê por bar: `id`, `bar_id`, `track_id`, `guest_session_id`, `singer_name`, `table_label`, `pitch_semitones`, `status` (`pending_approval`/`queued`/`playing`/`completed`/`skipped`/`canceled`), `position` | Índice `(bar_id, status, position)` |
| `play_events` | Execuções reportadas pelo `Player do Bar` (via Outbox), com particionamento mensal `PARTITION BY RANGE (started_at)`: `id`, `client_event_id`, `bar_id`, `device_id`, `track_id`, `queue_item_id`, `started_at`, `ended_at`, `played_ms`, `is_valid_for_royalty`, `invalidation_reason` | `UNIQUE(client_event_id, started_at)`; índice composto `(bar_id, track_id, started_at)` para teto diário antifraude |
| `composer_engagement_events` | Cliques de descoberta após músicas autorais na mesa, com particionamento mensal `PARTITION BY RANGE (created_at)`: `id`, `bar_id`, `track_id`, `target_platform` (`instagram`/`spotify`/`tiktok`), `guest_session_id`, `created_at` | Índice `(track_id, created_at)` |
| `royalty_cycles` | Fechamento mensal global: `id`, `competence_month` (`YYYY-MM`), `status` (`open`/`calculating`/`closed`), `default_pool_rate_bps`, `closed_at` | `UNIQUE(competence_month)` |
| `royalty_bar_pools` | Apuração isolada de cada bar no mês: `id`, `cycle_id`, `bar_id`, `net_revenue_cents`, `pool_rate_bps`, `pool_total_cents`, `valid_plays_count` | `UNIQUE(cycle_id, bar_id)` |
| `ledger_entries` | Extrato financeiro imutável de compositores: `id`, `profile_id`, `entry_type` (`royalty_credit`/`adjustment`/`payout_debit`), `amount_cents`, `royalty_bar_pool_id`, `payout_request_id`, `available_at`, `created_at` | Append-only; `CHECK (amount_cents <> 0)` |
| `payout_requests` | Solicitações de saque via Pix: `id`, `profile_id`, `amount_cents`, `status` (`requested`/`processing`/`paid`/`failed`), `asaas_transfer_id`, `requested_at`, `paid_at` | Índice `(profile_id, status)` |
| `track_tombstones` | Registro de faixas removidas para propagação de exclusão em pacotes delta `.spotke`: `track_id` (PK), `track_version`, `reason`, `removed_at` | PK `track_id` |
| `catalog_exports` | Histórico das exportações `.spotke` por bar (`id` = `packageId`, `target_bar_id`, `catalog_version`, `mode`, `included_tracks`, `tombstone_track_ids`, `file_size_bytes`) | Índice `(target_bar_id, catalog_version)` |

---

## 6.1 Modelo Local-First e Formato de Pacote `.spotke` (v1)

O Spotkê opera sem servidor obrigatório na execução ao vivo dos bares por meio de pacotes fechados `.spotke`:

- **Conteúdo do ZIP (`.spotke`):**
  - `manifest.json` (`formatVersion: 1`, `packageId`, `catalogVersion`, `mode: full|delta|backup`, `targetBarId`, `licenseNotice`, `tracks[]`)
  - `tracks/<trackId>/instrumental.m4a` (obrigatório, empacotado com `level: 0`)
  - `tracks/<trackId>/guide-vocal.m4a` (opcional; `DualStemKaraokeEngine` toca apenas instrumental quando ausente)
  - `tracks/<trackId>/lyrics.json` (validado contra `lyricsDocumentSchema`, `level: 6`)
  - `tracks/<trackId>/cover.jpg` (opcional)
- **Origem/autorização obrigatória na exportação:** toda faixa ativa em `manifest.json` exige registro de quem enviou (`uploadedBy`), natureza dos direitos (`artist_owner` ou `bar_repertoire`) e `authorizedAt`, além de status `published`.
- **Integridade isomórfica (Node + Browser + HTTP LAN):** todos os arquivos têm `sizeBytes` e `sha256` validados por WebCrypto com fallback síncrono FIPS 180-4 em TypeScript puro (`packages/shared/src/package/sha256.ts`).
- **Importação transacional no Player (`apps/player/src/storage/package-manager.ts`):**
  1. Descompacta e valida `manifest.json`, `formatVersion`, ausência de *path traversal*, schema `lyrics.json` e todos os SHA-256 **em memória antes de gravar**.
  2. Grava mídias novas no OPFS/IndexedDB em revisão isolada (`<packageId>_v<trackVersion>`), nunca sobrescrevendo arquivos em uso; rollback automático do *staging* em caso de erro.
  3. Comita catálogo, fila (removendo itens de faixas excluídas por tombstone) e estado do player em uma única transação `readwrite` do IndexedDB.
  4. Limpa revisões substituídas e mídias de tombstones somente após o commit.
  5. **Backup offline:** `exportLocalLibraryBackup` reempacota o acervo local (OPFS/IndexedDB) em um novo `.spotke` (`mode: 'backup'`).

---

## 7. Contrato do Formato de Letra Sincronizada (`lyrics.json`)

O alinhamento forçado gerado pelo `workers/audio-pipeline` e editado no Portal do Compositor segue um contrato JSON versionado e validado com Zod em `packages/shared`. Ele suporta destaque progressivo **palavra por palavra** (efeito *sweep* / preenchimento), identificação de estrofes e contagem regressiva em pausas instrumentais longas.

```json
{
  "schemaVersion": 1,
  "trackId": "8f3c2a1b-4d5e-4a90-b123-9c8d7e6f5a4b",
  "language": "pt-BR",
  "durationMs": 198420,
  "instrumentalBreaks": [
    {
      "startMs": 0,
      "endMs": 12400,
      "showCountdown": true
    },
    {
      "startMs": 94100,
      "endMs": 106800,
      "showCountdown": true
    }
  ],
  "lines": [
    {
      "index": 0,
      "section": "verso-1",
      "startMs": 12450,
      "endMs": 16120,
      "text": "Hoje a mesa do bar vai ouvir minha voz",
      "words": [
        { "text": "Hoje", "t0": 12450, "t1": 12810 },
        { "text": "a", "t0": 12820, "t1": 12940 },
        { "text": "mesa", "t0": 12950, "t1": 13380 },
        { "text": "do", "t0": 13390, "t1": 13540 },
        { "text": "bar", "t0": 13550, "t1": 13980 },
        { "text": "vai", "t0": 14020, "t1": 14350 },
        { "text": "ouvir", "t0": 14360, "t1": 14890 },
        { "text": "minha", "t0": 14910, "t1": 15420 },
        { "text": "voz", "t0": 15430, "t1": 16120 }
      ]
    }
  ]
}
```

---

## 8. Contratos de API Principais (`/api/v1`)

Todas as rotas são expostas por `apps/web` sob `/api/v1`, validadas com schemas Zod de `packages/shared`.

### Portal do Compositor (Auth: Supabase JWT — role `composer`)

| Método | Endpoint | Responsabilidade |
| :--- | :--- | :--- |
| `POST` | `/api/v1/tracks` | Cria rascunho da faixa e retorna Presigned PUT URL do R2 para upload direto |
| `POST` | `/api/v1/tracks/:id/process` | Valida upload concluído e enfileira job de IA no `workers/audio-pipeline` |
| `PATCH` | `/api/v1/tracks/:id/lyrics` | Salva ajustes manuais de timestamps de `lyrics.json` após revisão |
| `POST` | `/api/v1/tracks/:id/publish` | Valida `splits = 10000 bps`, grava contrato digital (`track_contracts`) e publica faixa |
| `GET` | `/api/v1/composer/royalties` | Retorna saldo disponível, saldo em carência (45–60d), execuções por cidade/bar e histórico |
| `POST` | `/api/v1/composer/payouts` | Solicita transferência Pix respeitando saldo liberado (`available_at <= now()`) |

### Painel do Bar e Player Offline-First (Auth: JWT `bar_owner` ou `device_token`)

| Método | Endpoint | Responsabilidade |
| :--- | :--- | :--- |
| `POST` | `/api/v1/player/pair/start` | Gera código de pareamento de 6 dígitos na tela da TV Box |
| `POST` | `/api/v1/bar/devices/pair/confirm` | Dono do bar confirma código e vincula dispositivo ao `bar_id` |
| `GET` | `/api/v1/player/sync` | Retorna manifesto incremental de músicas, URLs assinadas de stems/`lyrics.json` e banners do bar |
| `POST` | `/api/v1/player/heartbeat` | Reporta status online, espaço livre em disco, faixas em cache e versão do player |
| `POST` | `/api/v1/player/play-events/batch` | Recebe eventos do Outbox offline de forma idempotente via `client_event_id` |
| `PATCH` | `/api/v1/bar/queue/:itemId` | Aprova, pula, reordena ou remove pedido na fila do bar |

### Web App da Mesa (Auth: `guest_session_id` + Rate Limit)

| Método | Endpoint | Responsabilidade |
| :--- | :--- | :--- |
| `GET` | `/api/v1/bars/:barSlug/catalog` | Busca tolerante a acentos no catálogo ativo com filtros por gênero e músicas autorais |
| `POST` | `/api/v1/bars/:barSlug/queue` | Adiciona música na fila respeitando limites por mesa/sessão e modo de moderação |
| `POST` | `/api/v1/bars/:barSlug/applause` | Registra aplauso/reação com *throttling* e retransmite via Realtime para a TV |
| `POST` | `/api/v1/engagement/click` | Registra clique nos links sociais do compositor após faixa autoral |

### Webhooks Internos e Externos (Auth: HMAC-SHA256 / Signature Header)

| Método | Endpoint | Responsabilidade |
| :--- | :--- | :--- |
| `POST` | `/api/v1/webhooks/audio-pipeline` | Recebe resultado do processamento GPU (fingerprinting, stems, LUFS, `lyrics.json`, vídeo 9:16) |
| `POST` | `/api/v1/webhooks/asaas` | Atualiza status de assinatura do bar (`active`/`past_due`/`canceled`) e confirmação de Pix |

---

## 9. Segurança, Antifraude e Operação

1. **Row Level Security (RLS) + Autorização explícita:** Todas as consultas do usuário final via Supabase respeitam RLS, e as rotas administrativas/financeiras em `/api/v1` validam explicitamente propriedade do recurso (`owner_id`, `bar_id`) no servidor antes de ler ou gravar dados.
2. **Proteção de segredos e PII:** Chaves Pix, CPF/CNPJ e dados bancários são criptografados em repouso na camada de aplicação (ou mantidos em token de recebedor no provedor de pagamento) e nunca aparecem em logs. Variáveis sensíveis ficam apenas em secrets de ambiente (Vercel/Supabase/Modal), mantendo `.env.example` atualizado.
3. **Autenticação de webhooks e workers:** Toda comunicação entre `apps/web` e `workers/audio-pipeline` exige assinatura `HMAC-SHA256` com timestamp anti-replay; webhooks do Asaas validam token de assinatura dedicado.
4. **Rate limiting e proteção anti-bot na mesa:** Rotas públicas do Web App da Mesa (`/queue`, `/applause`, `/catalog`) usam rate limiting por IP e `guest_session_id`, evitando que um usuário lote a fila do bar via scripts.
5. **Presigned URLs de curta duração:** Uploads no R2 permitem apenas `audio/*` com limite de tamanho (`Content-Length-Range`, ex.: até 150 MB), e URLs de download para o player expiram em minutos ou horas conforme o lote de sincronização.
6. **Operação na janela crítica (quinta a sábado, 19h–23h):** O monitoramento de `bar_devices.last_heartbeat_at` permite identificar rapidamente bares com queda prolongada ou falha de sincronização antes ou durante o horário de movimento.

---

## 10. Estimativa de Custos do MVP e Evolução por Fases

### Estimativa de infraestrutura — Fase 1 (100 compositores, ~500 faixas, 15 bares)

| Serviço | Uso Estimado no MVP | Faixa de Custo Mensal Estimada |
| :--- | :--- | :--- |
| **Vercel (`apps/web`)** | Plano Hobby (validação) / Pro (produção) | R$ 0 a ~R$ 110 |
| **Cloudflare Pages (`apps/player`)** | Build estático PWA + CDN global | R$ 0 (Free tier) |
| **Cloudflare R2** | ~50 GB de stems, áudios originais e vídeos verticais; egress gratuito | ~R$ 5 a R$ 15 |
| **Supabase** | Free/Pro (Postgres, Auth, Realtime para 15 bares simultâneos) | R$ 0 a ~R$ 140 |
| **Modal / RunPod Serverless** | ~500 músicas × ~40s de GPU por faixa (~5,5h GPU totais) | ~R$ 20 a R$ 60 |
| **ACRCloud / AudD** | 500 consultas de fingerprint de upload | Faixa inicial / pay-as-you-go |
| **Asaas** | Taxa por cobrança/Pix liquidado | Variável por transação |

> **Observação financeira:** Com 15 bares pagantes a R$ 249/mês (MRR de ~R$ 3.735), o custo fixo de infraestrutura na nuvem representa menos de **10% da receita bruta**, mantendo margem saudável mesmo após o repasse de 30%–40% ao pool de royalties.

### Evolução técnica alinhada ao roadmap de negócio

- **Fase 0 — Validação Artesanal (Semanas 1–4):** Antes do pipeline automatizado completo, validar as 2 noites piloto com o protótipo enxuto do `apps/player` (ou reprodução local) + catálogo curado manualmente em pasta local/R2 e fila simples via QR Code.
- **Fase 1 — MVP Funcional (Meses 2–4):** Entregar o monorepo completo (`apps/web`, `apps/player`, `packages/db`, `packages/audio-engine`) e `workers/audio-pipeline` operando o fluxo ponta a ponta para 100 compositores e 10–15 bares com cache offline e fila em tempo real.
- **Fase 2 — Tração e Blindagem (Meses 5–12):** Automatizar 100% do fechamento mensal do Motor de Royalties + saques Pix via Asaas, ativar dashboard de métricas para embaixadores/bares e consolidar a blindagem antifraude (carência + fingerprinting + regras de teto diário).
- **Fase 3 — Escala Nacional (Ano 2+):** Introduzir camada de mídia DOOH programática no `apps/player` (vinhetas de 10s entre faixas), API de integração para sistemas de PDV parceiros e modo B2C ("Passe Fim de Semana") reutilizando os mesmos `packages/audio-engine` e catálogo normalizado.

---

## 11. Auditoria de Escalabilidade (50 -> 500 -> 5.000+ Bares)

A arquitetura base já nasce escalável em sua superfície mais cara (mídia, GPU e economia unitária), porém exige **7 proteções arquiteturais explícitas** para não sofrer gargalos de banco, WebSockets ou sincronização em picos de sexta-feira à noite (500 a 5.000+ bares simultâneos).

### O que já escala horizontalmente desde o dia 1

- **Distribuição de áudio e vídeo (`Cloudflare R2` + CDN + cache OPFS):** Sem taxa de egress e com ~80%–95% das músicas tocadas diretamente do armazenamento local do bar, o tráfego de rede não cresce linearmente com o número de execuções.
- **Processamento pesado (`workers/audio-pipeline`):** GPU sob demanda (`Modal` / `RunPod`) processa cada música uma única vez no upload e dorme sem custo fixo quando não há novos uploads.
- **Superfície do player (`apps/player`):** Aplicação estática servida na borda (Cloudflare Pages), sem carga de SSR e resiliente a quedas de rede.
- **Modelo financeiro (Pool por bar):** Cada estabelecimento tem seu próprio teto de repasse (`pool_bar_cents`), impedindo explosão de custo financeiro mesmo com alto volume de uso.

### Os 7 gargalos reais de escala e suas mitigações obrigatórias

| # | Gargalo em Escala | Risco se Ignorado | Mitigação Definida na Arquitetura |
| :--- | :--- | :--- | :--- |
| **1** | **Realtime no pico de sexta às 21h** (500+ bares × 30–80 celulares = 15k–40k sockets simultâneos) | `Supabase Postgres Changes` executa checagens de RLS por evento para cada cliente conectado, saturando CPU do Postgres e limites de conexões WebSocket. | Usar **apenas `Supabase Realtime Broadcast`** (pub/sub em memória disparado pela API) desde a Sprint 2 — **nunca `Postgres Changes`** em fila ou aplausos. Agregar aplausos em janelas de `1s` no backend. Acima de 500 bares, migrar as salas `bar:<barId>` para **Cloudflare Durable Objects** (1 ator isolado por bar). |
| **2** | **Exaustão de conexões serverless no Postgres** | Funções na Vercel abrindo conexões diretas derrubam o Postgres por `max_connections` em picos de uso ou buscas repetidas na mesa. | Conectar Drizzle exclusivamente via **Supavisor / PgBouncer em modo Transaction** (`prepare: false`). Servir `catalog` com cache na borda por `catalog_version` e isolar a busca atrás de uma interface `CatalogSearchProvider` para plugar **Typesense ou Meilisearch** na Fase 2 sem alterar rotas. |
| **3** | **Crescimento ilimitado de `play_events` e `composer_engagement_events`** | Em 5.000 bares, ~45M+ eventos/ano degradam índices, backups e queries mensais de fechamento e teto antifraude. | Adotar **particionamento mensal nativo (`PARTITION BY RANGE`)** por `started_at` / `created_at`, índice composto `(bar_id, track_id, started_at)` e arquivamento frio em Parquet no R2 após 12–18 meses. |
| **4** | **Disparo de jobs GPU sem fila durável** | Chamadas HTTP diretas da Vercel para o worker podem falhar silenciosamente em timeout ou gerar burst descontrolado de GPU. | Enfileirar jobs em **fila durável com retry exponencial e DLQ** (`Upstash QStash` ou `Cloudflare Queues`) com teto de concorrência configurável no worker GPU. |
| **5** | ***Thundering herd* na sincronização às 19h** | Milhares de players ligando juntos às 19h pedindo centenas de Presigned URLs por request sobrecarregam API e banco. | Gerar **manifesto delta estático** (`catalog-manifest.v{N}.json`) no R2 via CDN, autenticar mídia na borda com **Cloudflare Worker / Signed Cookies** em vez de gerar centenas de Presigned URLs por sync, e aplicar **jitter aleatório** (ex.: 0–180s) nos ciclos de heartbeat e sincronização. |
| **6** | **Fechamento mensal de royalties em função única** | Processar 5.000 bares dentro de uma rota HTTP causa timeout e risco de fechamento parcial. | Executar fechamento em **worker batch idempotente particionado por `(cycle_id, bar_id)`** com transação por bar e retomada segura em caso de falha. |
| **7** | **Acoplamento a custo serverless em alto volume** | Em 5.000+ bares, invocação por request em plataforma serverless pode ficar mais cara que containers dedicados. | Isolar regras de negócio, schemas Zod e motor de royalties em `packages/shared` e `packages/db`, mantendo os handlers Next.js como camada fina de transporte para permitir migração trivial da API para containers (`Fly.io` / `Cloud Run`) se necessário. |

### Prontidão por faixa de crescimento

| Faixa | Bares Ativos | Celulares Simultâneos (Pico) | Arquitetura Recomendada | Status no Projeto |
| :--- | :--- | :--- | :--- | :--- |
| **Fase 1 (MVP)** | 10 a 50 | 300 a 2.500 | Vercel + Supabase (Supavisor + Realtime Broadcast) + R2 + GPU sob demanda | **Pronto para implementar** |
| **Fase 2 (Tração)** | 80 a 500 | 3.000 a 25.000 | + Fila durável (QStash/Queues), manifesto CDN com jitter, busca dedicada (`Typesense`) e particionamento ativo | **Previsto nas interfaces** |
| **Fase 3 (Escala Nacional)** | 500 a 5.000+ | 25.000 a 250.000+ | + Salas Realtime em Cloudflare Durable Objects, API core em containers dedicados se custo exigir, mídia DOOH no player | **Caminho de migração sem reescrita** |

---

## 12. Mesa de Som do Bar e Microfone (dez/2026)

- **Mesa ao vivo:** `GET/PATCH /api/v1/bar/audio` guarda por bar musicGain (0–1,25), ocalGuideGain (0–1), everbWet (0–0,6), everbPreset (`dry|pub|stage|hall`) e pitchSemitones (-4..+4). O servidor emite o evento SSE `audio.updated` e o player aplica em tempo real no `DualStemKaraokeEngine` (reverb por `ConvolverNode` com resposta ao impulso sintética, só sobre os stems). O tom volta a 0 quando o próximo cantor entra.
- **Microfone — caminho padrão (latência zero):** o microfone nunca passa pelo navegador. Mesa de som física ou, sem mesa, o Windows em *Gravação → Microfone → Ouvir este dispositivo* (guia na tela `/bar/audio`). O motor `@spotke/audio-engine` continua sem captura de microfone (teste automático garante).
- **Exceção autorizada (experimental, desligada por padrão):** microfone pelo celular do cliente via WebRTC. Flag `phoneMicEnabled` no painel do bar; sinalização por `POST /api/v1/bar/mic/signal` (evento SSE `mic.signal`); captura (`getUserMedia`) somente no `PhoneMicPanel` do cardápio; o player apenas reproduz o stream remoto (`apps/player/src/network/phone-mic.ts`) com ganho próprio. Atraso esperado ≈ 0,2–0,4 s e risco de microfonia. Exige HTTPS (`Permissions-Policy: microphone=(self)`).
- **HTTPS em desenvolvimento:** `scripts/gen-dev-cert.mjs` gera certificado autoassinado em `certs/` (fora do Git) para `localhost` e IPs da rede; `pnpm dev` usa HTTPS no web e no player.
- **Pendências conhecidas:** sem autenticação/seleção de quem pode falar no modo celular; reverb não se aplica à voz do celular; sem servidor TURN (fora da mesma rede depende de STUN/internet).

---

## 13. Importador em Lote de Playlists do YouTube (Estúdio Local — dez/2026)

- **Escopo:** exceção autorizada pelo dono do projeto (`AGENTS.md` §8) para baixar vídeos individuais ou playlists inteiras do YouTube no PC do estúdio (`workers/audio-pipeline/local-1050ti/download_youtube_audio.py`) usando `yt-dlp` + `FFmpeg` local (`192 kbps` MP3 em `data/media/raw/<ownerId>/<trackId>/youtube.mp3`).
- **Orquestração sequencial:** `apps/web/src/lib/youtube-batch-service.ts` persiste os lotes em `data/youtube-batches.json` (últimos 20 lotes; lotes interrompidos por reinício são marcados como `interrupted`), cria o rascunho em `ComposerPortalService` atribuído ao perfil padrão `hokage22b`, baixa o áudio, busca a letra online (`LRCLIB` / `lyrics.ovh`) e dispara `startTrackProcessing` na fila serializada da GTX 1050 Ti (`1` faixa por vez).
- **Fallback de letra via Whisper:** quando nenhuma letra compatível é encontrada online, o lote envia `allowAutoTranscribe: true` para `process_track_job.py`, que executa `stable_whisper.transcribe` com `vad=True` sobre o vocal separado (`whisper-auto-transcribe`), preenche `rawLyricsText` automaticamente e gera `lyrics.json` com timestamps por palavra.
- **Revisão obrigatória:** toda faixa concluída entra em `data/studio-state.json` com status `ready_for_review` para que o operador confira e corrija letra, artistas e autorização antes de publicar no cardápio ou exportar pacotes `.spotke`.
- **Rotas REST:** `POST /api/v1/tracks/youtube-batch/preview`, `GET/POST /api/v1/tracks/youtube-batch`, `GET/DELETE /api/v1/tracks/youtube-batch/:batchId`.
