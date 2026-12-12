# Spotkê — Plano de Negócio, Aquisição Inicial e Estratégia de Escala

Este documento consolida a tese estratégica do **Spotkê** (`spotke`): um ecossistema B2B de karaokê por assinatura para bares, restaurantes e casas noturnas, abastecido por compositores que disponibilizam suas músicas para serem cantadas ao vivo e recebem remuneração transparente pelas execuções.

---

## 1. A Verdade Sincera: Os 2 Maiores Riscos do Modelo

Antes de escalar tecnologia ou vendas, é preciso enfrentar dois problemas estruturais onde a maioria das iniciativas de música B2B falha:

### Risco A: No karaokê, o público quer cantar o que já conhece
O dono do bar não assina karaokê por amor à música autoral; ele paga porque **karaokê faz o cliente ficar 2 horas a mais na mesa consumindo cerveja e porções**, especialmente em dias fracos (terça a quinta-feira).

* **O perigo:** Se o catálogo tiver *apenas* músicas desconhecidas de compositores independentes, os clientes olham a lista, não reconhecem nada, não cantam, o bar esvazia e o estabelecimento cancela a assinatura no segundo mês.
* **Como virar o jogo (Tese de Negócio):** Escolher um posicionamento que atenda à demanda por músicas cantáveis **enquanto** abre espaço real e incentivado para novos compositores:
  1. **Modelo Híbrido ("Cavalo de Troia") — *Mais escalável*:** Vender um **sistema de karaokê moderno para bares** (superior ao YouTube cheio de anúncios ou máquinas antigas de Videokê) com catálogo cantável + uma camada forte e gamificada de **Compositores Independentes / Novos Talentos** (ex.: cantar uma autoral gera pontuação, ranking, desconto em drink patrocinado pelo bar ou participação em "Noites Autorais").
  2. **Modelo "Bares Livres de ECAD" — *Nicho específico*:** Catálogo 100% de gestão direta/individual (compositores não filiados a associações do ECAD) vendido como **Som Ambiente + Karaokê Autoral**. Funciona muito bem para som ambiente, mas no karaokê exige bares com perfil cultural/alternativo/universitário, limitando o tamanho inicial do mercado.

### Risco B: Direitos Autorais e ECAD no Brasil
No Brasil, execução pública em bares gera cobrança do **ECAD**, e karaokê envolve também **direito de sincronização** (exibir a letra sincronizada com o áudio) e **direito conexo** (do áudio/playback).

* **A vantagem do compositor independente:** Quando o próprio compositor sobe a faixa instrumental + letra e assina um contrato digital com a plataforma, ele geralmente detém 100% da obra e do fonograma (*one-stop*), eliminando intermediários.
* **O cuidado jurídico:** Se o compositor for filiado a uma associação (UBC, Abramus, etc.), o ECAD ainda pode cobrar o bar pela execução pública. Antes da escala comercial, é indispensável contar com assessoria jurídica especializada em Direito Autoral para deixar explícito no contrato do bar o que o Spotkê licencia e como funciona a gestão individual (Lei 9.610/98).

---

## 2. O Produto Escalável (Os 4 Módulos do Sistema)

Para escalar sem quebrar no suporte técnico, o sistema deve operar sem hardware proprietário caro e ser dividido em **4 módulos**:

| Módulo | Para quem | Funcionalidades-chave que geram valor real |
| :--- | :--- | :--- |
| **1. Portal do Compositor** | Compositores / Artistas | Upload da música + letra; **IA automática** para separar voz/instrumental (gerando o playback + guia vocal opcional) e sincronizar a letra palavra por palavra; revisão manual em 2 minutos; contrato digital com divisão de coautores (*splits*); painel de execuções e saldo via Pix. |
| **2. Player do Bar** | Dono do Bar / Garçom | Roda em qualquer **TV Box Android barata (~R$ 200), navegador ou Smart TV**. **Modo offline/cache local** (internet de bar cai sempre); controle de tom (*pitch shifting*) e volume da voz-guia; fila moderada; espaço na tela para **banners de promoção do próprio bar** ("Double Chopp até 21h") entre as músicas. |
| **3. Web App da Mesa (QR Code)** | Cliente do Bar | **Sem baixar aplicativo.** O cliente escaneia o QR Code na TV ou na mesa, busca músicas, entra na fila, acompanha quantos faltam, vota/aplaude quem cantou e, ao fim de uma música autoral, recebe um botão para **seguir o compositor no Instagram/Spotify**. |
| **4. Motor de Royalties** | Plataforma | **Regra de ouro financeira:** Nunca pagar valor fixo por execução maior que a margem. Usar um **Pool de Receita** (ex.: 30% a 40% da assinatura líquida de cada bar vai para um fundo dividido proporcionalmente entre as músicas cantadas naquele bar no mês), garantindo margem previsível (60%–70%) e bloqueando fraudes de bots. |

