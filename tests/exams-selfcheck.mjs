import assert from 'node:assert/strict';
import { test } from 'node:test';
import { examTermCode, examsFrom } from '../src/exams.ts';

const inactiveExamDevice = {
  readExams: async () => assert.fail('This operation does not read exam arrangements'),
  saveExams: async () => assert.fail('This operation does not write exam arrangements'),
};

test('exam term follows active academic term beyond teaching weeks', () => {
  assert.equal(examTermCode('20261'), '2026-2027-1');
  assert.equal(examTermCode('20262'), '2026-2027-2');
  assert.throws(() => examTermCode('未知学期'));
});

test('scheduled exam rows preserve the school date and time; valid empty differs from failure', () => {
  const term = '2026-2027-1';
  const row = { KSRWID: '1', XH: 'synthetic', XNXQDM: term, SFAPSJ: '1', KCM: '合成考试', KSRQ: '2027-01-05', KSSJMS: '2027-01-05 08:00-10:00(星期二)', JASMC: '教学楼', ZWH: '10' };
  const response = rows => ({ code: '0', datas: { cxxsksap: { rows, totalSize: rows.length } } });
  assert.deepEqual(examsFrom(response([row]), term, 'synthetic'), [{ id: '1', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '教学楼', startAt: Date.parse('2027-01-05T08:00:00+08:00') }]);
  assert.equal(examsFrom(response([{ ...row, KSSJMS: '08:00-10:00' }]), term, 'synthetic')[0].time, '08:00-10:00');
  assert.deepEqual(examsFrom(response([]), term, 'synthetic'), []);
  assert.throws(() => examsFrom(response([{ ...row, XH: 'different' }]), term, 'synthetic'));
  assert.throws(() => examsFrom(response([{ ...row, KSRQ: '2027-02-31' }]), term, 'synthetic'));
  assert.throws(() => examsFrom(response([{ ...row, KSSJMS: '2027-01-05 10:00-08:00(星期二)' }]), term, 'synthetic'));
  assert.throws(() => examsFrom({ code: '403' }, term, 'synthetic'));
});
import { defaultExamOffsets, examReminderPlan } from '../src/exams.ts';

test('reconciliation plans selected offsets for exams that have not started in China time', () => {
  const startAt = Date.parse('2027-01-05T08:00:00+08:00');
  const exam = { id: '1', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '教学楼', startAt };
  assert.deepEqual(defaultExamOffsets, [60, 1440]);
  const plan = examReminderPlan(42, [exam], [15, 30, 60, 1440], startAt - 45 * 60000);
  assert.deepEqual(plan.map(item => [item.identifier, item.at]), [
    ['school-exam:42:1:1440', startAt - 1440 * 60000],
    ['school-exam:42:1:60', startAt - 60 * 60000],
    ['school-exam:42:1:30', startAt - 30 * 60000],
    ['school-exam:42:1:15', startAt - 15 * 60000],
  ]);
  assert.deepEqual(examReminderPlan(null, [exam], [15], startAt - 3600000), []);
  let examReads = 0;
  const unusedExams = Array.from({ length: 24 }, (_, i) => ({ ...exam, id: String(i), get startAt() { examReads++; return startAt; } }));
  assert.deepEqual(examReminderPlan(42, unusedExams, [], startAt - 3600000), []);
  assert.equal(examReads, 0, 'empty offsets need no exam start times');
  assert.deepEqual(examReminderPlan(42, [exam], [15], startAt), []);
});

import { createLearning, defaultSettings, settingsFrom } from '../src/learning.ts';

test('exam refresh is independent, persists the selected account and retains cache on failure', async () => {
  const account = { lntId: 42, studentNumber: 'synthetic', name: '合成用户' };
  const exam = { id: '1', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '教学楼', startAt: Date.parse('2027-01-05T08:00:00+08:00') };
  let cached = null, fail = false;
  const device = {
    load: async () => ({ learning: { version: 1, account, todos: [], todosAt: 1000, term: null, courses: [], coursesAt: null, schedule: null, scheduleAt: null, history: [], historyAt: null, rollcalls: [], rollcallsAt: null, attendance: {} }, account, selected: account, accounts: [account], settings: defaultSettings(), exams: cached }),
    read: async action => {
      if (action === 'jwTerms') return { code: 'fixture-status', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: '秋季', XNXQYWMC: 'Fall' }] } } };
      assert.equal(action, 'jwWeek');
      return { success: true, currentZc: '8', zcList: [{ ZC: 8 }] };
    },
    readExams: async (owner, term) => { assert.equal(owner.lntId, 42); assert.equal(term, '20261'); if (fail) throw Error('NETWORK'); return { term: '2026-2027-1', rows: [exam] }; },
    saveExams: async (owner, value) => { assert.equal(owner.lntId, 42); cached = value; },
  };
  const learning = createLearning(device, () => 2000);
  await learning.restore();
  assert.equal(await learning.refreshExams(), true);
  assert.deepEqual(learning.getSnapshot().exams.rows, [exam]);
  fail = true;
  assert.equal(await learning.refreshExams(), false);
  assert.ok(learning.getSnapshot().examMessage);
  assert.deepEqual(learning.getSnapshot().exams.rows, [exam]);
  const reopened = createLearning(device);
  await reopened.restore();
  assert.deepEqual(reopened.getSnapshot().exams.rows, [exam]);
});

