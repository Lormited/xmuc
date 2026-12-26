import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as scheduleModule from '../src/schedule.ts';
import { courseColors, groupSessions, periods as defaultPeriods } from '../src/learning-model.ts';
const row = { WID: 'one', BJDM: '001-A', KCMC: '教务课程一', JASMC: '学校教室 101', JSXM: '张老师', XQ: '1', KSJCDM: '1', JSJCDM: '2', KSSJ: '0800', JSSJ: '0940', ZCMC: '1-2,7-9周', JCFADM: 'a' };
const term = { jwTermCode: '20261', name: '学校当前学期', currentWeek: 8, weeks: Array.from({ length: 18 }, (_, i) => i + 1) };
const courses = [{ id: 3, course_code: '001-A', name: 'LNT 课程一' }, { id: 4, course_code: '001-A ', name: '同名但不同教学班' }];
const at = Date.parse('2026-10-26T18:00:00+08:00');
const makeData = (rows = [row]) => ({ courses, schedule: { ...term, weekAt: at, rows: scheduleModule.scheduleRowsFrom({ success: true, pkjgList: rows }) } });

test('reminders use each lesson’s actual times with ten minutes on either side', () => {
  const { schedule } = makeData([row, { ...row, WID: 'later', KSSJ: '1400', JSSJ: '1545' }]);
  const local = (hour, minute) => Date.UTC(2026, 9, 26, hour - 8, minute);
  const morning = { start: local(7, 50), end: local(9, 50) };
  const afternoon = { start: local(13, 50), end: local(15, 55) };
  assert.deepEqual(scheduleModule.nextReminderWindow(schedule, local(7, 0)), morning);
  assert.deepEqual(scheduleModule.nextReminderWindow(schedule, local(8, 0)), morning);
  assert.deepEqual(scheduleModule.nextReminderWindow(schedule, local(9, 50)), afternoon);
  assert.equal(scheduleModule.nextReminderWindow({ ...schedule, weeks: [8] }, local(15, 55)), null);
});

test('reminders honor teaching-week parity and choose the shorter of windows with the same start', () => {
  const { schedule } = makeData([
    { ...row, ZCMC: '7-10周，双周' },
    { ...row, WID: 'shorter', ZCMC: '7-10双周', JSSJ: '0830' },
    { ...row, WID: 'odd', ZCMC: '7-10单周', XQ: 2, KSSJ: '1030', JSSJ: '1100' },
  ]);
  const local = (daysLater, hour, minute = 0) => Date.UTC(2026, 9, 26 + daysLater, hour - 8, minute);
  assert.deepEqual(scheduleModule.nextReminderWindow(schedule, local(0, 8)), { start: local(0, 7, 50), end: local(0, 8, 40) });
  assert.deepEqual(scheduleModule.nextReminderWindow(schedule, local(0, 8, 40)), { start: local(0, 7, 50), end: local(0, 9, 50) });
  assert.deepEqual(scheduleModule.nextReminderWindow(schedule, local(0, 9, 50)), { start: local(8, 10, 20), end: local(8, 11, 10) });
});

test('reminders find the earliest window in unsorted cached weeks, including duplicates', () => {
  const { schedule } = makeData([row]);
  const weeks = Object.freeze([9, 8, 7, 8]);
  const cached = { ...schedule, weeks };
  const local = (daysLater, hour, minute) => Date.UTC(2026, 9, 26 + daysLater, hour - 8, minute);
  assert.deepEqual(scheduleModule.nextReminderWindow(cached, local(0, 7, 0)), {
    start: local(0, 7, 50), end: local(0, 9, 50),
  });
  assert.deepEqual(scheduleModule.nextReminderWindow(cached, local(0, 9, 50)), {
    start: local(7, 7, 50), end: local(7, 9, 50),
  });
  assert.equal(scheduleModule.nextReminderWindow(cached, local(7, 9, 50)), null);
  assert.equal(scheduleModule.nextReminderWindow({ ...cached, rows: [] }, local(0, 7, 0)), null);
});