> **Diferencial técnico que reduz o custo de operação em 10x:** A produção manual de vídeos de karaokê é lenta e cara. Um pipeline automatizado (separação de stems + alinhamento forçado de áudio/texto com IA) transforma milhares de faixas em karaokê profissional por centavos.

---

## 3. Como Adquirir os Primeiros Compositores (Primeiros 100 a 300)

Em marketplaces de dois lados, **começa-se construindo o lado da oferta (compositores)**, com **foco extremo em nicho e qualidade**. 300 músicas excelentes, bem gravadas e com refrão marcante valem muito mais do que 5.000 faixas amadoras mal gravadas.

### A Proposta de Valor Imediata (Sem depender de rede de bares gigante)
Além dos royalties futuros, o compositor precisa receber **valor no dia 1**:

1. **Gratuidade + Kit de Conteúdo Pronto:** Ao subir a música, o Spotkê gera automaticamente o **vídeo karaokê em formato vertical (Reels/TikTok)** com a letra sincronizada. Isso incentiva o compositor a usar a ferramenta para divulgar *"duete / cante minha música comigo"*.
2. **Descoberta real no mundo físico:** Cada vez que alguém canta a música dele num bar, o nome e o perfil do compositor aparecem na TV e no celular das pessoas da mesa.
3. **Status de "Compositor Fundador":** Os primeiros 100 ganham destaque permanente no catálogo e bônus na divisão do pool durante os primeiros 12 meses.

### Canais Práticos de Captação (Custo quase zero)
* **Começar com 1 gênero dominante na região** (ex.: Sertanejo/Modão, Pagode/Samba ou Pop Rock/MPB), evitando dispersão no dia 1.
* **Prospecção direta (DM/WhatsApp):** Buscar diariamente no Instagram e TikTok hashtags como `#compositorindependente`, `#musicaautoral`, `#compositoresbrasileiros`, enviando convite personalizado elogiando uma obra real.
* **Parceria com produtores musicais e estúdios locais:** Um produtor grava 10 a 20 artistas independentes por mês. Oferecer conta parceira/comissão para ele cadastrar seus clientes no Spotkê.
* **Compositores de "escritório":** Em polos musicais (Goiânia, SP, BH, Recife, Fortaleza, etc.) existem compositores com dezenas de guias profissionais esperando artistas famosos gravarem. Testar quais refrões o público realmente canta num bar é uma validação valiosa para eles.

---

## 4. Como Adquirir os Primeiros Assinantes (Primeiros 10 a 50 Bares)

**Realidade comercial:** Dono de bar não lê cold e-mail, raramente converte em anúncio genérico e rejeita mensalidade que não prove retorno rápido. Os primeiros 20 a 30 bares serão conquistados **presencialmente, de forma hiperlocal**.

### Perfil de Cliente Ideal Inicial (ICP)
* **Bares de bairro modernos, espetarias, pubs, hamburguerias com salão e botecos com TV** com movimento baixo de **terça a quinta-feira**.
* Bares que já improvisam karaokê com YouTube na TV (sofrendo com propagandas, fila bagunçada no papel e disputa pelo controle remoto).

### Argumento de Venda de ROI Óbvio
> *"Um músico voz e violão numa quarta-feira custa R$ 350 a R$ 500 por noite. O Spotkê custa R$ 249 **o mês inteiro** — menos de R$ 10 por dia. Se fizer apenas 3 mesas ficarem uma hora a mais consumindo na semana, a assinatura já se pagou com lucro."*

### Estratégia de Fechamento Sem Fricção ("Noite Piloto + Efeito Rede")
1. **Teste de Risco Zero:** Propor montar a *"Quinta do Karaokê"* por 2 semanas gratuitas, levando o aparelho configurado e só cobrando assinatura se o faturamento da noite subir.
2. **Efeito Rede Local (Conectar os dois lados no piloto):** Na noite de estreia do bar parceiro, convidar **5 compositores locais já cadastrados** para prestigiar o lançamento das músicas deles. Cada compositor leva de 5 a 10 amigos — colocando **30 a 50 clientes pagantes no bar numa noite parada**.
3. **Kit de Áudio em Comodato/Aluguel Opcional:** Ter alguns kits prontos (TV Box configurada + 2 microfones sem fio + mini mesa de som) para bares que não têm microfone (+R$ 99/mês). *Regra técnica obrigatória:* o microfone **nunca** passa pelo computador/TV (causa atraso/delay na voz); entra direto na mini mesa de som junto com o áudio da TV.
4. **Indicação entre donos de bar:** Oferecer **1 mês grátis** para cada novo bar indicado que virar assinante.