import { reconcileExamSchedules } from '../src/exams.ts';

test('reconciliation cancels changed and foreign-account schedules without affecting attendance', async () => {
  const calls = [];
  const startAt = Date.parse('2027-01-05T08:00:00+08:00');
  const exam = { id: '1', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '教学楼', startAt };
  const plan = examReminderPlan(42, [exam], [60], startAt - 7200000);
  await reconcileExamSchedules(plan, [
    { identifier: 'school-exam:41:1:60', at: plan[0].at },
    { identifier: plan[0].identifier, at: plan[0].at - 60000 },
    { identifier: 'school-attendance:42:1', at: plan[0].at },
  ], async id => calls.push(['cancel', id]), async item => calls.push(['schedule', item.identifier]));
  assert.deepEqual(calls, [['cancel', 'school-exam:41:1:60'], ['cancel', 'school-exam:42:1:60'], ['schedule', 'school-exam:42:1:60']]);
});

test('account switch waits for an in-flight exam reminder before selection', async () => {
  const account = { lntId: 41, studentNumber: 'synthetic', name: '合成账号' };
  const target = { ...account, lntId: 42 };
  const settings = defaultSettings();
  const exams = { term: '2026-2027-1', rows: [{ id: 'exam', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '', startAt: Date.parse('2027-01-05T08:00:00+08:00') }] };
  const accounts = [account, target];
  const snapshot = (selected, cache) => ({ account: selected, selected, accounts, settings, learning: null, exams: cache });
  let release, selected = false;
  const scheduled = new Set();
  const pending = new Promise(resolve => { release = () => { scheduled.add('school-exam:41:exam:60'); resolve(); }; });
  const device = {
    load: async () => snapshot(account, exams),
    ...inactiveExamDevice,
    select: async () => { selected = true; assert.equal(scheduled.size, 1); return snapshot(target, null); },
    read: async () => { throw Error('OFFLINE'); },
  };
  const learning = createLearning(device, Date.now, () => false, async () => {}, async owner => {
    if (owner === undefined) await pending;
  });
  await learning.restore();
  const switching = learning.selectAccount(42);
  await new Promise(resolve => setImmediate(resolve));
  const selectedEarly = selected;
  release();
  assert.equal(await switching, true);
  assert.equal(selectedEarly, false);
  assert.equal(scheduled.size, 1);
});

test('rapid exam offset updates compose inside the settings write queue', async () => {
  const settings = defaultSettings();
  let saved = settings;
  const learning = createLearning({
    ...inactiveExamDevice,
    load: async () => ({ learning: null, account: null, selected: null, accounts: [], settings: saved }),
    saveSettings: async patch => (saved = { ...saved, ...patch }),
  });
  await learning.restore();
  await Promise.all([
    learning.setSettings(current => ({ examOffsets: [...current.examOffsets, 15] })),
    learning.setSettings(current => ({ examOffsets: [...current.examOffsets, 30] })),
  ]);
  assert.deepEqual(learning.getSnapshot().examOffsets, [60, 1440, 15, 30]);
});

test('exam reminder defaults and current settings keep the selected offsets independent of enabled state', () => {
  const initial = defaultSettings();
  assert.equal(initial.examReminders, false);
  assert.deepEqual(initial.examOffsets, [60, 1440]);
  const { examReminders, ...old } = initial;
  assert.throws(() => settingsFrom(old), /INVALID_SETTINGS/);
  assert.throws(() => settingsFrom({ ...initial, examOffsets: [] }), /INVALID_SETTINGS/);
  const disabled = settingsFrom({ ...initial, examOffsets: [15, 30] });
  assert.equal(disabled.examReminders, false);
  assert.deepEqual(settingsFrom({ ...disabled, examReminders: true }).examOffsets, [15, 30]);
});

test('removing an inactive account preserves current scheduled reminders', async () => {
  const account = { lntId: 41, studentNumber: 'synthetic', name: '合成账号' };
  const other = { ...account, lntId: 42 };
  const settings = defaultSettings();
  let accounts = [account, other], current = account, cleared = 0;
  const state = () => ({ account: current, selected: current, accounts, settings, learning: null });
  const store = createLearning({
    ...inactiveExamDevice,
    load: async () => state(),
    remove: async ids => {
      accounts = accounts.filter(item => !ids.includes(item.lntId));
      if (ids.includes(current.lntId)) current = accounts[0] ?? null;
      return state();
    },
  }, Date.now, () => false, async () => {}, async owner => { if (owner === undefined) cleared++; });
  await store.restore();
  assert.equal(await store.logout([42]), true);
  assert.equal(cleared, 0);
  assert.equal(store.getSnapshot().account.lntId, 41);
  assert.equal(await store.logout([41]), true);
  assert.equal(cleared, 1);
});
