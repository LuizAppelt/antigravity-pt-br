import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_REPO = 'LuizAppelt/antigravity-pt-br';
export const UPDATE_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const SYNC_ENTRIES = ['src', 'sidecars', 'dictionaries', 'tools', 'package.json', 'plugin.json', 'README.md', 'LICENSE'];

export function parseSemver(raw) {
  const m = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isNewerVersion(remoteVersion, localVersion) {
  const r = parseSemver(remoteVersion);
  const l = parseSemver(localVersion);
  if (!r || !l) return false;
  for (let i = 0; i < 3; i += 1) {
    if (r[i] > l[i]) return true;
    if (r[i] < l[i]) return false;
  }
  return false;
}

export function selectReleaseAsset(assets, platform = process.platform) {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const want =
    platform === 'win32'
      ? 'win-x64.zip'
      : platform === 'darwin'
        ? 'macos-universal.tar.gz'
        : 'linux-x64.tar.gz';
  return (
    assets.find((a) => typeof a?.name === 'string' && a.name.endsWith(want)) ||
    assets.find((a) => typeof a?.name === 'string' && /\.(zip|tar\.gz)$/i.test(a.name)) ||
    null
  );
}

export async function readLocalVersion(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
  return String(pkg.version || '0.0.0');
}

export async function checkForUpdate({
  repo = DEFAULT_REPO,
  currentVersion,
  rootDir,
  platform = process.platform,
  fetchImpl = globalThis.fetch,
} = {}) {
  const localVersion = currentVersion || (rootDir ? await readLocalVersion(rootDir) : '0.0.0');
  const url = `https://api.github.com/repos/${repo}/releases/latest`;
  const res = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'antigravity-pt-br-updater',
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub Releases API returned HTTP ${res.status}`);
  }
  const release = await res.json();
  const tagName = String(release?.tag_name || '').trim();
  const latestVersion = tagName.replace(/^v/i, '');
  const hasUpdate = isNewerVersion(latestVersion, localVersion);
  const asset = selectReleaseAsset(release?.assets, platform);

  return {
    hasUpdate,
    currentVersion: localVersion,
    latestVersion,
    tagName,
    assetName: asset?.name || null,
    assetUrl: asset?.browser_download_url || null,
  };
}

export async function applyUpdate({
  targetDir,
  assetUrl,
  assetName,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!targetDir) throw new Error('targetDir is required');
  if (!assetUrl || !assetName) throw new Error('Release asset URL and name are required');
  if (!/^https:\/\/github\.com\/|^https:\/\/objects\.githubusercontent\.com\//i.test(assetUrl)) {
    throw new Error(`Untrusted download URL: ${assetUrl}`);
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'antigravity-pt-br-upd-'));
  try {
    const archivePath = path.join(tmpDir, path.basename(assetName));
    const extractDir = path.join(tmpDir, 'extracted');
    await fs.mkdir(extractDir, { recursive: true });

    const res = await fetchImpl(assetUrl, {
      headers: { 'User-Agent': 'antigravity-pt-br-updater' },
    });
    if (!res.ok) {
      throw new Error(`Failed to download update asset (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    await fs.writeFile(archivePath, buf);

    const tarArgs = assetName.endsWith('.tar.gz')
      ? ['-xzf', archivePath, '-C', extractDir]
      : ['-xf', archivePath, '-C', extractDir];
    await execFileAsync('tar', tarArgs, { windowsHide: true });

    const nestedDir = path.join(extractDir, 'antigravity-pt-br');
    let sourceRoot = extractDir;
    try {
      const stat = await fs.stat(nestedDir);
      if (stat.isDirectory()) sourceRoot = nestedDir;
    } catch {
      // flat archive
    }

    await fs.mkdir(targetDir, { recursive: true });
    for (const entry of SYNC_ENTRIES) {
      const src = path.join(sourceRoot, entry);
      const dst = path.join(targetDir, entry);
      try {
        await fs.access(src);
      } catch {
        continue;
      }
      await fs.cp(src, dst, { recursive: true, force: true });
    }

    const updatedVersion = await readLocalVersion(targetDir);
    return { ok: true, updatedVersion, targetDir };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
