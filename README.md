<div align="center">
 <img width="150" height="150" alt="antigravity-icon__full-color" src="https://github.com/user-attachments/assets/32829117-3ce6-46c8-b1f1-32516ba411e9" />

  <h1>antigravity pt-br</h1>

  <p>
    <strong>Localização não destrutiva da interface do Google Antigravity e do Swarm Board para Português do Brasil (pt-BR) via Chrome DevTools Protocol (CDP), sem dependências externas.</strong>
  </p>

  <p>
    <em>Non-destructive Brazilian Portuguese (pt-BR) UI localization for Google Antigravity and Swarm Board via Chrome DevTools Protocol (CDP), with zero external dependencies.</em>
  </p>

  <p>
    <a href="https://github.com/LuizAppelt/antigravity-pt-br/releases/latest">
      <img height="28" src="https://img.shields.io/badge/Release-v2.38.0-blueviolet?style=for-the-badge&logo=github&logoColor=white" alt="Release v2.38.0" />
    </a>
    <img height="28" src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js >= 22.0.0" />
    <img height="28" src="https://img.shields.io/badge/JavaScript-ES2024-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript" />
    <img height="28" src="https://img.shields.io/badge/Chrome%20DevTools%20Protocol-CDP-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome DevTools Protocol" />
    <img height="28" src="https://img.shields.io/badge/JSON-Dictionaries-000000?style=for-the-badge&logo=json&logoColor=white" alt="JSON" />
    <img height="28" src="https://img.shields.io/badge/Dependencies-0-brightgreen?style=for-the-badge" alt="Zero Dependencies" />
    <img height="28" src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" alt="License MIT" />
  </p>

  <p>
    <a href="#-sobre">Sobre</a> •
    <a href="#-tecnologias">Tecnologias</a> •
    <a href="#-requisitos">Requisitos</a> •
    <a href="#-download-e-instalação">Download e Instalação</a> •
    <a href="#-como-funciona">Como Funciona</a> •
    <a href="#-licença">Licença</a>
  </p>
</div>

---

## 📌 Sobre

O **antigravity pt-br** traduz a interface do **Google Antigravity** e do **Swarm Board** em tempo real sem alterar nenhum arquivo interno da aplicação. A tradução é aplicada diretamente na árvore DOM via **Chrome DevTools Protocol (CDP)**, garantindo reversibilidade total e segurança para blocos de código, campos de entrada e mensagens.

- **Não destrutivo:** nunca modifica `app.asar` nem bancos SQLite do Antigravity.
- **100% reversível:** armazena os textos originais em `WeakMap` para restauração imediata.
- **Seguro para código:** ignora elementos `CODE`, `PRE`, scripts, estilos, `INPUT`, `TEXTAREA`, `contenteditable` e containers de mensagens/markdown.
- **Zero dependências externas:** utiliza apenas recursos nativos do Node.js.

---

## 🛠 Tecnologias

- **[Node.js (>= 22.0.0)](https://nodejs.org/)** — runtime principal, utilizando `fetch` e `WebSocket` nativos.
- **JavaScript** — injeção e manipulação segura do DOM (`src/dom-translator.js` e `WeakMap`).
- **Chrome DevTools Protocol (CDP)** — comunicação local com a instância do Google Antigravity.
- **JSON** — dicionários de tradução (`dictionaries/pt-BR.json` e `dictionaries/swarm-pt-BR.json`).

---

## 📋 Requisitos

- **Node.js >= 22.0.0** (com suporte nativo a `fetch` e `WebSocket`).
- **Google Antigravity** em execução com a porta CDP ativa (`DevToolsActivePort` em `127.0.0.1`).

---

## 🚀 Download e Instalação

### Opção 1: Baixar a Release 1.0 (Recomendado)

1. Acesse a página de [Releases do projeto](https://github.com/LuizAppelt/antigravity-pt-br/releases/latest) e baixe o pacote da versão **v1.0**.
2. Extraia o arquivo no diretório de sua preferência.
3. Abra o terminal na pasta extraída e execute o comando de instalação:

```bash
npm run install:plugin
