import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkForUpdate,
  isNewerVersion,
  parseSemver,
  selectReleaseAsset,
} from '../src/updater.mjs';

test('updater: parseSemver and isNewerVersion compare versions accurately', () => {
  assert.deepEqual(parseSemver('v1.2.3'), [1, 2, 3]);
  assert.deepEqual(parseSemver('1.0.0'), [1, 0, 0]);
  assert.equal(parseSemver('invalid'), null);

  assert.equal(isNewerVersion('v1.0.1', '1.0.0'), true);
  assert.equal(isNewerVersion('v1.1.0', '1.0.9'), true);
  assert.equal(isNewerVersion('v2.0.0', '1.9.9'), true);
  assert.equal(isNewerVersion('v1.0.0', '1.0.0'), false);
  assert.equal(isNewerVersion('v0.9.9', '1.0.0'), false);
});

test('updater: selectReleaseAsset matches platform bundle', () => {
  const assets = [
    { name: 'antigravity-pt-br-v1.0.1-win-x64.zip', browser_download_url: 'https://github.com/a/win.zip' },
    { name: 'antigravity-pt-br-v1.0.1-linux-x64.tar.gz', browser_download_url: 'https://github.com/a/linux.tar.gz' },
    { name: 'antigravity-pt-br-v1.0.1-macos-universal.tar.gz', browser_download_url: 'https://github.com/a/mac.tar.gz' },
  ];
  assert.equal(selectReleaseAsset(assets, 'win32').name, 'antigravity-pt-br-v1.0.1-win-x64.zip');
  assert.equal(selectReleaseAsset(assets, 'linux').name, 'antigravity-pt-br-v1.0.1-linux-x64.tar.gz');
  assert.equal(selectReleaseAsset(assets, 'darwin').name, 'antigravity-pt-br-v1.0.1-macos-universal.tar.gz');
});

test('updater: checkForUpdate detects newer release via GitHub Releases API', async () => {
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        tag_name: 'v1.1.0',
        assets: [
          {
            name: 'antigravity-pt-br-v1.1.0-win-x64.zip',
            browser_download_url: 'https://github.com/LuizAppelt/antigravity-pt-br/releases/download/v1.1.0/antigravity-pt-br-v1.1.0-win-x64.zip',
          },
        ],
      };
    },
  });

  const info = await checkForUpdate({
    currentVersion: '1.0.0',
    platform: 'win32',
    fetchImpl: fakeFetch,
  });
  assert.equal(info.hasUpdate, true);
  assert.equal(info.latestVersion, '1.1.0');
  assert.equal(info.assetName, 'antigravity-pt-br-v1.1.0-win-x64.zip');
});
