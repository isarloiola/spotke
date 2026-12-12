# Spotkê (`spotke`)

Plataforma B2B de **karaokê interativo para bares e restaurantes**, conectando estabelecimentos assinantes a compositores independentes que disponibilizam suas músicas para serem cantadas ao vivo e remuneradas por execuções.

## Visão Geral do Projeto

- **Para bares e restaurantes (assinantes):** sistema moderno de karaokê que roda sem hardware proprietário caro, com cache offline, controle de tom, fila via QR Code na mesa e espaço para promoções do próprio bar na tela — focado em aumentar tempo de permanência e consumo em dias mais fracos.
- **Para compositores e artistas:** upload de músicas com geração assistida de playback/letras sincronizadas (incluindo kit de vídeo vertical para divulgação), visibilidade ao vivo nos bares e remuneração transparente via pool de receita.

Para entender a estratégia completa, riscos, aquisição inicial e roadmap, leia [docs/plano-de-negocio.md](docs/plano-de-negocio.md).

## Estrutura Atual do Repositório

```text
spotke/
├── .gitignore                # Proteção contra segredos (.env), dependências e caches
├── AGENTS.md                 # Contexto compartilhado e regras para o Antigravity dos fundadores
├── README.md                 # Visão geral e guia de colaboração do projeto
└── docs/
    └── plano-de-negocio.md   # Plano estratégico, riscos, aquisição e roadmap do Spotkê
```

## Como Trabalhar em Dupla (Git + Antigravity)

Como o histórico de chat do Antigravity é local em cada máquina, todo conhecimento importante do projeto deve ficar versionado aqui no repositório:

1. **Contexto compartilhado:** Sempre mantenha `AGENTS.md` e a pasta `docs/` atualizados com decisões de produto e arquitetura (como um futuro `docs/arquitetura.md`). Assim, ao clonar ou dar `git pull`, o Antigravity de ambos os fundadores terá o mesmo contexto.
2. **Branches separadas:** Evitem desenvolver simultaneamente direto na `main`. Criem branches por funcionalidade (ex.: `feat/player-bar`, `feat/portal-compositor`) e integrem via Pull Request no GitHub.
3. **Segredos protegidos:** Nunca façam commit de arquivos `.env` ou chaves de API. Quando criarem variáveis de ambiente, documentem apenas os nomes em um `.env.example`.
4. **Sincronização frequente:** Antes de iniciar uma nova sessão com o Antigravity, rodem `git pull` na `main` para garantir que o agente leia a versão mais recente do projeto.
