# OmniSpell — extensão Chrome (MV3)

Correção ortográfica e gramatical em tempo real para `<textarea>`, `<input type="text|search">` e `contenteditable`,
usando a API do [LanguageTool](https://languagetool.org/http-api/) (pública ou self-hosted). Implementa as Fases 1, 2 e 3 do `BLUEPRINT.md` (reescrita com IA apenas com provedores gratuitos e suporte experimental ao Google Docs).

## Build

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # testes (node --test + jsdom): segmentação, LRU, offsets, blocos, substituição, SSE/Gemini, prompts, abort, ponte do Docs
npm run build       # gera dist/ e verifica que todo arquivo citado em dist/manifest.json existe
```

## Carregar no Chrome

1. Abra `chrome://extensions` e ative o **Modo do desenvolvedor**.
2. Clique em **Carregar sem compactação** e escolha a pasta `dist/`.
3. Para testar com o `test-playground.html` local: em **Detalhes** da extensão, ative **Permitir acesso a URLs de arquivo**,
   depois abra o arquivo no Chrome (arraste-o para uma aba). Clique num campo e espere ~1 s.

## Fase 2 — editores ricos

- **Substituição:** `execCommand("insertText")` primeiro (mantém Ctrl+Z); se o conteúdo não mudar, `beforeinput` com `insertReplacementText` (+ `dataTransfer`/`targetRanges`, para Lexical/Slate) e `input`; depois confere o texto.
- **Hover em contenteditable:** `caretPositionFromPoint`/`caretRangeFromPoint` (1 vez por frame, card após 250 ms), card posicionado por `Range.getBoundingClientRect()`.
- **Ciclo de vida:** `MutationObserver` (editores removidos e conteúdo alterado pela página), `ResizeObserver`, scroll de containers ancestrais (recorte dos overlays), `pagehide`/`pageshow` (bfcache) e limpeza total se a extensão for recarregada.
- **Menu de contexto:** “Verificar texto selecionado” abre o Side Panel com o resultado.

## Fase 3 — Reescrita com IA (somente provedores gratuitos)

Ações **“Reformular com IA”** (menu de contexto sobre um texto selecionado, card de correção e resumo do campo) abrem o painel lateral na aba
**Reescrever (IA)**, com 4 modos (**Formal**, **Conciso**, **Fluente**, **Simples**; o idioma original é mantido), saída em streaming,
**Cancelar**, **Copiar** e **Aplicar no campo** (quando o texto veio de um campo editável).

Configure em **Configurações → Reescrita com IA (Provedores Gratuitos)**. Ao salvar/testar, a extensão pede permissão **só para a origem
do provedor escolhido** (`chrome.permissions.request`); nada é adicionado a `host_permissions` no manifest.

| Preset | Endpoint padrão | Modelo padrão | Chave |
|---|---|---|---|
| `ollama` — Ollama / LM Studio (local, R$ 0) | `http://localhost:11434/v1/chat/completions` | `llama3.2` | não precisa |
| `groq` — Groq Free Tier | `https://api.groq.com/openai/v1/chat/completions` | `llama-3.3-70b-versatile` | [console.groq.com/keys](https://console.groq.com/keys) |
| `openrouter-free` — OpenRouter, modelos `:free` | `https://openrouter.ai/api/v1/chat/completions` | `meta-llama/llama-3.3-70b-instruct:free` | [openrouter.ai/keys](https://openrouter.ai/keys) (só aceita modelos terminados em `:free`) |
| `gemini-free` — Google Gemini API Free Tier | `…/v1beta/models/{model}:streamGenerateContent?alt=sse` | `gemini-2.5-flash` | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (header `x-goog-api-key`) |

- **Ollama:** `ollama pull llama3.2` e inicie o servidor permitindo a origem da extensão: `OLLAMA_ORIGINS=chrome-extension://* ollama serve`
  (no Windows: `setx OLLAMA_ORIGINS "chrome-extension://*"` e reinicie o Ollama). Sem isso o Ollama responde HTTP 403.
- **LM Studio:** use o preset `ollama` com a URL `http://localhost:1234/v1/chat/completions` e ative o CORS no servidor local.
- A API key fica apenas em `chrome.storage.local` deste navegador (chave `rewriteConfig`, separada das configurações lidas pelos content scripts).
- Streaming: o painel abre uma porta `chrome.runtime.connect({ name: "omnispell-rewrite-stream" })`; o service worker lê o SSE/NDJSON com
  `TextDecoder({ stream: true })` e envia `{ type: "chunk" | "done" | "error" }`. Fechar a porta (Cancelar/fechar o painel) aborta o `fetch`.

## Google Docs (experimental)

O Docs desenha o texto em `<canvas>`, então o corretor em tempo real não roda lá. Em `https://docs.google.com/document/*`:

- `gdocs-main.js` (`world: "MAIN"`, `document_start`) define `window._docs_annotate_canvas_by_ext` com o ID da extensão, recebido da ponte
  pelo atributo `data-omnispell-ext-id` (scripts MAIN não têm `chrome.runtime.id`), e extrai o texto: API de anotação do Docs, se disponível
  → nós acessíveis (`.kix-canvas-tile-content [aria-label]`, `.kix-page-paginated`) → texto selecionado.
- `gdocs-bridge.js` (mundo `ISOLATED`) troca mensagens com ele por `window.postMessage`, aceitando só `event.source === window`,
  `event.origin === "https://docs.google.com"` e respostas a IDs que ela mesma gerou.
- Nada de `innerHTML`/`eval` (o Docs exige Trusted Types). Sem monkey-patch de `CanvasRenderingContext2D`.
- Para usar: no popup do OmniSpell clique em **Verificar** (seção Google Docs), ou use o menu de contexto do navegador
  (Shift + botão direito) **“OmniSpell: verificar este documento”**. O resultado aparece no painel lateral (até 20.000 caracteres).
- Limitação: o Google só ativa a API de anotação do canvas para extensões que ele autoriza; sem ela, a extração depende do texto
  acessível/selecionado, por isso o recurso é experimental.

## Arquitetura

| Pasta | Conteúdo |
|---|---|
| `src/manifest.json` | Manifest V3 (o build injeta a versão do `package.json`) |
| `src/background/` | Service worker: roteador de mensagens, `AbortController` por `editorId`, lotes de até 4 sentenças, cache LRU por idioma+sentença, menu de contexto |
| `src/providers/` | Interface `GrammarProvider` + `LanguageToolProvider` (`POST /v2/check`) |
| `src/content/loader.ts` | Script clássico mínimo em todos os frames; importa `content-engine.js` só quando um campo verificável recebe foco (inclusive dentro de `shadowRoot`) |
| `src/content/engine.ts` | Sessões por editor (`editorId`, `revision`), debounce, descarte de respostas antigas, hover/click |
| `src/content/editor-adapter.ts` | Leitura de texto e substituição segura (setter nativo + `InputEvent` p/ React; `execCommand("insertText")` em contenteditable) |
| `src/content/highlighter.ts` | `CSS.highlights` para contenteditable; overlay espelho para textarea/input |
| `src/content/ui/` | UI React dentro do Shadow DOM de `<spellcheck-ext-root>`: badge, resumo com “Corrigir tudo”, card de sugestões |
| `src/popup/`, `src/options/` | Popup (ativar/pausar, desabilitar site, idioma) e Options (sites, dicionário, regras, URL da API) |
| `src/content/text-map.ts` | Texto do contenteditable com `\n` para `<p>`/`<div>`/`<li>`/`<br>`, ignorando conteúdo oculto e widgets, e tabela offset → (Text, offset local) |
| `src/providers/rewrite/` | `RewriteProvider` (streaming + `AbortSignal`), prompts dos 4 modos, parser SSE/NDJSON, OpenAI-compatível (Ollama/LM Studio/Groq/OpenRouter) e Gemini, presets gratuitos |
| `src/content/gdocs-*.ts` | Google Docs: script MAIN, ponte ISOLATED e protocolo validado |
| `scripts/build-iife.mjs` | Gera os content scripts clássicos (IIFE): `content-loader.js`, `gdocs-main.js`, `gdocs-bridge.js` |
| `src/sidepanel/` | Side Panel do menu de contexto “Verificar texto selecionado” (aplicar sugestões, copiar texto corrigido); sem `chrome.sidePanel`, abre um modal no Shadow DOM |
| `src/shared/` | Tipos, constantes, storage, segmentação (`Intl.Segmenter`), helpers de DOM |

API pública do LanguageTool: ~20 req/min por IP. Para uso contínuo rode `docker run -p 8010:8010 erikvl87/languagetool`
e salve `http://localhost:8010/v2/check` nas Configurações (a extensão pede permissão para esse host).
