import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import React from 'react';
import { CookieJar } from 'tough-cookie';
import { ES2022, transpileSource } from './test-module.mjs';
import { findElement } from './react-tree.mjs';
import * as examsModule from '../src/exams.ts';
import * as demo from '../src/demo.ts';
import * as learningModule from '../src/learning.ts';
import { configureRuntimeLogger } from '../src/runtime-logger.ts';
import * as model from '../src/learning-model.ts';
import * as gestures from '../src/gestures.ts';
import * as styleOptions from '../src/style-options.ts';
import * as schoolAuth from '../src/school-auth.ts';
import * as scheduleModule from '../src/schedule.ts';
import * as attendanceModule from '../src/attendance.ts';
import * as locationModule from '../src/location-attendance.ts';
import * as qrModule from '../src/qr.ts';
import * as versionUpdates from '../src/version-updates.ts';

// All school traffic uses the fixture transport; block external sharing in this suite.
mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected external fetch'); });

const IDENTITY = 'https://c-identity.xmu.edu.cn/auth/realms/xmu/protocol/openid-connect';
const JW_APP = 'https://jw.xmu.edu.cn/appShow?appId=4979568947762216';
const { createLearning, historyView, todoView } = learningModule;
const require = createRequire(import.meta.url);
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const academicPage = 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/*default/index.do';
// The open-terms response has a string code and nested rows.
const academicTerms = { code: 'fixture-status', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: '测试学期', XNXQYWMC: 'Fall' }] } } };
const profile = { id: 42, user_no: '001234', name: '测试同学' };
const recoveryAccount = { lntId: 42, studentNumber: '001234', name: '测试同学' };
const cacheName = 'school-learning.json';
const envelope = f => JSON.parse(f.files.get(cacheName) ?? 'null');
const selectedEntry = f => envelope(f)?.accounts.find(entry => entry.account.lntId === envelope(f).selectedId);
const savedSession = f => selectedEntry(f)?.session;
const examEntry = 'https://jw.xmu.edu.cn/appShow?appId=4768687067472349';
const examLanding = 'https://jw.xmu.edu.cn/jwapp/sys/studentWdksapApp/*default/index.do';
const examUrl = 'https://jw.xmu.edu.cn/jwapp/sys/studentWdksapApp/modules/wdksap/cxxsksap.do';
const examCookies = (session = 'fixture-exam', weu = 'fixture') =>
  [['Set-Cookie', `GS_SESSIONID=${session}; Path=/jwapp/`], ['Set-Cookie', `_WEU=${weu}; Path=/jwapp/`]];
const jwLogin = 'https://jw.xmu.edu.cn/login';
const lntRoot = 'https://lnt.xmu.edu.cn/';
const rollcallsUrl = lntRoot + 'api/radar/rollcalls?api_version=1.1.0';
const casLogin = 'https://ids.xmu.edu.cn/authserver/login';
const sessionCookies = [
  { name: 'session', value: 'cached-lnt', domain: 'lnt.xmu.edu.cn', path: '/' },
  { name: 'TGC', value: 'web-ids', domain: 'ids.xmu.edu.cn', path: '/authserver' },
  { name: 'KEYCLOAK_SESSION', value: 'web-identity', domain: 'c-identity.xmu.edu.cn', path: '/' },
  { name: 'JSESSIONID', value: 'cached-jw', domain: 'jw.xmu.edu.cn', path: '/' },
].map(cookie => ({ ...cookie, secure: true, httpOnly: true }));
const todo = { id: 7, course_id: 3, course_name: '课程', title: '学校返回的作业', type: 'homework', end_time: null };
const course = { id: 3, course_code: '001-A', name: '学校课程', semester_id: 9 };
const learningFixture = (overrides = {}) => ({
  version: 1, account: recoveryAccount, todos: [todo], todosAt: 1000,
  term: { id: 9, name: 'LNT 秋季' }, courses: [course], coursesAt: 1000,
  schedule: null, scheduleAt: null, refreshSchedule: false, rollcalls: [], attendance: {},
  history: [], historyAt: null, ...overrides,
});
const cacheEnvelope = (learning, session = null) => {
  const account = learning?.account ?? session?.account;
  return JSON.stringify({ version: 6, selectedId: account?.lntId ?? null,
    settings: { ...learningModule.defaultSettings(), refreshSchedule: learning?.refreshSchedule ?? false },
    accounts: account ? [{ account, learning: learning?.account ? learning : null, session }] : [] });
};
const academicWeeks = { success: true, currentZc: '8', zcList: Array.from({ length: 18 }, (_, i) => ({ ZC: i + 1 })) };
function loadModule(path, mocks, globals = {}) {
  const exports = {};
  const source = transpileSource(path, ES2022);
  runInNewContext(source, { exports, __DEV__: true, JSON, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    require: name => Object.hasOwn(mocks, name) ? mocks[name] : require(name), ...globals });
  return exports;
}
function response(url, body, status = 200, contentType = 'application/json', headers = []) {
  const rawHeaders = [['content-type', contentType], ...headers];
  const result = new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: rawHeaders });
  Object.defineProperties(result, { url: { value: url }, _rawHeaders: { value: rawHeaders } });
  return result;
}
const redirect = (url, location, headers = []) => response(url, '', 302, 'text/html', [['location', location], ...headers]);
const requestCookie = call => new Headers(call.options.headers).get('cookie') ?? '';
const requestPaths = f => f.calls.map(call => new URL(call.url).pathname);
function fixture(files = new Map(), { timers = {} } = {}) {
  const calls = [], cacheMoves = [], logs = [];
  const runtimeRecords = [];
  const runtimeLogger = loadModule('../src/runtime-logger.ts', {});
  const runtimeLogs = loadModule('../src/runtime-logs.ts', {
    expo: { requireOptionalNativeModule: () => ({ appendRuntimeLog: (...fields) => runtimeRecords.push(fields) }) },
    'react-native': { Platform: { OS: 'android' } }, './runtime-logger': runtimeLogger,
  });
  const document = '/private/app/files';
  const f = { files, calls, cacheMoves, logs, runtimeRecords, runtimeLogger,
    failWrite: false, failMove: false, failRead: false, failReadAfterMove: false, failDelete: null,
    classCleanupCalls: [], failClassCleanup: false,
    writeGate: null, moveGate: null, beforeMove: null, handler: null,
    console: Object.fromEntries(['info', 'warn'].map(level => [level, (...args) => logs.push([level, ...args])])) };
  class File {
    constructor(root, name) { this.name = posix.relative(document, posix.resolve(root.uri ?? root, name)); }
    get uri() { return this.name; }
    get exists() { return files.has(this.name); }
    async text() { if (f.failRead && this.name === cacheName) throw Error('DISK'); return files.get(this.name); }
    async write(value) {
      if (this.name === 'school-learning.tmp' && f.writeGate) await f.writeGate.promise;
      if (f.failWrite) throw Error('DISK');
      files.set(this.name, value);
    }
    delete() { if (f.failDelete === this.name) throw Error('DISK'); files.delete(this.name); }
  }
  const fetch = async (url, options) => {
    url = String(url);
    calls.push({ url, options });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    if (f.handler) { const result = await f.handler(url, options); if (result) return result; }
    if (url === lntRoot) return redirect(url, '/user/index');
    if (url === lntRoot + 'user/index') return response(url, '<html>课程</html>', 200, 'text/html');
    if (url.includes('kfdxnxqcx')) return response(url, academicTerms);
    if (url.includes('queryXspkjg.do')) return response(url, { success: true, pkjgList: [] });
    if (url.endsWith('/acquireJxbxx.do')) return response(url, { success: true, data: [{ BJQH: null }] });
    if (url.includes('getZcxx.do')) return response(url, academicWeeks);
    if (url.endsWith('/api/semesters')) return response(url, { semesters: [{ id: 9, name: 'LNT 秋季', is_active: true }] });
    if (url.includes('/my-courses')) return response(url, { courses: [course], pages: 1, total: 1 });
    if (url.endsWith('/profile')) return response(url, profile);
    if (url.includes('/todos')) return response(url, { todo_list: [todo] });
    if (url.endsWith('/api/activities/7')) return response(url, { id: 7, course_id: 3, type: 'homework', data: { description: '' }, uploads: [] });
    if (url === rollcallsUrl) return response(url, { rollcalls: [] });
    if (url.includes('/rollcalls')) return response(url, { rollcalls: [] });
    throw Error('Unexpected request');
  };
  const deviceModule = loadModule('../src/school-device.ts', {
    expo: { requireOptionalNativeModule: () => ({
      retainClassReminderDeliveries: async ids => {
        f.classCleanupCalls.push(Array.from(ids));
        if (f.failClassCleanup) throw Error('CLEANUP_FAILED');
      },
    }) },
    'react-native': { Platform: { OS: 'android' } },
    'expo/fetch': { fetch },
    'expo-file-system': { File, Paths: { document: { uri: document, list: () => [...files.keys()].map(name => new File(document, name)) } } },
    'expo-file-system/legacy': { moveAsync: async ({ from, to }) => {
      f.beforeMove?.();
      if (f.moveGate) await f.moveGate.promise;
      if (f.failMove) throw Error('DISK');
      files.set(to, files.get(from)); files.delete(from);
      cacheMoves.push(to);
      if (f.failReadAfterMove && to === cacheName) f.failRead = true;
    } },
    'expo-crypto': { randomUUID, getRandomBytesAsync: async size => {
      if (f.prepareGate) await f.prepareGate.promise;
      return randomBytes(size);
    } },
    './school-auth.ts': schoolAuth,
    './schedule.ts': scheduleModule,
    './learning': learningModule, './exams.ts': examsModule, './exam-notifications': { syncExamReminders: async () => true },
    './school-cookies': loadModule('../src/school-cookies.ts', {}),
    './attendance.ts': attendanceModule,
    './location-attendance.ts': locationModule,
    './qr.ts': qrModule,
    './runtime-logs': runtimeLogs, './runtime-logger': runtimeLogger,
  }, { Headers, Uint8Array, console: f.console, ...timers });
  return Object.assign(f, deviceModule, { learning: createLearning(deviceModule.schoolDevice, () => f.learningNow?.() ?? Date.now()) });
}
async function boundFixture(learning = learningFixture(), options) {
  const lnt = new CookieJar(), jw = new CookieJar();
  for (const { name, value, domain, path } of sessionCookies) {
    const jar = domain === 'jw.xmu.edu.cn' ? jw : lnt;
    jar.setCookieSync(`${name}=${value}; Path=${path}; Secure; HttpOnly`, `https://${domain}${path}`);
  }
  const session = { account: recoveryAccount, credentials, lnt: lnt.serializeSync(), jw: jw.serializeSync() };
  const f = fixture(new Map([[cacheName, cacheEnvelope(learning, session)]]), options);
  assert.deepEqual(JSON.parse(JSON.stringify((await f.schoolDevice.load()).account)), recoveryAccount);
  return f;
}
test('old cache versions are discarded and the next settings write survives reopening', async () => {
  const learning = learningFixture();
  const oldAccount = JSON.parse(cacheEnvelope(learning));
  oldAccount.settings.reminders = true;
  for (const data of [learning, { version: 2 }, { version: 3 }, { ...oldAccount, version: 4 }, { ...oldAccount, version: 5 }]) {
    const f = fixture(new Map([[cacheName, JSON.stringify(data)], ['school-reminders-42.json', '{}']]));
    const loaded = await f.schoolDevice.load();
    assert.deepEqual(Array.from(loaded.accounts), []);
    assert.equal(loaded.selected, null);
    assert.equal(loaded.learning, null);
    assert.deepEqual(loaded.settings, learningModule.defaultSettings());
    assert.equal(f.files.has('school-reminders-42.json'), false);
    await f.schoolDevice.saveSettings({ showWeekends: true });
    const reopened = await fixture(f.files).schoolDevice.load();
    assert.equal(reopened.settings.showWeekends, true);
    assert.equal(reopened.account, null);
    assert.deepEqual(f.calls, []);
  }
});

test('current learning data loads without an authenticated school session or network request', async () => {
  const learning = learningFixture();
  const f = fixture(new Map([[cacheName, cacheEnvelope(learning)]]));
  const loaded = await f.schoolDevice.load();
  assert.deepEqual(loaded.learning, learning);
  assert.equal(loaded.account, null);
  await f.learning.restore();
  assert.deepEqual(f.learning.getSnapshot().todos, [todo]);
  assert.equal(f.learning.getSnapshot().authenticated, false);
  assert.ok(f.learning.getSnapshot().account);
  assert.equal(await f.learning.refresh(), false);
  assert.deepEqual(f.calls, []);
});

test('a current learning cache keeps its data and gains a durable session on manual login', async () => {
  const learning = learningFixture();
  const files = new Map([[cacheName, cacheEnvelope(learning)]]);
  const f = fixture(files);
  await f.learning.restore();
  assert.equal(f.learning.getSnapshot().authenticated, false);
  assert.ok(f.learning.getSnapshot().account);
  assert.deepEqual(f.learning.getSnapshot().todos, [todo]);
  f.handler = apiResponse;
  const lnt = await f.schoolDevice.openSession('lnt', credentials);
  const jw = await f.schoolDevice.openSession('jw', credentials);
  const binding = await f.schoolDevice.bindSessions(credentials, { lnt, jw });
  assert.deepEqual(structuredClone(binding.learning), learning);
  await f.schoolDevice.save(learning);
  const reopened = fixture(files);
  const loaded = await reopened.schoolDevice.load();
  assert.deepEqual(loaded.account && JSON.parse(JSON.stringify(loaded.account)), recoveryAccount);
  assert.deepEqual(loaded.learning, learning);
  assert.doesNotMatch(JSON.stringify(loaded.learning), /fixture-lnt|fixture-user/);
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  assert.match(requestCookie(reopened.calls[0]), /session=fixture-lnt/);
  assert.deepEqual([...files.keys()], ['school-learning.json']);
});

test('pre-login preferences round-trip in the current envelope without an account', async () => {
  const f = fixture();
  const preferences = { version: 1, refreshSchedule: true };
  await f.schoolDevice.saveSettings({ refreshSchedule: true });
  assert.deepEqual(envelope(f), JSON.parse(cacheEnvelope(preferences)));
  const loaded = await fixture(f.files).schoolDevice.load();
  assert.equal(loaded.learning, null);
  assert.equal(loaded.settings.refreshSchedule, true);
  assert.equal(loaded.account, null);
});

test('current cache with incomplete settings reports a storage failure and preserves the file', async () => {
  const data = JSON.parse(cacheEnvelope(learningFixture()));
  delete data.settings.examReminders;
  const raw = JSON.stringify(data);
  const f = fixture(new Map([[cacheName, raw]]));
  assert.equal(await f.learning.restore(), false);
  assert.equal(f.learning.getSnapshot().metadataRestoreFailed, true);
  assert.equal(await f.learning.setSettings({ reminders: true }), false);
  assert.equal(f.files.get(cacheName), raw);
  assert.deepEqual(f.calls, []);
});

test('homework limit defaults on upgrade and follows the user across accounts and reopening', async () => {
  const cache = JSON.parse(cacheEnvelope(learningFixture()));
  delete cache.settings.homeworkLimit;
  cache.settings.showWeekends = true;
  const account = { lntId: 43, studentNumber: '004343', name: '第二账号' };
  cache.accounts.push({ account, learning: learningFixture({ account }), session: null });
  const f = fixture(new Map([[cacheName, JSON.stringify(cache)]]));
  await f.learning.restore();
  assert.equal(f.learning.getSnapshot().homeworkLimit, 3);
  assert.equal(f.learning.getSnapshot().showWeekends, true);
  assert.equal(await f.learning.setSettings({ homeworkLimit: 10 }), true);
  assert.equal(await f.learning.selectAccount(43), true);
  assert.equal(f.learning.getSnapshot().homeworkLimit, 10);
  assert.equal(await f.learning.setSettings({ homeworkLimit: 'all' }), true);
  const reopened = fixture(f.files);
  await reopened.learning.restore();
  assert.equal(reopened.learning.getSnapshot().homeworkLimit, 'all');
  assert.deepEqual([...f.calls, ...reopened.calls], []);
});

test('global settings persist through the device when the selected learning cache is damaged', async () => {
  const damaged = learningFixture({ coursesAt: null });
  const second = { lntId: 43, studentNumber: '004343', name: '第二账号' };
  const before = JSON.parse(cacheEnvelope(damaged));
  before.settings.reminders = true;
  before.accounts.push({ account: second, learning: learningFixture({ account: second }), session: null });
  const f = fixture(new Map([[cacheName, JSON.stringify(before)]]));
  await f.learning.restore();
  assert.equal(await f.learning.setSettings({ reminders: false, showWeekends: true }), true);
  assert.match(f.learning.getSnapshot().message, /读取失败/);
  assert.deepEqual(envelope(f), { ...before, settings: { ...before.settings, reminders: false, showWeekends: true } });
  const reopened = fixture(f.files);
  assert.equal(await reopened.learning.restore(), true);
  assert.equal(reopened.learning.getSnapshot().reminders, false);
  assert.equal(reopened.learning.getSnapshot().showWeekends, true);
  assert.match(reopened.learning.getSnapshot().message, /读取失败/);
  assert.deepEqual([...f.calls, ...reopened.calls], []);
});

test('two authorized accounts keep independent caches and sessions across switching, failed login, reopening and removal', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const row = { WID: 'tuesday', BJDM: '001-A', KCMC: '周二课程', JASMC: '教室', JSXM: '张老师', XQ: 2, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const rows = [row, { ...row, WID: 'tuesday-next', KSJCDM: 3, JSJCDM: 4, KSSJ: '1010', JSSJ: '1150' }];
  const f = await boundFixture(learningFixture({ schedule: {
    jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows,
    qqGroups: { [row.BJDM]: { number: '123456789', checkedAt: monday } },
  }, scheduleAt: monday }));
  const app = pages(f);
  app.todoClock.now = monday;
  const second = { lntId: 43, studentNumber: '004343', name: '第二账号' };
  await f.learning.restore();
  assert.equal(await f.learning.setSettings({ showWeekends: true, autoCheckUpdates: false, developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }), true);
  f.handler = async url => {
    if (url.endsWith('/profile')) return response(url, { id: second.lntId, user_no: second.studentNumber, name: second.name });
    if (url.includes('/todos')) return response(url, { todo_list: [{ ...todo, title: '第二账号待办' }] });
    if (url.endsWith('/queryXspkjg.do')) return response(url, { success: true, pkjgList: rows });
    if (url.includes('/course/3/student/43/rollcalls')) return response(url, { rollcalls: [
      { rollcall_id: 11, rollcall_time: '2026-11-16T01:15:00Z', title: '课堂签到', student_status: 'on_leave', status: 'on_sick_leave' },
      { rollcall_id: 12, rollcall_time: '2026-11-15T01:15:00Z', title: '课堂签到', student_status: 'on_call', status: 'on_call_leave_early' },
    ] });
  };
  const login = loginFixture(f);
  assert.equal(await login, true);
  assert.deepEqual(Array.from(f.learning.getSnapshot().accounts, item => item.lntId).sort(), [42, 43]);
  assert.equal(f.learning.getSnapshot().todos[0]?.title, '第二账号待办');
  assert.equal(scheduleModule.schoolScheduleView(f.learning.getSnapshot()).courseFor('3').qqGroup, undefined);
  const history = f.learning.getSnapshot().history;
  assert.deepEqual(Array.from(history, item => item.status), ['on_sick_leave', 'on_call_leave_early']);
  assert.deepEqual(Array.from(history, item => model.historyLabel(historyView(item).status)), ['未知', '未知']);
  assert.deepEqual(selectedEntry(f).learning.history.map(item => item.status), ['on_sick_leave', 'on_call_leave_early']);
  await tick();
  const saved = f.files.get(cacheName);
  f.handler = () => { throw Error('offline'); };
  assert.equal(await f.learning.login(credentials), false);
  assert.equal(f.files.get(cacheName), saved);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.equal(f.learning.getSnapshot().account.lntId, 43);

  app.render();
  assert.equal(app.today().props.title, '11月16日 星期一');
  app.find(app.profile(), props => props?.title === '退出账号').props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', { pathname: '/accounts', params: { mode: 'logout' } }]);
  assert.equal(app.find(app.accountsPage(), props => props?.label === '新增账号').props.haptic, true);
  const exit = app.accountsPage(true, 'logout');
  assert.equal(app.accountsPage().props.height, 'auto');
  assert.equal(exit.props.height, 'auto');
  assert.ok(app.find(exit, props => props?.children === '退出会清除账号厦课缓存'));
  assert.equal(app.find(exit, props => props?.label === '确定').props.disabled, true);
  const choices = React.Children.toArray(exit.props.children).flatMap(fragment => React.Children.toArray(fragment.props?.children)).filter(child => child.props?.multiple);
  assert.equal(choices.length, 2);
  assert.ok(choices.every(choice => !choice.props.selected));
  choices[0].props.onPress();
  assert.equal(app.find(app.accountsPage(true, 'logout'), props => props?.label === '确定').props.disabled, false);

  app.find(app.simulationSheet(), props => props?.label === '发起模拟签到').props.onPress();
  app.find(app.simulationSheet(), props => props?.label === '发起模拟签到').props.onPress(); app.render();
  assert.equal(app.render().simulations.length, 2);
  const restartedFixture = fixture(new Map(f.files));
  await restartedFixture.learning.restore();
  const restarted = pages(restartedFixture); restarted.render();
  assert.equal(restarted.attendanceEntry('模拟签到'), undefined, 'restarting clears all simulations');
  assert.ok(app.attendanceEntry('模拟签到'));
  app.todoClock.now = Date.parse('2026-11-17T10:30:00+08:00');
  app.render();
  assert.equal(app.today().props.title, '11月16日 星期一');
  const gate = deferred();
  f.handler = async url => { if (url.includes('/todos')) { await gate.promise; return response(url, { todo_list: [todo] }); } };
  configureRuntimeLogger((...fields) => f.runtimeRecords.push(fields));
  try { assert.equal(await f.learning.selectAccount(42), true); }
  finally { configureRuntimeLogger(() => {}); }
  assert.ok(f.runtimeRecords.some(([operation, result, duration, status, code]) => operation === 'account-switch' && result === 'success' && Number.isSafeInteger(duration) && status === null && code === null));
  assert.doesNotMatch(JSON.stringify(f.runtimeRecords), /004343|001234|第二账号/);
  assert.equal(f.learning.getSnapshot().todos[0].title, todo.title);
  assert.equal(f.learning.getSnapshot().history.length, 0);
  assert.equal(scheduleModule.schoolScheduleView(f.learning.getSnapshot()).courseFor('3').qqGroup, '123456789');
  app.render();
  assert.equal(app.attendanceEntry('模拟签到'), undefined, 'switching accounts clears all previous activities');
  assert.equal(app.render().simulations.length, 0);
  const home = app.today();
  assert.equal(home.props.title, '11月17日 星期二');
  const carousel = app.find(home, props => props?.horizontal);
  const scrolls = [];
  carousel.props.ref.current = { scrollTo: value => scrolls.push(value) };
  carousel.props.onContentSizeChange(1000);
  assert.deepEqual(React.Children.toArray(carousel.props.children).map(card => card.props.children.props.session.day), [1, 1]);
  assert.equal(scrolls.at(-1).x, 312);
  assert.equal(app.find(app.profile(), props => props?.label === '确认退出'), undefined);
  assert.equal(f.learning.getSnapshot().showWeekends, true);
  assert.equal(f.learning.getSnapshot().autoCheckUpdates, false);
  assert.equal(f.learning.getSnapshot().developerModeUnlocked, true);
  assert.equal(f.learning.getSnapshot().developerMode, true);
  assert.equal(f.learning.getSnapshot().attendanceCodeQuery, true);
  gate.resolve(); await f.learning.refresh();
  const reopened = fixture(f.files); await reopened.learning.restore();
  assert.equal(reopened.learning.getSnapshot().account.lntId, 42);
  assert.equal(reopened.learning.getSnapshot().accounts.length, 2);
  assert.equal(await reopened.learning.logout(), true);
  assert.equal(reopened.learning.getSnapshot().account.lntId, 43);
  assert.deepEqual(Array.from(reopened.learning.getSnapshot().accounts, item => item.lntId), [43]);
  assert.equal(await reopened.learning.selectAccount(43), true);
  assert.deepEqual(Array.from(reopened.learning.getSnapshot().history, item => model.historyLabel(historyView(item).status)), ['未知', '未知']);
  assert.equal(await reopened.learning.logout(), true);
  const final = fixture(f.files); await final.learning.restore();
  assert.equal(final.learning.getSnapshot().accounts.length, 0);
  assert.equal(final.learning.getSnapshot().account, null);
  assert.equal(final.learning.getSnapshot().showWeekends, true);
  assert.equal(final.learning.getSnapshot().autoCheckUpdates, false);
  assert.equal(final.learning.getSnapshot().developerModeUnlocked, true);
  assert.equal(final.learning.getSnapshot().developerMode, true);
  assert.equal(final.learning.getSnapshot().attendanceCodeQuery, true);
});

test('batch logout removes only selected accounts and selects the first survivor', async () => {
  for (const [ids, remaining, selected] of [[[43], [42, 44], 42], [[42, 44], [43], 43], [[42, 43, 44], [], null]]) {
    const f = await boundFixture(learningFixture());
    const data = envelope(f);
    for (const id of [43, 44]) {
      const account = { ...recoveryAccount, lntId: id, studentNumber: String(id) };
      data.accounts.push({ account, learning: learningFixture({ account }), session: null });
    }
    data.settings.showWeekends = true;
    f.files.set(cacheName, JSON.stringify(data));
    await f.learning.restore();
    const reads = () => f.runtimeRecords.filter(([operation]) => operation === 'cache-read').length;
    const before = reads();
    assert.equal(await f.learning.logout(ids), true);
    assert.equal(reads() - before, 1);
    assert.deepEqual(f.classCleanupCalls.at(-1), remaining);
    const reopened = fixture(f.files);
    await reopened.learning.restore();
    const snapshot = reopened.learning.getSnapshot();
    assert.deepEqual(Array.from(snapshot.accounts, account => account.lntId), remaining);
    assert.equal(snapshot.account?.lntId ?? null, selected);
    assert.equal(snapshot.showWeekends, true);
  }
});

test('removing other accounts leaves current refresh, attendance and attachment requests in flight', async () => {
  const upload = { reference_id: 11, name: '作业.pdf', size: 3, type: 'document', allow_download: true, status: 'ready' };
  const rollcall = { id: '81', courseId: '3', method: 'number', title: '学校签到', time: '' };
  const f = await boundFixture(learningFixture({ rollcalls: [rollcall], todos: [{ ...todo, detail: { description: '', uploads: [upload] } }] }));
  const data = envelope(f);
  const other = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
  data.accounts.push({ account: other, learning: learningFixture({ account: other }), session: null });
  f.files.set(cacheName, JSON.stringify(data));
  await f.learning.restore();
  const gate = deferred();
  f.handler = async (url, options) => {
    if (options.method === 'PUT') { await gate.promise; return response(url, { success: true }); }
    if (url.endsWith('/blob')) { await gate.promise; return response(url, 'abc', 200, 'application/octet-stream'); }
    if (url.includes('/todos')) { await gate.promise; return response(url, { todo_list: [] }, 200, 'application/json', [['Set-Cookie', 'session=still-current; Path=/']]); }
  };

  const work = Promise.allSettled([
    f.learning.submitNumber('81', '0007'),
    f.learning.readHomeworkUpload('homework:3:7', '42', 11),
    f.learning.refresh(),
  ]);
  await tick();
  assert.equal(f.calls.filter(call => call.options.method === 'PUT' || /\/blob$|\/todos/.test(call.url)).length, 3);
  const removing = f.learning.logout([43]);
  await tick();
  gate.resolve();
  const [answer, attachment, refresh] = await work;
  assert.equal(await removing, true);
  assert.equal(answer.value?.result, 'success');
  assert.deepEqual(attachment, { status: 'fulfilled', value: new Uint8Array([97, 98, 99]) });
  assert.deepEqual(refresh, { status: 'fulfilled', value: true });
  assert.ok(f.calls.filter(call => /\/blob$|\/todos|\/rollcall/.test(call.url)).every(call => requestCookie(call).includes('session=')));
  assert.equal(f.calls.filter(call => call.url.includes('/todos')).length, 1);
  assert.equal(f.calls.some(call => call.url === lntRoot || call.url === JW_APP || call.url.startsWith(casLogin)), false);

  const reopened = fixture(new Map(f.files));
  await reopened.learning.restore();
  assert.deepEqual(Array.from(reopened.learning.getSnapshot().accounts), [recoveryAccount]);
  assert.equal(reopened.learning.getSnapshot().account.lntId, 42);
  assert.deepEqual(reopened.learning.getSnapshot().todos, []);
  assert.equal(reopened.learning.getSnapshot().attendance['81'], 'success');
  assert.equal(savedSession(reopened).lnt.cookies.find(cookie => cookie.key === 'session').value, 'still-current');
  assert.deepEqual(savedSession(reopened).jw, data.accounts[0].session.jw);
});

test('removing other accounts commits one batch between in-flight and queued writes', async () => {
  for (const failRemoval of [false, true]) {
    const f = await boundFixture();
    const data = envelope(f);
    for (const id of [43, 44, 45]) {
      const account = { ...recoveryAccount, lntId: id, studentNumber: String(id) };
      data.accounts.push({ account, learning: learningFixture({ account }), session: { ...data.accounts[0].session, account } });
    }
    data.settings.showWeekends = true;
    f.files.set(cacheName, JSON.stringify(data));
    for (const id of [42, 43, 44, 45]) f.files.set(`school-reminders-${id}.json`, '{}');
    f.files.set('school-reminders-44.tmp', '{}');
    await f.learning.restore();

    const gate = deferred(), started = deferred(), attempts = [];
    f.moveGate = gate;
    f.beforeMove = () => {
      const pending = JSON.parse(f.files.get('school-learning.tmp'));
      attempts.push(pending);
      f.failMove = failRemoval && attempts.length === 2;
      started.resolve();
    };
    const saving = f.schoolDevice.save(learningFixture({ todos: [] }));
    await started.promise;
    const removing = f.learning.logout([43, 44, 43]);
    const queued = f.schoolDevice.saveSettings({ autoCheckUpdates: false });
    gate.resolve();
    const [saved, removed, settings] = await Promise.allSettled([saving, removing, queued]);
    assert.equal(saved.status, 'fulfilled');
    assert.deepEqual(removed, { status: 'fulfilled', value: !failRemoval });
    assert.equal(settings.status, 'fulfilled');
    assert.deepEqual(attempts.map(cache => cache.accounts.map(entry => entry.account.lntId)), [
      [42, 43, 44, 45], [42, 45], failRemoval ? [42, 43, 44, 45] : [42, 45],
    ]);
    assert.equal(f.cacheMoves.length, failRemoval ? 2 : 3);
    assert.equal(f.files.has('school-learning.tmp'), false);
    for (const name of ['school-reminders-43.json', 'school-reminders-44.json', 'school-reminders-44.tmp']) {
      assert.equal(f.files.has(name), failRemoval);
    }
    assert.equal(f.files.has('school-reminders-42.json'), true);
    assert.equal(f.files.has('school-reminders-45.json'), true);

    const reopened = fixture(new Map(f.files));
    await reopened.learning.restore();
    const snapshot = reopened.learning.getSnapshot();
    assert.equal(snapshot.account.lntId, 42);
    assert.deepEqual(snapshot.todos, []);
    assert.equal(snapshot.showWeekends, true);
    assert.equal(snapshot.autoCheckUpdates, false);
    const expected = data.accounts.slice(failRemoval ? 1 : 3);
    assert.deepEqual(envelope(reopened).accounts.slice(1), expected);
    assert.deepEqual(Array.from(f.learning.getSnapshot().accounts, item => item.lntId), [42, ...expected.map(entry => entry.account.lntId)]);
  }
});

test('failed reminder cleanup preserves committed other-account removal for retry', async () => {
  const f = await boundFixture();
  const data = envelope(f);
  const other = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
  data.accounts.push({ account: other, learning: learningFixture({ account: other }), session: null });
  f.files.set(cacheName, JSON.stringify(data));
  const reminder = 'school-reminders-43.json';
  f.files.set(reminder, '{}');
  await f.learning.restore();
  f.failDelete = reminder;

  assert.equal(await f.learning.logout([43]), false);
  assert.equal(f.learning.getSnapshot().reminderCleanupFailed, true);
  assert.equal(f.learning.getSnapshot().account.lntId, 42);
  assert.deepEqual(Array.from(f.learning.getSnapshot().accounts), [recoveryAccount]);
  assert.equal(f.files.has(reminder), true);
  f.failDelete = null;
  assert.equal(await f.learning.logout(), true);
  assert.equal(f.learning.getSnapshot().account.lntId, 42);
  assert.equal(f.files.has(reminder), false);
  assert.equal(f.cacheMoves.length, 1);
});

for (const [earlierFailure, expectedMessage] of [
  ['resolved cleanup', null],
  ['unrelated settings failure', '设置保存失败，请重试'],
  ['pending owner cleanup', '账号提醒清理失败，请重试'],
]) test(`removing a second other account reports only ${earlierFailure === 'resolved cleanup' ? 'outstanding failures' : earlierFailure}`, async () => {
  const f = await boundFixture();
  const data = envelope(f);
  for (const id of [43, 44]) {
    const account = { ...recoveryAccount, lntId: id, studentNumber: String(id) };
    data.accounts.push({ account, learning: learningFixture({ account }), session: null });
    f.files.set(`school-reminders-${id}.json`, '{}');
  }
  f.files.set(cacheName, JSON.stringify(data));
  const ownerCleanupFailed = earlierFailure === 'pending owner cleanup';
  f.failClassCleanup = ownerCleanupFailed;
  await f.learning.restore();
  f.failClassCleanup = false;
  const app = pages(f);
  app.render();
  await tick();
  const cleanupRow = () => app.find(app.profile(), props => props?.title === '清理其他账号提醒数据');

  f.failDelete = 'school-reminders-43.json';
  assert.equal(await app.render().logout([43]), false);
  const failed = app.render();
  assert.equal(failed.data.message, '账号提醒清理失败，请重试');
  assert.equal(failed.syncResult, 'error');
  assert.ok(cleanupRow());
  assert.equal(f.files.has('school-reminders-43.json'), true);

  f.failDelete = null;
  if (earlierFailure === 'unrelated settings failure') {
    f.failWrite = true;
    assert.equal(await app.render().setSettings({ showWeekends: true }), false);
    f.failWrite = false;
  }
  assert.equal(await app.render().logout([44]), true);
  const recovered = app.render();
  assert.equal(recovered.data.account.lntId, 42);
  assert.deepEqual(Array.from(recovered.data.accounts, account => account.lntId), [42]);
  assert.equal(recovered.data.reminderCleanupFailed, ownerCleanupFailed);
  assert.equal(!!cleanupRow(), ownerCleanupFailed);
  assert.equal(f.files.has('school-reminders-43.json'), false);
  assert.equal(f.files.has('school-reminders-44.json'), false);
  assert.deepEqual([recovered.data.message, recovered.syncResult], [expectedMessage, expectedMessage ? 'error' : null]);
});

test('account selection and removal publish the committed cache even if the next disk read fails', async () => {
  for (const removing of [false, true]) {
    const data = JSON.parse(cacheEnvelope(learningFixture()));
    const account = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
    data.accounts.push({ account, learning: learningFixture({ account }), session: null });
    data.settings.showWeekends = true;
    const f = fixture(new Map([[cacheName, JSON.stringify(data)]]));
    await f.learning.restore();
    f.failReadAfterMove = true;
    assert.equal(await (removing ? f.learning.logout([42]) : f.learning.selectAccount(43)), true);
    assert.equal(f.failRead, true);
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.account.lntId, 43);
    assert.deepEqual(Array.from(snapshot.accounts, item => item.lntId), removing ? [43] : [42, 43]);
    assert.equal(envelope(f).selectedId, 43);
    assert.equal(snapshot.showWeekends, true);
    assert.equal(snapshot.reminderCleanupFailed, false);
  }
});

test('class delivery cleanup failure is retried after the account commit', async () => {
  const f = await boundFixture(learningFixture());
  await f.learning.restore();
  f.failClassCleanup = true;
  assert.equal(await f.learning.logout(), false);
  assert.deepEqual(envelope(f).accounts, []);
  assert.equal(f.learning.getSnapshot().reminderCleanupFailed, true);
  f.failClassCleanup = false;
  assert.equal(await f.learning.logout(), true);
  assert.equal(f.learning.getSnapshot().reminderCleanupFailed, false);
  assert.deepEqual(f.classCleanupCalls.at(-1), []);
});
test('failed logout keeps the reminder dedupe until the account commit and retries cleanup independently', async () => {
  for (const restart of [false, true]) {
    const f = await boundFixture(learningFixture());
    const other = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
    const data = envelope(f);
    data.accounts.push({ account: other, learning: learningFixture({ account: other }), session: null });
    data.settings.reminders = true;
    f.files.set(cacheName, JSON.stringify(data));
    const own = 'school-reminders-42.json', temporary = 'school-reminders-42.tmp', unrelated = 'school-reminders-43.json';
    f.files.set(own, JSON.stringify({ accountId: 42, sent: ['81'] }));
    f.files.set(temporary, '{}');
    f.files.set(unrelated, JSON.stringify({ accountId: 43, sent: ['92'] }));
    const original = f.files.get(own), otherReminder = f.files.get(unrelated);
    await f.learning.restore();
    {
      f.failMove = true;
      assert.equal(await f.learning.logout(), false);
      assert.equal(envelope(f).selectedId, 42);
      assert.equal(f.files.get(own), original);
      assert.equal(f.files.has(temporary), true);
      assert.equal(f.files.get(unrelated), otherReminder);
      f.failMove = false;
    }
    f.failDelete = own;
    assert.equal(await f.learning.logout(), false);
    assert.equal(envelope(f).selectedId, 43);
    assert.deepEqual(envelope(f).accounts.map(entry => entry.account), [other]);
    assert.equal(f.learning.getSnapshot().account.lntId, 43);
    assert.equal(f.learning.getSnapshot().authenticated, false);
    assert.equal(f.learning.getSnapshot().reminderCleanupFailed, true);
    assert.equal(f.files.get(own), original);
    assert.equal(f.files.get(unrelated), otherReminder);
    const next = restart ? fixture(f.files) : f;
    if (restart) {
      next.failDelete = own;
      await next.learning.restore();
      assert.equal(next.learning.getSnapshot().reminderCleanupFailed, true);
    }
    const app = pages(next);
    app.render();
    const cleanup = app.find(app.profile(), props => props?.title === '清理其他账号提醒数据');
    assert.ok(cleanup);
    assert.equal(app.find(app.profile(), props => props?.title === '清除学校登录数据'), undefined);
    assert.equal(await next.learning.logout(), false);
    next.failDelete = null;
    cleanup.props.onPress();
    app.render();
    await app.find(app.profile(), props => props?.label === '确认清理').props.onPress();
    app.render();
    assert.equal(next.learning.getSnapshot().reminderCleanupFailed, false);
    assert.equal(app.find(app.profile(), props => props?.title === '清理其他账号提醒数据'), undefined);
    assert.equal(next.learning.getSnapshot().account.lntId, 43);
    assert.deepEqual(Array.from(next.learning.getSnapshot().accounts, account => account.lntId), [43]);
    assert.equal(next.learning.getSnapshot().reminders, true);
    assert.equal(next.files.has(own), false);
    assert.equal(next.files.has(temporary), false);
    assert.equal(next.files.get(unrelated), otherReminder);
    assert.deepEqual(next.calls, []);
  }
});

test('the device rejects wrong-account reads, submissions and saves, and never restores mismatched cookies', async () => {
  const other = { ...recoveryAccount, lntId: 43 };
  const f = await boundFixture();
  const previous = f.files.get(cacheName);
  const learning = learningFixture({ account: other });
  await assert.rejects(f.schoolDevice.read('todos', undefined, other), { code: 'AUTH_REQUIRED' });
  await assert.rejects(f.schoolDevice.answerNumber('81', '0007', other), { code: 'AUTH_REQUIRED' });
  await assert.rejects(f.schoolDevice.save(learning), { code: 'AUTH_REQUIRED' });
  assert.deepEqual(f.calls, []);
  assert.equal(f.files.get(cacheName), previous);
  const reopened = fixture(new Map([[cacheName, cacheEnvelope(learning, savedSession(f))]]));
  await reopened.learning.restore();
  assert.deepEqual(reopened.learning.getSnapshot().account, other);
  assert.equal(reopened.learning.getSnapshot().authenticated, false);
  assert.equal(await reopened.learning.refresh(), false);
  assert.deepEqual(reopened.calls, []);
});

test('overlapping learning and cookie writes preserve the latest data and session in either order', async () => {
  for (const cookiesFirst of [false, true]) {
    const f = await boundFixture(), commit = deferred(), committing = deferred();
    const learning = learningFixture({ todosAt: 2000 });
    f.moveGate = commit;
    f.beforeMove = committing.resolve;
    f.handler = async url => response(url, { todo_list: [todo] }, 200, 'application/json', [
      ['Set-Cookie', 'session=rotated-lnt; Path=/; Secure'],
    ]);
    const save = () => f.schoolDevice.save(learning);
    const rotate = () => f.schoolDevice.read('todos', undefined, recoveryAccount);
    const first = (cookiesFirst ? rotate : save)();
    await committing.promise;
    const second = (cookiesFirst ? save : rotate)();
    await tick();
    commit.resolve();
    await Promise.all([first, second]);
    assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
    assert.deepEqual([...f.files.keys()], [cacheName]);
    const reopened = fixture(f.files);
    assert.deepEqual((await reopened.schoolDevice.load()).learning, learning);
    await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.equal(requestCookie(reopened.calls[0]), 'session=rotated-lnt');
  }
});

test('a failed bound-session save reports the affected system and preserves the cache', async () => {
  const f = await boundFixture(learningFixture());
  const before = f.files.get(cacheName);
  f.failMove = true;
  f.handler = async url => response(url, { todo_list: [todo] }, 200, 'application/json', [
    ['Set-Cookie', 'session=rotated-lnt; Path=/; Secure'],
  ]);
  await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'COOKIE_STORAGE', system: 'lnt' });
  assert.equal(f.files.get(cacheName), before);
  assert.equal(f.files.has('school-learning.tmp'), false);
});

test('LNT courses use the selected semester and collect every page before returning', async () => {
  const f = await boundFixture();
  f.handler = async (url, options) => {
    if (!url.endsWith('/api/my-courses')) return;
    assert.equal(options.method, 'POST');
    const body = JSON.parse(options.body);
    assert.deepEqual(body.conditions.semester_id, [9]);
    assert.equal(body.page_size, 100);
    assert.equal(body.fields, 'id,course_code,name,semester_id');
    return response(url, { courses: [{ ...course, id: body.page }], pages: 2, total: 2 });
  };
  for (const semesterId of [undefined, 0, -1, '9', 1.5]) {
    await assert.rejects(f.schoolDevice.read('courses', { semesterId }, recoveryAccount), { code: 'INVALID_SEMESTER' });
  }
  const result = await f.schoolDevice.read('courses', { semesterId: 9 }, recoveryAccount);
  assert.deepEqual(Array.from(result.courses, item => item.id), [1, 2]);
  assert.deepEqual(f.calls.map(call => JSON.parse(call.options.body).page), [1, 2]);
});

test('expired course POST follows the official HTTP redirect chain and replays after durable cookie rotation', async () => {
  const f = await boundFixture();
  const previous = f.files.get(cacheName);
  const identity = 'https://c-identity.xmu.edu.cn/auth/realms/xmu/protocol/cas/login';
  const callback = 'https://c-identity.xmu.edu.cn/auth/realms/xmu/broker/cas-client/endpoint';
  const commit = deferred();
  f.moveGate = commit;
  let attempts = 0;
  f.handler = async url => {
    if (url.endsWith('/my-courses') && attempts++ === 0) return redirect(url, identity, [
      ['Set-Cookie', 'session=; Path=/; Max-Age=0'],
      ['Set-Cookie', 'recovery_hint=test; Path=/; Secure'],
    ]);
    if (url === lntRoot) return redirect(url, identity);
    if (url === identity) return redirect(url, casLogin);
    if (url === casLogin) return redirect(url, callback, [['Set-Cookie', 'TGC=rotated-ids; Path=/authserver; Secure; HttpOnly']]);
    if (url === callback) return redirect(url, lntRoot + 'user/index', [['Set-Cookie', 'KEYCLOAK_IDENTITY=renewed; Path=/auth/; Secure; HttpOnly']]);
    if (url === lntRoot + 'user/index') return response(url, '<html>课程</html>', 200, 'text/html', [
      ['Set-Cookie', 'session=rotated-lnt; Path=/; Secure; HttpOnly'],
      ['Set-Cookie', 'scope=rotated-root; Path=/; Secure; HttpOnly'],
      ['set-cookie', 'scope=rotated-api; Path=/api; Secure; HttpOnly'],
    ]);
  };
  const result = f.schoolDevice.read('courses', { semesterId: 9 }, recoveryAccount);
  void result.catch(() => {});
  await tick();
  try {
    assert.deepEqual(f.calls.slice(1).map(call => call.url), [lntRoot, identity, casLogin, callback, lntRoot + 'user/index']);
    assert.ok(f.calls.slice(1, 6).every(call => (call.options.method ?? 'GET') === 'GET'));
    assert.equal(requestCookie(f.calls[1]), 'recovery_hint=test');
    assert.match(requestCookie(f.calls[2]), /^KEYCLOAK_SESSION=web-identity$/);
    assert.match(requestCookie(f.calls[3]), /^TGC=web-ids$/);
    assert.match(requestCookie(f.calls[4]), /^KEYCLOAK_SESSION=web-identity$/);
    assert.doesNotMatch(requestCookie(f.calls[5]), /(?:^|; )session=/);
    assert.deepEqual(f.cacheMoves, []);
    assert.equal(f.files.get(cacheName), previous);
    assert.equal(attempts, 1);
  } finally { commit.resolve(); }
  assert.deepEqual(Array.from((await result).courses), [course]);
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.equal(attempts, 2);
  assert.equal(f.calls.at(-1).options.method, 'POST');
  assert.equal(f.calls.at(-1).options.body, f.calls[0].options.body);
  assert.equal(f.calls.at(-1).url, f.calls[0].url);
  assert.match(requestCookie(f.calls.at(-1)), /scope=rotated-api.*scope=rotated-root/);

  const reopened = fixture(f.files);
  await reopened.schoolDevice.load();
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  assert.match(requestCookie(reopened.calls[0]), /session=rotated-lnt/);
  assert.match(requestCookie(reopened.calls[0]), /scope=rotated-api.*scope=rotated-root/);
});

test('畅课续登仅在前台到达可信登录表单后提交一次密码，后台提醒只使用 Cookie', async () => {
  for (const background of [true, false]) {
    const f = await boundFixture(), api = apiResponse;
    let attempts = 0;
    f.handler = (url, options) => {
      if (url === rollcallsUrl && ++attempts === 1) return response(url, {}, 401);
      return api(url, options);
    };
    const read = f.schoolDevice.read('rollcalls', undefined, recoveryAccount, background ? new AbortController().signal : undefined);
    if (background) await assert.rejects(read, { code: 'AUTH_REQUIRED', system: 'lnt' });
    else {
      assert.deepEqual(await read, { rollcalls: [] });
      assert.match(requestCookie(f.calls.at(-1)), /session=fixture-lnt/);
    }
    assert.match(requestCookie(f.calls[1]), /cached-lnt/);
    assert.equal(attempts, background ? 1 : 2);
    assert.deepEqual(f.calls.filter(call => call.options.method === 'POST').map(call => call.url), background ? [] : [formUrl]);
  }
});

test('前台刷新取消后，仍在等待续登的后台任务只使用 Cookie', async () => {
  const f = await boundFixture();
  const reachedForm = deferred(), releaseForm = deferred();
  const foreground = new AbortController(), background = new AbortController();
  f.handler = async (url, options) => {
    if (url === rollcallsUrl) return response(url, {}, 401);
    if (url === formUrl && options.method !== 'POST') {
      reachedForm.resolve();
      await releaseForm.promise;
    }
    return apiResponse(url, options);
  };
  const job = assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, background.signal), { code: 'AUTH_REQUIRED' });
  try {
    await reachedForm.promise;
    const reading = assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount, undefined, { signal: foreground.signal }), { code: 'CANCELLED' });
    foreground.abort();
    await reading;
  } finally { releaseForm.resolve(); }
  await job;
  assert.ok(f.calls.every(call => call.options.method !== 'POST'));
});

test('教务课表并发失效只重新登录教务一次，重放一次并保留同期畅课续登结果', async () => {
  const f = await boundFixture(), api = apiResponse;
  const attempts = new Map();
  f.handler = (url, options) => {
    if (url.includes('kfdxnxqcx') || url.includes('getZcxx') || url.includes('/todos')) {
      attempts.set(url, (attempts.get(url) ?? 0) + 1);
      if (attempts.get(url) === 1) return response(url, {}, 401);
    }
    if (url === lntRoot) return redirect(url, '/user/index', [['Set-Cookie', 'session=fresh; Path=/']]);
    if (url.startsWith(lntRoot)) return;
    return api(url, options);
  };
  const [terms, week, todos] = await Promise.all([
    f.schoolDevice.read('jwTerms', undefined, recoveryAccount),
    f.schoolDevice.read('jwWeek', { jwTermCode: '20261' }, recoveryAccount),
    f.schoolDevice.read('todos', undefined, recoveryAccount),
  ]);
  assert.deepEqual([terms, week, todos], [academicTerms, academicWeeks, { todo_list: [todo] }]);
  assert.deepEqual([...attempts.values()], [2, 2, 2]);
  assert.deepEqual(f.calls.filter(call => call.url.startsWith(casLogin) && call.options.method === 'POST').map(call => call.url), [jwFormUrl]);
  assert.equal(f.calls.filter(call => call.url === JW_APP).length, 1);
  const reopened = fixture(f.files);
  await reopened.schoolDevice.load();
  await reopened.schoolDevice.read('jwTerms', undefined, recoveryAccount);
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  assert.equal(requestCookie(reopened.calls[0]), 'GS_SESSIONID=fixture-jw; _WEU=fixture-timetable; JSESSIONID=cached-jw');
  assert.match(requestCookie(reopened.calls[1]), /session=fresh/);
});

test('教务课表会话失效后用已有 CASTGC 恢复并重放一次', async () => {
  const f = apiFixture();
  await loginFixture(f);
  f.calls.length = 0;
  const termsUrl = 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/modules/xskcb/kfdxnxqcx.do';
  let restored = false;
  f.handler = (url, options) => {
    if (url === termsUrl) return restored ? response(url, academicTerms) : redirect(url, jwFormUrl);
    if (url === JW_APP) return redirect(url, jwFormUrl);
    if (url === jwFormUrl) {
      assert.equal(options.method ?? 'GET', 'GET');
      assert.match(new Headers(options.headers).get('cookie'), /CASTGC=fixture-jw/);
      return redirect(url, academicPage);
    }
    if (url === academicPage) {
      restored = true;
      return response(url, '<html>课表</html>', 200, 'text/html', [
        ['Set-Cookie', 'GS_SESSIONID=fresh-jw; Path=/gsapp/'], ['Set-Cookie', '_WEU=fresh-jw; Path=/gsapp/'],
      ]);
    }
  };
  assert.deepEqual(await f.schoolDevice.read('jwTerms', undefined, recoveryAccount), academicTerms);
  assert.deepEqual(f.calls.map(call => call.url), [termsUrl, JW_APP, jwFormUrl, academicPage, termsUrl]);
  assert.match(requestCookie(f.calls.at(-1)), /GS_SESSIONID=fresh-jw; _WEU=fresh-jw/);
});

test('考试续登后重新进入考试应用，重放沿用考试 Cookie 而不带课表 Cookie', async () => {
  const examCas = casLogin + '?service=' + encodeURIComponent(examLanding);
  for (const expired of ['entry', 'entry-form', 'entry-exam-form', 'query', 'cas', 'again']) {
    const directExamForm = expired === 'entry-exam-form';
    const f = apiFixture();
    await loginFixture(f);
    f.handler = url => response(url, academicTerms, 200, 'application/json',
      [['Set-Cookie', 'scope=fixture-jw-root; Path=/gsapp']]);
    await f.schoolDevice.read('jwTerms', undefined, recoveryAccount);
    f.calls.length = 0;
    let attempts = 0, visits = 0;
    f.handler = (url, options) => {
      if (url === examEntry) {
        if (++visits === 1) {
          if (expired === 'entry') return response(url, {}, 401);
          if (expired.startsWith('entry-')) return redirect(url, examCas);
          return redirect(url, examLanding);
        }
        return directExamForm ? redirect(url, examCas) : redirect(url, jwLogin);
      }
      if (url === jwLogin) return redirect(url, jwFormUrl, [['Set-Cookie', 'JSESSIONID=renewed-jw; Path=/']]);
      if (url === jwFormUrl && options.method === 'POST') return redirect(url, examCas,
        [['Set-Cookie', 'CASTGC=renewed-ids; Path=/authserver']]);
      if (url === examCas) {
        if (options.method === 'POST') return redirect(url, examLanding,
          [['Set-Cookie', 'CASTGC=renewed-ids; Path=/authserver']]);
        if (visits === 1 || directExamForm) return response(url, formHtml, 200, 'text/html');
        return redirect(url, examLanding);
      }
      if (url === examLanding) return response(url, '<html>考试安排</html>', 200, 'text/html',
        visits === 1 ? examCookies('old-exam') : examCookies('renewed-exam', 'renewed'));
      if (url === examUrl) {
        attempts++;
        if (visits === 2) {
          const cookies = savedSession(f).jw.cookies;
          assert.ok(cookies.some(cookie => cookie.path === '/jwapp/' && cookie.value === 'renewed-exam'));
          assert.ok(cookies.some(cookie => cookie.path === '/gsapp/' && cookie.value === 'fixture-jw'));
          assert.ok(cookies.some(cookie => cookie.path === '/authserver' && cookie.value === 'renewed-ids'));
        }
        if (visits === 1) return expired === 'cas' ? redirect(url, examCas) : response(url, {}, 401);
        if (expired === 'again') return response(url, {}, 401);
        return response(url, { code: '0', datas: { cxxsksap: { rows: [], totalSize: 0 } } });
      }
      return apiResponse(url, options);
    };
    const result = f.schoolDevice.readExams(recoveryAccount, '20261');
    if (expired === 'again') await assert.rejects(result, { system: 'jw', code: 'AUTH_REQUIRED' });
    else assert.equal((await result).term, '2026-2027-1');
    assert.equal(attempts, expired.startsWith('entry') ? 1 : 2);
    assert.equal(visits, 2);
    assert.deepEqual(f.calls.map(call => call.url), [
      examEntry, ...(expired === 'entry' ? [] : expired.startsWith('entry-') ? [examCas] : [examLanding, examUrl]),
      examEntry, ...(directExamForm ? [examCas, examCas] : [jwLogin, jwFormUrl, jwFormUrl, examCas]), examLanding, examUrl,
    ]);
    assert.equal(requestCookie(f.calls.at(-1)), `GS_SESSIONID=renewed-exam; _WEU=renewed${directExamForm ? '' : '; JSESSIONID=renewed-jw'}`);
    assert.deepEqual(f.calls.filter(call => call.url.startsWith(casLogin) && call.options.method === 'POST').map(call => call.url),
      [directExamForm ? examCas : jwFormUrl]);
    assert.ok(f.calls.every(call => !call.url.startsWith(lntRoot)));
    const reopened = fixture(f.files);
    await reopened.schoolDevice.load();
    await reopened.schoolDevice.read('jwTerms', undefined, recoveryAccount);
    assert.equal(requestCookie(reopened.calls[0]),
      `GS_SESSIONID=fixture-jw; _WEU=fixture-timetable; scope=fixture-jw-root${directExamForm ? '' : '; JSESSIONID=renewed-jw'}`);
  }
});

test('共享周历续登已用掉考试和课表的同一轮续登额度', async () => {
  const f = await boundFixture(learningFixture({ refreshSchedule: true }));
  await f.learning.restore();
  const calendarPaused = deferred(), resumeCalendar = deferred();
  let terms = 0;
  f.handler = async (url, options) => {
    if (url.includes('kfdxnxqcx') && ++terms === 1) {
      calendarPaused.resolve();
      await resumeCalendar.promise;
      return response(url, {}, 401);
    }
    if (url === examEntry) return redirect(url, examLanding);
    if (url === examLanding) return response(url, '<html>考试安排</html>', 200, 'text/html', examCookies());
    if (url === examUrl || url.endsWith('/queryXspkjg.do')) return response(url, {}, 401);
    return apiResponse(url, options);
  };
  const exam = f.learning.refreshExams();
  await Promise.race([calendarPaused.promise, exam.then(() => assert.fail('考试未查询教务学期'))]);
  const schedule = f.learning.refresh();
  await tick();
  resumeCalendar.resolve();
  assert.deepEqual(await Promise.all([exam, schedule]), [false, false]);
  assert.equal(terms, 2);
  assert.equal(f.calls.filter(call => call.url.includes('getZcxx.do')).length, 1);
  assert.equal(f.calls.filter(call => call.url === examUrl).length, 1);
  assert.equal(f.calls.filter(call => call.url.endsWith('/queryXspkjg.do')).length, 1);
  assert.deepEqual(f.calls.filter(call => call.url.startsWith(casLogin) && call.options.method === 'POST').map(call => call.url), [jwFormUrl]);
  assert.equal(f.learning.getSnapshot().examMessage, '教务登录失效，请稍后重试');
  assert.equal(f.learning.getSnapshot().message, '教务登录失效，请稍后重试');
});

test('a denied exam renewal does not block a concurrent timetable request', async () => {
  const f = await boundFixture();
  const renewalStarted = deferred(), finishRenewal = deferred();
  let visits = 0;
  f.handler = async (url, options) => {
    if (url === examEntry) {
      if (++visits === 1) return redirect(url, examLanding);
      renewalStarted.resolve();
      await finishRenewal.promise;
      return response(url, '<html>拒绝</html>', 403, 'text/html');
    }
    if (url === examLanding) return response(url, '<html>考试安排</html>', 200, 'text/html', examCookies());
    if (url === examUrl) return response(url, {}, 401);
    return apiResponse(url, options);
  };
  const exam = assert.rejects(f.schoolDevice.readExams(recoveryAccount, '20261'), { code: 'EXAM_ACCESS_DENIED' });
  await Promise.race([renewalStarted.promise, exam.then(() => assert.fail('未进入考试续登'))]);
  const timetable = f.schoolDevice.read('jwTerms', undefined, recoveryAccount);
  finishRenewal.resolve();
  await exam;
  assert.deepEqual(await timetable, academicTerms);
  assert.equal(f.calls.filter(call => call.url.includes('kfdxnxqcx')).length, 1);
});

test('考试与课表并发失效，课表续登完成后考试先预热再重放', async () => {
  for (const pausedUrl of [examLanding, examUrl]) {
    const f = await boundFixture(learningFixture({ refreshSchedule: true }));
    await f.learning.restore();
    const calendarPaused = deferred(), resumeCalendar = deferred();
    const examPaused = deferred(), resumeExam = deferred();
    let visits = 0, scheduleAttempts = 0;
    f.handler = async (url, options) => {
      if (url.includes('kfdxnxqcx')) {
        calendarPaused.resolve();
        await resumeCalendar.promise;
      }
      if (url === examEntry) {
        visits++;
        return redirect(url, examLanding);
      }
      if (url === pausedUrl && visits === 1) {
        examPaused.resolve();
        await resumeExam.promise;
      }
      if (url === examLanding) return response(url, '<html>考试安排</html>', 200, 'text/html',
        examCookies(visits === 1 ? 'old-exam' : 'fresh-exam'));
      if (url === examUrl) {
        if (visits === 1) return response(url, {}, 401);
        return response(url, { code: '0', datas: { cxxsksap: { rows: [], totalSize: 0 } } });
      }
      if (url.endsWith('/queryXspkjg.do') && ++scheduleAttempts === 1) return response(url, {}, 401);
      return apiResponse(url, options);
    };
    const schedule = f.learning.refresh();
    let exam;
    try {
      await Promise.race([calendarPaused.promise, schedule.then(() => assert.fail('刷新未查询教务学期'))]);
      exam = f.learning.refreshExams();
      await tick();
      resumeCalendar.resolve();
      await Promise.race([examPaused.promise, exam.then(() => assert.fail(`考试未请求 ${pausedUrl}`))]);
      assert.equal(await schedule, true);
    } finally {
      resumeCalendar.resolve();
      resumeExam.resolve();
    }
    assert.equal(await exam, true);
    assert.equal(f.calls.filter(call => call.url.includes('kfdxnxqcx')).length, 1);
    assert.equal(f.calls.filter(call => call.url.includes('getZcxx.do')).length, 1);
    assert.equal(scheduleAttempts, 2);
    assert.equal(visits, 2);
    assert.deepEqual(f.calls.filter(call => call.url === examUrl).map(requestCookie), [
      ...(pausedUrl === examUrl ? ['GS_SESSIONID=old-exam; _WEU=fixture; JSESSIONID=cached-jw'] : []),
      'GS_SESSIONID=fresh-exam; _WEU=fixture; JSESSIONID=cached-jw',
    ]);
    assert.deepEqual(f.calls.filter(call => call.url.startsWith(casLogin) && call.options.method === 'POST').map(call => call.url), [jwFormUrl]);
  }
});

test('未确认的 IDS 拒绝按系统报告并记录脱敏诊断，保留学习数据和另一系统', async () => {
  for (const system of ['jw', 'lnt']) {
    const f = await boundFixture(), api = apiResponse;
    const before = f.files.get(cacheName);
    f.handler = (url, options) => {
      if (url.includes(system === 'jw' ? 'kfdxnxqcx' : '/todos')) return redirect(url, casLogin);
      if (url.startsWith(casLogin) && options.method === 'POST') return response(url, '<div id="showErrorTip">账号或密码错误</div>', 200, 'text/html');
      return api(url, options);
    };
    await assert.rejects(f.schoolDevice.read(system === 'jw' ? 'jwTerms' : 'todos', undefined, recoveryAccount),
      { system, code: 'AUTH_FAILED' });
    await f.schoolDevice.read(system === 'jw' ? 'todos' : 'jwTerms', undefined, recoveryAccount);
    assert.equal(f.calls.filter(call => call.url.startsWith(casLogin) && call.options.method === 'POST').length, 1);
    assert.equal(f.files.get(cacheName), before);
    assert.ok(f.runtimeRecords.some(([op, result, duration, status, code]) =>
      op === 'renewal' && result === 'failed' && duration >= 0 && status === 200 && code === 'AUTH_FAILED'));
    assert.doesNotMatch(JSON.stringify(f.runtimeRecords), /fixture-user|模拟|cached-lnt/);
  }
});

test('畅课和考试续登遇到 IDS 拒绝时保留缓存并显示官方原文', async () => {
  for (const system of ['lnt', 'exam']) {
    const f = await boundFixture(), app = pages(f);
    await f.schoolDevice.saveExams(recoveryAccount, { term: '2026-2027-1', rows: [] });
    await f.learning.restore();
    const before = f.files.get(cacheName);
    const form = system === 'lnt' ? formUrl : jwFormUrl;
    f.handler = (url, options) => {
      if (system === 'lnt' && url.startsWith(lntRoot + 'api/')) return response(url, {}, 401);
      if (url === examEntry) return redirect(url, jwLogin);
      if (url === jwLogin) return redirect(url, jwFormUrl);
      if (url === form && options.method === 'POST') return response(url, rejectedCredentialsHtml, 401, 'text/html');
      if (url === form) return response(url, formHtml, 200, 'text/html');
      return apiResponse(url, options);
    };
    assert.equal(await (system === 'lnt' ? f.learning.refresh() : f.learning.refreshExams()), false);
    const data = app.render().data;
    assert.equal(system === 'lnt' ? data.message : data.examMessage, '您提供的用户名或者密码有误');
    assert.equal(data.authenticated, true);
    assert.equal(data.loggingIn, false);
    assert.deepEqual(app.navigations, []);
    assert.equal(f.files.get(cacheName), before);
    assert.deepEqual(f.calls.filter(call => call.url.startsWith(casLogin) && call.options.method === 'POST').map(call => call.url), [form]);
    assert.ok(f.runtimeRecords.some(([op, result, , status, code]) =>
      op === 'renewal' && result === 'failed' && status === 401 && code === 'AUTH_FAILED'));
    assert.doesNotMatch(JSON.stringify(f.runtimeRecords), /fixture-user|模拟|您提供的用户名或者密码有误/);
  }
});

test('迟到的并发失效响应复用同一轮登录失败，独立新请求可以重试', async () => {
  const f = await boundFixture(), late = deferred(), api = apiResponse;
  f.handler = async (url, options) => {
    if (url === rollcallsUrl) await late.promise;
    if (url.startsWith(lntRoot + 'api/')) return response(url, {}, 401);
    if (options.method === 'POST') return response(url, '<div id="showErrorTip">密码错误</div>', 200, 'text/html');
    return api(url, options);
  };
  const first = f.schoolDevice.read('todos', undefined, recoveryAccount);
  const second = f.schoolDevice.read('rollcalls', undefined, recoveryAccount);
  await assert.rejects(first, { system: 'lnt', code: 'AUTH_FAILED' });
  late.resolve();
  await assert.rejects(second, { system: 'lnt', code: 'AUTH_FAILED' });
  assert.equal(f.calls.filter(call => call.url.startsWith(casLogin) && call.options.method === 'POST').length, 1);
  f.handler = null;
  assert.deepEqual(await f.schoolDevice.read('todos', undefined, recoveryAccount), { todo_list: [todo] });
});

test('跨系统跳转不会触发教务密码登录，考试和签到错误携带所属系统', async () => {
  const f = await boundFixture();
  f.handler = url => redirect(url, lntRoot);
  await assert.rejects(f.schoolDevice.read('jwTerms', undefined, recoveryAccount), { system: 'jw', code: 'HTTP_ERROR' });
  assert.equal(f.calls.length, 1);
  await assert.rejects(f.schoolDevice.readExams(recoveryAccount, '异常学期'), { system: 'jw', code: 'INVALID_EXAM_TERM' });
  f.handler = url => response(url, {}, 401);
  await assert.rejects(f.schoolDevice.answerNumber('81', '0007', recoveryAccount), { system: 'lnt', code: 'AUTH_REQUIRED' });
  assert.equal(f.calls.length, 2);
});

test('畅课恢复落地但未获得业务 Cookie 时不重放、不覆盖缓存', async () => {
  const f = await boundFixture();
  const before = f.files.get(cacheName);
  f.handler = url => url.includes('/todos') ? response(url, {}, 401, 'application/json',
    [['Set-Cookie', 'session=; Path=/; Max-Age=0']]) : undefined;
  await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { system: 'lnt', code: 'INVALID_RESPONSE' });
  assert.deepEqual(requestPaths(f), ['/api/todos', '/', '/user/index']);
  assert.equal(f.files.get(cacheName), before);
});

test('首次读取中续登只更新内存，最终连同学习数据一次保存', async () => {
  const f = apiFixture();
  const lnt = await f.schoolDevice.openSession('lnt', credentials);
  const jw = await f.schoolDevice.openSession('jw', credentials);
  const { account } = await f.schoolDevice.bindSessions(credentials, { lnt, jw });
  let reads = 0;
  f.handler = url => {
    if (url.includes('/todos') && ++reads === 1) return response(url, {}, 401);
    if (url === lntRoot) return redirect(url, '/user/index', [['Set-Cookie', 'session=renewed; Path=/']]);
  };
  assert.deepEqual(await f.schoolDevice.read('todos', undefined, account), { todo_list: [todo] });
  assert.equal(f.files.size, 0);
  await f.schoolDevice.save(learningFixture());
  assert.deepEqual(f.cacheMoves, [cacheName]);
  const reopened = fixture(f.files);
  await reopened.schoolDevice.load();
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  await reopened.schoolDevice.read('jwTerms', undefined, recoveryAccount);
  assert.deepEqual(reopened.calls.map(requestCookie), ['session=renewed', 'GS_SESSIONID=fixture-jw; _WEU=fixture-timetable']);
});

test('课程分页共用一次续登额度，后页再次失效时结束本次读取', async () => {
  const f = await boundFixture();
  const pages = [];
  f.handler = (url, options) => {
    if (!url.endsWith('/my-courses')) return;
    pages.push(JSON.parse(options.body).page);
    return pages.length === 2 ? response(url, { courses: [course], pages: 2, total: 2 }) : response(url, {}, 401);
  };
  await assert.rejects(f.schoolDevice.read('courses', { semesterId: 9 }, recoveryAccount), { code: 'AUTH_REQUIRED', system: 'lnt' });
  assert.deepEqual(pages, [1, 1, 2]);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
});

test('畅课旧 Cookie 导航返回 HTTP 错误时结束续登，不再从空会话请求或提交密码', async () => {
  for (const status of [401, 403, 503]) {
    const f = await boundFixture();
    let attempts = 0;
    f.handler = (url, options) => {
      if (url.includes('/todos') && ++attempts === 1) return response(url, {}, 401);
      if (url === lntRoot && new Headers(options.headers).has('Cookie')) return response(url, {}, status);
      return apiResponse(url, options);
    };
    const reading = f.schoolDevice.read('todos', undefined, recoveryAccount);
    await assert.rejects(reading, { system: 'lnt', code: 'HTTP_ERROR', httpStatus: status });
    assert.deepEqual(requestPaths(f), ['/api/todos', '/']);
    assert.equal(attempts, 1);
  }
});

test('畅课恢复网络失败保留账号和教务会话，返回所属系统且不提交密码', async () => {
  const f = await boundFixture();
  const saved = f.files.get(cacheName);
  f.handler = url => {
    if (url.includes('/todos')) return response(url, {}, 401);
    if (url === lntRoot) throw Error('offline');
  };
  await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { system: 'lnt', code: 'NETWORK' });
  assert.deepEqual(await f.schoolDevice.read('jwTerms', undefined, recoveryAccount), academicTerms);
  assert.equal(f.files.get(cacheName), saved);
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls.every(call => !call.url.startsWith(casLogin) || call.options.method !== 'POST'));
});

test('the original LNT query decides renewal without a separate profile request', async () => {
  const f = await boundFixture();
  f.handler = async url => {
    if (url.endsWith('/profile')) return response(url, {}, 503);
    if (url.includes('/todos')) return response(url, {}, 401);
  };
  await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'AUTH_REQUIRED' });
  assert.deepEqual(requestPaths(f), ['/api/todos', '/', '/user/index', '/api/todos']);
});

test('concurrent LNT reads share recovery, keep valid successes and replay only expiry results once', async () => {
  const f = await boundFixture(), late = deferred(), recovery = deferred(), sent = new Map();
  const validHistory = { rollcalls: [{ rollcall_id: 61, rollcall_time: '2026-11-08T08:00:00+08:00', title: '课堂签到', student_status: 'on_call', status: 'on_call_fine' }] };
  f.handler = async url => {
    if (url === lntRoot) await recovery.promise;
    if (!url.includes('/student/')) return;
    const courseId = Number(new URL(url).pathname.split('/')[3]);
    const count = (sent.get(courseId) ?? 0) + 1;
    sent.set(courseId, count);
    if (count === 1 && courseId >= 5) await late.promise;
    if (count === 1 && courseId === 6) return response(url, validHistory, 200, 'application/json', [['Set-Cookie', 'session=stale; Path=/; Secure']]);
    if (count === 1 || courseId === 5) return response(url, {}, 401);
  };
  const requests = [3, 4, 5, 6].map(courseId => f.schoolDevice.read('history', { courseId }, recoveryAccount));
  const rejected = assert.rejects(requests[2], { code: 'AUTH_REQUIRED' });
  await tick();
  recovery.resolve();
  await Promise.all(requests.slice(0, 2));
  late.resolve();
  await rejected;
  assert.deepEqual(await requests[3], validHistory);
  assert.deepEqual([...sent.values()], [2, 2, 2, 1]);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.equal(CookieJar.deserializeSync(savedSession(f).lnt).getCookieStringSync(lntRoot), 'session=cached-lnt');
});


test('a late rejection from a replaced session preserves the current session', async () => {
  const f = await boundFixture(), retried = deferred(), late = deferred(), counts = new Map();
  f.handler = async url => {
    if (!url.includes('/student/')) return;
    const courseId = Number(new URL(url).pathname.split('/')[3]);
    const count = (counts.get(courseId) ?? 0) + 1;
    counts.set(courseId, count);
    if (count === 1) return response(url, {}, 401);
    if (courseId === 3) {
      retried.resolve();
      await late.promise;
      return response(url, {}, 401);
    }
    return response(url, { rollcalls: [] });
  };
  const stale = assert.rejects(f.schoolDevice.read('history', { courseId: 3 }, recoveryAccount), { code: 'CANCELLED' });
  await retried.promise;
  try {
    await f.schoolDevice.read('history', { courseId: 4 }, recoveryAccount);
  } finally { late.resolve(); }
  await stale;
  assert.deepEqual((await f.schoolDevice.load()).account, recoveryAccount);
  await f.schoolDevice.read('todos', undefined, recoveryAccount);
});

test('refresh homework and semester expiry share one renewal before courses and batch save', async () => {
  const f = await boundFixture(learningFixture()), renewal = deferred(), bothStarted = deferred(), counts = new Map();
  await f.learning.restore();
  f.handler = async url => {
    if (url === lntRoot) await renewal.promise;
    if (!url.endsWith('/api/activities/7') && !url.endsWith('/api/semesters')) return;
    const count = (counts.get(url) ?? 0) + 1;
    counts.set(url, count);
    if (count === 1) {
      if (counts.size === 2) bothStarted.resolve();
      await bothStarted.promise;
      return response(url, {}, 401);
    }
    if (url.endsWith('/api/activities/7')) return response(url, { ...todo, data: { description: '正文' }, uploads: [] });
  };
  const refreshing = f.learning.refresh();
  await tick();
  try {
    assert.deepEqual([...counts.values()], [1, 1]);
    assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
    assert.deepEqual(f.cacheMoves, []);
  } finally { renewal.resolve(); }
  assert.equal(await refreshing, true);
  assert.deepEqual([...counts.values()], [2, 2]);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
  assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
  assert.equal(f.learning.getSnapshot().todos[0].detail.description, '正文');
});

test('each attendance PUT waits for durable recovery and an expired write is never replayed', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: 0, speed: 0 };
  for (const submit of [
    device => device.answerNumber('81', '0007', recoveryAccount),
    device => device.submitQr('83', 'opaque', recoveryAccount),
    device => device.submitLocation('82', position, recoveryAccount),
  ]) {
    const f = await boundFixture();
    const commit = deferred();
    f.moveGate = commit;
    let expired = true;
    f.handler = async (url, options) => {
      if (url.includes('/todos') && expired) { expired = false; return response(url, {}, 401); }
      if (options.method === 'PUT') return response(url, {}, 401);
    };
    const read = f.schoolDevice.read('todos', undefined, recoveryAccount);
    void read.catch(() => {});
    await tick();
    const answer = assert.rejects(submit(f.schoolDevice), { code: 'AUTH_REQUIRED' });
    void answer.catch(() => {});
    await tick();
    try {
      assert.deepEqual(f.cacheMoves, []);
      assert.equal(f.calls.some(call => call.options.method === 'PUT'), false);
    } finally { commit.resolve(); }
    await read;
    await answer;
    assert.equal(f.calls.filter(call => call.options.method === 'PUT').length, 1);
    assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
  }
});

test('recovery waits for an in-flight attendance PUT to settle', async () => {
  const f = await boundFixture(), put = deferred();
  let expired = true;
  f.handler = async (url, options) => {
    if (options.method === 'PUT') { await put.promise; return response(url, { success: true }); }
    if (url.includes('/todos') && expired) { expired = false; return response(url, {}, 401); }
  };
  const answer = f.schoolDevice.answerNumber('81', '0007', recoveryAccount);
  const read = f.schoolDevice.read('todos', undefined, recoveryAccount);
  await tick();
  try { assert.equal(f.calls.some(call => call.url === lntRoot), false); }
  finally { put.resolve(); }
  assert.equal((await answer).result, 'success');
  await read;
  assert.equal(f.calls.filter(call => call.options.method === 'PUT').length, 1);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
});

test('a timed-out attendance PUT stays in flight until the transport settles', async () => {
  const timers = new Map(), put = deferred();
  const f = await boundFixture(undefined, { timers: {
    setTimeout(fn) { const key = Symbol(); timers.set(key, fn); return key; },
    clearTimeout(key) { timers.delete(key); },
  } });
  let expired = true;
  f.handler = async (url, options) => {
    if (options.method === 'PUT') { await put.promise; return response(url, { success: true }); }
    if (url.includes('/todos') && expired) { expired = false; return response(url, {}, 401); }
  };
  const answer = assert.rejects(f.schoolDevice.answerNumber('81', '0007', recoveryAccount), { code: 'TIMEOUT' });
  void answer.catch(() => {});
  await tick();
  const [writeDeadline] = timers.values();
  const read = f.schoolDevice.read('todos', undefined, recoveryAccount);
  await tick();
  try {
    writeDeadline();
    assert.equal(f.calls.find(call => call.options.method === 'PUT').options.signal.aborted, true);
    assert.equal(await Promise.race([answer.then(() => 'rejected'), tick().then(() => 'pending')]), 'pending');
    assert.equal(f.calls.some(call => call.url === lntRoot), false);
  } finally { put.resolve(); }
  await answer;
  await read;
  assert.equal(f.calls.filter(call => call.options.method === 'PUT').length, 1);
  assert.equal(f.calls.filter(call => call.url === lntRoot).length, 1);
  assert.equal(timers.size, 0);
});

test('failed renewal or an expired retry keeps the confirmed learning batch', async () => {
  for (const failure of ['service', 'write', 'move', 'expired todos', 'expired history', 'expired term']) {
    const cache = learningFixture({ historyAt: 1000 });
    const f = await boundFixture(cache);
    const raw = f.files.get(cacheName);
    const replayed = failure.startsWith('expired');
    f.failWrite = failure === 'write';
    f.failMove = failure === 'move';
    f.handler = url => {
      if (url.startsWith(lntRoot + 'api/')) return response(url, {}, 401, 'application/json', [['Set-Cookie', 'session=; Path=/; Max-Age=0']]);
      if (url === lntRoot) return failure === 'service' ? response(url, {}, 503)
        : redirect(url, '/user/index', [['Set-Cookie', 'session=renewed; Path=/; Secure']]);
    };
    const read = failure === 'expired history' ? f.schoolDevice.read('history', { courseId: 3 }, recoveryAccount)
      : failure === 'expired term' ? f.schoolDevice.read('lntTerms', undefined, recoveryAccount) : f.schoolDevice.read('todos', undefined, recoveryAccount);
    await assert.rejects(read, { system: 'lnt', code: replayed ? 'AUTH_REQUIRED' : failure === 'service' ? 'HTTP_ERROR' : 'COOKIE_STORAGE' });
    assert.deepEqual(await f.schoolDevice.read('jwTerms', undefined, recoveryAccount), academicTerms);
    assert.deepEqual((await fixture(f.files).schoolDevice.load()).learning, cache);
    const queries = f.calls.filter(call => call.url.startsWith(lntRoot + 'api/'));
    assert.equal(queries.length, replayed ? 2 : 1);
    if (replayed) assert.match(requestCookie(queries[1]), /session=renewed/);
    else assert.equal(f.files.get(cacheName), raw);
    assert.equal(requestCookie(f.calls.find(call => call.url === lntRoot)), '');
    assert.equal(f.files.has('school-learning.tmp'), false);
  }
});

test('HTTP recovery stops at interactive login or a destination outside the redirect allowlist', async () => {
  for (const location of [casLogin, 'https://c-mobile.xmu.edu.cn/', 'https://jw.xmu.edu.cn/', 'https://other.xmu.edu.cn/', 'https://ids.xmu.edu.cn.example.invalid/']) {
    const f = await boundFixture();
    const saved = f.files.get(cacheName);
    f.handler = async url => url.includes('/todos') ? response(url, {}, 401)
      : url === lntRoot ? redirect(url, location)
      : response(url, '<form><input id="pwdEncryptSalt" type="hidden"><input type="password"></form>', 200, 'text/html');
    await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount));
    assert.deepEqual(requestPaths(f), ['/api/todos', '/', ...(location === casLogin ? ['/authserver/login'] : [])]);
    assert.equal(f.files.get(cacheName), saved);
    assert.deepEqual(f.cacheMoves, []);
    assert.equal(f.calls.some(call => call.options.method === 'POST'), false);
  }
});

test('recovery timeout retains the previous session on restart after a late school response', async () => {
  for (const stalledUrl of [lntRoot, lntRoot + 'user/index']) {
    const timers = new Map(), gate = deferred();
    const f = await boundFixture(undefined, { timers: {
      setTimeout(fn, delay) { const key = Symbol(); timers.set(key, { fn, delay }); return key; },
      clearTimeout(key) { timers.delete(key); },
    } });
    const previous = f.files.get(cacheName);
    f.handler = async url => {
      if (url.includes('/todos')) return response(url, {}, 401);
      if (url === stalledUrl) await gate.promise;
    };
    const read = assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'TIMEOUT', system: 'lnt' });
    void read.catch(() => {});
    await tick();
    const [deadline] = timers.values();
    try {
      assert.equal(f.calls.at(-1).url, stalledUrl);
      assert.deepEqual(f.cacheMoves, []);
      assert.equal(deadline.delay, 30_000);
      deadline.fn();
      assert.equal(await Promise.race([read.then(() => 'rejected'), tick().then(() => 'pending')]), 'rejected');
      assert.equal(f.calls.at(-1).options.signal.aborted, true);
      assert.equal(f.files.get(cacheName), previous);
    } finally { gate.resolve(); }
    await tick();
    assert.equal(f.calls.filter(call => call.url.includes('/todos')).length, 1);
    assert.deepEqual(f.cacheMoves, []);
    assert.equal(timers.size, 0);
    const reopened = fixture(f.files);
    assert.deepEqual(JSON.parse(JSON.stringify((await reopened.schoolDevice.load()).account)), recoveryAccount);
    await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.match(requestCookie(reopened.calls[0]), /session=cached-lnt/);
  }
});

test('a renewal that crosses its deadline during staging keeps the prior session and skips replay', async () => {
  let now = Date.now();
  class Clock extends Date { static now() { return now; } }
  const f = await boundFixture(learningFixture(), { timers: { Date: Clock } });
  const previous = f.files.get(cacheName);
  const stage = deferred();
  f.writeGate = stage;
  f.handler = async url => {
    if (url.includes('/todos')) return response(url, {}, 401);
    if (url === lntRoot) return redirect(url, '/user/index', [['Set-Cookie', 'session=late; Path=/; Secure']]);
  };
  const read = assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'TIMEOUT', system: 'lnt' });
  await tick();
  now += 30_001;
  stage.resolve();
  await read;
  assert.equal(f.calls.filter(call => call.url.includes('/todos')).length, 1);
  assert.deepEqual(f.cacheMoves, []);
  assert.equal(f.files.get(cacheName), previous);
  assert.equal(f.files.has('school-learning.tmp'), false);
  const reopened = fixture(f.files);
  await reopened.schoolDevice.load();
  await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
  assert.match(requestCookie(reopened.calls[0]), /session=cached-lnt/);
});

test('a dispatched renewal replacement settles past the deadline before retrying or reporting disk failure', async () => {
  for (const failMove of [false, true]) {
    let now = Date.now();
    class Clock extends Date { static now() { return now; } }
    const timers = new Map(), gate = deferred();
    const f = await boundFixture(undefined, { timers: {
      Date: Clock,
      setTimeout(fn) { const key = Symbol(); timers.set(key, fn); return key; },
      clearTimeout(key) { timers.delete(key); },
    } });
    f.moveGate = gate;
    f.failMove = failMove;
    let attempts = 0;
    f.handler = async url => {
      if (url.includes('/todos') && ++attempts === 1) return response(url, {}, 401);
      if (url === lntRoot) return redirect(url, '/user/index', [['Set-Cookie', 'session=renewed; Path=/; Secure']]);
    };
    const read = f.schoolDevice.read('todos', undefined, recoveryAccount);
    const outcome = failMove ? assert.rejects(read, { code: 'COOKIE_STORAGE' }) : read;
    void outcome.catch(() => {});
    await tick();
    try {
      assert.equal(f.files.has('school-learning.tmp'), true);
      assert.equal(timers.size, 0, 'the renew deadline ends at dispatch');
      now += 30_001;
      assert.equal(attempts, 1);
    } finally { gate.resolve(); }
    await outcome;
    assert.equal(attempts, failMove ? 1 : 2);
    assert.deepEqual(f.cacheMoves, failMove ? [] : [cacheName]);
    assert.equal(f.files.has('school-learning.tmp'), false);
    const reopened = fixture(f.files);
    await reopened.schoolDevice.load();
    await reopened.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.equal(requestCookie(reopened.calls[0]), `session=${failMove ? 'cached-lnt' : 'renewed'}`);
  }
});

test('logout aborts navigation and drains dispatched replacements without publishing late cookies', async () => {
  for (const stalledUrl of [lntRoot, lntRoot + 'user/index', null]) {
    const gate = deferred();
    const f = await boundFixture();
    await f.learning.restore();
    if (!stalledUrl) f.moveGate = gate;
    f.handler = async url => {
      if (url.includes('/todos')) return response(url, {}, 401);
      if (url === stalledUrl) await gate.promise;
    };
    const read = assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code: 'CANCELLED' });
    void read.catch(() => {});
    await tick();
    const answer = assert.rejects(f.schoolDevice.answerNumber('81', '0007', recoveryAccount), { code: 'CANCELLED' });
    void answer.catch(() => {});
    const logout = f.learning.logout();
    await tick();
    try {
      if (stalledUrl) assert.equal(f.calls.at(-1).options.signal.aborted, true);
      else {
        assert.deepEqual(f.cacheMoves, []);
        assert.equal(envelope(f).selectedId, recoveryAccount.lntId);
        assert.equal(f.files.has('school-learning.tmp'), true);
      }
    } finally { gate.resolve(); }
    await Promise.all([read, answer]);
    assert.equal(await logout, true);
    assert.deepEqual(f.cacheMoves, stalledUrl ? [cacheName] : [cacheName, cacheName]);
    assert.deepEqual(envelope(f).accounts, []);
    assert.equal(f.calls.filter(call => call.url.includes('/todos')).length, 1);
    assert.equal(f.calls.some(call => call.options.method === 'PUT'), false);
  }
});

test('invalid or failed later course pages retain the entire saved learning batch', async () => {
  const f = fixture(), login = loginFixture(f);
  assert.equal(await login, true);
  const before = f.learning.getSnapshot(), saved = f.files.get('school-learning.json');
  for (const failure of ['network', 'shape', 'changed-pages', 'missing-course', 'oversized-page']) {
    f.handler = async (url, options) => {
      if (!url.endsWith('/api/my-courses')) return;
      const { page } = JSON.parse(options.body);
      if (failure === 'oversized-page') return response(url, { courses: Array.from({ length: 101 }, (_, index) => ({ ...course, id: index + 1 })), pages: 1, total: 101 });
      if (page === 1) return response(url, { courses: [course], pages: 2, total: 2 });
      if (failure === 'network') throw Error('NETWORK');
      return response(url, failure === 'shape' ? {} : { courses: failure === 'missing-course' ? [] : [{ ...course, id: 4 }], pages: failure === 'changed-pages' ? 1 : 2, total: 2 });
    };
    assert.equal(await f.learning.refresh(), false, failure);
    assert.deepEqual(selectedEntry(f).learning.courses, JSON.parse(JSON.stringify(before.courses)));
    for (const key of ['account', 'term', 'courses', 'coursesAt', 'schedule', 'scheduleAt', 'history', 'historyAt']) {
      assert.strictEqual(f.learning.getSnapshot()[key], before[key], failure + ':' + key);
    }
  }
});

test('课表只在明确失效时重新登录，失败后仍可读取畅课', async () => {
  for (const [status, location, expired] of [[401, null, true], [302, casLogin, true], [302, '/maintenance', false], [302, null, false], [403, null, false], [404, null, false]]) {
    const f = await boundFixture(), api = apiResponse;
    f.handler = (url, options) => url.endsWith('queryXspkjg.do') ? location ? redirect(url, location) : response(url, {}, status) : api(url, options);
    await assert.rejects(f.schoolDevice.read('jwSchedule', { jwTermCode: '20261' }, recoveryAccount),
      { system: 'jw', code: expired ? 'AUTH_REQUIRED' : 'HTTP_ERROR', httpStatus: status });
    assert.equal(f.calls.filter(call => call.url === JW_APP).length, expired ? 1 : 0);
    const attempts = f.calls.filter(call => call.url.endsWith('queryXspkjg.do'));
    assert.equal(attempts.length, expired ? 2 : 1);
    assert.ok(attempts.every(call => call.options.method === 'POST' && call.options.body === 'XNXQDM=20261'));
    assert.deepEqual(await f.schoolDevice.read('todos', undefined, recoveryAccount), { todo_list: [todo] });
  }
});

test('failed file replacement keeps the old cache and removes temporary data', async () => {
  const previous = { version: 1, refreshSchedule: false };
  const replacement = { version: 1, refreshSchedule: true };
  const f = fixture(new Map([[cacheName, cacheEnvelope(previous)]]));
  f.failMove = true;
  await assert.rejects(f.schoolDevice.saveSettings({ refreshSchedule: true }), { code: 'CACHE_STORAGE' });
  assert.equal(f.files.get(cacheName), cacheEnvelope(previous));
  assert.equal((await f.schoolDevice.load()).settings.refreshSchedule, false);
  assert.equal(f.files.has('school-learning.tmp'), false);
  f.failMove = false; await f.schoolDevice.saveSettings({ refreshSchedule: true });
  assert.equal((await f.schoolDevice.load()).settings.refreshSchedule, true);
});
test('the profile cleanup clears an invalid cache and enables official login', async () => {
  const f = fixture(new Map([[cacheName, '{invalid-json'], ['school-reminders-42.json', '{}'], ['school-reminders-43.tmp', '{}'],
    ['unrelated.json', '{}']])), app = pages(f);
  await f.learning.restore();
  const context = app.render();
  assert.equal(context.data.authenticated, false);
  assert.match(context.data.message, /学校本机数据读取失败/);
  assert.deepEqual(f.calls, []);
  assert.equal(app.find(app.settings(), props => props?.title === '清除学校登录数据'), undefined);
  app.find(app.profile(), props => props?.title === '清除学校登录数据').props.onPress();
  app.render();
  f.failDelete = 'school-reminders-42.json';
  await app.find(app.profile(), props => props?.label === '确认退出').props.onPress();
  assert.match(app.render().data.message, /本机数据清理失败/);
  assert.ok(app.find(app.profile(), props => props?.title === '清除学校登录数据'));
  f.failDelete = null;
  await app.find(app.profile(), props => props?.label === '确认退出').props.onPress();
  await tick();
  assert.equal(f.files.has(cacheName), false);
  assert.deepEqual([...f.files.keys()], ['unrelated.json']);
  assert.deepEqual(app.navigations, [], 'logout stays on the existing profile tab');
  app.render();
  assert.equal(await loginFixture(f), true);
});
test('首次 API 登录保存失败可重试，不能写入未提交的账号和密码', async () => {
  const saved = cacheEnvelope(learningFixture());
  for (const cached of [false, true]) {
    const f = fixture(cached ? new Map([[cacheName, saved]]) : undefined);
    await f.learning.restore();
    f.failMove = true;
    assert.equal(await loginFixture(f), false);
    const failed = f.learning.getSnapshot();
    assert.equal(failed.authenticated, false);
    assert.equal(failed.account?.lntId ?? null, cached ? recoveryAccount.lntId : null);
    assert.deepEqual(failed.todos, cached ? [todo] : []);
    assert.equal(f.files.get(cacheName), cached ? saved : undefined);
    assert.equal(f.files.has('school-learning.tmp'), false);
    f.failMove = false;
    assert.equal(await loginFixture(f), true);
    assert.deepEqual(savedSession(f).account, recoveryAccount);
    assert.deepEqual(f.cacheMoves, [cacheName]);
  }
});

test('首次登录遇到明确的 IDS 拒绝时只提交一次，并可重新输入', async () => {
  const f = apiFixture(), normal = f.handler;
  await f.learning.restore();
  const app = pages(f);
  app.render(); app.runStartupEffects();
  f.handler = (url, options) => options.method === 'POST' && url.startsWith(casLogin)
    ? response(url, rejectedCredentialsHtml, 401, 'text/html') : normal(url, options);
  assert.equal(await f.learning.login(credentials), false);
  assert.deepEqual(app.toasts, ['您提供的用户名或者密码有误']);
  assert.equal(f.learning.getSnapshot().loggingIn, false);
  assert.equal(f.files.has(cacheName), false);
  assert.deepEqual(f.calls.filter(call => call.options.method === 'POST').map(call => call.url), [formUrl]);
  assert.ok(f.calls.every(call => call.url !== JW_APP));
  f.handler = normal;
  assert.equal(await f.learning.login({ ...credentials, password: '模拟新密码' }), true);
});

test('首次登录教务时 IDS 明确拒绝仍保存已取得的畅课会话和数据', async () => {
  const f = apiFixture(), normal = f.handler;
  await f.learning.restore();
  f.handler = (url, options) => options.method === 'POST' && url === jwFormUrl
    ? response(url, rejectedCredentialsHtml, 401, 'text/html') : normal(url, options);
  assert.equal(await f.learning.login(credentials), true);
  assert.deepEqual(f.learning.getSnapshot().todos.map(({ id }) => id), [todo.id]);
  assert.ok(savedSession(f).lnt);
  assert.equal(savedSession(f).jw, undefined);
  assert.deepEqual(f.calls.filter(call => call.options.method === 'POST' && call.url.startsWith(casLogin)).map(call => call.url),
    [formUrl, jwFormUrl]);
});

test('manual login selects the verified identity and preserves global preferences', async () => {
  const oldLearning = learningFixture({ refreshSchedule: true, attendance: { 81: 'success' } });
  const preferences = { version: 1, refreshSchedule: true };
  for (const [cachedLearning, lntId, keepBatch, keepPreference] of [
    [oldLearning, 43, false, true],
    [oldLearning, 42, true, true],
    [preferences, 43, false, true],
    [preferences, 42, false, true],
    [null, 43, false, false],
  ]) {
    const f = cachedLearning?.account ? await boundFixture(cachedLearning) : fixture(new Map([[cacheName, cacheEnvelope(cachedLearning)]]));
    await f.learning.restore();
    const account = { lntId, studentNumber: lntId === 42 ? recoveryAccount.studentNumber : '009999', name: '本次登录同学' };
    const business = deferred(), reading = deferred();
    f.handler = async url => {
      if (url.endsWith('/profile')) return response(url, { id: lntId, user_no: account.studentNumber, name: account.name });
      if (url.includes('/todos')) { reading.resolve(); await business.promise; return response(url, {}, 503); }
    };
    const login = loginFixture(f, { ...credentials, username: account.studentNumber });
    try {
      assert.equal(await Promise.race([reading.promise.then(() => true), login]), true, 'login starts business reads');
      const authorized = f.learning.getSnapshot();
      assert.equal(authorized.loggingIn, true);
      assert.equal(authorized.account?.lntId, cachedLearning?.account?.lntId);
      assert.equal(authorized.refreshSchedule, keepPreference);
      assert.deepEqual(f.cacheMoves, []);
    } finally { business.resolve(); }
    assert.equal(await login, true);
    assert.equal(f.learning.getSnapshot().authenticated, true);
    assert.deepEqual(f.learning.getSnapshot().todos, keepBatch ? [todo] : []);
    assert.deepEqual(f.cacheMoves, [cacheName]);
    const reopened = fixture(f.files);
    assert.deepEqual(selectedEntry(f).learning.account, account);
    assert.deepEqual(selectedEntry(f).learning.todos, keepBatch ? [todo] : []);
    assert.ok(selectedEntry(f).learning.coursesAt !== null);
    assert.equal(CookieJar.deserializeSync(savedSession(f).lnt).getCookieStringSync(lntRoot), 'session=fixture-lnt');
    assert.deepEqual(selectedEntry(f).learning.attendance, keepBatch ? { 81: 'success' } : {});
    if (lntId !== recoveryAccount.lntId) await assert.rejects(f.schoolDevice.save(oldLearning), { code: 'AUTH_REQUIRED' });
    await reopened.learning.restore();
    assert.deepEqual({ ...reopened.learning.getSnapshot().account }, account);
    if (!keepBatch) {
      assert.equal(await reopened.learning.refresh(), true);
      const batch = reopened.learning.getSnapshot();
      assert.ok(batch.scheduleAt !== null);
      assert.equal(reopened.calls.some(({ url }) => url.endsWith('/profile')), false);
      assert.deepEqual(selectedEntry(f).learning.account, account);
    }
  }
});

test('aborting a reminder read aborts its HTTP request without touching a foreground read', async () => {
  const f = await boundFixture();
  const foreground = deferred();
  f.handler = (url, options) => {
    if (url.includes('/todos')) return foreground.promise;
    if (url === rollcallsUrl) return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Error('ABORT')), { once: true }));
  };
  const controller = new AbortController();
  const reading = f.schoolDevice.read('todos', undefined, recoveryAccount);
  const cancelled = assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
  await tick();
  try {
    controller.abort();
    assert.equal(f.calls.find(call => call.url === rollcallsUrl).options.signal.aborted, true);
    assert.equal(f.calls.find(call => call.url.includes('/todos')).options.signal.aborted, false);
  } finally { foreground.resolve(response(f.calls.find(call => call.url.includes('/todos')).url, { todo_list: [] })); }
  await cancelled;
  await reading;
  const count = f.calls.length;
  await assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
  assert.equal(f.calls.length, count);
});

test('stopping a reminder releases its renewal wait and preserves renewal shared with foreground', async () => {
  for (const shared of [false, true]) {
    const f = await boundFixture(), renewal = deferred();
    f.handler = (url, options) => {
      if (url === rollcallsUrl) return response(url, {}, 401);
      if (url === lntRoot) return Promise.race([renewal.promise,
        new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Error('ABORT')), { once: true }))]);
    };
    const controller = new AbortController();
    const stopped = assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
    await tick();
    const refreshing = shared ? f.schoolDevice.read('todos', undefined, recoveryAccount) : null;
    await tick();
    controller.abort();
    await stopped;
    const renewalRequest = f.calls.find(call => call.url === lntRoot);
    try { assert.equal(renewalRequest.options.signal.aborted, !shared); }
    finally { renewal.resolve(redirect(lntRoot, '/user/index')); }
    if (shared) await refreshing;
    else await f.schoolDevice.read('todos', undefined, recoveryAccount);
    assert.equal(f.calls.filter(call => call.url === rollcallsUrl).length, 1);
  }
});

test('后台续登取消后，前台遇到 401 仍可续登并重试一次', async () => {
  const f = await boundFixture(), foreground = deferred();
  const controller = new AbortController();
  let visits = 0, reads = 0;
  f.handler = async (url, options) => {
    if (url === rollcallsUrl || url.includes('/todos') && ++reads === 1) return response(url, {}, 401);
    if (url === lntRoot && ++visits === 1) return new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => {
        foreground.resolve(f.schoolDevice.read('todos', undefined, recoveryAccount));
        reject(Error('ABORT'));
      }, { once: true });
    });
    return apiResponse(url, options);
  };
  const stopped = assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
  await tick();
  controller.abort();
  await stopped;
  assert.deepEqual(await foreground.promise, { todo_list: [todo] });
  assert.equal(visits, 2);
  assert.equal(reads, 2);
  assert.deepEqual(f.calls.filter(call => call.options.method === 'POST').map(call => call.url), [formUrl]);
});

test('abort after accepted response preserves rotated cookies and discards the reminder result', async () => {
  const f = await boundFixture(), writing = deferred();
  f.writeGate = writing;
  f.handler = url => url === rollcallsUrl ? response(url, { rollcalls: [] }, 200, 'application/json', [
    ['Set-Cookie', 'session=rotated; Path=/; Secure'],
  ]) : undefined;
  const controller = new AbortController();
  const stopped = assert.rejects(f.schoolDevice.read('rollcalls', undefined, recoveryAccount, controller.signal), { code: 'CANCELLED' });
  await tick();
  controller.abort();
  writing.resolve();
  await stopped;
  assert.match(f.files.get(cacheName), /rotated/);
});

test('ordinary failures never trigger login on either system', async () => {
  for (const system of ['lnt', 'jw']) for (const kind of ['redirect', 'html', 'json', 'server', 'network']) {
    const f = await boundFixture();
    f.handler = url => {
      if (kind === 'network') throw Error('network');
      return kind === 'redirect' ? redirect(url, '/maintenance')
        : kind === 'html' ? response(url, '<html>gateway</html>', 200, 'text/html')
        : kind === 'json' ? response(url, '{broken') : response(url, {}, 503);
    };
    await assert.rejects(f.schoolDevice.read(system === 'jw' ? 'jwTerms' : 'todos', undefined, recoveryAccount), {
      system, code: ['redirect', 'server'].includes(kind) ? 'HTTP_ERROR' : kind === 'network' ? 'NETWORK' : 'INVALID_RESPONSE',
    });
    assert.equal(f.calls.length, 1);
  }
});

test('undocumented identity redirects, broad login markup, and resource 403 do not trigger recovery', async () => {
  const realm = IDENTITY.replace('/protocol/openid-connect', '');
  for (const [reply, code, httpStatus] of [
    [url => redirect(url, IDENTITY + '/auth'), 'HTTP_ERROR', 302],
    [url => redirect(url, '/'), 'HTTP_ERROR', 302],
    [url => redirect(url, '/user/index'), 'HTTP_ERROR', 302],
    [url => redirect(url, realm + '/login-actions/authenticate'), 'HTTP_ERROR', 302],
    [url => redirect(url, realm + '/account'), 'HTTP_ERROR', 302],
    [url => response(url, '<form><input id="pwdEncryptSalt"></form>', 200, 'text/html'), 'INVALID_RESPONSE'],
    [url => response(url, {}, 403), 'HTTP_ERROR', 403],
  ]) {
    const f = await boundFixture();
    f.handler = reply;
    await assert.rejects(f.schoolDevice.read('todos', undefined, recoveryAccount), { code, ...(httpStatus ? { httpStatus } : {}) });
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.cacheMoves, []);
  }
});

test('activity reads and number PUT reuse school sessions, exact ids, string codes and UUID device ids', async () => {
  const f = await boundFixture();
  const activity = { rollcall_id: 'school-81', course_id: 301, course_title: '真实字段模拟活动', is_number: true };
  f.handler = async (url, options) => url === rollcallsUrl ? response(url, { rollcalls: [activity] })
    : options.method === 'PUT' ? response(url, { success: true, message: '学校已记录签到' }) : undefined;
  assert.deepEqual(await f.schoolDevice.read('rollcalls', undefined, recoveryAccount), { rollcalls: [activity] });
  const receipt = await f.schoolDevice.answerNumber('school-81', '0007', recoveryAccount);
  assert.equal(receipt.result, 'success'); assert.equal(receipt.message, '学校已记录签到');
  const call = f.calls[1], body = JSON.parse(call.options.body);
  assert.equal(call.url, 'https://lnt.xmu.edu.cn/api/rollcall/school-81/answer_number_rollcall');
  assert.equal(call.options.method, 'PUT');
  assert.equal(new Headers(call.options.headers).get('Content-Type'), 'application/json');
  assert.equal(requestCookie(call), 'session=cached-lnt');
  assert.equal(body.numberCode, '0007');
  assert.match(body.deviceId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(Object.keys(body).sort(), ['deviceId', 'numberCode']);
  assert.equal(f.logs.length, 0); assert.deepEqual(f.cacheMoves, []);
});

test('number PUT uses the uncertain-result fallback for unconfirmed responses and never retries a write', async () => {
  for (const [status, body, expected] of [
    [200, '', 'success'], [200, { success: false }, 'failed'], [200, { error: true }, 'failed'],
    [422, {}, 'failed'], [403, {}, 'failed'],
    [409, { is_expired: true, message: '签到已结束' }, 'ended'], [503, { message: '响应说明' }, 'failed'],
  ]) {
    const f = await boundFixture(); f.handler = async url => response(url, body, status);
    const receipt = await f.schoolDevice.answerNumber('81', '0206', recoveryAccount);
    assert.equal(receipt.result, expected);
    if (expected === 'failed') assert.match(receipt.message, /^提交结果未知，请核实本人记录/);
    if (body.message) assert.ok(receipt.message.includes(body.message));
    assert.equal(f.calls.length, 1);
  }
  const f = await boundFixture(); f.handler = async () => { throw Error('cookie=private-cookie'); };
  await assert.rejects(f.schoolDevice.answerNumber('81', '0206', recoveryAccount), { code: 'NETWORK' });
  assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0);
});

test('location PUT converts coordinates to GCJ-02 and keeps nullable fields without persisting them', async () => {
  const f = await boundFixture();
  f.handler = async url => response(url, { success: true, message: '学校确认定位签到' });
  const receipt = await f.schoolDevice.submitLocation('location/82', {
    latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: 0, speed: 0,
    timestamp: 1000, mocked: false,
  }, recoveryAccount);
  assert.equal(receipt.result, 'success'); assert.equal(receipt.message, '学校确认定位签到');
  const call = f.calls[0], { deviceId, ...position } = JSON.parse(call.options.body);
  assert.equal(call.url, 'https://lnt.xmu.edu.cn/api/rollcall/location%2F82/answer');
  assert.equal(call.options.method, 'PUT');
  assert.equal(new Headers(call.options.headers).get('Content-Type'), 'application/json');
  assert.deepEqual(position, { latitude: 24.43836134127115, longitude: 118.10796917066408, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: 0, speed: 0 });
  assert.match(deviceId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0); assert.deepEqual(f.cacheMoves, []);
});

test('location requests reject invalid device coordinates and preserve school expiry or uncertain feedback', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: 0, speed: 0 };
  const invalid = fixture();
  for (const value of [null, {}, { ...position, latitude: 91 }, { ...position, longitude: -181 },
    { ...position, latitude: '24.441' }, { ...position, accuracy: NaN }, { ...position, altitude: Infinity }, { ...position, speed: undefined }]) {
    await assert.rejects(invalid.schoolDevice.submitLocation('82', value), { code: 'INVALID_ATTENDANCE' });
  }
  await assert.rejects(invalid.schoolDevice.submitLocation('', position), { code: 'INVALID_ATTENDANCE' });
  assert.equal(invalid.calls.length, 0);
  for (const [status, body, expected] of [[409, { is_expired: true, message: '学校确认结束' }, 'ended'], [200, { success: false }, 'failed']]) {
    const f = await boundFixture(); f.handler = async url => response(url, body, status);
    const receipt = await f.schoolDevice.submitLocation('82', position, recoveryAccount);
    assert.equal(receipt.result, expected);
    if (expected === 'failed') assert.match(receipt.message, /提交结果未知/);
    assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0);
  }
});

test('number requests reject invalid input, login pages and malformed receipts', async () => {
  const invalid = fixture();
  for (const [id, code] of [['', '0206'], ['81', '206'], ['81', 206], ['81', 'abcd']]) {
    await assert.rejects(invalid.schoolDevice.answerNumber(id, code), { code: 'INVALID_ATTENDANCE' });
  }
  assert.equal(invalid.calls.length, 0);
  for (const [kind, code] of [['401', 'AUTH_REQUIRED'], ['redirect', 'AUTH_REQUIRED'], ['html', 'INVALID_RESPONSE'], ['json', 'INVALID_RESPONSE']]) {
    const f = await boundFixture();
    f.handler = async url => kind === '401' ? response(url, {}, 401)
      : kind === 'redirect' ? redirect(url, casLogin)
      : kind === 'html' ? response(url, '<html>login</html>', 200, 'text/html') : response(url, '{broken');
    await assert.rejects(f.schoolDevice.answerNumber('81', '0206', recoveryAccount), { code });
    assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0);
  }
});

test('a school p scan sends one PUT with decoded opaque data and returns the school receipt', async () => {
  const f = fixture();
  const activity = { rollcall_id: 83, course_id: course.id, course_title: '扫码活动' };
  f.handler = async (url, options) => url === rollcallsUrl ? response(url, { rollcalls: [activity] })
    : options.method === 'PUT' ? response(url, { status: 'on_call' }) : undefined;
  assert.equal(await loginFixture(f), true);
  const before = f.calls.length;
  const receipt = await f.learning.submitQr('83', '/scanner-jumper?p=4~%102b!3~++opaque%2B%2F%3D%2525%1F%1E%0A%E7%A0%81++');
  assert.deepEqual(receipt, { result: 'success', message: '签到成功' });
  assert.equal(f.calls.length, before + 1);
  const call = f.calls[before], { deviceId, ...body } = JSON.parse(call.options.body);
  assert.equal(call.url, 'https://lnt.xmu.edu.cn/api/rollcall/83/answer_qr_rollcall');
  assert.equal(call.options.method, 'PUT');
  assert.deepEqual(body, { data: '  opaque+/=%25~!\n码  ' });
  assert.match(deviceId, /^[0-9a-f-]{36}$/);
});

test('QR PUT preserves opaque data and only confirmed receipts settle the activity', async () => {
  const success = { result: 'success', message: '签到成功' };
  const ended = { result: 'ended', message: '签到已结束' };
  const expired = { result: 'failed', message: '二维码已过期，请重新扫描新码' };
  const unknown = { result: 'failed', message: '提交结果未知，请核实本人记录' };
  const rollcall = { id: 'qr/83', courseId: '3', method: 'qr', time: '', title: '测试扫码活动' };
  const opaque = '  opaque+/=%25\n码  ';
  for (const [status, body, expected] of [
    [200, { status: 'on_call' }, success], [200, { success: true }, unknown], [201, { status: 'on_call' }, unknown],
    [409, { error_code: 'rollcall_already_closed' }, ended], [409, { error_code: 'qr_code_expired' }, expired],
    [404, { error_code: 'not_found_qr_rollcall' }, unknown], [409, { errorCode: 'rollcall_already_closed', is_expired: true }, unknown],
    [200, { error_code: 'rollcall_already_closed' }, unknown], [503, { error_code: 'rollcall_already_closed' }, unknown],
    [200, '', unknown], [200, { status: 'absent' }, unknown], [503, { status: 'on_call' }, unknown],
  ]) {
    const f = await boundFixture(learningFixture({ rollcalls: [rollcall] }));
    await f.learning.restore();
    f.handler = async url => response(url, body, status);
    const receipt = await f.learning.submitQr(rollcall.id, JSON.stringify({ rollcallId: rollcall.id, data: opaque }));
    assert.deepEqual(receipt, expected);
    const call = f.calls[0], payload = JSON.parse(call.options.body);
    assert.equal(call.url, 'https://lnt.xmu.edu.cn/api/rollcall/qr%2F83/answer_qr_rollcall');
    assert.equal(call.options.method, 'PUT');
    assert.deepEqual(Object.keys(payload).sort(), ['data', 'deviceId']);
    assert.equal(payload.data, opaque);
    assert.match(payload.deviceId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(f.learning.getSnapshot().rollcalls, [rollcall]);
    f.learning.attendanceDismissed({ openIds: [] }); await tick();
    const remaining = expected.result === 'failed' ? [rollcall] : [];
    assert.deepEqual(f.learning.getSnapshot().rollcalls, remaining);
    assert.deepEqual(selectedEntry(f).learning.rollcalls, remaining);
    assert.equal(f.calls.filter(item => item.options.method === 'PUT').length, 1); assert.equal(f.logs.length, 0);
  }
  for (const [kind, code] of [['401', 'AUTH_REQUIRED'], ['redirect', 'AUTH_REQUIRED'], ['html', 'INVALID_RESPONSE'], ['json', 'INVALID_RESPONSE']]) {
    const f = await boundFixture();
    f.handler = async url => kind === '401' ? response(url, {}, 401)
      : kind === 'redirect' ? redirect(url, casLogin)
      : kind === 'html' ? response(url, '<html>login</html>', 200, 'text/html') : response(url, '{broken');
    await assert.rejects(f.schoolDevice.submitQr('83', { opaque: [' x ', 7] }, recoveryAccount), { code });
    assert.equal(f.calls.length, 1); assert.equal(f.logs.length, 0);
  }
});
test('cancelling API authentication prevents late credentials', async () => {
  const f = apiFixture(), gate = deferred(), controller = new AbortController();
  f.prepareGate = gate;
  const login = assert.rejects(f.schoolDevice.openSession('lnt', credentials, controller.signal), { code: 'CANCELLED', system: 'lnt' });
  await tick();
  controller.abort();
  gate.resolve();
  await login;
  assert.equal(f.files.size, 0);
  assert.deepEqual(f.calls.map(call => call.url), [lntRoot, formUrl]);
});

test('interrupted local cleanup removes account data on reopen', async () => {
  for (const blockedFile of [cacheName, 'school-reminders-42.json']) {
    const broken = await boundFixture();
    broken.files.set('school-reminders-42.json', '{}');
    broken.failDelete = blockedFile;
    await assert.rejects(broken.schoolDevice.clear(), { code: 'CLEANUP_FAILED' });
    assert.ok(broken.runtimeRecords.some(([operation, result, , , code]) => operation === 'cache-clear' && result === 'failed' && code === 'CLEANUP_FAILED'));
    assert.equal(broken.files.get('school-logout'), 'pending');
    const reopened = fixture(broken.files);
    const loaded = await reopened.schoolDevice.load();
    assert.equal(loaded.learning, null);
    assert.equal(loaded.account, null);
    assert.equal(reopened.files.size, 0);
  }
});
// Execute the Provider and page callbacks with native rendering/effects replaced.
function pages(f, { development = true, reminders = null } = {}) {
  const loadPage = (path, mocks, globals) => loadModule(path, mocks, { __DEV__: development, ...globals });
  let context, cursor = 0, pulses = 0, sliderTicks = 0, stateUpdates = 0;
  let effectIndex = 0;
  const providerEffects = [];

  const slots = [], navigations = [], toasts = [], copied = [], openedUrls = [], focusEffects = [], effects = [];
  const todayEffects = [], todayFocusEffects = [], settingsFocusEffects = [], scheduleFocusEffects = [];
  const derivations = { timetable: 0, history: 0 };
  const schedule = { ...scheduleModule, schoolScheduleView(...args) {
    derivations.timetable++;
    return scheduleModule.schoolScheduleView(...args);
  } };
  const learningViews = { todoView, historyView(item) { derivations.history++; return historyView(item); } };
  const todoClock = { now: Date.now(), timers: new Set(), listeners: new Set(),
    emit(status) { for (const listener of this.listeners) listener(status); },
    get timer() { return [...this.timers].at(-1) ?? null; } };
  f.learningNow = () => todoClock.now;
  class TodoDate extends Date {
    constructor(...args) { super(...(args.length ? args : [todoClock.now])); }
    static now() { return todoClock.now; }
  }
  const react = { ...React, useEffect: effect => effects.push(effect), useMemo: factory => factory(), useCallback: callback => callback,

    useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
    useRef: value => slots[cursor++] ??= { current: value },
    useState(value) {
      const slot = slots[cursor++] ??= { value: typeof value === 'function' ? value() : value };
      return [slot.value, next => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (!Object.is(slot.value, value)) stateUpdates++;
        slot.value = value;
      }];
    },
  };
  const native = { ToastAndroid: { SHORT: 0, show: message => toasts.push(message) },
    Clipboard: { setString: value => copied.push(value) },
    Keyboard: { dismiss: () => { if (f.dismissKeyboard) setImmediate(f.dismissKeyboard); } },
    Linking: { openSettings: async () => f.openApplicationSettings?.(), openURL: async url => { openedUrls.push(url); await f.openURL?.(url); } },
    AppState: { currentState: 'active', addEventListener(_event, listener) {
    todoClock.listeners.add(listener);
    return { remove() { todoClock.listeners.delete(listener); } };
  } }, Platform: { OS: 'android' }, KeyboardAvoidingView: 'KeyboardAvoidingView', View: 'View', Text: 'Text', Image: 'Image', ActivityIndicator: 'ActivityIndicator', ScrollView: 'ScrollView', Switch: 'Switch', TextInput: 'TextInput', Pressable: 'Pressable',
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) },
    StyleSheet: { create: value => value }, useWindowDimensions: () => ({ width: 400, height: f.windowHeight ?? 800 }) };
  const systemToast = loadPage('../src/system-toast.ts', { 'react-native': native });
  const learningContext = loadPage('../src/learning-context.tsx', {
    react: { ...react, useContext: () => context, useMemo: memo, useCallback: (callback, deps) => memo(() => callback, deps), useEffect(effect, deps) {
      const index = effectIndex++, previous = providerEffects[index];
      if (!previous || deps.some((value, position) => !Object.is(value, previous.deps[position]))) {
        const entry = { deps, cleanup: null };
        providerEffects[index] = entry;
        effects.push(() => {
          previous?.cleanup?.();
          entry.cleanup = effect();
          return entry.cleanup;
        });
      }
    } }, 'react-native': native, './learning-model': model,
    './demo': demo, './schedule': schedule, './learning': learningViews, './system-toast': systemToast,
    './school-reminder-device': { schoolLearning: f.learning, schoolRemindersAvailable: reminders !== null, requestReminderAccess: kind => f.requestReminderAccess?.(kind) ?? Promise.resolve(true), syncClassReminders: f.syncClassReminders ?? (async () => true), syncExamReminders: f.syncExamReminders ?? (async () => true),
      syncSchoolReminders: reminders?.sync ?? (async () => reminders), recoverSchoolReminderJob: async () => {},
      setSchoolReminders: reminders?.set },
  }, { Date: TodoDate,
    setTimeout(callback, delay) {
      const timer = { delay, callback() { todoClock.timers.delete(timer); callback(); } };
      todoClock.timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { todoClock.timers.delete(timer); },
  });
  let scrollConfig, drag, holdSpring = false, scrollWrites = 0;
  const shared = value => ({ get: () => value, set: next => { if (next?.pendingSpring !== true) value = next; } });
  const pageScroll = loadPage('../src/page-scroll.tsx', {
    react: { ...react, useContext: () => scrollConfig }, 'react-native': native, './learning-context': learningContext, './gestures': gestures,
    'react-native-reanimated': { __esModule: true, default: { View: 'View', ScrollView: 'ScrollView' },
      Easing: { bezier: () => null }, useSharedValue: value => {
        const state = shared(value);
        return { ...state, set(next) { scrollWrites++; state.set(next); } };
      }, useAnimatedScrollHandler: handlers => handlers,
      useAnimatedStyle: factory => factory(), withSpring: value => holdSpring ? { pendingSpring: true } : value, withTiming: value => value },
    'react-native-gesture-handler': { GestureDetector: 'GestureDetector', useNativeGesture: () => ({}),
      usePanGesture: handlers => { drag = handlers; return handlers; }, useSimultaneousGestures: () => ({}) },
    'react-native-worklets': { scheduleOnRN: callback => callback() },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
  });
  let learningParams = {};
  const router = Object.fromEntries(['push', 'back', 'navigate', 'replace', 'dismissTo'].map(name => [name, value => {
    navigations.push([name, value]);
    if (name === 'navigate' && value?.pathname === '/learning') learningParams = value.params;
  }]));
  router.canGoBack = () => f.canGoBack ?? true;
  const haptics = loadPage('../src/haptics.ts', { 'react-native': native, 'expo-haptics': {
    AndroidHaptics: { Virtual_Key: 'virtual-key', Segment_Tick: 'segment-tick', Clock_Tick: 'clock-tick' },
    performAndroidHapticsAsync: async type => {
      if (type === 'segment-tick' || type === 'clock-tick') sliderTicks++;
      else { assert.equal(type, 'virtual-key'); pulses++; }
    },
    ImpactFeedbackStyle: { Light: 'light' }, impactAsync: async () => assert.fail('Android must use the system virtual-key pulse'),
  } });
  const pressGuard = loadPage('../src/press-guard.ts', { react, './gestures': gestures, './haptics': haptics });
  const ui = loadPage('../src/ui.tsx', {
    react, 'react-native': native, './learning-context': learningContext, 'expo-router': { router },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView', ScrollView: 'AnimatedScrollView' },
      useSharedValue: shared, useAnimatedStyle: factory => factory(), cancelAnimation() {}, withTiming: value => value,
      withRepeat: value => value, Easing: { linear: value => value } },
    '@expo/vector-icons/Ionicons': {}, 'expo-blur': { BlurView: 'BlurView' }, 'expo-linear-gradient': {},
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }, './press-guard': pressGuard,
    './page-scroll': pageScroll, './status-motion': {}, './haptics': haptics, '../assets/icon-mark.png': 56,
  });
  const todayCard = loadPage('../src/today-course-card.tsx', { 'react-native': native, './learning-context': learningContext, './learning-model': model, './ui': ui });
  const pageMocks = { react, 'react-native': native, 'expo-router': { router, useFocusEffect: callback => focusEffects.push(callback) }, '@/learning-context': learningContext,
    '@/learning-model': model, '@/schedule': schedule, '@/ui': ui,
    '@/today-course-card': todayCard, '@/learning': learningModule, '@/system-toast': systemToast };
  function memo(factory, deps) {
    const index = cursor++, slot = slots[index];
    if (!slot || deps.some((value, position) => !Object.is(value, slot.deps[position]))) {
      slots[index] = { deps, value: factory() };
    }
    return slots[index].value;
  }
  const today = loadPage('../app/(tabs)/index.tsx', { ...pageMocks,
    react: { ...react, useMemo: memo, useCallback: (callback, deps) => memo(() => callback, deps),
      useEffect: (effect, deps) => memo(() => todayEffects.push(effect), deps) },
    'expo-router': { router, useFocusEffect: callback => todayFocusEffects.push(callback) },
  });
  function renderToday() {
    cursor = 50; todayFocusEffects.length = 0;
    const page = today.default();
    todayEffects.splice(0).forEach(effect => effect());
    return page;
  }
  const profilePage = loadPage('../app/(tabs)/profile.tsx', pageMocks);
  function renderProfile() { cursor = 120; return profilePage.default(); }
  const labPage = loadPage('../app/lab.tsx', { ...pageMocks, '@/haptics': haptics, '@/style-options': styleOptions,
    '@/test-reminders': { sendTestReminder: f.sendTestReminder ?? (async () => true) }, '@/version-update-view': { VersionUpdateDebugRow: 'VersionUpdateDebugRow' } });
  const simulationPage = loadPage('../app/simulation-settings.tsx', pageMocks);
  const versionRows = loadPage('../src/version-update-view.tsx', {
    react: { ...react, useContext: () => ({ press: unlock => unlock() }) },
    'react-native': native, 'expo-constants': { __esModule: true, default: { expoConfig: { version: '1.0.0' } } },
    'expo': { requireOptionalNativeModule: () => null }, 'expo-router': { router },
    './haptics': haptics, './version-updates': {}, './ui': ui, './system-toast': systemToast,
  });
  const aboutPage = loadPage('../app/about.tsx', { ...pageMocks, '@/haptics': haptics, '@/version-update-view': versionRows, '@/version-updates': versionUpdates });
  const historyPage = loadPage('../app/history.tsx', { ...pageMocks, react: { ...react, useMemo: memo },
    '@/learning': learningViews, '@/swipe-pages': { SwipePages: 'SwipePages' } });
  let accountsFocused = true, accountsMode;
  const accountsPage = loadPage('../app/accounts.tsx', { ...pageMocks, 'expo-router': { router, useNavigation: () => ({ isFocused: () => accountsFocused }), useLocalSearchParams: () => ({ mode: accountsMode }) } });
  const classSettings = loadPage('../src/class-reminder-settings.tsx', { react: { ...react, useLayoutEffect: effect => effect() }, 'react-native': native,
    'expo-router': { useFocusEffect: callback => settingsFocusEffects.push(callback) },
    './learning-context': learningContext, './haptics': haptics, './school-reminder-device': { syncClassReminders: async () => true }, './ui': ui });
  const homeworkLimit = loadPage('../src/homework-limit.tsx', {
    ...pageMocks, '@/haptics': haptics,
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' },
      useDerivedValue: factory => ({ get: factory }), useAnimatedStyle: factory => factory(),
      withTiming: value => value, Easing: { bezier: () => value => value } },
  });
  const settingsPage = loadPage('../app/settings.tsx', { ...pageMocks, '@/homework-limit': homeworkLimit,
    'expo-router': { router, useFocusEffect: callback => settingsFocusEffects.push(callback) },
    '@/haptics': haptics, '@/class-reminder-settings': classSettings,
    '@/school-reminder-device': { isBatteryOptimizationExempt: () => f.readBatteryExemption?.() ?? f.batteryExempt === true },
  });
  const examsPage = loadPage('../app/exams.tsx', pageMocks);
  const learningMocks = { react, 'react-native': native, 'expo-router': { router }, './learning-context': learningContext,
    './learning-model': model, './ui': ui };
  const courseList = loadPage('../src/course-list.tsx', learningMocks);
  const learningPage = loadPage('../app/(tabs)/learning.tsx', { ...pageMocks,
    'expo-router': { useLocalSearchParams: () => learningParams, useNavigation: () => ({
      setParams: params => { learningParams = { ...learningParams, ...params }; },
    }) },
    '@/course-list': courseList, '@/swipe-pages': { SwipePages: 'SwipePages' } });
  const styleSheet = loadPage('../src/style-sheet.tsx', {
    ...learningMocks, './course-list': courseList, './style-options': styleOptions,
  });
  function renderLearning() { cursor = 180; return learningPage.default(); }
  const params = { id: '3' };
  const courseDetail = loadPage('../app/course.tsx', { ...pageMocks, '@/haptics': haptics, '@/press-guard': pressGuard, '../assets/qq.png': 1,
    'expo-router': { router, useLocalSearchParams: () => params } });
  const todoDetails = loadPage('../app/todo.tsx', { ...pageMocks, react, 'expo-file-system': { Directory: { pickDirectoryAsync: async () => f.todoDirectory } }, '@/school-reminder-device': { schoolLearning: f.learning }, '@/learning': learningModule,
    'expo-router': { useLocalSearchParams: () => params } });
  const schedulePage = loadPage('../app/(tabs)/schedule.tsx', { ...pageMocks, react,
    'expo-router': { router, useFocusEffect: callback => scheduleFocusEffects.push(callback) }, '@/swipe-pages': { SwipePages: 'SwipePages' } });
  function renderSchedule() { scheduleFocusEffects.length = 0; return schedulePage.default(); }
  const conflictsPage = loadPage('../app/conflicts.tsx', { ...pageMocks, 'expo-router': { router, useLocalSearchParams: () => params } });
  const scheduleTermsPage = loadPage('../app/schedule-terms.tsx', pageMocks);
  function expand(node, renderedUi = []) {
    if (!React.isValidElement(node)) return node;
    if (typeof node.type === 'function' && (renderedUi.includes(node.type) || !Object.values(ui).includes(node.type))) {
      return expand(node.type(node.props), renderedUi);
    }
    return React.cloneElement(node, undefined, ...React.Children.toArray(node.props.children).map(child => expand(child, renderedUi)));
  }
  const find = (root, predicate) => findElement(root, node => predicate(node.props, node));
  function screen(page) {
    const root = page === 'today' ? renderToday() : page === 'schedule' ? renderSchedule()
      : page === 'learning' ? renderLearning() : renderProfile();
    return root.type(root.props);
  }
  function scrollPage(config) {
    scrollConfig = config;
    return find(pageScroll.PageScroll({ children: null }), (_props, node) => node.type === 'ScrollView');
  }
  return {
    navigations, toasts, copied, openedUrls, find, expand, todoClock, derivations,
    resourceBlock: (tree, resource) => find(tree, (props, node) => node.type === ui.ResourceBlock && props.resource === resource),
    renderCards: node => expand(node.type === ui.Screen ? React.createElement(React.Fragment, null, node.props.children) : node,
      [ui.ResourceBlock, ui.AccountCard, ui.StateCard, ui.Glass, ui.Button, ui.AppIcon]),
    get pulses() { return pulses; },
    get sliderTicks() { return sliderTicks; },
    get stateUpdates() { return stateUpdates; },
    focusToday() { const cleanups = todayFocusEffects.map(effect => effect()); return () => cleanups.forEach(cleanup => cleanup?.()); },
    historyPage() { cursor = 30; return historyPage.default(); },
    accountsPage(focused = true, mode) { cursor = 140; accountsFocused = focused; accountsMode = mode; return accountsPage.default(); },
    about: () => aboutPage.default(),
    focusHistory() { focusEffects.at(-1)?.(); },
    pageTree(screen) { return screen.type(screen.props); },
    historyContents(index) { cursor = 30; const screen = historyPage.default(); const swipe = find(screen, props => props?.max === 1); const block = swipe.props.children(index); return block.type(block.props); },
    scrollPage,
    get scrollWrites() { return scrollWrites; },
    pull(config, distance = 200, canceled = false, { startOffset = 0, endOffset = startOffset, springPending = false } = {}) {
      const scroll = scrollPage(config);
      if (!drag.enabled) return false;
      holdSpring = springPending;
      scroll.props.onScroll.onScroll({ contentOffset: { y: startOffset } });
      drag.onBegin(); drag.onUpdate({ translationY: distance });
      scroll.props.onScroll.onScroll({ contentOffset: { y: endOffset } });
      drag.onDeactivate({ canceled }); drag.onFinalize();
      holdSpring = false;
      return true;
    },
    runStartupEffects: () => effects.splice(0).map(effect => effect()),
    pullToRefresh(page, distance, canceled) { return this.pull(find(screen(page), props => props?.value?.pull && props.value.rotation).props.value, distance, canceled); },
    learningPage: renderLearning,
    homeworkSheet({ reopened = false } = {}) {
      cursor = reopened ? 240 : 110;
      return expand(loadPage('../app/homework-limit.tsx', { ...pageMocks, '@/homework-limit': homeworkLimit }).default());
    },
    settings() { cursor = 100; settingsFocusEffects.length = 0; return settingsPage.default(); },
    focusSettings() { const cleanups = settingsFocusEffects.map(effect => effect()); return () => cleanups.forEach(cleanup => cleanup?.()); },
    examsPage: () => examsPage.default(),
    profile: renderProfile,
    tabBar(navigateToTab, defaultPrevented = false) {
      const Tabs = Object.assign(() => null, { Screen: 'Screen' });
      const layout = loadPage('../app/(tabs)/_layout.tsx', { ...pageMocks, 'expo-router': { Tabs }, '@/haptics': haptics,
        'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) } }).default();
      return layout.props.tabBar({ state: { index: 0, routes: ['index', 'schedule', 'learning', 'profile'].map(name => ({ name, key: name })) },
        emitter: { emit: () => ({ defaultPrevented }) }, navigateToTab });
    },
    stylePage(route) {
      const page = loadPage(`../app/${route}.tsx`, {
        '@/style-sheet': styleSheet,
      });
      return expand(page.default());
    },
    appearance() { return loadPage('../app/appearance.tsx', { ...pageMocks, '@/style-options': styleOptions }).default(); },
    lab() { cursor = 160; return labPage.default(); },
    simulationSheet() { cursor = 165; return simulationPage.default(); },
    courseList: (preview = false) => courseList.CourseList({ preview }),
    courseDetail: (id, session, week, term) => { cursor = 76; Object.assign(params, { id, session, week, term }); return courseDetail.default(); },
    todoDetail: (id, accountId) => { cursor = 70; Object.assign(params, { id, accountId }); return todoDetails.default(); },
    today: () => renderToday(),
    schedulePage: renderSchedule,
    scheduleTerms() { cursor = 260; return scheduleTermsPage.default(); },
    focusSchedule() { const cleanups = scheduleFocusEffects.map(effect => effect()); return () => cleanups.forEach(cleanup => cleanup?.()); },
    weekGrid: week => { const page = renderSchedule(); const pager = find(page, props => typeof props?.children === 'function'); return expand(pager.props.children(week)); },
    conflicts: (session, week, term) => { Object.assign(params, { session, week, term }); return conflictsPage.default(); },
    render() { cursor = 0; effectIndex = 0; context = learningContext.LearningProvider({ children: null }).props.value; return context; },
    refreshButton(page = 'today') { return find(screen(page), props => props?.label?.includes('同步')); },
    attendanceEntry(title) {
      return find(renderToday(), props => props?.label?.startsWith(title + '，') && props.label.endsWith('去签到'));
    },
  };
}

test('断网结束整轮刷新，取消在途请求并且每轮只弹一次系统提示', async () => {
  const f = await boundFixture(learningFixture({ refreshSchedule: true }));
  await f.learning.restore();
  const app = pages(f);
  app.render(); app.runStartupEffects();
  await f.learning.refresh();
  const saved = f.files.get(cacheName);
  for (let attempt = 1; attempt <= 2; attempt++) {
    const disconnect = deferred(), release = deferred();
    const aborted = [];
    f.calls.length = 0;
    f.handler = async (url, { signal }) => {
      if (url.includes('/todos')) {
        await disconnect.promise;
        throw new TypeError('Network request failed');
      }
      assert.ok(url.startsWith(lntRoot), '断网后不派发教务请求');
      await Promise.race([release.promise, new Promise(resolve => signal.addEventListener('abort', () => {
        aborted.push(new URL(url).pathname);
        resolve();
      }, { once: true }))]);
      return response(url, {});
    };
    const pending = f.learning.refresh();
    try {
      await tick();
      assert.deepEqual(requestPaths(f).sort(), ['/api/radar/rollcalls', '/api/semesters', '/api/todos']);
      disconnect.resolve();
      await tick();
      assert.deepEqual(aborted.sort(), ['/api/radar/rollcalls', '/api/semesters']);
      assert.equal(f.learning.getSnapshot().refreshing, false);
      assert.deepEqual(app.toasts, Array(attempt).fill('网络连接失败'));
      assert.equal(f.files.get(cacheName), saved);
    } finally { disconnect.resolve(); release.resolve(); }
    assert.equal(await pending, false);
  }
  f.handler = null;
  assert.equal(await f.learning.refresh(), true);
});

test('home content navigation, settings switches and valid pulls each vibrate once', async () => {
  const f = await boundFixture(); await f.learning.restore();
  const app = pages(f, { reminders: { set: enabled => f.learning.setSettings({ reminders: enabled }) } });
  app.render();
  for (const action of ['全部课表', '查看全部']) {
    const section = app.find(app.today(), props => props?.action === action);
    const tap = app.find(section.type(section.props), props => props?.label === action);
    const before = app.pulses;
    tap.type(tap.props).props.onPress();
    assert.equal(app.pulses, before + 1);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(app.navigations)), [['navigate', '/schedule'], ['navigate', { pathname: '/learning', params: { section: 'homework' } }]]);
  const before = app.pulses;
  app.pullToRefresh('today', 80);
  app.pullToRefresh('today', 200, true);
  app.refreshButton('today').props.onPress();
  assert.equal(app.pulses, before, 'short, canceled and toolbar refreshes keep original feedback');
  assert.equal(app.pullToRefresh('profile'), false);
  assert.equal(app.pullToRefresh('schedule'), false);
  assert.equal(app.refreshButton('profile'), undefined);
  assert.equal(app.refreshButton('schedule'), undefined);
  app.pullToRefresh('today');
  assert.equal(app.pulses, before + 1);
  for (const title of ['签到提醒', '刷新课表', '课表显示周末']) {
    const row = app.find(app.settings(), props => props?.title === title);
    const count = app.pulses;
    row.props.trailing.props.onValueChange(!row.props.trailing.props.value);
    assert.equal(app.pulses, count + 1, title);
  }
});

test('ordinary page scrolling does no pull-to-refresh tracking', async () => {
  const f = await boundFixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const tree = app.pageTree(app.profile());
  const config = app.find(tree, props => props?.value?.pull && props.value.rotation).props.value;
  const scroll = app.scrollPage(config);
  assert.notEqual(scroll.props.scrollEnabled, false);
  const before = app.scrollWrites;
  for (let y = 1; y <= 60; y++) scroll.props.onScroll?.onScroll({ contentOffset: { y } });
  assert.equal(app.scrollWrites - before, 0, '60 ordinary scroll events write no refresh offsets');
  assert.equal(scroll.props.onScroll, undefined, 'no refresh listener is attached');
});

test('only the current pull at the top can refresh and vibrate before the previous spring settles', async () => {
  const f = await boundFixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const tree = app.pageTree(app.today());
  const config = app.find(tree, props => props?.value?.pull && props.value.rotation).props.value;
  app.pull(config, 200, true, { springPending: true });
  assert.equal(config.pull.get(), 96, 'the canceled gesture is still animating');
  app.pull(config, 20, false, { startOffset: 30 });
  assert.equal(app.pulses, 0);
  app.pull(config, 200, false, { endOffset: 30 });
  assert.equal(app.pulses, 0, 'leaving the top before release is not a refresh');
  app.pull(config);
  assert.equal(app.pulses, 1);
});

test('account rows disable during selection and a late completion cannot navigate away from another page', async () => {
  const app = pages(fixture());
  const context = app.render();
  context.data = { ...context.data, accounts: [recoveryAccount, { ...recoveryAccount, lntId: 43, name: 'Other account' }], account: recoveryAccount };
  let selections = 0;
  let selected = deferred();
  context.selectAccount = id => { assert.equal(id, 43); selections++; return selected.promise; };
  const row = focused => {
    const screen = app.accountsPage(focused);
    const item = app.find(screen, props => props?.title === 'Other account');
    const tap = item.type(item.props);
    return tap.type(tap.props);
  };
  row(true).props.onPress();
  const pending = row(true);
  assert.equal(pending.props.disabled, true);
  assert.equal(pending.props.accessibilityState.disabled, true);
  if (!pending.props.disabled) pending.props.onPress();
  assert.equal(selections, 1);
  assert.equal(app.pulses, 1);
  row(false); selected.resolve(true); await tick();
  assert.deepEqual(app.navigations, []);
  selected = deferred(); row(true).props.onPress(); selected.resolve(true); await tick();
  assert.equal(selections, 2);
  assert.equal(app.pulses, 2);
  assert.deepEqual(app.navigations, [['dismissTo', '/']]);
});

test('history empty-day view all navigates with exactly one pulse', async () => {
  const f = await boundFixture(learningFixture());
  await f.learning.restore();
  const yesterday = new Date(Date.now() - 86_400_000);
  f.handler = async url => /\/course\/3\/student\/42\/rollcalls/.test(url) ? response(url, { rollcalls: [
    { rollcall_id: 11, rollcall_time: model.historyDate(yesterday) + 'T04:00:00Z', title: 'Previous class', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true },
  ] }) : undefined;
  assert.equal(await f.learning.refreshHistory(), true);
  const app = pages(f); app.render();
  const card = app.find(app.historyContents(0), props => props?.action === '查看全部');
  assert.ok(card);
  const button = app.find(card.type(card.props), props => props?.label === '查看全部');
  const tap = button.type(button.props);
  tap.type(tap.props).props.onPress();
  assert.equal(app.pulses, 1);
  assert.equal(app.find(app.historyPage(), props => props?.max === 1).props.index, 1);
  assert.ok(app.find(app.historyContents(1), props => props?.children === course.name));
});

test('offline home and learning open the same account-scoped todo with one pulse each', async () => {
  const cachedTodo = { ...todo, end_time: '2026-12-31T16:05:00Z', is_locked: true };
  const f = fixture(new Map([[cacheName, cacheEnvelope(learningFixture({ todos: [cachedTodo] }))]]));
  await f.learning.restore();
  const app = pages(f), context = app.render();
  assert.equal(context.data.authenticated, false);
  const learningPager = app.find(app.learningPage(), props => typeof props?.children === 'function');
  const expected = { pathname: '/todo', params: { id: 'homework:3:7', accountId: String(context.data.account.lntId) } };
  for (const page of [app.today(), learningPager.props.children(0)]) {
    const row = app.find(page, props => props?.todo?.id === expected.params.id);
    assert.ok(row);
    const tap = row.type(row.props);
    assert.ok(app.find(tap, props => Array.isArray(props?.children) && props.children[0] === '课程' && props.children[1] === ' ' + context.todos[0].deadline));
    const before = app.pulses;
    tap.type(tap.props).props.onPress();
    assert.equal(app.pulses, before + 1);
    assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', expected]);
  }
  const detail = app.todoDetail(expected.params.id, expected.params.accountId);
  assert.deepEqual(todoPageContents(detail), ['学校返回的作业', '课程', ['截止时间', '2027年1月1日 0:05']]);
  assert.equal(app.find(app.todoDetail(expected.params.id, '999'), props => props?.children === todo.title), undefined);
  const previewRow = app.find(app.stylePage('list-styles'), props => props?.todo);
  assert.equal(previewRow.type(previewRow.props).props.onPress, undefined);
  assert.equal(f.calls.length, 0);
});

function todoPageContents(page) {
  function collectText(node) {
    if (node.type === 'Text') return [node.props.children];
    return React.Children.toArray(node.props?.children).flatMap(collectText);
  }
  return React.Children.toArray(page.props.children).map(node => node.type === 'Text' ? node.props.children : collectText(node));
}

test('homework detail groups the deadline, attachments and text below the homework name and course', async () => {
  const upload = { reference_id: 11, name: '作业要求.pdf', size: 1536, type: 'document', allow_download: true, status: 'ready' };
  const cachedTodo = { ...todo, end_time: '2026-12-31T16:05:00Z', detail: { description: '<p>请回答 &amp; 说明理由</p>', uploads: [upload] } };
  const f = await boundFixture(learningFixture({ todos: [cachedTodo] }));
  await f.learning.restore();
  const app = pages(f); app.render();
  const page = app.todoDetail('homework:3:7', String(recoveryAccount.lntId));
  assert.deepEqual(todoPageContents(page), ['学校返回的作业', '课程',
    ['截止时间', '2027年1月1日 0:05', '附件', '作业要求.pdf', '1.5 KB', '下载', '正文', '请回答 & 说明理由'],
  ]);
});

test('homework detail omits each empty section and the box when all sections are empty', async () => {
  const upload = { reference_id: 11, name: '资料.pdf', size: 1024, type: 'document', allow_download: true, status: 'ready' };
  const blank = { description: '<p>&nbsp;<br></p>', uploads: [] };
  const cases = [
    [{ ...todo, end_time: '2026-12-31T16:05:00Z', detail: blank }, [['截止时间', '2027年1月1日 0:05']]],
    [{ ...todo, detail: { ...blank, uploads: [upload] } }, [['附件', '资料.pdf', '1 KB', '下载']]],
    [{ ...todo, detail: { ...blank, description: '<p>完成第 2 题</p>' } }, [['正文', '完成第 2 题']]],
    [{ ...todo, detail: blank }, []],
    [todo, []],
  ];
  const todos = cases.map(([item], index) => ({ ...item, id: index + 7 }));
  const f = await boundFixture(learningFixture({ todos }));
  await f.learning.restore();
  const app = pages(f); app.render();
  for (const [index, [, sections]] of cases.entries()) {
    const page = app.todoDetail('homework:3:' + todos[index].id, String(recoveryAccount.lntId));
    assert.deepEqual(todoPageContents(page), ['学校返回的作业', '课程', ...sections]);
  }
});

test('a failed homework detail refresh gives one shared notice and keeps available content', async () => {
  const items = [
    { ...todo, end_time: '2026-12-31T16:05:00Z' },
    { ...todo, id: 8, title: '没有旧详情的作业', end_time: '2026-12-31T17:10:00Z' },
  ];
  const cached = { ...todo, detail: { description: '<p>已缓存的作业要求</p>', uploads: [] } };
  const f = await boundFixture(learningFixture({ todos: [cached, { ...items[1], end_time: null }] }));
  await f.learning.restore();
  f.handler = async url => {
    const path = new URL(url).pathname;
    if (path === '/api/todos') return response(url, { todo_list: items });
    if (path === '/api/activities/7' || path === '/api/activities/8') return response(url, {}, 500);
  };
  const app = pages(f); app.render(); app.runStartupEffects();
  app.refreshButton('learning').props.onPress();
  assert.equal(f.learning.getSnapshot().refreshing, true);
  await f.learning.refresh();
  app.render();
  assert.deepEqual(requestPaths(f).filter(path => path.startsWith('/api/activities/')).sort(), ['/api/activities/7', '/api/activities/8']);
  assert.deepEqual(app.toasts, ['学校服务异常']);
  const accountId = String(recoveryAccount.lntId);
  assert.deepEqual(todoPageContents(app.todoDetail('homework:3:7', accountId)), ['学校返回的作业', '课程',
    ['截止时间', '2027年1月1日 0:05', '正文', '已缓存的作业要求'],
  ]);
  assert.deepEqual(todoPageContents(app.todoDetail('homework:3:8', accountId)), ['没有旧详情的作业', '课程',
    ['截止时间', '2027年1月1日 1:10'],
  ]);
});

test('saving homework attachments checks size and cleans only newly created files on write failure', async () => {
  const upload = { reference_id: 11, name: '作业.pdf', size: 3, type: 'document', allow_download: true, status: 'ready' };
  const f = await boundFixture(learningFixture({ todos: [{ ...todo, detail: { description: '<img src="image">', uploads: [upload] } }] }));
  await f.learning.restore();
  const files = new Map([['其他.pdf', 'existing']]);
  let failWrite = true;
  f.todoDirectory = {
    list: () => [...files.keys()].map(name => ({ name })),
    createFile(name) {
      files.set(name, '');
      return { async write(bytes) { files.set(name, bytes[0]); if (failWrite) throw Error('DISK'); files.set(name, Array.from(bytes)); },
        delete() { files.delete(name); } };
    },
  };
  let payload = 'ab';
  f.handler = async url => url.endsWith('/api/uploads/reference/11/blob') ? response(url, payload, 200, 'application/octet-stream') : undefined;
  const app = pages(f); app.render();
  const render = () => app.todoDetail('homework:3:7', String(recoveryAccount.lntId));
  assert.match(JSON.stringify(render()), /\[图片\]/);
  async function save(message) {
    const button = app.find(render(), props => props?.accessibilityRole === 'button');
    assert.equal(button.props.disabled, false);
    button.props.onPress(); await tick();
    assert.equal(app.toasts.at(-1), message);
  }
  await save('附件未保存');
  assert.deepEqual([...files], [['其他.pdf', 'existing']]);
  payload = 'abc';
  await save('附件未保存');
  assert.deepEqual([...files], [['其他.pdf', 'existing']]);
  failWrite = false;
  await save('附件已保存');
  assert.deepEqual(files.get(upload.name), [97, 98, 99]);
  await save('附件未保存');
  assert.deepEqual(files.get(upload.name), [97, 98, 99]);
});

test('saving a homework attachment still confirms success after a refresh removes the attachment', async () => {
  const upload = { reference_id: 11, name: '作业.pdf', size: 3, type: 'document', allow_download: true, status: 'ready' };
  const f = await boundFixture(learningFixture({ todos: [{ ...todo, detail: { description: '', uploads: [upload] } }] }));
  await f.learning.restore();
  const write = deferred();
  const files = new Map();
  f.todoDirectory = {
    list: () => [],
    createFile: name => ({
      async write(bytes) {
        files.set(name, Array.from(bytes));
        await write.promise;
      },
    }),
  };
  f.handler = async url => url.endsWith('/api/uploads/reference/11/blob')
    ? response(url, 'abc', 200, 'application/octet-stream') : undefined;
  const app = pages(f); app.render();
  const render = () => app.todoDetail('homework:3:7', String(recoveryAccount.lntId));
  const button = app.find(render(), props => props?.accessibilityLabel === '下载 作业.pdf');
  button.props.onPress(); await tick();
  assert.deepEqual(files.get(upload.name), [97, 98, 99]);
  assert.equal(await f.learning.refresh(), true);
  app.render();
  assert.deepEqual(todoPageContents(render()), ['学校返回的作业', '课程']);
  assert.deepEqual(app.toasts, []);
  write.resolve(); await tick();
  assert.deepEqual(app.toasts, ['附件已保存']);
});

test('cached home without a school session does not accept pull feedback', async () => {
  const f = fixture(new Map([[cacheName, cacheEnvelope(learningFixture())]]));
  await f.learning.restore();
  const app = pages(f), context = app.render();
  assert.equal(context.data.account?.lntId, recoveryAccount.lntId);
  assert.equal(context.data.authenticated, false);
  for (const page of ['today', 'schedule', 'learning', 'profile']) assert.equal(app.pullToRefresh(page), false);
  const scroll = app.find(app.pageTree(app.historyPage()), props => props?.value?.refresh).props.value;
  assert.equal(app.pull(scroll), false);
  assert.equal(app.pulses, 0);
  assert.equal(context.todos.length, 1);
  assert.deepEqual(f.calls, []);
});

test('account sheets fit content and keep scrolling bounded for different account counts and windows', async () => {
  for (const loggedIn of [false, true]) {
    const f = loggedIn ? await boundFixture() : fixture(); await f.learning.restore();
    const app = pages(f); app.render();
    for (const mode of [undefined, 'logout']) {
      const sheet = app.accountsPage(true, mode);
      assert.equal(sheet.props.height, 'auto');
      assert.equal(!!app.find(sheet, props => props?.title === recoveryAccount.name), loggedIn);
      const tree = sheet.type(sheet.props);
      const panel = app.find(tree, props => props?.accessibilityViewIsModal);
      assert.equal(panel.props.style.height, undefined);
      assert.equal(panel.props.style.maxHeight, 620);
      const scroll = app.find(panel, (_, node) => node.type === 'AnimatedScrollView');
      assert.equal(scroll.props.style.flexGrow, 0);
      assert.equal(scroll.props.style.flexShrink, 1);
      assert.ok(app.find(scroll, props => props?.label === (mode === 'logout' ? '确定' : '新增账号')));
      assert.equal(tree.props.style.height, undefined);
      assert.equal(tree.props.style.paddingBottom, 8);
      const frame = tree.type(tree.props);
      assert.equal(frame.type, 'KeyboardAvoidingView');
      assert.equal(frame.props.behavior, 'padding');
      assert.equal(frame.props.enabled, false);
      assert.equal(frame.props.style.justifyContent, 'flex-end');
      const movingPanel = frame.props.children[1];
      assert.equal(movingPanel.type, 'AnimatedView');
      assert.equal(typeof movingPanel.props.entering, 'function');
      assert.equal(movingPanel.props.style[0].flexShrink, 1);
      assert.equal(panel.props.style.flexShrink, 1);
      const backdrop = frame.props.children[0];
      assert.equal(backdrop.props.label, '关闭浮窗');
      assert.equal(backdrop.props.entering, undefined);
      const press = backdrop.type(backdrop.props).props;
      const start = { nativeEvent: { pageX: 100, pageY: 100 } };
      const dragged = { nativeEvent: { pageX: 100, pageY: 150 } };
      const before = app.navigations.length;
      press.onTouchStart(start);
      press.onTouchMove(dragged);
      press.onPress(dragged);
      assert.equal(app.navigations.length, before);
      press.onTouchStart(start);
      press.onPress(start);
      assert.equal(app.navigations.at(-1)[0], 'back');
    }
    f.windowHeight = 500;
    const sheet = app.accountsPage();
    const shortPanel = app.find(sheet.type(sheet.props), props => props?.accessibilityViewIsModal);
    assert.equal(shortPanel.props.style.maxHeight, 492);
    const fixedPanel = app.find(sheet.type({ ...sheet.props, height: 380 }), props => props?.accessibilityViewIsModal);
    assert.equal(fixedPanel.props.style.height, 380);
    assert.equal(fixedPanel.props.style.flexShrink, 1);
    const tallSheet = sheet.type({ ...sheet.props, height: 610 });
    assert.equal(tallSheet.type(tallSheet.props).props.children[1].props.style[0].flexShrink, 1);
  }
});

test('settings read battery exemption once per focus and after returning from system settings', async () => {
  const f = fixture();
  await f.learning.restore();
  let reads = 0, exempt = false;
  f.readBatteryExemption = () => { reads++; return exempt; };
  const app = pages(f);
  app.render();
  const guidance = () => app.find(app.settings(), props => props?.action === '打开系统设置');
  guidance();
  const leave = app.focusSettings();
  assert.equal(reads, 1);
  assert.ok(guidance());
  await guidance().props.onPress();
  app.todoClock.emit('background');
  exempt = true;
  app.todoClock.emit('active');
  assert.equal(reads, 2);
  assert.equal(guidance(), undefined);
  leave();

  exempt = false;
  app.todoClock.emit('background');
  app.todoClock.emit('active');
  assert.equal(reads, 2);
  const leaveAgain = app.focusSettings();
  assert.equal(reads, 3);
  assert.ok(guidance());
  leaveAgain();
});

test('notification settings show background permission guidance until the battery exemption is granted', async () => {
  const f = fixture();
  await f.learning.restore();
  let opened = 0, syncs = 0;
  f.openApplicationSettings = () => { opened++; };
  f.syncExamReminders = f.syncClassReminders = async () => { syncs++; return true; };
  const app = pages(f, { reminders: { set: enabled => f.learning.setSettings({ reminders: enabled }) } });
  app.render(); app.runStartupEffects(); await tick(); app.render(); app.runStartupEffects();
  const setting = () => app.find(app.settings(), props => props?.title === '签到提醒').props.trailing;
  const details = () => app.find(app.settings(), props => props?.action === '打开系统设置');
  const reminderListeners = [...app.todoClock.listeners];
  assert.equal(reminderListeners.length, 0);
  app.settings();
  const unfocus = app.focusSettings();
  assert.equal(setting().props.value, false);
  const rows = React.Children.toArray(app.settings().props.children);
  assert.equal(rows[0].props.children, '通知');
  assert.equal(rows[1].props.action, '打开系统设置');
  assert.equal(React.Children.toArray(rows[2].props.children)[0].props.title, '签到提醒');
  assert.equal(rows[3].props.children, '通用');
  assert.equal(React.Children.toArray(rows[4].props.children)[0].props.title, '刷新课表');
  assert.match(String(details()?.props.children), /允许自启动/);
  assert.match(String(details()?.props.children), /省电策略设为无限制/);
  await details().props.onPress();
  assert.equal(opened, 1);
  setting().props.onValueChange(true);
  await tick();
  app.render();
  assert.equal(setting().props.value, true);
  assert.ok(details());
  setting().props.onValueChange(false);
  await tick();
  app.render();
  assert.equal(setting().props.value, false);
  assert.ok(details());
  assert.equal(app.todoClock.listeners.size, 1);
  f.batteryExempt = true;
  app.todoClock.emit('background');
  assert.ok(details());
  app.todoClock.emit('active');
  assert.equal(details(), undefined);
  setting().props.onValueChange(true);
  await tick(); app.render();
  assert.equal(setting().props.value, true);
  assert.equal(details(), undefined);
  f.batteryExempt = false;
  app.todoClock.emit('active');
  assert.ok(details());
  unfocus();
  assert.deepEqual([...app.todoClock.listeners], reminderListeners);
  const previousSyncs = syncs;
  app.todoClock.emit('active');
  assert.equal(syncs, previousSyncs);
  f.batteryExempt = true;
  app.settings();
  const leave = app.focusSettings();
  assert.equal(details(), undefined);
  leave();
});


test('the reminder toggle owns its sync without a second Provider effect', async () => {
  const f = fixture();
  await f.learning.restore();
  let syncs = 0;
  const sync = async () => { syncs++; return true; };
  const app = pages(f, { reminders: { sync, set: async enabled => {
    if (!await f.learning.setSettings({ reminders: enabled })) return false;
    return sync();
  } } });
  const context = app.render(); app.runStartupEffects(); await tick();
  assert.equal(syncs, 0);
  assert.equal(await context.changeSchoolReminders(true), true);
  app.render(); app.runStartupEffects(); await tick();
  assert.equal(syncs, 1);
  assert.equal(f.learning.getSnapshot().reminders, true);
  assert.equal(await context.changeSchoolReminders(false), true);
  app.render(); app.runStartupEffects(); await tick();
  assert.equal(syncs, 2);
  assert.equal(f.learning.getSnapshot().reminders, false);
});

test('course cards and bottom-tab changes vibrate once; style choices retain their original feedback', async () => {
  const f = await boundFixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const card = app.find(app.courseList(), props => props?.label === '查看课程：学校课程');
  const press = card.type(card.props).props;
  const start = { nativeEvent: { pageX: 100, pageY: 100 } };
  const dragged = { nativeEvent: { pageX: 100, pageY: 120 } };
  press.onTouchStart(start);
  press.onTouchMove(dragged);
  press.onPress(dragged);
  press.onTouchStart(start);
  press.onTouchCancel();
  press.onPress(start);
  assert.deepEqual(app.navigations, []);
  assert.equal(app.pulses, 0);
  press.onTouchStart(start);
  press.onPress(start);
  assert.equal(app.pulses, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', { pathname: '/course', params: { id: '3' } }]);
  const tabs = [];
  const bar = app.tabBar(key => tabs.push(key));
  for (const label of ['今日', '课表', '学习', '我的']) {
    const tab = app.find(bar, props => props?.label === label);
    const before = app.pulses;
    tab.type(tab.props).props.onPress();
    assert.equal(app.pulses, before + (label === '今日' ? 0 : 1), label);
  }
  assert.deepEqual(tabs, ['schedule', 'learning', 'profile']);
  const before = app.pulses;
  const blockedBar = app.tabBar(key => tabs.push(key), true);
  const blockedTab = app.find(blockedBar, props => props?.label === '课表');
  blockedTab.type(blockedTab.props).props.onPress();
  assert.equal(app.pulses, before);
  assert.deepEqual(tabs, ['schedule', 'learning', 'profile']);
  assert.ok(app.find(app.stylePage('debug-choice'), props => props?.children === '请先开启开发者模式。'));
  assert.equal(app.find(app.about(), props => props?.title === '外观切换'), undefined);
  await app.render().setSettings({ developerModeUnlocked: true, developerMode: true }); app.render();
  const aboutRows = app.find(app.about(), props => React.Children.toArray(props?.children).some(row => row.props?.title === '开发者模式'));
  assert.deepEqual(React.Children.toArray(aboutRows.props.children).slice(-4).map(row => row.props.title), ['开发者模式', '签到码共享', '外观切换', '调试设置']);
  app.find(app.about(), props => props?.title === '外观切换').props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/appearance']);
  const appearance = app.appearance();
  assert.equal(appearance.props.title, '外观切换');
  assert.deepEqual(React.Children.toArray(appearance.props.children.props.children).map(row => row.props.title), ['账号卡片', '课程样式', '作业样式', '冲突课程样式']);
  for (const [page, heading, title, field, value] of [
    ['debug-choice', '账号卡片', '原版 · 学号在上', 'accountCardStyle', 'original'],
    ['course-styles', '课程样式', '双列卡片', 'courseStyle', 'grid'],
    ['conflict-styles', '冲突课程样式', '重叠', 'conflictStyle', 'stack'],
    ['list-styles', '作业样式', '独立浅底', 'listStyle', 'soft'],
  ]) {
    const row = () => app.find(app.appearance(), props => props?.title === heading);
    row().props.onPress();
    assert.deepEqual(app.navigations.at(-1), ['push', '/' + page]);
    const sheet = app.stylePage(page);
    assert.equal(sheet.props.title, heading);
    const choice = app.find(sheet, props => props?.title === title);
    assert.equal(choice.props.selected, false);
    const tap = choice.type(choice.props);
    tap.type(tap.props).props.onPress();
    assert.equal(app.pulses, before, title);
    await tick();
    assert.equal(app.render().data[field], value);
    assert.equal(row().props.value, title);
    assert.ok(app.find(app.stylePage(page), props => props?.title === title).props.selected);
  }
  const toggle = () => app.find(app.about(), props => props?.title === '开发者模式').props.trailing;
  toggle().props.onValueChange(false); await tick(); app.render();
  assert.equal(app.find(app.about(), props => props?.title === '外观切换'), undefined);
  assert.equal(app.find(app.appearance(), props => props?.title === '账号卡片'), undefined);
  toggle().props.onValueChange(true); await tick(); app.render();
  assert.deepEqual(React.Children.toArray(app.appearance().props.children.props.children).map(row => row.props.value), ['原版 · 学号在上', '双列卡片', '独立浅底', '重叠']);
  for (const [page, label, target] of [
    ['debug-choice', '查看效果', '/profile'], ['conflict-styles', '查看课表', '/schedule'],
  ]) {
    app.find(app.stylePage(page), props => props?.label === label).props.onPress();
    assert.deepEqual(app.navigations.at(-1), ['dismissTo', target]);
  }
});

test('the real homepage refresh renders separate school activities and opens each exact id without fixture course lookup', async () => {
  const f = await boundFixture(learningFixture({ todos: [] })), app = pages(f);
  await f.learning.restore(); app.render();
  f.handler = async url => url === rollcallsUrl ? response(url, { rollcalls: [
    { rollcall_id: 81, course_id: 301, course_title: '学校数字码活动', is_number: true },
    { rollcall_id: 82, course_id: 301, course_title: '学校二维码活动' },
    { rollcall_id: 83, course_id: 302, course_name: '学校定位活动', is_radar: true },
  ] }) : url.includes('/todos') ? response(url, { todo_list: [] }) : undefined;
  app.refreshButton().props.onPress(); await tick();
  const context = app.render();
  assert.equal(context.data.rollcalls.length, 3);
  for (const [title, id] of [['学校数字码活动', '81'], ['学校二维码活动', '82'], ['学校定位活动', '83']]) {
    const entry = app.attendanceEntry(title); assert.ok(entry);
    entry.props.onPress();
    assert.equal(app.navigations.at(-1)[1].pathname, '/attendance');
    assert.equal(app.navigations.at(-1)[1].params.id, id);
  }
});

test('course and week requests use the existing session and reject invalid term parameters before sending', async () => {
  const f = await boundFixture();
  for (const jwTermCode of [undefined, '', '2026-1', '20261&XH=other', 'https://example.invalid']) {
    await assert.rejects(f.schoolDevice.read('jwWeek', jwTermCode === undefined ? undefined : { jwTermCode }, recoveryAccount), { code: 'INVALID_TERM' });
  }
  assert.equal(f.calls.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(await f.schoolDevice.read('courses', { semesterId: 9 }, recoveryAccount))), { courses: [course] });
  assert.deepEqual(await f.schoolDevice.read('jwWeek', { jwTermCode: '20261' }, recoveryAccount), academicWeeks);
  assert.equal(f.calls[0].url, 'https://lnt.xmu.edu.cn/api/my-courses');
  assert.equal(f.calls[1].url, 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/wdkcb/getZcxx.do?XNXQDM=20261');
  assert.deepEqual(f.calls.map(requestCookie), ['session=cached-lnt', 'JSESSIONID=cached-jw']);
});

test('empty style previews render noninteractive labels in each selected layout', async () => {
  const f = await boundFixture(learningFixture({ courses: [], todos: [] }));
  await f.learning.restore();
  const app = pages(f);
  let context = app.render();
  for (const courseStyle of ['grid', 'list']) {
    await context.setSettings({ courseStyle }); context = app.render();
    const sheet = app.stylePage('course-styles');
    assert.ok(app.find(sheet, props => props?.children === '课程名称'));
    const list = app.courseList(true);
    assert.ok(app.find(list, props => props?.children === '课程名称'));
    assert.equal(!!app.find(list, props => props?.name === 'book-outline'), courseStyle === 'list');
    assert.equal(app.find(list, props => props?.onPress), undefined);
  }
  for (const listStyle of ['space', 'soft', 'group']) {
    await context.setSettings({ listStyle }); context = app.render();
    const group = app.find(app.stylePage('list-styles'), (_, node) => node.type?.name === 'RowGroup');
    const container = group.type(group.props);
    const [row] = React.Children.toArray(container.props.children);
    assert.ok(row);
    const content = row.type(row.props);
    assert.ok(app.find(content, props => props?.children === '作业标题'));
    assert.equal(content.props.onPress, undefined);
    assert.equal(!!content.props.style.flat().find(style => style?.backgroundColor), listStyle === 'soft');
    assert.equal(!!container.props.style.backgroundColor, listStyle === 'group');
  }
  assert.equal(context.todos.length, 0);
  assert.equal(context.data.courses.length, 0);
});

test('learning tabs use independent school collections, preserve switching, and open real course details', async () => {
  for (const hasCourses of [true, false]) {
    const f = fixture(), app = pages(f); app.render();
    f.handler = async url => url.includes('/my-courses') ? response(url, { courses: hasCourses ? [course] : [], pages: hasCourses ? 1 : 0, total: hasCourses ? 1 : 0 })
      : url.includes('/todos') ? response(url, { todo_list: hasCourses ? [] : [todo] }) : undefined;
    const login = loginFixture(f); assert.equal(await login, true);
    let context = app.render(), page = app.learningPage();
    assert.equal(context.data.schedule.currentWeek, 8);
    assert.doesNotMatch(JSON.stringify(page), /测试学期|第 \d+ 周/);
    const segments = app.find(page, props => props?.labels?.[0] === '作业');
    segments.props.onChange(1);
    context = app.render(); page = app.learningPage();

    assert.doesNotMatch(JSON.stringify(page), /测试学期|第 \d+ 周/);
    let pager = app.find(page, props => typeof props?.children === 'function');
    assert.equal(pager.props.index, 1);
    const courseBlock = pager.props.children(1), todoBlock = pager.props.children(0);
    assert.equal(courseBlock.props.resource, 'courses');
    const renderedCourses = courseBlock.type(courseBlock.props), renderedTodos = todoBlock.type(todoBlock.props);
    assert.equal(renderedCourses.props.title, hasCourses ? undefined : '暂无课程');
    assert.equal(renderedTodos.props.title, hasCourses ? '暂无作业' : undefined);
    assert.equal(context.todos.length, hasCourses ? 0 : 1);
    assert.equal(React.Children.toArray(app.courseList().props.children).length, hasCourses ? 1 : 0);
    if (hasCourses) {
      assert.equal(context.data.courseStyle, 'list');
      for (const value of ['grid', 'list']) {
        await context.setSettings({ courseStyle: value }); context = app.render();
        assert.equal(context.data.courseStyle, value);
        const list = app.courseList();
        assert.equal(!!app.find(list, props => props?.name === 'book-outline'), value === 'list');
        assert.match(JSON.stringify(list), /学校课程/);
        assert.doesNotMatch(JSON.stringify(list), /001-A|教学班代码/);
        assert.doesNotMatch(JSON.stringify(list), /设计思维与方法/);
        app.find(list, props => props?.label === '查看课程：学校课程').props.onPress();
        assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', { pathname: '/course', params: { id: '3' } }]);
      }
      assert.equal(React.Children.toArray(app.courseList(true).props.children).length, 1, 'style preview uses the saved course');
      const details = JSON.stringify(app.courseDetail('3'));
      assert.match(details, /学校课程/); assert.match(details, /2026-2027学年 第1学期/);
      assert.match(details, /上课时间/); assert.match(details, /暂无本学期排课/);
      assert.doesNotMatch(details, /海韵|测试学期|教学班代码|001-A|授课周/);
      const unavailable = app.courseDetail('unknown');
      assert.doesNotMatch(JSON.stringify(unavailable), /当前课程不可用/);
      app.find(unavailable, props => props?.label === '返回学习').props.onPress();
      assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['dismissTo', { pathname: '/learning', params: { section: 'courses' } }]);
    }
    pager.props.onChange(0);
    app.render();
    assert.equal(app.find(app.learningPage(), props => props?.labels?.[0] === '作业').props.index, 0, 'the pager callback and segment callback keep one selection');
    await f.learning.logout(); app.render();
    page = app.learningPage(); pager = app.find(page, props => typeof props?.children === 'function');
    const loggedOut = pager.props.children(1);
    assert.ok(app.find(app.renderCards(loggedOut), props => props?.label === '学校统一登录'));
    assert.doesNotMatch(JSON.stringify(app.courseDetail('3')), /001-A|学校课程/);
  }
});
test('timetable requests require the bound account and send only the term', async () => {
  const f = await boundFixture();
  await assert.rejects(f.schoolDevice.read('jwSchedule', { jwTermCode: 'invalid' }, recoveryAccount), { code: 'INVALID_TERM' });
  for (const account of [undefined, { ...recoveryAccount, studentNumber: '009999' }, { ...recoveryAccount, lntId: 99 }]) {
    await assert.rejects(f.schoolDevice.read('jwSchedule', { jwTermCode: '20261' }, account), { code: 'AUTH_REQUIRED' });
    assert.equal(f.calls.length, 0);
  }
  await f.schoolDevice.read('jwSchedule', { jwTermCode: '20261' }, recoveryAccount);
  const request = f.calls.at(-1);
  assert.ok(request.url.endsWith('/queryXspkjg.do'));
  assert.equal(request.options.method, 'POST');
  assert.equal(new Headers(request.options.headers).get('Content-Type'), 'application/x-www-form-urlencoded');
  assert.equal(request.options.body, 'XNXQDM=20261');
  assert.equal(f.calls.length, 1);
});

test('timetable refresh stores each teaching class group once and restores the association', async () => {
  const f = await boundFixture(learningFixture({ refreshSchedule: true }));
  await f.learning.restore();
  let groupPublished = false, unavailable = false;
  const firstStarted = deferred(), finishFirst = deferred();
  let pauseFirst = true;
  f.learningNow = () => Date.parse('2026-11-16T07:30:00+08:00');
  const path = '/gsapp/sys/wdkbapp/wdkcb/acquireJxbxx.do';
  const row = { WID: 'class-row', BJDM: course.course_code, KCMC: '测试课程', XQ: 1,
    KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  f.handler = async (url, options) => {
    if (url.endsWith('/queryXspkjg.do')) return response(url, { success: true, pkjgList: [
      { ...row, WID: 'empty-class', BJDM: 'empty-class' },
      { ...row, WID: 'failed-class', BJDM: 'failed-class' },
      { ...row, WID: 'missing-field', BJDM: 'missing-field' },
      row, { ...row, WID: 'second-row', XQ: 2 },
      { ...row, WID: 'other-row', BJDM: 'other-class', KBBZ: 'QQ: 987654321' },
      { ...row, WID: 'unrecognized-format', BJDM: 'unrecognized-format' },
    ] });
    if (url.endsWith(path)) {
      assert.equal(options.method, 'POST');
      assert.equal(new Headers(options.headers).get('Content-Type'), 'application/x-www-form-urlencoded');
      if (options.body === 'BJDM=empty-class') {
        if (pauseFirst) {
          firstStarted.resolve();
          await finishFirst.promise;
        }
        if (unavailable) throw Error('offline');
        return response(url, { success: true, data: [] });
      }
      if (options.body === 'BJDM=failed-class') return response(url, { success: false }, 500);
      if (options.body === 'BJDM=unrecognized-format') return response(url, { success: true, data: [{ BJQH: '请加 QQ: 987654321' }] });
      if (options.body === 'BJDM=missing-field') return response(url, '<html></html>', 200, 'text/html');
      const group = options.body === 'BJDM=001-A' ? groupPublished ? null : ' QQ: 123456789 ' : groupPublished ? ' QQ: 567890123 ' : null;
      return response(url, { success: true, data: [{ BJQH: group, KBBZ: null }] });
    }
  };
  const requests = () => f.calls.filter(call => call.url.endsWith(path)).map(call => call.options.body);
  const initialRequests = ['BJDM=empty-class', 'BJDM=failed-class', 'BJDM=missing-field', 'BJDM=001-A', 'BJDM=other-class', 'BJDM=unrecognized-format'];
  const refreshing = f.learning.refresh();
  try {
    await firstStarted.promise;
    await tick();
    assert.deepEqual(requests(), initialRequests, 'every class starts while the first request is pending');
    assert.equal(f.learning.getSnapshot().schedule, null);
  } finally {
    pauseFirst = false;
    finishFirst.resolve();
    assert.equal(await refreshing, true);
  }
  const reopened = fixture(f.files);
  await reopened.learning.restore();
  const view = scheduleModule.schoolScheduleView(reopened.learning.getSnapshot());
  assert.equal(view.courseFor('3').qqGroup, ' QQ: 123456789 ');
  assert.deepEqual(reopened.learning.getSnapshot().schedule.qqGroups, { '001-A': ' QQ: 123456789 ', 'unrecognized-format': '请加 QQ: 987654321' });
  assert.equal(view.courseFor('jw:other-class').qqGroup, undefined);
  assert.equal(view.courseFor('jw:unrecognized-format').qqGroup, '请加 QQ: 987654321');
  assert.equal(await f.learning.refresh(), true);
  await tick();
  assert.deepEqual(requests().slice(initialRequests.length), initialRequests, 'the next timetable refresh reads all classes again');
  unavailable = true;
  const beforeFailure = requests().length;
  assert.equal(await f.learning.refresh(), true, 'a failed class detail request still saves the valid timetable');
  await tick();
  assert.deepEqual(requests().slice(beforeFailure), initialRequests, 'one failed request does not discard the other class results');
  let nextView = scheduleModule.schoolScheduleView(f.learning.getSnapshot());
  assert.equal(nextView.courseFor('3').qqGroup, ' QQ: 123456789 ');
  assert.equal(nextView.courseFor('jw:other-class').qqGroup, undefined);
  unavailable = false;
  groupPublished = true;
  assert.equal(await f.learning.refresh(), true);
  await tick();
  nextView = scheduleModule.schoolScheduleView(f.learning.getSnapshot());
  assert.equal(nextView.courseFor('3').qqGroup, undefined, 'a group removed by the school is no longer shown');
  assert.equal(nextView.courseFor('jw:other-class').qqGroup, ' QQ: 567890123 ', 'a group published after the first refresh becomes visible');
});

test('expired teaching-class requests settle without renewing or replaying', async () => {
  const f = await boundFixture(learningFixture({ refreshSchedule: true }));
  await f.learning.restore();
  const row = { WID: 'first', BJDM: '001-A', KCMC: '测试课程', XQ: 1,
    KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  f.handler = async url => {
    if (url.endsWith('/queryXspkjg.do')) return response(url, { success: true, pkjgList: [row, { ...row, WID: 'second', BJDM: 'second' }] });
    if (url.endsWith('/acquireJxbxx.do')) return response(url, {}, 401);
  };
  assert.equal(await f.learning.refresh(), true);
  await tick();
  assert.deepEqual(f.calls.filter(call => new URL(call.url).hostname !== 'lnt.xmu.edu.cn').map(call => new URL(call.url).pathname.split('/').at(-1)),
    ['kfdxnxqcx.do', 'getZcxx.do', 'queryXspkjg.do', 'acquireJxbxx.do', 'acquireJxbxx.do']);
  assert.equal(f.learning.getSnapshot().message, null);
  assert.equal(f.learning.getSnapshot().schedule.rows.length, 2);
});

test('a teaching-class lookup uses the bound cookie during an independent timetable recovery', async () => {
  const f = await boundFixture();
  const recoveryStarted = deferred(), finishRecovery = deferred();
  let scheduleAttempts = 0;
  f.handler = async (url, options) => {
    if (url.endsWith('/queryXspkjg.do') && ++scheduleAttempts === 1) return response(url, {}, 401);
    if (url.endsWith('/acquireJxbxx.do')) return response(url, {}, 401);
    if (url === JW_APP) {
      recoveryStarted.resolve();
      await finishRecovery.promise;
    }
    return apiResponse(url, options);
  };
  const timetable = f.schoolDevice.read('jwSchedule', { jwTermCode: '20261' }, recoveryAccount);
  await Promise.race([recoveryStarted.promise, timetable.then(() => assert.fail('timetable did not renew'))]);
  try {
    const group = f.schoolDevice.read('jwClass', { classCode: '001-A' }, recoveryAccount, undefined, { renewed: true });
    const rejected = assert.rejects(group, { code: 'AUTH_REQUIRED', httpStatus: 401 });
    await tick();
    const requests = f.calls.filter(call => call.url.endsWith('/acquireJxbxx.do'));
    assert.equal(requests.length, 1, 'group lookup must not wait for the pending renewal');
    assert.equal(requestCookie(requests[0]), 'JSESSIONID=cached-jw');
    await rejected;
  } finally {
    finishRecovery.resolve();
    assert.deepEqual(await timetable, { success: true, pkjgList: [] });
  }
  assert.equal(scheduleAttempts, 2);
  assert.equal(f.calls.filter(call => call.url.endsWith('/acquireJxbxx.do')).length, 1);
});

test('decrement at the minimum teaching week keeps following the calendar into Monday', async () => {
  const sunday = Date.parse('2026-11-15T23:55:00+08:00');
  const schedule = { jwTermCode: '20261', name: '测试学期', currentWeek: 1, weeks: [1, 2], weekAt: sunday, rows: [] };
  const f = await boundFixture(learningFixture({ schedule, scheduleAt: sunday }));
  await f.learning.restore();
  const app = pages(f);
  app.todoClock.now = sunday;
  assert.equal(app.render().week, 1);
  app.schedulePage().props.titleProps.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
  assert.equal(app.render().week, 1);
  app.todoClock.now += 10 * 60_000;
  assert.equal(app.render().week, 2);
});

test('school timetable reaches today, selected weeks and conflict details through the provider', async () => {
  const f = fixture(), app = pages(f);
  const morning = Date.parse('2026-11-16T07:30:00+08:00');
  app.todoClock.now = Date.parse('2026-11-15T23:55:00+08:00');
  app.render();
  app.runStartupEffects();
  await tick();
  const weekday = 1;
  const row = { WID: 'school-row', BJDM: '001-A', KCMC: '学校课程', JASMC: '学校教室 101', JSXM: '张老师', XQ: weekday, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const wednesdayRow = { ...row, WID: 'second-room', XQ: 3, KSJCDM: 3, JSJCDM: 4, KSSJ: '1010', JSSJ: '1150', JASMC: '西部片区2号楼109', ZCMC: '8-10周，双周' };
  const englishTermName = 'Fall semester of the 2026-2027 academic year';
  f.handler = async (url, options) => url.includes('kfdxnxqcx') ? response(url, { code: 'fixture-status', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: englishTermName, XNXQYWMC: englishTermName }] } } })
    : url.includes('queryXspkjg.do') ? response(url, { success: true, pkjgList: [
      row, { ...row, WID: 'monday-later', ZCMC: '10周' },
      wednesdayRow, { ...wednesdayRow, WID: 'same-building', JASMC: '西部片区2号楼102' },
      { ...row, WID: 'overlap', BJDM: 'other-class', KCMC: '重叠课程', JSXM: '李老师', JASMC: '学校教室 202' },
    ] })
    : url.endsWith('/acquireJxbxx.do') ? response(url, { success: true, data: [{ BJQH: options.body === 'BJDM=001-A' ? ' 请加群 \n１２３４５６７８９，备注姓名 ' : '群号待定，联系 123456789 或 ９８７６５４３２１' }] })
    : url.includes('/todos') ? response(url, { todo_list: [] }) : undefined;
  const login = loginFixture(f);
  app.todoClock.now = morning;
  assert.equal(await login, true);
  let context = app.render();
  app.runStartupEffects();
  assert.equal(context.todos.length, 0);
  assert.equal(context.timetable.currentWeek, 8);
  assert.equal(context.week, 8);
  assert.equal(context.data.showWeekends, false);
  assert.equal(context.timetable.sessionsForWeek(8).length, 3);
  assert.match(JSON.stringify(app.courseList()), /张老师/);
  assert.doesNotMatch(JSON.stringify(app.courseList()), /001-A|教学班代码/);
  assert.doesNotMatch(JSON.stringify(app.schedulePage()), /测试学期|节次方案/);
  const today = app.today();
  const carousel = app.find(today, props => props?.horizontal);
  assert.ok(carousel, 'the first timetable after login uses the new day');
  const card = app.find(today, props => props?.label === '查看学校课程课程详情，未发起签到');
  assert.ok(card, 'today displays school lessons even when there are no todos');
  const schoolBlock = app.resourceBlock(today, 'jw');
  assert.equal(schoolBlock.type(schoolBlock.props).props.title, undefined, 'the resource gate exposes school lessons');
  const pulses = app.pulses;
  card.type(card.props).props.onPress();
  assert.equal(app.pulses, pulses + 1);
  const route = app.navigations.at(-1)[1];
  assert.equal(route.pathname, '/course');
  const openingCalls = f.calls.length;
  const detail = app.courseDetail(route.params.id, route.params.session, route.params.week);
  const details = JSON.stringify(detail);
  assert.match(details, /授课学期.*课程群号.*１２３４５６７８９/);
  const groupNumber = app.find(detail, props => props?.children === '１２３４５６７８９');
  assert.equal(groupNumber.props.style.textDecorationLine, 'underline');
  assert.equal(groupNumber.props.accessibilityRole, 'link');
  const qq = app.find(detail, props => props?.label === '打开 QQ 群名片');
  assert.ok(app.find(qq, props => props?.source === 1 && props?.resizeMode === 'contain'));
  assert.equal(qq.props.style.transform[0].translateY, 4);
  assert.ok(app.find(detail, (props, node) => node.type === React.Fragment
    && props.children?.[0] === ' 请加群 \n' && props.children?.[1]?.props?.children === '１２３４５６７８９'
    && props.children?.[2] === '\u2060' && props.children?.[3]?.props?.label === '打开 QQ 群名片'
    && props.children?.[4] === '，备注姓名 '));
  const qqButton = qq.type(qq.props);
  const copyPulses = app.pulses;
  groupNumber.props.onLongPress();
  qqButton.props.onLongPress();
  assert.equal(qqButton.props.accessibilityActions[0].name, 'longpress');
  qqButton.props.onAccessibilityAction({ nativeEvent: { actionName: 'longpress' } });
  assert.deepEqual(app.copied, ['123456789', '123456789', '123456789']);
  assert.equal(app.pulses, copyPulses + 3);
  assert.deepEqual(app.toasts.slice(-3), ['已复制', '已复制', '已复制']);
  assert.deepEqual(app.openedUrls, []);
  const start = { nativeEvent: { pageX: 100, pageY: 100 } };
  const dragged = { nativeEvent: { pageX: 120, pageY: 100 } };
  groupNumber.props.onTouchStart(start);
  groupNumber.props.onTouchMove(dragged);
  groupNumber.props.onPress(dragged);
  groupNumber.props.onTouchStart(start);
  groupNumber.props.onTouchCancel();
  groupNumber.props.onPress(start);
  assert.deepEqual(app.openedUrls, [], 'dragging from the number does not launch QQ');
  assert.equal(app.pulses, copyPulses + 3, 'dragging or canceling the number gives no pulse');
  assert.equal(groupNumber.props.onPointerDown, undefined);
  groupNumber.props.onTouchStart(start);
  groupNumber.props.onPress(start);
  qqButton.props.onPress();
  const groupUrl = 'mqqapi://card/show_pslcard?src_type=internal&version=1&uin=123456789&card_type=group&source=qrcode';
  assert.deepEqual(app.openedUrls, [groupUrl, groupUrl]);
  assert.equal(app.copied.length, 3);
  assert.match(details, /张老师/);
  assert.equal((details.match(/周一 8:00 — 9:40/g) ?? []).length, 1);
  assert.equal((details.match(/周三 10:10 — 11:50/g) ?? []).length, 1);
  const monday = app.find(detail, props => props?.children?.[0]?.props?.children === '周一 8:00 — 9:40');
  const wednesdayDetails = app.find(detail, props => props?.children?.[0]?.props?.children === '周三 10:10 — 11:50');
  assert.deepEqual(Array.from(monday.props.children, line => line.props.children), ['周一 8:00 — 9:40', '学校教室 101', '8周、10周 第1-2节']);
  assert.deepEqual(Array.from(wednesdayDetails.props.children, line => line.props.children), ['周三 10:10 — 11:50', '西部片区2号楼109/102', '8-10周，双周 第3-4节']);
  assert.equal(context.data.schedule.name, englishTermName);
  assert.match(details, /2026-2027学年 第1学期/);
  assert.doesNotMatch(details, /Fall semester|教学班代码|001-A/);
  const learningCard = app.find(app.courseList(), props => props?.label === '查看课程：学校课程');
  learningCard.props.onPress();
  const learningRoute = app.navigations.at(-1)[1];
  assert.equal(JSON.stringify(app.courseDetail(learningRoute.params.id, learningRoute.params.session, learningRoute.params.week)), details);
  const wednesday = app.find(app.weekGrid(8), props => props?.label === '学校课程，周三，第3至4节');
  assert.ok(wednesday); wednesday.props.onPress();
  const scheduleRoute = app.navigations.at(-1)[1];
  assert.equal(JSON.stringify(app.courseDetail(scheduleRoute.params.id, scheduleRoute.params.session, scheduleRoute.params.week)), details);
  assert.equal(f.calls.length, openingCalls, 'opening details and copying use timetable data without school requests');
  await context.setSettings({ showWeekends: true }); context = app.render();
  const grid = app.weekGrid(8);
  const overlap = app.find(grid, props => props?.label?.includes('2门课程重叠'));
  assert.ok(overlap); overlap.props.onPress();
  const conflictRoute = app.navigations.at(-1)[1];
  assert.equal(conflictRoute.pathname, '/conflicts');
  const conflictList = app.conflicts(conflictRoute.params.session, 8);
  const other = app.find(conflictList, props => props?.label === '查看重叠课程课程详情');
  assert.ok(other); other.props.onPress();
  const otherRoute = app.navigations.at(-1)[1];
  const otherDetail = JSON.stringify(app.courseDetail(otherRoute.params.id, otherRoute.params.session, otherRoute.params.week));
  assert.match(otherDetail, /学校教室 202/); assert.match(otherDetail, /李老师/);
  assert.doesNotMatch(otherDetail, /学校教室 101|西部片区2号楼|打开 QQ 群名片/);
  assert.match(otherDetail, /课程群号.*群号待定，联系 123456789 或 ９８７６５４３２１/);
  const pagerFor = page => app.find(page, props => typeof props?.children === 'function');
  const returnToCurrent = () => app.find(app.schedulePage().props.headerAction, props => props?.label === '回到当前周');
  assert.equal(returnToCurrent(), undefined);
  pagerFor(app.schedulePage()).props.onChange(9); context = app.render();
  assert.equal(context.week, 9);
  assert.deepEqual(context.timetable.sessionsForWeek(9), []);
  assert.equal(JSON.stringify(app.courseDetail('3', undefined, 9)), details);
  const emptyGrid = app.weekGrid(9); assert.match(JSON.stringify(emptyGrid), /08:00/);
  assert.equal(app.find(emptyGrid, props => props?.label?.includes('课程重叠')), undefined);
  const returnButton = returnToCurrent();
  assert.equal(returnButton.props.label, '回到当前周');
  returnButton.props.onPress(); context = app.render();
  assert.equal(context.week, 8);
  assert.equal(pagerFor(app.schedulePage()).props.index, 8);
  assert.equal(returnToCurrent(), undefined);
  pagerFor(app.schedulePage()).props.onChange(7); context = app.render();
  const requestCount = f.calls.length;
  const previousToday = context.todayDate, previousTimetable = context.timetable;
  const listenerCount = app.todoClock.listeners.size;
  app.todoClock.now += 7 * 86_400_000;
  app.schedulePage();
  let updates = app.stateUpdates;
  const unfocus = app.focusSchedule();
  assert.equal(app.stateUpdates, updates + 1, 'focus updates the calendar date before the next render');
  assert.equal(app.todoClock.listeners.size, listenerCount + 1);
  context = app.render();
  assert.strictEqual(context.timetable, previousTimetable);
  assert.equal(context.week, 7, 'returning to the tab preserves a manually selected week');
  returnToCurrent().props.onPress(); context = app.render();
  assert.equal(context.week, 9, 'returning to the current week uses the actual date even without refresh');
  assert.equal(returnToCurrent(), undefined);
  assert.ok(app.find(app.weekGrid(9), props => props?.accessibilityLabel === '今天，周一，11月23日'));
  app.todoClock.now += 7 * 86_400_000;
  updates = app.stateUpdates;
  app.todoClock.emit('active');
  assert.equal(app.stateUpdates, updates + 1, 'foreground return updates the calendar date before the next render');
  context = app.render();
  assert.strictEqual(context.timetable, previousTimetable);
  assert.equal(context.week, 10, 'foreground return follows the school calendar after clearing manual selection');
  assert.equal(returnToCurrent(), undefined);
  assert.strictEqual(context.todayDate, previousToday);
  assert.equal(f.calls.length, requestCount, 'calendar changes do not refresh school data');
  unfocus();
  assert.equal(app.todoClock.listeners.size, listenerCount);
  assert.equal(await f.learning.refresh(), true);
  context = app.render();
  assert.equal(context.timetable.currentWeek, 10);
  assert.equal(context.week, 10);
});

test('course list details retain the original fields and linked teacher outside the selected week', async () => {
  const f = fixture(), app = pages(f); app.render();
  f.handler = async url => url.includes('queryXspkjg.do') ? response(url, { success: true, pkjgList: [
    { WID: 'odd-week', BJDM: '001-A', KCMC: '学校课程', JASMC: '学校教室 301', JSXM: '王老师', XQ: 2, KSJCDM: 1, JSJCDM: 1, KSSJ: '0800', JSSJ: '0845', ZCMC: '1-15周，单周', JCFADM: 'a' },
  ] }) : undefined;
  const login = loginFixture(f); assert.equal(await login, true);
  const context = app.render();
  assert.equal(context.data.schedule.rows.length, 1);
  assert.equal(context.timetable.sessionsForWeek(context.timetable.currentWeek).length, 0);
  const schoolBlock = app.resourceBlock(app.today(), 'jw');
  const empty = app.find(schoolBlock.type(schoolBlock.props), props => props?.title === '今天没有课程');
  assert.ok(empty, 'a lesson-free today shows the empty card when the term has schedule rows');
  const details = JSON.stringify(app.courseDetail('3'));
  assert.match(details, /周二 8:00 — 8:45/); assert.match(details, /1-15周，单周 第1节/);
  assert.doesNotMatch(details, /课程群号/);
  assert.doesNotMatch(details, /授课周|1、3、5、7、9、11、13、15|教学班代码|001-A/);
  assert.match(JSON.stringify(app.courseList()), /王老师/);
  assert.match(details, /学校教室 301/);
  assert.match(details, /王老师/);
});

test('history uses the course and profile ids at the school boundary with one request per course', async () => {
  const f = await boundFixture();
  const history = { rollcalls: [{ rollcall_id: 11, rollcall_time: '2026-11-09T08:17:00Z', title: '课堂签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true }] };
  f.handler = async url => /\/course\/\d+\/student\//.test(url) ? response(url, history) : undefined;
  const data = await f.schoolDevice.read('history', { courseId: 3 }, recoveryAccount);
  assert.deepEqual(data, history);
  assert.equal(f.calls[0].url, 'https://lnt.xmu.edu.cn/api/course/3/student/42/rollcalls');
  assert.equal(f.calls.length, 1);
  for (const params of [undefined, { courseId: '../4' }, { courseId: -1 }]) {
    await assert.rejects(f.schoolDevice.read('history', params, recoveryAccount), { code: 'INVALID_HISTORY_QUERY' });
  }
  for (const owner of [undefined, { ...recoveryAccount, lntId: 43 }, { ...recoveryAccount, lntId: '42?other=1' }]) {
    await assert.rejects(f.schoolDevice.read('history', { courseId: 3 }, owner), { code: 'AUTH_REQUIRED' });
  }
  assert.equal(f.calls.length, 1, 'invalid identifiers never reach fetch');
});

test('history page entry, toolbar and pull context refresh history independently and render school results', async () => {
  const f = fixture();
  const login = loginFixture(f); assert.equal(await login, true);
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  f.handler = async url => url.includes('/rollcalls') ? response(url, { rollcalls: [
    { rollcall_id: 11, rollcall_time: model.historyDate(now) + 'T04:00:00Z', title: '本日课堂', student_status: 'on_call', status: 'on_call_fine', student_status_detail: '学校确认', is_number: true },
    { rollcall_id: 12, rollcall_time: model.historyDate(yesterday) + 'T04:00:00Z', title: '昨日课堂', student_status: 'absent', status: 'absent', student_status_detail: null, type: 'qr_rollcall' },
    { rollcall_id: 13, rollcall_time: '2026-11-09T00:17:00Z', title: '2026-11-09 08:17 课堂签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true },
    { rollcall_id: 14, rollcall_time: '2026-09-09T00:07:00Z', title: '零点课堂', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true },
    { rollcall_id: 15, rollcall_time: '2026-11-09T01:17:00Z', title: '2026-11-09 23:59 课堂签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true },
  ] }) : undefined;
  const app = pages(f); app.render(); app.runStartupEffects(); await tick();
  app.render(); app.runStartupEffects();
  let screen = app.historyPage();
  f.calls.length = 0; app.focusHistory(); await tick(); app.render();
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].url, /\/course\/3\/student\/42\/rollcalls/);
  assert.equal(app.derivations.history, 0, 'the provider leaves history formatting to its page');
  screen = app.historyPage();
  let swipe = app.find(screen, props => props?.max === 1);
  const today = app.historyContents(0), all = app.historyContents(1);
  assert.equal(app.derivations.history, 5, 'both pages reuse the formatted history');
  const historyRows = app.find(all, props => Array.isArray(props?.children) && props.children.some(item => item?.key === '3:13'));
  const fixedRecords = historyRows.props.children.map(item => item.key).filter(key => ['3:13', '3:14', '3:15'].includes(key));
  assert.deepEqual(fixedRecords, ['3:15', '3:13', '3:14']);
  const text = tree => JSON.stringify(tree, (key, value) => key === '_owner' || typeof value === 'function' ? undefined : value);
  assert.doesNotMatch(text(all), /本日课堂|昨日课堂|2026-11-09 08:17 课堂签到|零点课堂|23:59/);
  assert.ok(app.find(today, props => props?.children === course.name), 'the card title is only the course name');
  assert.ok(app.find(all, props => React.Children.toArray(props?.children).join('') === '11月9日 8:17 数字签到'));
  assert.ok(app.find(all, props => React.Children.toArray(props?.children).join('') === '11月9日 9:17 数字签到'));
  assert.ok(app.find(all, props => React.Children.toArray(props?.children).join('') === '9月9日 8:07 数字签到'));
  assert.match(text(today), /已签到/); assert.match(text(today), /数字签到/); assert.match(text(today), /学校确认/);
  assert.doesNotMatch(text(today), /缺勤/); assert.match(text(all), /缺勤/); assert.match(text(all), /二维码签到/);
  const segments = app.find(screen, props => props?.labels?.includes('全部'));
  segments.props.onChange(1); assert.equal(app.find(app.historyPage(), props => props?.max === 1).props.index, 1);
  swipe.props.onChange(0); assert.equal(app.find(app.historyPage(), props => props?.max === 1).props.index, 0);
  const tree = app.pageTree(screen), button = app.find(tree, props => props?.label === '刷新历史签到');
  let historyCompleted;
  const unsubscribe = f.learning.subscribe(() => {
    if (!f.learning.getSnapshot().historyRefreshing && !historyCompleted) historyCompleted = app.render();
  });
  assert.ok(button); f.calls.length = 0; button.props.onPress(); await tick();
  unsubscribe();
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].url, /rollcalls/);
  assert.ok(historyCompleted?.historyRefreshing || historyCompleted?.historySyncResult === 'success', 'history never returns to idle between saving and feedback');
  const completed = app.render();
  assert.equal(completed.historyRefreshing, false);
  assert.equal(completed.historySyncResult, 'success');
  app.runStartupEffects();
  assert.equal(app.todoClock.timer.delay, 1000);
  app.todoClock.timer.callback();
  assert.equal(app.render().historySyncResult, null);
  const savedHandler = f.handler;
  f.handler = async url => url.includes('/rollcalls') ? response(url, {}, 500) : savedHandler(url);
  button.props.onPress(); await tick();
  const failed = app.render();
  assert.equal(failed.historySyncResult, null);
  assert.equal(failed.data.historyMessage, '学校服务异常');
  f.handler = savedHandler;
  button.props.onPress(); await tick();
  assert.equal(app.render().historySyncResult, 'success');
  const scroll = app.find(tree, props => props?.value?.refresh);
  assert.ok(scroll, 'pull-to-refresh receives the same history-specific action');
  const priorPulses = app.pulses;
  f.calls.length = 0; app.pull(scroll.props.value); await tick();
  assert.equal(app.pulses, priorPulses + 1);
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].url, /rollcalls/);
  f.calls.length = 0; app.render(); app.refreshButton().props.onPress(); await tick();
  assert.equal(f.calls.some(call => /\/course\/\d+\/student\//.test(call.url)), false);
  assert.equal(f.calls.some(call => call.url === rollcallsUrl), true);
});


test('real refresh goes directly from busy to success on the first completed snapshot', async () => {
  const f = await boundFixture();
  f.handler = async url => url.includes('/todos') ? response(url, { todo_list: [] }) : undefined;
  await f.learning.restore();
  const app = pages(f);
  app.render();
  app.runStartupEffects();
  await tick();
  app.render();
  app.runStartupEffects();

  const task = f.learning.refresh();
  assert.equal(app.render().refreshing, true);
  app.runStartupEffects();
  let completed;
  const unsubscribe = f.learning.subscribe(() => {
    if (!f.learning.getSnapshot().refreshing && !completed) completed = app.render();
  });
  assert.equal(await task, true);
  unsubscribe();
  assert.equal(completed?.data.message, null);
  assert.equal(completed?.refreshing, false);
  assert.equal(completed?.syncResult, 'success', 'the finished snapshot already includes the feedback');
  app.runStartupEffects();
  const firstTimer = app.todoClock.timer;
  assert.equal(firstTimer.delay, 1000);

  app.render().refreshHistory();
  await tick();
  assert.equal(app.render().historySyncResult, 'success');
  app.runStartupEffects();
  const historyTimer = app.todoClock.timer;
  assert.equal(historyTimer.delay, 1000);
  assert.notEqual(firstTimer, historyTimer);
  assert.equal(app.todoClock.timers.size, 2, 'both results have independent timers');

  const another = f.learning.refresh();
  assert.equal(app.render().refreshing, true);
  app.runStartupEffects();
  assert.equal(app.todoClock.timers.has(firstTimer), false, 'starting again cancels the previous result timer');
  assert.equal(app.todoClock.timers.has(historyTimer), true);
  assert.equal(await another, true);
  assert.equal(app.render().syncResult, 'success');
  app.runStartupEffects();
  const secondTimer = app.todoClock.timer;
  firstTimer.callback(); // A timer callback already queued before cancellation may still run.
  assert.equal(app.render().syncResult, 'success');
  historyTimer.callback();
  assert.equal(app.render().historySyncResult, null);
  assert.equal(app.render().syncResult, 'success');
  secondTimer.callback();
  assert.equal(app.render().syncResult, null);
  app.runStartupEffects();
  assert.equal(app.todoClock.timers.size, 0);
});

test('a late history result cannot clear or replace the request after switching accounts', async () => {
  const f = await boundFixture();
  const other = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
  const data = envelope(f);
  data.accounts.push({ account: other, learning: learningFixture({ account: other }), session: null });
  f.files.set(cacheName, JSON.stringify(data));
  f.handler = async url => url.includes('/todos') ? response(url, { todo_list: [] }) : undefined;
  await f.learning.restore();
  const app = pages(f);
  const first = deferred(), next = deferred();
  const tasks = [first.promise, next.promise];
  f.learning.refreshHistory = () => tasks.shift();
  app.render().refreshHistory();
  assert.equal(app.render().historyRefreshing, true);
  assert.equal(await app.render().selectAccount(other.lntId), true);
  assert.equal(app.render().historyRefreshing, false);
  assert.equal(await app.render().selectAccount(recoveryAccount.lntId), true);
  await tick();
  assert.equal(app.render().data.account.lntId, recoveryAccount.lntId);
  app.render().refreshHistory();
  first.resolve(true);
  await tick();
  assert.equal(app.render().historyRefreshing, true);
  assert.equal(app.render().historySyncResult, null);
  next.resolve(true);
  await tick();
  assert.equal(app.render().historyRefreshing, false);
  assert.equal(app.render().historySyncResult, 'success');
});


async function classReminderEditor({ f = fixture(), enabled = true } = {}) {
  await f.learning.restore();
  if (enabled) await f.learning.setSettings({ classReminders: true });
  f.cacheMoves.length = 0;
  const syncs = [];
  f.syncClassReminders = async () => {
    const { classReminders, classReminderMinutes } = f.learning.getSnapshot();
    syncs.push([classReminders, classReminderMinutes]);
    return !f.failClassSync;
  };
  const app = pages(f);
  function controls() {
    app.render();
    const component = app.find(app.settings(), (_, node) => node.type?.name === 'ClassReminderSettingsRows');
    const rows = component.type(component.props);
    return {
      minutes: app.find(app.find(rows, props => props?.title === '提前时间')?.props.trailing,
        props => props?.accessibilityLabel === '课前提醒提前分钟数')?.props,
      toggle: app.find(rows, props => props?.title === '课前提醒').props.trailing.props,
      retry: app.find(rows, props => props?.label === '重试课前提醒设置')?.props,
    };
  }
  return { f, app, syncs, controls };
}

test('class reminder enable stays retryable when local learning metadata is unreadable', async () => {
  const f = fixture(new Map([[cacheName, cacheEnvelope(null)]]));
  f.failRead = true;
  const { app, syncs, controls } = await classReminderEditor({ f, enabled: false });
  controls().toggle.onValueChange(true);
  await tick();
  assert.equal(app.render().data.metadataRestoreFailed, true);
  assert.equal(controls().toggle.value, false);
  assert.equal(controls().toggle.disabled, false);
  assert.deepEqual(f.cacheMoves, []);
  assert.deepEqual(syncs, []);
  assert.ok(controls().retry, 'a failure before saving still offers retry');

  f.failRead = false;
  controls().retry.onPress();
  await tick();
  assert.equal(controls().toggle.value, true);
  assert.equal(controls().retry, undefined);
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.deepEqual(syncs, [[true, 10]]);
});

test('an older class reminder retry cannot overwrite feedback after a newer save', async () => {
  const data = JSON.parse(cacheEnvelope(learningFixture()));
  const account = { ...recoveryAccount, lntId: 43, studentNumber: '004343' };
  data.accounts.push({ account, learning: learningFixture({ account }), session: null });
  const f = fixture(new Map([[cacheName, JSON.stringify(data)]]));
  const { app, controls } = await classReminderEditor({ f, enabled: false });
  f.failWrite = true;
  controls().toggle.onValueChange(true);
  await tick();
  const retry = controls().retry;
  assert.ok(retry);
  f.failWrite = false;

  const permission = deferred();
  f.requestReminderAccess = () => permission.promise;
  retry.onPress();
  f.requestReminderAccess = async () => true;
  controls().toggle.onValueChange(true);
  await tick();
  assert.equal(controls().toggle.value, true);
  assert.equal(controls().retry, undefined);

  const changingAccount = deferred(), finishChange = deferred();
  f.beforeMove = changingAccount.resolve;
  f.moveGate = finishChange;
  const switching = app.render().selectAccount(account.lntId);
  await changingAccount.promise;
  try {
    permission.resolve(true);
    await tick();
    assert.equal(controls().retry, undefined, 'the newer save still owns the retry feedback');
  } finally {
    finishChange.resolve();
    await switching;
  }
});

test('class reminder minutes save and sync once when editing ends', async () => {
  const { f, syncs, controls } = await classReminderEditor();
  for (const value of ['1', '12', '120']) {
    controls().minutes.onChangeText(value);
    await tick();
    assert.equal(controls().minutes.value, value);
    assert.deepEqual(f.cacheMoves, []);
    assert.deepEqual(syncs, []);
  }
  controls().minutes.onBlur();
  await tick();
  assert.equal(controls().minutes.value, '120');
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.deepEqual(syncs, [[true, 120]]);
});

test('a minutes edit submitted during an earlier save keeps the newest value', async () => {
  const { f, syncs, controls } = await classReminderEditor();
  const gate = deferred(), saving = deferred();
  f.moveGate = gate;
  f.beforeMove = saving.resolve;
  controls().minutes.onChangeText('120');
  controls().minutes.onBlur();
  await saving.promise;
  controls().minutes.onChangeText('010');
  controls().minutes.onBlur();
  gate.resolve();
  await tick();
  assert.equal(controls().minutes.value, '10');
  assert.deepEqual(f.cacheMoves, [cacheName, cacheName]);
  assert.deepEqual(syncs, [[true, 120], [true, 10]]);
});

test('turning off class reminders while typing saves the final minutes without scheduling them', async () => {
  const { f, syncs, controls } = await classReminderEditor();
  const { minutes, toggle } = controls();
  f.dismissKeyboard = () => minutes.onBlur();
  minutes.onChangeText('120');
  // The handled Switch tap reaches onValueChange with the input still focused.
  toggle.onValueChange(false);
  await tick();
  assert.equal(controls().toggle.value, false);
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.deepEqual(syncs, [[false, 120]]);

  controls().toggle.onValueChange(true);
  await tick();
  assert.equal(controls().minutes.value, '120');
  assert.deepEqual(syncs, [[false, 120], [true, 120]]);
});

test('leaving settings saves the final class reminder minutes even without input blur', async () => {
  const { f, app, syncs, controls } = await classReminderEditor();
  controls();
  const leave = app.focusSettings();
  controls().minutes.onChangeText('999');
  const { minutes } = controls();
  leave();
  await tick();
  assert.deepEqual(syncs, [[true, 999]]);
  minutes.onBlur();
  await tick();
  assert.equal(controls().minutes.value, '999');
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.deepEqual(syncs, [[true, 999]]);
});

test('tapping another settings switch ends the class reminder minutes edit', async () => {
  const { f, app, syncs, controls } = await classReminderEditor();
  controls().minutes.onChangeText('45');
  const { minutes } = controls();
  f.dismissKeyboard = () => minutes.onBlur();
  const refresh = app.find(app.settings(), props => props?.title === '刷新课表').props.trailing.props;
  refresh.onValueChange(!refresh.value);
  await tick();
  assert.equal(controls().minutes.value, '45');
  assert.deepEqual(syncs, [[true, 45]]);
});

test('empty, zero and equivalent class reminder minutes restore 10 without saving or syncing', async () => {
  const { f, syncs, controls } = await classReminderEditor();
  for (const value of ['', '0', '010']) {
    controls().minutes.onChangeText(value);
    controls().minutes.onBlur();
    await tick();
    assert.equal(controls().minutes.value, '10');
  }
  assert.deepEqual(f.cacheMoves, []);
  assert.deepEqual(syncs, []);
});

test('a class reminder minutes submission can retry both a failed write and failed scheduling', async () => {
  const { f, app, syncs, controls } = await classReminderEditor();
  f.failWrite = true;
  controls().minutes.onChangeText('60');
  controls().minutes.onBlur();
  await tick();
  assert.equal(controls().minutes.value, '10');
  assert.deepEqual(syncs, []);

  f.failWrite = false;
  f.failClassSync = true;
  controls().retry.onPress();
  await tick();
  assert.equal(controls().minutes.value, '60');
  assert.deepEqual(app.toasts, ['提醒设置失败']);

  controls().minutes.onChangeText('060');
  controls().minutes.onBlur();
  await tick();
  assert.equal(controls().minutes.value, '60');
  assert.deepEqual(syncs, [[true, 60]]);
  assert.ok(controls().retry, 'an equivalent edit keeps the failed sync retryable');

  f.failClassSync = false;
  controls().retry.onPress();
  await tick();
  assert.equal(controls().retry, undefined);
  assert.deepEqual(f.cacheMoves, [cacheName]);
  assert.deepEqual(syncs, [[true, 60], [true, 60]]);
});

test('settings share the lavender switch colors, reminder icons and the minutes baseline', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f);
  await app.render().setSettings({ examReminders: true, classReminders: true, classReminderMinutes: 25 });
  app.render();
  const page = app.settings();
  const classRows = app.find(page, (_, node) => node.type?.name === 'ClassReminderSettingsRows');
  assert.ok(classRows);
  const rows = classRows.type(classRows.props);
  for (const title of ['签到提醒', '考试提醒', '刷新课表', '课表显示周末', '课前提醒']) {
    const control = app.find(title === '课前提醒' ? rows : page, props => props?.title === title).props.trailing;
    assert.equal(control.props.trackColor.false, '#ded6e4', title);
    assert.equal(control.props.trackColor.true, '#8c7c9b', title);
    assert.equal(control.props.thumbColor, '#fff', title);
  }
  const examTime = app.find(page, props => props?.title === '提前时间');
  assert.equal(examTime.props.icon, app.find(page, props => props?.title === '考试提醒').props.icon);
  const classTime = app.find(rows, props => props?.title === '提前时间');
  assert.equal(classTime.props.icon, app.find(rows, props => props?.title === '课前提醒').props.icon);
  const minutes = classTime.props.trailing;
  const [input, unit] = minutes.props.children;
  assert.equal(minutes.props.style[1].alignItems, 'baseline');
  assert.equal(input.props.value, '25');
  assert.equal(unit.props.children, '分钟');
  assert.equal(input.props.style[0].fontSize, unit.props.style.fontSize);
  assert.equal(input.props.style[0].lineHeight, unit.props.style.lineHeight);
});

test('the homework sheet previews discrete limits while dragging and saves on release only', async () => {
  const f = fixture(new Map([[cacheName, cacheEnvelope(learningFixture())]]));
  await f.learning.restore();
  const app = pages(f);
  app.render();
  const sheet = () => app.homeworkSheet();
  const slider = () => app.find(sheet(), p => p?.accessibilityRole === 'adjustable' && p.accessibilityLabel === '作业显示数量');
  assert.equal(slider()?.props.accessibilityValue.text, '3 条');
  slider().props.onLayout({ nativeEvent: { layout: { width: 324 } } });
  const track = slider().props;
  assert.equal(track.onStartShouldSetResponder(), true);
  track.onResponderGrant({ nativeEvent: { locationX: 72 } });
  for (const [x, label] of [[0, '1 条'], [162, '6 条'], [324, '全部'], [282, '10 条']]) {
    track.onResponderMove({ nativeEvent: { locationX: x } });
    track.onResponderMove({ nativeEvent: { locationX: x } });
    assert.equal(slider().props.accessibilityValue.text, label);
    assert.ok(app.find(sheet(), p => p?.children === label));
    await tick();
    assert.equal(app.render().data.homeworkLimit, 3);
  }
  assert.equal(app.sliderTicks, 4, 'one tick per new detent, including a reversal');
  const saving = f.moveGate = deferred();
  track.onResponderRelease({ nativeEvent: { locationX: 282 } });
  await tick();
  assert.equal(app.render().data.homeworkLimit, 3, 'the save is still waiting on disk');
  assert.equal(slider().props.accessibilityValue.text, '10 条', 'the thumb keeps its released detent');
  const reopened = app.homeworkSheet({ reopened: true });
  assert.equal(app.find(reopened, p => p?.accessibilityRole === 'adjustable').props.accessibilityValue.text, '10 条');
  assert.equal(app.find(app.settings(), p => p?.title === '作业显示数量').props.value, '10 条');
  assert.equal(app.sliderTicks, 4, 'release at the same detent stays quiet');
  saving.resolve(); f.moveGate = null;
  await tick();
  assert.equal(app.render().data.homeworkLimit, 10);
  assert.equal(slider().props.accessibilityValue.text, '10 条');
  const onlyRow = app.find(app.today(), props => props?.todo);
  assert.equal(onlyRow.props.last, true);
  assert.deepEqual(f.calls, []);
});

test('one homework settings row opens the saved value and updates after release in the sheet', async () => {
  const f = fixture(), app = pages(f);
  await f.learning.restore();
  await app.render().setSettings({ homeworkLimit: 10 });
  app.render();
  const row = () => app.find(app.settings(), p => p?.title === '作业显示数量' && p.onPress);
  assert.equal(row()?.props.value, '10 条');
  row().props.onPress();
  assert.deepEqual(app.navigations, [['push', '/homework-limit']]);
  assert.equal(app.find(app.expand(app.settings()), p => p?.accessibilityRole === 'adjustable'), undefined);
  const sheet = () => app.homeworkSheet();
  assert.equal(sheet().props.title, '作业显示数量');
  const slider = () => app.find(sheet(), p => p?.accessibilityRole === 'adjustable').props;
  assert.equal(slider().accessibilityValue.text, '10 条');
  slider().onLayout({ nativeEvent: { layout: { width: 324 } } });
  const track = slider();
  track.onResponderGrant({ nativeEvent: { locationX: 282 } });
  track.onResponderMove({ nativeEvent: { locationX: 324 } });
  assert.ok(app.find(sheet(), p => p?.children === '全部'));
  assert.equal(row().props.value, '10 条');
  track.onResponderRelease({ nativeEvent: { locationX: 324 } });
  await tick();
  app.render();
  assert.equal(row().props.value, '全部');
  assert.equal(app.find(sheet(), p => p?.accessibilityRole === 'adjustable').props.accessibilityValue.text, '全部');
});

test('the homework sheet reports a failed save and can retry', async () => {
  const f = fixture(), app = pages(f);
  await f.learning.restore();
  await app.render().setSettings({ homeworkLimit: 10 });
  app.render();
  app.runStartupEffects();
  await tick();
  const slider = () => app.find(app.homeworkSheet(), props => props?.accessibilityRole === 'adjustable').props;
  slider().onLayout({ nativeEvent: { layout: { width: 324 } } });
  function dragToAll() {
    const track = slider();
    const event = { nativeEvent: { locationX: 324 } };
    track.onResponderGrant(event);
    track.onResponderRelease(event);
  }

  f.failMove = true;
  dragToAll();
  await tick();
  app.render();
  assert.deepEqual(app.toasts, ['设置保存失败，请重试']);
  assert.equal(slider().accessibilityValue.text, '10 条');
  assert.equal(envelope(f).settings.homeworkLimit, 10);

  f.failMove = false;
  dragToAll();
  await tick();
  app.render();
  assert.deepEqual(app.toasts, ['设置保存失败，请重试']);
  assert.equal(slider().accessibilityValue.text, '全部');
  assert.equal(envelope(f).settings.homeworkLimit, 'all');
});

test('settings timetable switch persists across reopening', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const setting = () => app.find(app.settings(), props => props?.title === '刷新课表').props.trailing;
  assert.equal(setting().props.value, false);
  setting().props.onValueChange(true); await tick(); app.render();
  assert.equal(setting().props.value, true);
  assert.deepEqual(envelope(f), JSON.parse(cacheEnvelope({ refreshSchedule: true })));
  const reopened = fixture(f.files); await reopened.learning.restore();
  assert.equal(pages(reopened).render().data.refreshSchedule, true);
});

test('the settings page writes the global automatic update preference before reopening', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const setting = () => app.find(app.about(), props => typeof props?.onAutomaticChange === 'function').props;
  assert.equal(setting().automatic, true);
  setting().onAutomaticChange(false); await tick(); app.render();
  assert.equal(setting().automatic, false);
  const reopened = fixture(f.files); await reopened.learning.restore();
  assert.equal(reopened.learning.getSnapshot().autoCheckUpdates, false);
});


const ordinaryPaths = ['/api/activities/7', '/api/my-courses', '/api/semesters', '/api/radar/rollcalls', '/api/todos'];
const timetablePaths = ['/gsapp/sys/wdkbapp/modules/xskcb/kfdxnxqcx.do', '/gsapp/sys/wdkbapp/wdkcb/getZcxx.do', '/gsapp/sys/wdkbapp/wdkcb/queryXspkjg.do'];
test('every ordinary page header and pull callback uses the same setting-controlled batch and school todo previews', async () => {
  for (const enabled of [false, true]) {
    const f = await boundFixture(learningFixture({ refreshSchedule: enabled })); await f.learning.restore();
    const app = pages(f);
    const schoolTodos = [null, '2026-11-14T12:00:00Z', '2026-11-12T12:00:00Z', '2026-11-13T12:00:00Z']
      .map((end_time, index) => ({ ...todo, id: index + 1, title: '学校待办' + (index + 1), end_time, type: '学校类型', is_locked: true }));
    f.handler = async url => url.includes('/todos') ? response(url, { todo_list: schoolTodos }) : undefined;
    for (const page of ['today', 'learning']) for (const entry of ['header', 'pull']) {
      app.render(); const start = f.calls.length, pulses = app.pulses;
      if (entry === 'header') app.refreshButton(page).props.onPress(); else app.pullToRefresh(page);
      assert.equal(app.pulses, pulses + (entry === 'pull' ? 1 : 0), page + ':' + entry);
      assert.equal(f.learning.getSnapshot().refreshing, true, page + ':' + entry + ' starts the batch');
      app.render(); const busyPulses = app.pulses;
      assert.equal(app.pullToRefresh(page), false);
      assert.equal(app.pulses, busyPulses);
      assert.equal(await f.learning.refresh(), true);
      assert.deepEqual(f.calls.slice(start).map(call => new URL(call.url).pathname).sort(), [...ordinaryPaths.filter(path => path !== '/api/activities/7'), ...(enabled ? (page === 'today' && entry === 'header' ? timetablePaths : [timetablePaths[2]]) : [])].sort(), page + ':' + entry);
      assert.equal(app.render().todos.length, 4);
    }
    const preview = app.find(app.today(), props => Array.isArray(props?.children) && props.children.length === 3 && props.children.every(child => child?.props?.todo));
    assert.deepEqual(preview.props.children.map(child => child.props.todo.title), ['学校待办3', '学校待办4', '学校待办2']);
    const pager = app.find(app.learningPage(), props => typeof props?.children === 'function');
    const complete = app.find(pager.props.children(0), props => Array.isArray(props?.children) && props.children.length === 4 && props.children.every(child => child?.props?.todo));
    assert.deepEqual(complete.props.children.map(child => child.props.todo.title), ['学校待办3', '学校待办4', '学校待办2', '学校待办1']);
    assert.equal(complete.props.children[0].props.todo.type, '学校类型');
  }
});

test('homework and attachment reads stay on the bound LNT session and reject external redirects', async () => {
  const f = await boundFixture();
  const detail = { ...todo, data: { description: '<p>测试</p>' }, uploads: [] };
  const detailUrl = lntRoot + 'api/activities/7';
  const uploadUrl = lntRoot + 'api/uploads/reference/11/blob';
  f.handler = async url => url === detailUrl ? response(url, detail)
    : url === uploadUrl ? response(url, 'abc', 200, 'application/octet-stream') : undefined;
  assert.deepEqual(await f.schoolDevice.read('homework', { activityId: 7 }, recoveryAccount), detail);
  assert.deepEqual(Array.from(await f.schoolDevice.read('homeworkUpload', { referenceId: 11 }, recoveryAccount)), [97, 98, 99]);
  assert.deepEqual(f.calls.map(call => call.url), [detailUrl, uploadUrl]);
  f.handler = async url => url === uploadUrl ? redirect(url, 'https://example.invalid/file') : undefined;
  await assert.rejects(f.schoolDevice.read('homeworkUpload', { referenceId: 11 }, recoveryAccount), { code: 'HTTP_ERROR' });
  assert.deepEqual(f.calls.map(call => call.url), [detailUrl, uploadUrl, uploadUrl]);
});

test('provider startup shows cache and refreshes once using the restored settings', async () => {
  for (const [enabled, reminders] of [[false, null], [true, false], [true, true]]) {
    const learning = learningFixture({ account: { ...recoveryAccount, name: '缓存账号' }, refreshSchedule: enabled,
      rollcalls: [{ id: '81', courseId: '3', method: 'number', title: '旧签到', time: '' }] });
    const f = await boundFixture(learning), gate = deferred(), app = pages(f, { reminders });
    f.handler = async url => { if (url.includes('/my-courses')) { await gate.promise; return response(url, { courses: [{ ...course, name: '启动刷新课程' }], pages: 1, total: 1 }); } };
    app.render(); app.runStartupEffects(); await tick();
    const cached = app.render();
    gate.resolve();
    assert.equal(await f.learning.refresh(), true);
    assert.equal(cached.data.account.name, recoveryAccount.name);
    assert.equal(cached.data.todosAt, 1000);
    assert.equal(cached.refreshing, true);
    assert.deepEqual(cached.data.rollcalls.map(item => item.id), ['81']);
    assert.equal(app.render().data.courses[0].name, '启动刷新课程');
    assert.deepEqual(app.render().data.rollcalls, []);
    assert.deepEqual(f.calls.map(call => new URL(call.url).pathname).sort(), [...ordinaryPaths, ...(enabled ? timetablePaths : [])].sort());
  }
});

test('后台提醒无法恢复畅课时保留账号、已有数据和教务访问能力', async () => {
  const f = await boundFixture();
  await f.learning.restore();
  const before = f.learning.getSnapshot();
  const cached = f.files.get(cacheName);
  f.handler = url => {
    if (url === rollcallsUrl) return response(url, {}, 401);
    if (url === lntRoot) return redirect(url, casLogin);
    if (url === casLogin) return response(url, '<html>login</html>', 200, 'text/html');
  };
  await assert.rejects(f.learning.refreshPendingRollcalls(before.account, new AbortController().signal, () => true), { code: 'AUTH_REQUIRED' });
  const data = f.learning.getSnapshot();
  assert.strictEqual(data.account, before.account);
  assert.equal(data.authenticated, true);
  assert.strictEqual(data.todos, before.todos);
  assert.match(data.message, /畅课.*登录失效/);
  assert.equal(f.files.get(cacheName), cached);
  assert.deepEqual(f.calls.map(({ url }) => url), [rollcallsUrl, lntRoot, casLogin]);
  assert.deepEqual(await f.schoolDevice.read('jwTerms', undefined, recoveryAccount), academicTerms);
  f.handler = null;
  await f.learning.refreshPendingRollcalls(before.account, new AbortController().signal, () => true);
  assert.equal(f.learning.getSnapshot().message, null);
});

test('About shows the app icon, ordered settings and an operable repository link', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const rowTitles = () => {
    const rows = React.Children.toArray(React.Children.toArray(app.expand(app.about()).props.children)[1].props.children);
    return rows.map(row => row.props.title);
  };
  assert.deepEqual(rowTitles(), ['版本', 'GitHub 仓库', '自动检查更新', '查看日志']);
  const logoBlock = React.Children.toArray(app.about().props.children)[0];
  assert.equal(logoBlock.props.style.alignItems, 'center');
  const logo = app.find(app.renderCards(logoBlock), (props, node) => node.type === 'Image' && props.source === 56);
  assert.equal(logo?.props.style.width, 88);
  assert.equal(logo?.props.style.height, 88);
  assert.equal(logo.props.style.borderRadius ?? 0, 0);
  assert.equal(logo.props.resizeMode, 'contain');
  const logoChildren = React.Children.toArray(logoBlock.props.children);
  assert.equal(logoChildren.length, 2);
  const [, title] = logoChildren;
  assert.equal(title.props.children, '厦课');
  const version = app.find(app.expand(app.about()), props => props?.title === '版本');
  const versionTap = version.type(version.props);
  assert.ok(app.find(versionTap, props => props?.children === 'v1.0.0'));
  assert.equal(app.find(versionTap, props => props?.name === 'chevron-forward'), undefined);
  const link = app.find(app.about(), props => props?.title === 'GitHub 仓库');
  const tap = link.type(link.props);
  assert.ok(app.find(tap, props => props?.children === 'github.com/Lormited/xmuc'));
  assert.equal(app.find(tap, props => props?.name === 'chevron-forward'), undefined);
  tap.props.onPress(); await tick();
  assert.deepEqual(app.openedUrls, ['https://github.com/Lormited/xmuc']);
  f.openURL = async () => { throw Error('No browser'); };
  tap.props.onPress(); await tick();
  assert.equal(app.toasts.at(-1), '无法打开仓库');
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true }); app.render();
  assert.deepEqual(rowTitles().slice(0, 5), ['版本', 'GitHub 仓库', '自动检查更新', '查看日志', '开发者模式']);
  assert.equal(rowTitles().at(-1), '调试设置');
});

test('secondary page back keeps its hit area and navigation, and sheet close keeps the round background', async () => {
  const f = fixture(); await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const app = pages(f); app.render();
  const header = app.pageTree(app.pageTree(app.about()));
  const back = app.find(header, props => props?.label === '返回');
  const style = Object.assign({}, ...[back.props.style].flat());
  assert.equal(style.width, 44);
  assert.equal(style.height, 44);
  assert.equal(style.backgroundColor, 'transparent');
  assert.equal(back.props.children.props.name, 'chevron-back');
  assert.equal(back.props.children.props.size, 22);
  assert.equal(back.type(back.props).props.accessibilityLabel, '返回');
  assert.equal(back.type(back.props).props.hitSlop, 4);
  back.props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['back', undefined]);
  f.canGoBack = false;
  back.props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['replace', '/']);
  const sheet = app.pageTree(app.simulationSheet());
  const close = app.find(sheet, props => props?.label === '关闭模拟签到');
  assert.equal(close.props.style.backgroundColor, 'rgba(255,255,255,0.36)');
  assert.equal(close.props.children.props.name, 'close');
});

test('developer mode is unlocked from About and persists globally after closing and reopening', async () => {
  const f = fixture(); await f.learning.restore();
  const app = pages(f); app.render();
  const row = title => app.find(app.about(), props => props?.title === title);
  assert.equal(row('开发者模式'), undefined);
  assert.equal(row('签到码共享'), undefined);
  assert.equal(row('调试设置'), undefined);
  const version = app.find(app.about(), props => typeof props?.onUnlock === 'function');
  version.props.onUnlock(); await tick(); app.render();
  assert.equal(row('开发者模式').props.trailing.props.value, true);
  assert.ok(row('调试设置'));
  const query = row('签到码共享');
  assert.equal(query.props.description, '人人为我，我为人人');
  assert.equal(query.props.trailing.props.accessibilityLabel, '签到码共享');
  assert.equal(query.props.trailing.props.value, false);
  query.props.trailing.props.onValueChange(true); await tick(); app.render();
  row('开发者模式').props.trailing.props.onValueChange(false); await tick(); app.render();
  assert.equal(row('开发者模式').props.trailing.props.value, false);
  assert.equal(row('签到码共享'), undefined);
  assert.equal(row('调试设置'), undefined);
  assert.equal(app.find(app.lab(), (_props, node) => node.type === 'VersionUpdateDebugRow'), undefined);
  const reopened = fixture(f.files); await reopened.learning.restore();
  const next = pages(reopened); next.render();
  const toggle = next.find(next.about(), props => props?.title === '开发者模式').props.trailing;
  assert.equal(toggle.props.value, false);
  assert.equal(reopened.learning.getSnapshot().attendanceCodeQuery, true);
  toggle.props.onValueChange(true); await tick(); next.render();
  assert.ok(next.find(next.about(), props => props?.title === '调试设置'));
  assert.equal(next.find(next.about(), props => props?.title === '签到码共享').props.trailing.props.value, true);
});

for (const development of [true, false]) {
  test((development ? 'debug' : 'release') + ' About switch clears the local attendance card and preserves school data', async () => {
    const rollcall = { id: '81', courseId: '3', method: 'number', title: '学校签到', time: '' };
    const f = await boundFixture(learningFixture({ rollcalls: [rollcall] }));
    await f.learning.restore();
    const app = pages(f, { development });
    app.render();
    const labEntry = () => app.find(app.about(), props => props?.title === '调试设置');
    const entry = () => app.find(app.lab(), props => props?.title === '发起模拟签到');
    const start = () => app.find(app.simulationSheet(), props => props?.label === '发起模拟签到');
    const toggle = () => app.find(app.about(), props => props?.title === '开发者模式').props.trailing;
    assert.equal(labEntry(), undefined);
    assert.equal(start(), undefined);
    app.find(app.about(), props => typeof props?.onUnlock === 'function').props.onUnlock();
    await tick(); app.render();
    labEntry().props.onPress();
    assert.deepEqual(app.navigations.at(-1), ['push', '/lab']);
    const saved = selectedEntry(f).learning;
    entry().props.onPress();
    assert.deepEqual(app.navigations.at(-1), ['push', '/simulation-settings']);
    const { startSimulation } = app.render();
    start().props.onPress();
    startSimulation({ method: 'radar', outcome: 'failed', code: '0000' });
    assert.deepEqual(app.navigations.at(-1), ['dismissTo', '/']);
    app.render();
    assert.ok(app.attendanceEntry('模拟签到'));
    assert.ok(start(), 'the sheet remains available while simulations are active');
    assert.equal(app.render().startSimulation({ method: 'radar', outcome: 'failed', code: '0000' }), true);
    const active = app.render().simulations;
    assert.deepEqual(Array.from(active, item => item.method), ['number', 'radar', 'radar']);
    assert.equal(new Set(Array.from(active, item => item.id)).size, 3);
    assert.ok(entry());
    assert.equal(app.find(app.lab(), props => props?.label === '结束模拟签到'), undefined);
    assert.ok(app.attendanceEntry('学校签到'));
    toggle().props.onValueChange(false); await tick(); app.render();
    assert.equal(app.attendanceEntry('模拟签到'), undefined);
    assert.equal(labEntry(), undefined);
    assert.equal(start(), undefined);
    toggle().props.onValueChange(true); await tick(); app.render();
    assert.ok(start());
    assert.equal(app.attendanceEntry('模拟签到'), undefined);
    app.attendanceEntry('学校签到').props.onPress();
    assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['push', { pathname: '/attendance', params: { id: '81' } }]);
    assert.deepEqual(selectedEntry(f).learning, saved);
    assert.deepEqual(f.calls, []);
  });
}

test('signing into a new school account clears signed-out simulations', async () => {
  const f = fixture();
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const app = pages(f);
  app.render();
  const start = () => app.find(app.simulationSheet(), props => props?.label === '发起模拟签到');
  start().props.onPress(); start().props.onPress(); app.render();
  assert.equal(app.render().simulations.length, 2);
  assert.ok(app.attendanceEntry('模拟签到'));
  assert.equal(await loginFixture(f), true);
  app.render();
  assert.ok(app.render().data.account);
  assert.equal(app.render().simulations.length, 0);
  assert.equal(app.attendanceEntry('模拟签到'), undefined);
  assert.ok(start());
});

test('release debug settings expose demo data and ordered diagnostics', async () => {
  const f = fixture(), sent = [];
  f.sendTestReminder = async kind => { sent.push(kind); return true; };
  const app = pages(f, { development: false, reminders: { sync: async () => true, set: async () => true } });
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const context = app.render();

  assert.equal(context.data.account, null);
  assert.deepEqual(context.data.rollcalls, []);
  const lab = app.lab();
  const labRows = React.Children.toArray(lab.props.children);
  assert.deepEqual(labRows.filter(node => node.props.accessibilityRole === 'header').map(node => node.props.children), ['诊断']);
  assert.ok(app.find(lab, props => props?.children === '演示数据'));
  const diagnosis = labRows[labRows.findIndex(node => node.props.children === '诊断') + 1];
  assert.deepEqual(React.Children.toArray(diagnosis.props.children).map(node => node.type === 'VersionUpdateDebugRow' ? '模拟发现新版本' : node.props.title),
    ['模拟发现新版本', '发起模拟签到', '发起签到提醒', '发起考试提醒', '发起课前提醒']);
  for (const title of ['账号卡片', '课程样式', '作业样式', '冲突课程样式', '签到码共享', '签到码查询']) assert.equal(app.find(lab, props => props?.title === title), undefined);
  for (const [title, kind] of [['发起签到提醒', 'attendance'], ['发起考试提醒', 'exam'], ['发起课前提醒', 'class']]) {
    const action = app.find(app.lab(), props => props?.title === title);
    assert.equal(action.props.disabled, false);
    action.props.onPress();
    await tick();
    assert.equal(sent.at(-1), kind);
  }
  assert.deepEqual(sent, ['attendance', 'exam', 'class']);
  assert.equal(app.learningPage().props.headerAction, undefined);
  assert.ok(app.find(lab, (_props, node) => node.type === 'VersionUpdateDebugRow'));
  assert.equal(app.find(lab, props => props?.accessibilityLabel === '模拟签到码'), undefined);
  const simulation = app.find(lab, props => props?.title === '发起模拟签到');
  simulation.props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/simulation-settings']);
  const sheet = app.simulationSheet();
  assert.equal(sheet.props.title, '模拟签到');
  assert.ok(app.find(sheet, props => props?.accessibilityLabel === '模拟签到码'));
  assert.equal(app.find(app.settings(), props => props?.title === '调试设置'), undefined);
  assert.equal(app.find(app.about(), props => props?.title === '调试设置').props.icon, 'flask-outline');
  assert.equal(app.find(app.about(), props => props?.title === '开发者模式').props.icon, 'code-slash-outline');
  assert.equal(app.find(lab, props => props?.title === '签到码服务测试'), undefined);
  assert.equal(app.find(lab, props => props?.title === '运行日志'), undefined);
  const gear = app.profile().props.headerAction;
  assert.equal(gear.props.children.props.name, 'settings-outline');
  assert.equal(gear.props.children.props.size, 23);
  assert.equal(gear.props.style[1].backgroundColor, 'transparent');
  const logEntry = app.find(app.about(), props => props?.title === '查看日志');
  assert.ok(logEntry);
  logEntry.props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/runtime-logs']);
});


test('today renders school course cards by starting section', async () => {
  const f = fixture(), app = pages(f);
  app.todoClock.now = Date.parse('2026-11-16T07:30:00+08:00');
  app.render();
  const weekday = 1;
  const rows = [
    { WID: 'section-2', BJDM: 'section-2', KCMC: '第二节课程', JASMC: '教室 2', JSXM: '张老师', XQ: weekday, KSJCDM: 2, JSJCDM: 2, KSSJ: '0800', JSSJ: '0845', ZCMC: '8周', JCFADM: 'a' },
    { WID: 'section-1', BJDM: 'section-1', KCMC: '第一节课程', JASMC: '教室 1', JSXM: '李老师', XQ: weekday, KSJCDM: 1, JSJCDM: 1, KSSJ: '1000', JSSJ: '1045', ZCMC: '8周', JCFADM: 'a' },
  ];
  f.handler = async url => url.includes('queryXspkjg.do') ? response(url, { success: true, pkjgList: rows }) : undefined;
  const login = loginFixture(f); assert.equal(await login, true);
  app.render();
  const carousel = app.find(app.today(), props => props?.horizontal);
  assert.deepEqual(React.Children.toArray(carousel.props.children).map(card => card.props.children.props.session.start), [0, 1]);
});

test('today shows the course carousel, account-style empty card, or unfetched prompt', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const tuesday = { WID: 'tuesday', BJDM: '001-A', KCMC: '周二课程', JASMC: '教室', JSXM: '张老师', XQ: 2, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  for (const [scenario, rows] of [['one lesson', [{ ...tuesday, XQ: 1 }]], ['classes on another day', [tuesday]], ['empty timetable', []], ['no timetable cache', null]]) {
    const learning = learningFixture({ todosAt: monday, rollcallsAt: monday,
      rollcalls: [{ id: '81', courseId: '3', method: 'number', title: '学校签到', time: '' }],
      ...(rows && { schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows }, scheduleAt: monday }) });
    const f = fixture(new Map([[cacheName, cacheEnvelope(learning)]]));
    await f.learning.restore();
    const app = pages(f);
    app.todoClock.now = monday;
    const context = app.render();
    assert.equal(context.data.schedule?.rows.length ?? null, rows?.length ?? null, scenario);
    if (rows?.length) assert.equal(context.timetable.sessionsForWeek(8).length, 1, scenario);
    const courseBlock = app.resourceBlock(app.today(), 'jw');
    const courseArea = courseBlock.type(courseBlock.props);
    if (rows) {
      const activity = app.find(app.today(), (props, node) => props?.style?.marginTop != null && app.find(node, p => p?.label?.includes('去签到')));
      assert.equal(activity.props.style.marginTop, 2, scenario);
    }
    if (scenario === 'one lesson') {
      const carousel = app.find(courseArea, props => props?.horizontal);
      const card = app.find(carousel, props => props?.session);
      const rendered = card.type(card.props);
      const style = Object.assign({}, ...[rendered.props.style].flat());
      assert.equal(style.padding, 22, scenario);
      assert.equal(style.gap, 20, scenario);
      const header = React.Children.toArray(rendered.props.children)[0];
      const slot = React.Children.toArray(header.props.children)[0];
      const slotStyle = Object.assign({}, ...[slot.props.style].flat());
      assert.equal(slotStyle.width, 40);
      assert.equal(slotStyle.height, 40);
      assert.equal(slotStyle.backgroundColor ?? 'transparent', 'transparent');
      assert.equal(slotStyle.alignItems, 'center');
      assert.equal(slotStyle.justifyContent, 'center');
      const logo = app.find(app.renderCards(slot), (props, node) => node.type === 'Image' && props.source === 56);
      assert.equal(logo?.props.style.width, 32);
      assert.equal(logo?.props.style.height, 32);
      assert.equal(logo.props.style.borderRadius ?? 0, 0);
      assert.equal(logo?.props.resizeMode, 'contain');
      assert.equal(React.Children.toArray(header.props.children)[1].props.style[1].textAlign, 'right');
      assert.equal(carousel.props.snapToInterval, 312);
      assert.equal(carousel.props.contentContainerStyle.gap, 12);
      assert.equal(style.width, 300, scenario);
      assert.equal(style.minHeight, 218, scenario);
      assert.equal(carousel.props.contentContainerStyle.paddingHorizontal, 50);
      assert.equal(carousel.props.contentContainerStyle.paddingBottom, 20);
      assert.equal(app.find(courseArea, props => props?.title === '今天没有课程'), undefined);
      continue;
    }
    const title = rows === null ? '尚未获取数据' : '今天没有课程';
    const card = app.find(courseArea, props => props?.title === title);
    assert.ok(card, scenario);
    const rendered = card.type(card.props);
    const heading = app.find(rendered, props => props?.accessibilityRole === 'header' && props.children === title);
    assert.ok(heading, scenario);
    if (rows === null) {
      assert.ok(app.find(rendered, props => props?.name === 'file-tray-outline'));
      assert.ok(app.find(rendered, props => props?.children === '请刷新后查看。'));
    } else {
      const surface = Object.assign({}, ...rendered.type(rendered.props).props.style);
      assert.equal(surface.marginHorizontal, 24, scenario);
      assert.equal(surface.padding, 24, scenario);
      assert.equal(surface.minHeight, 170, scenario);
      assert.equal(surface.justifyContent, 'space-between', scenario);
      assert.equal(surface.backgroundColor, 'rgba(255,255,255,0.52)', scenario);
      assert.equal(surface.borderRadius, 28, scenario);
      const icon = app.find(app.renderCards(rendered), (props, node) => node.type === 'Image' && props.source === 56);
      assert.equal(icon?.props.style.width, 32, scenario);
      assert.equal(icon?.props.style.height, 32, scenario);
      assert.equal(icon.props.style.borderRadius ?? 0, 0, scenario);
      assert.equal(icon?.props.resizeMode, 'contain', scenario);
      assert.equal(heading.props.style.fontSize, 24, scenario);
      assert.equal(heading.props.style.lineHeight, 32, scenario);
      assert.equal(heading.props.style.fontWeight, '600', scenario);
    }
    assert.equal(app.find(courseArea, props => props?.horizontal), undefined, scenario);
  }
});

test('today keeps the initial lesson until refresh and retains the last lesson after it ends', async () => {
  const f = fixture(), app = pages(f);
  app.todoClock.now = Date.parse('2026-11-16T09:30:00+08:00');
  app.render();
  const times = [['0800', '0940'], ['1010', '1150']];
  const rows = times.map(([start, end], index) => ({ WID: 'today-' + index, BJDM: '001-A', KCMC: '学校课程', JASMC: '学校教室', JSXM: '张老师', XQ: 1, KSJCDM: index + 1, JSJCDM: index + 1, KSSJ: start, JSSJ: end, ZCMC: '8周', JCFADM: 'a' }));
  f.handler = async url => url.includes('queryXspkjg.do') ? response(url, { success: true, pkjgList: rows }) : undefined;
  const login = loginFixture(f); assert.equal(await login, true);
  app.render(); app.runStartupEffects(); await tick(); app.render();
  const requests = f.calls.length, scrolls = [];
  const carousel = () => app.find(app.today(), props => props?.horizontal);
  let cards = carousel();
  cards.props.ref.current = { scrollTo: value => scrolls.push(value) };
  assert.equal(cards.props.contentContainerStyle.paddingHorizontal, 50, 'a 300px card is centered in a 400px viewport');
  cards.props.onContentSizeChange();
  assert.equal(scrolls.at(-1).x, 0);
  assert.equal(scrolls.at(-1).animated, false);
  const leave = app.focusToday();
  const initialScrolls = scrolls.length;
  app.todoClock.now = Date.parse('2026-11-16T09:45:00+08:00');
  carousel();
  assert.equal(scrolls.at(-1).x, 0, 'time passing does not advance the initial card');
  leave(); app.focusToday();
  app.todoClock.emit('active');
  app.render(); carousel();
  assert.equal(scrolls.at(-1).x, 0, 'tab re-entry and foreground return keep the card');
  assert.equal(scrolls.length, initialScrolls, 'returning to the tab leaves horizontal browsing where it was');
  assert.equal(f.calls.length, requests, 'time, focus and resume do not query school services');

  app.refreshButton('today').props.onPress();
  assert.equal(f.learning.getSnapshot().refreshing, true);
  assert.equal(await f.learning.refresh(), true);
  app.render(); cards = carousel();
  assert.equal(scrolls.at(-1).x, 312, 'refresh centers the next lesson before it starts');
  cards.props.onLayout({ nativeEvent: { layout: { width: 700 } } });
  cards = carousel(); cards.props.onContentSizeChange();
  assert.equal(cards.props.contentContainerStyle.paddingHorizontal, 200, 'the selected card also centers in a wide viewport');
  const callsBeforeEnd = f.calls.length;
  app.todoClock.now = Date.parse('2026-11-16T11:50:00+08:00');
  app.todoClock.emit('active');
  app.render();
  assert.ok(carousel(), 'the last lesson remains after it ends');
  assert.equal(scrolls.at(-1).x, 312);
  assert.equal(f.calls.length, callsBeforeEnd, 'the end of the day does not query school services');
  app.pullToRefresh('today');
  assert.equal(f.learning.getSnapshot().refreshing, true);
  assert.equal(await f.learning.refresh(), true);
  app.render();
  assert.ok(carousel(), 'refresh after the last lesson retains the last card');
  assert.equal(scrolls.at(-1).x, 312);
  const todayHistoryPath = '/api/course/3/student/42/rollcalls';
  assert.deepEqual(f.calls.slice(requests).map(call => new URL(call.url).pathname).sort(), [...ordinaryPaths, todayHistoryPath, ...ordinaryPaths, todayHistoryPath].sort());
});

test('closing a successful attendance updates the school course selection and history once across timezones', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const row = { WID: 'first', BJDM: '001-A', KCMC: '学校课程', JASMC: '教室', JSXM: '张老师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const rows = [row, { ...row, WID: 'next', KSJCDM: 3, JSJCDM: 4, KSSJ: '1010', JSSJ: '1150' }];
  const f = await boundFixture(learningFixture({ schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows }, scheduleAt: monday }));
  const app = pages(f);
  app.todoClock.now = monday;
  f.handler = async url => url === rollcallsUrl ? response(url, { rollcalls: [{ rollcall_id: 81, course_id: 3, course_title: '测试签到', is_number: true }] }) : undefined;
  await f.learning.restore(); assert.equal(await f.learning.refresh(), true);
  const context = app.render();
  const carousel = () => app.find(app.today(), props => props?.horizontal);
  assert.equal(app.today().props.title, '11月16日 星期一');
  const scrolls = [];
  carousel().props.ref.current = { scrollTo: value => scrolls.push(value) };
  carousel().props.onContentSizeChange();
  assert.equal(scrolls.at(-1).x, 0);
  assert.ok(app.attendanceEntry('测试签到'));
  f.schoolDevice.answerNumber = async () => ({ result: 'success', message: '学校已确认' });
  assert.equal((await context.submitNumber('81', '0007')).result, 'success');
  app.todoClock.now = Date.parse('2026-11-16T09:45:00+08:00');
  assert.strictEqual(app.render().todayDate, context.todayDate);
  f.handler = async url => url.includes('/api/course/3/student/42/rollcalls') ? response(url, { rollcalls: [{ rollcall_id: 81, rollcall_time: '2026-11-16T09:15:00+08:00', title: '本人签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true }] }) : undefined;
  const requestCount = f.calls.length;
  app.render().attendanceDismissed({ openIds: [] });
  assert.equal(f.learning.getSnapshot().refreshing, true);
  assert.equal(await f.learning.refresh(), true);
  const refreshed = app.render();
  assert.equal(refreshed.todayDate.getTime(), app.todoClock.now);
  assert.equal(app.today().props.title, '11月16日 星期一');
  const cards = React.Children.toArray(carousel().props.children);
  assert.equal(scrolls.at(-1).x, 312);
  assert.deepEqual(cards.map(card => card.props.children.props.attendance), ['signed', 'not-started']);
  assert.equal(app.attendanceEntry('测试签到'), undefined);
  refreshed.attendanceDismissed({ openIds: [] }); await tick();
  assert.strictEqual(app.render().todayDate, refreshed.todayDate);
  assert.deepEqual(f.calls.slice(requestCount).map(call => new URL(call.url).pathname).sort(), [...ordinaryPaths, '/api/course/3/student/42/rollcalls'].sort());
});

test('today reuses its timetable and changes school date only on refresh', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const row = { WID: 'monday', BJDM: '001-A', KCMC: '周一课程', JASMC: '教室', JSXM: '张老师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const learning = learningFixture({ todosAt: monday,
    schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows: [row] }, scheduleAt: monday });
  const f = await boundFixture(learning), app = pages(f);
  app.todoClock.now = monday;
  f.handler = async url => url.includes('/api/course/3/student/42/rollcalls') ? response(url, { rollcalls: [{ rollcall_id: 81, rollcall_time: '2026-11-16T09:15:00+08:00', title: '本人签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true }] }) : undefined;
  app.render(); app.runStartupEffects(); await tick(); await f.learning.refresh(); app.render();
  const timetable = app.render().timetable;
  const builds = app.derivations.timetable;
  const carousel = page => app.find(page, props => props?.horizontal);
  const home = app.today(), scrolls = [];
  assert.equal(app.derivations.timetable, builds, 'today uses the provider timetable');
  assert.equal(home.props.title, '11月16日 星期一');
  assert.ok(app.find(carousel(home), props => props?.label === '查看周一课程课程详情，已签到'));
  carousel(home).props.ref.current = { scrollTo: value => scrolls.push(value) };
  carousel(home).props.onContentSizeChange(400, 260);
  scrolls.length = 0;
  f.handler = async url => url === rollcallsUrl ? response(url, { rollcalls: [{ rollcall_id: 81, course_id: 3, course_title: '测试签到' }] }) : undefined;
  await f.learning.refreshPendingRollcalls(recoveryAccount, new AbortController().signal, () => true);
  assert.strictEqual(app.render().timetable, timetable);
  assert.ok(app.attendanceEntry('测试签到'));
  assert.equal(app.derivations.timetable, builds, 'a rollcall-only update does not rebuild the timetable');
  const requests = f.calls.length;

  app.todoClock.now = Date.parse('2026-11-24T09:00:00+08:00');
  app.todoClock.emit('active');
  assert.strictEqual(app.render().timetable, timetable);
  const resumed = app.today();
  assert.equal(resumed.props.title, '11月16日 星期一');
  assert.ok(carousel(resumed), 'foreground return does not change the displayed day');
  assert.equal(f.calls.length, requests);
  app.refreshButton('today').props.onPress();
  assert.equal(await f.learning.refresh(), true);
  assert.equal(app.render().timetable.currentWeek, 9);
  const refreshed = app.today();
  assert.equal(refreshed.props.title, '11月24日 星期二');
  assert.equal(carousel(refreshed), undefined);
  assert.ok(app.find(refreshed, props => props?.title === '今天没有课程'));
});

test('today selects the next day lessons once and preserves the carousel between refreshes', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const row = { WID: 'monday', BJDM: '001-A', KCMC: '周一课程', JASMC: '教室', JSXM: '张老师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const rows = [row, { ...row, WID: 'tuesday', KCMC: '周二课程', XQ: 2 }, { ...row, WID: 'tuesday-next', KCMC: '周二第二节', XQ: 2, KSJCDM: 3, JSJCDM: 4, KSSJ: '1010', JSSJ: '1150' }];
  const f = await boundFixture(learningFixture({ schedule: { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows }, scheduleAt: monday }));
  const app = pages(f);
  app.todoClock.now = monday;
  app.render(); app.runStartupEffects(); await tick(); await f.learning.refresh(); app.render();
  const carousel = () => app.find(app.today(), props => props?.horizontal);
  const scrolls = [];
  carousel().props.ref.current = { scrollTo: value => scrolls.push(value) };
  const requests = f.calls.length;
  app.todoClock.now = Date.parse('2026-11-17T09:00:00+08:00');
  app.todoClock.emit('active'); app.render();
  assert.equal(app.today().props.title, '11月16日 星期一');
  assert.equal(f.calls.length, requests);
  app.refreshButton('today').props.onPress();
  assert.equal(await f.learning.refresh(), true);
  app.render();
  assert.equal(app.today().props.title, '11月17日 星期二');
  const cards = React.Children.toArray(carousel().props.children);
  assert.deepEqual(cards.map(card => card.props.children.props.session.day), [1, 1]);
  assert.equal(scrolls.at(-1).x, 0);
  scrolls.length = 0;
  const refreshedRequests = f.calls.length;
  app.todoClock.now = Date.parse('2026-11-17T10:30:00+08:00');
  app.todoClock.emit('active'); app.render(); carousel();
  assert.deepEqual(scrolls, [], 'same-day resume preserves the selection');
  assert.equal(f.calls.length, refreshedRequests);
});

test('untimed pending activities belong to their confirmed school read date', async () => {
  const monday = Date.parse('2026-11-16T09:30:00+08:00');
  const tuesday = Date.parse('2026-11-17T09:00:00+08:00');
  const row = { WID: 'monday', BJDM: '001-A', KCMC: '同一课程', JASMC: '教室', JSXM: '张老师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const rows = [row, { ...row, WID: 'tuesday', XQ: 2 }];
  for (const usePolling of [false, true]) {
    const schedule = { jwTermCode: '20261', name: '测试学期', currentWeek: 8, weeks: [8], weekAt: monday, rows };
    const f = await boundFixture(learningFixture({ todosAt: monday, schedule, scheduleAt: monday }));
    let polling = false;
    f.learning = createLearning(f.schoolDevice, () => f.learningNow(), () => polling);
    const app = pages(f);
    app.todoClock.now = monday;
    const pending = { rollcall_id: 81, course_id: 3, course_title: '测试签到', is_number: true };
    f.handler = async url => url === rollcallsUrl ? response(url, { rollcalls: [pending] }) : undefined;
    await f.learning.restore(); assert.equal(await f.learning.refresh(), true);
    app.render(); app.runStartupEffects(); await tick(); await f.learning.refresh(); app.render();
    const status = () => app.find(app.today(), props => props?.session?.courseId === '3').props.attendance;
    assert.equal(status(), 'not-signed');
    assert.equal(f.learning.getSnapshot().rollcallsAt, monday);
    app.todoClock.now = tuesday;
    app.todoClock.emit('active'); app.render();
    assert.equal(app.today().props.title, '11月16日 星期一');
    assert.equal(status(), 'not-signed');
    const before = f.calls.length;
    polling = usePolling;
    assert.equal(await f.learning.refresh(), true); app.render();
    if (usePolling) {
      assert.equal(status(), 'not-started', 'a batch reusing old activities cannot make them current');
      assert.equal(f.learning.getSnapshot().rollcallsAt, monday);
      assert.ok(!f.calls.slice(before).some(call => call.url === rollcallsUrl));
      await f.learning.refreshPendingRollcalls(recoveryAccount, new AbortController().signal, () => true); app.render();
    }
    assert.equal(status(), 'not-signed');
    assert.equal(f.learning.getSnapshot().rollcallsAt, tuesday);
    const reopened = createLearning(f.schoolDevice, () => tuesday);
    await reopened.restore();
    assert.equal(reopened.getSnapshot().rollcallsAt, tuesday);
  }
});

test('today title does not schedule a midnight update or change on foreground return', () => {
  const app = pages(fixture());
  app.todoClock.now = Date.parse('2026-11-15T23:59:59+08:00');
  app.render();
  const cleanups = app.runStartupEffects();
  assert.equal(app.today().props.title, '11月15日 星期日');
  assert.equal(app.todoClock.timer, null);
  app.todoClock.now += 1000;
  app.todoClock.emit('active');
  app.render();
  assert.equal(app.today().props.title, '11月15日 星期日');
  cleanups.forEach(cleanup => { if (typeof cleanup === 'function') cleanup(); });
});

test('today limits existing homework in order and opens the complete learning list', async () => {
  const todos = Array.from({ length: 12 }, (_, i) => ({ ...todo, id: i + 1, title: '作业' + (i + 1) }));
  const f = fixture(new Map([[cacheName, cacheEnvelope(learningFixture({ todos }))]]));
  await f.learning.restore();
  const app = pages(f);
  const rows = page => app.find(page, props => props?.children?.[0]?.props?.todo)?.props.children;
  const context = app.render();
  assert.equal(rows(app.today()).length, 3);
  for (const [homeworkLimit, count] of [[1, 1], [10, 10], ['all', 12]]) {
    await context.setSettings({ homeworkLimit, listStyle: 'group' });
    app.render();
    const preview = rows(app.today());
    assert.deepEqual(preview.map(row => row.props.todo), context.todos.slice(0, count));
    assert.deepEqual(preview.filter(row => row.props.last), [preview.at(-1)]);
  }
  await context.setSettings({ homeworkLimit: 1 });
  app.render();
  const learning = () => app.find(app.learningPage(), props => props?.max === 1).props;
  const segments = () => app.find(app.learningPage(), props => props?.labels?.includes('课程')).props;
  assert.equal(learning().index, 0);
  const stateUpdates = app.stateUpdates;
  segments().onChange(1);
  assert.equal(learning().index, 1);
  app.today();
  assert.equal(segments().index, 1, 'ordinary tab visits remember the course segment');
  app.find(app.today(), props => props?.action === '查看全部').props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(app.navigations)), [['navigate', { pathname: '/learning', params: { section: 'homework' } }]]);
  const selected = learning();
  assert.equal(selected.index, 0);
  assert.equal(rows(selected.children(selected.index)).length, 12);
  learning().onChange(1);
  assert.equal(segments().index, 1, 'swiping still selects the course segment');
  assert.equal(app.stateUpdates, stateUpdates, 'learning navigation does not write to the learning provider');
  assert.deepEqual(f.calls, []);
});

test('shared todo dates change only with the ordinary refresh; missing deadlines leave no placeholder or separator', async () => {
  const items = [
    { ...todo, id: 1, end_time: '2026-11-17T10:00:00Z' },
    { ...todo, id: 2, end_time: '2026-11-18T00:05:00Z' },
    { ...todo, id: 3, end_time: null },
  ];
  const f = await boundFixture(learningFixture({ todos: items }));
  await f.learning.restore();
  f.handler = async url => {
    if (url.includes('/todos')) return response(url, { todo_list: items });
    const activity = items.find(item => url.endsWith('/api/activities/' + item.id));
    if (activity) return response(url, { ...activity, data: { description: '', uploads: [] } });
  };
  const app = pages(f);
  app.todoClock.now = Date.parse('2026-11-15T23:59:59+08:00');
  const context = app.render();
  assert.deepEqual(context.todos.map(item => item.deadline), ['后天 18:00', '11月18日 08:05', null]);
  const home = app.find(app.today(), props => Array.isArray(props?.children) && props.children.length === 3 && props.children.every(child => child?.props?.todo));
  const pager = app.find(app.learningPage(), props => typeof props?.children === 'function');
  const learning = app.find(pager.props.children(0), props => Array.isArray(props?.children) && props.children.length === 3 && props.children.every(child => child?.props?.todo));
  for (const rows of [home, learning]) {
    assert.deepEqual(rows.props.children.map(row => row.props.todo), context.todos);
    for (const row of rows.props.children) {
      const view = row.type(row.props), item = row.props.todo;
      const meta = app.find(view, props => props?.children?.[0] === item.course);
      assert.equal(meta.props.children.join(''), item.course + (item.deadline ? ' ' + item.deadline : ''));
      assert.equal(view.type(view.props).props.accessibilityLabel, item.title + '，' + item.course + (item.deadline ? '，' + item.deadline : ''));
      assert.doesNotMatch(JSON.stringify(view), /未设.*截止时间/);
    }
  }
  const cleanups = app.runStartupEffects();
  await f.learning.refresh();
  app.render();
  const requests = f.calls.length;
  app.todoClock.now = Date.parse('2026-11-16T00:00:00+08:00');
  assert.deepEqual(app.render().todos.map(item => item.deadline), ['后天 18:00', '11月18日 08:05', null]);
  app.todoClock.now = Date.parse('2026-11-17T09:00:00+08:00');
  app.todoClock.emit('active');
  assert.deepEqual(app.render().todos.map(item => item.deadline), ['后天 18:00', '11月18日 08:05', null]);
  assert.equal(f.calls.length, requests, 'date changes never query school services');
  app.refreshButton('today').props.onPress();
  assert.equal(await f.learning.refresh(), true);
  assert.deepEqual(app.render().todos.map(item => item.deadline), ['今天 18:00', '明天 08:05', null]);
  assert.deepEqual(f.learning.getSnapshot().todos, items, 'display changes leave raw dates and order intact');
  cleanups.forEach(cleanup => { if (typeof cleanup === 'function') cleanup(); });
  assert.equal(app.todoClock.timer, null);
  assert.equal(app.todoClock.listeners.size, 0);

});

test('each exam refresh warms appShow before the POST even with a cached /jwapp/ session', async () => {
  const base = await boundFixture();
  const cached = envelope(base);
  const legacy = new CookieJar();
  legacy.setCookieSync('GS_SESSIONID=legacy-direct; Path=/jwapp/', examUrl);
  cached.accounts[0].session.jw.cookies.push(...legacy.serializeSync().cookies);
  base.files.set(cacheName, JSON.stringify(cached));
  const f = fixture(base.files);
  const examCas = casLogin + '?service=' + encodeURIComponent(examLanding);
  const term = '2026-2027-1';
  const row = { KSRWID: 'test', XH: profile.user_no, XNXQDM: term, SFAPSJ: '1', KCM: '测试考试', KSRQ: '2027-01-05', KSSJMS: '2027-01-05 08:00-10:00(星期二)', JASMC: '测试房间' };
  let visits = 0, postResult = 'json';
  f.handler = (url, options) => {
    if (url === examEntry) {
      assert.equal(options.method ?? 'GET', 'GET');
      visits++;
      return redirect(url, examLanding);
    }
    if (url === examLanding) {
      const cookie = new Headers(options.headers).get('cookie');
      if (visits === 1 && cookie.includes('legacy-direct')) return redirect(url, examCas, examCookies());
      return response(url, '<html>考试安排</html>', 200, 'text/html');
    }
    if (url === examCas) {
      assert.equal(options.method ?? 'GET', 'GET');
      return redirect(url, examLanding);
    }
    if (url === examUrl) {
      assert.equal(options.method, 'POST');
      const headers = new Headers(options.headers);
      for (const name of ['referer', 'accept', 'x-requested-with']) assert.equal(headers.has(name), false);
      assert.equal(headers.get('content-type'), 'application/x-www-form-urlencoded');
      assert.equal(headers.get('cookie'), 'GS_SESSIONID=fixture-exam; _WEU=fixture; JSESSIONID=cached-jw');
      assert.equal(options.body, 'XNXQDM=' + term);
      if (postResult === 'denied') return response(url, '<html>拒绝</html>', 403, 'text/html');
      if (postResult === 'html') return response(url, '<html>考试安排</html>', 200, 'text/html');
      return response(url, { code: '0', datas: { cxxsksap: { rows: [row], totalSize: 1 } } });
    }
  };
  await f.learning.restore();
  const businessPaths = [...timetablePaths.slice(0, 2), '/appShow', new URL(examLanding).pathname, new URL(examUrl).pathname];
  assert.equal(await f.learning.refreshExams(), true);
  assert.deepEqual(requestPaths(f), [...businessPaths.slice(0, -1), '/authserver/login', ...businessPaths.slice(-2)]);
  assert.equal(f.calls[0].options.method, 'POST');
  assert.match(f.calls[1].url, /getZcxx\.do\?XNXQDM=20261$/);
  assert.equal(f.learning.getSnapshot().exams.rows[0].course, row.KCM);
  for (const result of ['json', 'denied', 'html']) {
    postResult = result;
    f.calls.length = 0;
    assert.equal(await f.learning.refreshExams(), result === 'json');
    assert.deepEqual(requestPaths(f), businessPaths);
    assert.equal(f.learning.getSnapshot().exams.rows[0].course, row.KCM);
    if (result === 'denied') assert.equal(f.learning.getSnapshot().examMessage, '教务拒绝访问');
  }
  assert.equal(visits, 4);
  assert.ok(f.runtimeRecords.some(([op, result, , status]) => op === 'jw-exam-request' && result === 'failed' && status === 403));
});

test('timetable renewal does not replay when the app landing lacks its scoped _WEU', async () => {
  const f = apiFixture();
  await loginFixture(f);
  f.calls.length = 0;
  f.handler = (url, options) => {
    if (url.includes('kfdxnxqcx')) return response(url, {}, 401);
    if (url === academicPage) {
      assert.doesNotMatch(new Headers(options.headers).get('cookie') ?? '', /GS_SESSIONID|_WEU/);
      return response(url, '<html>课表</html>', 200, 'text/html', [
        ['Set-Cookie', 'GS_SESSIONID=fresh-jw; Path=/gsapp/'], ['Set-Cookie', '_WEU=wrong-path; Path=/'],
      ]);
    }
    return apiResponse(url, options);
  };
  await assert.rejects(f.schoolDevice.read('jwTerms', undefined, recoveryAccount),
    { system: 'jw', code: 'INVALID_RESPONSE' });
  assert.equal(f.calls.filter(call => call.url.includes('kfdxnxqcx')).length, 1);
});

test('the exam page requires both application cookies scoped to /jwapp/ before sending its POST', async () => {
  const [session, weu] = examCookies();
  for (const cookies of [[session], [weu], [['Set-Cookie', 'GS_SESSIONID=root-only; Path=/'], weu]]) {
    const f = await boundFixture();
    f.handler = url => {
      if (url === examEntry) return redirect(url, examLanding);
      if (url === examLanding) return response(url, '<html>考试安排</html>', 200, 'text/html', cookies);
    };
    await assert.rejects(f.schoolDevice.readExams(recoveryAccount, '20261'), { system: 'jw', code: 'INVALID_RESPONSE' });
    assert.deepEqual(f.calls.map(call => call.url), [examEntry, examLanding]);
  }
});

test('the grades page cannot establish the exam session', async () => {
  const f = await boundFixture();
  const gradesPage = 'https://jw.xmu.edu.cn/jwapp/sys/cjcx/*default/index.do';
  f.handler = url => {
    if (url === examEntry) return redirect(url, gradesPage);
    if (url === gradesPage) return response(url, '<html>成绩查询</html>', 200, 'text/html', examCookies());
  };
  await assert.rejects(f.schoolDevice.readExams(recoveryAccount, '20261'), { system: 'jw', code: 'INVALID_RESPONSE' });
  assert.deepEqual(f.calls.map(call => call.url), [examEntry, gradesPage]);
  assert.ok(f.runtimeRecords.some(([op, result, , , code]) => op === 'jw-exam-entry' && result === 'failed' && code === 'INVALID_RESPONSE'));
});

test('an untrusted exam response URL is reported at the entry without calling the exam data endpoint', async () => {
  const f = await boundFixture();
  f.handler = url => url === examEntry
    ? response('https://example.invalid/?ticket=private-ticket', '<html></html>', 200, 'text/html')
    : undefined;
  await assert.rejects(f.schoolDevice.readExams(recoveryAccount, '20261'), { code: 'UNTRUSTED_LINK', system: 'jw' });
  assert.deepEqual(f.calls.map(call => call.url), [examEntry]);
  assert.ok(f.runtimeRecords.some(([op, result, , status, code]) =>
    op === 'jw-exam-entry' && result === 'failed' && status === 200 && code === 'UNTRUSTED_LANDING'));
  assert.doesNotMatch(JSON.stringify(f.runtimeRecords), /private-ticket|example.invalid/);
});

test('exam entry rejects an unrelated IDS service without sending credentials or the exam POST', async () => {
  const f = await boundFixture();
  const login = casLogin + '?service=' + encodeURIComponent(academicPage);
  f.handler = (url, options) => {
    if (url === examEntry) return redirect(url, login);
    if (url === login) return response(url, formHtml, 200, 'text/html');
  };
  await assert.rejects(f.schoolDevice.readExams(recoveryAccount, '20261'), { code: 'UNTRUSTED_LINK', system: 'jw' });
  assert.deepEqual(f.calls.map(call => [call.url, call.options.method]), [[examEntry, undefined], [login, undefined]]);
});

test('the official exam denial stays on the exams page without following the HTTP error link', async () => {
  const f = fixture();
  f.handler = url => url === examEntry ? redirect(url, 'http://jw.xmu.edu.cn/resources/html/403.html') : undefined;
  assert.equal(await loginFixture(f), true);
  assert.ok(f.learning.getSnapshot().schedule);
  assert.equal(f.learning.getSnapshot().exams, null);
  assert.equal(f.learning.getSnapshot().examMessage, '教务拒绝访问');
  assert.ok(!f.calls.some(call => call.url === examUrl || call.url.startsWith('http:')));
  assert.ok(f.runtimeRecords.some(([op, result, , status, code]) =>
    op === 'jw-exam-entry' && result === 'failed' && status === 302 && code === 'EXAM_ACCESS_DENIED'));
  const app = pages(f); app.render();
  assert.match(JSON.stringify(app.examsPage()), /教务拒绝访问/);
});

test('diagnostics distinguish a blocked exam entry from a committed timetable and class group outcomes', async () => {
  const f = fixture();
  const row = { WID: 'school-row', BJDM: course.course_code, KCMC: '私密课程名', XQ: 1,
    KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  f.handler = (url, options) => {
    if (url === examEntry) return redirect(url, 'https://example.invalid/?ticket=private-ticket');
    if (url.endsWith('/queryXspkjg.do')) return response(url, { success: true, pkjgList: [
      row, { ...row, WID: 'two', BJDM: 'private-empty-class' }, { ...row, WID: 'three', BJDM: 'private-bad-class' },
    ] });
    if (url.endsWith('/acquireJxbxx.do')) return response(url, { success: true, data: [
      options.body === 'BJDM=001-A' ? { BJQH: 'QQ: 123456789' }
        : options.body === 'BJDM=private-empty-class' ? { BJQH: null } : {},
    ] });
  };
  configureRuntimeLogger((...fields) => f.runtimeRecords.push(fields));
  try {
    assert.equal(await loginFixture(f), true);
    await tick();
    const events = f.runtimeRecords.map(([operation, result, , status, code]) => [operation, result, status, code]);
    assert.ok(events.some(event => JSON.stringify(event) === JSON.stringify(['jw-exam-entry', 'failed', 302, 'UNTRUSTED_REDIRECT_URL'])));
    assert.ok(events.some(([op, result, , code]) => op === 'jw-exams' && result === 'failed' && code === 'UNTRUSTED_LINK'));
    assert.ok(events.some(([op, result]) => op === 'jw-timetable' && result === 'success'));
    assert.deepEqual(events.filter(([op]) => op === 'jw-course-group').map(([, result, , code]) => [result, code]).sort(), [
      ['failed', 'INVALID_GROUP_FIELD'], ['success', 'GROUP_FOUND'], ['success', 'GROUP_NOT_PROVIDED'],
    ]);
    const schedule = f.learning.getSnapshot().schedule;
    assert.equal(schedule.rows.length, 3);
    assert.equal(schedule.qqGroups['001-A'], 'QQ: 123456789');
    assert.equal(f.learning.getSnapshot().exams, null);
    assert.doesNotMatch(JSON.stringify(f.runtimeRecords), /private-|私密课程名|123456789|001-A/);
    assert.ok(events.some(([op, result]) => op === 'login' && result === 'failed'));
    assert.ok(!f.calls.some(call => call.url === examUrl));

    f.handler = apiWithExams;
    assert.equal(await f.learning.refreshExams(), true);
    assert.ok(f.runtimeRecords.some(([op, result, , , code]) => op === 'jw-exams' && result === 'success' && code === 'EMPTY_EXAMS'));
    assert.equal(await f.learning.setSettings({ refreshSchedule: true }), true);
    assert.equal(await f.learning.refresh(), true);
    assert.ok(f.runtimeRecords.some(([op, result, , , code]) => op === 'jw-timetable' && result === 'success' && code === 'EMPTY_TIMETABLE'));
  } finally { configureRuntimeLogger(() => {}); }
});

test('malformed exam cache is dropped without disabling other local account data', async () => {
  const before = JSON.parse(cacheEnvelope(learningFixture()));
  const row = { id: 'exam', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '', startAt: Date.parse('2027-01-05T08:00:00+08:00') };
  for (const [exams, valid] of [
    [{ term: '2026-2027-1', rows: [row] }, true],
    [{ term: '2026-2027-1', rows: [] }, true],
    [{ term: '2026-2027-1', rows: [{ ...row, startAt: 1 }] }, false],
    [{ term: '2026-2027-1', rows: [row, row] }, false],
    [{ term: '2026-2027-1', rows: null }, false],
  ]) {
    before.accounts[0].exams = exams;
    const f = fixture(new Map([[cacheName, JSON.stringify(before)]]));
    const loaded = await f.schoolDevice.load();
    assert.equal(loaded.selected.lntId, before.selectedId);
    assert.ok(loaded.learning);
    assert.deepEqual(JSON.parse(JSON.stringify(loaded.exams)), valid ? exams : null);
    assert.deepEqual(f.calls, []);
  }
});

test('full login waits for LNT, overlaps both JW resources and saves exams with learning data', async () => {
  const f = fixture();
  const historyStarted = deferred(), historyDone = deferred(), scheduleStarted = deferred(), scheduleDone = deferred();
  const entry = examEntry;
  const term = '2026-2027-1';
  const row = { KSRWID: 'test', XH: profile.user_no, XNXQDM: term, SFAPSJ: '1', KCM: '测试考试', KSRQ: '2027-01-05', KSSJMS: '08:00-10:00', JASMC: '测试房间' };
  f.handler = async (url, options) => {
    if (url === lntRoot + 'api/semesters') return response(url, { semesters: [{ id: 9, name: '2026-2027第1学期', is_active: true }] });
    if (url.includes('/student/42/rollcalls')) { historyStarted.resolve(); await historyDone.promise; }
    if (url.endsWith('queryXspkjg.do')) { scheduleStarted.resolve(); await scheduleDone.promise; }
    if (url === entry) return redirect(url, examLanding);
    if (url === examLanding) return response(url, '<html>考试安排</html>', 200, 'text/html', examCookies());
    if (url === examUrl) {
      assert.equal(new URLSearchParams(options.body).get('XNXQDM'), term);
      return response(url, { code: '0', datas: { cxxsksap: { rows: [row], totalSize: 1 } } });
    }
  };
  const login = loginFixture(f);
  try {
    await Promise.race([historyStarted.promise, login.then(() => assert.fail('login finished before history started'))]);
    assert.equal(f.calls.some(call => call.url === entry || call.url.includes(timetablePaths[0])), false);
    assert.equal(f.files.has(cacheName), false);
    historyDone.resolve();
    await scheduleStarted.promise; await tick();
    assert.ok(f.calls.some(call => call.url === examUrl));
    assert.equal(f.calls.filter(call => call.url === lntRoot + 'api/semesters').length, 1);
    assert.equal(f.files.has(cacheName), false);
    scheduleDone.resolve();
    assert.equal(await login, true);
  } finally { historyDone.resolve(); scheduleDone.resolve(); await login; }
  assert.equal(selectedEntry(f).exams.rows[0].course, row.KCM);
  assert.equal(selectedEntry(f).learning.courses.length, 1);
  assert.deepEqual(f.cacheMoves, [cacheName]);
  f.calls.length = 0;
  assert.equal(await f.learning.refresh(), true);
  assert.equal(f.calls.some(call => call.url === entry || call.url === examUrl), false);
  assert.equal(await f.learning.refreshExams(), true);
  assert.equal(f.calls.filter(call => call.url === examUrl).length, 1);
  const app = pages(f); app.render();
  const display = JSON.stringify(app.examsPage());
  assert.match(display, /2027年1月5日 8:00 — 10:00/);
  assert.doesNotMatch(display, /学期|2026-2027-1/);
  const page = readFileSync(new URL('../app/exams.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /useFocusEffect|useEffect/);
  assert.match(page, /onPress=\{refreshExams\}/);
});

test('refused reminder access leaves the switches usable and retries appear only for setting failures', async () => {
  const f = fixture();
  await f.learning.restore();
  const calls = [];
  let allowed = false, synced = false;
  f.requestReminderAccess = async kind => { calls.push(['permission', kind]); return allowed; };
  for (const kind of ['exam', 'class']) {
    f[kind === 'exam' ? 'syncExamReminders' : 'syncClassReminders'] = async () => { calls.push(['sync', kind]); return synced; };
  }
  const app = pages(f);
  function controls(kind, title) {
    app.render();
    const settings = app.settings();
    const component = app.find(settings, (_, node) => node.type?.name === 'ClassReminderSettingsRows');
    const rows = kind === 'class' ? component.type(component.props) : settings;
    const toggle = app.find(rows, props => props?.title === title).props.trailing.props;
    const retry = app.find(rows, props => props?.label === '重试' + title + '设置');
    return { toggle, retry };
  }
  for (const [kind, title] of [['exam', '考试提醒'], ['class', '课前提醒']]) {
    allowed = synced = false;
    calls.length = 0;
    app.toasts.length = 0;
    controls(kind, title).toggle.onValueChange(true);
    await tick();
    let current = controls(kind, title);
    assert.equal(current.toggle.value, false);
    assert.equal(current.toggle.disabled, false);
    assert.equal(current.retry, undefined);
    assert.deepEqual(calls, [['permission', kind]]);
    assert.deepEqual(app.toasts, []);

    allowed = true;
    current.toggle.onValueChange(true);
    await tick();
    current = controls(kind, title);
    assert.equal(current.toggle.value, true);
    assert.ok(current.retry);
    assert.deepEqual(app.toasts, ['提醒设置失败']);
    synced = true;
    current.retry.props.onPress();
    await tick();
    assert.equal(controls(kind, title).retry, undefined);
    assert.deepEqual(calls, [['permission', kind], ['permission', kind], ['sync', kind], ['sync', kind]]);
  }
});

test('real reminder settings report failed scheduling and retry the saved preferences', async () => {
  const f = fixture();
  const calls = [];
  let succeeds = false;
  f.requestReminderAccess = async kind => { calls.push(['permission', kind]); return true; };
  f.syncExamReminders = async () => { calls.push(['exam']); return succeeds; };
  f.syncClassReminders = async () => { calls.push(['class']); return succeeds; };
  const app = pages(f);
  app.render();
  await f.learning.restore();
  const current = app.render();
  calls.length = 0;
  assert.equal(await current.changeExamReminders(true), false);
  assert.equal(f.learning.getSnapshot().examReminders, true);
  assert.equal(await current.setSettings({ examOffsets: [15, 30] }), false);
  assert.equal(await current.setSettings({ classReminders: true }), false);
  assert.equal(await current.setSettings({ classReminderMinutes: 25 }), false);
  assert.deepEqual(calls, [['permission', 'exam'], ['exam'], ['exam'], ['permission', 'class'], ['class'], ['class']]);
  succeeds = true;
  assert.equal(await current.setSettings({ examOffsets: [15, 30] }), true);
  assert.equal(await current.setSettings({ classReminderMinutes: 25 }), true);
  assert.deepEqual(Array.from(f.learning.getSnapshot().examOffsets), [15, 30]);
  assert.equal(f.learning.getSnapshot().classReminderMinutes, 25);
});

function switchDemo(app, label) {
  const picker = app.find(app.lab(), props => props?.labels?.includes('空数据'));
  assert.deepEqual(Array.from(picker.props.labels), ['关闭', '示例数据', '空数据']);
  const index = picker.props.labels.indexOf(label);
  assert.notEqual(picker.props.index, index);
  picker.props.onChange(index);
  assert.deepEqual(app.navigations.at(-1), ['dismissTo', '/']);
  return app.render();
}

test('T38/T39 demo applies the saved Today homework limit and keeps the full Learning list', async () => {
  const f = await boundFixture();
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const app = pages(f);
  app.render();
  const slider = () => app.find(app.homeworkSheet(), props => props?.accessibilityLabel === '作业显示数量').props;
  const homework = page => app.find(page, props => props?.children?.[0]?.props?.todo).props.children.map(row => row.props.todo);

  for (const [limit, label, locationX, count] of [[10, '10 条', 282, 10], ['all', '全部', 312, 12]]) {
    slider().onLayout({ nativeEvent: { layout: { width: 324 } } });
    const track = slider();
    track.onResponderGrant({ nativeEvent: { locationX } });
    track.onResponderRelease({ nativeEvent: { locationX } });
    await tick();
    app.render();
    assert.equal(slider().accessibilityValue.text, label);
    assert.equal(envelope(f).settings.homeworkLimit, limit);
    const saved = new Map(f.files);

    switchDemo(app, '示例数据');
    const today = app.today();
    const preview = homework(today);
    assert.equal(preview.length, count, label);
    const pager = () => app.find(app.learningPage(), props => props?.max === 1).props;
    for (let visit = 0; visit < 2; visit++) {
      pager().onChange(1);
      app.render();
      assert.equal(pager().index, 1);
      app.find(app.today(), props => props?.action === '查看全部').props.onPress();
      assert.deepEqual(JSON.parse(JSON.stringify(app.navigations.at(-1))), ['navigate', { pathname: '/learning', params: { section: 'homework' } }]);
      app.render();
      const selected = pager();
      assert.equal(selected.index, 0, label);
      const fullList = homework(selected.children(selected.index));
      assert.equal(fullList.length, 12, label);
      assert.deepEqual(preview, fullList.slice(0, count));
    }

    switchDemo(app, '关闭');
    assert.deepEqual(homework(app.today()).map(item => item.title), [todo.title]);
    assert.equal(slider().accessibilityValue.text, label);
    assert.deepEqual(f.files, saved);
  }
});

test('six signed-out pages show the profile account card and open school login', async () => {
  const f = fixture();
  await f.learning.restore();
  const app = pages(f);
  app.todoClock.now = Date.parse('2026-11-16T09:30:00+08:00');
  for (const accountCardStyle of ['stacked', 'original']) {
    await f.learning.setSettings({ accountCardStyle });
    app.render();
    const profile = app.profile(), history = app.historyPage(), learning = app.learningPage();
    assert.equal(profile.props.title, '我的');
    assert.equal(history.props.title, '历史签到');
    assert.equal(learning.props.title, '学习');
    assert.match(app.schedulePage().props.title, /^第 \d+ 周$/);
    assert.equal(app.today().props.title, '11月16日 星期一');
    assert.equal(app.examsPage().props.title, '考试安排');
    assert.ok(app.find(profile, props => props?.title === '切换账号'));
    assert.ok(app.find(profile, props => props?.title === '历史签到'));
    assert.ok(app.find(profile, props => props?.title === '考试安排'));
    assert.ok(app.find(learning, props => props?.labels?.join('、') === '作业、课程'));
    assert.ok(app.find(history, props => props?.labels?.join('、') === '当日、全部'));
    const learningSegment = app.find(learning, props => props?.max === 1).props.children;
    const expectedFontSize = accountCardStyle === 'original' ? 22 : 24;
    const expectedIconSize = accountCardStyle === 'original' ? 28 : 32;
    for (const [label, page] of [
      ['我的', profile], ['今日', app.today()], ['课表', app.schedulePage()],
      ['学习 · 作业', learningSegment(0)], ['学习 · 课程', learningSegment(1)],
      ['历史签到 · 当日', app.historyContents(0)], ['历史签到 · 全部', app.historyContents(1)],
      ['考试安排', app.examsPage()],
    ]) {
      const tree = app.renderCards(page);
      const heading = app.find(tree, props => props?.children === '未登录');
      const surface = app.find(tree, (props, node) => props?.style?.[0]?.borderRadius === 28 &&
        !!app.find(node, child => child?.children === '未登录'));
      assert.equal(heading?.props.style.fontSize, expectedFontSize, label);
      assert.equal(surface?.props.style[1].marginHorizontal, 24, label);
      assert.equal(surface?.props.style[1].padding, 24, label);
      assert.equal(surface.props.style[1].minHeight, 170, label);
      assert.equal(surface.props.style[1].gap, 28, label);
      const header = React.Children.toArray(surface.props.children)[0];
      const children = React.Children.toArray(header.props.children);
      const icon = children[accountCardStyle === 'original' ? 1 : 0];
      assert.equal(icon?.type, 'Image', label);
      assert.equal(icon.props.source, 56, label);
      assert.equal(icon.props.style.width, expectedIconSize, label);
      assert.equal(icon.props.style.height, expectedIconSize, label);
      assert.equal(icon.props.style.borderRadius ?? 0, 0, label);
      assert.equal(icon.props.resizeMode, 'contain', label);
      const login = app.find(surface, props => props?.label === '学校统一登录');
      assert.equal(login?.props.disabled, false, label);
      login.props.onPress();
      assert.deepEqual(app.navigations.pop(), ['push', '/login'], label);
    }
  }
  assert.deepEqual(f.calls, []);
});

test('signed-in profile preserves account information and placement in both card layouts', async () => {
  const f = await boundFixture();
  await f.learning.restore();
  const app = pages(f);
  for (const accountCardStyle of ['original', 'stacked']) {
    await f.learning.setSettings({ accountCardStyle });
    app.render();
    const tree = app.renderCards(app.profile());
    const heading = app.find(tree, props => props?.accessibilityLabel === '学号，' + recoveryAccount.studentNumber);
    const surface = app.find(tree, (props, node) => props?.style?.[0]?.borderRadius === 28 &&
      !!app.find(node, p => p?.accessibilityLabel === '学号，' + recoveryAccount.studentNumber));
    assert.ok(surface);
    assert.equal(heading.props.style.fontSize, accountCardStyle === 'original' ? 22 : 24);
    assert.equal(surface.props.style[1].marginHorizontal, 24);
    assert.equal(surface.props.style[1].padding, 24);
    assert.equal(surface.props.style[1].gap, 28);
    assert.equal(surface.props.style[1].minHeight, 170);
    const [header, information] = React.Children.toArray(surface.props.children);
    const items = React.Children.toArray(header.props.children);
    const original = accountCardStyle === 'original';
    const logo = items[original ? 1 : 0];
    assert.equal(logo?.type, 'Image');
    assert.equal(logo.props.source, 56);
    assert.equal(logo.props.style.width, original ? 28 : 32);
    assert.equal(logo.props.style.height, original ? 28 : 32);
    assert.equal(logo.props.style.borderRadius ?? 0, 0);
    assert.ok(app.find(original ? items[0] : information, p => p?.accessibilityLabel === heading.props.accessibilityLabel));
    assert.ok(app.find(information, p => p?.children === recoveryAccount.name));
    assert.ok(app.find(original ? information : items[1], p => p?.children === '学校账号'));
    assert.equal(app.find(surface, p => p?.label === '学校统一登录'), undefined);
  }
});

test('T39 logged-out demo opens Today, uses saved appearance and closes without persisting a user', async () => {
  const f = fixture();
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true, showWeekends: true, accountCardStyle: 'original' });
  const app = pages(f);
  app.render();
  const todayLogin = () => app.find(app.renderCards(app.today()), props => props?.label === '学校统一登录');
  const start = () => app.find(app.simulationSheet(), props => props?.label === '发起模拟签到');
  start().props.onPress(); start().props.onPress(); app.render();
  assert.equal(app.render().simulations.length, 2);
  const demo = switchDemo(app, '示例数据');
  assert.equal(app.attendanceEntry('模拟签到'), undefined);
  assert.equal(demo.startSimulation({ method: 'number', outcome: 'success', code: '0000' }), false);
  assert.equal(todayLogin(), undefined);
  assert.equal(await demo.login(credentials), false);
  const demoProfile = app.renderCards(app.profile());
  assert.ok(app.find(demoProfile, props => props?.children === '林知夏'));
  assert.ok(app.find(demoProfile, props => props?.accessibilityLabel === '学号，20260101234567'));
  assert.equal(demo.data.accountCardStyle, 'original');
  assert.equal(demo.data.showWeekends, true);
  assert.equal(pages(f).render().data.account, null);
  assert.equal(switchDemo(app, '关闭').data.account, null);
  assert.equal(app.attendanceEntry('模拟签到'), undefined);
  todayLogin().props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/login']);
  assert.deepEqual(f.calls, []);
});

async function openDemo(f = fixture()) {
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const app = pages(f);
  app.render();
  switchDemo(app, '示例数据');
  return app;
}

test('empty demo shows loaded empty pages, switches to sample data, and restores the real account', async () => {
  const f = await boundFixture();
  const app = await openDemo(f);
  const saved = new Map(f.files);
  const sample = app.render();
  const empty = switchDemo(app, '空数据');
  assert.equal(empty.data.account.lntId, sample.data.account.lntId);
  assert.equal(empty.todayDate, sample.todayDate);
  assert.equal(app.schedulePage().props.title, '第 15 周');
  assert.ok(sample.timetable.sessionsForWeek(sample.week).length > 0);
  assert.deepEqual(Array.from(empty.timetable.sessionsForWeek(empty.week)), []);
  const emptyTitle = (tree, title) => app.find(tree, props => props?.title === title);
  const today = app.today();
  assert.ok(emptyTitle(today, '今天没有课程'));
  assert.equal(app.attendanceEntry('计算机网络'), undefined);
  const todayTodos = app.resourceBlock(today, 'lnt');
  assert.equal(todayTodos.type(todayTodos.props).props.title, '暂无作业');
  const pager = app.find(app.learningPage(), props => props?.max === 1);
  for (const [index, title] of [[0, '暂无作业'], [1, '暂无课程']]) {
    const page = pager.props.children(index);
    assert.equal(page.type(page.props).props.title, title);
  }
  assert.ok(emptyTitle(app.historyContents(0), '暂无签到记录'));
  assert.ok(emptyTitle(app.examsPage(), '暂无已排考试'));
  app.refreshButton().props.onPress();
  app.historyPage();
  app.focusHistory();
  await app.find(app.examsPage(), props => props?.label === '刷新考试安排').props.onPress();
  assert.equal(await empty.setSettings({ homeworkLimit: 'all' }), false);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.files, saved);
  assert.equal(switchDemo(app, '示例数据').todos.length, 12);
  const real = switchDemo(app, '关闭');
  assert.equal(real.data.account.lntId, recoveryAccount.lntId);
  assert.equal(real.todos[0].title, todo.title);
});

test('T39 fixed school day agrees across Today, schedule, courses, history and exams', async () => {
  const app = await openDemo();
  app.todoClock.now = Date.parse('2030-05-02T09:00:00+08:00');
  app.render();
  assert.match(app.today().props.title, /12月14日.*星期一/);
  assert.ok(app.find(app.today(), props => props?.label === '查看数据结构课程详情，已签到'));
  assert.ok(app.find(app.today(), props => props?.label === '查看计算机网络课程详情，未签到'));
  assert.equal(app.schedulePage().props.title, '第 15 周');
  assert.ok(app.find(app.weekGrid(15), props => props?.accessibilityLabel === '今天，周一，12月14日'));
  app.find(app.courseList(), props => props?.label === '查看课程：计算机网络').props.onPress();
  const { id } = app.navigations.at(-1)[1].params;
  assert.ok(app.find(app.courseDetail(id), props => props?.children === '周一 10:10 — 11:50'));
  assert.ok(app.find(app.historyContents(0), props => props?.children === '数据结构'));
  assert.ok(app.find(app.historyContents(1), props => props?.children === '操作系统'));
  assert.ok(app.find(app.examsPage(), props => props?.children === '计算机网络'));
});

test('T39 Learning opens twelve fixed homework details with read-only attachments', async () => {
  const app = await openDemo();
  const list = app.find(app.learningPage(), props => props?.max === 1).props.children(0);
  const rows = app.find(list, props => Array.isArray(props?.children) && props.children[0]?.props.todo);
  assert.equal(rows?.props.children.length, 12);
  assert.equal(rows.props.children[0].props.todo.deadline, '今天 23:59');
  for (const row of rows.props.children) {
    row.type(row.props).props.onPress();
    const { id, accountId } = app.navigations.at(-1)[1].params;
    const detail = app.todoDetail(id, accountId);
    assert.ok(app.find(detail, props => props?.children === row.props.todo.title));
    assert.ok(app.find(detail, props => props?.children === '正文'));
    assert.equal(app.find(detail, props => props?.accessibilityLabel?.startsWith('下载 ')), undefined);
  }
  const { id } = rows.props.children[0].props.todo;
  assert.ok(app.find(app.todoDetail(id, '-1'), props => props?.children === '实验指导书.pdf'));
});

test('T39 demo refreshes and history focus leave the original session and cache untouched', async () => {
  const f = await boundFixture();
  const app = await openDemo(f);
  const saved = new Map(f.files);
  app.refreshButton().props.onPress();
  app.pullToRefresh('learning');
  app.historyPage();
  app.focusHistory();
  await app.find(app.examsPage(), props => props?.label === '刷新考试安排').props.onPress();
  await tick();
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.files, saved);
  const real = switchDemo(app, '关闭');
  assert.equal(real.data.account.studentNumber, recoveryAccount.studentNumber);
  assert.equal(real.data.authenticated, true);
  assert.equal(real.todos[0].title, todo.title);
  await real.refresh();
  assert.ok(f.calls.length > 0);
});

test('T39 profile prevents changes and private log access while keeping the exit route', async () => {
  const f = await boundFixture();
  const app = await openDemo(f);
  const saved = new Map(f.files);
  assert.ok(!app.profile().props.headerAction);
  for (const title of ['切换账号', '退出账号']) {
    assert.ok(app.find(app.profile(), props => props?.title === title).props.disabled);
  }
  app.find(app.profile(), props => props?.title === '关于').props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/about']);
  assert.equal(app.find(app.about(), props => props?.title === '查看日志'), undefined);
  assert.equal(app.find(app.about(), props => props?.onAutomaticChange), undefined);
  for (const title of ['开发者模式', '签到码共享', '外观切换']) assert.equal(app.find(app.about(), props => props?.title === title), undefined);
  app.find(app.about(), props => props?.title === '调试设置').props.onPress();
  assert.deepEqual(app.navigations.at(-1), ['push', '/lab']);
  assert.equal(app.find(app.lab(), props => props?.children === '诊断'), undefined);
  assert.equal(app.find(app.lab(), props => props?.title === '发起模拟签到'), undefined);
  assert.equal(app.find(app.lab(), props => props?.title === '发起签到提醒'), undefined);
  const demo = app.render();
  assert.equal(await demo.setSettings({ showWeekends: true }), false);
  assert.equal(await demo.logout([recoveryAccount.lntId]), false);
  assert.deepEqual(f.files, saved);
  assert.equal(switchDemo(app, '关闭').data.account.lntId, recoveryAccount.lntId);
  for (const title of ['开发者模式', '签到码共享', '外观切换', '调试设置']) assert.ok(app.find(app.about(), props => props?.title === title));
});

test('foreground keeps the demo day and leaves reminders alone', async () => {
  const f = await boundFixture();
  let syncs = 0;
  f.syncClassReminders = f.syncExamReminders = async () => { syncs++; return true; };
  await f.learning.restore();
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true });
  const app = pages(f);
  app.render(); app.runStartupEffects(); await tick();
  app.render(); app.runStartupEffects(); await tick();
  const before = syncs;
  const calls = f.calls.length;
  switchDemo(app, '示例数据');
  app.runStartupEffects();
  assert.equal(app.todoClock.listeners.size, 0);
  app.schedulePage();
  const leave = app.focusSchedule();
  app.todoClock.emit('background');
  app.todoClock.now += 14 * 86400000;
  app.todoClock.emit('active');
  app.render();
  leave();
  assert.equal(syncs, before);
  assert.equal(f.calls.length, calls);
  assert.equal(app.schedulePage().props.title, '第 15 周');
  assert.ok(app.find(app.today(), props => props?.todo?.deadline === '今天 23:59'));
  switchDemo(app, '关闭');
  app.runStartupEffects();
  app.todoClock.emit('active');
  assert.equal(syncs, before);
  assert.equal(f.calls.length, calls);
});

test('API 识别 IDS 凭据 POST 返回的明确拒绝', async () => {
  const f = apiFixture(), normal = f.handler;
  for (const system of ['lnt', 'jw']) {
    const html = system === 'lnt' ? rejectedCredentialsHtml
      : rejectedCredentialsHtml.replace('>您提供的用户名或者密码有误<', '>\r\n  您提供的用户名或者密码有误\t\n<');
    f.handler = (url, options) => options.method === 'POST' ? response(url, html, 401, 'text/html') : normal(url, options);
    await assert.rejects(f.schoolDevice.openSession(system, credentials),
      { system, code: 'AUTH_FAILED', officialMessage: '您提供的用户名或者密码有误', httpStatus: 401 });
  }
});

test('API 只从可信 IDS 表单取非空提示原文', async () => {
  const f = apiFixture(), normal = f.handler;
  for (const [status, html, code, officialMessage] of [
    [200, '<span id="showErrorTip">用户名或密码错误</span>', 'AUTH_FAILED', '用户名或密码错误'],
    [200, '<span id="showErrorTip">  当前登录方式<b>暂不可用</b> &amp; 请重试  </span>', 'AUTH_FAILED', '当前登录方式暂不可用 & 请重试'],
    [401, '<span id="showErrorTip"> &nbsp; \n </span>', 'AUTH_FAILED'],
    [401, rejectedCredentialsHtml.replace('id="showErrorTip"', 'data-id="showErrorTip"'), 'AUTH_FAILED'],
    [401, rejectedCredentialsHtml.replace('id="showErrorTip"', "title=' id=showErrorTip'"), 'AUTH_FAILED'],
    [401, "<div title='" + rejectedCredentialsHtml.slice(formHtml.length) + "'></div>", 'AUTH_FAILED'],
    [401, `<!--${rejectedCredentialsHtml}-->`, 'AUTH_FAILED'],
    [401, `<script>const tip = '${rejectedCredentialsHtml}';</script>`, 'AUTH_FAILED'],
    [200, formHtml, 'AUTH_FAILED'],
    [500, '{"error":"Internal Server Error"}', 'HTTP_ERROR'],
    [403, '<div id="showErrorTip">验证码错误</div>', 'AUTH_FAILED', '验证码错误'],
    [200, '<script>const tip="密码错误"</script>', 'AUTH_FAILED'],
    [0, '', 'NETWORK'],
  ]) {
    f.handler = async (url, options) => {
      if (options.method !== 'POST') return normal(url, options);
      if (!status) throw Error(credentials.password);
      return response(url, html, status, 'text/html');
    };
    await assert.rejects(f.schoolDevice.openSession('lnt', credentials), error => {
      assert.equal(error.code, code);
      assert.equal(error.officialMessage, officialMessage);
      return true;
    });
  }
  for (const [method, actual, contentType] of [['GET', formUrl, 'text/html'],
    ['POST', casLogin, 'text/html'], ['POST', formUrl, 'application/json']]) {
    f.handler = (url, options) => url === formUrl && (options.method ?? 'GET') === method
      ? response(actual, rejectedCredentialsHtml, 401, contentType) : normal(url, options);
    await assert.rejects(f.schoolDevice.openSession('lnt', credentials), { code: 'HTTP_ERROR' });
  }
  assert.ok(!JSON.stringify([f.logs, f.runtimeRecords]).includes(credentials.password));
});

test('API 非本系统跳转、无效 service、缺失表单令牌或盐值时不提交密码', async () => {
  const f = apiFixture();
  for (const [target, html, code] of [
    ['https://example.invalid/', '', 'UNTRUSTED_LINK'],
    [JW_APP, '', 'UNTRUSTED_LINK'],
    [casLogin + '?service=https://example.invalid/', formHtml, 'UNTRUSTED_LINK'],
    [formUrl, formHtml.replace('1234567890abcdef', 'short'), 'INVALID_RESPONSE'],
    [formUrl, formHtml.replace('execution', 'other'), 'INVALID_RESPONSE'],
    [formUrl, formHtml.replace('id=', 'data-id='), 'INVALID_RESPONSE'],
  ]) {
    f.handler = async url => url === lntRoot ? redirect(url, target) : response(url, html, 200, 'text/html');
    await assert.rejects(f.schoolDevice.openSession('lnt', credentials), { code });
  }
  assert.ok(f.calls.every(call => !call.options.body));
});

test('API 绑定畅课身份并保存，重开后各系统只发送自己的 Cookie，账号列表不暴露凭据', async () => {
  const f = apiFixture();
  const lnt = await f.schoolDevice.openSession('lnt', credentials);
  const jw = await f.schoolDevice.openSession('jw', credentials);
  const binding = await f.schoolDevice.bindSessions(credentials, { lnt, jw });
  assert.deepEqual(structuredClone(binding.account), recoveryAccount);
  assert.deepEqual(f.calls.filter(call => call.url.includes('/api/')).map(call => call.url), [lntRoot + 'api/profile']);
  assert.equal((await fixture(f.files).schoolDevice.load()).selected, null);
  await f.schoolDevice.save(learningFixture());
  const reopened = apiFixture(f.files);
  const loaded = await reopened.schoolDevice.load();
  assert.deepEqual(structuredClone(loaded.accounts), [recoveryAccount]);
  assert.ok(!JSON.stringify(loaded).includes(credentials.password));
  await reopened.schoolDevice.read('todos', undefined, loaded.account);
  await reopened.schoolDevice.read('jwTerms', undefined, loaded.account);
  assert.deepEqual(reopened.calls.map(requestCookie), ['session=fixture-lnt', 'GS_SESSIONID=fixture-jw; _WEU=fixture-timetable']);
  assert.ok(f.files.get(cacheName).includes(credentials.password));
});

test('API 仅教务成功时按已保存的登录账号绑定，缺少畅课会话时不发请求', async () => {
  const f = apiFixture();
  const jw = await f.schoolDevice.openSession('jw', credentials);
  await assert.rejects(f.schoolDevice.bindSessions(credentials, { jw }), { code: 'AUTH_REQUIRED' });
  const lnt = await f.schoolDevice.openSession('lnt', credentials);
  await f.schoolDevice.bindSessions(credentials, { lnt });
  await f.schoolDevice.save(learningFixture());
  const reopened = apiFixture(f.files);
  await reopened.schoolDevice.load();
  await assert.rejects(reopened.schoolDevice.read('jwTerms', undefined, recoveryAccount), { code: 'AUTH_REQUIRED' });
  await assert.rejects(reopened.schoolDevice.bindSessions({ ...credentials, username: 'other' }, { jw }), { code: 'AUTH_REQUIRED' });
  const binding = await reopened.schoolDevice.bindSessions(credentials, { jw });
  assert.deepEqual(structuredClone(binding.account), recoveryAccount);
  assert.deepEqual(structuredClone(binding.learning), learningFixture());
  await assert.rejects(reopened.schoolDevice.read('todos', undefined, binding.account), { code: 'AUTH_REQUIRED' });
  await reopened.schoolDevice.read('jwTerms', undefined, binding.account);
  assert.deepEqual(reopened.calls.map(requestCookie), ['GS_SESSIONID=fixture-jw; _WEU=fixture-timetable']);
});

const credentials = { username: 'fixture-user', password: '模拟+&🔐' };
const formUrl = casLogin + '?service=' + encodeURIComponent('https://c-identity.xmu.edu.cn/auth/realms/xmu/broker/cas-client/endpoint?state=test');
const formHtml = `<form><input name="other" value="ignore"></form>
  <form><input name="username"><input name="password"><input name="cllt" value="qrLogin">
  <input value='1234567890abcdef' id='pwdEncryptSalt'><input name="execution" value="flow&amp;1"></form>`;
const rejectedCredentialsHtml = formHtml + '<span id="showErrorTip">您提供的用户名或者密码有误</span>';
async function loginFixture(f, login = credentials) {
  const handler = f.handler;
  f.handler = (url, options) => apiResponse(url, options) ?? handler?.(url, options);
  try { return await f.learning.login(login); }
  finally { f.handler = handler; }
}
function apiFixture(files) {
  const f = fixture(files);
  f.handler = apiResponse;
  return f;
}
function apiWithExams(url, options) {
  if (url === examEntry) return redirect(url, examLanding);
  if (url === examLanding) return response(url, '<html>考试安排</html>', 200, 'text/html', examCookies());
  if (url === examUrl) return response(url, { code: '0', datas: { cxxsksap: { rows: [], totalSize: 0 } } });
  return apiResponse(url, options);
}
function apiResponse(url, options) {
    if (url === JW_APP) return redirect(url, jwFormUrl);
    if (url === jwFormUrl) return options.method === 'POST'
      ? redirect(url, academicPage, [['Set-Cookie', 'CASTGC=fixture-jw; Path=/authserver']])
      : response(url, formHtml, 200, 'text/html');
    if (url === academicPage) return response(url, '<html></html>', 200, 'text/html', [
      ['Set-Cookie', 'GS_SESSIONID=fixture-jw; Path=/gsapp/'], ['Set-Cookie', '_WEU=fixture-timetable; Path=/gsapp/'],
    ]);
    if (url === lntRoot) return redirect(url, formUrl);
    if (url === formUrl) return options.method === 'POST'
      ? redirect(url, 'https://c-identity.xmu.edu.cn/auth/finish')
      : response(url, formHtml, 200, 'text/html', [['Set-Cookie', 'route=fixture; Path=/']]);
    if (url === 'https://c-identity.xmu.edu.cn/auth/finish')
      return redirect(url, lntRoot + 'user/index', [['Set-Cookie', 'KEYCLOAK_IDENTITY=fixture; Path=/auth/']]);
    if (url === lntRoot + 'user/index')
      return response(url, '<html></html>', 200, 'text/html', [['Set-Cookie', 'session=fixture-lnt; Path=/']]);
}

test('首登教务 503 后重开，考试和课表提示从新增账号恢复，并沿用同账号缓存', async () => {
  const f = apiFixture();
  f.handler = (url, options) => url === jwFormUrl && options.method === 'POST'
    ? response(url, {}, 503) : apiWithExams(url, options);
  assert.equal(await f.learning.login(credentials), true);
  await f.learning.setSettings({ refreshSchedule: true });
  const reopened = fixture(f.files);
  reopened.handler = apiWithExams;
  await reopened.learning.restore();
  const app = pages(reopened);
  const before = app.render().data;
  const refreshExams = app.find(app.examsPage(), props => props?.label === '刷新考试安排').props.onPress;
  const guidance = '教务未登录，请重新添加同一账号';
  app.runStartupEffects();
  await reopened.learning.refresh();
  app.toasts.length = 0;
  assert.equal(await refreshExams(), false);
  app.render();
  assert.equal(app.find(app.examsPage(), props => props?.children === guidance), undefined);
  assert.deepEqual(app.toasts, [guidance]);
  assert.equal(await reopened.learning.refresh(), false);
  assert.equal(app.render().data.message, guidance);
  assert.ok(reopened.calls.length > 0);
  assert.ok(reopened.calls.every(call => call.url.startsWith(lntRoot + 'api/')));

  app.find(app.profile(), props => props?.title === '切换账号').props.onPress();
  app.find(app.accountsPage(), props => props?.label === '新增账号').props.onPress();
  assert.deepEqual(app.navigations.map(([, target]) => target), ['/accounts', '/login']);
  // 成功绑定后，畅课取数临时失败时仍沿用该账号的待办缓存。
  reopened.handler = (url, options) => url.includes('/todos') ? response(url, {}, 503) : apiWithExams(url, options);
  assert.equal(await app.render().login(credentials), true);
  const after = app.render().data;
  assert.deepEqual(structuredClone(after.accounts), structuredClone(before.accounts));
  assert.deepEqual(structuredClone(after.todos), structuredClone(before.todos));
  assert.ok(after.schedule);
  assert.ok(after.exams);
  assert.equal(await refreshExams(), true);
});

test('同账号重新登录遇一侧 503，成功侧更新，旧会话立即及重开后可用', async () => {
  for (const system of ['lnt', 'jw']) {
    for (const damaged of [false, true]) {
      const f = fixture();
      const at = Date.parse('2026-11-16T09:00:00+08:00');
      f.learningNow = () => at;
      f.handler = apiWithExams;
      assert.equal(await f.learning.login(credentials), true);
      await f.learning.setSettings({ refreshSchedule: true });
      const before = f.learning.getSnapshot();
      assert.ok(before.exams);
      if (damaged) {
        const cache = envelope(f);
        cache.accounts[0].session[system] = { cookies: null };
        f.files.set(cacheName, JSON.stringify(cache));
      }
      f.calls.length = 0;
      f.learningNow = () => at + 60_000;
      f.handler = (url, options) => (system === 'lnt' ? url === lntRoot + 'api/profile' : url === jwFormUrl && options.method === 'POST')
        ? response(url, {}, 503) : apiWithExams(url, options);
      assert.equal(await f.learning.login(credentials), true);
      const isLntData = url => url.startsWith(lntRoot + 'api/') && url !== lntRoot + 'api/profile';
      const isJwData = url => url === examEntry || url === examUrl || /kfdxnxqcx|\/wdkcb\//.test(url);
      assert.equal(f.calls.some(call => isLntData(call.url)), system === 'jw');
      assert.equal(f.calls.some(call => isJwData(call.url)), system === 'lnt');
      const after = f.learning.getSnapshot();
      assert.equal(after.todosAt, system === 'lnt' ? before.todosAt : at + 60_000);
      assert.equal(after.scheduleAt, system === 'jw' ? before.scheduleAt : at + 60_000);
      assert.deepEqual(structuredClone(after.exams), structuredClone(before.exams));

      const reopened = fixture(new Map(f.files));
      await reopened.learning.restore();
      for (const current of [f, reopened]) {
        current.calls.length = 0;
        current.handler = apiWithExams;
        assert.equal(await current.learning.refresh(), !damaged);
        assert.equal(await current.learning.refreshExams(), !damaged || system === 'lnt');
        assert.ok(current.calls.every(call => !call.url.startsWith(casLogin)));
        assert.equal(current.calls.some(call => isLntData(call.url)), !damaged || system === 'jw');
        assert.equal(current.calls.some(call => call.url === examUrl), !damaged || system === 'lnt');
        if (damaged && system === 'lnt') {
          const { account } = current.learning.getSnapshot();
          const calls = current.calls.length;
          await assert.rejects(current.learning.refreshPendingRollcalls(account, new AbortController().signal, () => true),
            { code: 'AUTH_REQUIRED', system: 'lnt' });
          assert.equal(current.calls.length, calls);
          assert.equal(current.learning.getSnapshot().message, '畅课未登录，请重新添加同一账号');
        }
      }
    }
  }
});

test('API 畅课向带 service 的统一认证表单提交一次密文并保留续登 Cookie', async () => {
  const f = apiFixture();
  const jar = await f.schoolDevice.openSession('lnt', credentials);
  const posts = f.calls.filter(call => call.options.method === 'POST');
  assert.deepEqual(posts.map(call => call.url), [formUrl]);
  assert.equal(requestCookie(posts[0]), 'route=fixture');
  const { password, ...fields } = Object.fromEntries(new URLSearchParams(posts[0].options.body));
  assert.deepEqual(fields, { username: credentials.username, execution: 'flow&1', cllt: 'userNameLogin', _eventId: 'submit' });
  const decipher = createDecipheriv('aes-128-cbc', Buffer.from('1234567890abcdef'), Buffer.alloc(16));
  // CBC 的 IV 只影响首块，跳过随机前缀后可以独立核对密码。
  const plain = Buffer.concat([decipher.update(password, 'base64'), decipher.final()]);
  assert.equal(plain.subarray(64).toString(), credentials.password);
  assert.equal(jar.getCookieStringSync(lntRoot), 'session=fixture-lnt');
  assert.equal(jar.getCookieStringSync(IDENTITY), 'KEYCLOAK_IDENTITY=fixture');
  assert.ok(f.calls.every(call => !call.url.includes('/api/')));
});

const jwFormUrl = casLogin + '?service=' + encodeURIComponent(jwLogin);
test('API 教务独立登录，畅课的统一认证 Cookie 不进入教务请求', async () => {
  const f = apiFixture();
  const lnt = await f.schoolDevice.openSession('lnt', credentials);
  const jw = await f.schoolDevice.openSession('jw', credentials);
  assert.equal(jw.getCookieStringSync(academicPage), 'GS_SESSIONID=fixture-jw; _WEU=fixture-timetable');
  assert.equal(jw.getCookieStringSync(lntRoot), '');
  assert.equal(lnt.getCookieStringSync(casLogin), 'route=fixture');
  assert.equal(jw.getCookieStringSync(casLogin), 'CASTGC=fixture-jw');
  assert.equal(requestCookie(f.calls.find(call => call.url === jwFormUrl)), '');
});

test('temporary timetable sheet navigates to the selected term, retains its week, and returns to the cached current term', async () => {
  const morning = Date.parse('2026-11-16T07:30:00+08:00');
  const row = { WID: 'row', BJDM: '001-A', KCMC: '当前课程', JASMC: '当前教室', JSXM: '当前教师', XQ: 1, KSJCDM: 1, JSJCDM: 2, KSSJ: '0800', JSSJ: '0940', ZCMC: '8周', JCFADM: 'a' };
  const schedule = { jwTermCode: '20261', name: '当前学期', currentWeek: 8, weeks: academicWeeks.zcList.map(item => item.ZC),
    weekAt: morning, rows: [row], qqGroups: { '001-A': 'QQ:123456789' } };
  const f = await boundFixture(learningFixture({ schedule, scheduleAt: morning }));
  const load = f.schoolDevice.load;
  let cleanupFailed = true;
  f.schoolDevice.load = async () => ({ ...await load(), reminderCleanupFailed: cleanupFailed });
  await f.learning.restore();
  const app = pages(f);
  app.todoClock.now = morning;
  let revision = 0;
  f.handler = async (url, options) => {
    if (url.includes('kfdxnxqcx')) return response(url, { code: '0', datas: { kfdxnxqcx: { rows: [
      { XNXQDM: '20252', XNXQDM_DISPLAY: '2025-2026第2学期' }, ...academicTerms.datas.kfdxnxqcx.rows,
      { XNXQDM: '20253', XNXQDM_DISPLAY: '2025-2026第3学期' },
    ] } } });
    if (url.includes('getZcxx.do') && url.includes('XNXQDM=20253')) return response(url, { success: true, currentZc: '1', zcList: [{ ZC: '1' }, { ZC: '2' }, { ZC: '3' }] });
    if (url.includes('queryXspkjg.do') && options.body === 'XNXQDM=20253') return response(url, { success: true, pkjgList: [
      { ...row, KCMC: '旧课程' + ++revision, JSXM: '历史教师', JASMC: '历史教室', ZCMC: '1-3周' },
      { ...row, WID: 'other', BJDM: 'other', KCMC: '旧冲突课', JSXM: '另一教师', JASMC: '另一教室', ZCMC: '1周' },
      { ...row, WID: 'weekend', XQ: 7, KCMC: '旧课程' + revision, JSXM: '周末教师', JASMC: '周末教室', ZCMC: '2周' },
      { ...row, WID: 'repeat', XQ: 3, KCMC: '旧课程' + revision, JSXM: '历史教师', JASMC: '另一历史教室', ZCMC: '3周' },
    ] });
  };
  let context = app.render();
  const current = context.data.schedule;
  const start = f.calls.length;
  const termButton = () => app.find(app.schedulePage().props.headerAction, props => props?.label === '选择学期');
  const pick = code => app.find(app.scheduleTerms(), props => props?.title === model.academicTermLabel(code));
  termButton().props.onPress();
  assert.equal(app.navigations.at(-1)[1], '/schedule-terms');
  app.scheduleTerms();
  app.runStartupEffects();
  await f.learning.loadScheduleTerms();
  await f.learning.refresh();
  context = app.render();
  const sheet = app.scheduleTerms();
  assert.deepEqual(Array.from(sheet.props.children[0], item => item.props.title), ['2026-2027学年 第1学期', '2025-2026学年 第3学期', '2025-2026学年 第2学期']);
  assert.equal(pick('20261').props.selected, true);
  assert.equal(pick('20253').props.selected, false);
  const choice = pick('20261');
  const checked = choice.type(choice.props);
  assert.equal(checked.props.role, 'radio');
  assert.equal(checked.props.accessibilityState.checked, true);
  pick('20253').props.onPress();
  await tick();
  context = app.render();
  assert.equal(app.navigations.at(-1)[0], 'back');
  assert.equal(context.week, 1);
  assert.equal(app.schedulePage().props.title, '第 1 周');
  assert.doesNotMatch(JSON.stringify(app.weekGrid(1)), /今天，周|11月16日/);
  assert.equal(context.data.schedule, current);
  assert.match(JSON.stringify(app.today()), /当前课程/);
  assert.match(JSON.stringify(app.courseDetail('3')), /当前教师.*课程群号/);
  const conflict = app.find(app.weekGrid(1), props => props?.label?.includes('2门课程重叠'));
  conflict.props.onPress();
  const route = app.navigations.at(-1)[1];
  assert.equal(route.params.term, '20253');
  const conflicts = app.conflicts(route.params.session, route.params.week, route.params.term);
  const selected = app.find(conflicts, props => props?.label === '查看旧课程1课程详情');
  selected.props.onPress();
  const detailRoute = app.navigations.at(-1)[1];
  assert.equal(detailRoute.params.term, '20253');
  const detail = JSON.stringify(app.courseDetail(detailRoute.params.id, undefined, undefined, detailRoute.params.term));
  assert.match(detail, /历史教师、周末教师.*2025-2026学年 第3学期.*历史教室.*1-3周/);
  assert.match(detail, /周末教室.*另一历史教室|另一历史教室.*周末教室/);
  const weekend = context.scheduleTimetable.sessionsForWeek(2).find(session => session.day === 6);
  assert.equal(weekend.teacher, '周末教师');
  assert.equal(context.scheduleTimetable.courseFor(weekend.courseId, weekend).teacher, '周末教师');
  assert.doesNotMatch(detail, /课程群号|当前教师/);
  const pager = () => app.find(app.schedulePage(), props => typeof props?.children === 'function');
  pager().props.onChange(2);
  assert.equal(app.render().week, 2);
  assert.equal(app.find(app.weekGrid(2), props => props?.label?.includes('周日，第')), undefined);
  await context.setSettings({ showWeekends: true });
  context = app.render();
  assert.ok(app.find(app.weekGrid(2), props => props?.label?.includes('周日，第')));
  await context.refresh();
  context = app.render();
  assert.equal(context.week, 2);
  assert.equal(context.data.temporarySchedule.jwTermCode, '20253');
  assert.equal(pick('20253').props.selected, true);
  assert.equal(context.data.reminderCleanupFailed, true);
  cleanupFailed = false;
  assert.equal(await context.logout(), true);
  context = app.render();
  assert.equal(context.data.account.lntId, 42);
  assert.equal(context.data.reminderCleanupFailed, false);
  assert.equal(context.data.temporarySchedule.jwTermCode, '20253');
  assert.equal(context.week, 2);
  assert.equal(pick('20253').props.selected, true);
  pick('20253').props.onPress();
  await tick();
  assert.equal(app.render().week, 1);
  assert.equal(app.render().data.temporarySchedule.rows[0].KCMC, '旧课程2');
  pick('20261').props.onPress();
  await tick();
  context = app.render();
  assert.equal(context.week, 8);
  assert.equal(app.schedulePage().props.title, '第 8 周');
  assert.ok(app.find(app.weekGrid(8), props => props?.accessibilityLabel === '今天，周一，11月16日'));
  pick('20253').props.onPress();
  await tick();
  app.render();
  app.find(app.schedulePage().props.headerAction, props => props?.label === '回到当前周').props.onPress();
  assert.equal(app.render().week, 8);
  assert.equal(app.render().data.temporarySchedule, null);
  const requests = f.calls.slice(start).filter(call => call.url.includes('/wdkbapp/'));
  assert.equal(requests.filter(call => call.url.includes('kfdxnxqcx')).length, 1);
  assert.equal(requests.filter(call => call.url.includes('queryXspkjg.do') && call.options.body === 'XNXQDM=20253').length, 3);
  assert.ok(!requests.some(call => call.url.includes('acquireJxbxx')));
});

test('term sheet shows the official authentication error and missing session guidance on retry', async () => {
  const f = await boundFixture(learningFixture());
  await f.learning.restore();
  const read = f.schoolDevice.read;
  let error = { code: 'AUTH_FAILED', system: 'jw', officialMessage: '您提供的用户名或者密码有误' };
  f.schoolDevice.read = async (action, ...args) => {
    if (action === 'jwTerms' && error) throw error;
    return read(action, ...args);
  };
  const app = pages(f);
  app.render();
  app.runStartupEffects();
  await tick();
  app.toasts.length = 0;
  app.scheduleTerms();
  app.runStartupEffects();
  await tick();
  const retry = () => app.find(app.scheduleTerms(), props => props?.label === '重试读取学期');
  assert.equal(app.toasts.at(-1), '您提供的用户名或者密码有误');
  error = { code: 'AUTH_REQUIRED', system: 'jw', missingSession: true };
  retry().props.onPress();
  await tick();
  assert.equal(app.toasts.at(-1), '教务未登录，请重新添加同一账号');
  error = null;
  retry().props.onPress();
  await tick();
  app.render();
  assert.equal(retry(), undefined);
  assert.ok(app.find(app.scheduleTerms(), props => props?.title === model.academicTermLabel('20261')));
});
