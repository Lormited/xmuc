import assert from 'node:assert/strict';
import { test } from 'node:test';
import { todayAttendanceStatuses, createLearning, defaultSettings, historyView } from '../src/learning.ts';
import { historyLabel, todayAttendanceLabel, historyOnDay } from '../src/learning-model.ts';
import { currentCourseIndex, schoolScheduleView, schoolWeekday } from '../src/schedule.ts';
import { configureRuntimeLogger } from '../src/runtime-logger.ts';
import { examTermCode } from '../src/exams.ts';

const course = { id: 3, course_code: '001-A', name: '学校课程', semester_id: 9 };
const otherCourse = { ...course, id: 4, name: '另一课程' };
const term = { id: 9, name: '秋季学期' };
const record = { rollcall_id: 11, student_rollcall_id: 111, rollcall_time: '2026-11-08T08:00:00+08:00', title: '课堂签到', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null, is_number: true, is_radar: false, type: 'manual', rollcall_status: 'closed', is_expired: true };
const scheduleRow = { WID: 'row-1', BJDM: '001-A', KCMC: '学校课程', JASMC: '教学楼 101', JSXM: '张老师', XQ: 2, KSJCDM: 1, JSJCDM: 1, KSSJ: '0800', JSSJ: '0845', ZCMC: '8周', JCFADM: 'a' };
const saved = { version: 1, account: { lntId: 42, studentNumber: '001234', name: '测试同学' }, todos: [], todosAt: 1000, term, courses: [course, otherCourse], coursesAt: 1000,
  schedule: null, scheduleAt: null, history: [], historyAt: null, rollcalls: [], attendance: {}, refreshSchedule: false };
const otherAccount = { lntId: 99, studentNumber: '009999', name: '另一同学' };
const loginCredentials = { username: 'fixture', password: 'fixture' };
const tick = () => new Promise(resolve => setImmediate(resolve));
test('ordinary refresh reads each scheduled course once and replaces only its current-day records', async () => {
  const date = new Date('2026-11-10T12:00:00+08:00'), timestamp = date.getTime();
  const row = { ...scheduleRow, KSSJ: '08:00', JSSJ: '08:45' };
  const today = { rollcall_id: 22, rollcall_time: '2026-11-10T08:15:00+08:00',
    status: 'on_call_arrive_late', student_status_detail: '晚到', type: 'qr_rollcall' };
  const history = [
    { student_rollcall_id: 222, title: '课堂签到', student_status: 'on_call',
      ...today, course_id: 3, course_name: course.name },
    { ...record, course_id: 3, course_name: course.name },
    { ...record, course_id: 4, course_name: otherCourse.name, rollcall_id: 21, rollcall_time: '2026-11-10T09:00:00+08:00' },
  ];
  const f = fixture(JSON.stringify({ ...saved, courses: [course, { ...otherCourse, course_code: '002-A' }], history, historyAt: 1000,
    schedule: { jwTermCode: '20261', name: '秋季', currentWeek: 8, weeks: [8], weekAt: timestamp, rows: [row, { ...row, WID: 'row-2', KSSJ: '10:00', JSSJ: '10:45', KSJCDM: 3, JSJCDM: 3 }] }, scheduleAt: timestamp }));
  const read = f.device.read;
  f.device.read = async (action, params) => {
    if (action === 'courses') return { courses: [course, { ...otherCourse, course_code: '002-A' }] };
    if (action === 'history') {
      f.calls.push([action, params]);
      return { rollcalls: [today, { ...record, rollcall_id: 23 }] };
    }
    return read(action, params);
  };
  const learning = createLearning(f.device, () => timestamp);
  await learning.restore();
  const display = snapshot => {
    const timetable = schoolScheduleView(snapshot, date);
    const sessions = timetable.sessionsForWeek(timetable.currentWeek);
    return {
      history: snapshot.history.map(historyView),
      labels: [...todayAttendanceStatuses(sessions, snapshot.history, snapshot.rollcalls, date, snapshot.rollcallsAt).values()]
        .map(status => todayAttendanceLabel[status]),
    };
  };
  const before = display(learning.getSnapshot());
  assert.deepEqual(before.history.map(({ id, status }) => [id, historyLabel(status)]),
    [['4:21', '已签到'], ['3:22', '迟到'], ['3:11', '已签到']]);
  assert.deepEqual(before.labels, ['已签到']);
  assert.equal(await learning.refresh(), true);
  assert.deepEqual(f.calls.filter(([action]) => action === 'history'), [['history', { courseId: 3 }]]);
  assert.deepEqual(learning.getSnapshot().history.map(item => item.rollcall_id), [21, 22, 11]);
  assert.deepEqual(JSON.parse(f.stored()).history, learning.getSnapshot().history);
  assert.ok(JSON.parse(f.stored()).history.every(item =>
    !('student_rollcall_id' in item || 'student_status' in item || 'title' in item)));
  assert.deepEqual(display(learning.getSnapshot()), before);
  const reopened = fixture(f.stored()).learning;
  await reopened.restore();
  assert.deepEqual(display(reopened.getSnapshot()), before);
  const previous = f.stored(), snapshot = learning.getSnapshot(), successfulRead = f.device.read;
  f.device.read = (action, params) => action === 'history' ? Promise.reject(Error('NETWORK')) : successfulRead(action, params);
  assert.equal(await learning.refresh(), false);
  assert.equal(f.stored(), previous);
  assert.deepEqual(learning.getSnapshot().history, snapshot.history);
  assert.equal(learning.getSnapshot().message, '网络连接失败');
});
test('ordinary history refresh constructs only Beijing-day records and sorts the merged collection once', async t => {
  const now = Date.parse('2026-11-10T12:00:00+08:00');
  const distinctCourse = { ...otherCourse, course_code: '002-A' };
  const row = { ...scheduleRow, KSSJ: '08:00', JSSJ: '08:45' };
  const history = [
    { ...record, course_id: 3, course_name: course.name },
    { ...record, course_id: 3, course_name: course.name, rollcall_id: 20, rollcall_time: '2026-11-10T08:08:00+08:00' },
  ];
  const f = fixture(JSON.stringify({ ...saved, courses: [course, distinctCourse], history, historyAt: 1000,
    schedule: { jwTermCode: '20261', name: '秋季', currentWeek: 8, weeks: [8], weekAt: now,
      rows: [row, { ...row, WID: 'row-2', BJDM: '002-A' }] }, scheduleAt: now }));
  const { read, save } = f.device;
  let unusedFieldReads = 0, writes = 0;
  const tracked = (rollcall_id, rollcall_time) => ({
    ...record, rollcall_id, rollcall_time,
    get rollcall_status() { unusedFieldReads++; return 'closed'; },
  });
  const responses = new Map([
    [3, [tracked(31, '2026-11-09T15:59:00Z'), tracked(32, '2026-11-10T02:15:00Z'), tracked(33, '2026-11-09T16:00:00Z')]],
    [4, [tracked(41, '2026-11-08T09:00:00+08:00'), tracked(42, '2026-11-10T10:15:00+08:00')]],
  ]);
  responses.get(3)[1].status = 'on_personal_leave';
  f.device.read = async (action, params) => {
    if (action === 'courses') return { courses: [course, distinctCourse] };
    if (action === 'history') {
      f.calls.push([action, params]);
      return { rollcalls: responses.get(params.courseId) };
    }
    return read(action, params);
  };
  f.device.save = async value => { writes++; return save(value); };
  const learning = createLearning(f.device, () => now);
  await learning.restore();
  const sorted = [], sort = Array.prototype.sort;
  Array.prototype.sort = function (compare) {
    if (this[0]?.rollcall_time) sorted.push(this.length);
    return sort.call(this, compare);
  };
  let ordinaryWork, fullWork;
  try {
    assert.equal(await learning.refresh(), true);
    assert.deepEqual(f.calls.filter(([action]) => action === 'history'), [['history', { courseId: 3 }], ['history', { courseId: 4 }]]);
    assert.deepEqual(learning.getSnapshot().history.map(item => item.rollcall_id), [32, 42, 33, 11]);
    assert.equal(historyLabel(historyView(learning.getSnapshot().history[0]).status), '未知');
    assert.deepEqual(JSON.parse(f.stored()).history, learning.getSnapshot().history);
    assert.equal(writes, 1);
    ordinaryWork = { unusedFieldReads, sorted: [...sorted] };

    const previous = f.stored(), before = learning.getSnapshot();
    responses.get(3)[0].status = 0;
    assert.equal(await learning.refresh(), false);
    assert.equal(f.stored(), previous);
    assert.deepEqual(learning.getSnapshot().history, before.history);
    assert.equal(writes, 2);
    responses.get(3)[0].status = 'on_call_fine';

    unusedFieldReads = 0; sorted.length = 0;
    assert.equal(await learning.refreshHistory(), true);
    assert.deepEqual(learning.getSnapshot().history.map(item => item.rollcall_id), [32, 42, 33, 31, 41]);
    assert.deepEqual(JSON.parse(f.stored()).history, learning.getSnapshot().history);
    assert.equal(writes, 3);
    fullWork = { unusedFieldReads, sorted: [...sorted] };
  } finally { Array.prototype.sort = sort; }
  t.diagnostic('ordinary history work: ' + JSON.stringify(ordinaryWork));
  t.diagnostic('full history work: ' + JSON.stringify(fullWork));
  assert.deepEqual(ordinaryWork, { unusedFieldReads: 0, sorted: [4] });
  assert.deepEqual(fullWork, { unusedFieldReads: 0, sorted: [5] });
});

