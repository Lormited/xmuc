import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as exams from '../src/exams.ts';
import * as schedule from '../src/schedule.ts';
import * as demo from '../src/demo.ts';
import * as learning from '../src/learning.ts';
import * as learningModel from '../src/learning-model.ts';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ES2022, transpileSource } from './test-module.mjs';
import { createRuntimeLogger } from '../src/runtime-logger.ts';

const require = createRequire(import.meta.url);
const flush = () => new Promise(resolve => setImmediate(resolve));
const loginCredentials = { username: '0042', password: 'fixture' };
const loginSessions = { lnt: { system: 'lnt' }, jw: { system: 'jw' } };
const monday = (hour, minute = 0) => Date.UTC(2026, 10, 16, hour - 8, minute);
const lesson = (id, start, end) => ({ WID: id, BJDM: id, KCMC: id, XQ: 1, KSJCDM: 1, JSJCDM: 2,
  KSSJ: start, JSSJ: end, ZCMC: '9周', JCFADM: '1', JASMC: '', JSXM: '' });
const calendar = rows => ({ weekAt: monday(12), currentWeek: 9, weeks: [9, 10], rows });

function load(path, dependencies, globals = {}) {
  const source = transpileSource(path, ES2022);
  const exports = {};
  runInNewContext(source, { exports, __DEV__: true, setTimeout, clearTimeout,
    require: name => name in dependencies ? dependencies[name] : name === './scheduled-reminder-queue'
      ? load('../src/scheduled-reminder-queue.ts', dependencies, globals) : require(name), ...globals });
  return exports;
}

function schoolFixture(files = new Map(), accountId = 41, rows = [lesson('course', '10:00', '10:50')], reminderApi, nativeJob = !reminderApi, androidVersion = 36) {
  let now = monday(9), current = 'job-1', onStop;
  const cancellations = [], scheduled = [], finished = [], notices = [], dismissed = [], calls = [], timers = new Map(), presented = [];
  const runtimeRecords = [], alerts = [];
  const account = { lntId: accountId, studentNumber: '0041', name: '个人信息' };
  const courses = [{ id: 1, course_code: 'course', name: '学校课程', semester_id: 1 }];
  const cached = { version: 1, account, term: { id: 1, name: '本学期' }, courses, coursesAt: now,
    todos: [], todosAt: now, rollcalls: [], attendance: { '83': 'success' }, history: [], historyAt: null, refreshSchedule: false,
    scheduleAt: now, schedule: { ...calendar(rows), jwTermCode: '20261', name: '秋季' } };
  class File {
    constructor(_root, name) { this.uri = name; }
    get exists() { return files.has(this.uri); }
    async text() { return fixture.readFile(this.uri); }
    write(value) { files.set(this.uri, value); }
    delete() { fixture.deleteFile(this.uri); }
  }
  const pending = { rollcall_id: 81, course_id: 1, is_number: true, course_title: '隐私课程' };
  const job = { async schedule(at) {
    await fixture.scheduleJob(at);
    scheduled.push(at);
    fixture.pendingJobAt = at;
  }, async hasPending() {
    fixture.pendingJobChecks++;
    return fixture.pendingJobAt !== null;
  }, async cancel() {
    cancellations.push(current);
    await fixture.cancelJob();
    fixture.pendingJobAt = null;
    current = null;
  },
    async finish(token, at) { finished.push([token, at]); }, isCurrent: token => token === current,
    post: (token, endAt, rollcallId, owner, course, method) =>
      fixture.post(token, `school-attendance:${owner}:${rollcallId}`, endAt, rollcallId, owner, course, method),
    isBatteryOptimizationExempt: () => fixture.batteryExempt?.(),
    addListener(_event, listener) { onStop = listener; return { remove() { onStop = undefined; } }; } };
  let examCache = null;
  const fixture = { files, cancellations, scheduled, finished, notices, dismissed, calls, runtimeRecords, alerts, settingsOpened: 0, account, presented, permission: true, isCurrent: job.isCurrent,
    pendingJobAt: null, pendingJobChecks: 0,
    async scheduleJob() { if (fixture.scheduleFailure) throw Error('JOB_SCHEDULE private-account'); },
    async cancelJob() { if (fixture.cancelFailure) throw Error('JOB_CANCEL private-account'); },
    readFile: uri => files.get(uri),
    deleteFile: uri => files.delete(uri),
    async dismissNotice(identifier) { dismissed.push(identifier); },
    async moveFile({ from, to }) { files.set(to, files.get(from)); files.delete(from); },
    getPermissions: async () => ({ granted: fixture.permission }),
    listPresented: async () => presented.filter(notice => !dismissed.includes(notice.request.identifier)),
    loadLearning: async () => {
      const settings = files.has('settings') ? JSON.parse(files.get('settings')) : learning.defaultSettings();
      if (!files.has('removed')) return { learning: files.has('learning') ? JSON.parse(files.get('learning')) : cached, account, selected: account, accounts: [account], settings, exams: examCache };
      let reminderCleanupFailed = false;
      try {
        for (const suffix of ['tmp', 'json']) {
          const name = `school-reminders-${accountId}.${suffix}`;
          if (files.has(name)) fixture.deleteFile(name);
        }
      } catch { reminderCleanupFailed = true; }
      return { learning: null, account: null, selected: null, accounts: [], settings, reminderCleanupFailed };
    },
    saveLearning: async value => { files.set('learning', JSON.stringify(value)); },
    async removeAccount() { files.delete('learning'); files.set('removed', 'true'); return fixture.loadLearning(); },
    async saveSettings(patch) {
      const { settings } = await fixture.loadLearning();
      const next = { ...settings, ...patch };
      files.set('settings', JSON.stringify(next));
      return next;
    },
    async advance(at) { now = at; for (const [timer, time] of timers) if (time <= now) { timers.delete(timer); timer(); } await flush(); },
    startJob(token) { current = token; return fixture.runSchoolReminderJob(token); },
    stop(token = current) { if (current === token) current = null; onStop?.({ token }); },
    read: async () => ({ rollcalls: [pending, { ...pending, rollcall_id: 82, status: 'on_call_fine' }, { ...pending, rollcall_id: 83 }] }),
    readHistory: async () => ({ rollcalls: [] }),
    async post(token, identifier, endAt) {
      if (!job.isCurrent(token) || now >= endAt) return false;
      notices.push(identifier);
      return true;
    },
  };
  const device = { load: () => fixture.loadLearning(),
    async save(value, firstExams) { await fixture.saveLearning(value); examCache = firstExams ?? examCache; },
    readExams: async (owner, term) => fixture.readExams?.(owner, term) ?? { term: exams.examTermCode(term), rows: [] },
    saveExams: async (owner, value) => { assert.equal(owner.lntId, accountId); examCache = value; },
    saveSettings: patch => fixture.saveSettings(patch),
    openSession: (system, credentials) => fixture.openSession(system, credentials),
    bindSessions: (credentials, sessions) => fixture.bindSessions(credentials, sessions),
    discardLogin: () => fixture.discardLogin(),
    select: id => fixture.selectAccount(id),
    remove: ids => fixture.removeAccount(ids),
    answerNumber: (...args) => fixture.answerNumber(...args),
    async clear() {},
    async read(action, _params, expected, signal) {
      calls.push([action, expected, signal]);
      if (action === 'rollcalls') return fixture.read(signal);
      if (action === 'profile') return { id: account.lntId, user_no: account.studentNumber, name: account.name };
      if (action === 'todos') return { todo_list: [] };
      if (action === 'lntTerms') return fixture.readTerms?.() ?? { semesters: [{ id: 1, name: '本学期', is_active: true }] };
      if (action === 'courses') return { courses };
      if (action === 'history') return fixture.readHistory();
      if (action === 'jwTerms') return { code: '0', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: '秋季' }] } } };
      if (action === 'jwWeek') return { success: true, currentZc: 9, zcList: [{ ZC: 9 }, { ZC: 10 }] };
      if (action === 'jwSchedule') return { success: true, pkjgList: fixture.scheduleRows ?? rows };
      throw Error('UNEXPECTED_READ');
    } };
  const dependencies = {
    'react-native': { Platform: { OS: 'android', Version: androidVersion }, Alert: { alert: (...args) => alerts.push(args) },
      Linking: { openSettings: async () => { fixture.settingsOpened++; } } }, expo: { requireOptionalNativeModule: () => nativeJob ? job : null },
    'expo-file-system': { File, Paths: { document: '' } },
    'expo-file-system/legacy': { moveAsync: options => fixture.moveFile(options) },
    'expo-notifications': { AndroidImportance: { DEFAULT: 3, NONE: 0 }, AndroidNotificationVisibility: { PRIVATE: 0 },
      setNotificationChannelAsync: async () => ({ importance: 4 }), getNotificationChannelAsync: async () => ({ importance: 4 }),
      getPermissionsAsync: () => fixture.getPermissions(), requestPermissionsAsync: async () => ({ granted: fixture.permission }),
      getPresentedNotificationsAsync: () => fixture.listPresented(),
      dismissNotificationAsync: identifier => fixture.dismissNotice(identifier) },
    './class-notifications': { settleClassAccount: async () => {}, syncClassReminders: async () => true },
    './exam-notifications': { settleExamAccount: async () => {}, syncExamReminders: async () => true }, './learning': learning, './learning-model': learningModel, './school-device': { schoolDevice: device }, './schedule': schedule,
    './runtime-logger': { logRuntime: createRuntimeLogger((...fields) => runtimeRecords.push(fields)) },
  };
  if (reminderApi) {
    dependencies['expo-notifications'] = reminderApi;
    dependencies['./exams'] = exams;
    dependencies['./scheduled-reminder-queue'] = load('../src/scheduled-reminder-queue.ts', dependencies);
    for (const kind of ['exam', 'class']) dependencies['./' + kind + '-notifications'] =
      load('../src/' + kind + '-notifications.ts', dependencies, { Date: { now: () => now } });
  }
  Object.assign(fixture, load('../src/school-reminder-device.ts', dependencies, { AbortController, Date: { now: () => now },
    setTimeout: (callback, ms) => { timers.set(callback, now + ms); return callback; }, clearTimeout: callback => timers.delete(callback) }));
  return fixture;
}

test('the battery exemption query reflects the native response and handles unavailability', () => {
  const fixture = schoolFixture();
  assert.equal(fixture.isBatteryOptimizationExempt(), false);
  fixture.batteryExempt = () => true;
  assert.equal(fixture.isBatteryOptimizationExempt(), true);
  fixture.batteryExempt = () => false;
  assert.equal(fixture.isBatteryOptimizationExempt(), false);
  fixture.batteryExempt = () => { throw Error('UNAVAILABLE'); };
  assert.equal(fixture.isBatteryOptimizationExempt(), false);
});

test('the Job saves and publishes changes before posting and skips unchanged lists', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  const published = [];
  const unsubscribe = fixture.schoolLearning.subscribe(() => published.push(fixture.schoolLearning.getSnapshot().rollcalls.map(item => item.id)));
  const save = fixture.saveLearning;
  let release, saves = 0;
  fixture.saveLearning = value => new Promise(resolve => { saves++; release = () => resolve(save(value)); });
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  assert.equal(typeof release, 'function');
  assert.deepEqual(published, []);
  assert.deepEqual(fixture.notices, []);
  release();
  await flush();
  assert.deepEqual(published, [['81']]);
  assert.deepEqual(JSON.parse(fixture.files.get('learning')).rollcalls.map(item => item.id), ['81']);
  assert.equal(fixture.notices.length, 1);
  fixture.saveLearning = value => { saves++; return save(value); };
  await fixture.advance(monday(10) + 59999);
  assert.equal(fixture.calls.length, 1);
  await fixture.advance(monday(10, 1));
  assert.equal(fixture.calls.length, 2);
  assert.equal(saves, 1);
  assert.deepEqual(published, [['81']]);
  fixture.read = async () => ({ rollcalls: [{ rollcall_id: 81, course_id: 1, is_radar: true }] });
  await fixture.advance(monday(10, 2));
  assert.equal(fixture.schoolLearning.getSnapshot().rollcalls.at(0).method, 'radar');
  assert.equal(JSON.parse(fixture.files.get('learning')).rollcalls.at(0).method, 'radar');
  fixture.read = async () => ({ rollcalls: [] });
  await fixture.advance(monday(10, 3));
  await fixture.advance(monday(10, 4));
  assert.equal(fixture.calls.length, 5);
  assert.equal(saves, 3);
  assert.deepEqual(published, [['81'], ['81'], []]);
  assert.deepEqual(JSON.parse(fixture.files.get('learning')).rollcalls, []);
  assert.equal(fixture.notices.length, 1);
  unsubscribe();
  fixture.stop();
  await running;
});

for (const newerError of [false, true]) test(`the next poll retries a failed receipt write and ${newerError ? 'preserves the newer error' : 'clears the save warning'}`, async () => {
  const fixture = schoolFixture();
  const { schoolLearning } = fixture;
  await schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  const before = fixture.files.get('learning'), save = fixture.saveLearning;
  assert.deepEqual(JSON.parse(before).rollcalls.map(item => item.id), ['81']);
  let saves = 0;
  fixture.saveLearning = async value => { if (++saves === 1) throw Error('DISK'); await save(value); };
  fixture.answerNumber = async () => ({ result: 'ended', message: '学校确认结束' });
  assert.equal((await schoolLearning.submitNumber('81', '0206')).result, 'ended');
  await flush();
  assert.equal(saves, 1);
  assert.equal(fixture.files.get('learning'), before);
  assert.match(schoolLearning.getSnapshot().message, /本机保存失败/);
  schoolLearning.attendanceDismissed({ openIds: [] });
  assert.deepEqual(schoolLearning.getSnapshot().rollcalls, []);
  if (newerError) {
    fixture.readTerms = () => { throw Error('NETWORK'); };
    assert.equal(await schoolLearning.refresh(), false);
    assert.equal(schoolLearning.getSnapshot().message, '网络连接失败');
  }

  await fixture.advance(monday(10, 1));
  assert.equal(saves, 2);
  assert.equal(schoolLearning.getSnapshot().message, newerError ? '网络连接失败' : null);
  await fixture.advance(monday(10, 2));
  assert.equal(saves, 2, 'the saved receipt does not cause another write');
  fixture.stop();
  await running;

  const reopened = schoolFixture(fixture.files).schoolLearning;
  assert.equal(await reopened.restore(), true);
  assert.equal(reopened.getSnapshot().attendance['81'], 'ended');
  assert.deepEqual(reopened.getSnapshot().rollcalls, []);
});