---

## 5. Motores de Escala (De 50 para 5.000+ Bares)

Validada a retenção na primeira cidade (baixo *churn* após 90 dias e uso semanal recorrente), ativam-se 4 motores de escala:

1. **Viralidade Embutida no Produto (PLG via Tela + QR Code):**
   * Selo discreto na TV e no rodapé do Web App da mesa: *"Leve o Spotkê para o seu bar"* e *"É compositor? Cadastre sua música e ganhe royalties"*.
   * Tela **"Momento Stories"** ao fim da música com aplausos/pontuação + nome da música e compositor, estimulando postagens orgânicas.
2. **Expansão por Cidades via Embaixadores Comissionados:**
   * Representantes locais, DJs e produtores musicais com acesso aos bares da cidade.
   * Remuneração agressiva alinhada à retenção: **100% da 1ª mensalidade** na ativação + **10% a 15% recorrente** enquanto o bar permanecer ativo.
   * Playbook *"Cidade em uma Caixa"*: recrutar 30 compositores locais -> fechar 5 bares âncora com noites de lançamento -> expandir pelo boca a boca local.
3. **Canais de Distribuição B2B:**
   * Parcerias com empresas de **PDV / Comanda Eletrônica**, **distribuidoras regionais de bebidas / cervejarias artesanais** e **lojas/instaladores de som comercial**, operando via *revenue share*.
4. **Multiplicação de Receita (Camadas de Alta Margem com 500+ Bares):**
   * **Rede de Mídia Indoor (DOOH):** Vinhetas de 10 segundos entre músicas patrocinadas por marcas de bebidas e eventos (podendo subsidiar o preço da assinatura para acelerar adoção).
   * **Impulsionamento para Artistas/Selos:** Destaque regional segmentado por cidade ("Música da Semana" nos bares daquela praça antes de um show ou lançamento).
   * **Passe B2C ("Karaokê em Casa / Churrasco"):** Passe de fim de semana (ex.: R$ 24,90) para o cliente que conheceu o Spotkê no bar usar em casa.

---

## 6. Armadilhas Técnicas e Financeiras para Evitar Desde o Dia 1

1. **Fraude de direitos autorais no upload:** Integrar verificação por *audio fingerprinting* (ex.: ACRCloud ou AudD) para bloquear obras comerciais cadastradas indevidamente, além de carência de 45–60 dias antes do primeiro saque.
2. **Qualidade de áudio inconsistente:** Normalizar automaticamente o volume (ex.: padrão `-14 LUFS`) de todas as faixas processadas para evitar sustos no som do bar.
3. **Suporte fora do horário comercial:** Bares usam o sistema principalmente **quinta, sexta e sábado das 19h às 23h**. O suporte inicial precisa cobrir essa janela crítica.
4. **Expectativa errada para compositores iniciais:** Com poucos bares no começo, o repasse financeiro direto será modesto. A promessa honesta inicial é **visibilidade ao vivo + vídeo karaokê vertical pronto + novos seguidores + receita recorrente crescente conforme a rede expande**.

---

## 7. Roadmap Prático

* **Fase 0 — Validação Artesanal (Semanas 1 a 4 | Custo ~R$ 0):**
  * Entrevistar 15 donos de bar e 25 compositores locais.
  * Rodar **2 noites piloto reais** com protótipo enxuto para validar adesão do público às autorais, mecânicas de incentivo e disposição de pagamento do bar (R$ 200–300/mês).
* **Fase 1 — MVP Funcional na 1ª Cidade (Meses 2 a 4):**
  * Construir Portal do Compositor + Player Web/TV com cache offline + Fila via QR Code.
  * *Meta:* **100 compositores** (300–500 músicas curadas) e **10 a 15 bares pagantes** com retenção > 80% após 60 dias.
* **Fase 2 — Tração e Blindagem (Meses 5 a 12):**
  * Automatizar 100% do pipeline de áudio/sincronização, controle de tom (*pitch*), dashboard de royalties, *fingerprinting* antifraude e contrato jurídico revisado.
  * Expandir para 2 a 3 cidades vizinhas via embaixadores locais.
  * *Meta:* **80 a 150 bares ativos** (R$ 20k–40k de MRR) e 1.000+ compositores.
* **Fase 3 — Escala Nacional (Ano 2+):**
  * Parcerias com sistemas de PDV/distribuidoras, ativação de mídia DOOH nas TVs, lançamento do passe B2C de fim de semana e acordos com editoras/selos independentes.