test('ordinary refresh and today selection share the Xiamen Monday and teaching week across timezones', async () => {
  const anchor = Date.parse('2026-11-09T19:00:00+08:00');
  const now = Date.parse('2026-11-16T09:40:00+08:00');
  const first = { ...scheduleRow, XQ: 1, ZCMC: '9周', KSSJ: '08:00', JSSJ: '09:40' };
  const rows = [first, { ...first, WID: 'next', KSSJ: '10:00', JSSJ: '10:45', KSJCDM: 3, JSJCDM: 3 }];
  const schedule = { jwTermCode: '20261', name: '秋季', currentWeek: 8, weeks: [8, 9], weekAt: anchor, rows };
  const distinctCourse = { ...otherCourse, course_code: '002-A' };
  const f = fixture(JSON.stringify({ ...saved, courses: [course, distinctCourse], schedule, scheduleAt: anchor }));
  const read = f.device.read;
  f.device.read = async (action, params) => {
    if (action === 'courses') return { courses: [course, distinctCourse] };
    if (action === 'history') {
      f.calls.push([action, params]);
      return { rollcalls: [{ ...record, rollcall_time: '2026-11-16T08:15:00+08:00' }] };
    }
    return read(action, params);
  };
  const learning = createLearning(f.device, () => now);
  await learning.restore();
  assert.equal(await learning.refresh(), true);
  const snapshot = learning.getSnapshot();
  assert.equal(snapshot.homeRefreshAt.getTime(), now);
  assert.deepEqual(f.calls.filter(([action]) => action === 'history'), [['history', { courseId: 3 }]]);
  const date = snapshot.homeRefreshAt, timetable = schoolScheduleView(snapshot, date);
  assert.equal(timetable.currentWeek, 9);
  assert.equal(schoolWeekday(date), 0);
  const sessions = timetable.sessionsForWeek(9).filter(session => session.day === schoolWeekday(date));
  assert.equal(currentCourseIndex(sessions, date), 1);
  assert.deepEqual([...todayAttendanceStatuses(sessions, snapshot.history, [], date, snapshot.rollcallsAt)], [[sessions[0].id, 'signed']]);
});
test('today card status matches a single course that day or a unique period for repeated sessions', () => {
  const day = new Date('2026-11-10T12:00:00+08:00');
  const session = { id: 'morning', courseId: '3', day: 1, start: 0, length: 1, time: '08:00 — 08:45' };
  const sessions = [session, { ...session, id: 'later', start: 2, time: '10:00 — 10:45' },
    { ...session, id: 'other', courseId: '4' }];
  const history = [{ ...record, course_id: 3, course_name: course.name, rollcall_time: '2026-11-10T00:15:00Z' }];
  const statuses = (sessions, history, rollcalls = [], rollcallsAt = day.getTime()) => [...todayAttendanceStatuses(sessions, history, rollcalls, day, rollcallsAt)];
  assert.deepEqual(statuses(sessions, history), [['morning', 'signed']]);
  const early = [{ ...history[0], rollcall_time: '2026-11-10T07:50:00+08:00' }];
  assert.deepEqual(statuses([session], early), [['morning', 'signed']]);
  assert.deepEqual(statuses(sessions, early), []);
  assert.deepEqual(statuses([...sessions, { ...session, id: 'overlap', time: '08:10 — 09:00' }], history), []);
  for (const changed of [{ rollcall_time: '2026-11-09T00:15:00Z' }, { rollcall_time: '2026-11-10T00:45:01Z' }, { rollcall_time: '2026-11-10T08:15:00' }, { course_id: 7 }]) {
    assert.deepEqual(statuses(sessions, [{ ...history[0], ...changed }]), []);
  }
  const late = { ...history[0], status: 'on_call_arrive_late' };
  const absent = { ...history[0], status: 'absent' };
  assert.equal(historyLabel(historyView(late).status), '迟到');
  assert.deepEqual(statuses(sessions, [late]), [['morning', 'signed']]);
  assert.deepEqual(statuses(sessions, [absent]), [['morning', 'not-signed']]);
  assert.deepEqual(statuses(sessions, [late, absent, ...history]), [['morning', 'not-signed']]);
  assert.deepEqual(statuses(sessions, [...history, absent, late]), [['morning', 'not-signed']]);
  const unknown = { ...history[0], status: 'on_sick_leave' };
  assert.equal(historyLabel(historyView(unknown).status), '未知');
  assert.equal(historyLabel(historyView({ ...unknown, status: 'future_status' }).status), '未知');
  assert.equal(todayAttendanceLabel.unknown, '未知');
  assert.deepEqual(statuses(sessions, [unknown]), [['morning', 'unknown']]);
  assert.deepEqual(statuses(sessions, [late, unknown]), [['morning', 'unknown']]);
  assert.deepEqual(statuses(sessions, [unknown, late]), [['morning', 'unknown']]);
  assert.deepEqual(statuses(sessions, [unknown, absent]), [['morning', 'not-signed']]);
  assert.deepEqual(statuses(sessions, [absent, unknown]), [['morning', 'not-signed']]);
  const active = { id: '11', courseId: '3', time: history[0].rollcall_time };
  assert.deepEqual(statuses(sessions, [unknown], [active]), [['morning', 'unknown']]);
  assert.deepEqual(statuses(sessions, [unknown], [{ ...active, id: '12' }]), [['morning', 'not-signed']]);
  assert.deepEqual(statuses(sessions, [], [active]), [['morning', 'not-signed']]);
  assert.deepEqual(statuses(sessions, history, [active]), [['morning', 'signed']]);
  assert.deepEqual(statuses(sessions, history, [{ ...active, id: '12' }]), [['morning', 'not-signed']]);
  assert.deepEqual(statuses(sessions, history, [{ ...active, id: '12', time: '2026-11-10T10:15:00+08:00' }]), [['morning', 'signed'], ['later', 'not-signed']]);
  assert.deepEqual(statuses(sessions, [], [{ ...active, courseId: '4', time: '' }]), [['other', 'not-signed']]);
  assert.deepEqual(statuses(sessions, [], [{ ...active, courseId: '4', time: '' }], Date.parse('2026-11-09T23:59:00+08:00')), []);
  assert.deepEqual(statuses(sessions, [], [{ ...active, courseId: '4', time: '' }], null), []);
  assert.deepEqual(statuses(sessions, [], [active], null), [['morning', 'not-signed']]);
  assert.deepEqual(statuses(sessions, [], [{ ...active, time: '' }]), []);
  assert.deepEqual(statuses(sessions, []), []);
});
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(raw = JSON.stringify(saved), account = JSON.parse(raw)?.account ?? null) {
  const calls = [];
  const sessions = { lnt: { system: 'lnt' }, jw: { system: 'jw' } };
  let loginAccount = saved.account, stagedAccount = null;
  const examCaches = new Map();
  let settings = { ...defaultSettings(), refreshSchedule: JSON.parse(raw)?.refreshSchedule ?? false };
  const snapshot = () => ({ learning: JSON.parse(raw), account, selected: account ?? JSON.parse(raw)?.account ?? null,
    accounts: account ? [account] : [], settings, exams: examCaches.get(account?.lntId) ?? null });
  const device = {
    load: async () => snapshot(),
    save: async (value, exams) => {
      assert.equal(value.account.lntId, (stagedAccount ?? account).lntId);
      raw = JSON.stringify({ ...value, refreshSchedule: settings.refreshSchedule });
      if (exams !== undefined) examCaches.set(value.account.lntId, exams);
      if (stagedAccount) { account = stagedAccount; stagedAccount = null; }
    },
    clear: async () => { raw = null; account = null; },
    saveSettings: async patch => { settings = { ...settings, ...patch }; raw = JSON.stringify({ ...JSON.parse(raw), refreshSchedule: settings.refreshSchedule }); return settings; },
    remove: async () => { raw = null; account = null; return snapshot(); },
    openSession: async (system, credentials) => {
      assert.deepEqual(credentials, loginCredentials);
      return sessions[system];
    },
    bindSessions: async (credentials, opened) => {
      assert.deepEqual(credentials, loginCredentials);
      assert.deepEqual(opened, sessions);
      stagedAccount = loginAccount;
      const previous = JSON.parse(raw);
      const learning = previous?.account?.lntId === stagedAccount.lntId ? previous : null;
      return { learning, account: stagedAccount, accounts: account ? [account] : [], settings, exams: examCaches.get(stagedAccount.lntId) ?? null };
    },
    discardLogin: async () => {
      assert.ok(stagedAccount);
      stagedAccount = null;
      return snapshot();
    },
    read: async (action, params) => {
      calls.push([action, params]);
      if (action === 'history') return { rollcalls: params.courseId === 3 ? [record] : [{ ...record, rollcall_id: 12, student_rollcall_id: 112, rollcall_time: '2026-11-08T01:00:00Z', student_status: 'absent', status: 'absent', student_status_detail: '未到课堂', is_number: false, type: 'qr_rollcall' }] };
      return { todos: { todo_list: [] }, rollcalls: { rollcalls: [] }, courses: { courses: [course, otherCourse] },
        lntTerms: { semesters: [{ id: 9, name: 'LNT 秋季', is_active: true }] },
        jwTerms: { code: '0', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: '秋季学期' }] } } }, jwWeek: { success: true, currentZc: 8, zcList: [{ ZC: 8 }] },
        jwSchedule: { success: true, pkjgList: [scheduleRow] }, jwClass: { success: true, data: [] } }[action];
    },
    readExams: async (_account, term) => ({ term: examTermCode(term), rows: [] }),
    saveExams: async (owner, exams) => {
      assert.equal(owner.lntId, account.lntId);
      examCaches.set(owner.lntId, exams);
    },
  };
  return { device, calls, loginAs: next => { loginAccount = next; }, stored: () => raw, learning: createLearning(device, () => 2000) };
}