for (const stage of ['submitting', 'receipt open', 'receipt dismissed']) {
  test(`the Job skips posting when attendance is ${stage} during the permission check`, async () => {
    const fixture = schoolFixture();
    await fixture.schoolLearning.restore();
    await fixture.setSchoolReminders(true);
    await fixture.advance(monday(10));
    const permission = Promise.withResolvers();
    let permissionReads = 0;
    fixture.getPermissions = async () => ++permissionReads === 1 ? { granted: true } : permission.promise;
    const running = fixture.runSchoolReminderJob('job-1');
    await flush();
    assert.equal(permissionReads, 2);
    assert.deepEqual(fixture.schoolLearning.getSnapshot().rollcalls.map(item => item.id), ['81']);

    const receipt = Promise.withResolvers();
    fixture.answerNumber = () => receipt.promise;
    const submitted = fixture.schoolLearning.submitNumber('81', '0206');
    const complete = () => receipt.resolve({ result: 'success', message: '签到成功' });
    if (stage !== 'submitting') {
      complete();
      assert.equal((await submitted).result, 'success');
    }
    if (stage === 'receipt dismissed') fixture.schoolLearning.attendanceDismissed({ openIds: [] });

    permission.resolve({ granted: true });
    await flush();
    assert.deepEqual(fixture.notices, []);
    if (stage === 'submitting') {
      complete();
      assert.equal((await submitted).result, 'success');
    }
    if (stage === 'receipt dismissed') {
      await fixture.advance(monday(10, 1));
      assert.deepEqual(fixture.schoolLearning.getSnapshot().rollcalls, []);
      assert.deepEqual(JSON.parse(fixture.files.get('learning')).rollcalls, []);
    }
    fixture.stop();
    await running;
  });
}

test('a starting Job shares the foreground activity read and a newer poll still wins the batch', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  const activities = Promise.withResolvers(), history = Promise.withResolvers();
  const read = fixture.read;
  fixture.read = () => activities.promise;
  fixture.readHistory = () => history.promise;
  const refreshing = fixture.schoolLearning.refresh();
  await flush();
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  assert.equal(fixture.calls.filter(([action]) => action === 'rollcalls').length, 1);
  activities.resolve(await read());
  await flush();
  assert.deepEqual(fixture.schoolLearning.getSnapshot().rollcalls.map(item => item.id), ['81']);
  assert.equal(fixture.notices.length, 1);
  fixture.read = async () => ({ rollcalls: [] });
  await fixture.advance(monday(10, 1));
  history.resolve({ rollcalls: [] });
  assert.equal(await refreshing, true);
  assert.deepEqual(fixture.schoolLearning.getSnapshot().rollcalls, []);
  assert.deepEqual(JSON.parse(fixture.files.get('learning')).rollcalls, []);
  assert.equal(await fixture.syncSchoolReminders(), true);
  assert.deepEqual(fixture.scheduled, [monday(9, 50)], 'opening the foreground must leave the active Job alone');
  assert.equal(await fixture.schoolLearning.refresh(), true);
  assert.equal(fixture.calls.filter(([action]) => action === 'rollcalls').length, 2);
  fixture.stop();
  await running;
  fixture.read = async () => ({ rollcalls: [{ id: 81, course_id: 1, is_number: true }] });
  assert.equal(await fixture.schoolLearning.refresh(), true);
  assert.deepEqual(fixture.schoolLearning.getSnapshot().rollcalls.map(item => item.id), ['81']);
});

test('an unchanged Job result still supersedes an older ordinary batch', async () => {
  const fixture = schoolFixture(), history = Promise.withResolvers();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  fixture.readHistory = () => history.promise;
  const refreshing = fixture.schoolLearning.refresh();
  await flush();
  assert.equal(fixture.calls.at(-1)[0], 'history');

  fixture.read = async () => ({ rollcalls: [] });
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  fixture.stop();
  await running;
  history.resolve({ rollcalls: [] });
  assert.equal(await refreshing, true);
  assert.deepEqual(fixture.schoolLearning.getSnapshot().rollcalls, []);
});

test('stopping a starting Job releases its shared wait while foreground keeps its batch result', async () => {
  for (const failed of [false, true]) {
    const fixture = schoolFixture();
    await fixture.schoolLearning.restore();
    await fixture.setSchoolReminders(true);
    await fixture.advance(monday(10));
    const previous = fixture.schoolLearning.getSnapshot();
    const saved = fixture.files.get('learning');
    const activities = Promise.withResolvers();
    const read = fixture.read;
    fixture.read = signal => signal ? Promise.resolve({ rollcalls: [] }) : activities.promise;
    const refreshing = fixture.schoolLearning.refresh();
    await flush();
    let stopped = false;
    const running = fixture.runSchoolReminderJob('job-1').then(() => { stopped = true; });
    await flush();
    fixture.stop();
    await flush();
    assert.equal(stopped, true);
    assert.equal(fixture.schoolLearning.getSnapshot().refreshing, true);
    assert.equal(fixture.calls.filter(([action]) => action === 'rollcalls').length, 1);
    if (failed) activities.reject(Error('NETWORK'));
    else activities.resolve(await read());
    assert.equal(await refreshing, !failed);
    await running;
    assert.deepEqual(fixture.notices, []);
    const snapshot = fixture.schoolLearning.getSnapshot();
    if (failed) {
      assert.deepEqual(snapshot.todos, previous.todos);
      assert.strictEqual(snapshot.rollcalls, previous.rollcalls);
      assert.equal(fixture.files.get('learning'), saved);
    } else assert.equal(snapshot.rollcalls[0].id, '81');
  }
});

for (const [code, message] of [
  ['AUTH_REQUIRED', /畅课登录失效/],
  ['AUTH_FAILED', /统一认证失败/],
]) {
  test('reminder renewal failure ' + code + ' stops polling and schedules the next lesson', async () => {
    const fixture = schoolFixture(new Map(), 41, [lesson('first', '10:00', '10:50'), lesson('later', '14:00', '15:00')]);
    await fixture.schoolLearning.restore();
    await fixture.setSchoolReminders(true);
    assert.deepEqual(fixture.scheduled, [monday(9, 50)]);
    await fixture.advance(fixture.scheduled[0]);
    const read = fixture.read, before = fixture.schoolLearning.getSnapshot();
    fixture.read = async () => { throw Object.assign(Error('renewal failed'), { code, system: 'lnt' }); };
    const first = fixture.runSchoolReminderJob('job-1');
    await flush();
    assert.deepEqual(fixture.finished, [['job-1', monday(13, 50)]]);
    await first;
    const [[, nextAt]] = fixture.finished;

    const failed = fixture.schoolLearning.getSnapshot();
    assert.equal(failed.authenticated, true);
    assert.match(failed.message, message);
    assert.strictEqual(failed.account, before.account);
    assert.strictEqual(failed.schedule, before.schedule);
    assert.strictEqual(failed.rollcalls, before.rollcalls);
    assert.equal(failed.rollcallsAt, before.rollcallsAt);
    assert.deepEqual(fixture.notices, []);

    fixture.read = read;
    await fixture.advance(monday(10));
    await fixture.advance(monday(11));
    assert.equal(fixture.calls.length, 1);
    assert.deepEqual(fixture.scheduled, [monday(9, 50)]);
    await fixture.advance(nextAt);
    const next = fixture.startJob('job-2');
    try {
      await flush();
      assert.deepEqual(fixture.calls.map(([action, owner, signal]) => [action, owner.lntId, signal instanceof AbortSignal]),
        [['rollcalls', 41, true], ['rollcalls', 41, true]]);
      assert.equal(fixture.schoolLearning.getSnapshot().message, null);
      assert.deepEqual(fixture.notices, ['school-attendance:41:81']);
      await fixture.advance(monday(15, 10));
      await next;
      assert.deepEqual(fixture.finished, [['job-1', nextAt], ['job-2', null]]);
    } finally { fixture.stop(); await next; }
  });
}

for (const action of ['switching accounts', 'disabling reminders']) {
  test('a failing attendance Job does not schedule the next lesson after ' + action, async () => {
    const fixture = schoolFixture(new Map(), 41, [lesson('first', '10:00', '10:50'), lesson('later', '14:00', '15:00')]);
    if (action === 'switching accounts') {
      const target = await schoolFixture(new Map(), 42).loadLearning();
      const loadLearning = fixture.loadLearning;
      const accounts = [fixture.account, target.account];
      fixture.loadLearning = async () => ({ ...await loadLearning(), accounts });
      fixture.selectAccount = async () => ({ ...target, accounts, settings: (await fixture.loadLearning()).settings });
    }
    await fixture.schoolLearning.restore();
    await fixture.setSchoolReminders(true);
    await fixture.advance(fixture.scheduled[0]);

    const reading = Promise.withResolvers();
    const read = fixture.read;
    fixture.read = signal => signal ? reading.promise : read();
    const running = fixture.runSchoolReminderJob('job-1');
    await flush();
    assert.equal(fixture.calls[0][1].lntId, 41);

    if (action === 'switching accounts') {
      assert.equal(await fixture.schoolLearning.selectAccount(42), true);
      assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 42);
    } else {
      // The setting has been stored, before the native cancellation is sent.
      assert.equal(await fixture.schoolLearning.setSettings({ reminders: false }), true);
    }
    reading.reject(Object.assign(Error('renewal failed'), { code: 'AUTH_REQUIRED', system: 'lnt' }));
    await running;
    assert.deepEqual(fixture.finished, [['job-1', null]]);
    assert.deepEqual(fixture.notices, []);
  });
}

test('history and a live receipt preserve an empty Job result when saving', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  let finishReceipt, finishHistory;
  fixture.answerNumber = () => new Promise(resolve => { finishReceipt = resolve; });
  fixture.readHistory = () => new Promise(resolve => { finishHistory = resolve; });
  const submitted = fixture.schoolLearning.submitNumber('81', '0206');
  const history = fixture.schoolLearning.refreshHistory();
  fixture.read = async () => ({ rollcalls: [] });
  await fixture.advance(monday(10, 1));
  assert.deepEqual(fixture.schoolLearning.getSnapshot().rollcalls, []);
  finishHistory({ rollcalls: [] });
  assert.equal(await history, true);
  finishReceipt({ result: 'success', message: '签到成功' });
  assert.equal((await submitted).result, 'success');
  assert.deepEqual(fixture.schoolLearning.getSnapshot().pendingAttendance, { '81': 'success' });
  fixture.schoolLearning.attendanceDismissed({ openIds: [] });
  await flush();
  const restarted = schoolFixture(fixture.files);
  await restarted.schoolLearning.restore();
  assert.deepEqual(restarted.schoolLearning.getSnapshot().rollcalls, []);
  assert.deepEqual(restarted.schoolLearning.getSnapshot().attendance, { '81': 'success', '83': 'success' });
  fixture.stop();
  await running;
});

test('the persisted enabled Job reads only pending LNT activities and dedupes after process restart', async () => {
  const foreground = schoolFixture();
  await foreground.schoolLearning.restore();
  assert.equal(await foreground.setSchoolReminders(true), true);
  assert.deepEqual(foreground.scheduled, [monday(9, 50)]);
  const headless = schoolFixture(foreground.files);
  await headless.advance(monday(10));
  const running = headless.runSchoolReminderJob('job-1');
  await flush();
  assert.equal(headless.calls.length, 1);
  assert.equal(headless.calls[0][0], 'rollcalls');
  assert.equal(headless.calls[0][1].lntId, 41);
  assert.equal(headless.notices.length, 1);
  assert.equal(headless.notices[0], 'school-attendance:41:81');
  assert.deepEqual(JSON.parse(headless.files.get('school-reminders-41.json')).sent, ['81']);
  headless.stop();
  await running;
  assert.deepEqual(headless.finished, []);
  const restarted = schoolFixture(foreground.files);
  await restarted.advance(monday(10, 2));
  const resumed = restarted.runSchoolReminderJob('job-1');
  await flush();
  assert.equal(restarted.notices.length, 0);
  await restarted.advance(monday(11));
  await resumed;
  assert.deepEqual(restarted.finished, [['job-1', null]]);
});

for (const result of ['success', 'ended', 'failed']) test(`an attendance notice follows the ${result} receipt`, async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  assert.equal(fixture.schoolLearning.getSnapshot().reminders, false);
  assert.equal(await fixture.setSchoolReminders(true), true);
  await fixture.advance(monday(10));
  const post = fixture.post;
  fixture.post = async (...args) => {
    assert.deepEqual(args.slice(1), ['school-attendance:41:81', monday(11), '81', 41, '学校课程', '数字签到']);
    if (!await post(...args)) return false;
    fixture.presented.push({ request: { identifier: args[1], content: { data: {
      source: 'school', rollcallId: args[3], accountId: args[4],
    } } } });
    return true;
  };
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  assert.deepEqual(fixture.notices, ['school-attendance:41:81']);
  fixture.answerNumber = async () => ({ result, message: '模拟回执' });
  assert.equal((await fixture.schoolLearning.submitNumber('81', '0206')).result, result);
  await flush();
  const expected = result === 'failed' ? [] : ['school-attendance:41:81'];
  assert.deepEqual(fixture.dismissed, expected, 'confirmed receipts clear the notice while its sheet is open');
  let scans = 0;
  const list = fixture.listPresented;
  fixture.listPresented = () => { scans++; return list(); };
  fixture.schoolLearning.attendanceDismissed({ openIds: [] });
  await fixture.advance(monday(10, 1));
  assert.deepEqual(fixture.dismissed, expected);
  if (result === 'ended') assert.equal(scans, 0, 'closing the sheet does not change the effective receipt');
  assert.equal(fixture.notices.length, 1);
  await fixture.advance(monday(11));
  await running;
  assert.deepEqual(fixture.dismissed, expected);
});

test('a pending activity is dismissed only after a successful poll confirms its disappearance', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  const identifier = 'school-attendance:41:81';
  assert.deepEqual(fixture.notices, [identifier]);
  fixture.presented.push({ request: { identifier, content: { data: { source: 'school', accountId: 41, rollcallId: '81' } } } });
  fixture.read = async () => { throw Error('synthetic read failure'); };
  await fixture.advance(monday(10, 1));
  assert.deepEqual(fixture.dismissed, [], 'a failed read preserves the activity and its notification');
  fixture.read = async () => ({ rollcalls: [] });
  const dismiss = fixture.dismissNotice;
  fixture.dismissNotice = async () => { throw Error('synthetic dismissal failure'); };
  await fixture.advance(monday(10, 3));
  assert.deepEqual(fixture.dismissed, [], 'system dismissal failure remains retryable');
  fixture.dismissNotice = dismiss;
  await fixture.advance(monday(10, 5));
  assert.deepEqual(fixture.dismissed, [], 'an unchanged poll does not rescan notifications');
  fixture.stop();
  await running;
  assert.equal(await fixture.schoolLearning.refresh(), true);
  await flush();
  assert.deepEqual(fixture.dismissed, [identifier], 'an accepted ordinary activity list can dismiss the notice');
  assert.deepEqual(fixture.schoolLearning.getSnapshot().rollcalls, []);
  assert.equal(fixture.notices.length, 1);
});

