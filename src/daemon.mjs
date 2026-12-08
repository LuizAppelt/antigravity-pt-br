#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  UPDATE_CHECK_INTERVAL_MS,
  applyUpdate,
  checkForUpdate,
} from './updater.mjs';
import {
  classifyTarget,
  collectTargetMissingStrings,
  destroyTarget,
  discoverDevToolsPort,
  getDevToolsActivePortPath,
  getDictionaryPathForKind,
  injectTarget,
  isTargetMounted,
  listTargets,
} from './cdp-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
export const PID_FILE = path.join(ROOT_DIR, '.daemon.pid');
export const POLL_INTERVAL_MS = 2500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

export async function readPidFile(pidFile = PID_FILE) {
  try {
    const raw = (await fs.readFile(pidFile, 'utf8')).trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export async function writePidFile(pid = process.pid, pidFile = PID_FILE) {
  await fs.writeFile(pidFile, `${pid}\n`, 'utf8');
}

export async function removePidFile(pidFile = PID_FILE) {
  try {
    await fs.unlink(pidFile);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      throw err;
    }
  }
}

async function loadTranslatorAndDicts(rootDir = ROOT_DIR) {
  const translatorPath = path.join(rootDir, 'src', 'dom-translator.js');
  const mainDictPath = getDictionaryPathForKind('main', rootDir);
  const swarmDictPath = getDictionaryPathForKind('swarm', rootDir);

  const [translatorSource, mainRaw, swarmRaw] = await Promise.all([
    fs.readFile(translatorPath, 'utf8'),
    fs.readFile(mainDictPath, 'utf8'),
    fs.readFile(swarmDictPath, 'utf8').catch(() => '{}'),
  ]);

  const mainDict = JSON.parse(mainRaw);
  const swarmDict = JSON.parse(swarmRaw);

  return {
    translatorSource,
    dictionaries: {
      main: mainDict,
      swarm: swarmDict,
    },
  };
}

export async function injectAllTargets({
  rootDir = ROOT_DIR,
  portFilePath = getDevToolsActivePortPath(),
  injectedState = new Map(),
} = {}) {
  const { port } = await discoverDevToolsPort(portFilePath);
  const targets = await listTargets(port);
  const { translatorSource, dictionaries } = await loadTranslatorAndDicts(rootDir);

  const activeIds = new Set();
  const results = [];

  for (const target of targets) {
    const kind = classifyTarget(target);
    if (!kind) {
      continue;
    }

    activeIds.add(target.id);
    const prev = injectedState.get(target.id);
    if (prev && prev.kind === kind && prev.url === (target.url || '')) {
      const mounted = await isTargetMounted(target);
      if (mounted) {
        continue;
      }
    }

    try {
      const injected = await injectTarget({
        target,
        translatorSource,
        dictionary: dictionaries[kind] || dictionaries.main,
        previousScriptId: prev?.scriptId || null,
      });
      if (injected) {
        injectedState.set(target.id, {
          kind: injected.kind,
          url: injected.url,
          scriptId: injected.scriptId,
        });
        results.push(injected);
      }
    } catch (err) {
      results.push({
        targetId: target.id,
        kind,
        error: err.message,
      });
    }
  }

  for (const id of injectedState.keys()) {
    if (!activeIds.has(id)) {
      injectedState.delete(id);
    }
  }

  return { port, totalTargets: targets.length, injected: results };
}

export const MISSING_STRINGS_FILE = path.join(ROOT_DIR, 'missing-strings.json');

export async function flushMissingStrings({
  port,
  rootDir = ROOT_DIR,
  missingFile = path.join(rootDir, 'missing-strings.json'),
} = {}) {
  const targets = await listTargets(port);
  const collected = new Set();
  for (const target of targets) {
    if (!classifyTarget(target)) continue;
    const items = await collectTargetMissingStrings(target);
    for (const s of items) collected.add(s);
  }
  if (collected.size === 0) return { added: 0, total: 0 };

  let existing = [];
  try {
    const prev = JSON.parse(await fs.readFile(missingFile, 'utf8'));
    if (Array.isArray(prev?.strings)) existing = prev.strings;
  } catch {
    // first run
  }
  const merged = new Set(existing);
  const before = merged.size;
  for (const s of collected) merged.add(s);
  if (merged.size === before) return { added: 0, total: merged.size };

  let version = null;
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(rootDir, 'package.json'), 'utf8'));
    version = pkg.version || null;
  } catch {}

  const payload = {
    pluginVersion: version,
    updatedAt: new Date().toISOString(),
    count: merged.size,
    strings: Array.from(merged).sort(),
  };
  await fs.writeFile(missingFile, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return { added: merged.size - before, total: merged.size };
}

export async function destroyAllTargets({
  portFilePath = getDevToolsActivePortPath(),
} = {}) {
  let port;
  try {
    ({ port } = await discoverDevToolsPort(portFilePath));
  } catch {
    return { destroyed: 0, skipped: true };
  }

  let targets = [];
  try {
    targets = await listTargets(port);
  } catch {
    return { destroyed: 0, skipped: true };
  }

  let destroyed = 0;
  for (const target of targets) {
    const kind = classifyTarget(target);
    if (!kind) {
      continue;
    }
    try {
      await destroyTarget(target);
      destroyed += 1;
    } catch {
      // best-effort cleanup
    }
  }

  return { destroyed, skipped: false };
}

