import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const TRANSLATOR_PATH = path.join(ROOT_DIR, 'src', 'dom-translator.js');

const require = createRequire(import.meta.url);
const translator = require(TRANSLATOR_PATH);

class FakeTextNode {
  constructor(value, parentNode = null) {
    this.nodeType = 3;
    this.nodeValue = value;
    this.parentNode = parentNode;
  }
}

class FakeElement {
  constructor(tagName, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map(Object.entries(attrs));
    this.childNodes = [];
    this.parentNode = null;
    for (const child of children) {
      this.appendChild(child);
    }
  }

  appendChild(child) {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  matches(selectorList) {
    const selectors = selectorList.split(',').map((s) => s.trim());
    const classList = (this.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    for (const sel of selectors) {
      if (sel.startsWith('.')) {
        if (classList.includes(sel.slice(1))) return true;
      } else if (sel.startsWith('[') && sel.endsWith(']')) {
        const inner = sel.slice(1, -1);
        const eqIdx = inner.indexOf('=');
        if (eqIdx === -1) {
          if (this.hasAttribute(inner)) return true;
        } else {
          const attrName = inner.slice(0, eqIdx);
          const attrVal = inner.slice(eqIdx + 1).replace(/^"|"$/g, '');
          if (this.getAttribute(attrName) === attrVal) return true;
        }
      }
    }
    return false;
  }
}

const SAMPLE_DICT = {
  locale: 'pt-BR',
  exact: {
    Settings: 'Configurações',
    'Search posts': 'Buscar publicações',
    'Close preview': 'Fechar visualização',
    'Open coordinator chat': 'Abrir chat do coordenador',
  },
  patterns: [
    { regex: '^(\\d+) of (\\d+) tasks done$', replacement: '$1 de $2 tarefas concluídas' },
    ['^Exporting (\\d+)%$', '', 'Exportando $1%'],
  ],
  optionPatterns: [
    { regex: '^From ([^\\n]+)$', replacement: 'De $1' },
  ],
};

test('src/dom-translator.js: 0 innerHTML usage and exports mount/destroy/getStats', () => {
  const source = fs.readFileSync(TRANSLATOR_PATH, 'utf8');
  assert.equal(source.includes('innerHTML'), false, 'dom-translator.js must not use innerHTML');
  assert.equal(typeof translator.mount, 'function');
  assert.equal(typeof translator.destroy, 'function');
  assert.equal(typeof translator.getStats, 'function');
});

test('src/dom-translator.js: exact, regex pattern, optionPattern, and attribute translation', () => {
  const exactText = new FakeTextNode('  Settings  ');
  const patternText = new FakeTextNode('3 of 5 tasks done');
  const arrayPatternText = new FakeTextNode('Exporting 42%');
  const optionText = new FakeTextNode('From coordinator');

  const btn = new FakeElement(
    'button',
    {
      title: 'Close preview',
      'aria-label': 'Open coordinator chat',
      placeholder: 'Search posts',
    },
    [exactText],
  );
  const statusSpan = new FakeElement('span', {}, [patternText]);
  const progressSpan = new FakeElement('span', {}, [arrayPatternText]);
  const optionEl = new FakeElement('option', {}, [optionText]);
  const root = new FakeElement('div', {}, [btn, statusSpan, progressSpan, optionEl]);

  try {
    const stats = translator.mount({ root, dict: SAMPLE_DICT, mode: 'swarm' });
    assert.equal(stats.mounted, true);
    assert.equal(stats.mode, 'swarm');
    assert.equal(stats.locale, 'pt-BR');

    assert.equal(exactText.nodeValue, '  Configurações  ');
    assert.equal(patternText.nodeValue, '3 de 5 tarefas concluídas');
    assert.equal(arrayPatternText.nodeValue, 'Exportando 42%');
    assert.equal(optionText.nodeValue, 'De coordinator');

    assert.equal(btn.getAttribute('title'), 'Fechar visualização');
    assert.equal(btn.getAttribute('aria-label'), 'Abrir chat do coordenador');
    assert.equal(btn.getAttribute('placeholder'), 'Buscar publicações');
  } finally {
    translator.destroy();
  }
});

test('src/dom-translator.js: skips code, pre, input, textarea, and contenteditable="true"', () => {
  const codeText = new FakeTextNode('Settings');
  const preText = new FakeTextNode('Settings');
  const inputText = new FakeTextNode('Settings');
  const textareaText = new FakeTextNode('Settings');
  const editableText = new FakeTextNode('Settings');
  const normalText = new FakeTextNode('Settings');

  const codeEl = new FakeElement('code', {}, [codeText]);
  const preEl = new FakeElement('pre', {}, [preText]);
  const inputEl = new FakeElement('input', { placeholder: 'Search posts' }, [inputText]);
  const textareaEl = new FakeElement('textarea', { placeholder: 'Search posts' }, [textareaText]);
  const editableEl = new FakeElement('div', { contenteditable: 'true', title: 'Close preview' }, [
    editableText,
  ]);
  const normalEl = new FakeElement('p', {}, [normalText]);

  const root = new FakeElement('div', {}, [
    codeEl,
    preEl,
    inputEl,
    textareaEl,
    editableEl,
    normalEl,
  ]);

  try {
    translator.mount({ root, dict: SAMPLE_DICT });

    assert.equal(codeText.nodeValue, 'Settings');
    assert.equal(preText.nodeValue, 'Settings');
    assert.equal(inputText.nodeValue, 'Settings');
    assert.equal(inputEl.getAttribute('placeholder'), 'Search posts');
    assert.equal(textareaText.nodeValue, 'Settings');
    assert.equal(textareaEl.getAttribute('placeholder'), 'Search posts');
    assert.equal(editableText.nodeValue, 'Settings');
    assert.equal(editableEl.getAttribute('title'), 'Close preview');

    // Non-skipped element is still translated
    assert.equal(normalText.nodeValue, 'Configurações');
  } finally {
    translator.destroy();
  }
});

test('src/dom-translator.js: lossless destroy() restores original text and attributes', () => {
  const textNode = new FakeTextNode('Settings');
  const patternNode = new FakeTextNode('2 of 10 tasks done');
  const el = new FakeElement(
    'button',
    {
      title: 'Close preview',
      'aria-label': 'Open coordinator chat',
      placeholder: 'Search posts',
    },
    [textNode, patternNode],
  );
  const root = new FakeElement('div', {}, [el]);

  translator.mount({ root, dict: SAMPLE_DICT });
  assert.equal(textNode.nodeValue, 'Configurações');
  assert.equal(patternNode.nodeValue, '2 de 10 tarefas concluídas');
  assert.equal(el.getAttribute('title'), 'Fechar visualização');
  assert.equal(el.getAttribute('aria-label'), 'Abrir chat do coordenador');
  assert.equal(el.getAttribute('placeholder'), 'Buscar publicações');

  const afterDestroy = translator.destroy();
  assert.equal(afterDestroy.mounted, false);
  assert.equal(afterDestroy.translatedTextNodes, 0);
  assert.equal(afterDestroy.translatedAttributes, 0);

  assert.equal(textNode.nodeValue, 'Settings');
  assert.equal(patternNode.nodeValue, '2 of 10 tasks done');
  assert.equal(el.getAttribute('title'), 'Close preview');
  assert.equal(el.getAttribute('aria-label'), 'Open coordinator chat');
  assert.equal(el.getAttribute('placeholder'), 'Search posts');
});