test('ordinary refresh dismisses a notice only after committing its activity result', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.schoolLearning.refreshPendingRollcalls(fixture.account, new AbortController().signal, () => true);
  const identifier = 'school-attendance:41:81';
  fixture.presented.push({ request: { identifier, content: { data: { source: 'school', accountId: 41, rollcallId: '81' } } } });
  fixture.read = async () => ({ rollcalls: [] });
  let finishTerm;
  fixture.readTerms = () => new Promise(resolve => { finishTerm = resolve; });
  const ordinary = fixture.schoolLearning.refresh();
  await flush();
  assert.equal(typeof finishTerm, 'function');
  assert.equal(fixture.schoolLearning.getSnapshot().refreshing, true);
  assert.equal(fixture.calls.filter(([action]) => action === 'rollcalls').length, 2);
  assert.deepEqual(fixture.dismissed, [], 'the notice stays until the batch publishes');
  finishTerm({ semesters: [{ id: 1, name: '本学期', is_active: true }] });
  await ordinary;
  await flush();
  assert.deepEqual(fixture.dismissed, [identifier]);
});

test('a Job reads its delivery ledger once and saves each posted activity before the next', async () => {
  const fixture = schoolFixture(), reminderFile = 'school-reminders-41.json';
  fixture.files.set(reminderFile, JSON.stringify({ accountId: 41, sent: [] }));
  const activities = async () => ({ rollcalls: [81, 84, 85].map(rollcall_id => ({ rollcall_id, course_id: 1 })) });
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  let reads = 0;
  fixture.read = activities;
  const readFile = fixture.readFile, post = fixture.post;
  fixture.readFile = uri => { if (uri === reminderFile) reads++; return readFile(uri); };
  const sentBeforePost = [];
  fixture.post = async (...args) => {
    sentBeforePost.push(JSON.parse(fixture.files.get(reminderFile) ?? '{"sent":[]}').sent);
    if (args[3] === '85') throw Error('UNAVAILABLE');
    return post(...args);
  };
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  fixture.stop();
  await running;
  assert.equal(reads, 1);
  assert.deepEqual(sentBeforePost, [[], ['81'], ['81', '84']]);
  assert.deepEqual(JSON.parse(fixture.files.get(reminderFile)).sent, ['81', '84']);

  const restarted = schoolFixture(fixture.files);
  restarted.read = activities;
  await restarted.advance(monday(10, 1));
  const resumed = restarted.runSchoolReminderJob('job-1');
  await flush();
  restarted.stop();
  await resumed;
  assert.deepEqual(restarted.notices, ['school-attendance:41:85']);
  assert.deepEqual(JSON.parse(fixture.files.get(reminderFile)).sent, ['81', '84', '85']);
});

test('a timetable change can replace the Job between notices in the same poll', async () => {
  const fixture = schoolFixture(), firstPosted = Promise.withResolvers();
  await fixture.schoolLearning.restore();
  await fixture.schoolLearning.setSettings({ refreshSchedule: true });
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  fixture.read = async () => ({ rollcalls: [81, 84].map(rollcall_id => ({ rollcall_id, course_id: 1 })) });
  const post = fixture.post;
  fixture.post = async (...args) => {
    const posted = await post(...args);
    if (args[3] === '81') await firstPosted.promise;
    return posted;
  };
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  assert.deepEqual(fixture.notices, ['school-attendance:41:81']);

  fixture.scheduleRows = [lesson('course', '14:00', '14:50')];
  assert.equal(await fixture.schoolLearning.refresh(), true);
  const rescheduling = fixture.syncSchoolReminders();
  firstPosted.resolve();
  assert.equal(await rescheduling, true);
  await running;
  assert.deepEqual(fixture.scheduled, [monday(9, 50), monday(13, 50)]);
  assert.deepEqual(fixture.notices, ['school-attendance:41:81']);
  assert.deepEqual(JSON.parse(fixture.files.get('school-reminders-41.json')).sent, ['81']);
});

test('an unacknowledged notice retries with the same identifier after restart', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  const post = fixture.post;
  fixture.post = async (...args) => {
    assert.equal(await post(...args), true);
    return new Promise(() => {});
  };
  void fixture.runSchoolReminderJob('job-1');
  await flush();
  assert.equal(fixture.notices.length, 1);
  const [identifier] = fixture.notices;
  const restarted = schoolFixture(new Map(fixture.files));
  await restarted.advance(monday(10, 1));
  const running = restarted.runSchoolReminderJob('job-1');
  await flush();
  restarted.stop();
  await running;
  assert.deepEqual(restarted.notices, [identifier]);
});

test('failed notification dispatch retries the same identifier within its window', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  assert.equal(await fixture.setSchoolReminders(true), true);
  const reminderSettings = fixture.files.get('school-reminders-41.json');
  const move = fixture.moveFile;
  let savedNotices = 0;
  fixture.moveFile = options => { savedNotices++; return move(options); };
  const post = fixture.post;
  const attempts = [];
  fixture.post = async (...args) => {
    const [, identifier] = args;
    attempts.push(identifier);
    if (attempts.length === 1) throw Error('UNAVAILABLE');
    return post(...args);
  };
  await fixture.advance(monday(10));
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  assert.equal(attempts.length, 1);
  assert.equal(fixture.notices.length, 0);
  assert.equal(fixture.files.get('school-reminders-41.json'), reminderSettings);
  assert.equal(savedNotices, 0);
  assert.deepEqual(fixture.dismissed, []);
  await fixture.advance(monday(10, 1));
  assert.equal(fixture.calls.length, 1);
  const published = fixture.schoolLearning.getSnapshot();
  await fixture.advance(monday(10, 2));
  assert.equal(fixture.notices.length, 1);
  assert.deepEqual(attempts, [fixture.notices[0], fixture.notices[0]]);
  assert.equal(savedNotices, 1);
  assert.strictEqual(fixture.schoolLearning.getSnapshot(), published);
  fixture.stop();
  await running;
});

test('Job preflight leaves transient permission and storage errors to native retry', async () => {
  const foreground = schoolFixture();
  await foreground.schoolLearning.restore();
  await foreground.setSchoolReminders(true);
  foreground.files.set('school-reminders-41.json', JSON.stringify({ accountId: 41, sent: [] }));
  for (const failure of ['getPermissions', 'readFile']) {
    const headless = schoolFixture(foreground.files);
    await headless.advance(monday(10));
    headless[failure] = () => { throw Error('TEMPORARILY_UNAVAILABLE'); };
    await headless.runSchoolReminderJob('job-1');
    assert.deepEqual(headless.calls, []);
    assert.deepEqual(headless.finished, [], failure);
    assert.ok(headless.runtimeRecords.some(([operation, result]) => operation === 'background-job-work' && result === 'failed'));
  }
  const corrupt = schoolFixture(new Map(foreground.files));
  corrupt.files.set('school-reminders-41.json', JSON.stringify({ private: 'private-data' }));
  await corrupt.runSchoolReminderJob('job-1');
  assert.ok(corrupt.runtimeRecords.some(([operation, result, , , code]) => operation === 'background-job-work' && result === 'failed' && code === 'REMINDER_STORAGE'));
  assert.doesNotMatch(JSON.stringify(corrupt.runtimeRecords), /private-data/);
  const denied = schoolFixture(foreground.files);
  denied.permission = false;
  await denied.runSchoolReminderJob('job-1');
  assert.deepEqual(denied.finished, [['job-1', null]]);
});

test('a failed learning load leaves the Job retryable in the same process', async () => {
  const foreground = schoolFixture();
  await foreground.schoolLearning.restore();
  await foreground.setSchoolReminders(true);
  const headless = schoolFixture(foreground.files);
  await headless.advance(monday(10));
  const loadLearning = headless.loadLearning;
  let loads = 0;
  headless.loadLearning = async () => {
    if (++loads === 1) throw Error('TEMPORARILY_UNAVAILABLE');
    return loadLearning();
  };
  const failed = headless.runSchoolReminderJob('job-1');
  await failed;
  assert.equal(loads, 1);
  assert.equal(headless.schoolLearning.getSnapshot().ready, true);
  assert.match(headless.schoolLearning.getSnapshot().message, /读取失败/);
  assert.deepEqual(headless.calls, []);
  assert.deepEqual(headless.finished, []);
  assert.ok(headless.runtimeRecords.some(([operation, result, , , code]) => operation === 'background-job-work' && result === 'failed' && code === 'LEARNING_RESTORE'));
  const retry = headless.runSchoolReminderJob('job-1');
  await flush();
  assert.equal(loads, 2);
  assert.equal(headless.schoolLearning.getSnapshot().message, null);
  assert.equal(headless.notices.length, 1);
  await headless.advance(monday(11));
  await retry;
  assert.deepEqual(headless.finished, [['job-1', null]]);
  const signedOut = schoolFixture();
  signedOut.loadLearning = async () => ({ learning: null, account: null });
  await signedOut.runSchoolReminderJob('job-1');
  assert.deepEqual(signedOut.finished, [['job-1', null]]);
});

test('the window deadline aborts a slow query and schedules the next lesson', async () => {
  const fixture = schoolFixture(new Map(), 41, [lesson('first', '10:00', '10:50'), lesson('later', '14:00', '15:00')]);
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10, 58));
  fixture.read = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('ABORT')), { once: true }));
  const running = fixture.runSchoolReminderJob('job-1');
  assert.equal(fixture.runSchoolReminderJob('job-1'), running);
  await flush();
  await fixture.advance(monday(10, 59));
  assert.equal(fixture.calls.length, 1);
  await fixture.advance(monday(11));
  await running;
  assert.equal(fixture.calls[0][2].aborted, true);
  assert.equal(fixture.notices.length, 0);
  assert.deepEqual(fixture.finished, [['job-1', monday(13, 50)]]);
});

test('a timetable refresh replaces the Job only if the current window changes', async () => {
  for (const changed of [false, true]) {
    const fixture = schoolFixture(new Map(), 41, [lesson('first', '10:00', '10:50'), lesson('later', '14:00', '15:00')]);
    await fixture.schoolLearning.restore();
    await fixture.schoolLearning.setSettings({ refreshSchedule: true });
    await fixture.setSchoolReminders(true);
    await fixture.advance(monday(10));
    const running = fixture.runSchoolReminderJob('job-1');
    await flush();
    fixture.scheduleRows = [lesson('first', '10:00', changed ? '10:40' : '10:50'), lesson('later', '15:00', '16:00')];
    assert.equal(await fixture.schoolLearning.refresh(), true);
    assert.equal(await fixture.syncSchoolReminders(), true);
    assert.deepEqual(fixture.scheduled, changed ? [monday(9, 50), monday(10)] : [monday(9, 50)]);
    assert.equal(fixture.calls.filter(([action]) => action === 'rollcalls').length, 1);
    if (!changed) await fixture.advance(monday(11));
    await running;
    assert.deepEqual(fixture.finished, changed ? [] : [['job-1', monday(14, 50)]]);
  }
});

test('disabling aborts a running query and cancels the native Job once', async () => {
  const fixture = schoolFixture();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  const response = Promise.withResolvers();
  fixture.read = () => response.promise;
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  try {
    assert.equal(await fixture.setSchoolReminders(false), true);
    assert.equal(fixture.calls[0][2].aborted, true);
    assert.deepEqual(fixture.cancellations, ['job-1']);
  } finally {
    response.resolve({ rollcalls: [] });
    fixture.stop();
    await running;
  }
});

test('disabling waits out an in-flight native schedule and leaves no Job', async () => {
  const fixture = schoolFixture(), enteredSchedule = Promise.withResolvers(), release = Promise.withResolvers();
  let pendingAt;
  fixture.scheduleJob = async at => {
    enteredSchedule.resolve();
    await release.promise;
    pendingAt = at;
  };
  fixture.cancelJob = async () => { pendingAt = undefined; };
  const enabling = fixture.setSchoolReminders(true);
  await enteredSchedule.promise;
  const disabling = fixture.setSchoolReminders(false);
  await flush();
  assert.equal(fixture.schoolLearning.getSnapshot().reminders, false);
  assert.deepEqual(fixture.cancellations, []);
  release.resolve();
  assert.deepEqual(await Promise.all([enabling, disabling]), [true, true]);
  assert.deepEqual(fixture.cancellations, ['job-1']);
  assert.equal(pendingAt, undefined);
});

for (const fails of [false, true]) {
  test(`rapid re-enable keeps the new Job when in-flight cancellation ${fails ? 'fails' : 'succeeds'}`, async () => {
    const fixture = schoolFixture(), cancelling = Promise.withResolvers(), release = Promise.withResolvers();
    let pendingAt;
    const operations = [];
    fixture.scheduleJob = async at => { operations.push('schedule'); pendingAt = at; };
    fixture.cancelJob = async () => {
      cancelling.resolve();
      await release.promise;
      operations.push('cancel');
      if (fails) throw Error('JOB_CANCEL');
      pendingAt = undefined;
    };
    await fixture.setSchoolReminders(true);
    const disabling = fixture.setSchoolReminders(false);
    const cancelled = fails ? assert.rejects(disabling, /JOB_CANCEL/) : disabling;
    await cancelling.promise;
    const enabling = fixture.setSchoolReminders(true);
    await flush();
    assert.equal(fixture.schoolLearning.getSnapshot().reminders, true);
    assert.deepEqual(operations, ['schedule']);
    release.resolve();
    await cancelled;
    assert.equal(await enabling, true);
    assert.deepEqual(operations, ['schedule', 'cancel', 'schedule']);
    assert.equal(pendingAt, monday(9, 50));
    assert.equal(fixture.cancellations.length, 1);
    assert.equal(fixture.runtimeRecords.some(([action, result]) => action === 'background-job-work' && result === 'failed'), fails);
  });
}

