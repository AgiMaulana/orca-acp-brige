import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const manifest = JSON.parse(fs.readFileSync('orca-plugin.json', 'utf8'));
assert.match(manifest.version, /^\d+\.\d+\.\d+$/, 'Expected a stable X.Y.Z version');
if (process.argv[2]) {
  assert.equal(process.argv[2], `v${manifest.version}`, 'Release tag must match manifest version');
}
const entries = [
  manifest.main,
  ...(manifest.icon ? [manifest.icon] : []),
  ...(manifest.cover?.path ? [manifest.cover.path] : []),
  ...(manifest.screenshots ?? []).map(shot => shot.path),
];
for (const file of entries) {
  assert.equal(typeof file, 'string', 'Missing plugin entry path');
  assert(!path.isAbsolute(file) && !file.split(/[\\/]/).includes('..'), `Invalid entry: ${file}`);
  assert(fs.statSync(file).isFile(), `Missing entry: ${file}`);
}
// Orca limits each declared image artifact to 1 MiB.
const images = [
  ...(manifest.icon ? [manifest.icon] : []),
  ...(manifest.cover?.path ? [manifest.cover.path] : []),
  ...(manifest.screenshots ?? []).map(shot => shot.path),
];
for (const file of images) {
  assert(fs.statSync(file).size <= 1_048_576, `Image exceeds Orca's 1 MiB limit: ${file}`);
}
// PNG screenshots must meet Orca's minimum dimensions.
for (const shot of manifest.screenshots ?? []) {
  if (!shot.path.toLowerCase().endsWith('.png')) continue;
  const png = fs.readFileSync(shot.path);
  assert(png.length >= 24 && png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    `Invalid PNG screenshot: ${shot.path}`);
  assert(png.readUInt32BE(16) >= 1280 && png.readUInt32BE(20) >= 800,
    `Screenshot must be at least 1280×800: ${shot.path}`);
}
for (const dir of ['.', 'scripts']) {
  for (const file of fs.readdirSync(dir)) {
    if (!/\.(mjs|js)$/.test(file)) continue;
    const result = spawnSync(process.execPath, ['--check', path.join(dir, file)], { stdio: 'inherit' });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, `Syntax check failed: ${dir}/${file}`);
  }
}
const server = fs.readFileSync('server.mjs', 'utf8');
assert(server.includes(`version: '${manifest.version}'`), 'ACP server version must match manifest');
console.log(`Release checks passed for ${manifest.id} ${manifest.version}`);
