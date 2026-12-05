# antigravity-pt-br

Localização não destrutiva da interface do **Google Antigravity** e do **Swarm Board** para **Português do Brasil (pt-BR)** via Chrome DevTools Protocol (CDP), sem dependências externas.

Non-destructive **Brazilian Portuguese (pt-BR)** UI localization for **Google Antigravity** and **Swarm Board** via Chrome DevTools Protocol (CDP), with zero external dependencies.

---

## Requisitos / Requirements

- **Node.js >= 22.0.0** (usa `fetch` e `WebSocket` nativos / uses built-in `fetch` and `WebSocket`)
- **Google Antigravity** em execução com porta CDP ativa (`DevToolsActivePort` em `127.0.0.1`)

## Instalação e Uso / Installation & Usage

```bash
# Instalar como plugin do Antigravity e iniciar o daemon / Install as plugin and start daemon
npm run install:plugin

# Verificar status / Check status
npm run status

# Aplicar tradução uma única vez / Inject translation once
npm run once

# Iniciar daemon em modo contínuo (--watch) / Start continuous daemon
npm start

# Parar daemon e restaurar inglês original / Stop daemon and restore original English
npm run stop

# Desinstalar plugin / Uninstall plugin
npm run uninstall:plugin

# Executar testes / Run tests
npm test
```

## Como funciona / How it works

1. Descobre a porta CDP local (`127.0.0.1`) a partir do arquivo `DevToolsActivePort` do Antigravity.
2. Injeta `src/dom-translator.js` com `dictionaries/pt-BR.json` na janela principal e `dictionaries/swarm-pt-BR.json` nos alvos do Swarm Board.
3. Traduz apenas nós de texto e atributos seguros (`placeholder`, `title`, `aria-label`), ignorando estritamente código (`CODE`, `PRE`), scripts, estilos, campos de entrada (`INPUT`, `TEXTAREA`, `contenteditable`) e containers de mensagens/markdown.
4. Armazena o texto original em `WeakMap` para restauração 100% reversível ao chamar `destroy()` ou `npm run stop`.
5. Nunca modifica `app.asar` nem bancos SQLite do Antigravity.

## Licença / License

[MIT](./LICENSE)