test('permission refusal prevents jobs and disabling stops an in-flight read and survives restart', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  fixture.permission = false;
  assert.equal(await fixture.setSchoolReminders(true), null);
  assert.deepEqual(fixture.scheduled, []);
  fixture.permission = true;
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  let respond;
  fixture.read = () => new Promise(resolve => { respond = resolve; });
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  fixture.presented.push({ request: { identifier: 'school-attendance:41:81', content: { data: { source: 'school', accountId: 41, rollcallId: '81' } } } });
  assert.equal(await fixture.setSchoolReminders(false), true);
  assert.equal(fixture.calls[0][2].aborted, true);
  assert.deepEqual(fixture.dismissed, [], 'disabling keeps a displayed pending attendance reminder');
  respond({ rollcalls: [{ id: 81, course_id: 1 }] });
  await running;
  assert.deepEqual(fixture.notices, []);
  assert.deepEqual(fixture.finished, []);
  const restarted = schoolFixture(fixture.files);
  await restarted.advance(monday(10, 1));
  await restarted.runSchoolReminderJob('job-1');
  assert.deepEqual(restarted.calls, []);
  assert.deepEqual(restarted.finished, [['job-1', null]]);
});

test('attendance scheduling does not reconcile presented notifications', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  const notice = (identifier, data) => ({ request: { identifier, content: { data } } });
  fixture.presented.push(
    notice('school-attendance:41:unknown', { source: 'school', rollcallId: 'unknown' }),
    notice('school-attendance:41:mismatch', { source: 'school', accountId: 42, rollcallId: 'unrelated' }),
    notice('school-attendance:42:81', { source: 'school', accountId: 42, rollcallId: '81' }),
    notice('school-attendance:41:81', { source: 'school', accountId: 41, rollcallId: '81' }),
    notice('other:42:81', { source: 'other', accountId: 42 }),
  );
  fixture.files.set('school-reminders-41.json', JSON.stringify({ accountId: 41, sent: ['81'] }));
  const settings = fixture.files.get('settings');
  await fixture.syncSchoolReminders();
  assert.deepEqual(fixture.dismissed, []);
  assert.equal(fixture.files.has('school-reminders-41.json'), true);
  assert.equal(fixture.files.get('settings'), settings);
  await fixture.syncSchoolReminders();
  assert.deepEqual(fixture.dismissed, []);
});

test('unreadable account metadata preserves attendance notifications until ownership is restored', async () => {
  const fixture = schoolFixture();
  fixture.presented.push({ request: { identifier: 'school-attendance:41:81', content: { data: { source: 'school', accountId: 41, rollcallId: '81' } } } });
  const loadLearning = fixture.loadLearning;
  fixture.loadLearning = async () => { throw Error('CACHE_STORAGE'); };
  assert.equal(await fixture.schoolLearning.restore(), false);
  assert.equal(fixture.schoolLearning.getSnapshot().metadataRestoreFailed, true);
  await fixture.syncSchoolReminders();
  assert.deepEqual(fixture.dismissed, []);
  fixture.loadLearning = loadLearning;
  assert.equal(await fixture.schoolLearning.restore(), true);
  await fixture.syncSchoolReminders();
  assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 41);
  assert.deepEqual(fixture.dismissed, []);
});

test('a failed disable write leaves the running Job and enabled setting intact', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  let respond;
  fixture.read = () => new Promise(resolve => { respond = resolve; });
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  fixture.saveSettings = async () => { throw Error('DISK'); };
  assert.equal(await fixture.setSchoolReminders(false), false);
  assert.equal(fixture.schoolLearning.getSnapshot().reminders, true);
  assert.equal(fixture.isCurrent('job-1'), true);
  assert.equal(fixture.calls[0][2].aborted, false);
  fixture.stop();
  respond({ rollcalls: [] });
  await running;
});

test('a scheduling failure is returned to the toggle and the saved preference survives', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  fixture.scheduleFailure = true;
  await assert.rejects(fixture.setSchoolReminders(true), /JOB_SCHEDULE/);
  assert.deepEqual(fixture.runtimeRecords, [['background-job-work', 'failed', null, null, null]]);
  assert.equal(fixture.schoolLearning.getSnapshot().reminders, true);
  assert.equal(JSON.parse(fixture.files.get('settings')).reminders, true);
  assert.deepEqual(fixture.scheduled, []);
  fixture.scheduleFailure = false;
  assert.equal(await fixture.syncSchoolReminders(), true);
  assert.deepEqual(fixture.scheduled, [monday(9, 50)]);
});

test('switching accounts dismisses old attendance notices even when scheduling fails', async () => {
  const fixture = schoolFixture();
  const target = await schoolFixture(new Map(), 42).loadLearning();
  const loadLearning = fixture.loadLearning;
  const accounts = [fixture.account, target.account];
  fixture.loadLearning = async () => ({ ...await loadLearning(), accounts });
  fixture.selectAccount = async id => {
    assert.equal(id, 42);
    return { ...target, accounts, settings: (await fixture.loadLearning()).settings };
  };
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  for (const accountId of [41, 42]) fixture.presented.push({ request: {
    identifier: `school-attendance:${accountId}:81`, content: { data: { source: 'school', accountId, rollcallId: '81' } },
  } });
  assert.equal(await fixture.schoolLearning.selectAccount(42), true);
  assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 42);
  assert.deepEqual(fixture.dismissed, ['school-attendance:41:81']);
  fixture.scheduleFailure = true;
  await assert.rejects(fixture.syncSchoolReminders(), /JOB_SCHEDULE/);
  assert.deepEqual(fixture.dismissed, ['school-attendance:41:81']);
  assert.deepEqual(fixture.runtimeRecords, [['background-job-work', 'failed', null, null, null]]);
  fixture.scheduleFailure = false;
  assert.equal(await fixture.syncSchoolReminders(), true);
  assert.deepEqual(fixture.dismissed, ['school-attendance:41:81']);
  assert.deepEqual(fixture.scheduled, [monday(9, 50), monday(9, 50)]);
});

for (const restoreFails of [false, true]) {
  test(`staging a new account protects the saved account notice when restoration ${restoreFails ? 'fails' : 'succeeds'}`, async () => {
    const fixture = schoolFixture();
    await fixture.schoolLearning.restore();
    await fixture.setSchoolReminders(true);
    const original = await fixture.loadLearning();
    const target = { ...fixture.account, lntId: 42, studentNumber: loginCredentials.username };
    fixture.presented.push({ request: {
      identifier: 'school-attendance:41:81', content: { data: { source: 'school', accountId: 41, rollcallId: '81' } },
    } });
    fixture.openSession = async (system, credentials) => {
      assert.deepEqual(credentials, loginCredentials);
      return loginSessions[system];
    };
    fixture.bindSessions = async (credentials, sessions) => {
      assert.deepEqual(credentials, loginCredentials);
      assert.deepEqual(sessions, loginSessions);
      return { learning: null, account: target, accounts: original.accounts, settings: original.settings };
    };
    let discarded = false;
    fixture.discardLogin = async () => {
      discarded = true;
      if (restoreFails) throw Error('CACHE_STORAGE');
      return original;
    };
    const loadLearning = fixture.loadLearning;
    const reading = Promise.withResolvers(), saving = Promise.withResolvers();
    let readingActivities = false, attemptedAccount;
    fixture.read = async () => {
      readingActivities = true;
      return reading.promise;
    };
    fixture.saveLearning = async value => {
      attemptedAccount = value.account;
      await saving.promise;
      throw Error('CACHE_STORAGE');
    };
    const login = fixture.schoolLearning.login(loginCredentials);
    try {
      await flush();
      assert.equal(readingActivities, true);
      assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 41);
      assert.equal(attemptedAccount, undefined);
      await fixture.syncSchoolReminders();
      assert.deepEqual(fixture.dismissed, []);
      reading.resolve({ rollcalls: [] });
      await flush();
      assert.deepEqual(attemptedAccount, target);
      assert.equal(fixture.schoolLearning.getSnapshot().loggingIn, true);
      assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 41);
      assert.equal((await loadLearning()).selected.lntId, 41);
      await fixture.syncSchoolReminders();
      assert.deepEqual(fixture.dismissed, []);
      if (restoreFails) fixture.loadLearning = async () => { throw Error('CACHE_STORAGE'); };
    } finally {
      reading.resolve({ rollcalls: [] });
      saving.resolve();
      await login;
    }
    assert.equal(await login, false);
    assert.equal(discarded, true);
    assert.equal((await loadLearning()).selected.lntId, 41);
    assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 41);
    assert.deepEqual(fixture.dismissed, []);
    await fixture.syncSchoolReminders();
    assert.deepEqual(fixture.dismissed, []);
    if (restoreFails) {
      assert.equal(fixture.schoolLearning.getSnapshot().reminderCleanupFailed, true);
      fixture.loadLearning = loadLearning;
      assert.equal(await fixture.schoolLearning.logout(), true);
      assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 41);
      assert.equal(fixture.schoolLearning.getSnapshot().reminderCleanupFailed, false);
    }
  });
}

test('a failed immediate Job cancellation is logged and leaves reminder data for the account commit', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  fixture.cancelFailure = true;
  const saved = 'school-reminders-41.json';
  fixture.files.set(saved, JSON.stringify({ accountId: 41, sent: [] }));
  await fixture.stopSchoolReminders(41);
  assert.equal(fixture.files.has(saved), true);
  assert.deepEqual(fixture.runtimeRecords, [['background-job-work', 'failed', null, null, null]]);
});

test('failed account removal preserves delivered attendance until removal commits', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  const delivered = 'school-attendance:41:81', saved = 'school-reminders-41.json';
  fixture.presented.push({ request: { identifier: delivered, content: { data: { source: 'school', accountId: 41, rollcallId: '81' } } } });
  fixture.files.set(saved, JSON.stringify({ accountId: 41, sent: ['81'] }));
  const removeAccount = fixture.removeAccount;
  fixture.removeAccount = async () => {
    assert.equal(fixture.isCurrent('job-1'), false);
    throw Error('CACHE_STORAGE');
  };
  assert.equal(await fixture.schoolLearning.logout(), false);
  assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 41);
  assert.equal(fixture.files.has(saved), true);
  await fixture.syncSchoolReminders();
  assert.deepEqual(fixture.dismissed, []);
  assert.deepEqual(fixture.presented.map(item => item.request.identifier), [delivered]);
  fixture.removeAccount = removeAccount;
  assert.equal(await fixture.schoolLearning.logout(), true);
  await fixture.syncSchoolReminders();
  assert.deepEqual(fixture.dismissed, [delivered]);
  assert.equal(fixture.files.has(saved), false);
});

test('an acknowledged native delivery survives failed account removal and is deduplicated', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  await fixture.advance(monday(10));
  const post = fixture.post;
  let acknowledge;
  fixture.post = async (...args) => {
    const delivered = await post(...args);
    assert.equal(delivered, true);
    fixture.presented.push({ request: { identifier: args[1], content: { data: { source: 'school', accountId: 41, rollcallId: '81' } } } });
    return new Promise(resolve => { acknowledge = () => resolve(delivered); });
  };
  const running = fixture.runSchoolReminderJob('job-1');
  await flush();
  assert.equal(typeof acknowledge, 'function');
  assert.deepEqual(fixture.notices, ['school-attendance:41:81']);
  fixture.removeAccount = async () => { throw Error('CACHE_STORAGE'); };
  const logout = fixture.schoolLearning.logout();
  await flush();
  acknowledge();
  assert.equal(await logout, false);
  await running;
  await fixture.syncSchoolReminders();
  assert.deepEqual(fixture.dismissed, []);
  assert.deepEqual(JSON.parse(fixture.files.get('school-reminders-41.json')).sent, ['81']);
  assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 41);
});

test('account removal can retry failed reminder deletion after committing the account', async () => {
  const fixture = schoolFixture();
  await fixture.schoolLearning.restore();
  await fixture.setSchoolReminders(true);
  const saved = 'school-reminders-41.json';
  fixture.files.set(saved, JSON.stringify({ accountId: 41, sent: [] }));
  fixture.files.set(saved.replace(/\.json$/, '.tmp'), fixture.files.get(saved));
  const remove = fixture.deleteFile;
  fixture.deleteFile = () => { throw Error('TEMPORARILY_UNAVAILABLE'); };
  assert.equal(await fixture.schoolLearning.logout(), false);
  assert.equal(fixture.schoolLearning.getSnapshot().account, null);
  assert.equal(fixture.schoolLearning.getSnapshot().authenticated, false);
  assert.equal(fixture.schoolLearning.getSnapshot().reminderCleanupFailed, true);
  assert.equal(fixture.files.has('removed'), true);
  fixture.deleteFile = remove;
  assert.equal(await fixture.schoolLearning.logout(), true);
  assert.equal(fixture.schoolLearning.getSnapshot().account, null);
  assert.equal(fixture.files.has(saved), false);
  assert.equal(JSON.parse(fixture.files.get('settings')).reminders, true);
});

for (const [action, stop] of [
  ['system stop', fixture => fixture.stop()],
  ['disable', fixture => fixture.setSchoolReminders(false)],
  ['logout', fixture => fixture.schoolLearning.logout()],
  ['window expiry', fixture => fixture.advance(monday(11))],
]) {
  test(`${action} drops a queued native post without marking it delivered`, async () => {
    const fixture = schoolFixture();
    await fixture.schoolLearning.restore();
    await fixture.setSchoolReminders(true);
    await fixture.advance(monday(10));
    let deliver, identifier, stopped = false;
    const post = fixture.post;
    fixture.post = (...args) => new Promise(resolve => {
      const [token, id, endAt] = args;
      assert.equal(token, 'job-1');
      assert.equal(endAt, monday(11));
      identifier = id;
      deliver = async () => resolve(await post(...args));
    });
    const running = fixture.runSchoolReminderJob('job-1').then(() => { stopped = true; });
    await flush();
    assert.ok(deliver);
    assert.equal(fixture.files.has('school-reminders-41.json'), false);
    const cancellation = stop(fixture);
    await flush();
    const wasCurrent = fixture.isCurrent('job-1'), hadStopped = stopped;
    await deliver();
    await cancellation;
    await running;
    await flush();
    assert.equal(wasCurrent, action === 'window expiry');
    assert.equal(hadStopped, true, 'headless task returns while the native post is pending');
    assert.deepEqual(fixture.notices, []);
    assert.deepEqual(fixture.dismissed, []);
    assert.deepEqual(fixture.finished, action === 'window expiry' ? [['job-1', null]] : []);
    if (action !== 'logout') assert.equal(fixture.files.has('school-reminders-41.json'), false);
    if (action === 'window expiry') return;
    const restarted = schoolFixture(fixture.files);
    await restarted.advance(monday(10, 1));
    const retry = restarted.runSchoolReminderJob('job-1');
    await flush();
    restarted.stop();
    await retry;
    assert.deepEqual(restarted.notices, action === 'system stop' ? [identifier] : []);
  });
}