export async function getStatus({
  pidFile = PID_FILE,
  portFilePath = getDevToolsActivePortPath(),
} = {}) {
  const pid = await readPidFile(pidFile);
  const running = pid !== null && isProcessAlive(pid);

  let devToolsAvailable = false;
  let port = null;
  let targetsCount = 0;
  let mainTargets = 0;
  let swarmTargets = 0;

  try {
    const discovered = await discoverDevToolsPort(portFilePath);
    port = discovered.port;
    const targets = await listTargets(port);
    devToolsAvailable = true;
    for (const target of targets) {
      const kind = classifyTarget(target);
      if (kind === 'main') {
        mainTargets += 1;
        targetsCount += 1;
      } else if (kind === 'swarm') {
        swarmTargets += 1;
        targetsCount += 1;
      }
    }
  } catch {
    devToolsAvailable = false;
  }

  return {
    running,
    pid: running ? pid : null,
    pidFile,
    devToolsPortFile: portFilePath,
    devToolsAvailable,
    port,
    targetsCount,
    mainTargets,
    swarmTargets,
  };
}

export async function stopDaemon({
  pidFile = PID_FILE,
  portFilePath = getDevToolsActivePortPath(),
} = {}) {
  const pid = await readPidFile(pidFile);
  let stoppedProcess = false;

  if (pid !== null && isProcessAlive(pid) && pid !== process.pid) {
    try {
      process.kill(pid, 'SIGTERM');
      stoppedProcess = true;
      for (let i = 0; i < 20; i += 1) {
        if (!isProcessAlive(pid)) {
          break;
        }
        await sleep(100);
      }
    } catch {
      // ignore if already exited
    }
  }

  await removePidFile(pidFile);
  const cleanup = await destroyAllTargets({ portFilePath });

  return {
    stoppedProcess,
    pid,
    destroyedTargets: cleanup.destroyed,
  };
}

async function runOnce() {
  const summary = await injectAllTargets();
  console.log(JSON.stringify({ ok: true, mode: 'once', ...summary }));
}

async function runWatch() {
  const existingPid = await readPidFile(PID_FILE);
  if (existingPid !== null && isProcessAlive(existingPid) && existingPid !== process.pid) {
    console.error(`Daemon already running (PID ${existingPid}).`);
    process.exitCode = 1;
    return;
  }

  await writePidFile(process.pid, PID_FILE);
  const injectedState = new Map();
  let shuttingDown = false;
  let timer = null;
  let updateTimer = null;

  const shutdown = async () => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (updateTimer) {
      clearTimeout(updateTimer);
      updateTimer = null;
    }
    await removePidFile(PID_FILE);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const collectMissing = process.env.AG_PTBR_COLLECT_MISSING === '1';
  let pollCount = 0;
  const poll = async () => {
    if (shuttingDown) {
      return;
    }
    try {
      const res = await injectAllTargets({ injectedState });
      pollCount += 1;
      if (collectMissing && pollCount % 240 === 1 && res?.port) {
        await flushMissingStrings({ port: res.port }).catch(() => {});
      }
    } catch {
      // Antigravity may not be running yet; retry on next tick
      injectedState.clear();
    }
    if (!shuttingDown) {
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    }
  };

  const runAutoUpdateCheck = async () => {
    if (shuttingDown || process.env.AG_PTBR_NO_AUTO_UPDATE === '1') {
      return;
    }
    try {
      const info = await checkForUpdate({ rootDir: ROOT_DIR });
      if (info.hasUpdate && info.assetUrl && info.assetName) {
        await applyUpdate({
          targetDir: ROOT_DIR,
          assetUrl: info.assetUrl,
          assetName: info.assetName,
        });
        await removePidFile(PID_FILE);
        const child = spawn(process.execPath, [path.join(ROOT_DIR, 'src', 'daemon.mjs'), '--watch'], {
          cwd: ROOT_DIR,
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
        process.exit(0);
      }
    } catch {
      // Offline or GitHub API rate-limited; retry on next interval
    }
    if (!shuttingDown) {
      updateTimer = setTimeout(runAutoUpdateCheck, UPDATE_CHECK_INTERVAL_MS);
      updateTimer.unref?.();
    }
  };

  if (process.env.AG_PTBR_NO_AUTO_UPDATE !== '1') {
    updateTimer = setTimeout(runAutoUpdateCheck, 30000);
    updateTimer.unref?.();
  }

  await poll();
}

export function parseArgs(argv = process.argv.slice(2)) {
  const flags = new Set(argv);
  if (flags.has('--stop')) return 'stop';
  if (flags.has('--status')) return 'status';
  if (flags.has('--once')) return 'once';
  return 'watch';
}

async function main() {
  const mode = parseArgs();

  if (mode === 'status') {
    const status = await getStatus();
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  if (mode === 'stop') {
    const result = await stopDaemon();
    console.log(JSON.stringify({ ok: true, mode: 'stop', ...result }));
    return;
  }

  if (mode === 'once') {
    try {
      await runOnce();
    } catch (err) {
      console.error(JSON.stringify({ ok: false, mode: 'once', error: err.message }));
      process.exitCode = 1;
    }
    return;
  }

  await runWatch();
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