test('a school Monday anchor before midnight in America uses the same exact reminder epoch', () => {
  const { schedule } = makeData([row]);
  const schoolMonday = Date.parse('2026-10-26T00:01:00+08:00');
  assert.equal(scheduleModule.schoolWeekday(new Date(schoolMonday)), 0);
  assert.deepEqual(scheduleModule.nextReminderWindow({ ...schedule, weekAt: schoolMonday }, schoolMonday), {
    start: Date.parse('2026-10-26T07:50:00+08:00'), end: Date.parse('2026-10-26T09:50:00+08:00'),
  });
});

test('semester display uses the validated school code even with an English cached name', () => {
  const { schedule } = makeData();
  for (const [jwTermCode, semester] of [['20261', 1], ['20262', 2], ['20263', 3]]) {
    const cached = { ...schedule, jwTermCode, name: 'Fall semester of the 2026-2027 academic year' };
    assert.equal(scheduleModule.schoolScheduleView({ courses, schedule: cached }, new Date(at)).name, '2026-2027学年 第' + semester + '学期');
  }
  assert.equal(scheduleModule.schoolScheduleView({ courses, schedule: null }, new Date(at)).name, '当前学期');
});

test('schedule needs only arrangement rows, keeps late sections, and validates their bounds', () => {
  const view = scheduleModule.schoolScheduleView(makeData([{ ...row, KSJCDM: 11, JSJCDM: 12 }]), new Date(at));
  assert.deepEqual(view.periods, [...defaultPeriods, ['', '']]);
  assert.equal(view.sessionsForWeek(8)[0].time, '08:00 — 09:40');
  for (const patch of [{ XQ: 8 }, { KSJCDM: 0 }, { KSJCDM: 3, JSJCDM: 2 }, { JSJCDM: 101 }, { KSSJ: '08:75' }, { JSSJ: '0700' }]) {
    assert.throws(() => scheduleModule.scheduleRowsFrom({ success: true, pkjgList: [{ ...row, ...patch }] }));
  }
});

test('daily schedule requests reuse the calendar anchor until the calculated week leaves its range', async () => {
  const account = { lntId: 42, studentNumber: '001234', name: '测试同学' };
  const calls = [], device = { read: async (action, params, owner) => {
    calls.push([action, params, owner]);
    return action === 'jwTerms' ? { code: 'fixture-status', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: term.name, XNXQYWMC: 'Fall' }] } } }
      : action === 'jwWeek' ? { success: true, currentZc: 8, zcList: term.weeks.map(ZC => ({ ZC })) }
      : { success: true, pkjgList: [] };
  } };
  const cached = { ...term, weekAt: at, rows: [] };
  const next = await scheduleModule.readSchedule(device, account, await scheduleModule.readAcademicCalendar(device, account, () => at + 604800000, cached));
  assert.deepEqual(calls, [['jwSchedule', { jwTermCode: '20261' }, account]]);
  assert.equal(next.weekAt, at);
  assert.equal(next.currentWeek, 8);
  assert.equal(scheduleModule.schoolScheduleView({ courses, schedule: next }, new Date(at + 604800000)).currentWeek, 9);
  assert.deepEqual(next.weeks, term.weeks, 'empty arrangements retain teaching weeks without lessons');
  for (const calendar of [null, { ...cached, weekAt: at - 20 * 604800000 }]) {
    calls.length = 0;
    const refreshed = await scheduleModule.readSchedule(device, account, await scheduleModule.readAcademicCalendar(device, account, () => at, calendar));
    assert.deepEqual(calls, [['jwTerms', undefined, account], ['jwWeek', { jwTermCode: '20261' }, account], ['jwSchedule', { jwTermCode: '20261' }, account]]);
    assert.equal(refreshed.weekAt, at);
  }
});
test('page data selects actual teaching weeks, exact class ids, school times and row-specific details', () => {
  const data = makeData([row, { ...row, WID: 'two', BJDM: '001-A ', KCMC: '课程二', JSXM: '李老师', JASMC: '学校教室 202', ZCMC: '1-16周，双周' },
    { ...row, WID: 'unlinked', BJDM: '001-a', KCMC: '未关联课程', XQ: 7, ZCMC: '1-15周，单周' }]);
  const view = scheduleModule.schoolScheduleView(data, new Date(at));
  assert.equal(view.currentWeek, 8);
  assert.deepEqual(view.sessionsForWeek(8).map(item => item.courseId), ['3', '4']);
  assert.deepEqual(view.sessionsForWeek(9).map(item => item.courseId), ['3', 'jw:001-a']);
  assert.deepEqual(view.sessionsForWeek(6).map(item => item.courseId), ['4']);
  const group = groupSessions(view.sessionsForWeek(8))[0];
  assert.equal(group.sessions.length, 2);
  const second = group.sessions[1];
  assert.equal(view.courseFor(second.courseId, second).teacher, '李老师');
  assert.equal(view.courseFor(second.courseId, second).room, '学校教室 202');
  assert.equal(view.courseFor('3').tint, courseColors[0].tint);
  assert.equal(view.courseFor('4', second).tint, courseColors[1].tint);
  assert.equal(second.time, '08:00 — 09:40');
  assert.deepEqual(view.periods, defaultPeriods);
  assert.deepEqual(view.weekDays(9)[0], { label: '一', month: 11, date: 2, today: false });
  assert.equal(view.weekDays(8)[0].today, true);
});