test('cold and warm taps wait for readiness and accept only the current account identity', async () => {
  const makeResponse = (identifier, data, date = monday(10), actionIdentifier = 'default') =>
    ({ actionIdentifier, notification: { date, request: { identifier, content: { data } } } });
  const cold = makeResponse('cold', { source: 'school', rollcallId: '81', accountId: 41 });
  let last = cold, listener, cleanup, cleared = 0, removed = 0, ready = false, key;
  const routes = [], dismissed = [];
  const api = { DEFAULT_ACTION_IDENTIFIER: 'default',
    dismissNotificationAsync: async identifier => { dismissed.push(identifier); },
    addNotificationResponseReceivedListener(callback) { listener = callback; return { remove() { removed++; } }; },
    getLastNotificationResponse: () => last,
    clearLastNotificationResponse: () => { last = null; cleared++; },
  };
  const bridge = load('../src/notification-bridge.tsx', {
    react: { useEffect: effect => { cleanup = effect(); } }, 'react-native': { Platform: { OS: 'android' } },
    'expo-router': { router: { push: route => routes.push(route) }, useRootNavigationState: () => ({ key }) },
    'expo-notifications': api, './learning-context': { useLearning: () => ({ data: { ready } }) },
    './school-reminder-device': { schoolLearning: { getSnapshot: () => ({ authenticated: true, account: { lntId: 41 } }) } },
  });
  bridge.NotificationBridge(); await flush();
  assert.equal(listener, undefined);
  key = 'root';
  bridge.NotificationBridge(); await flush();
  assert.equal(listener, undefined);
  ready = true;
  bridge.NotificationBridge(); await flush();
  listener(structuredClone(cold)); await flush();
  assert.deepEqual(routes.map(route => route.params.id), ['81']);
  assert.equal(cleared, 1);
  listener(last = makeResponse('foreign', { source: 'other', rollcallId: '82' })); await flush();
  listener(last = makeResponse('legacy', { source: 'school' })); await flush();
  listener(last = makeResponse('old-account', { source: 'school', rollcallId: '82', accountId: 42 }));
  const data = { source: 'school', rollcallId: '99', accountId: 41 };
  const original = makeResponse('ended', data);
  const reposted = makeResponse('ended', data, monday(10, 1));
  last = reposted;
  listener(original);
  const afterOriginal = last;
  listener(reposted);
  listener(structuredClone(reposted));
  assert.deepEqual(routes.map(route => [route.pathname, route.params.id]), [['/attendance', '81'], ['/attendance', '99'], ['/attendance', '99']]);
  assert.equal(afterOriginal, reposted, 'an older response does not clear a newer delivery with the same identifier');
  assert.equal(last, null, 'the handled reposted response is cleared');
  assert.equal(cleared, 5);
  listener(last = makeResponse('button', { source: 'school', rollcallId: '81', accountId: 41 }, monday(10), 'school-attendance-open'));
  listener(last = makeResponse('foreign-button', { source: 'school', rollcallId: '82', accountId: 42 }, monday(10), 'school-attendance-open'));
  listener(last = makeResponse('unknown-action', data, monday(10), 'other'));
  listener(last = makeResponse('school-exam:display:41:synthetic', { source: 'school-exam', accountId: 41 }));
  listener(last = makeResponse('school-class:41:synthetic', { source: 'school-class', accountId: 41 }));
  await flush();
  assert.equal(last, null, 'tapping a class reminder consumes only its response');
  assert.equal(routes.length, 5);
  assert.equal(routes[3].params.id, '81');
  assert.equal(routes[4], '/exams');
  listener(last = makeResponse('button', { source: 'school', rollcallId: '81', accountId: 41 }, monday(10), 'school-attendance-open'));
  assert.equal(routes[5].params.id, '81', 'a new click on the same still-present notification reopens its sheet');
  assert.deepEqual(dismissed, [], 'opening the app from a class reminder leaves it presented');
  cleanup();
  assert.equal(removed, 1);
  listener(makeResponse('after-cleanup', { source: 'school', rollcallId: '100' })); await flush();
  assert.equal(routes.length, 6);
  last = makeResponse('school-class:41:cold', { source: 'school-class', accountId: 41 });
  bridge.NotificationBridge(); await flush();
  assert.equal(last, null, 'cold start consumes the saved class reminder response');
  assert.deepEqual(dismissed, [], 'cold start keeps the class reminder presented');
  assert.equal(routes.length, 6);
  cleanup();
});

for (const action of ['switch', 'logout', 'login', 'cancel-login', 'failed-login', 'failed-switch', 'failed-logout', 'cleanup-switch']) {
  test(`exam reminders drain an in-flight native schedule before ${action}`, async () => {
    const fails = action.startsWith('cancel-') || action.startsWith('failed-');
    const cleanupFails = action === 'cleanup-switch';
    const deliveredDuringTransition = action === 'failed-logout';
    const account = { lntId: 41, studentNumber: 'synthetic', name: '合成账号' };
    const other = { ...account, lntId: 42, studentNumber: loginCredentials.username };
    const settings = { ...learning.defaultSettings(), examReminders: true };
    const exam = { id: 'exam', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '', startAt: Date.parse('2027-01-05T08:00:00+08:00') };
    const pending = new Map();
    const presented = new Set(['school-exam:41:old:60', 'school-attendance:41:old']);
    let release, transitionStarted = false, due, cancellationFails = false;
    let now = Date.parse('2027-01-01T08:00:00+08:00');
    const api = {
      AndroidImportance: { DEFAULT: 3, NONE: 0 },
      AndroidNotificationVisibility: { PRIVATE: 0 },
      SchedulableTriggerInputTypes: { DATE: 'date' },
      setNotificationChannelAsync: async () => ({ importance: 4 }),
      getNotificationChannelAsync: async () => ({ importance: 4 }),
      getPermissionsAsync: async () => ({ granted: true }),
      getAllScheduledNotificationsAsync: async () => [...pending.values()],
      scheduleNotificationAsync: item => new Promise(resolve => {
        release = () => { pending.set(item.identifier, item); resolve(item.identifier); };
      }),
      cancelScheduledNotificationAsync: async id => { if (cancellationFails) throw Error('TEMPORARILY_UNAVAILABLE'); pending.delete(id); },
      getPresentedNotificationsAsync: async () => [...presented].map(identifier => ({ request: { identifier, content: { data: { accountId: Number(identifier.split(':')[1]) } } } })),
      dismissNotificationAsync: async id => { presented.delete(id); },
    };
    const examNotifications = load('../src/exam-notifications.ts', {
      'react-native': { Platform: { OS: 'android' } },
      'expo-notifications': api,
      './exams': await import('../src/exams.ts'),
      './runtime-logger': { logRuntime: () => {} },
    }, { Date: { now: () => now } });
    const state = (selected, exams = null) => ({ account: selected, selected, accounts: [account, other], settings,
      learning: selected ? { version: 1, account: selected, todos: [], todosAt: 1000, term: null, courses: [], coursesAt: null,
        schedule: null, scheduleAt: null, history: [], historyAt: null, rollcalls: [], rollcallsAt: null, attendance: {} } : null, exams });
    let persisted = state(account, { term: '2026-2027-1', rows: [exam] });
    const transition = async (selected, examCache) => {
      transitionStarted = true;
      assert.equal(pending.size, settings.examOffsets.length);
      assert.deepEqual([...presented], ['school-exam:41:old:60', 'school-attendance:41:old']);
      if (fails) {
        const reminder = [...pending.values()].sort((left, right) => left.trigger.date - right.trigger.date)[0];
        due = reminder.identifier;
        now = reminder.trigger.date + 1;
        if (deliveredDuringTransition) {
          pending.delete(due);
          presented.add(due);
        }
        throw Object.assign(Error('synthetic failure'), { code: action === 'cancel-login' ? 'CANCELLED' : 'CACHE_STORAGE' });
      }
      if (cleanupFails) {
        cancellationFails = true;
        presented.add('school-exam:42:old:60');
      }
      return persisted = state(selected, examCache);
    };
    const store = learning.createLearning({
      load: async () => persisted,
      select: () => transition(other),
      remove: () => transition(null),
      openSession: async system => {
        if (action === 'cancel-login') await transition(other);
        return loginSessions[system];
      },
      bindSessions: async () => state(other),
      save: (value, examCache) => {
        assert.deepEqual(value.account, other);
        return transition(other, examCache);
      },
      readExams: async (_owner, term) => ({ term: exams.examTermCode(term), rows: [] }),
      saveExams: async () => assert.fail('Account changes do not independently save exam arrangements'),
      discardLogin: async () => persisted,
      read: async action => ({
        todos: { todo_list: [] }, rollcalls: { rollcalls: [] },
        lntTerms: { semesters: [{ id: 1, name: '本学期', is_active: true }] }, courses: { courses: [] },
        jwTerms: { code: '0', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: '秋季' }] } } },
        jwWeek: { success: true, currentZc: 9, zcList: [{ ZC: 9 }] }, jwSchedule: { success: true, pkjgList: [] },
      })[action],
    }, Date.now, () => false, async () => {}, examNotifications.settleExamAccount);
    await store.restore();
    const scheduling = examNotifications.syncExamReminders(store.getSnapshot);
    await flush();
    assert.equal(typeof release, 'function');
    const changing = action.endsWith('switch') ? store.selectAccount(42) : action.endsWith('logout') ? store.logout() : store.login(loginCredentials);
    await flush();
    const committedEarly = transitionStarted;
    api.scheduleNotificationAsync = async item => { pending.set(item.identifier, item); };
    release();
    await scheduling;
    assert.equal(await changing, !fails && !cleanupFails);
    assert.equal(committedEarly, false);
    if (cleanupFails) {
      assert.equal(persisted.selected.lntId, 42);
      assert.equal(store.getSnapshot().account.lntId, 42);
      assert.equal(store.getSnapshot().reminderCleanupFailed, true);
      assert.equal(pending.size, settings.examOffsets.length);
      cancellationFails = false;
      assert.equal(await store.logout(), true);
      assert.equal(store.getSnapshot().account.lntId, 42);
      assert.equal(store.getSnapshot().reminderCleanupFailed, false);
      assert.deepEqual([...presented], ['school-attendance:41:old', 'school-exam:42:old:60']);
      assert.equal(pending.size, 0);
    } else if (fails) {
      assert.equal(store.getSnapshot().account.lntId, 41);
      assert.equal(store.getSnapshot().authenticated, true);
      assert.equal(persisted.selected.lntId, 41);
      assert.equal(pending.size, settings.examOffsets.length - Number(deliveredDuringTransition));
      await examNotifications.syncExamReminders(store.getSnapshot);
      if (!deliveredDuringTransition) {
        assert.ok(pending.has(due), 'an elapsed but still-pending reminder survives reconciliation');
        pending.delete(due);
        presented.add(due);
      }
      await examNotifications.syncExamReminders(store.getSnapshot);
      assert.deepEqual([...presented], ['school-exam:41:old:60', 'school-attendance:41:old', due]);
      assert.equal(pending.size, settings.examOffsets.length - 1);
    } else {
      assert.deepEqual([...presented], ['school-attendance:41:old']);
      assert.equal(pending.size, 0, 'old reminders are removed before the account operation returns');
    }
  });
}

async function foregroundFixture(rows = [], { examCache = null, attendance = false, androidVersion = 36, restoredSettings, files, pendingJobAt = null } = {}) {
  const reads = [], planned = new Map(), shown = new Map();
  const api = {
    AndroidImportance: { DEFAULT: 3, NONE: 0 }, AndroidNotificationVisibility: { PRIVATE: 0 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationChannelAsync: async () => ({ importance: 3 }), getNotificationChannelAsync: async () => ({ importance: 3 }),
    getPermissionsAsync: async () => ({ granted: true }),
    getAllScheduledNotificationsAsync: async () => { reads.push('scheduled'); return [...planned.values()]; },
    getPresentedNotificationsAsync: async () => { reads.push('presented'); return [...shown.values()]; },
    scheduleNotificationAsync: async item => { planned.set(item.identifier, item); },
    cancelScheduledNotificationAsync: async id => { planned.delete(id); },
    dismissNotificationAsync: async id => { shown.delete(id); },
  };
  const fixture = schoolFixture(files, 41, rows, api, attendance, androidVersion);
  fixture.pendingJobAt = pendingJobAt;
  if (restoredSettings) {
    fixture.files.set('settings', JSON.stringify({ ...learning.defaultSettings(), ...restoredSettings }));
    for (const kind of ['school-exam', 'school-class']) {
      const identifier = kind + ':41:persisted';
      planned.set(identifier, { identifier, content: { data: { accountId: 41 } } });
    }
  }
  const other = await schoolFixture(new Map(), 42, []).loadLearning();
  const loadAccount = fixture.loadLearning;
  const accounts = [fixture.account, other.account];
  let selectedId = fixture.account.lntId;
  fixture.loadLearning = async () => {
    const initial = await loadAccount();
    return selectedId === other.account.lntId ? { ...other, accounts, settings: initial.settings } : { ...initial, accounts, exams: initial.exams ?? examCache };
  };
  fixture.selectAccount = async id => {
    selectedId = id;
    return fixture.loadLearning();
  };
  if (!restoredSettings && !files) await fixture.schoolLearning.restore();
  const listeners = new Set();
  const toasts = [];
  const states = [];
  const effects = [];
  let stateIndex, effectIndex;
  const provider = load('../src/learning-context.tsx', {
    './demo': demo,
    './system-toast': { showSystemToast: message => toasts.push(message) },
    './school-reminder-device': fixture, './learning': learning, './learning-model': learningModel, './schedule': schedule,
    react: { createContext: () => ({}), useMemo: fn => fn(), useCallback: fn => fn,
      useEffect(fn, deps) {
        const index = effectIndex++, previous = effects[index];
        if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
        previous?.cleanup?.();
        effects[index] = { deps, cleanup: fn() };
      },
      useState(value) {
        const slot = states[stateIndex++] ??= { value, set: next => { slot.value = next; } };
        return [slot.value, slot.set];
      },
      useRef: current => ({ current }), useSyncExternalStore: (_, get) => get() },
    'react-native': { AppState: { addEventListener: (_, fn) => { listeners.add(fn); return { remove: () => listeners.delete(fn) }; } },
      AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) } },
  });
  function render() {
    stateIndex = effectIndex = 0;
    return provider.LearningProvider({ children: null }).props.value;
  }
  const context = render();
  await flush();
  render();
  await flush();
  const startupReads = reads.splice(0);
  return { fixture, api, reads, startupReads, planned, shown, toasts, context, render,
    active: () => { for (const listener of listeners) listener('active'); } };
}

