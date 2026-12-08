import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const LOOPBACK_HOST = '127.0.0.1';

/**
 * Returns the platform-specific path to Antigravity's DevToolsActivePort file.
 */
export function getDevToolsActivePortPath(env = process.env, platform = process.platform) {
  if (env.ANTIGRAVITY_DEVTOOLS_PORT_FILE) {
    return env.ANTIGRAVITY_DEVTOOLS_PORT_FILE;
  }

  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Antigravity', 'DevToolsActivePort');
  }

  if (platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }

  const xdgConfig = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'Antigravity', 'DevToolsActivePort');
}

/**
 * Verifies that a URL targets loopback 127.0.0.1 only.
 */
export function assertLoopbackUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.hostname !== LOOPBACK_HOST) {
    throw new Error(`Refusing non-loopback CDP URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'ws:') {
    throw new Error(`Unsupported CDP protocol: ${parsed.protocol}`);
  }
  return parsed;
}

/**
 * Discovers Antigravity's DevTools port and optional browser WebSocket path.
 */
export async function discoverDevToolsPort(portFilePath = getDevToolsActivePortPath()) {
  const raw = await fs.readFile(portFilePath, 'utf8');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error(`Empty DevToolsActivePort file: ${portFilePath}`);
  }

  const port = Number.parseInt(lines[0], 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port in DevToolsActivePort: ${lines[0]}`);
  }

  const browserPath = lines[1] || '';
  const httpBase = `http://${LOOPBACK_HOST}:${port}`;
  assertLoopbackUrl(httpBase);

  return {
    port,
    browserPath,
    httpBase,
    portFilePath,
  };
}

/**
 * Lists inspectable CDP targets from http://127.0.0.1:<port>/json/list.
 */
export async function listTargets(port, { timeoutMs = 3000 } = {}) {
  const url = `http://${LOOPBACK_HOST}:${port}/json/list`;
  assertLoopbackUrl(url);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`CDP /json/list failed with HTTP ${response.status}`);
    }
    const targets = await response.json();
    return Array.isArray(targets) ? targets : [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Classifies a CDP target as 'swarm', 'main', or null (ignored).
 */
export function classifyTarget(target) {
  if (!target || typeof target !== 'object') {
    return null;
  }

  if (target.type !== 'page' && target.type !== 'webview') {
    return null;
  }

  const wsUrl = target.webSocketDebuggerUrl;
  if (!wsUrl || typeof wsUrl !== 'string') {
    return null;
  }

  try {
    assertLoopbackUrl(wsUrl);
  } catch {
    return null;
  }

  const url = String(target.url || '');
  const title = String(target.title || '');

  if (
    url.startsWith('devtools://') ||
    url.startsWith('chrome-devtools://') ||
    url.startsWith('chrome-extension://')
  ) {
    return null;
  }

  if (/swarm/i.test(url) || /\bswarm\b/i.test(title)) {
    return 'swarm';
  }

  return 'main';
}

/**
 * Resolves the dictionary JSON path for a given target classification.
 */
export function getDictionaryPathForKind(kind, rootDir) {
  const filename = kind === 'swarm' ? 'swarm-pt-BR.json' : 'pt-BR.json';
  return path.join(rootDir, 'dictionaries', filename);
}

/**
 * Builds the JS expression that loads dom-translator.js and mounts it with the dictionary.
 */
export function buildInjectionExpression({ translatorSource, dictionary }) {
  const serializedDict = JSON.stringify(dictionary);
  return [
    '(function () {',
    '  try {',
    '    if (!globalThis.__agPtBrTranslator) {',
    translatorSource,
    '    }',
    `    const __dict = ${serializedDict};`,
    '    if (globalThis.__agPtBrTranslator && typeof globalThis.__agPtBrTranslator.mount === "function") {',
    '      globalThis.__agPtBrTranslator.mount({ dict: __dict });',
    '      return { ok: true, mounted: true };',
    '    }',
    '    return { ok: false, error: "translator_missing" };',
    '  } catch (err) {',
    '    return { ok: false, error: String(err && err.message ? err.message : err) };',
    '  }',
    '})();',
  ].join('\n');
}

/**
 * Builds the JS expression that cleanly destroys an active translator instance.
 */
export function buildDestroyExpression() {
  return '(function () { try { globalThis.__agPtBrTranslator?.destroy?.(); return { ok: true }; } catch (err) { return { ok: false, error: String(err) }; } })();';
}

/**
 * Minimal CDP WebSocket client using Node 22+ built-in WebSocket.
 */
export class CdpConnection {
  constructor(wsUrl, { timeoutMs = 5000 } = {}) {
    assertLoopbackUrl(wsUrl);
    this.wsUrl = wsUrl;
    this.timeoutMs = timeoutMs;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    if (typeof WebSocket !== 'function') {
      throw new Error('Global WebSocket is not available. Node.js >= 22 is required.');
    }

    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;

      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error(`CDP WebSocket connect timeout: ${this.wsUrl}`));
      }, this.timeoutMs);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });

      ws.addEventListener('error', (event) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${event?.message || 'connection failed'}`));
      });

      ws.addEventListener('message', (event) => {
        let msg;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method} error: ${msg.error.message || JSON.stringify(msg.error)}`));
          } else {
            entry.resolve(msg.result || {});
          }
        }
      });

      ws.addEventListener('close', () => {
        for (const [id, entry] of this.pending.entries()) {
          clearTimeout(entry.timer);
          entry.reject(new Error(`CDP WebSocket closed before ${entry.method} completed`));
          this.pending.delete(id);
        }
      });
    });
  }

  send(method, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP WebSocket is not open'));
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);

      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}