test('cached history retains repeated records, restores course names, and rejects ambiguous or missing owners', async () => {
  const history = Array.from({ length: 2 }, () => ({ ...record, course_id: 3, course_name: '旧课程名' }));
  for (const [courses, valid] of [[[course, otherCourse], true], [[course, course], false], [[otherCourse], false]]) {
    const f = fixture(JSON.stringify({ ...saved, courses, history, historyAt: 1000 }));
    await f.learning.restore();
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.authenticated, valid);
    assert.deepEqual(snapshot.history.map(item => [item.rollcall_id, item.course_name]), valid ? [[11, course.name], [11, course.name]] : []);
  }
});

test('history refresh logs its known validation failure without disclosing the response', async () => {
  const f = fixture(), records = [];
  await f.learning.restore();
  configureRuntimeLogger((...fields) => records.push(fields));
  try {
    f.device.read = async () => ({ rollcalls: ['private-history'] });
    assert.equal(await f.learning.refreshHistory(), false);
    assert.deepEqual(records.map(([operation, result, , status, code]) => [operation, result, status, code]), [
      ['refresh-history', 'failed', null, 'INVALID_HISTORY'],
    ]);
    assert.doesNotMatch(JSON.stringify(records), /private-history/);
  } finally { configureRuntimeLogger(() => {}); }
});