test('initial reminder enable leaves disabled settings untouched when authorization or the channel is blocked', async () => {
  for (const kind of ['attendance', 'exam', 'class']) {
    const f = await foregroundFixture([lesson('course', '10:00', '10:50')], { attendance: true });
    const switchOn = () => kind === 'attendance' ? f.context.changeSchoolReminders(true)
      : kind === 'exam' ? f.context.changeExamReminders(true) : f.context.setSettings({ classReminders: true });
    const key = { attendance: 'reminders', exam: 'examReminders', class: 'classReminders' }[kind];
    const before = f.fixture.files.get('settings');
    let permission = { granted: false, status: 'denied', canAskAgain: true };
    let prompts = 0;
    f.api.getPermissionsAsync = async () => permission;
    f.api.requestPermissionsAsync = async () => { prompts++; return permission; };
    assert.equal(await switchOn(), null);
    assert.equal(f.fixture.schoolLearning.getSnapshot()[key], false);
    assert.equal(f.fixture.files.get('settings'), before);
    assert.equal(prompts, 1);
    assert.equal(f.fixture.alerts.length, 1);
    const settings = f.fixture.alerts[0][2].filter(button => button.text === '打开系统设置');
    assert.equal(settings.length, 1);
    settings[0].onPress();
    assert.equal(f.fixture.settingsOpened, 1);
    permission = { granted: true, status: 'denied', canAskAgain: false };
    assert.equal(await switchOn(), null, 'app-wide notifications are disabled despite the granted runtime permission');
    assert.equal(prompts, 1);
    assert.equal(f.fixture.alerts.length, 2);
    permission = { granted: true, status: 'granted', canAskAgain: true };
    f.api.getNotificationChannelAsync = async id => ({ importance: id === 'school-' + kind ? 0 : 3 });
    assert.equal(await switchOn(), null);
    assert.equal(f.fixture.schoolLearning.getSnapshot()[key], false);
    assert.equal(f.fixture.files.get('settings'), before);
    assert.equal(f.planned.size, 0);
    assert.equal(f.fixture.scheduled.length, 0);
    assert.equal(f.fixture.alerts.length, 3);
    assert.deepEqual(f.toasts, [], 'the permission dialog owns the refusal feedback');
    f.api.getNotificationChannelAsync = async () => ({ importance: 3 });
    f.api.getPermissionsAsync = async () => { throw Error('PERMISSION_CHECK_FAILED'); };
    assert.equal(await switchOn(), null);
    assert.equal(f.fixture.schoolLearning.getSnapshot()[key], false);
    assert.equal(f.fixture.alerts.length, 4);
    assert.match(f.fixture.alerts[3][1], /无法检查通知权限/);
    assert.deepEqual(f.toasts, []);
    f.api.getPermissionsAsync = async () => permission;
    assert.equal(await switchOn(), true);
    assert.equal(f.fixture.schoolLearning.getSnapshot()[key], true);
    assert.equal(f.fixture.alerts.length, 4);
  }
});

test('attempting any reminder on API 24 or 25 shows the Android version requirement without a settings action', async () => {
  for (const androidVersion of [24, 25]) {
    const f = await foregroundFixture([lesson('course', '10:00', '10:50')], { attendance: true, androidVersion });
    f.api.getNotificationChannelAsync = async () => null;
    assert.equal(await f.context.changeSchoolReminders(true), null);
    assert.equal(await f.context.changeExamReminders(true), null);
    assert.equal(await f.context.setSettings({ classReminders: true }), null);
    assert.deepEqual(f.toasts, []);
    const snapshot = f.fixture.schoolLearning.getSnapshot();
    assert.deepEqual([snapshot.reminders, snapshot.examReminders, snapshot.classReminders], [false, false, false]);
    assert.equal(f.fixture.alerts.length, 3);
    for (const [_, message, buttons] of f.fixture.alerts) {
      assert.match(message, /Android 8\.0 或更高版本/);
      assert.equal(buttons, undefined);
    }
    assert.equal(f.planned.size, 0);
    assert.equal(f.fixture.scheduled.length, 0);
  }
});

test('each reminder queue rechecks permission when authorization changes during the initial preference save', async () => {
  const examCache = { term: '2026-2027-1', rows: [{
    id: 'real-exam', course: 'Synthetic exam', date: '2026-11-16', time: '14:00-16:00', room: 'B101', startAt: monday(14),
  }] };
  for (const kind of ['attendance', 'exam', 'class']) {
    const f = await foregroundFixture([lesson('course', '10:00', '10:50')], { examCache, attendance: true });
    const save = f.fixture.saveSettings;
    const saving = Promise.withResolvers(), release = Promise.withResolvers();
    let granted = true;
    f.api.getPermissionsAsync = async () => ({ granted, status: granted ? 'granted' : 'denied' });
    f.fixture.saveSettings = async patch => { saving.resolve(); await release.promise; return save(patch); };
    const enabling = kind === 'attendance' ? f.context.changeSchoolReminders(true)
      : kind === 'exam' ? f.context.changeExamReminders(true) : f.context.setSettings({ classReminders: true });
    await saving.promise;
    granted = false;
    f.active();
    await flush();
    release.resolve();
    await enabling;
    assert.equal(f.planned.size, 0, kind);
    assert.equal(f.fixture.scheduled.length, 0, kind);
    const key = { attendance: 'reminders', exam: 'examReminders', class: 'classReminders' }[kind];
    assert.equal(f.fixture.schoolLearning.getSnapshot()[key], true, 'the accepted preference survives later revocation');
  }
});

test('cold startup refreshes school data and keeps valid persisted reminder work', async () => {
  const examCache = { term: '2026-2027-1', rows: [{
    id: 'exam', course: 'Synthetic exam', date: '2026-11-16', time: '14:00-16:00', room: 'B101', startAt: monday(14),
  }] };
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')], {
    examCache, attendance: true, pendingJobAt: monday(9, 50),
    restoredSettings: { reminders: true, examReminders: true, classReminders: true, refreshSchedule: true },
  });
  assert.equal(f.fixture.calls.filter(([action]) => action === 'rollcalls').length, 1);
  assert.equal(f.fixture.calls.filter(([action]) => action === 'jwSchedule').length, 1);
  assert.deepEqual(f.fixture.scheduled, []);
  assert.deepEqual(f.fixture.cancellations, []);
  assert.equal(f.fixture.pendingJobChecks, 1);
  assert.deepEqual([...f.planned.keys()], ['school-exam:41:persisted', 'school-class:41:persisted']);
  assert.equal(f.startupReads.filter(read => read === 'scheduled').length, 0);
  assert.equal(f.startupReads.filter(read => read === 'presented').length, 1, 'only the accepted activity list checks current notices');
});

test('cold startup repairs a missing attendance Job after saving an enabled preference', async () => {
  const android = new URL('../modules/school-reminder-job/android/src/main/java/expo/modules/schoolreminderjob/', import.meta.url);
  const module = readFileSync(new URL('SchoolReminderJobModule.kt', android), 'utf8');
  const service = readFileSync(new URL('SchoolReminderJobService.kt', android), 'utf8');
  assert.match(module, /AsyncFunction\("hasPending"\)\s*\{\s*SchoolReminderJobService\.hasPending\(/);
  assert.match(service, /fun hasPending\(context: Context\): Boolean = scheduler\(context\)\.getPendingJob\(JOB_ID\) != null/);
  const rows = [lesson('course', '10:00', '10:50')];
  const f = await foregroundFixture(rows, { attendance: true });
  assert.equal(await f.context.setSettings({ refreshSchedule: true }), true);
  f.fixture.scheduleFailure = true;
  assert.equal(await f.context.changeSchoolReminders(true), false);
  assert.deepEqual(f.toasts, ['签到提醒设置失败']);
  assert.equal(JSON.parse(f.fixture.files.get('settings')).reminders, true);
  assert.equal(f.fixture.pendingJobAt, null);

  const restarted = await foregroundFixture(rows, { attendance: true, files: f.fixture.files });
  assert.equal(restarted.fixture.calls.filter(([action]) => action === 'jwSchedule').length, 1);
  assert.deepEqual(restarted.fixture.scheduled, [monday(9, 50)]);
  assert.equal(restarted.fixture.pendingJobChecks, 1);
  restarted.active();
  await flush();
  assert.equal(restarted.fixture.pendingJobChecks, 1);
  assert.deepEqual(restarted.fixture.scheduled, [monday(9, 50)]);
});

test('timetable refresh updates class and Job times, and exam refresh updates only the exam alarm', async () => {
  const exam = { id: 'exam', course: 'Synthetic exam', date: '2026-11-16', time: '14:00-16:00', room: 'B101', startAt: monday(14) };
  const term = '2026-2027-1';
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')], {
    examCache: { term, rows: [exam] }, attendance: true,
  });
  await f.context.changeSchoolReminders(true);
  await f.context.setSettings({ examReminders: true, examOffsets: [60], classReminders: true, refreshSchedule: true });
  const alarms = () => [...f.planned.values()].map(item => [item.content.data.source, item.trigger.date]).sort();
  assert.deepEqual(alarms(), [['school-class', monday(9, 50)], ['school-exam', monday(13)]]);
  f.fixture.scheduleRows = [lesson('course', '11:00', '11:50')];
  f.reads.length = 0;
  assert.equal(await f.fixture.schoolLearning.refresh(), true);
  await flush();
  assert.deepEqual(f.fixture.scheduled, [monday(9, 50), monday(10, 50)]);
  assert.deepEqual(alarms(), [['school-class', monday(10, 50)], ['school-exam', monday(13)]]);
  assert.equal(f.reads.filter(read => read === 'scheduled').length, 1);

  f.fixture.readExams = async () => ({ term, rows: [{ ...exam, time: '15:00-17:00', startAt: monday(15) }] });
  f.reads.length = 0;
  assert.equal(await f.context.refreshExams(), true);
  await flush();
  assert.deepEqual(f.fixture.scheduled, [monday(9, 50), monday(10, 50)]);
  assert.deepEqual(alarms(), [['school-class', monday(10, 50)], ['school-exam', monday(14)]]);
  assert.deepEqual(f.reads, ['scheduled']);
  f.reads.length = 0;
  assert.equal(await f.context.refreshExams(), true);
  await flush();
  assert.deepEqual(f.reads, [], 'an equivalent exam arrangement keeps the existing alarm');
});

test('equivalent timetable refreshes keep the newest class reminder while the earlier sync is pending', async () => {
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')]);
  assert.equal(await f.context.setSettings({ classReminders: true, refreshSchedule: true }), true);
  const times = () => [...f.planned.values()].map(item => item.trigger.date);
  assert.deepEqual(times(), [monday(9, 50)]);

  const permission = delayNextPermission(f.api);
  f.fixture.scheduleRows = [lesson('course', '11:00', '11:50')];
  assert.equal(await f.fixture.schoolLearning.refresh(), true);
  await flush();
  assert.equal(await f.fixture.schoolLearning.refresh(), true);
  permission.resolve({ granted: true });
  await flush();
  assert.deepEqual(times(), [monday(10, 50)]);
});

test('queued timetable edits reconcile the final class plan once', async () => {
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')]);
  assert.equal(await f.context.setSettings({ classReminders: true, refreshSchedule: true }), true);
  const permission = delayNextPermission(f.api);
  const settings = f.context.setSettings({ classReminderMinutes: 20 });
  await flush();
  f.reads.length = 0;
  for (const start of ['11:00', '12:00']) {
    f.fixture.scheduleRows = [lesson('course', start, start.replace(':00', ':50'))];
    assert.equal(await f.fixture.schoolLearning.refresh(), true);
  }
  permission.resolve({ granted: true });
  assert.equal(await settings, true);
  await flush();
  assert.deepEqual([...f.planned.values()].map(item => item.trigger.date), [monday(11, 40)]);
  assert.equal(f.reads.filter(read => read === 'scheduled').length, 2, 'the explicit settings sync and one timetable sync');
});

test('ordinary foreground leaves school requests, the native Job and notifications alone', async () => {
  const examCache = { term: '2026-2027-1', rows: [{
    id: 'real-exam', course: 'Synthetic exam', date: '2026-11-16', time: '14:00-16:00', room: 'B101', startAt: monday(14),
  }] };
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')], { examCache, attendance: true });
  for (const enabled of [false, true]) {
    assert.equal(await f.context.changeSchoolReminders(enabled), true);
    assert.equal(await f.context.setSettings({ examReminders: enabled, examOffsets: [60] }), true);
    assert.equal(await f.context.setSettings({ classReminders: enabled, classReminderMinutes: 10 }), true);
    const identifier = 'school-attendance:41:81';
    f.shown.set(identifier, { request: { identifier, content: { data: { source: 'school', accountId: 41, rollcallId: '81' } } } });
    f.fixture.calls.length = 0;
    f.reads.length = 0;
    const scheduled = [...f.fixture.scheduled];
    const planned = [...f.planned.values()];
    for (const mode of [null, 'sample']) {
      f.context.setDemo(mode);
      f.render();
      f.active();
      await flush();
      assert.deepEqual(f.reads, []);
      assert.deepEqual(f.fixture.calls, []);
      assert.deepEqual(f.fixture.scheduled, scheduled);
      assert.deepEqual([...f.planned.values()], planned);
      assert.equal(f.shown.has(identifier), true);
    }
    f.context.setDemo(null);
    f.render();
  }
});

function delayNextPermission(api) {
  const gate = Promise.withResolvers();
  const getPermissions = api.getPermissionsAsync;
  api.getPermissionsAsync = () => {
    api.getPermissionsAsync = getPermissions;
    return gate.promise;
  };
  return gate;
}

for (const disable of [false, true]) {
  test(`class settings can ${disable ? 'cancel' : 'schedule'} a reminder while exam permission is pending`, async () => {
    const f = await foregroundFixture([lesson('course', '10:00', '10:50')]);
    const deadline = monday(9, 50);
    if (disable) assert.equal(await f.context.setSettings({ classReminders: true }), true);
    const gate = delayNextPermission(f.api);
    const exam = f.context.changeExamReminders(true);
    await flush();
    await f.fixture.advance(deadline - 1000);
    assert.equal(await f.context.setSettings({ classReminders: !disable }), true);
    assert.deepEqual([...f.planned.values()].map(item => item.trigger.date), disable ? [] : [deadline]);
    gate.resolve({ granted: true });
    assert.equal(await exam, true);
  });
}