/**
 * Runs a callback with a connected CDP WebSocket session and closes it afterward.
 */
export async function withCdpSession(wsUrl, fn, options = {}) {
  const conn = new CdpConnection(wsUrl, options);
  await conn.connect();
  try {
    return await fn(conn);
  } finally {
    conn.close();
  }
}

/**
 * Injects the translator into a target immediately and on future document loads.
 */
export async function injectTarget({
  target,
  translatorSource,
  dictionary,
  previousScriptId = null,
  timeoutMs = 5000,
}) {
  const kind = classifyTarget(target);
  if (!kind) {
    return null;
  }

  const expression = buildInjectionExpression({ translatorSource, dictionary });

  return withCdpSession(
    target.webSocketDebuggerUrl,
    async (cdp) => {
      if (previousScriptId) {
        try {
          await cdp.send('Page.removeScriptToEvaluateOnNewDocument', {
            identifier: previousScriptId,
          });
        } catch {
          // ignore if script identifier no longer exists
        }
      }

      const added = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: expression,
      });

      const evaluated = await cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise: false,
        returnByValue: true,
      });

      return {
        targetId: target.id,
        kind,
        url: target.url || '',
        scriptId: added.identifier || null,
        result: evaluated?.result?.value ?? null,
      };
    },
    { timeoutMs },
  );
}

export async function isTargetMounted(target) {
  if (!target?.webSocketDebuggerUrl) {
    return false;
  }
  return withCdpSession(target.webSocketDebuggerUrl, async (cdp) => {
    const res = await cdp.send('Runtime.evaluate', {
      expression: 'Boolean(globalThis.__agPtBrTranslator?.getStats?.()?.mounted)',
      returnByValue: true,
      awaitPromise: false,
    });
    return Boolean(res?.result?.value);
  }).catch(() => false);
}

export async function collectTargetMissingStrings(target) {
  if (!target?.webSocketDebuggerUrl) {
    return [];
  }
  return withCdpSession(target.webSocketDebuggerUrl, async (cdp) => {
    const res = await cdp.send('Runtime.evaluate', {
      expression: 'globalThis.__agPtBrTranslator?.getMissingStrings?.() || []',
      returnByValue: true,
      awaitPromise: false,
    });
    return Array.isArray(res?.result?.value) ? res.result.value : [];
  }).catch(() => []);
}

/**
 * Destroys the translator on a target and removes any registered new-document script.
 */
export async function destroyTarget(target, { scriptId = null, timeoutMs = 5000 } = {}) {
  if (!target?.webSocketDebuggerUrl) {
    return { ok: false, skipped: true };
  }

  return withCdpSession(
    target.webSocketDebuggerUrl,
    async (cdp) => {
      if (scriptId) {
        try {
          await cdp.send('Page.removeScriptToEvaluateOnNewDocument', {
            identifier: scriptId,
          });
        } catch {
          // ignore
        }
      }

      const evaluated = await cdp.send('Runtime.evaluate', {
        expression: buildDestroyExpression(),
        awaitPromise: false,
        returnByValue: true,
      });

      return evaluated?.result?.value ?? { ok: true };
    },
    { timeoutMs },
  );
}