test('history display uses UTC+8 dates and times and keeps actual-instant sorting', async () => {
  const cases = [
    ['2026-11-09T01:17:00Z', '2026-11-09', '09:17'],
    ['2026-11-09T00:17:00Z', '2026-11-09', '08:17'],
    ['2026-11-09T08:17:00+08:00', '2026-11-09', '08:17'],
    ['2026-11-08T16:17:00-08:00', '2026-11-09', '08:17'],
    ['2026-11-08T16:00:00Z', '2026-11-09', '00:00'],
    ['2026-11-08T15:59:00Z', '2026-11-08', '23:59'],
    ['2026-10-31T16:17:00Z', '2026-11-01', '00:17'],
    ['2026-12-31T16:17:00Z', '2027-01-01', '00:17'],
  ];
  const history = cases.map(([rollcall_time], index) => ({ ...record, course_id: 3, course_name: '学校课程', rollcall_id: index + 1, rollcall_time }));
  const items = history.map(historyView);
  assert.deepEqual(items.map(item => [item.date, item.time]), cases.map(([, date, time]) => [date, time]));
  assert.ok(items.every(item => !('at' in item)));
  const f = fixture(JSON.stringify({ ...saved, history, historyAt: 1000 }));
  await f.learning.restore();
  assert.deepEqual(f.learning.getSnapshot().history.map(item => historyView(item).id), ['3:8', '3:1', '3:2', '3:3', '3:4', '3:5', '3:6', '3:7']);
  assert.deepEqual(historyOnDay(items, '2026-11-09').map(item => item.id), ['3:1', '3:2', '3:3', '3:4', '3:5']);
  assert.deepEqual(historyOnDay(items, '2026-11-08').map(item => item.id), ['3:6']);
});

test('default today filtering uses the same UTC+8 date as displayed history', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-09T17:00:00Z') });
  const item = historyView({ ...record, course_id: 3, course_name: '学校课程', rollcall_time: '2026-11-09T16:17:00Z' });
  assert.equal(item.date, '2026-11-10');
  assert.deepEqual(historyOnDay([item]), [item]);
  t.mock.timers.setTime(Date.parse('2026-11-09T15:59:00Z'));
  assert.deepEqual(historyOnDay([item]), []);
});

test('login shares first-batch history once the complete batch is saved', async () => {
  const f = fixture(null), started = [], gates = new Map([[3, deferred()], [4, deferred()]]), saving = deferred();
  const { read, save } = f.device;
  f.device.read = async (action, params) => {
    if (action === 'history') { started.push(params); await gates.get(params.courseId).promise; }
    return read(action, params);
  };
  let writes = 0, historyFinished = false;
  f.device.save = async value => { writes++; await saving.promise; return save(value); };
  const pending = f.learning.login(loginCredentials); await tick();
  const history = f.learning.refreshHistory();
  void history.then(() => { historyFinished = true; });
  try {
    assert.deepEqual([...started], [{ courseId: 3 }, { courseId: 4 }]);
    assert.equal(f.learning.getSnapshot().authenticated, false);
    assert.equal(f.learning.getSnapshot().account, null);
    assert.equal(f.learning.getSnapshot().coursesAt, null);
    assert.equal(f.learning.getSnapshot().term, null);
    assert.equal(f.learning.getSnapshot().todosAt, null);
    assert.equal(f.learning.getSnapshot().schedule, null);
    assert.equal(f.learning.getSnapshot().scheduleAt, null);
    assert.deepEqual(f.learning.getSnapshot().rollcalls, []);
    assert.equal(f.learning.getSnapshot().historyAt, null);
    gates.get(4).resolve(); await tick();
    assert.deepEqual(f.learning.getSnapshot().history, []); assert.equal(f.stored(), null);
    gates.get(3).resolve(); await tick();
    assert.deepEqual(f.learning.getSnapshot().history, []); assert.equal(f.stored(), null);
    assert.equal(historyFinished, false);
    assert.equal(f.learning.getSnapshot().account, null);
    assert.equal((await f.device.load()).selected, null);
    saving.resolve(); assert.equal(await pending, true);
    assert.equal(await history, true);
    assert.equal(f.calls.filter(([action]) => action === 'history').length, 2);
    assert.equal(writes, 1);
    const snapshot = f.learning.getSnapshot(), cache = JSON.parse(f.stored());
    assert.deepEqual(snapshot.history.map(item => item.rollcall_id), [12, 11]);
    assert.equal(snapshot.historyAt, 2000);
    assert.equal(snapshot.historyMessage, null);
    assert.deepEqual(cache.history, snapshot.history);
    assert.equal(cache.todosAt, 2000); assert.equal(cache.coursesAt, 2000); assert.equal(cache.historyAt, 2000);
    assert.equal(cache.scheduleAt, 2000); assert.equal(cache.schedule.rows.length, 1);
    assert.deepEqual(cache.rollcalls, []); assert.equal(cache.refreshSchedule, false);
    const reopened = fixture(f.stored()); await reopened.learning.restore();
    for (const key of ['account', 'todos', 'todosAt', 'term', 'courses', 'coursesAt', 'rollcalls', 'schedule', 'scheduleAt', 'history', 'historyAt', 'attendance', 'refreshSchedule']) {
      assert.deepEqual(cache[key], snapshot[key], key);
      assert.deepEqual(reopened.learning.getSnapshot()[key], snapshot[key], key);
    }
    assert.deepEqual(reopened.learning.getSnapshot().history, snapshot.history);
    assert.equal(reopened.learning.getSnapshot().historyAt, 2000);
  } finally { for (const gate of gates.values()) gate.resolve(); saving.resolve(); await pending; }
});

test('history queries the cached course scope after a first batch fails to save', async () => {
  const sample = fixture(), saving = deferred();
  await sample.learning.restore();
  const { save } = sample.device;
  let writes = 0;
  sample.device.save = async value => {
    if (++writes === 1) { await saving.promise; throw Error('DISK'); }
    return save(value);
  };
  const login = sample.learning.login(loginCredentials); await tick();
  const history = sample.learning.refreshHistory();
  saving.resolve();
  assert.equal(await login, false);
  assert.equal(await history, true);
  assert.deepEqual(sample.learning.getSnapshot().account, saved.account);
  assert.equal(sample.learning.getSnapshot().authenticated, true);
  assert.deepEqual(sample.calls.filter(([action]) => action === 'history').map(([, params]) => params.courseId), [3, 4, 3, 4]);
  assert.equal(writes, 2);
  assert.equal(sample.learning.getSnapshot().coursesAt, 1000);
  assert.deepEqual(JSON.parse(sample.stored()).history.map(item => item.rollcall_id), [12, 11]);
});

