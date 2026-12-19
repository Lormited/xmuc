import assert from 'node:assert/strict';
import { readFileSync, appendFileSync } from 'node:fs';
import appConfig from '../app.config.ts';
import { versionCode } from '../src/version-updates.ts';

const expo = appConfig();
const code = versionCode(expo.version);
const tag = `v${expo.version}`;
assert.equal(expo.name, '厦课');
assert.equal(expo.android.package, 'lormited.xmuc');
assert.equal(expo.version, JSON.parse(readFileSync('package.json')).version);
assert.ok(code !== null && code === expo.android.versionCode);

const releases = JSON.parse(readFileSync(0, 'utf8')).flat();
assert.ok(!releases.some(release => release.tag_name === tag), `Release tag already exists: ${tag}`);
for (const { tag_name: previousTag, draft, prerelease } of releases) {
  if (draft !== false || prerelease !== false) continue;
  const previous = previousTag.startsWith('v') ? versionCode(previousTag.slice(1)) : null;
  assert.ok(previous !== null && code > previous, `Version must increase from ${previousTag}`);
}

appendFileSync(process.env.GITHUB_ENV, `RELEASE_TAG=${tag}\nRELEASE_VERSION_CODE=${expo.android.versionCode}\n`);
