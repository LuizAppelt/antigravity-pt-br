#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getStatus, isProcessAlive, readPidFile, stopDaemon } from '../src/daemon.mjs';
import { applyUpdate, checkForUpdate } from '../src/updater.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const SOURCE_ROOT = path.resolve(__dirname, '..');
export const PLUGIN_ID = 'antigravity-pt-br';

export function getInstallPaths(homeDir = os.homedir()) {
  const configDir = path.join(homeDir, '.gemini', 'config');
  const pluginsDir = path.join(configDir, 'plugins');
  const installDir = path.join(pluginsDir, PLUGIN_ID);
  const configFile = path.join(configDir, 'config.json');
  const pidFile = path.join(installDir, '.daemon.pid');
  const daemonEntry = path.join(installDir, 'src', 'daemon.mjs');

  return {
    configDir,
    pluginsDir,
    installDir,
    configFile,
    pidFile,
    daemonEntry,
  };
}

const COPY_ENTRIES = [
  'package.json',
  'plugin.json',
  'README.md',
  'dictionaries',
  'sidecars',
  'src',
  'tools',
];

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function copyPluginFiles(sourceRoot, installDir) {
  await fs.mkdir(installDir, { recursive: true });

  for (const entry of COPY_ENTRIES) {
    const src = path.join(sourceRoot, entry);
    if (!(await pathExists(src))) {
      continue;
    }
    const dest = path.join(installDir, entry);
    await fs.cp(src, dest, {
      recursive: true,
      force: true,
      filter: (srcPath) => path.basename(srcPath) !== '.daemon.pid',
    });
  }
}

export async function syncPluginConfig(configFile, enabled) {
  await fs.mkdir(path.dirname(configFile), { recursive: true });

  let config = {};
  if (await pathExists(configFile)) {
    const raw = await fs.readFile(configFile, 'utf8');
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        config = parsed;
      }
    } catch {
      config = {};
    }
  }

  if (!config.plugins || typeof config.plugins !== 'object' || Array.isArray(config.plugins)) {
    config.plugins = {};
  }

  const current =
    config.plugins[PLUGIN_ID] && typeof config.plugins[PLUGIN_ID] === 'object'
      ? config.plugins[PLUGIN_ID]
      : {};

  config.plugins[PLUGIN_ID] = {
    ...current,
    enabled: Boolean(enabled),
  };

  await fs.writeFile(configFile, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  return config.plugins[PLUGIN_ID];
}

