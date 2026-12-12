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
