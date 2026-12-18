# Oferta Finder — Mercado Livre

Ferramenta web para pesquisar anúncios do Mercado Livre Brasil, comparar preço, desconto e frete, estimar uma comissão **simulada** e preparar mensagens de divulgação com o seu link de afiliado.

Site 100% estático: o `index.html` fica na raiz, pronto para o **GitHub Pages**.

## Estrutura

```
index.html                 ← página principal (raiz, para o GitHub Pages)
assets/css/style.css
assets/js/app.js
assets/img/favicon.svg
.nojekyll                  ← evita processamento Jekyll no GitHub Pages
proxy/cloudflare-worker.js ← proxy opcional (recomendado) para a API
server.js                  ← servidor local opcional (Node 18+)
```

## Publicar no GitHub Pages

1. Crie um repositório e envie **o conteúdo desta pasta** para a raiz (o `index.html` deve ficar no topo do repositório).
2. No GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**.
3. Escolha a branch `main` e a pasta `/ (root)` e clique em **Save**.
4. Em 1–2 minutos o site estará em `https://SEU-USUARIO.github.io/NOME-DO-REPO/`.

Todos os caminhos são relativos, então o site funciona tanto em `usuario.github.io` quanto em `usuario.github.io/repositorio/`.

Link direto para uma busca: `https://SEU-USUARIO.github.io/NOME-DO-REPO/?q=air+fryer`
Demonstração com dados fictícios: `.../?demo`

## Conexão com o Mercado Livre (importante)

O GitHub Pages só hospeda arquivos — não roda servidor. Por isso o site chama a API do Mercado Livre **direto do navegador**. A busca (`/sites/MLB/search`) pode exigir um access token; se ela recusar, o site mostra o aviso e oferece três caminhos em **Configurações**:

| Opção | Esforço | Duração |
|---|---|---|
| **Proxy no Cloudflare Workers** (recomendado) | ~10 min, uma vez | Permanente — renova o token sozinho |
| **Colar um access token** | Rápido | Expira em ~6 horas |
| **Dados de exemplo** | Nenhum | Só para demonstração (dados fictícios, identificados como tal) |

### Criar o proxy gratuito (Cloudflare Workers)

1. Crie um aplicativo em <https://developers.mercadolivre.com.br/devcenter> e anote o **App ID** e a **Secret Key**.
2. Em <https://dash.cloudflare.com> → **Workers & Pages → Create → Create Worker**. Dê um nome (ex.: `oferta-finder`) e publique.
3. Clique em **Edit code**, apague o conteúdo e cole o arquivo `proxy/cloudflare-worker.js`. Clique em **Deploy**.
4. Em **Settings → Variables and Secrets**, adicione:
   - `ML_CLIENT_ID` (Secret) = App ID
   - `ML_CLIENT_SECRET` (Secret) = Secret Key
   - `ALLOWED_ORIGIN` (Text) = `https://SEU-USUARIO.github.io`
5. Copie a URL do Worker (ex.: `https://oferta-finder.seunome.workers.dev`), abra o site → **Configurações → URL do seu proxy**, cole e salve.

As credenciais ficam só no Cloudflare; nada sensível vai para o repositório ou para o navegador. O proxy também guarda as buscas em cache por 2 minutos para economizar cota.

### Usar um access token manual

Gere um token pelo fluxo OAuth do seu app do Mercado Livre e cole em **Configurações → Access token**. Ele fica salvo só no seu navegador (localStorage) e é enviado apenas para `api.mercadolibre.com`. **Não coloque tokens no código nem no repositório.**

## Rodar localmente (opcional)

```bash
# sem servidor: abra o index.html com qualquer servidor estático, ex.:
npx serve .

# com o servidor Node incluso (faz a busca pelo backend):
ML_CLIENT_ID=... ML_CLIENT_SECRET=... node server.js
# ou: ML_ACCESS_TOKEN=APP_USR-... node server.js
```

Acesse `http://localhost:3000`. Rodando em `localhost`, o site tenta primeiro o `/api/search` do servidor local.

## Funcionalidades

- Busca por palavra-chave com **paginação** ("Carregar mais", até 1.000 anúncios).
- **Filtros**: só frete grátis, só com desconto, só Full, só novos e faixa de preço.
- **Ordenação**: melhor oportunidade, maior desconto, menor/maior preço, maior comissão.
- **Comissão estimada livre** (qualquer percentual de 0 a 50%).
- **Índice de oportunidade** 0–100: desconto real (30), comissão relativa (20), frete grátis (15), reputação do vendedor (15), Full (10), sem juros (5), loja oficial (5).
- **Links de afiliado salvos por anúncio** no navegador — não se perdem ao reordenar, filtrar ou recarregar.
- **Mensagem de divulgação** com modelo editável (formatação do WhatsApp) e botão de envio direto pelo **WhatsApp**.
- **Exportar CSV** (separador `;`, abre direto no Excel em português) com os links de afiliado.
- Buscas recentes, link compartilhável com `?q=`, layout responsivo, acessível por teclado.

## Limitações

- A comissão é uma **simulação** pelo percentual escolhido; não é confirmação do Mercado Livre.
- O programa de afiliados não oferece API pública para consultar a comissão de cada anúncio ou gerar links em massa. Gere o link oficial no painel de afiliados e cole no campo do produto.
- Campos, limites e regras de acesso da API do Mercado Livre podem mudar; preços e anúncios mudam com frequência.
- Ferramenta independente, não afiliada, patrocinada ou endossada pelo Mercado Livre.