test('grid uses default sections while lessons retain actual plan times and cached dates', () => {
  const view = scheduleModule.schoolScheduleView(makeData([{ ...row, JCFADM: 'b', KSSJ: '0900', JSSJ: '1040' }]), new Date('2026-11-02T12:00:00+08:00'));
  assert.equal(view.currentWeek, 9);
  assert.deepEqual(view.periods, defaultPeriods);
  assert.deepEqual(view.periods.slice(6, 8), [['16:40', '17:25'], ['17:35', '18:20']]);
  assert.ok(!('sessions' in view));
  assert.ok(!('planId' in view.sessionsForWeek(9)[0]));
  assert.equal(view.sessionsForWeek(9)[0].time, '09:00 — 10:40');
  assert.equal(view.weekDays(9)[0].today, true);
  const empty = scheduleModule.schoolScheduleView(makeData([]), new Date(at));
  assert.deepEqual(empty.sessionsForWeek(8), []);
  assert.deepEqual(empty.periods, defaultPeriods);
  assert.deepEqual(empty.sessionsForWeek(19), []);
});

test('even-week Tuesday night classrooms share one session and keep real course conflicts', () => {
  const night = { ...row, KCMC: '数据仓库', XQ: 2, KSJCDM: 9, JSJCDM: 10, KSSJ: '1910', JSSJ: '2050', ZCMC: '1-16周，双周' };
  const view = scheduleModule.schoolScheduleView(makeData([
    { ...night, WID: 'room-one', JASMC: '西部片区2号楼109' },
    { ...night, WID: 'room-two', JASMC: '西部片区2号楼102', ZCMC: '2-16周，双周' },
    { ...night, WID: 'room-repeat', JASMC: '西部片区2号楼109' },
    { ...night, WID: 'other-course', BJDM: '001-A ', KCMC: '另一门课程', JASMC: '学校教室 303' },
  ]), new Date(at));
  const sessions = view.sessionsForWeek(8);
  assert.equal(sessions.length, 2, 'two rooms are one class; a distinct exact class id stays separate');
  const merged = sessions.find(session => session.courseId === '3');
  assert.equal(merged.day, 1);
  assert.equal(merged.time, '19:10 — 20:50');
  assert.equal(merged.room, '西部片区2号楼109、西部片区2号楼102');
  assert.equal(view.courseFor('3', merged).room, merged.room);
  assert.deepEqual(view.courseArrangements('3').map(({ room, weeks }) => ({ room, weeks })), [
    { room: '西部片区2号楼109/102', weeks: ['1-16周，双周', '2-16周，双周'] },
  ]);
  assert.equal(groupSessions(sessions)[0].sessions.length, 2, 'the real conflicting course remains reachable');
  assert.deepEqual(view.sessionsForWeek(9), [], 'even-week classes never appear on odd weeks');
});