test('session rejection during refresh keeps the saved batch and does not start history queries', async () => {
  const f = fixture(); await f.learning.restore();
  const previous = f.stored(), before = f.learning.getSnapshot(), read = f.device.read;
  f.device.read = async (action, params) => {
    if (action === 'todos') throw Object.assign(Error('AUTH_REQUIRED'), { code: 'AUTH_REQUIRED' });
    return read(action, params);
  };
  assert.equal(await f.learning.refresh(), false);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.equal(f.learning.getSnapshot().todosAt, before.todosAt);
  assert.match(f.learning.getSnapshot().message, /畅课登录失效/);
  assert.deepEqual(JSON.parse(f.stored()).todos, JSON.parse(previous).todos);
  assert.equal(JSON.parse(f.stored()).todosAt, before.todosAt);
  assert.strictEqual(f.learning.getSnapshot().account, before.account);
  assert.deepEqual(f.learning.getSnapshot().courses, before.courses);
  assert.equal(f.calls.some(([action]) => action === 'history'), false);
});

test('login history and save failures retain the batch only for the same account, including late responses', async () => {
  for (const account of [saved.account, otherAccount]) for (const failure of ['read', 'parse', 'save', 'expired']) {
    const f = await combinedFixture(true);
    assert.equal((await f.learning.submitNumber('81', '0007')).result, 'success');
    f.learning.attendanceDismissed({ openIds: [] }); await tick();
    const previous = f.stored(), before = f.learning.getSnapshot(), late = deferred(), read = f.device.read;
    f.loginAs(account);
    f.calls.length = 0;
    const historyOwners = [];
    f.device.read = async (action, params, owner) => {
      if (action === 'history') historyOwners.push(owner.lntId);
      if (action === 'history' && params.courseId === 3 && failure !== 'save') await late.promise;
      if (action === 'history' && params.courseId === 4) {
        if (failure === 'read') throw Error('NETWORK');
        if (failure === 'parse') return { rollcalls: [{ ...record, status: 0 }] };
        if (failure === 'expired') throw Object.assign(Error('private response'), { code: 'AUTH_REQUIRED' });
      }
      return read(action, params);
    };
    if (failure === 'save') f.device.save = async () => { throw Error('DISK'); };
    const pending = f.learning.login(loginCredentials);
    try {
      await tick(); late.resolve();
      const sameAccount = account === saved.account;
      assert.equal(await pending, failure !== 'save');
      const after = f.learning.getSnapshot();
      if (failure === 'save') {
        assert.equal(f.stored(), previous);
        assert.deepEqual(after.account, saved.account);
        assert.deepEqual(after.history, before.history);
      } else {
        assert.deepEqual(after.account, account);
        assert.deepEqual(after.history, sameAccount ? before.history : []);
        assert.equal(after.historyAt, sameAccount ? before.historyAt : null);
        assert.equal(after.coursesAt, 2000);
        assert.equal(after.authenticated, true);
      }
      assert.deepEqual(historyOwners, [account.lntId, account.lntId]);
      assert.match(f.learning.getSnapshot().message, { expired: /登录失效/, save: /保存失败/, read: /网络连接失败/, parse: /学校数据异常/ }[failure]);
      assert.doesNotMatch(f.learning.getSnapshot().message, /private response/);
    } finally { late.resolve(); await pending; }
  }
});

test('history reads the current courses with the bound account id, merges by time, and survives reopen and ordinary refresh', async () => {
  const f = fixture(); await f.learning.restore();
  assert.equal(await f.learning.refreshHistory(), true);
  assert.deepEqual(f.calls, [['history', { courseId: 3 }], ['history', { courseId: 4 }]]);
  const snapshot = f.learning.getSnapshot();
  assert.deepEqual(snapshot.history.map(item => [item.course_id, item.rollcall_id, item.status, item.student_status_detail]), [[4, 12, 'absent', '未到课堂'], [3, 11, 'on_call_fine', null]]);
  assert.equal(snapshot.historyAt, 2000);
  const raw = f.stored(), views = snapshot.history.map(historyView);
  assert.deepEqual(views.map(item => [item.date, item.time]), [['2026-11-08', '09:00'], ['2026-11-08', '08:00']]);
  assert.deepEqual(snapshot.history.map(historyView), views);
  assert.deepEqual(JSON.parse(raw).history.map(item => item.rollcall_time), [
    '2026-11-08T01:00:00Z', '2026-11-08T08:00:00+08:00',
  ]);
  assert.equal(f.stored(), raw, 'display never rewrites the saved school fields');
  const reopened = fixture(raw); await reopened.learning.restore();
  assert.deepEqual(reopened.learning.getSnapshot().history, snapshot.history);
  assert.deepEqual(reopened.learning.getSnapshot().history.map(historyView), views);
  assert.equal(reopened.stored(), raw, 'reopening never accumulates a display offset');
  f.calls.length = 0; assert.equal(await f.learning.refresh(), true);
  assert.equal(f.calls.some(([action]) => action === 'history'), false);
  assert.deepEqual(JSON.parse(f.stored()).history, snapshot.history);
});

test('teacher-marked late history survives school parsing and cache reopening', async () => {
  const f = fixture();
  const read = f.device.read;
  f.device.read = (action, params) => action === 'history' && params.courseId === course.id
    ? Promise.resolve({ rollcalls: [{ ...record, status: 'on_call_arrive_late' }] }) : read(action, params);
  await f.learning.restore();
  assert.equal(await f.learning.refreshHistory(), true);
  const reopened = fixture(f.stored());
  await reopened.learning.restore();
  assert.equal(historyLabel(historyView(reopened.learning.getSnapshot().history.find(item => item.course_id === course.id)).status), '迟到');
});

test('history starts every course before the first response and publishes one sorted collection after all complete', async () => {
  const f = fixture(); await f.learning.restore();
  const previous = f.stored(), started = [], gates = new Map([[3, deferred()], [4, deferred()]]), read = f.device.read;
  f.device.read = async (action, params) => {
    if (action === 'history') { started.push(params); await gates.get(params.courseId).promise; }
    return read(action, params);
  };
  const pending = f.learning.refreshHistory(); await tick();
  try {
    assert.deepEqual([...started], [{ courseId: 3 }, { courseId: 4 }]);
    gates.get(4).resolve(); await tick();
    assert.deepEqual(f.learning.getSnapshot().history, []);
    assert.equal(f.stored(), previous);
    gates.get(3).resolve(); assert.equal(await pending, true);
    assert.deepEqual(f.learning.getSnapshot().history.map(item => item.rollcall_id), [12, 11]);
    assert.equal(f.calls.filter(([action]) => action === 'history').length, 2);
  } finally { for (const gate of gates.values()) gate.resolve(); await pending; }
});