function noticeRequest(kind, accountId) {
  return { identifier: kind + ':' + accountId + ':old', content: { data: { accountId } } };
}

test('removing another account clears its notices and lets the current background poll deliver', async () => {
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')], { attendance: true });
  const { fixture } = f;
  fixture.removeAccount = async ids => {
    const data = await fixture.loadLearning();
    return { ...data, accounts: data.accounts.filter(account => !ids.includes(account.lntId)) };
  };
  assert.equal(await fixture.setSchoolReminders(true), true);
  await fixture.advance(monday(10));
  const view = f.render();
  const week = view.currentScheduleWeek === 9 ? 10 : 9;
  view.selectWeek(week);
  assert.equal(f.render().week, week);
  fixture.calls.length = 0;
  const reading = Promise.withResolvers();
  const activities = await fixture.read();
  fixture.read = () => reading.promise;
  const running = fixture.startJob('job-1');
  await flush();
  const kept = [], planned = [];
  for (const id of [41, 42, 44]) {
    const attendance = { identifier: `school-attendance:${id}:81`, content: { data: { accountId: id, source: 'school', rollcallId: '81' } } };
    f.shown.set(attendance.identifier, { request: attendance });
    if (id !== 42) kept.push(attendance.identifier);
    for (const kind of ['school-exam', 'school-class']) {
      const request = noticeRequest(kind, id);
      f.planned.set(request.identifier, request);
      f.shown.set(request.identifier, { request });
      if (id !== 42) { kept.push(request.identifier); planned.push(request.identifier); }
    }
  }
  try {
    const poll = fixture.calls.find(([action]) => action === 'rollcalls');
    assert.ok(poll?.[2]);
    assert.equal(await f.context.logout([42]), true);
    assert.equal(f.render().week, week);
    assert.deepEqual([...f.planned.keys()], planned);
    assert.deepEqual([...f.shown.keys()], kept);
    assert.equal(poll[2].aborted, false);
    assert.equal(fixture.isCurrent('job-1'), true);
    assert.deepEqual(fixture.scheduled, [monday(9, 50)]);
    reading.resolve(activities);
    await flush();
    assert.deepEqual(fixture.notices, ['school-attendance:41:81']);
    assert.equal(fixture.calls.length, 1);
  } finally {
    reading.resolve(activities);
    fixture.stop();
    await running;
  }
});

test('a held other-account dismissal does not cost the current Job its delivery window', async () => {
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')], { attendance: true });
  const { fixture } = f;
  fixture.removeAccount = async ids => {
    const data = await fixture.loadLearning();
    return { ...data, accounts: data.accounts.filter(account => !ids.includes(account.lntId)) };
  };
  assert.equal(await f.context.changeSchoolReminders(true), true);
  await fixture.advance(monday(10, 59));
  const other = 'school-attendance:42:81';
  f.shown.set(other, { request: { identifier: other, content: { data: { source: 'school', accountId: 42, rollcallId: '81' } } } });
  const dismiss = f.api.dismissNotificationAsync;
  const dismissing = Promise.withResolvers(), release = Promise.withResolvers();
  f.api.dismissNotificationAsync = async id => {
    if (id === other) {
      dismissing.resolve();
      await release.promise;
    }
    await dismiss(id);
  };
  const removing = f.context.logout([42]);
  await dismissing.promise;
  const running = fixture.startJob('job-1');
  try {
    await flush();
    await fixture.advance(monday(11));
    assert.deepEqual(fixture.notices, ['school-attendance:41:81']);
    assert.equal(f.shown.has(other), true);
  } finally {
    release.resolve();
    fixture.stop();
    await Promise.all([running, removing]);
  }
  assert.equal(await removing, true);
  assert.equal(f.shown.has(other), false);
});

test('a failed cleanup for another account leaves current class and attendance planning active', async () => {
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')], { attendance: true });
  f.fixture.removeAccount = async ids => {
    const data = await f.fixture.loadLearning();
    return { ...data, accounts: data.accounts.filter(account => !ids.includes(account.lntId)) };
  };
  assert.equal(await f.context.changeSchoolReminders(true), true);
  assert.equal(await f.context.setSettings({ classReminders: true, refreshSchedule: true }), true);
  const other = noticeRequest('school-class', 42);
  f.shown.set(other.identifier, { request: other });
  const dismiss = f.api.dismissNotificationAsync;
  f.api.dismissNotificationAsync = async id => {
    if (id === other.identifier) throw Error('native dismissal temporarily unavailable');
    await dismiss(id);
  };

  assert.equal(await f.context.logout([42]), false);
  assert.equal(f.fixture.schoolLearning.getSnapshot().reminderCleanupFailed, true);
  f.fixture.scheduleRows = [lesson('course', '11:00', '11:50')];
  assert.equal(await f.fixture.schoolLearning.refresh(), true);
  await flush();
  assert.deepEqual(f.fixture.scheduled, [monday(9, 50), monday(10, 50)]);
  assert.deepEqual([...f.planned.values()].map(item => item.trigger.date), [monday(10, 50)]);
  assert.equal(f.shown.has(other.identifier), true);
});

test('retrying an other-account dismissal preserves unselected reminders and a concurrent exam refresh', async () => {
  const term = '2026-2027-1';
  const exam = { id: 'exam', course: 'Synthetic exam', date: '2026-11-16', time: '14:00-16:00', room: 'B101', startAt: monday(14) };
  const f = await foregroundFixture([], { examCache: { term, rows: [exam] } });
  const { fixture } = f;
  const loadAccount = fixture.loadLearning;
  const unselected = { ...fixture.account, lntId: 43 };
  fixture.loadLearning = async () => {
    const data = await loadAccount();
    return { ...data, accounts: [...data.accounts, unselected] };
  };
  fixture.removeAccount = async ids => {
    const data = await fixture.loadLearning();
    return { ...data, accounts: data.accounts.filter(account => !ids.includes(account.lntId)) };
  };
  assert.equal(await f.context.setSettings({ examReminders: true, examOffsets: [60] }), true);
  const other = noticeRequest('school-exam', 42);
  const kept = noticeRequest('school-class', 43);
  f.shown.set(other.identifier, { request: other });
  f.shown.set(kept.identifier, { request: kept });
  f.planned.set(kept.identifier, kept);
  const dismiss = f.api.dismissNotificationAsync;
  f.api.dismissNotificationAsync = async id => {
    if (id === other.identifier) throw Error('native dismissal temporarily unavailable');
    await dismiss(id);
  };
  assert.equal(await f.context.logout([42]), false);

  const dismissing = Promise.withResolvers(), release = Promise.withResolvers();
  f.api.dismissNotificationAsync = async id => {
    if (id === other.identifier) {
      dismissing.resolve();
      await release.promise;
    }
    await dismiss(id);
  };
  const retry = f.context.logout();
  try {
    await dismissing.promise;
    fixture.readExams = async () => ({ term, rows: [{ ...exam, time: '15:00-17:00', startAt: monday(15) }] });
    assert.equal(await f.context.refreshExams(), true);
    assert.equal(fixture.schoolLearning.getSnapshot().exams.rows[0].startAt, monday(15));
  } finally {
    release.resolve();
    await retry;
  }
  await flush();
  assert.equal(await retry, true);
  assert.deepEqual({
    examStart: fixture.schoolLearning.getSnapshot().exams.rows[0].startAt,
    shown: [...f.shown.keys()],
    unselectedScheduled: f.planned.has(kept.identifier),
  }, { examStart: monday(15), shown: [kept.identifier], unselectedScheduled: true });
  assert.equal(fixture.schoolLearning.getSnapshot().reminderCleanupFailed, false);
  assert.deepEqual([...f.planned.values()].filter(item => item.content.data.accountId === 41)
    .map(item => item.trigger.date), [monday(14)]);
});

test('removing another account does not wait for the current Job registration', async () => {
  const f = await foregroundFixture([lesson('course', '10:00', '10:50')], { attendance: true });
  const { fixture } = f;
  fixture.removeAccount = async ids => {
    const data = await fixture.loadLearning();
    return { ...data, accounts: data.accounts.filter(account => !ids.includes(account.lntId)) };
  };
  const registering = Promise.withResolvers(), release = Promise.withResolvers();
  fixture.scheduleJob = async () => {
    registering.resolve();
    await release.promise;
  };
  const enabling = f.context.changeSchoolReminders(true);
  await registering.promise;
  let removed;
  const removing = f.context.logout([42]).then(result => { removed = result; });
  try {
    await flush();
    assert.equal(removed, true);
    assert.equal(fixture.schoolLearning.getSnapshot().account.lntId, 41);
    assert.deepEqual(fixture.cancellations, []);
  } finally {
    release.resolve();
    await Promise.all([enabling, removing]);
  }
  assert.deepEqual(fixture.scheduled, [monday(9, 50)]);
});

test('switching accounts drains in-flight exam planning before cleaning the old account', async () => {
  const f = await foregroundFixture();
  assert.equal(await f.context.changeExamReminders(true), true);
  f.reads.length = 0;
  const gate = delayNextPermission(f.api);
  const scheduling = f.fixture.syncExamReminders();
  await flush();
  let selected = false;
  const select = f.fixture.selectAccount;
  f.fixture.selectAccount = async id => {
    selected = true;
    for (const kind of ['school-exam', 'school-class', 'unrelated']) {
      const request = noticeRequest(kind, 41);
      f.planned.set(request.identifier, request);
      f.shown.set(request.identifier, { request });
    }
    return select(id);
  };
  const switching = f.context.selectAccount(42);
  await flush();
  assert.equal(selected, false);
  gate.resolve({ granted: true });
  assert.equal(await switching, true);
  await scheduling;
  await flush();
  assert.equal(f.fixture.schoolLearning.getSnapshot().account.lntId, 42);
  assert.deepEqual([...f.planned.keys()], ['unrelated:41:old']);
  assert.deepEqual([...f.shown.keys()], ['unrelated:41:old']);
  assert.equal(f.reads.filter(read => read === 'scheduled').length, 4);
});

for (const failure of ['list', 'cancel']) {
  test(`a failed exam ${failure} preserves the explicit account cleanup retry`, async () => {
    const f = await foregroundFixture();
    for (const kind of ['school-exam', 'school-class']) {
      const request = noticeRequest(kind, 41);
      f.planned.set(request.identifier, request);
      f.shown.set(request.identifier, { request });
    }
    const list = f.api.getAllScheduledNotificationsAsync;
    const cancel = f.api.cancelScheduledNotificationAsync;
    if (failure === 'list') {
      f.api.getAllScheduledNotificationsAsync = async () => {
        f.api.getAllScheduledNotificationsAsync = list;
        throw Error('native listing temporarily unavailable');
      };
    } else {
      f.api.cancelScheduledNotificationAsync = async id => {
        if (id.startsWith('school-exam:')) throw Error('native cancellation temporarily unavailable');
        await cancel(id);
      };
    }
    assert.equal(await f.context.selectAccount(42), false);
    assert.equal(f.fixture.schoolLearning.getSnapshot().account.lntId, 42);
    assert.equal(f.fixture.schoolLearning.getSnapshot().reminderCleanupFailed, true);
    assert.deepEqual([...f.planned.keys()], ['school-exam:41:old']);
    assert.deepEqual([...f.shown.keys()], ['school-exam:41:old']);
    f.api.cancelScheduledNotificationAsync = cancel;
    f.active();
    await flush();
    assert.equal(f.planned.size, 1);
    assert.equal(f.shown.size, 1);
    assert.equal(await f.context.logout(), true);
    assert.equal(f.planned.size, 0);
    assert.equal(f.shown.size, 0);
  });
}

test('test delivery registers the channel before checking permission and preserves the baseline refusal on channel-less API 24/25', async () => {
  const calls = [];
  let channel = { importance: 3 };
  let permission = { granted: true };
  const api = {
    AndroidImportance: { DEFAULT: 3, NONE: 0 }, AndroidNotificationVisibility: { PRIVATE: 0 },
    setNotificationChannelAsync: async () => { calls.push('register'); return channel; },
    getPermissionsAsync: async () => { calls.push('permission'); return permission; },
    requestPermissionsAsync: async () => { calls.push('request'); return permission; },
    getNotificationChannelAsync: async () => { calls.push('read channel'); return channel; },
    scheduleNotificationAsync: async () => calls.push('send'),
  };
  const { sendTestReminder } = load('../src/test-reminders.ts', {
    'react-native': { Platform: { OS: 'android' } }, 'expo-notifications': api, './learning-model': learningModel,
  });
  assert.equal(await sendTestReminder('exam'), true);
  assert.deepEqual(calls, ['register', 'permission', 'read channel', 'send']);
  // minSdk 24 includes both releases. Expo returns null for both channel operations below API 26.
  channel = null;
  calls.length = 0;
  assert.equal(await sendTestReminder('exam'), false);
  assert.deepEqual(calls, ['register', 'permission', 'read channel']);
  channel = { importance: 3 };
  for (const [response, expected] of [
    [{ granted: false, status: 'denied', canAskAgain: true }, ['register', 'permission', 'request']],
    [{ granted: false, status: 'denied', canAskAgain: false }, ['register', 'permission']],
    [{ granted: true, status: 'denied', canAskAgain: false }, ['register', 'permission']],
  ]) {
    permission = response;
    calls.length = 0;
    assert.equal(await sendTestReminder('exam'), false);
    assert.deepEqual(calls, expected);
  }
});