test('course details keep room sets separate across weeks and keep different building names', () => {
  const friday = { ...row, XQ: 5, KSJCDM: 7, JSJCDM: 8, KSSJ: '1640', JSSJ: '1820', ZCMC: '1-15周，单周' };
  const view = scheduleModule.schoolScheduleView(makeData([
    { ...friday, JASMC: '西部片区2号楼109' },
    { ...friday, WID: 'room-102', JASMC: '西部片区2号楼102' },
    { ...friday, WID: 'other-building', JASMC: '西部片区3号楼101' },
    { ...friday, WID: 'parentheses-201', JASMC: '教学楼（1号楼）A201' },
    { ...friday, WID: 'parentheses-201-space', JASMC: '教学楼（1号楼） A201' },
    { ...friday, WID: 'parentheses-202', JASMC: '教学楼（1号楼）A202' },
    { ...friday, WID: 'no-room', JASMC: null },
    { ...friday, WID: 'even-weeks', JASMC: '西部片区2号楼109', ZCMC: '2-16周，双周' },
  ]), new Date(at));
  assert.deepEqual(view.courseArrangements('3'), [
    { day: 4, start: 6, length: 2, time: '16:40 — 18:20', room: '西部片区2号楼109/102 / 西部片区3号楼101 / 教学楼（1号楼）A201/A202', weeks: ['1-15周，单周'] },
    { day: 4, start: 6, length: 2, time: '16:40 — 18:20', room: '西部片区2号楼109', weeks: ['2-16周，双周'] },
  ]);
});

test('different teaching weeks, days, times, sections and plans stay distinct', () => {
  const view = scheduleModule.schoolScheduleView(makeData([
    row, { ...row, WID: 'weeks', ZCMC: '7-8周' }, { ...row, WID: 'day', XQ: 2 },
    { ...row, WID: 'time', KSSJ: '0801' }, { ...row, WID: 'sections', JSJCDM: 3 },
    { ...row, WID: 'plan', JCFADM: 'b' },
  ]), new Date(at));
  assert.equal(view.sessionsForWeek(8).length, 6);
});

test('default grid retains separate lessons for different plans', () => {
  const view = scheduleModule.schoolScheduleView(makeData([row, { ...row, WID: 'plan-b', JCFADM: 'b', KSSJ: '0900' }]), new Date(at));
  assert.deepEqual(view.periods, defaultPeriods);
  const sessions = view.sessionsForWeek(8);
  assert.equal(groupSessions(sessions)[0].sessions.length, 2);
  assert.equal(sessions[1].time, '09:00 — 09:40');
});


test('today advances at the actual lesson end, including gaps and overlapping lessons', () => {
  const sessions = [
    { id: 'first', courseId: '3', day: 0, start: 0, length: 2, time: '08:00 — 09:40' },
    { id: 'second', courseId: '4', day: 0, start: 2, length: 2, time: '10:10 — 11:50' },
    { id: 'last', courseId: '5', day: 0, start: 4, length: 2, time: '14:30 — 16:10' },
  ];
  for (const [hour, minute, second, expected] of [
    [7, 0, 0, 0], [9, 39, 59, 0], [9, 40, 0, 1], [10, 0, 0, 1],
    [10, 10, 0, 1], [11, 49, 59, 1], [11, 50, 0, 2], [16, 10, 0, 2], [23, 59, 59, 2],
  ]) {
    const now = new Date('2026-11-13T00:00:00+08:00');
    now.setUTCSeconds(now.getUTCSeconds() + hour * 3600 + minute * 60 + second);
    assert.equal(scheduleModule.currentCourseIndex(sessions, now), expected);
  }
  const overlap = [sessions[0], { ...sessions[1], time: '09:00 — 10:30' }, sessions[2]];
  const between = new Date('2026-11-13T09:40:00+08:00');
  assert.equal(scheduleModule.currentCourseIndex(overlap, between), 1);
  assert.equal(scheduleModule.currentCourseIndex([{ ...sessions[0], time: '08:00 — 10:40' }, sessions[2]], between), 0, 'school end times take precedence over demo periods');
  assert.equal(scheduleModule.currentCourseIndex([{ ...sessions[0], time: undefined }, sessions[2]], between), 1, 'preview sessions fall back to their existing period times');
  assert.equal(scheduleModule.currentCourseIndex([], new Date(at)), -1);
  assert.equal(scheduleModule.currentCourseIndex([sessions[0]], new Date('2026-11-13T23:00:00+08:00')), 0);
});

