# Acesso à aplicação sem o link do GitHub

Endereço atual: **https://roadmeasure.engluanreis.workers.dev/** (desde 17/12/2026). O endereço antigo, https://luanreis01.github.io/roadmeasure/, continua a funcionar e mostra o aviso com o link novo.

Há três formas de facilitar a entrada. Podem usar-se todas ao mesmo tempo.

## 1. Instalar no telemóvel (v0.22.0; botão próprio na v0.23.0)

Cada pessoa abre o endereço **uma vez** e instala a aplicação. A partir daí entra pelo ícone no ecrã principal, como numa app.

- **Sempre disponível:** menu lateral (☰) → **⤓ Instalar a aplicação** (no fundo). Se o navegador permitir, o botão **Instalar agora** abre logo a instalação. Senão (ou se antes a pessoa recusou), mostra os passos para o aparelho e o navegador em uso: iPhone/iPad (Safari ou outro), Android (Chrome, Samsung Internet, Firefox) ou computador (Chrome/Edge). Os passos dos outros aparelhos estão em "Outro aparelho ou navegador". Aberta pelo ícone, indica que já está instalada.

- **Android (Chrome):** aparece uma faixa "Instale o RoadMeasure" com o botão **Instalar**. Se a pessoa tocar em "Agora não", a faixa volta 30 dias depois. Também se pode instalar em menu ⋮ → **Instalar aplicação**.
- **iPhone/iPad (Safari):** a faixa explica o caminho: **≡** ou **⋯** (ao lado do endereço, no iOS 26) → **Partilhar** → **Adicionar ao ecrã principal** (pode estar em "Ver mais"). Em versões anteriores do iOS, o **Partilhar** (□↑) está diretamente na barra de baixo. Tem de ser o Partilhar **do Safari**: o "Partilhar…" da aplicação (janela Partilhar a aplicação) abre a lista de partilha do sistema, que no iPhone nunca inclui "Adicionar ao ecrã principal". No iPhone, só o Safari instala.
- Quem já instalou não volta a ver a faixa.

## 2. Código QR

- **Na aplicação:** menu lateral (☰) → **Partilhar a aplicação** (no fundo). Mostra o QR e o link, e tem os botões **Copiar link**, **Partilhar…** (WhatsApp, e-mail…, onde o telemóvel o permitir) e **Descarregar QR (PNG)**.
- **Para imprimir:** [`docs/acesso/qr-roadmeasure.svg`](acesso/qr-roadmeasure.svg). Abre-se no navegador e imprime-se. Mantém-se nítido em qualquer tamanho. Recomenda-se um tamanho mínimo de 3 × 3 cm.
- **Outro endereço:** gerar o QR com `node scripts/qr.mjs https://novo-endereco/ docs/acesso/qr-roadmeasure.svg`.

O QR e o link são gerados no aparelho, sem serviços externos. Para **sincronizar**, cada pessoa continua a precisar de uma conta criada pelo administrador (**Pessoas e cargos → Adicionar pessoa**). Sem conta, os dados ficam só no aparelho.

## 3. Endereço próprio (sem "github")

O código já está preparado. Os passos com conta ou pagamento são feitos pelo **dono do projeto**.

### 3a. Subdomínio grátis no Cloudflare

**Em uso desde 17/12/2026:** https://roadmeasure.engluanreis.workers.dev/ (Cloudflare **Workers**, plano gratuito; o assistente do Cloudflare cria hoje um Worker por omissão). O que foi feito:
- O projeto Worker `roadmeasure` está ligado ao GitHub e publica sozinho a cada envio para `main`.
- Em Settings → Build: Build command `npm run build`; Deploy command `npx wrangler deploy`. As variáveis estão em **Build → Variables and secrets** (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `RM_BASE_PATH` = `/`). Nas "Variables and Secrets" gerais do Worker não funcionam, porque só existem depois da compilação.
- O [`wrangler.jsonc`](../wrangler.jsonc) publica `apps/web/dist`, sem código no servidor. Serve `/index.html` sem redirecionar, para a aplicação abrir sem rede.
- Verificado: v0.24.0; botão "Entrar" (ligação ao Supabase); só a chave publicável no código (nenhuma `sb_secret_`); telemóvel e tablet.
- Depois de mudar as variáveis: **Deployments → ⋯ → Retry build**.

Os passos abaixo (Cloudflare Pages) ficam como alternativa equivalente.

1. Criar uma conta gratuita em **dash.cloudflare.com**. O plano gratuito não pede cartão.
2. **Workers & Pages → Create → Pages → Connect to Git** e escolher o repositório `roadmeasure`.
3. Nome do projeto: `roadmeasure`, ou outro se este estiver ocupado. O nome dá o endereço `https://<nome>.pages.dev/`.
4. Definições da compilação:
   - Framework preset: **None**
   - Build command: `npm run build`
   - Build output directory: `apps/web/dist`
5. **Environment variables** (Production):
   - `NODE_VERSION` = `22`
   - `RM_BASE_PATH` = `/`
   - `VITE_SUPABASE_URL` = o mesmo valor da variável do GitHub
   - `VITE_SUPABASE_ANON_KEY` = a chave **publishable** (`sb_publishable_…`), a mesma do GitHub. **Nunca** a chave secreta.
   - `VITE_APP_URL` = `https://<nome>.pages.dev/`
6. **Save and Deploy**. Cada envio para o ramo `main` volta a publicar sozinho.
   - Nota: a compilação precisa de mais de 2 GB de memória, por causa da página experimental ArcGIS (`@arcgis/core`). Por isso o `npm run build` já sobe o limite do Node para 4 GB. O Cloudflare dá 8 GB à compilação. Sem esse limite, o erro é `JavaScript heap out of memory`.
7. Abrir o endereço novo, entrar com uma conta de teste e sincronizar. Como a entrada é por e-mail e palavra-passe, **não é preciso mudar nada no Supabase**.

### 3b. Domínio próprio (opcional, com custo)

Por exemplo, `roadmeasure.pt`, por cerca de 10 a 20 € por ano. A compra e o custo são decisão do dono do projeto.

1. Comprar o domínio num registador. O Cloudflare também vende domínios, a preço de custo.
2. No projeto do Cloudflare Pages: **Custom domains → Set up a custom domain**, e seguir os passos.
3. Mudar `VITE_APP_URL` para `https://roadmeasure.pt/` e voltar a publicar.

### 3c. Mudar as pessoas para o endereço novo

1. No GitHub: **Settings → Secrets and variables → Actions → Variables → New repository variable**, com `VITE_APP_URL` = endereço novo. Publicar outra vez, por exemplo em **Actions → Publicar → Run workflow**.
2. O site antigo (GitHub Pages) passa a mostrar a faixa **"A aplicação tem um endereço novo"**, com o link, e o QR de partilha passa a apontar para o novo. O site antigo **continua a funcionar**: não se desliga.
3. **Importante:** os dados ficam no telemóvel **por endereço**. Antes de mudar, cada pessoa tem de **sincronizar**. As medições do "Projeto local" não vão para a base central e não passam para o endereço novo. Devem ser exportadas antes (cópia de segurança em Medições) ou passadas para um projeto sincronizado.
4. No endereço novo, cada pessoa entra com a mesma conta, sincroniza e **instala outra vez** a aplicação. O ícone antigo abre o endereço antigo.
5. Quando ninguém usar o endereço antigo, pode deixá-lo como está, porque mostra o aviso. Também pode desligar o GitHub Pages.
