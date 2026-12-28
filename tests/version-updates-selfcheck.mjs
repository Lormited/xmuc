import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { ES2022, transpileSource } from './test-module.mjs';
import { checkLatestRelease, createVersionUpdateChecks, createVersionPresses, releaseAssetName, releaseAssetUrl, repository, versionCode } from '../src/version-updates.ts';

const assetFor = version => ({ name: `xmuc-v${version}-android.apk`, browser_download_url: `https://github.com/Lormited/xmuc/releases/download/v${version}/xmuc-v${version}-android.apk` });
const latest = { tag_name: 'v0.10.0', draft: false, prerelease: false, body: '## 本次更新\n- 更新内容\n- 修复问题', assets: [assetFor('0.10.0')] };
const packageVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
const { default: appConfig } = await import('../app.config.ts');
const configFor = () => appConfig();
process.env.XMUC_VARIANT = 'dev';
const devConfig = configFor();
process.env.XMUC_VARIANT = 'release';
const releaseConfig = configFor();
assert.equal(devConfig.version, packageVersion);
assert.equal(devConfig.android.versionCode, versionCode(packageVersion));
assert.equal(devConfig.name, '厦课 Dev');
assert.equal(devConfig.android.package, 'lormited.xmuc.dev');
assert.equal(devConfig.android.blockedPermissions, undefined);
assert.equal(releaseConfig.name, '厦课');
assert.equal(releaseConfig.android.package, 'lormited.xmuc');
assert.equal(releaseConfig.version, packageVersion);
assert.equal(releaseConfig.android.versionCode, versionCode(packageVersion));
assert.deepEqual(releaseConfig.android.blockedPermissions, [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
]);
assert.equal(releaseAssetName('1.0.0'), 'xmuc-v1.0.0-android.apk');
assert.equal(releaseAssetName('0.10.0'), 'xmuc-v0.10.0-android.apk');
assert.equal(releaseAssetUrl('0.10.0'), 'https://github.com/Lormited/xmuc/releases/download/v0.10.0/xmuc-v0.10.0-android.apk');
const nativeSource = readFileSync(new URL('../modules/version-update/android/src/main/java/expo/modules/versionupdate/VersionUpdateModule.kt', import.meta.url), 'utf8');
assert.ok(nativeSource.includes('xmuc-v\\\\1-android\\\\.apk'));
assert.match(nativeSource, /xmuc-v\$version-android\.apk/);
assert.doesNotMatch(nativeSource, /xmuc-v1\.apk/);
const nativeReleaseUrl = new RegExp('^' + JSON.parse(nativeSource.match(/private val releaseUrl = Regex\((".+")\)/)[1]) + '$');
const legacyNormalization = nativeSource.match(/val version = releaseVersion\(url\.replaceFirst\(legacyReleasePrefix, (".+")\)\) \?: continue/);
const legacyPrefix = legacyNormalization && new RegExp(JSON.parse(nativeSource.match(/private val legacyReleasePrefix = Regex\((".+")\)/)[1]));
const existingVersion = url => nativeReleaseUrl.exec(legacyPrefix ? url.replace(legacyPrefix, JSON.parse(legacyNormalization[1])) : url)?.[1] ?? null;
const oldUrl = url => url.replace('/xmuc/', '/xmu-commute/');
for (const version of ['0.9.99', '0.10.0', '0.11.0']) {
  const url = assetFor(version).browser_download_url;
  assert.equal(existingVersion(url), version);
  assert.equal(existingVersion(oldUrl(url)), version, 'existing tasks from the former repository use the same release version');
  assert.equal(nativeReleaseUrl.test(oldUrl(url)), false, 'new downloads reject former repository URLs');
}
assert.match(nativeSource, /val version = requireNotNull\(releaseVersion\(url\)\)/);
assert.ok(nativeReleaseUrl.test(assetFor('0.10.0').browser_download_url));
for (const invalidUrl of [
  assetFor('0.10.0').browser_download_url.replace('github.com', 'example.com'),
  assetFor('0.10.0').browser_download_url.replace('v0.10.0-android.apk', 'v0.11.0-android.apk'),
  assetFor('0.10.0').browser_download_url.replace('-android.apk', '-android-dev.apk'),
  assetFor('0.10.0').browser_download_url.replace('/v0.10.0/', '/v0.10.0-beta/'),
  assetFor('0.10.0').browser_download_url + '?unexpected=1',
]) {
  for (const url of [invalidUrl, oldUrl(invalidUrl)]) {
    assert.equal(nativeReleaseUrl.test(url), false);
    assert.equal(existingVersion(url), null);
  }
}
const response = data => async (url, options) => {
  assert.equal(url, 'https://api.github.com/repos/Lormited/xmuc/releases/latest');
  assert.equal(options.headers.Accept, 'application/vnd.github+json');
  return new Response(JSON.stringify(data), { status: 200 });
};