test('history waits for an ordinary batch and can still read saved course scope when that batch fails', async () => {
  const f = fixture(); await f.learning.restore();
  const gate = deferred(), read = f.device.read;
  f.device.read = async (action, params) => {
    if (action === 'todos') { await gate.promise; throw Error('HTTP_ERROR'); }
    return read(action, params);
  };
  const ordinary = f.learning.refresh(); await tick();
  const history = f.learning.refreshHistory();
  gate.resolve(); assert.equal(await ordinary, false);
  assert.equal(await history, true);
  assert.equal(f.learning.getSnapshot().history.length, 2);
  assert.equal(f.learning.getSnapshot().coursesAt, 2000);
});

test('overlapping history calls share the read and queued ordinary refresh preserves its saved result', async () => {
  const f = fixture(); await f.learning.restore();
  const gate = deferred(), read = f.device.read;
  f.device.read = async (action, params) => { if (action === 'history') await gate.promise; return read(action, params); };
  const history = f.learning.refreshHistory();
  assert.strictEqual(f.learning.refreshHistory(), history);
  const ordinary = f.learning.refresh(); await tick();
  assert.equal(f.learning.getSnapshot().historyRefreshing, true);
  assert.equal(f.learning.getSnapshot().refreshing, false);
  gate.resolve(); assert.equal(await history, true); assert.equal(await ordinary, true);
  assert.equal(f.calls.filter(([action]) => action === 'history').length, 2);
  assert.equal(JSON.parse(f.stored()).history.length, 2);
  assert.equal(f.learning.getSnapshot().historyRefreshing, false);
});

test('history errors keep the last saved collection and authentication expiry stays explicit', async () => {
  const f = fixture(); await f.learning.restore(); await f.learning.refreshHistory();
  const previous = f.stored(), before = f.learning.getSnapshot().history;
  const { read, save } = f.device;
  const invalid = [{}, { rollcalls: null }, { success: false, rollcalls: [] },
    { rollcalls: [{ ...record, rollcall_time: '2026-11-08T08:00:00' }] },
    { rollcalls: [{ ...record, rollcall_id: '11' }] }, { rollcalls: [{ ...record, status: 0 }] }];
  for (const response of invalid) {
    f.device.read = async () => response;
    assert.equal(await f.learning.refreshHistory(), false);
    assert.equal(f.stored(), previous); assert.deepEqual(f.learning.getSnapshot().history, before);
    assert.equal(f.learning.getSnapshot().historyMessage, '学校数据异常');
  }
  f.device.read = read; f.device.save = async () => { throw Error('DISK'); };
  assert.equal(await f.learning.refreshHistory(), false); assert.equal(f.stored(), previous);
  assert.match(f.learning.getSnapshot().historyMessage, /保存失败/);
  f.device.save = save; f.device.read = async () => { throw Object.assign(Error('private data'), { code: 'AUTH_REQUIRED' }); };
  assert.equal(await f.learning.refreshHistory(), false);
  assert.equal(f.learning.getSnapshot().authenticated, true); assert.ok(f.learning.getSnapshot().account);
  assert.match(f.learning.getSnapshot().historyMessage, /畅课登录失效/);
  f.device.read = read;
  assert.equal(await f.learning.refreshHistory(), true);
});

test('history waits for parallel peers and gives a late login failure priority over an earlier read error', async () => {
  for (const failure of [{ code: 'AUTH_REQUIRED' }, { code: 'HTTP_ERROR' }]) {
    const f = fixture(); await f.learning.restore(); await f.learning.refreshHistory();
    const previous = f.stored(), before = f.learning.getSnapshot(), late = deferred(), started = [];
    f.device.read = async (action, params) => {
      assert.equal(action, 'history');
      started.push(params.courseId);
      if (params.courseId === 3) throw Object.assign(Error('private response'), { code: 'HTTP_ERROR', system: 'lnt' });
      await late.promise;
      throw Object.assign(Error('private response'), { ...failure, system: 'lnt' });
    };
    const pending = f.learning.refreshHistory();
    try {
      await tick();
      assert.deepEqual(started, [3, 4]);
      assert.equal(f.learning.getSnapshot().historyRefreshing, true);
    } finally { late.resolve(); await pending; }
    assert.equal(await pending, false);
    const after = f.learning.getSnapshot();
    assert.equal(after.authenticated, true);
    assert.strictEqual(after.account, before.account);
    assert.match(after.historyMessage, failure.code === 'AUTH_REQUIRED' ? /畅课登录失效/ : /学校服务异常/);
    assert.strictEqual(after.history, before.history);
    assert.equal(after.historyAt, before.historyAt);
    assert.equal(f.stored(), previous);
  }
});

test('logout and replacement login cannot be undone by late history reads or writes', async () => {
  for (const phase of ['read', 'save']) {
    const f = fixture(); await f.learning.restore();
    const gate = deferred(), { read, save } = f.device;
    if (phase === 'read') f.device.read = async (action, params) => { if (action === 'history') await gate.promise; return read(action, params); };
    else f.device.save = async value => { await gate.promise; return save(value); };
    const pending = f.learning.refreshHistory(); await tick();
    const logout = f.learning.logout();
    assert.deepEqual(f.learning.getSnapshot().history, []);
    gate.resolve(); assert.equal(await pending, false); assert.equal(await logout, true);
    assert.equal(f.stored(), null); assert.deepEqual(f.learning.getSnapshot().history, []);
  }
  const f = fixture(); await f.learning.restore();
  const gate = deferred(), read = f.device.read;
  f.device.read = async (action, params) => { if (action === 'history') await gate.promise; return read(action, params); };
  const pending = f.learning.refreshHistory(); await tick();
  f.loginAs(otherAccount);
  f.device.read = async (action, params, owner) => action === 'history' && owner.lntId === otherAccount.lntId ? { rollcalls: [] } : read(action, params);
  assert.equal(await f.learning.login(loginCredentials), true);
  gate.resolve(); assert.equal(await pending, false);
  assert.equal(f.learning.getSnapshot().account.lntId, 99); assert.deepEqual(JSON.parse(f.stored()).history, []);
});

test('account removal waits for an active login to finish', async () => {
  for (const phase of ['read', 'save']) {
    const f = fixture(); await f.learning.restore();
    const gate = deferred(), { read, save } = f.device;
    if (phase === 'read') f.device.read = async (action, params) => {
      if (action === 'history') await gate.promise;
      return read(action, params);
    };
    else f.device.save = async value => { await gate.promise; return save(value); };
    const pending = f.learning.login(loginCredentials); await tick();
    assert.strictEqual(f.learning.login(loginCredentials), pending);
    const logout = f.learning.logout();
    try {
      assert.equal(f.learning.getSnapshot().authenticated, true);
      assert.equal(await logout, false);
      gate.resolve(); assert.equal(await pending, true); assert.equal(await f.learning.logout(), true);
      assert.equal(f.learning.getSnapshot().account, null);
      assert.deepEqual(f.learning.getSnapshot().history, []); assert.equal(f.stored(), null);
    } finally { gate.resolve(); await pending; await logout; }
  }
});