test('class reminders merge contiguous sections before excluding classes that have started', () => {
  const { schedule } = makeData([
    { ...row, KSJCDM: '1', JSJCDM: '1', JSSJ: '0845' },
    { ...row, WID: 'continuation', KSJCDM: '2', JSJCDM: '2', KSSJ: '0855', JSXM: '李老师' },
    { ...row, WID: 'teacher', KSJCDM: '1', JSJCDM: '1', JSSJ: '0845', JSXM: '王老师' },
    { ...row, WID: 'later', KSJCDM: '5', JSJCDM: '6', KSSJ: '1430', JSSJ: '1610' },
  ]);
  const current = { ...schedule, weeks: [8] };
  const local = (hour, minute = 0) => Date.UTC(2026, 9, 26, hour - 8, minute);
  const plan = scheduleModule.classReminderPlan(42, current, 10, local(7));
  assert.deepEqual(plan.map(item => item.at), [local(7, 50), local(14, 20)]);
  assert.deepEqual(scheduleModule.classReminderPlan(42, current, 10, local(7, 55)).map(item => item.at), [local(7, 50), local(14, 20)]);
  assert.deepEqual(scheduleModule.classReminderPlan(42, current, 10, local(8, 30)).map(item => item.at), [local(14, 20)]);
});

test('open terms sort by code and temporary schedules read weeks and whole arrangements without groups or dates', async () => {
  const account = { lntId: 42, studentNumber: '001234', name: '测试同学' };
  const calls = [];
  let resolveWeeks;
  const pendingWeeks = new Promise(resolve => { resolveWeeks = resolve; });
  const device = { read: async (action, params, owner) => {
    assert.equal(owner, account);
    calls.push([action, params]);
    if (action === 'jwTerms') return { code: '0', datas: { kfdxnxqcx: { rows: [
      { XNXQDM: '20252', XNXQDM_DISPLAY: '2025-2026第2学期' },
      { XNXQDM: '20261', XNXQDM_DISPLAY: '2026-2027第1学期' },
      { XNXQDM: '20253', XNXQDM_DISPLAY: '2025-2026第3学期' },
    ] } } };
    if (action === 'jwWeek') return pendingWeeks;
    assert.equal(action, 'jwSchedule');
    return { success: true, pkjgList: [
      { ...row, KCMC: '历史课程', ZCMC: '1-3周', JSXM: '旧教师' },
      { ...row, WID: 'conflict', BJDM: 'other', KCMC: '冲突课程', ZCMC: '1周', JASMC: '其他教室' },
    ] };
  } };
  const terms = await scheduleModule.readScheduleTerms(device, account);
  assert.deepEqual(terms.map(term => term.jwTermCode), ['20261', '20253', '20252']);
  const reading = scheduleModule.readTemporarySchedule(device, account, terms[1]);
  assert.deepEqual(calls, [['jwTerms', undefined], ['jwWeek', { jwTermCode: '20253' }], ['jwSchedule', { jwTermCode: '20253' }]]);
  resolveWeeks({ success: true, currentZc: '1', zcList: [{ ZC: '1' }, { ZC: '2' }, { ZC: '3' }] });
  const temporary = await reading;
  const view = scheduleModule.schoolScheduleView({ courses, schedule: temporary }, new Date(at));
  assert.equal(view.currentWeek, 1);
  assert.equal(view.weeks, 3);
  assert.deepEqual(view.weekDays(1)[0], { label: '一', today: false });
  assert.equal(view.name, '2025-2026学年 第3学期');
  const group = groupSessions(view.sessionsForWeek(1))[0];
  assert.equal(group.sessions.length, 2);
  const [first, second] = group.sessions;
  assert.equal(first.courseId, 'jw:001-A');
  assert.equal(view.courseFor(first.courseId).teacher, '旧教师');
  assert.equal(view.courseFor(second.courseId, second).room, '其他教室');
  assert.equal(view.courseArrangements(first.courseId)[0].room, row.JASMC);
  assert.deepEqual(view.sessionsForWeek(2).map(item => item.courseId), ['jw:001-A']);
  assert.equal(view.courseFor('3'), undefined);
});
