import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const MAIN_DICT_PATH = path.join(ROOT_DIR, 'dictionaries', 'pt-BR.json');
const SWARM_DICT_PATH = path.join(ROOT_DIR, 'dictionaries', 'swarm-pt-BR.json');

// Matches CJK Unified Ideographs, Hiragana, Katakana, Hangul, CJK Compatibility/Extensions
const CJK_REGEX = /[\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;

function assertUtf8NoBomLf(filePath) {
  const buf = fs.readFileSync(filePath);
  // Check UTF-8 BOM (EF BB BF)
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  assert.equal(hasBom, false, `${path.basename(filePath)} must not have a UTF-8 BOM`);

  const text = buf.toString('utf8');
  assert.equal(text.includes('\r'), false, `${path.basename(filePath)} must use LF line endings (no CR)`);
  return text;
}

function assertPatternsCompile(patterns, label) {
  assert.ok(Array.isArray(patterns), `${label} must be an array`);
  for (let i = 0; i < patterns.length; i += 1) {
    const entry = patterns[i];
    let source;
    let flags = '';
    let replacement;

    if (Array.isArray(entry)) {
      [source, flags = '', replacement] = entry;
    } else if (entry && typeof entry === 'object') {
      source = entry.regex;
      flags = typeof entry.flags === 'string' ? entry.flags : '';
      replacement = entry.replacement;
    } else {
      assert.fail(`${label}[${i}] must be an array or object`);
    }

    assert.equal(typeof source, 'string', `${label}[${i}] regex source must be a string`);
    assert.equal(typeof replacement, 'string', `${label}[${i}] replacement must be a string`);
    assert.equal(
      CJK_REGEX.test(replacement),
      false,
      `${label}[${i}] replacement must contain 0 CJK characters`,
    );
    assert.doesNotThrow(() => new RegExp(source, flags), `${label}[${i}] failed to compile: ${source}`);
  }
}

test('dictionaries/pt-BR.json: valid JSON, UTF-8 no BOM + LF, 0 CJK in translations, counts & regexes', () => {
  const raw = assertUtf8NoBomLf(MAIN_DICT_PATH);
  const dict = JSON.parse(raw);

  assert.equal(dict.locale, 'pt-BR');
  assert.ok(dict.exact && typeof dict.exact === 'object' && !Array.isArray(dict.exact));
  const exactKeys = Object.keys(dict.exact);
  assert.ok(
    exactKeys.length >= 4845,
    `Expected >= 4845 exact entries in pt-BR.json, got ${exactKeys.length}`,
  );

  for (const key of exactKeys) {
    assert.equal(typeof dict.exact[key], 'string', `exact[${JSON.stringify(key)}] must be a string`);
    assert.equal(CJK_REGEX.test(key), false, `exact key ${JSON.stringify(key)} must contain 0 CJK chars`);
    assert.equal(
      CJK_REGEX.test(dict.exact[key]),
      false,
      `exact[${JSON.stringify(key)}] value must contain 0 CJK chars`,
    );
  }

  assertPatternsCompile(dict.patterns, 'pt-BR.json patterns');
  assert.equal(
    dict.patterns.length,
    470,
    `Expected 470 patterns in pt-BR.json, got ${dict.patterns.length}`,
  );
});

test('dictionaries/swarm-pt-BR.json: valid JSON, UTF-8 no BOM + LF, 0 CJK, counts & regexes', () => {
  const raw = assertUtf8NoBomLf(SWARM_DICT_PATH);
  assert.equal(CJK_REGEX.test(raw), false, 'swarm-pt-BR.json must contain 0 CJK characters');
  const dict = JSON.parse(raw);

  assert.equal(dict.locale, 'pt-BR');
  assert.ok(dict.exact && typeof dict.exact === 'object' && !Array.isArray(dict.exact));
  const exactKeys = Object.keys(dict.exact);
  assert.equal(
    exactKeys.length,
    201,
    `Expected 201 exact entries in swarm-pt-BR.json, got ${exactKeys.length}`,
  );

  for (const key of exactKeys) {
    assert.equal(typeof dict.exact[key], 'string', `exact[${JSON.stringify(key)}] must be a string`);
  }

  assertPatternsCompile(dict.patterns, 'swarm-pt-BR.json patterns');
  assert.equal(
    dict.patterns.length,
    56,
    `Expected 56 patterns in swarm-pt-BR.json, got ${dict.patterns.length}`,
  );

  if (dict.optionPatterns) {
    assertPatternsCompile(dict.optionPatterns, 'swarm-pt-BR.json optionPatterns');
  }
});