assert.equal(versionCode('0.10.0'), 10000);
assert.equal(versionCode('0.9.99'), 9099);
assert.equal(versionCode('1.0.0'), 1000000);
assert.equal(versionCode('2.0.0'), 2000000);
for (const invalid of ['0.1', 'v0.1.0', '0.1.0-beta', '0.1000.0', '01.0.0', '2100.0.1']) assert.equal(versionCode(invalid), null);
assert.deepEqual(await checkLatestRelease('0.9.99', response(latest)), {
  version: '0.10.0', body: latest.body,
});
assert.equal((await checkLatestRelease('0.9.99', response({ ...latest, body: null }))).body, '');
assert.equal(await checkLatestRelease('0.10.0', response(latest)), null);
assert.equal(await checkLatestRelease('1.0.0', response(latest)), null);
for (const invalid of [{ ...latest, draft: true }, { ...latest, prerelease: true }, { ...latest, tag_name: 'v0.10.0-beta' }, { ...latest, assets: [] }, { ...latest, assets: [{ name: 'xmuc-v1.apk' }] }, { ...latest, assets: [assetFor('0.11.0')] }]) {
  await assert.rejects(checkLatestRelease('0.1.0', response(invalid)));
}
for (const asset of [
  { ...assetFor('0.10.0'), name: 'xmuc-v0.10.0-android-dev.apk' },
  { ...assetFor('0.10.0'), browser_download_url: assetFor('0.10.0').browser_download_url.replace('/xmuc/', '/xmu-commute/') },
  { ...assetFor('0.10.0'), browser_download_url: assetFor('0.11.0').browser_download_url },
  { ...assetFor('0.10.0'), browser_download_url: assetFor('0.10.0').browser_download_url + '?unexpected=1' },
]) {
  await assert.rejects(checkLatestRelease('0.1.0', response({ ...latest, assets: [asset] })), /Invalid formal release/);
}
await assert.rejects(checkLatestRelease('0.1.0', async () => new Response(null, { status: 403 })));
assert.equal(await checkLatestRelease('0.1.0', async () => new Response(null, { status: 404 })), null);
await assert.rejects(checkLatestRelease('invalid', response(latest)));
for (const enabled of [true, false]) {
  const calls = [];
  let scans = 0;
  const checks = createVersionUpdateChecks(() => checkLatestRelease('0.9.99', response(latest)), (release, manual) => {
    calls.push(manual);
    assert.equal(release.version, '0.10.0');
  }, () => assert.fail('unexpected failure'), async () => { scans++; });
  await checks.startup(enabled);
  await checks.startup(true);
  assert.deepEqual(calls, enabled ? [false] : []);
  assert.equal(scans, enabled ? 0 : 1);
  await checks.manual();
  assert.deepEqual(calls, enabled ? [false, true] : [true]);
}
for (const outcome of ['up-to-date', 'update', 'failure']) {
  let resolveRequest;
  let requests = 0;
  const reports = [];
  const request = () => {
    requests++;
    return new Promise(resolve => { resolveRequest = resolve; });
  };
  const checks = createVersionUpdateChecks(
    () => checkLatestRelease('0.10.0', request),
    (release, manual) => reports.push([release?.version ?? null, manual]),
    manual => reports.push(['failure', manual]),
    async () => {},
  );
  const startup = checks.startup(true);
  let completed = false;
  const manual = checks.manual().then(() => { completed = true; });
  const anotherManual = checks.manual();
  await Promise.resolve();
  assert.equal(completed, false, 'manual check must wait for the ongoing startup request');
  assert.equal(requests, 1);
  resolveRequest(outcome === 'failure' ? new Response(null, { status: 503 }) : new Response(JSON.stringify((outcome === 'update' ? { ...latest, tag_name: 'v0.11.0', assets: [assetFor('0.11.0')] } : latest))));
  await Promise.all([startup, manual, anotherManual]);
  assert.deepEqual(reports, [[outcome === 'failure' ? 'failure' : outcome === 'update' ? '0.11.0' : null, true]]);
}
{
  const reports = [];
  let finish;
  const checks = createVersionUpdateChecks(() => new Promise(resolve => { finish = resolve; }),
    (release, manual) => reports.push([release, manual]), manual => reports.push(['failure', manual]),
    async () => {});
  const startup = checks.startup(true);
  checks.discardPendingReport();
  const manual = checks.manual();
  finish('release');
  await Promise.all([startup, manual]);
  assert.deepEqual(reports, [['release', true]], 'a later real manual check can reuse the pending request');
}
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const presses = createVersionPresses();
  let manualPresses = 0, unlocks = 0;
  const press = () => presses.press(() => manualPresses++, () => unlocks++);
  press();
  assert.equal(manualPresses, 0);
  mock.timers.tick(500);
  assert.equal(manualPresses, 1);
  for (let index = 0; index < 8; index++) {
    press();
    mock.timers.tick(100);
  }
  assert.equal(unlocks, 1);
  mock.timers.tick(500);
  assert.equal(manualPresses, 1);
  press(); presses.cancel(); mock.timers.tick(500);
  assert.equal(manualPresses, 1);

  let signal;
  let requests = 0;
  const reports = [];
  const request = async (url, options) => {
    signal = options.signal;
    if (++requests === 1) return new Promise(() => {});
    return response(latest)(url, options);
  };
  const checks = createVersionUpdateChecks(
    () => checkLatestRelease('0.10.0', request),
    (release, manual) => reports.push([release, manual]),
    manual => reports.push(['failure', manual]),
    async () => {},
  );
  const startup = checks.startup(true);
  const manual = checks.manual();
  mock.timers.tick(15_000);
  await Promise.all([startup, manual]);
  assert.equal(signal.aborted, true);
  assert.deepEqual(reports, [['failure', true]]);
  await checks.manual();
  assert.equal(requests, 2);
  assert.deepEqual(reports, [['failure', true], [null, true]]);

  const stalledBody = checkLatestRelease('0.10.0', async () => ({ ok: true, json: () => new Promise(() => {}) }));
  const rejected = assert.rejects(stalledBody, /timed out/);
  await Promise.resolve();
  mock.timers.tick(15_000);
  await rejected;
} finally {
  mock.timers.reset();
}
function updateView(check = installed => checkLatestRelease(installed, response(latest)), variant = 'release', installedVersion = '0.9.99') {
  const alerts = [], nativeToasts = [], navigations = [], automaticChanges = [], links = [];
  const providerHooks = [], sheetHooks = [];
  const data = { ready: true, autoCheckUpdates: true, developerModeUnlocked: false, developerMode: false };
  let saveFails = false;
  let context, hooks, cursor, task = null, checks = 0, downloads = 0, installs = 0, unlocks = 0, feedback = 0, reads = 0;
  const appStateListeners = new Set();
  const appState = { currentState: 'active', addEventListener(_event, listener) { appStateListeners.add(listener); return { remove: () => appStateListeners.delete(listener) }; } };
  const native = {
    currentDownload: async () => { reads++; return task && { ...task }; },
    download: async (...args) => {
      assert.deepEqual(args, [assetFor('0.10.0').browser_download_url]);
      const version = '0.10.0';
      downloads++;
      task = { version, status: 'downloading', progress: 15 };
      return { ...task };
    },
    install: async () => { installs++; assert.equal(task.status, 'downloaded'); },
  };
  const react = {
    createContext: () => ({ Provider: 'UpdateContext' }),
    useContext: () => context,
    useState(initial) {
      const index = cursor++;
      if (!hooks[index]) {
        const slot = { value: typeof initial === 'function' ? initial() : initial };
        slot.set = next => { slot.value = typeof next === 'function' ? next(slot.value) : next; };
        hooks[index] = slot;
      }
      return [hooks[index].value, hooks[index].set];
    },
    useEffect(effect, deps) {
      const index = cursor++;
      const slot = hooks[index];
      if (!slot || deps.some((value, i) => !Object.is(value, slot.deps[i]))) {
        slot?.cleanup?.();
        hooks[index] = { deps, cleanup: effect() };
      }
    },
  };
  const modules = {
    react,
    'react/jsx-runtime': { Fragment, jsx, jsxs },
    'react-native': {
      Platform: { OS: 'android' }, AppState: appState,
      Switch: 'Switch', Text: 'Text', View: 'View',
      Linking: { openURL: async url => { links.push(url); } },
      Alert: { alert: (...args) => alerts.push(args) },
      ToastAndroid: { SHORT: 0, show: (...args) => nativeToasts.push(args) },
    },
    'expo-constants': { __esModule: true, default: { expoConfig: { ...(variant === 'dev' ? devConfig : releaseConfig), version: installedVersion } } },
    'expo': { requireOptionalNativeModule: () => native },
    'expo-router': { useRootNavigationState: () => ({ key: 'root' }), router: { navigate: path => navigations.push(path) } },
    './version-updates': { repository, releaseAssetUrl, createVersionPresses, createVersionUpdateChecks, checkLatestRelease: installed => { checks++; return check(installed); } },
    './ui': { AppIcon: 'AppIcon', SettingRow: 'SettingRow', DetailScreen: 'DetailScreen', RowGroup: 'RowGroup', SheetScreen: 'SheetScreen', Button: 'Button', Note: 'Note', c: {}, s: {} },
    './haptics': { withLightFeedback: action => value => { feedback++; action(value); } },
  };
  const exports = {};
  modules['./system-toast'] = {};
  runInNewContext(transpileSource('../src/system-toast.ts', ES2022), { exports: modules['./system-toast'], require: name => modules[name] });
  const source = transpileSource('../src/version-update-view.tsx', ES2022);
  runInNewContext(source, { exports, require: name => modules[name], alert: message => alerts.push([message]), setTimeout, clearTimeout });
  const about = {};
  const setSettings = async patch => {
    if (saveFails) return false;
    if ('autoCheckUpdates' in patch) automaticChanges.push(patch.autoCheckUpdates);
    if (patch.developerMode) unlocks++;
    Object.assign(data, patch);
    return true;
  };
  Object.assign(modules, {
    '@/learning-context': { useLearning: () => ({ data, demo: false, setSettings }) },
    '@/version-updates': { repository },
    '@/version-update-view': exports,
    '@/ui': modules['./ui'],
    '@/haptics': modules['./haptics'],
    '@/system-toast': modules['./system-toast'],
  });
  runInNewContext(transpileSource('../app/about.tsx', ES2022), { exports: about, require: name => modules[name] });
  function provider(automatic = false) {
    hooks = providerHooks; cursor = 0;
    context = exports.VersionUpdateProvider({ automatic, children: null }).props.value;
  }
  const aboutPage = () => about.default();
  function sheet() {
    provider();
    hooks = sheetHooks; cursor = 0;
    return exports.VersionUpdateSheet();
  }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) return node;
    if (typeof node.type === 'function') return find(node.type(node.props), predicate);
    for (const child of [node.props?.children].flat(Infinity)) {
      const match = find(child, predicate);
      if (match) return match;
    }
  }
  return {
    provider, sheet, find, native, alerts, nativeToasts, navigations, automaticChanges, links,
    about: aboutPage,
    get data() { return data; },
    failSave() { saveFails = true; },
    debugRow: () => exports.VersionUpdateDebugRow(),
    get checks() { return checks; },
    get reads() { return reads; },
    setAppState(status) { appState.currentState = status; for (const listener of appStateListeners) listener(status); },
    get unlocks() { return unlocks; },
    get feedback() { return feedback; },
    get downloads() { return downloads; },
    get installs() { return installs; },
    get task() { return task; },
    unmountSheet() { for (const hook of sheetHooks) hook.cleanup?.(); sheetHooks.length = 0; },
    press() { find(aboutPage(), node => node.props?.title === '版本').props.onPress(); },
  };
}
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const tick = async (ms = 0) => { mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  const hasText = (node, value) => node.type === 'Text' && [node.props.children].flat(Infinity).join('') === value;
  for (const variant of ['dev', 'release']) {
    const app = updateView(undefined, variant);
    app.provider(false); await tick();
    assert.equal(app.checks, 0);
    assert.equal(app.reads, 1);
    for (const automatic of [true, false, true, false]) {
      app.provider(automatic); await tick();
    }
    assert.equal(app.reads, 1, 'the startup download scan does not repeat when the setting changes');
    assert.equal(app.checks, 0, 'changing the setting does not start an online check');
    const settings = app.about();
    app.find(settings, node => node.props?.title === '自动检查更新').props.trailing.props.onValueChange(false);
    assert.deepEqual(app.automaticChanges, [false]);
    assert.equal(app.feedback, 1);
    const versionRow = app.find(settings, node => node.props?.title === '版本');
    assert.equal(versionRow.props.icon, 'information-circle-outline');
    assert.equal(versionRow.props.haptic, true);
    assert.equal(versionRow.props.description, 'v0.9.99');
    assert.equal(versionRow.props.value, undefined);
    assert.equal(versionRow.props.trailing, false);
    app.press();
    assert.deepEqual(app.navigations, []);
    await tick(500);
    assert.deepEqual(app.navigations, ['/version-update']);
    assert.equal(app.checks, 1);
    let sheet = app.sheet();
    assert.equal(sheet.type, 'SheetScreen');
    assert.equal(sheet.props.height, 'auto');
    assert.ok(app.find(sheet, node => hasText(node, '厦课 0.10.0')));
    assert.ok(app.find(sheet, node => hasText(node, '• 更新内容')));
    assert.ok(app.find(sheet, node => hasText(node, '• 修复问题')));
    const button = label => app.find(app.sheet(), node => node.props?.label === label);
    async function checkActionFailure(label, method, message) {
      mock.method(app.native, method, async () => { throw Error(method); }, { times: 1 });
      button(label).props.onPress();
      assert.equal(button(label).props.busy, true);
      await tick();
      assert.equal(button(label).props.busy, false);
      assert.deepEqual(app.nativeToasts.at(-1), [message, 0]);
      assert.equal(app.find(app.sheet(), node => node.type === 'Note' && node.props.children === message), undefined);
    }
    await checkActionFailure('下载', 'download', '下载启动失败');
    button('下载').props.onPress();
    await tick();
    sheet = app.sheet();
    assert.equal(app.task.version, '0.10.0');
    assert.ok(app.find(sheet, node => hasText(node, '15%')));
    await tick();
    assert.equal(button('取消下载'), undefined);
    app.task.progress = 60; await tick(700);
    assert.ok(app.find(app.sheet(), node => hasText(node, '60%')));
    const reads = app.reads;
    app.setAppState('background');
    app.task.progress = 65; await tick(1700);
    assert.equal(app.reads, reads);
    app.setAppState('active'); await tick();
    assert.ok(app.find(app.sheet(), node => hasText(node, '65%')));
    app.unmountSheet();
    app.press(); await tick(500);
    assert.equal(app.checks, 1);
    assert.equal(app.downloads, 1);
    assert.ok(app.find(app.sheet(), node => hasText(node, '65%')));
    app.unmountSheet();
    app.task.status = 'failed';
    app.press(); await tick(500);
    button('重新下载').props.onPress(); await tick();
    assert.equal(app.downloads, 2);
    app.unmountSheet();
    app.task.status = 'downloaded'; app.task.progress = 100;
    app.press(); await tick(500);
    await checkActionFailure('安装', 'install', '无法打开安装界面');
    button('安装').props.onPress(); await tick();
    button('安装').props.onPress(); await tick();
    assert.equal(app.installs, 2);
    assert.equal(app.downloads, 2);
    app.unmountSheet();
    if (variant === 'dev') {
      app.press(); await tick(500);
      assert.ok(button('安装'), 'the existing download remains available to the unchanged Dev version');
      assert.equal(app.checks, 1);
      assert.equal(app.downloads, 2);
      app.unmountSheet();
    }

    const unlock = updateView(undefined, variant);
    unlock.provider(false); await tick();
    const tapEight = async () => {
      for (let index = 0; index < 8; index++) { unlock.press(); await tick(100); }
      await tick(500);
      assert.equal(unlock.checks, 0, 'eight consecutive taps do not request a release');
    };
    await tapEight();
    assert.equal(unlock.data.developerModeUnlocked, true);
    assert.equal(unlock.data.developerMode, true);
    assert.equal(unlock.unlocks, 1);
    assert.deepEqual(unlock.nativeToasts, [['开发者模式已开启', 0]]);
    await tapEight();
    assert.equal(unlock.unlocks, 1);
    assert.deepEqual(unlock.nativeToasts.at(-1), ['已处于开发者模式', 0]);
    unlock.find(unlock.about(), node => node.props?.title === '开发者模式').props.trailing.props.onValueChange(false);
    await tick();
    assert.equal(unlock.data.developerMode, false);
    assert.equal(unlock.nativeToasts.length, 2, 'turning off developer mode is silent');
    await tapEight();
    assert.equal(unlock.data.developerMode, true);
    assert.deepEqual(unlock.nativeToasts.at(-1), ['开发者模式已开启', 0]);
    unlock.find(unlock.about(), node => node.props?.title === 'GitHub 仓库').props.onPress();
    await tick();
    assert.deepEqual(unlock.links, ['https://github.com/Lormited/xmuc']);

    const failedUnlock = updateView(undefined, variant);
    failedUnlock.provider(false); await tick();
    failedUnlock.failSave();
    for (let index = 0; index < 8; index++) { failedUnlock.press(); await tick(100); }
    await tick(500);
    assert.equal(failedUnlock.data.developerMode, false);
    assert.deepEqual(failedUnlock.nativeToasts, []);
    assert.equal(failedUnlock.checks, 0);

    for (const [body, lines] of [
      ['![横幅](https://example.com/banner.png)\n[下载](https://example.com)\n## 本次更新\n- 修复签到\n* 优化课表\n## 下载\n- 其他内容', ['• 修复签到', '• 优化课表']],
      ['## 说明\r\n其他信息\r\n## 本次更新\r\n1. 修复签到\r\n2. 优化课表', ['• 修复签到', '• 优化课表']],
      ['### ✨ 新增\n- 桌面课表\n- 考试提醒\n### ⚙️ 修改 ###\n- 按开考时间排序\n### 🚀 改进\n### 🧩 修复\n- 刷新后仍显示旧教室\n## 界面预览\n- 其他内容',
        ['✨ 新增', '• 桌面课表', '• 考试提醒', '⚙️ 修改', '• 按开考时间排序', '🧩 修复', '• 刷新后仍显示旧教室']],
      ['这是厦课的第一版。\n\n### 首版功能\n\n- 查课表和作业。\n- 课堂签到。\n\n## 界面预览\n![课表](https://example.com/schedule.png)',
        ['首版功能', '• 查课表和作业。', '• 课堂签到。']],
      ['## 其他章节\n- 其他内容', []],
      ['## 本次更新\n\n## 其他章节\n- 其他内容', []],
      ['## 本次更新', []],
      [null, []],
    ]) {
      const newer = { ...latest, tag_name: 'v1.0.1', assets: [assetFor('1.0.1')], body };
      const result = updateView(installed => checkLatestRelease(installed, response(newer)), variant, '1.0.0');
      result.provider(true); await tick();
      assert.deepEqual(result.navigations, ['/version-update']);
      const summary = result.sheet();
      const text = [];
      result.find(summary, node => {
        if (node.type === 'Text') text.push([node.props.children].flat(Infinity).join(''));
        return false;
      });
      assert.deepEqual(text, ['厦课 1.0.1', ...lines]);
      assert.ok(result.find(summary, node => node.props?.label === '下载'));
      const full = result.find(summary, node => node.props?.label === '查看完整说明');
      assert.ok(full);
      full.props.onPress(); await tick();
      assert.deepEqual(result.links, ['https://github.com/Lormited/xmuc/releases/tag/v1.0.1']);
      assert.equal(result.checks, 1);
    }
    const current = updateView(installed => checkLatestRelease(installed, response({
      ...latest, tag_name: 'v1.0.0', assets: [assetFor('1.0.0')],
    })), variant, '1.0.0');
    current.provider(true); await tick();
    assert.deepEqual(current.navigations, []);
    const automatic = updateView(installed => checkLatestRelease(installed, response({ ...latest, body: null })), variant);
    automatic.provider(true); await tick();
    assert.deepEqual(automatic.navigations, ['/version-update']);
    const emptySheet = automatic.sheet();
    assert.ok(automatic.find(emptySheet, node => node.props?.label === '下载'));
    assert.equal(automatic.find(emptySheet, node => node.type === 'Text' && node.props?.children === ''), undefined);

    for (const [check, message] of [
      [installed => checkLatestRelease(installed, response({ ...latest, tag_name: 'v0.9.99', assets: [assetFor('0.9.99')] })), '已是最新版本'],
      [installed => checkLatestRelease(installed, async () => new Response(null, { status: 503 })), '检查更新失败'],
      [installed => checkLatestRelease(installed, response({ ...latest, assets: [{ ...assetFor('0.10.0'), name: 'xmuc-v0.10.0-android-dev.apk' }] })), '检查更新失败'],
    ]) {
      const result = updateView(check, variant);
      result.provider(true); await tick();
      assert.deepEqual(result.nativeToasts, [], 'automatic checks without an update stay silent');
      result.press(); await tick(500);
      assert.deepEqual(result.nativeToasts, [[message, 0]]);
      assert.deepEqual(result.navigations, []);
      assert.deepEqual(result.alerts, []);
    }
  }

  const simulated = updateView();
  simulated.provider(false); await tick();
  const simulatedReads = simulated.reads;
  const debugRow = simulated.debugRow();
  assert.equal(debugRow.type, 'SettingRow');
  assert.equal(debugRow.props.title, '模拟发现新版本');
  assert.equal(debugRow.props.haptic, true);
  debugRow.props.onPress();
  assert.deepEqual(simulated.navigations, ['/version-update']);
  assert.ok(simulated.find(simulated.sheet(), node => hasText(node, '厦课 9.9.9')));
  assert.ok(simulated.find(simulated.sheet(), node => hasText(node, '✨ 新增')));
  assert.ok(simulated.find(simulated.sheet(), node => hasText(node, '• 今日页可以查看上课地点。')));
  simulated.find(simulated.sheet(), node => node.props?.label === '下载').props.onPress();
  await tick();
  assert.deepEqual(simulated.nativeToasts, [['模拟版本仅用于验收', 0]]);
  simulated.unmountSheet();
  assert.deepEqual(simulated.nativeToasts, [['模拟版本仅用于验收', 0]]);
  assert.deepEqual(simulated.alerts, []);
  assert.deepEqual(simulated.navigations, ['/version-update']);
  assert.equal(simulated.checks, 0);
  assert.equal(simulated.reads, simulatedReads);
  assert.equal(simulated.downloads, 0);
  assert.equal(simulated.installs, 0);
  simulated.press(); await tick(500);
  assert.equal(simulated.checks, 1);
  assert.ok(simulated.find(simulated.sheet(), node => hasText(node, '厦课 0.10.0')));

  let finish;
  const duringSimulation = updateView(() => new Promise(resolve => { finish = resolve; }));
  duringSimulation.provider(true); await tick();
  duringSimulation.debugRow().props.onPress();
  finish({ version: '0.10.0', body: latest.body }); await tick();
  assert.deepEqual(duringSimulation.navigations, ['/version-update']);
  assert.ok(duringSimulation.find(duringSimulation.sheet(), node => hasText(node, '厦课 9.9.9')));
  duringSimulation.find(duringSimulation.sheet(), node => node.props?.label === '下载').props.onPress(); await tick();
  assert.equal(duringSimulation.downloads, 0);
  duringSimulation.unmountSheet();
  duringSimulation.press(); await tick(500);
  finish({ version: '0.10.0', body: latest.body }); await tick();
  assert.ok(duringSimulation.find(duringSimulation.sheet(), node => hasText(node, '厦课 0.10.0')));

  const duringSingle = updateView(() => new Promise(resolve => { finish = resolve; }));
  duringSingle.provider(true); await tick();
  duringSingle.press();
  finish({ version: '0.10.0', body: latest.body }); await tick(100);
  assert.deepEqual(duringSingle.navigations, []);
  await tick(500);
  assert.equal(duringSingle.checks, 1);
  assert.deepEqual(duringSingle.navigations, ['/version-update']);

  const duringUnlock = updateView(() => new Promise(resolve => { finish = resolve; }));
  duringUnlock.provider(true); await tick();
  duringUnlock.press();
  finish({ version: '0.10.0', body: '发布说明' }); await tick(100);
  for (let index = 1; index < 8; index++) { duringUnlock.press(); await tick(100); }
  assert.equal(duringUnlock.unlocks, 1);
  assert.deepEqual(duringUnlock.navigations, []);
  await tick(500);
  assert.equal(duringUnlock.checks, 1);
  assert.deepEqual(duringUnlock.navigations, ['/version-update']);
} finally {
  mock.timers.reset();
}
{
  const data = { ready: false, autoCheckUpdates: false };
  const layout = {};
  let fontsReady = false, prevented = 0, hidden = 0, previousDeps, effect;
  const source = transpileSource('../app/_layout.tsx', ES2022);
  runInNewContext(source + '\nexports.AppContent = AppContent;', { exports: layout, require: name => ({
    'react/jsx-runtime': { jsx, jsxs },
    react: { useEffect: (callback, deps) => {
      if (!previousDeps || deps.some((item, index) => item !== previousDeps[index])) effect = callback;
      previousDeps = deps;
    } },
    'expo-font': { useFonts: () => [fontsReady, null] },
    '@expo/vector-icons/Ionicons': { default: { font: {} } },
    'expo-splash-screen': { preventAutoHideAsync: () => { prevented++; }, hide: () => { hidden++; } },
    'react-native-gesture-handler': { GestureHandlerRootView: 'GestureHandlerRootView' },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeAreaProvider' },
    '@/learning-context': { LearningProvider: 'LearningProvider', useLearning: () => ({ data }) },
    '@/version-update-view': { VersionUpdateProvider: 'UpdateProvider' },
    '@/notification-bridge': { NotificationBridge: 'NotificationBridge' },
  })[name] ?? {} });
  const render = () => {
    effect = undefined;
    const content = layout.AppContent();
    effect?.();
    return content;
  };
  assert.equal(render(), null, 'Hide the initial account placeholder while restoring local data');
  assert.equal(prevented, 1);
  assert.equal(layout.default().props.children.props.children.type, 'LearningProvider');
  fontsReady = true;
  assert.equal(render(), null, 'Fonts can finish before the local account restore');
  fontsReady = false;
  data.ready = true;
  assert.equal(render(), null, 'Local restore can finish before fonts');
  assert.equal(hidden, 0);
  fontsReady = true;
  const content = render();
  assert.equal(content.props.automatic, false);
  assert.ok(content.props.children.some(child => child.type === 'NotificationBridge'));
  assert.equal(hidden, 1);
  data.autoCheckUpdates = true;
  assert.equal(render().props.automatic, true);
  assert.equal(hidden, 1);
}
{
  const repo = new URL('../', import.meta.url);
  const apkWorkflow = readFileSync(new URL('.github/workflows/android-apk.yml', repo), 'utf8');
  const apkNames = [...apkWorkflow.matchAll(/output=(xmuc-v\$\{version\}-android(?:-dev)?\.apk)/g)]
    .map(match => match[1].replace('${version}', packageVersion));
  assert.deepEqual(apkNames, [releaseAssetName(packageVersion), 'xmuc-v' + packageVersion + '-android-dev.apk']);
  const workflow = readFileSync(new URL('.github/workflows/android-release.yml', repo), 'utf8');
  assert.equal((workflow.match(/gh api [^\r\n]+\/releases"/g) ?? []).length, 1,
    'release validation traverses the Releases pages once');
  assert.match(workflow, /--paginate --slurp \| node --experimental-strip-types \.github\/validate-release\.mjs/);

  const tag = `v${packageVersion}`;
  assert.equal(releaseAssetName(packageVersion), 'xmuc-' + tag + '-android.apk');
  const record = (tag_name, { draft = false, prerelease = false } = {}) => ({ tag_name, draft, prerelease });
  const temp = mkdtempSync(join(tmpdir(), 'xmuc-release-'));
  const output = join(temp, 'env');
  const validate = pages => spawnSync(process.execPath, ['--experimental-strip-types', '.github/validate-release.mjs'], {
    cwd: repo, input: JSON.stringify(pages), encoding: 'utf8',
    env: { ...process.env, XMUC_VARIANT: 'release', GITHUB_ENV: output },
  });
  try {
    const accepted = validate([
      [record('v2100.0.0', { draft: true }), record('v2100.0.0-beta', { prerelease: true })],
      [record('v0.0.1')],
    ]);
    assert.equal(accepted.status, 0, accepted.error?.message ?? accepted.stderr);
    assert.equal(readFileSync(output, 'utf8'), `RELEASE_TAG=${tag}\nRELEASE_VERSION_CODE=${releaseConfig.android.versionCode}\n`);
    rmSync(output);

    for (const flags of [{ draft: true }, { prerelease: true }, {}]) {
      const rejected = validate([[record('v0.0.1')], [record(tag, flags)]]);
      assert.equal(rejected.status, 1, rejected.error?.message ?? rejected.stderr);
      assert.ok(rejected.stderr.includes(`Release tag already exists: ${tag}`));
      assert.equal(existsSync(output), false);
    }
    for (const previous of ['legacy', 'v0.1.0-beta', 'v2100.0.0']) {
      const rejected = validate([[record('v0.0.1')], [record(previous)]]);
      assert.equal(rejected.status, 1, rejected.error?.message ?? rejected.stderr);
      assert.ok(rejected.stderr.includes(`Version must increase from ${previous}`));
      assert.equal(existsSync(output), false);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
console.log('Version update and release validation self-check passed');
