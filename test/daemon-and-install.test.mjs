import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import * as cdpClient from '../src/cdp-client.mjs';
import * as daemon from '../src/daemon.mjs';
import * as installer from '../tools/install.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

test('module exports: cdp-client, daemon, and install expose expected API', () => {
  assert.equal(cdpClient.LOOPBACK_HOST, '127.0.0.1');
  assert.equal(typeof cdpClient.getDevToolsActivePortPath, 'function');
  assert.equal(typeof cdpClient.assertLoopbackUrl, 'function');
  assert.equal(typeof cdpClient.discoverDevToolsPort, 'function');
  assert.equal(typeof cdpClient.listTargets, 'function');
  assert.equal(typeof cdpClient.classifyTarget, 'function');
  assert.equal(typeof cdpClient.getDictionaryPathForKind, 'function');
  assert.equal(typeof cdpClient.buildInjectionExpression, 'function');
  assert.equal(typeof cdpClient.buildDestroyExpression, 'function');
  assert.equal(typeof cdpClient.CdpConnection, 'function');
  assert.equal(typeof cdpClient.injectTarget, 'function');
  assert.equal(typeof cdpClient.destroyTarget, 'function');

  assert.equal(typeof daemon.parseArgs, 'function');
  assert.equal(typeof daemon.getStatus, 'function');
  assert.equal(typeof daemon.stopDaemon, 'function');
  assert.equal(typeof daemon.injectAllTargets, 'function');
  assert.equal(typeof daemon.destroyAllTargets, 'function');

  assert.equal(installer.PLUGIN_ID, 'antigravity-pt-br');
  assert.equal(typeof installer.getInstallPaths, 'function');
  assert.equal(typeof installer.syncPluginConfig, 'function');
  assert.equal(typeof installer.installPlugin, 'function');
  assert.equal(typeof installer.uninstallPlugin, 'function');
  assert.equal(typeof installer.showStatus, 'function');
});

test('cdp-client: loopback-only guard accepts 127.0.0.1 and rejects external hosts/protocols', () => {
  const httpUrl = cdpClient.assertLoopbackUrl('http://127.0.0.1:9222/json/list');
  assert.equal(httpUrl.hostname, '127.0.0.1');

  const wsUrl = cdpClient.assertLoopbackUrl('ws://127.0.0.1:9222/devtools/page/1');
  assert.equal(wsUrl.hostname, '127.0.0.1');

  assert.throws(() => cdpClient.assertLoopbackUrl('http://192.168.1.10:9222/json/list'), /non-loopback/i);
  assert.throws(() => cdpClient.assertLoopbackUrl('ws://example.com:9222/devtools/page/1'), /non-loopback/i);
  assert.throws(() => cdpClient.assertLoopbackUrl('http://localhost:9222/json/list'), /non-loopback/i);
  assert.throws(() => cdpClient.assertLoopbackUrl('https://127.0.0.1:9222/json/list'), /Unsupported CDP protocol/i);
  assert.throws(() => new cdpClient.CdpConnection('ws://10.0.0.1:9222/devtools/page/1'), /non-loopback/i);
});

test('cdp-client: target classification distinguishes main vs swarm and ignores non-eligible targets', () => {
  assert.equal(
    cdpClient.classifyTarget({
      type: 'page',
      title: 'Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1',
    }),
    'main',
  );

  assert.equal(
    cdpClient.classifyTarget({
      type: 'webview',
      title: 'Swarm Board',
      url: 'http://127.0.0.1:4567/index.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/2',
    }),
    'swarm',
  );

  assert.equal(
    cdpClient.classifyTarget({
      type: 'page',
      title: 'Agent View',
      url: 'http://127.0.0.1:4567/swarm/board',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/3',
    }),
    'swarm',
  );

  // Ignored targets
  assert.equal(
    cdpClient.classifyTarget({
      type: 'background_page',
      title: 'Background',
      url: 'http://127.0.0.1:9222/bg',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/4',
    }),
    null,
  );

  assert.equal(
    cdpClient.classifyTarget({
      type: 'page',
      title: 'DevTools',
      url: 'devtools://devtools/bundled/inspector.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/5',
    }),
    null,
  );

  assert.equal(
    cdpClient.classifyTarget({
      type: 'page',
      title: 'Remote',
      url: 'http://example.com',
      webSocketDebuggerUrl: 'ws://192.168.0.5:9222/devtools/page/6',
    }),
    null,
  );
});

test('daemon: parseArgs and --status CLI smoke check', async () => {
  assert.equal(daemon.parseArgs(['--status']), 'status');
  assert.equal(daemon.parseArgs(['--stop']), 'stop');
  assert.equal(daemon.parseArgs(['--once']), 'once');
  assert.equal(daemon.parseArgs(['--watch']), 'watch');
  assert.equal(daemon.parseArgs([]), 'watch');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-ptbr-test-'));
  try {
    const fakePortFile = path.join(tmpDir, 'nonexistent-DevToolsActivePort');
    const { stdout } = await execFileAsync(
      process.execPath,
      [path.join(ROOT_DIR, 'src', 'daemon.mjs'), '--status'],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, ANTIGRAVITY_DEVTOOLS_PORT_FILE: fakePortFile },
      },
    );
    const parsed = JSON.parse(stdout);
    assert.equal(typeof parsed.running, 'boolean');
    assert.equal(parsed.devToolsAvailable, false);
    assert.equal(parsed.targetsCount, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('tools/install.mjs: --status CLI smoke check and syncPluginConfig', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-ptbr-install-test-'));
  try {
    const configFile = path.join(tmpDir, '.gemini', 'config', 'config.json');
    const enabledEntry = await installer.syncPluginConfig(configFile, true);
    assert.equal(enabledEntry.enabled, true);

    const disabledEntry = await installer.syncPluginConfig(configFile, false);
    assert.equal(disabledEntry.enabled, false);

    const fakePortFile = path.join(tmpDir, 'nonexistent-DevToolsActivePort');
    const { stdout } = await execFileAsync(
      process.execPath,
      [path.join(ROOT_DIR, 'tools', 'install.mjs'), '--status'],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, ANTIGRAVITY_DEVTOOLS_PORT_FILE: fakePortFile },
      },
    );
    assert.match(stdout, /Antigravity PT-BR: Status/);
    assert.match(stdout, /DevTools CDP:/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
