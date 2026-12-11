# OmniSpell

Extensão para Chrome e Brave (Manifest V3) que corrige ortografia e gramática em tempo real em qualquer site, reescreve textos com IA
usando **apenas provedores gratuitos** e verifica documentos do Google Docs (experimental). Implementação clean-room das 4 fases do
`BLUEPRINT.md`, com [LanguageTool](https://languagetool.org/http-api/) como motor de correção.

## Instalação rápida (sem Node.js/Git)

1. Baixe o `OmniSpell-vX.Y.Z.zip` mais recente em [Releases](https://github.com/4rthurAguiar/OmniSpell/releases).
2. Extraia em uma pasta permanente (o navegador carrega a extensão dela; não apague).
3. Abra `chrome://extensions` (no Brave: `brave://extensions`), ative o **Modo do desenvolvedor**, clique em
   **Carregar sem compactação** e escolha a pasta extraída (a que contém o `manifest.json`).

Para compilar a partir do código-fonte, veja [Instalação (Chrome ou Brave)](#instalação-chrome-ou-brave) e [Desenvolvimento](#desenvolvimento).

## Funcionalidades

- **Correção em tempo real** em `<textarea>`, `<input type="text|search">` e `contenteditable` (Gmail, Notion, LinkedIn, WhatsApp Web,
  editores ProseMirror/Lexical/Slate/Draft.js/Quill), inclusive em iframes e Shadow DOM. Campos sensíveis (senha, cartão, código de
  uso único, `readonly`, `spellcheck="false"`) são ignorados.
- **Sublinhados por categoria**: vermelho = ortografia, azul = gramática, amarelo = estilo.
- **Card de correção** (hover de 250 ms ou clique): sugestões, *Ignorar regra*, *Adicionar ao dicionário*, *Reformular com IA*.
- **Badge** no canto do campo (verificando / ✓ / nº de erros) com resumo, **Corrigir tudo** e **Reformular com IA**.
- **Painel lateral**: aba **Verificação** (texto selecionado ou documento do Google Docs) e aba **Reescrever (IA)**.
- **Menu de contexto**: *Verificar texto selecionado*, *Reformular com IA*, *Ativar/desativar o OmniSpell neste site*.
- **Detecção de idioma local** e **pré-filtro** de URLs, e-mails, código, @menções e #hashtags (Fase 4).
- **Popup**: ligar/pausar, desabilitar no site atual, idioma, verificar o Google Docs aberto.
- **Configurações**: sites desabilitados, dicionário pessoal, regras ignoradas, servidor LanguageTool, detecção de idioma local e
  provedor de reescrita com IA.

## Instalação (Chrome ou Brave)

Requer Node.js 22.18 ou mais recente (os testes rodam TypeScript direto no Node) e Chrome/Brave 111 ou mais recente.

```sh
npm install
npm run build      # gera dist/
```

1. Abra `chrome://extensions` (no Brave: `brave://extensions`) e ative o **Modo do desenvolvedor**.
2. Clique em **Carregar sem compactação** e escolha a pasta `dist/`.
3. Para usar o `test-playground.html`: nos **Detalhes** da extensão ative **Permitir acesso a URLs de arquivo** e abra o arquivo numa aba.
   Ele tem textarea, inputs, contenteditable com blocos aninhados, iframe, Shadow DOM, container com scroll, campos que devem ser ignorados e
   uma seção do pré-filtro em que só os erros reais devem ficar sublinhados.

## Desenvolvimento

```sh
npm run typecheck  # tsc --noEmit
npm test           # node --test (+ jsdom), sem rede
npm run build      # vite build + content scripts IIFE + verificação do dist/
npm run package    # release/OmniSpell-v<versão>.zip com o conteúdo de dist/ na raiz
```

Releases: ao fazer push de uma tag `v*` (ex.: `git tag v0.1.0 && git push origin v0.1.0`), o workflow
`.github/workflows/release.yml` roda typecheck, testes e build e publica o `.zip` na página de Releases
(também pode ser disparado manualmente em *Actions → Release → Run workflow*).

`npm run build` termina com `verify-dist: OK` quando todo arquivo citado no `dist/manifest.json` (scripts, páginas e o que elas carregam,
ícones) foi gerado. Os testes cobrem: segmentação, cache LRU, rebase de offsets e *Corrigir tudo* em ordem reversa, mapa de blocos do
contenteditable, substituição com fallback `beforeinput`, parser SSE/NDJSON e provedores de IA (com `fetch` simulado), prompts e
cancelamento, ponte do Google Docs, detecção de idioma e pré-filtro.

## LanguageTool: API pública ou Docker local

Por padrão o OmniSpell usa `https://api.languagetool.org/v2/check`, que é gratuita mas limitada (cerca de 20 requisições por minuto por IP).
Para uso contínuo rode o servidor localmente:

```sh
docker run -d -p 8010:8010 erikvl87/languagetool
```

e salve `http://localhost:8010/v2/check` em **Configurações → Servidor LanguageTool** (a extensão pede permissão só para esse endereço).

Para gastar menos requisições, o OmniSpell:

- envia só as frases que mudaram (cache LRU por idioma + frase), em lotes de até 4 frases, após ~600 ms sem digitar;
- cancela a verificação anterior do mesmo campo (`AbortController`) e descarta respostas de uma `revision` antiga;
- **não envia** frases que só têm URLs, e-mails, código, menções, hashtags, números ou pontuação (pré-filtro).

## Detecção de idioma local (Fase 4)

Com o idioma em *Detectar automaticamente*, o service worker identifica o idioma de cada frase no próprio navegador, com um detector
compacto (cerca de 3 KB: palavras funcionais e padrões ortográficos) para português, inglês, espanhol, francês, alemão, italiano e
holandês. Os códigos ISO 639-3 são convertidos para os do LanguageTool (`por→pt-BR`, `eng→en-US`, `spa→es`, `fra→fr`, `deu→de-DE`,
`ita→it`, `nld→nl`).

- Frase com menos de 20 caracteres (sem contar URLs e código), ambígua ou de baixa confiança: usa o idioma detectado no texto inteiro e,
  se ele também for incerto, envia `language: "auto"` ao LanguageTool.
- O idioma efetivo entra na chave do cache, então a mesma frase é reaproveitada com o idioma escolhido ou detectado.
- Pode ser desligado em **Configurações → Detecção de idioma local** (ligado por padrão).

O `franc-min` foi avaliado e descartado: confunde português com espanhol em frases curtas e acrescentaria cerca de 110 KB ao service worker.

## Pré-filtro de texto técnico (Fase 4)

`src/shared/prefilter.ts` marca como protegidos: URLs (`https://…`, `www.…`), e-mails, blocos de código cercados (```` ``` ````),
código inline (`` `…` ``), `@menções`, `#hashtags`, caminhos de arquivo (`C:\…`, `/usr/…`) e identificadores (`camelCase`, `PascalCase`
com maiúscula interna, `snake_case`). Frases só com esses trechos não são enviadas; erros devolvidos pelo LanguageTool que tocam um trecho
protegido, ou cujo texto está no dicionário pessoal, são descartados.

## Reescrita com IA (somente provedores gratuitos)

*Reformular com IA* (menu de contexto, card e resumo do campo) abre a aba **Reescrever (IA)** do painel lateral, com os modos
**Formal**, **Conciso**, **Fluente** e **Simples** (o idioma original é mantido), saída em streaming, **Cancelar**, **Copiar** e
**Aplicar no campo**. Configure em **Configurações → Reescrita com IA (Provedores Gratuitos)**: ao salvar ou testar, a extensão pede
permissão **só para a origem do provedor escolhido**; nada é adicionado a `host_permissions` no manifest.

| Preset | Endpoint padrão | Modelo padrão | Chave |
|---|---|---|---|
| `ollama`: Ollama / LM Studio (local, grátis) | `http://localhost:11434/v1/chat/completions` | `llama3.2` | não precisa |
| `groq`: Groq Free Tier | `https://api.groq.com/openai/v1/chat/completions` | `llama-3.3-70b-versatile` | [console.groq.com/keys](https://console.groq.com/keys) |
| `openrouter-free`: OpenRouter, modelos `:free` | `https://openrouter.ai/api/v1/chat/completions` | `meta-llama/llama-3.3-70b-instruct:free` | [openrouter.ai/keys](https://openrouter.ai/keys) (só aceita modelos terminados em `:free`) |
| `gemini-free`: Google Gemini API Free Tier | `…/v1beta/models/{model}:streamGenerateContent?alt=sse` | `gemini-3.5-flash-lite` (configurações salvas com `gemini-2.5-flash`, desativado pelo Google, são migradas automaticamente) | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (header `x-goog-api-key`) |

- **Ollama:** `ollama pull llama3.2` e inicie o servidor aceitando a origem da extensão: `OLLAMA_ORIGINS=chrome-extension://* ollama serve`
  (no Windows: `setx OLLAMA_ORIGINS "chrome-extension://*"` e reinicie o Ollama). Sem isso o Ollama responde HTTP 403.
- **LM Studio:** use o preset `ollama` com `http://localhost:1234/v1/chat/completions` e ative o CORS no servidor local.
- A API key fica só no `chrome.storage.local` deste navegador (chave `rewriteConfig`, que os content scripts não leem).
- O painel abre uma porta `chrome.runtime.connect({ name: "omnispell-rewrite-stream" })`; o service worker lê o SSE/NDJSON com
  `TextDecoder({ stream: true })` e envia `{ type: "chunk" | "done" | "error" }`. Fechar a porta (Cancelar ou fechar o painel) aborta o `fetch`.

## Google Docs (experimental)

O Docs desenha o texto em `<canvas>`, então a correção em tempo real não roda lá. Em `https://docs.google.com/document/*`:

- `gdocs-main.js` (`world: "MAIN"`, `document_start`) define `window._docs_annotate_canvas_by_ext` com o ID da extensão, recebido da ponte
  pelo atributo `data-omnispell-ext-id` (scripts MAIN não têm `chrome.runtime.id`), e extrai o texto: API de anotação do Docs, se
  disponível; senão nós acessíveis (`.kix-canvas-tile-content [aria-label]`, `.kix-page-paginated`); senão o texto selecionado.
- `gdocs-bridge.js` (mundo `ISOLATED`) conversa com ele por `window.postMessage`, aceitando só `event.source === window`,
  `event.origin === "https://docs.google.com"` e respostas a IDs que ela mesma gerou. Nada de `innerHTML`/`eval` (o Docs exige Trusted Types).
- Para usar: no popup clique em **Verificar** (seção Google Docs), ou Shift + botão direito → **OmniSpell: verificar este documento**.
  O resultado aparece no painel lateral (até 20.000 caracteres).
- Limitação: o Google só ativa a API de anotação do canvas para extensões que ele autoriza; sem ela a extração depende do texto acessível
  ou selecionado.

## Arquitetura

```
Página (todos os frames)                         Service worker                         Páginas da extensão
content-loader.js ── foco num campo ──▶ import   background.js                          popup/  options/  sidepanel/
content-engine.js                                ├─ roteador de mensagens               │
├─ editor-adapter (texto + substituição)  ──────▶├─ pré-filtro + detecção de idioma ◀────┤ chrome.storage
├─ text-map (DOM ⇄ offsets)               check  ├─ lotes de 4 frases + cache LRU        │
├─ highlighter (CSS.highlights / mirror)  ◀──────├─ LanguageToolProvider (AbortController)│
└─ UI React no Shadow DOM                         └─ RewriteProvider (porta de streaming) ◀┘ Reescrever (IA)
gdocs-main.js (MAIN) ⇄ gdocs-bridge.js (ISOLATED) ⇄ background ⇄ painel lateral
```

| Caminho | Conteúdo |
|---|---|
| `src/manifest.json` | Manifest V3 (o build injeta a versão do `package.json`) |
| `src/background/` | Service worker: mensagens, `AbortController` por editor, `checker.ts` (pré-filtro, idioma, lotes, cache), `language-detect.ts`, `lru.ts`, menus de contexto, porta de reescrita |
| `src/providers/` | `GrammarProvider` + `LanguageToolProvider` (`POST /v2/check`) |
| `src/providers/rewrite/` | `RewriteProvider` (streaming + `AbortSignal`), prompts dos 4 modos, parser SSE/NDJSON, provedor OpenAI-compatível (Ollama/LM Studio/Groq/OpenRouter) e Gemini, presets gratuitos |
| `src/content/loader.ts` | Script clássico mínimo em todos os frames; importa `content-engine.js` só quando um campo verificável recebe foco |
| `src/content/engine.ts` | Sessões por editor (`editorId`, `revision`), debounce, hover/click, ciclo de vida (MutationObserver, ResizeObserver, bfcache) |
| `src/content/editor-adapter.ts`, `text-map.ts` | Leitura fiel a blocos e substituição segura (setter nativo + `InputEvent`; `execCommand` com fallback `beforeinput`) |
| `src/content/highlighter.ts` | `CSS.highlights` em contenteditable, overlay espelho em textarea/input, hit-testing por caret |
| `src/content/ui/` | Badge, resumo e card em React dentro do Shadow DOM de `<spellcheck-ext-root>` |
| `src/content/gdocs-*.ts` | Google Docs: script MAIN, ponte ISOLATED e protocolo validado |
| `src/sidepanel/` | Painel lateral: Verificação e Reescrever (IA) |
| `src/popup/`, `src/options/` | Popup e Configurações |
| `src/shared/` | Tipos, constantes, storage, segmentação (`Intl.Segmenter`), pré-filtro, helpers de DOM, `CheckView` |
| `scripts/build-iife.mjs` | Content scripts clássicos (IIFE): `content-loader.js`, `gdocs-main.js`, `gdocs-bridge.js` |
| `scripts/verify-dist.mjs` | Falha o build se o manifest citar arquivo inexistente |
| `tests/` | Testes `node --test` |

## Privacidade

O texto dos campos vai só para o servidor LanguageTool configurado e, quando você pede uma reescrita, para o provedor de IA escolhido.
A detecção de idioma e o pré-filtro rodam localmente. Campos de senha, cartão e código de uso único nunca são lidos; use
*Desabilitar neste site* para bancos e afins.