test('history clears after a term change or an empty collection', async () => {
  for (const changed of ['term', 'empty']) {
    const f = fixture(); await f.learning.restore(); await f.learning.refreshHistory();
    const read = f.device.read;
    f.device.read = async (action, params) => {
      if (changed === 'term' && action === 'lntTerms') return { semesters: [{ id: 10, name: 'LNT 春季', is_active: true }] };
      if (changed === 'term' && action === 'courses') return { courses: [{ ...course, semester_id: 10 }] };
      if (changed === 'empty' && action === 'history') return { rollcalls: [] };
      return read(action, params);
    };
    assert.equal(await (changed === 'empty' ? f.learning.refreshHistory() : f.learning.refresh()), true);
    assert.deepEqual(f.learning.getSnapshot().history, []);
    assert.deepEqual(JSON.parse(f.stored()).history, []);
  }
});


test('independent history refresh keeps the timetable and does not read ordinary collections', async () => {
  const f = fixture(); await f.learning.restore(); assert.equal(await f.learning.login(loginCredentials), true);
  const before = f.learning.getSnapshot(); assert.equal(before.schedule.rows.length, 1);
  f.calls.length = 0; assert.equal(await f.learning.refreshHistory(), true);
  assert.deepEqual(f.calls, [['history', { courseId: 3 }], ['history', { courseId: 4 }]]);
  assert.deepEqual(f.learning.getSnapshot().schedule, before.schedule);
  const stored = JSON.parse(f.stored());
  assert.deepEqual(stored.schedule, before.schedule); assert.equal(stored.scheduleAt, before.scheduleAt);
  assert.deepEqual(stored.todos, before.todos); assert.equal(stored.coursesAt, before.coursesAt);
});

test('ordinary and history refresh preserve both collections in either order and after cache reopen', async () => {
  for (const order of [['refreshHistory', 'refresh'], ['refresh', 'refreshHistory']]) {
    const f = fixture(); await f.learning.restore(); assert.equal(await f.learning.login(loginCredentials), true);
    const before = f.learning.getSnapshot(); f.calls.length = 0;
    const first = f.learning[order[0]](), second = f.learning[order[1]]();
    assert.equal(await first, true); assert.equal(await second, true);
    const ordinary = ['todos', 'lntTerms', 'rollcalls', 'courses'], history = ['history', 'history'];
    assert.deepEqual(f.calls.map(([action]) => action), order[0] === 'refreshHistory' ? [...history, ...ordinary] : [...ordinary, ...history]);
    const stored = JSON.parse(f.stored()); assert.equal(stored.history.length, 2);
    assert.deepEqual(stored.schedule, before.schedule); assert.equal(stored.scheduleAt, before.scheduleAt);
    assert.deepEqual(f.learning.getSnapshot().history, stored.history);
    const reopened = fixture(f.stored()); await reopened.learning.restore();
    assert.deepEqual(reopened.calls, []);
    assert.deepEqual(reopened.learning.getSnapshot().schedule, stored.schedule);
    assert.deepEqual(reopened.learning.getSnapshot().history, stored.history);
    assert.equal(reopened.learning.getSnapshot().scheduleAt, stored.scheduleAt);
    assert.equal(reopened.learning.getSnapshot().historyAt, stored.historyAt);
  }
});


async function combinedFixture(enabled = false) {
  const f = fixture(), read = f.device.read;
  f.device.read = async (action, params) => {
    const response = await read(action, params);
    return action === 'rollcalls' ? { rollcalls: [{ rollcall_id: 81, course_id: 3, course_title: '学校活动', is_number: true }] } : response;
  };
  f.device.answerNumber = async () => ({ result: 'success', message: '学校确认' });
  await f.learning.restore();
  assert.equal(await f.learning.login(loginCredentials), true);
  assert.equal(await f.learning.refreshHistory(), true);
  assert.equal(await f.learning.setSettings({ refreshSchedule: enabled }), true);
  return f;
}

test('a confirmed receipt refreshes once after the sheet closes, including a late confirmed result', async () => {
  for (const closedEarly of [false, true]) {
    const f = await combinedFixture();
    f.calls.length = 0;
    const gate = deferred();
    f.device.answerNumber = async () => { await gate.promise; return { result: 'success', message: '学校确认' }; };
    const answer = f.learning.submitNumber('81', '0007');
    if (closedEarly) f.learning.attendanceDismissed({ openIds: [] });
    gate.resolve(); await answer; await tick();
    if (!closedEarly) {
      assert.deepEqual(f.calls, []);
      f.learning.attendanceDismissed({ openIds: [] });
    }
    f.learning.attendanceDismissed({ openIds: [] });
    await tick();
    assert.equal(f.calls.filter(([action]) => action === 'todos').length, 1);
    assert.deepEqual(f.learning.getSnapshot().attendance, { '81': 'success' });
    assert.deepEqual(f.learning.getSnapshot().rollcalls, []);
    assert.equal(JSON.parse(f.stored()).attendance['81'], 'success');
  }
});

test('a queued receipt refresh cannot run for the replacement account', async () => {
  const f = await combinedFixture(), gate = deferred(), read = f.device.read;
  let first = true;
  f.device.read = async (action, params) => {
    if (first && action === 'todos') { first = false; await gate.promise; }
    return read(action, params);
  };
  f.calls.length = 0;
  const ordinary = f.learning.refresh(); await tick();
  assert.equal((await f.learning.submitNumber('81', '0007')).result, 'success');
  f.learning.attendanceDismissed({ openIds: [] });
  f.loginAs(otherAccount);
  assert.equal(await f.learning.login(loginCredentials), true);
  const replacementAt = f.learning.getSnapshot().homeRefreshAt;
  gate.resolve(); assert.equal(await ordinary, false); await tick();
  assert.equal(f.calls.filter(([action]) => action === 'todos').length, 2);
  assert.equal(f.learning.getSnapshot().account.lntId, 99);
  assert.strictEqual(f.learning.getSnapshot().homeRefreshAt, replacementAt);
  assert.deepEqual(f.learning.getSnapshot().attendance, {});
});