test('exam reminder off cancels future alarms while delivered notices remain for the current account', async () => {
  const account = { lntId: 41, studentNumber: 'synthetic', name: '合成账号' };
  const exam = { id: 'exam', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: 'B101', startAt: Date.parse('2027-01-05T08:00:00+08:00') };
  const planned = new Map();
  const delivered = new Set(['school-exam:41:past:60', 'school-exam:display:41:past', 'unrelated:41:past']);
  const cancelled = [];
  let now = Date.parse('2027-01-01T08:00:00+08:00');
  const api = {
    AndroidImportance: { DEFAULT: 3, NONE: 0 },
    AndroidNotificationVisibility: { PRIVATE: 0 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationChannelAsync: async () => ({ importance: 4 }),
    getNotificationChannelAsync: async () => ({ importance: 4 }),
    getPermissionsAsync: async () => ({ granted: true }),
    getAllScheduledNotificationsAsync: async () => [...planned.values()],
    scheduleNotificationAsync: async item => planned.set(item.identifier, item),
    cancelScheduledNotificationAsync: async id => { cancelled.push(id); planned.delete(id); },
    getPresentedNotificationsAsync: async () => [...delivered].map(identifier => ({ request: { identifier, content: { data: { accountId: 41 } } } })),
    dismissNotificationAsync: async id => { delivered.delete(id); },
  };
  const reminders = load('../src/exam-notifications.ts', {
    'react-native': { Platform: { OS: 'android' } },
    'expo-notifications': api,
    './exams': await import('../src/exams.ts'),
    './runtime-logger': { logRuntime: () => {} },
  }, { Date: { now: () => now } });
  const snapshot = { ready: true, account, loggingIn: false, exams: { rows: [exam] }, examReminders: true, examOffsets: [15, 30] };
  const old = { identifier: 'school-exam:41:exam:15', content: { title: '考试提醒', autoDismiss: true,
    data: { at: exam.startAt - 15 * 60000, revision: JSON.stringify([exam.course, exam.date, exam.time, exam.room]) } } };
  planned.set(old.identifier, old);
  await reminders.syncExamReminders(() => snapshot);
  assert.notStrictEqual(planned.get(old.identifier), old, 'a future notification scheduled before the upgrade is replaced');
  assert.equal(planned.size, 2);
  for (const item of planned.values()) {
    assert.equal(item.content.title, exam.course);
    assert.equal(item.content.body, '2027-01-05 08:00-10:00 · B101');
    assert.equal(item.content.autoDismiss, false);
    assert.equal(item.content.data.startAt, exam.startAt);
    assert.equal(item.content.data.room, exam.room);
    assert.equal(item.content.data.time, exam.time);
  }
  snapshot.loggingIn = true;
  await reminders.syncExamReminders(() => snapshot);
  assert.equal(planned.size, 2);
  assert.equal(delivered.size, 3);
  snapshot.loggingIn = false;
  snapshot.examReminders = false;
  const cancel = api.cancelScheduledNotificationAsync;
  api.cancelScheduledNotificationAsync = async () => { throw Error('synthetic cancellation failure'); };
  assert.equal(await reminders.syncExamReminders(() => snapshot), false);
  assert.equal(planned.size, 2);
  api.cancelScheduledNotificationAsync = cancel;
  assert.equal(await reminders.syncExamReminders(() => snapshot), true);
  assert.equal(planned.size, 0);
  assert.deepEqual([...delivered], ['school-exam:41:past:60', 'school-exam:display:41:past', 'unrelated:41:past']);
  snapshot.examReminders = true;
  await reminders.syncExamReminders(() => snapshot);
  assert.deepEqual([...planned.keys()].sort(), ['school-exam:41:exam:15', 'school-exam:41:exam:30']);
  const due = planned.get('school-exam:41:exam:30');
  now = due.trigger.date + 1;
  cancelled.length = 0;
  snapshot.exams = { rows: [{ ...exam, room: 'B102' }] };
  await reminders.syncExamReminders(() => snapshot);
  assert.deepEqual(cancelled, [], 'a content update keeps the existing alarm available to native delivery');
  assert.equal(planned.get(due.identifier).trigger.date, due.trigger.date);
  assert.match(planned.get(due.identifier).content.body, /B102/);
  planned.delete(due.identifier);
  delivered.add(due.identifier);
  await reminders.syncExamReminders(() => snapshot);
  assert.equal(planned.has(due.identifier), false, 'a delivered overdue reminder is not scheduled again');
  now = exam.startAt;
  await reminders.syncExamReminders(() => snapshot);
  assert.equal(planned.size, 0);
});

test('class reminder settings default off and retain the selected minutes across toggles and restoration', () => {
  const settings = learning.defaultSettings();
  const { classReminders, classReminderMinutes, ...incomplete } = settings;
  assert.equal(classReminders, false);
  assert.equal(classReminderMinutes, 10);
  assert.throws(() => learning.settingsFrom(incomplete), /INVALID_SETTINGS/);
  const changed = learning.settingsFrom({ ...settings, classReminders: true, classReminderMinutes: 999 });
  const disabled = learning.settingsFrom({ ...changed, classReminders: false });
  assert.equal(learning.settingsFrom({ ...disabled, classReminders: true }).classReminderMinutes, 999);
  for (const value of [0, 1000, 1.5, '10']) assert.throws(() => learning.settingsFrom({ ...settings, classReminderMinutes: value }));
});
test('class reminders schedule each future arrangement across weeks and reconcile changes', async () => {
  let now = monday(7);
  const row = { ...lesson('course', '08:00', '09:40'), KCMC: '合成课程', JASMC: '101', JSXM: '教师甲', ZCMC: '9-10周' };
  const pending = new Map();
  const delivered = new Set(['school-class:41:delivered']);
  const cancelled = [];
  const other = { identifier: 'school-exam:41:x', content: { data: {} } };
  pending.set(other.identifier, other);
  const api = {
    AndroidImportance: { DEFAULT: 3, NONE: 0 }, AndroidNotificationVisibility: { PRIVATE: 0 }, SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationChannelAsync: async () => ({ importance: 4 }), getNotificationChannelAsync: async () => ({ importance: 4 }),
    getPermissionsAsync: async () => ({ granted: true }), setNotificationHandler: () => {},
    getAllScheduledNotificationsAsync: async () => [...pending.values()],
    scheduleNotificationAsync: async item => { pending.set(item.identifier, item); },
    cancelScheduledNotificationAsync: async id => { cancelled.push(id); pending.delete(id); },
    getPresentedNotificationsAsync: async () => [...delivered].map(identifier => ({ request: { identifier, content: { data: { accountId: 41 } } } })),
    dismissNotificationAsync: async id => { delivered.delete(id); },
  };
  const notifications = load('../src/class-notifications.ts', {
    'react-native': { Platform: { OS: 'android' } }, 'expo-notifications': api,
    './schedule': schedule, './runtime-logger': { logRuntime: () => {} },
  }, { Date: { now: () => now } });
  let snapshot = { ready: true, account: { lntId: 41 }, classReminders: true, classReminderMinutes: 10,
    schedule: { ...calendar([row, { ...row, WID: 'duplicate', JASMC: '102', JSXM: '教师乙', ZCMC: '9周' },
      { ...row, WID: 'later', KSJCDM: 5, JSJCDM: 6, KSSJ: '14:00', JSSJ: '15:40', ZCMC: '9周' }]), jwTermCode: '20261' } };
  const sync = () => notifications.syncClassReminders(() => snapshot);
  const notices = () => [...pending.values()].filter(item => item.identifier.startsWith('school-class:')).sort((a, b) => a.trigger.date - b.trigger.date);
  assert.equal(await sync(), true);
  assert.deepEqual(notices().map(item => item.trigger.date), [monday(7, 50), monday(13, 50), monday(7, 50) + 604800000]);
  assert.equal(notices()[0].content.title, '合成课程');
  assert.equal(notices()[0].content.autoDismiss, false);
  assert.equal(notices()[0].content.data.room, '101、102');
  assert.equal(notices()[0].content.data.startAt, monday(8));
  assert.equal(notices()[0].content.data.at, monday(7, 50));
  assert.equal(notices()[0].content.body, '101、102 8:00');
  const previous = notices();
  assert.equal(await sync(), true);
  assert.deepEqual(notices(), previous, 'unchanged future arrangements remain scheduled');
  previous[0].content.autoDismiss = true;
  await sync();
  assert.equal(notices()[0].content.autoDismiss, false, 'an existing auto-dismiss plan is replaced');
  snapshot = { ...snapshot, loggingIn: true };
  await sync();
  assert.deepEqual(notices().map(item => item.identifier), previous.map(item => item.identifier), 'an account operation does not cancel the current plan in advance');
  await notifications.settleClassAccount();
  assert.equal(notices().length, 3);
  assert.equal(delivered.size, 1, 'account staging preserves schedules and active progress');
  snapshot = { ...snapshot, loggingIn: false };
  await sync();
  assert.deepEqual(notices().map(item => item.identifier), previous.map(item => item.identifier));
  assert.equal(delivered.size, 1);
  snapshot = { ...snapshot, classReminderMinutes: 45 };
  await sync();
  assert.deepEqual(notices().map(item => item.trigger.date), [monday(7, 15), monday(13, 15), monday(7, 15) + 604800000]);
  assert.deepEqual(notices().map(item => item.identifier), previous.map(item => item.identifier), "changing lead time keeps the occurrence identity");
  snapshot = { ...snapshot, loggingIn: true };
  await notifications.settleClassAccount();
  const due = notices()[0];
  now = due.trigger.date + 1;
  snapshot = { ...snapshot, loggingIn: false };
  await sync();
  assert.ok(pending.has(due.identifier), 'a delayed native notification remains pending before class starts');
  cancelled.length = 0;
  snapshot = { ...snapshot, schedule: { ...snapshot.schedule, rows: snapshot.schedule.rows.map(item => ({ ...item, JSXM: '教师丙' })) } };
  await sync();
  assert.strictEqual(pending.get(due.identifier), due, 'teacher changes no longer affect the notice');
  snapshot = { ...snapshot, schedule: { ...snapshot.schedule, rows: snapshot.schedule.rows.map(item => ({ ...item, JASMC: '103' })) } };
  await sync();
  assert.deepEqual(cancelled, [], 'a content update replaces the existing alarm without cancellation');
  assert.equal(pending.get(due.identifier).trigger.date, due.trigger.date);
  assert.equal(pending.get(due.identifier).content.body, '103 8:00');
  pending.delete(due.identifier);
  delivered.add(due.identifier);
  await sync();
  assert.equal(notices().length, 2, 'the reminder fired while login was open');
  assert.equal(delivered.size, 2);
  snapshot = { ...snapshot, classReminders: false };
  assert.equal(await sync(), true);
  assert.equal(notices().length, 0);
  assert.equal(delivered.size, 2, 'disabling preserves displayed class reminders');
  snapshot = { ...snapshot, classReminders: true };
  snapshot = { ...snapshot, account: { lntId: 42 } };
  await notifications.settleClassAccount(42);
  await sync();
  assert.ok(notices().every(item => item.content.data.accountId === 42));
  assert.equal(delivered.size, 0, 'old delivered progress is dismissed after account selection commits');
  snapshot = { ...snapshot, classReminders: false };
  assert.equal(await sync(), true);
  assert.equal(notices().length, 0);
  assert.equal(pending.get(other.identifier), other);
});

test('debug reminder buttons deliver isolated synthetic system notifications on the real channels immediately', async () => {
  const platform = { OS: 'android' }, sent = [], channels = [];
  let granted = true, importance = 3;
  const now = monday(8);
  class TestDate extends Date { static now() { return now; } }
  const api = {
    AndroidImportance: { DEFAULT: 3, NONE: 0 }, AndroidNotificationVisibility: { PRIVATE: 0 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationChannelAsync: async (id, options) => { channels.push([id, options.name, options.importance]); return { importance }; },
    getNotificationChannelAsync: async () => ({ importance }),
    getPermissionsAsync: async () => ({ granted }),
    requestPermissionsAsync: async () => ({ granted }),
    scheduleNotificationAsync: async item => { sent.push(item); },
  };
  const { sendTestReminder } = load('../src/test-reminders.ts', {
    'react-native': { Platform: platform }, 'expo-notifications': api, './learning-model': learningModel,
  }, { Date: TestDate });
  for (const kind of ['attendance', 'exam', 'class']) assert.equal(await sendTestReminder(kind), true);
  assert.deepEqual(channels.map(item => item[0]), ['school-attendance', 'school-exam', 'school-class']);
  assert.deepEqual(channels.map(item => item[2]), [3, 3, 3]);
  assert.equal(sent.length, 3);
  for (const item of sent) {
    assert.match(item.identifier, /^test-reminder:/);
    assert.equal(item.trigger.type, undefined);
    assert.equal(item.trigger.date, undefined);
    assert.equal(item.content.data.at, now);
    assert.equal(item.content.autoDismiss, false);
    assert.equal(item.content.data.accountId, undefined);
    assert.equal(item.content.data.rollcallId, undefined);
  }
  assert.deepEqual(sent.map(item => item.trigger.channelId), channels.map(item => item[0]));
  assert.equal(sent[0].content.data.source, 'school');
  assert.equal(sent[0].content.body, '数字签到');
  assert.equal(sent[1].content.data.source, 'school-exam');
  assert.equal(sent[1].content.data.time, '09:00-10:30');
  assert.equal(sent[1].content.data.room, '测试考场');
  assert.equal(sent[2].content.data.source, 'school-class');
  assert.equal(sent[2].content.data.startAt - sent[2].content.data.at, 120000);
  assert.equal(sent[2].content.data.room, '测试教室');
  assert.equal(sent[2].content.body, '测试教室 8:02');
  importance = 0;
  assert.equal(await sendTestReminder('exam'), false);
  granted = false;
  assert.equal(await sendTestReminder('attendance'), false);
  platform.OS = 'web';
  assert.equal(await sendTestReminder('class'), false);
  assert.equal(sent.length, 3);
});

test('T39 notification taps during demo never open or queue a real school route', async () => {
  let listener, last, cleanup, demo = true;
  const routes = [];
  const bridge = load('../src/notification-bridge.tsx', {
    react: { useEffect: effect => { cleanup = effect(); } }, 'react-native': { Platform: { OS: 'android' } },
    'expo-router': { router: { push: route => routes.push(route) }, useRootNavigationState: () => ({ key: 'root' }) },
    './learning-context': { useLearning: () => ({ demo, data: { ready: true } }) },
    './school-reminder-device': { schoolLearning: { getSnapshot: () => ({ authenticated: true, account: { lntId: 41 } }) } },
    './runtime-logger': { logRuntime: () => {} },
    'expo-notifications': { DEFAULT_ACTION_IDENTIFIER: 'default',
      addNotificationResponseReceivedListener(callback) { listener = callback; return { remove() {} }; },
      getLastNotificationResponse: () => last, clearLastNotificationResponse() { last = null; },
    },
  });
  bridge.NotificationBridge(); await flush();
  const tap = source => listener(last = { actionIdentifier: 'default', notification: {
    date: monday(10), request: { identifier: source, content: { data: { source, rollcallId: '81', accountId: 41 } } },
  } });
  tap('school'); tap('school-exam');
  assert.deepEqual(routes, []);
  assert.equal(last, null);
  cleanup();
  demo = false;
  bridge.NotificationBridge(); await flush();
  assert.deepEqual(routes, []);
  tap('school-exam');
  assert.deepEqual(routes, ['/exams']);
});