function startDetachedDaemon(daemonEntry, cwd) {
  const child = spawn(process.execPath, [daemonEntry, '--watch'], {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  return child.pid || null;
}

async function waitForDaemonPid(pidFile, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pid = await readPidFile(pidFile);
    if (pid !== null && isProcessAlive(pid)) {
      return pid;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return readPidFile(pidFile);
}

export async function installPlugin({
  sourceRoot = SOURCE_ROOT,
  homeDir = os.homedir(),
  startDaemon = true,
} = {}) {
  const paths = getInstallPaths(homeDir);

  if (await pathExists(paths.pidFile)) {
    await stopDaemon({ pidFile: paths.pidFile });
  }

  await copyPluginFiles(sourceRoot, paths.installDir);
  await syncPluginConfig(paths.configFile, true);

  let daemonPid = null;
  if (startDaemon && (await pathExists(paths.daemonEntry))) {
    startDetachedDaemon(paths.daemonEntry, paths.installDir);
    daemonPid = await waitForDaemonPid(paths.pidFile);
  }

  console.log('=== Antigravity PT-BR: Instalação concluída ===');
  console.log(`Plugin instalado em: ${paths.installDir}`);
  console.log(`Configuração atualizada: ${paths.configFile} (enabled: true)`);
  console.log(
    daemonPid
      ? `Daemon em segundo plano: ativo (PID ${daemonPid})`
      : 'Daemon em segundo plano: iniciado (aguardando Antigravity)',
  );
  console.log('Nota: nenhum arquivo app.asar ou banco SQLite foi modificado.');

  return { ok: true, installDir: paths.installDir, configFile: paths.configFile, daemonPid };
}

export async function uninstallPlugin({ homeDir = os.homedir() } = {}) {
  const paths = getInstallPaths(homeDir);

  const stopResult = await stopDaemon({ pidFile: paths.pidFile });
  await syncPluginConfig(paths.configFile, false);
  await fs.rm(paths.installDir, { recursive: true, force: true });

  console.log('=== Antigravity PT-BR: Desinstalação concluída ===');
  console.log(
    stopResult.stoppedProcess
      ? `Daemon encerrado (PID ${stopResult.pid})`
      : 'Daemon não estava em execução.',
  );
  console.log(`Alvos limpos via CDP: ${stopResult.destroyedTargets}`);
  console.log(`Configuração atualizada: ${paths.configFile} (enabled: false)`);
  console.log(`Diretório removido: ${paths.installDir}`);

  return { ok: true, ...stopResult };
}

export async function showStatus({ homeDir = os.homedir() } = {}) {
  const paths = getInstallPaths(homeDir);
  const installed = await pathExists(paths.installDir);

  let enabled = false;
  if (await pathExists(paths.configFile)) {
    try {
      const cfg = JSON.parse(await fs.readFile(paths.configFile, 'utf8'));
      enabled = Boolean(cfg?.plugins?.[PLUGIN_ID]?.enabled);
    } catch {
      enabled = false;
    }
  }

  const daemonStatus = await getStatus({ pidFile: paths.pidFile });

  console.log('=== Antigravity PT-BR: Status ===');
  console.log(`Instalado: ${installed ? 'sim' : 'não'} (${paths.installDir})`);
  console.log(`Habilitado em config.json: ${enabled ? 'sim' : 'não'}`);
  console.log(
    `Daemon: ${daemonStatus.running ? `ativo (PID ${daemonStatus.pid})` : 'parado'}`,
  );
  console.log(
    `DevTools CDP: ${
      daemonStatus.devToolsAvailable
        ? `disponível na porta ${daemonStatus.port} (${daemonStatus.mainTargets} principal, ${daemonStatus.swarmTargets} swarm)`
        : 'indisponível (Antigravity não detectado)'
    }`,
  );

  return { installed, enabled, daemon: daemonStatus };
}

export async function updatePlugin({ paths = getInstallPaths() } = {}) {
  const targetDir = paths.installDir;
  let info;
  try {
    info = await checkForUpdate({ rootDir: targetDir });
  } catch (err) {
    console.log(`Não foi possível verificar atualizações: ${err.message}`);
    return { updated: false, error: err.message };
  }

  if (!info.hasUpdate) {
    console.log(`Antigravity PT-BR já está atualizado (v${info.currentVersion}).`);
    return { updated: false, currentVersion: info.currentVersion };
  }

  if (!info.assetUrl || !info.assetName) {
    console.log(`Nova versão v${info.latestVersion} encontrada, mas sem pacote compatível na Release.`);
    return { updated: false, latestVersion: info.latestVersion };
  }

  console.log(`Atualizando Antigravity PT-BR de v${info.currentVersion} para v${info.latestVersion}...`);
  await stopDaemon({ pidFile: paths.pidFile }).catch(() => {});
  const res = await applyUpdate({
    targetDir,
    assetUrl: info.assetUrl,
    assetName: info.assetName,
  });
  const daemonPid = startDetachedDaemon(targetDir);
  console.log(`Atualizado para v${res.updatedVersion}! Daemon ativo (PID ${daemonPid}).`);
  return { updated: true, updatedVersion: res.updatedVersion, daemonPid };
}

function parseArgs(argv = process.argv.slice(2)) {
  const flags = new Set(argv);
  if (flags.has('--install')) return 'install';
  if (flags.has('--uninstall')) return 'uninstall';
  if (flags.has('--update')) return 'update';
  if (flags.has('--status')) return 'status';
  return 'help';
}

async function main() {
  const action = parseArgs();

  if (action === 'install') {
    await installPlugin();
    return;
  }

  if (action === 'uninstall') {
    await uninstallPlugin();
    return;
  }

  if (action === 'update') {
    await updatePlugin();
    return;
  }

  if (action === 'status') {
    await showStatus();
    return;
  }

  console.log('Uso: node tools/install.mjs [--install | --uninstall | --update | --status]');
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main().catch((err) => {
    console.error(`Erro: ${err.message}`);
    process.exit(1);
  });
}