test('both ordinary/history orders preserve all collections, accepted receipts and the timetable setting in either mode', async () => {
  for (const enabled of [false, true]) for (const order of [['refreshHistory', 'refresh'], ['refresh', 'refreshHistory']]) {
    const f = await combinedFixture(enabled);
    assert.equal((await f.learning.submitNumber('81', '0007')).result, 'success');
    await tick();
    const before = f.learning.getSnapshot(); f.calls.length = 0;
    const first = f.learning[order[0]](), second = f.learning[order[1]]();
    assert.equal(await first, true); assert.equal(await second, true);
    const ordinary = ['todos', 'lntTerms', 'rollcalls', 'courses', ...(enabled ? ['jwSchedule', 'jwClass'] : [])];
    const history = ['history', 'history'];
    assert.deepEqual(f.calls.map(([action]) => action), order[0] === 'refreshHistory' ? [...history, ...ordinary] : [...ordinary, ...history]);
    const stored = JSON.parse(f.stored());
    assert.equal(stored.refreshSchedule, enabled); assert.equal(stored.attendance['81'], 'success');
    assert.deepEqual(f.learning.getSnapshot().rollcalls, before.rollcalls);
    assert.deepEqual(stored.rollcalls, []); assert.deepEqual(stored.history, before.history);
    assert.deepEqual(stored.schedule, before.schedule); assert.equal(stored.scheduleAt, before.scheduleAt);
    const reopened = fixture(f.stored()); await reopened.learning.restore();
    for (const key of ['account', 'term', 'todos', 'todosAt', 'courses', 'coursesAt', 'rollcalls', 'schedule', 'scheduleAt', 'history', 'historyAt', 'attendance', 'refreshSchedule']) {
      assert.deepEqual(reopened.learning.getSnapshot()[key], stored[key], key);
    }
  }
});

test('history, setting and accepted receipt writes preserve each other while sharing the save queue', async () => {
  for (const firstAction of ['history', 'setting']) {
    const f = await combinedFixture(), before = f.learning.getSnapshot(), gate = deferred(), save = f.device.save;
    let firstSave = true;
    f.device.save = async value => { if (firstSave) { firstSave = false; await gate.promise; } await save(value); };
    const first = firstAction === 'history' ? f.learning.refreshHistory() : f.learning.setSettings({ refreshSchedule: true });
    await tick();
    const second = firstAction === 'history' ? f.learning.setSettings({ refreshSchedule: true }) : f.learning.refreshHistory();
    await tick();
    assert.equal((await f.learning.submitNumber('81', '0007')).result, 'success');
    assert.deepEqual(f.learning.getSnapshot().pendingAttendance, { '81': 'success' });
    gate.resolve(); assert.equal(await first, true); assert.equal(await second, true); await tick();
    const stored = JSON.parse(f.stored());
    assert.equal(stored.refreshSchedule, true); assert.equal(stored.attendance['81'], 'success');
    assert.deepEqual(f.learning.getSnapshot().rollcalls, before.rollcalls);
    assert.deepEqual(stored.rollcalls, []);
    for (const key of ['account', 'term', 'todos', 'todosAt', 'courses', 'coursesAt', 'schedule', 'scheduleAt', 'history', 'historyAt']) assert.deepEqual(stored[key], before[key], key);
    const reopened = fixture(f.stored()); await reopened.learning.restore();
    assert.equal(reopened.learning.getSnapshot().refreshSchedule, true);
    assert.equal(reopened.learning.getSnapshot().attendance['81'], 'success');
    assert.deepEqual(reopened.learning.getSnapshot().history, before.history);
  }
});

test('every failed ordinary request or save keeps the complete combined cache and published batch', async () => {
  for (const enabled of [false, true]) {
    const setup = await combinedFixture(enabled);
    await setup.learning.submitNumber('81', '0007'); await tick();
    const saved = setup.stored();
    for (const failure of ['todos', 'lntTerms', 'rollcalls', 'courses', ...(enabled ? ['jwSchedule'] : []), 'save']) {
      const f = fixture(saved); await f.learning.restore();
      const before = f.learning.getSnapshot(), seen = [], read = f.device.read;
      f.learning.subscribe(() => seen.push(f.learning.getSnapshot()));
      f.device.read = async (action, params) => {
        if (action === failure) throw Error('HTTP_ERROR');
        if (action === 'courses') return { courses: [{ ...course, name: '本批新课程' }] };
        if (action === 'jwSchedule') return { success: true, pkjgList: [] };
        return read(action, params);
      };
      if (failure === 'save') f.device.save = async () => { throw Error('DISK'); };
      assert.equal(await f.learning.refresh(), false, failure);
      const after = f.learning.getSnapshot();
      if (failure === 'save') {
        assert.equal(f.stored(), saved);
        for (const snapshot of seen) for (const key of ['account', 'term', 'todos', 'todosAt', 'courses', 'coursesAt', 'rollcalls', 'schedule', 'scheduleAt', 'history', 'historyAt', 'attendance', 'refreshSchedule']) assert.deepEqual(snapshot[key], before[key], key);
      } else {
        assert.deepEqual(after.attendance, before.attendance);
        assert.deepEqual(after.courses, failure.startsWith('jw') ? [{ ...course, name: '本批新课程' }] : before.courses);
        const reopened = fixture(f.stored()); await reopened.learning.restore();
        for (const key of ['todos', 'courses', 'rollcalls', 'schedule', 'history', 'attendance']) assert.deepEqual(reopened.learning.getSnapshot()[key], after[key], key);
      }
    }
  }
});

test('submission authentication expiry leaves independent in-flight history readable', async () => {
  for (const phase of ['read', 'queued-save']) {
    const f = await combinedFixture(), before = f.learning.getSnapshot(), gate = deferred(), read = f.device.read, save = f.device.save;
    let setting;
    if (phase === 'read') f.device.read = async (action, params) => { if (action === 'history') await gate.promise; return read(action, params); };
    else {
      let firstSave = true;
      f.device.save = async value => { if (firstSave) { firstSave = false; await gate.promise; } await save(value); };
      setting = f.learning.setSettings({ refreshSchedule: true }); await tick();
    }
    const history = f.learning.refreshHistory(); await tick();
    assert.equal(f.learning.getSnapshot().historyRefreshing, true);
    f.device.answerNumber = async () => { throw Object.assign(Error('private'), { code: 'AUTH_REQUIRED' }); };
    try {
      const receipt = await f.learning.submitNumber('81', '0007');
      assert.equal(receipt.result, 'failed');
      assert.match(receipt.message, /畅课登录失效/);
      assert.equal(f.learning.getSnapshot().historyRefreshing, true);
      assert.equal(f.learning.getSnapshot().authenticated, true);
    } finally { gate.resolve(); }
    if (setting) assert.equal(await setting, true);
    assert.equal(await history, true);
    assert.equal(f.learning.getSnapshot().historyRefreshing, false);
    assert.ok(f.learning.getSnapshot().historyAt >= before.historyAt);
    assert.deepEqual(JSON.parse(f.stored()).history, f.learning.getSnapshot().history);
  }
});
