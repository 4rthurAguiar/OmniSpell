# OmniSpell — extensão Chrome (MV3)

Correção ortográfica e gramatical em tempo real para `<textarea>`, `<input type="text|search">` e `contenteditable`,
usando a API do [LanguageTool](https://languagetool.org/http-api/) (pública ou self-hosted). Implementa as Fases 1 e 2 do `BLUEPRINT.md`.

## Build

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # testes unitários (node --test + jsdom): segmentação, LRU, offsets, mapa de blocos, substituição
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
| `src/sidepanel/` | Side Panel do menu de contexto “Verificar texto selecionado” (aplicar sugestões, copiar texto corrigido); sem `chrome.sidePanel`, abre um modal no Shadow DOM |
| `src/shared/` | Tipos, constantes, storage, segmentação (`Intl.Segmenter`), helpers de DOM |

API pública do LanguageTool: ~20 req/min por IP. Para uso contínuo rode `docker run -p 8010:8010 erikvl87/languagetool`
e salve `http://localhost:8010/v2/check` nas Configurações (a extensão pede permissão para esse host).
