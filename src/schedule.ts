import { academicTermLabel, courseColors, historyDate, periods as defaultPeriods, schoolClock, sessionTime, type Course, type Session } from './learning-model.ts';
import type { Account, LearningSnapshot, SchoolCourse, SchoolDevice, SchoolReadOperation } from './learning.ts';
import { logRuntime } from './runtime-logger.ts';

export function currentCourseIndex(sessions: Session[], now = new Date()) {
  const time = schoolClock(now).toISOString().slice(11, 16);
  const index = sessions.findIndex(session => sessionTime(session).slice(-5) > time);
  return index === -1 ? sessions.length - 1 : index;
}

export function schoolWeekday(date: Date) {
  return (schoolClock(date).getUTCDay() + 6) % 7;
}

export type SchoolScheduleRow = { WID: string; BJDM: string; KCMC: string; JASMC: string; JSXM: string;
  XQ: number; KSJCDM: number; JSJCDM: number; KSSJ: string; JSSJ: string; ZCMC: string; JCFADM: string };
export type ScheduleTerm = { jwTermCode: string; name: string };
type AcademicCalendar = ScheduleTerm & { currentWeek: number; weeks: number[]; weekAt: number };
export type SchoolSchedule = AcademicCalendar & { rows: SchoolScheduleRow[]; qqGroups?: Record<string, string> };
export type TemporarySchedule = ScheduleTerm & { weeks: number[]; rows: SchoolScheduleRow[] };
function number(value: unknown) {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(parsed) || (parsed as number) < 1) throw Error('INVALID_SCHEDULE');
  return parsed as number;
}
function text(value: unknown) {
  if (typeof value !== 'string') throw Error('INVALID_SCHEDULE');
  return value;
}
function time(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number' || value === '') throw Error('INVALID_SCHEDULE');
  const raw = String(value).replace(':', '').padStart(4, '0');
  if (!/^([01]\d|2[0-3])[0-5]\d$/.test(raw)) throw Error('INVALID_SCHEDULE');
  return raw.slice(0, 2) + ':' + raw.slice(2);
}
export function scheduleRowsFrom(rowsValue: unknown): SchoolScheduleRow[] {
  const response = rowsValue as { success?: boolean; pkjgList?: unknown } | null;
  if (response?.success !== true) throw Error('INVALID_SCHEDULE');
  return scheduleRows(response.pkjgList);
}
function scheduleRows(value: unknown): SchoolScheduleRow[] {
  if (!Array.isArray(value)) throw Error('INVALID_SCHEDULE');
  const rows = value.map(row => ({ WID: text(row?.WID), BJDM: text(row?.BJDM), KCMC: text(row?.KCMC),
    JASMC: row?.JASMC == null ? '' : text(row.JASMC), JSXM: row?.JSXM == null ? '' : text(row.JSXM),
    XQ: number(row?.XQ), KSJCDM: number(row?.KSJCDM), JSJCDM: number(row?.JSJCDM),
    KSSJ: time(row?.KSSJ), JSSJ: time(row?.JSSJ), ZCMC: text(row?.ZCMC), JCFADM: text(row?.JCFADM) }));
  rows.forEach(row => teachingWeeks(row.ZCMC));
  if (rows.some(row => row.XQ > 7 || row.KSJCDM > row.JSJCDM || row.JSJCDM > 100 || row.KSSJ >= row.JSSJ)) throw Error('INVALID_SCHEDULE');
  return rows;
}
export function scheduleCacheFrom(value: unknown, scheduleAt: unknown): SchoolSchedule | null {
  if (value === null && scheduleAt === null) return null;
  if (!value || !Number.isFinite(scheduleAt)) throw Error('INVALID_CACHE');
  const { jwTermCode, name, currentWeek, weeks, weekAt, rows, qqGroups } = value as Omit<SchoolSchedule, 'qqGroups'> & {
    qqGroups?: Record<string, string | { number?: unknown }>;
  };
  if (typeof jwTermCode !== 'string' || !/^\d{4}[123]$/.test(jwTermCode) || typeof name !== 'string'
    || !Number.isSafeInteger(currentWeek) || !Array.isArray(weeks) || !weeks.every(week => Number.isSafeInteger(week) && week > 0)
    || !weeks.includes(currentWeek) || !Number.isFinite(weekAt)) throw Error('INVALID_CACHE');
  const parsed = scheduleRows(rows);
  const classes = new Set(parsed.map(row => row.BJDM));
  const groups = Object.entries(qqGroups ?? {}).flatMap(([code, group]) => {
    const text = typeof group === 'string' ? group : group?.number;
    return classes.has(code) && typeof text === 'string' && text.trim() ? [[code, text] as const] : [];
  });
  return { jwTermCode, name, currentWeek, weeks, weekAt, rows: parsed,
    ...(groups.length ? { qqGroups: Object.fromEntries(groups) } : {}) };
}
function termsFrom(value: unknown): ScheduleTerm[] {
  const response = value as { code?: unknown; datas?: { kfdxnxqcx?: { rows?: unknown } } } | null;
  const rows = response?.datas?.kfdxnxqcx?.rows;
  if (typeof response?.code !== 'string' || !Array.isArray(rows)) throw Error('INVALID_TERMS');
  return rows.map(row => {
    const code = row?.XNXQDM, name = row?.XNXQDM_DISPLAY;
    if (typeof code !== 'string' || !/^\d{4}[123]$/.test(code) || typeof name !== 'string') throw Error('INVALID_TERMS');
    return { jwTermCode: code, name };
  }).sort((a, b) => b.jwTermCode.localeCompare(a.jwTermCode));
}
function weekNumber(value: unknown): number {
  const number = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number)) throw Error('INVALID_WEEKS');
  return number as number;
}
function weeksFrom(value: unknown): Pick<SchoolSchedule, 'currentWeek' | 'weeks'> {
  const response = value as { success?: boolean; currentZc?: unknown; zcList?: { ZC?: unknown }[] } | null;
  if (response?.success !== true || !Array.isArray(response.zcList) || !Object.hasOwn(response, 'currentZc')) throw Error('INVALID_WEEKS');
  const weeks = [...new Set(response.zcList.map(row => weekNumber(row?.ZC)))].sort((a, b) => a - b);
  if (weeks.some(week => week < 1)) throw Error('INVALID_WEEKS');
  return { currentWeek: response.currentZc == null || response.currentZc === '' ? 0 : weekNumber(response.currentZc), weeks };
}
export async function readScheduleTerms(device: Pick<SchoolDevice, 'read'>, account: Account, operation?: SchoolReadOperation) {
  return termsFrom(await device.read('jwTerms', undefined, account, undefined, operation));
}

export async function readTemporarySchedule(device: Pick<SchoolDevice, 'read'>, account: Account, term: ScheduleTerm, operation?: SchoolReadOperation): Promise<TemporarySchedule> {
  const params = { jwTermCode: term.jwTermCode };
  const [weekResponse, scheduleResponse] = await Promise.all([
    device.read('jwWeek', params, account, undefined, operation),
    device.read('jwSchedule', params, account, undefined, operation),
  ]);
  const { weeks } = weeksFrom(weekResponse);
  if (!weeks.includes(1)) throw Error('INVALID_WEEKS');
  const rows = scheduleRowsFrom(scheduleResponse);
  return { ...term, weeks, rows };
}

export async function readAcademicCalendar(device: Pick<SchoolDevice, 'read'>, account: Account, now = Date.now, cached: SchoolSchedule | null = null, operation?: SchoolReadOperation): Promise<AcademicCalendar> {
  const elapsedWeeks = cached ? weeksSince(schoolClock(new Date(now())), monday(schoolClock(new Date(cached.weekAt)))) : 0;
  if (cached && cached.weeks.includes(cached.currentWeek + elapsedWeeks)) {
    return cached;
  }
  for (const candidate of await readScheduleTerms(device, account, operation)) {
    const week = weeksFrom(await device.read('jwWeek', { jwTermCode: candidate.jwTermCode }, account, undefined, operation));
    if (!week.weeks.includes(week.currentWeek)) continue;
    return { ...candidate, ...week, weekAt: now() };
  }
  throw Error('NO_CURRENT_TERM');
}

export async function readSchedule(device: Pick<SchoolDevice, 'read'>, account: Account, calendar: AcademicCalendar): Promise<SchoolSchedule> {
  const started = Date.now();
  const { jwTermCode, name, currentWeek, weeks, weekAt } = calendar;
  const rows = scheduleRowsFrom(await device.read('jwSchedule', { jwTermCode }, account));
  const classes = new Set(rows.map(row => row.BJDM).filter(code => code.trim()));
  const groups = new Map<string, string>();
  await Promise.all([...classes].map(async code => {
    let response;
    try {
      response = await device.read('jwClass', { classCode: code }, account) as { success?: unknown; data?: { BJQH?: unknown }[] } | null;
    } catch (error) {
      if (typeof error !== 'symbol') void logRuntime('jw-course-group', 'failed', error);
      return;
    }
    if (response?.success !== true || !Array.isArray(response.data)) {
      void logRuntime('jw-course-group', 'failed', Error('INVALID_RESPONSE'));
      return;
    }
    const values = response.data.map(row => row?.BJQH);
    const contents = values.filter((value): value is string => typeof value === 'string' && !!value.trim());
    if (!contents.length && values.some(value => value !== null && typeof value !== 'string')) {
      void logRuntime('jw-course-group', 'failed', { code: 'INVALID_GROUP_FIELD' });
      return;
    }
    if (contents.length) groups.set(code, [...new Set(contents)].join('\n'));
    void logRuntime('jw-course-group', 'success', { code: contents.length ? 'GROUP_FOUND' : 'GROUP_NOT_PROVIDED' });
  }));
  void logRuntime('jw-timetable', 'success', rows.length ? undefined : { code: 'EMPTY_TIMETABLE' }, Date.now() - started);
  return { jwTermCode, name, currentWeek, weeks, weekAt, rows, ...(groups.size ? { qqGroups: Object.fromEntries(groups) } : {}) };
}

function teachingWeeks(value: string) {
  const parts = value.replace(/[（）()第\s]/g, '').replace(/[，、；;]/g, ',').replace(/[–—－~～]/g, '-').split(',');
  const standalone = parts.filter(part => /^(单|双)周?$/.test(part));
  if (standalone.length > 1 || parts.length === standalone.length) throw Error('INVALID_SCHEDULE_WEEKS');
  const globalParity = standalone.length === 1 ? standalone[0][0] : undefined;
  return parts.filter(part => !standalone.includes(part)).map(part => {
    const match = /^(\d+)(?:-(\d+))?周?(单双|单|双)?周?$/.exec(part);
    const start = Number(match?.[1]), end = Number(match?.[2] ?? match?.[1]);
    if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) throw Error('INVALID_SCHEDULE_WEEKS');
    return { start, end, parity: match[3] ?? globalParity };
  });
}
function matchesTeachingWeek(ranges: ReturnType<typeof teachingWeeks>, week: number) {
  return ranges.some(range => week >= range.start && week <= range.end
    && (range.parity === '单' ? week % 2 === 1 : range.parity === '双' ? week % 2 === 0 : true));
}
function monday(date: Date) {
  const result = new Date(date); result.setUTCHours(0, 0, 0, 0);
  result.setUTCDate(result.getUTCDate() - (result.getUTCDay() + 6) % 7);
  return result;
}
function weeksSince(date: Date, anchor: Date) {
  return Math.round((monday(date).getTime() - anchor.getTime()) / 604800000);
}
export function nextReminderWindow(schedule: SchoolSchedule | null, now: number) {
  if (!schedule) return null;
  const anchor = monday(schoolClock(new Date(schedule.weekAt)));
  const firstWeek = schedule.currentWeek + weeksSince(schoolClock(new Date(now)), anchor) - 1;
  const weeks = schedule.weeks.filter(week => week >= firstWeek).sort((a, b) => a - b);
  let next: { start: number; end: number } | null = null;
  for (const row of schedule.rows) {
    const ranges = teachingWeeks(row.ZCMC);
    for (const week of weeks) {
      if (!matchesTeachingWeek(ranges, week)) continue;
      const date = new Date(anchor);
      date.setUTCDate(date.getUTCDate() + (week - schedule.currentWeek) * 7 + row.XQ - 1);
      const day = date.toISOString().slice(0, 10);
      const start = Date.parse(`${day}T${row.KSSJ}:00+08:00`) - 600000;
      const end = Date.parse(`${day}T${row.JSSJ}:00+08:00`) + 600000;
      if (end <= now) continue;
      if (!next || start < next.start || start === next.start && end < next.end) next = { start, end };
      break;
    }
  }
  return next;
}
function lessonSlot(row: SchoolScheduleRow) {
  return { day: row.XQ - 1, start: row.KSJCDM - 1, length: row.JSJCDM - row.KSJCDM + 1, time: row.KSSJ + ' — ' + row.JSSJ };
}
const classroomName = /^(.+[楼馆](?:[（(][^（）()]+[）)])?)\s*([A-Za-z]?\d+[A-Za-z]?)$/;

function classroomLabel(rooms: Iterable<string>) {
  const buildings = new Map<string, string[]>();
  const locations: string[][] = [];
  for (const room of rooms) {
    const match = classroomName.exec(room);
    if (match) {
      const existing = buildings.get(match[1]);
      if (existing) {
        existing.push(match[2]);
        continue;
      }
    }
    const location = [room];
    if (match) buildings.set(match[1], location);
    locations.push(location);
  }
  return locations.map(location => location.join('/')).join(' / ');
}

function courseArrangements(rows: SchoolScheduleRow[], weeksByExpression: Map<string, number[]>) {
  type Slot = ReturnType<typeof lessonSlot>;
  const weeklySlots = new Map<string, { slot: Slot; rooms: Map<string, string>; weekTexts: Set<string> }>();
  for (const row of rows) {
    const slot = lessonSlot(row);
    const weeks = weeksByExpression.get(row.ZCMC)!;
    const key = JSON.stringify([slot, weeks.length ? weeks : row.ZCMC]);
    let arrangement = weeklySlots.get(key);
    if (!arrangement) {
      arrangement = { slot, rooms: new Map(), weekTexts: new Set() };
      weeklySlots.set(key, arrangement);
    }
    arrangement.weekTexts.add(row.ZCMC);
    const room = row.JASMC.trim();
    if (room) {
      const match = classroomName.exec(room);
      const roomKey = match ? match[1] + match[2] : room;
      if (!arrangement.rooms.has(roomKey)) arrangement.rooms.set(roomKey, room);
    }
  }
  const groups = new Map<string, Slot & { room: string; weeks: Set<string> }>();
  for (const { slot, rooms, weekTexts } of weeklySlots.values()) {
    const key = JSON.stringify([slot, [...rooms.keys()].sort()]);
    const previous = groups.get(key);
    if (previous) {
      for (const text of weekTexts) previous.weeks.add(text);
    } else groups.set(key, { ...slot, room: classroomLabel(rooms.values()), weeks: weekTexts });
  }
  return [...groups.values()].sort((a, b) => a.day - b.day || a.time.localeCompare(b.time) || a.start - b.start)
    .map(({ weeks, ...arrangement }) => ({ ...arrangement, weeks: [...weeks] }));
}

function courseIdsByClass(courses: SchoolCourse[]) {
  const ids = new Map<string, string | null>();
  for (const { course_code, id } of courses) {
    ids.set(course_code, ids.has(course_code) ? null : String(id));
  }
  return ids;
}

function calendar(schedule: SchoolSchedule | null, now: Date) {
  const anchor = monday(schoolClock(new Date(schedule?.weekAt ?? now.getTime())));
  const weekFor = (date: Date) => (schedule?.currentWeek ?? 1) + weeksSince(schoolClock(date), anchor);
  return { anchor, weekFor };
}

export function coursesOnDay(courses: SchoolCourse[], schedule: SchoolSchedule | null, date: Date) {
  if (!schedule) return [];
  const week = calendar(schedule, date).weekFor(date);
  if (!schedule.weeks.includes(week)) return [];
  const weekday = schoolWeekday(date) + 1;
  const classes = new Set(schedule.rows.filter(row =>
    row.XQ === weekday && matchesTeachingWeek(teachingWeeks(row.ZCMC), week)).map(row => row.BJDM));
  const ids = courseIdsByClass(courses);
  return courses.filter(course => classes.has(course.course_code) && ids.get(course.course_code) === String(course.id));
}

export function schoolScheduleView(data: Pick<LearningSnapshot, 'courses'> & { schedule: SchoolSchedule | TemporarySchedule | null }, now = new Date()) {
  const { schedule } = data;
  const currentSchedule = schedule && 'weekAt' in schedule ? schedule : null;
  const temporary = schedule !== null && !currentSchedule;
  const courses = temporary ? [] : data.courses;
  const name = academicTermLabel(schedule?.jwTermCode);
  const classIds = courseIdsByClass(courses);
  const courseId = (row: SchoolScheduleRow) => classIds.get(row.BJDM) ?? 'jw:' + row.BJDM;
  const arrangements = new Map<string, SchoolScheduleRow[]>();
  const weeksByExpression = new Map<string, number[]>();
  const groups = new Map<string, { row: SchoolScheduleRow; rooms: Set<string>; teachers: Set<string>; weeks: number[] }>();
  for (const row of schedule?.rows ?? []) {
    const id = courseId(row);
    const entries = arrangements.get(id);
    if (entries) entries.push(row); else arrangements.set(id, [row]);
    let weeks = weeksByExpression.get(row.ZCMC);
    if (!weeks) {
      const ranges = teachingWeeks(row.ZCMC);
      weeks = schedule!.weeks.filter(week => matchesTeachingWeek(ranges, week));
      weeksByExpression.set(row.ZCMC, weeks);
    }
    const key = JSON.stringify([row.BJDM, weeks, row.XQ, row.KSSJ, row.JSSJ, row.KSJCDM, row.JSJCDM, row.JCFADM]);
    let group = groups.get(key);
    if (!group) {
      group = { row, weeks, rooms: new Set(), teachers: new Set() };
      groups.set(key, group);
    }
    if (row.JASMC) group.rooms.add(row.JASMC);
    if (row.JSXM) group.teachers.add(row.JSXM);
  }

  const dateCalendar = temporary ? null : calendar(currentSchedule, now);
  const weekFor = dateCalendar?.weekFor ?? ((_date: Date) => 1);
  const schoolDay = historyDate(now);
  const lntCourses = new Map<string, Course>();
  for (const course of courses) {
    const id = String(course.id);
    lntCourses.set(id, { id, title: course.name, teacher: '', room: '', ...courseColors[lntCourses.size % courseColors.length] });
  }
  const byCourse = new Map(lntCourses);
  const bySession = new Map<string, Course>();
  const sessionsByWeek = new Map<number, Session[]>();
  let sessionIndex = 0;
  let periodCount = defaultPeriods.length;
  for (const { row, weeks, rooms, teachers } of groups.values()) {
    const id = courseId(row);
    const { color, tint } = byCourse.get(id) ?? courseColors[byCourse.size % courseColors.length];
    const group = currentSchedule?.qqGroups?.[row.BJDM];
    const course = { id, title: row.KCMC, teacher: [...teachers].join('、'), room: [...rooms].join('、'), color, tint,
      ...(typeof group === 'string' ? { qqGroup: group } : {}) };
    const session = { id: row.WID + ':' + sessionIndex++, courseId: id, ...lessonSlot(row),
      room: course.room, teacher: course.teacher, weeks: row.ZCMC };
    bySession.set(session.id, course);
    if (arrangements.get(id)![0] === row) byCourse.set(id, temporary
      ? { ...course, teacher: [...new Set(arrangements.get(id)!.map(item => item.JSXM).filter(Boolean))].join('、') }
      : course);
    periodCount = Math.max(periodCount, row.JSJCDM);
    for (const week of new Set(weeks)) {
      const list = sessionsByWeek.get(week);
      if (list) list.push(session); else sessionsByWeek.set(week, [session]);
    }
  }
  const periods = Array.from({ length: periodCount }, (_, index) => defaultPeriods[index] ?? ['', '']);
  return {
    periods,
    name, currentWeek: weekFor(now), weekFor, minWeek: schedule?.weeks[0] ?? 1, weeks: schedule?.weeks.at(-1) ?? 1,
    sessionsForWeek(week: number): Session[] { return sessionsByWeek.get(week)?.slice() ?? []; },
    courseArrangements: (id: string) => courseArrangements(arrangements.get(id) ?? [], weeksByExpression),
    courseFor(id: string, session?: Session): Course | undefined {
      const candidate = session ? bySession.get(session.id) : byCourse.get(id);
      const course = candidate?.id === id ? candidate : lntCourses.get(id);
      return course && { ...course };
    },
    weekDays(week: number, displayDay = schoolDay) {
      return Array.from({ length: 7 }, (_, day) => {
        const label = ['一', '二', '三', '四', '五', '六', '日'][day];
        if (!dateCalendar) return { label, today: false };
        const date = new Date(dateCalendar.anchor); date.setUTCDate(date.getUTCDate() + (week - (currentSchedule?.currentWeek ?? 1)) * 7 + day);
        return { label, date: date.getUTCDate(), month: date.getUTCMonth() + 1, today: date.toISOString().slice(0, 10) === displayDay };
      });
    },
  };
}

export function classReminderPlan(accountId: number | null, schedule: SchoolSchedule | null, minutes: number, now: number) {
  if (!accountId || !schedule) return [];
  const anchor = monday(schoolClock(new Date(schedule.weekAt)));
  const firstWeek = schedule.currentWeek + weeksSince(schoolClock(new Date(now)), anchor);
  const weeks = schedule.weeks.filter(week => week >= firstWeek);
  type Occurrence = { row: SchoolScheduleRow; startAt: number; endAt: number };
  const days = new Map<string, Occurrence[]>();
  for (const row of schedule.rows) {
    const ranges = teachingWeeks(row.ZCMC);
    for (const week of weeks) {
      if (!matchesTeachingWeek(ranges, week)) continue;
      const date = new Date(anchor);
      date.setUTCDate(date.getUTCDate() + (week - schedule.currentWeek) * 7 + row.XQ - 1);
      const day = date.toISOString().slice(0, 10);
      const key = JSON.stringify([day, row.BJDM, row.JCFADM]);
      const occurrence = { row, startAt: Date.parse(day + 'T' + row.KSSJ + ':00+08:00'),
        endAt: Date.parse(day + 'T' + row.JSSJ + ':00+08:00') };
      const group = days.get(key);
      if (group) group.push(occurrence);
      else days.set(key, [occurrence]);
    }
  }
  const blocks: { row: SchoolScheduleRow; startAt: number; endAt: number; endSection: number; rooms: string[] }[] = [];
  for (const occurrences of days.values()) {
    occurrences.sort((a, b) => a.startAt - b.startAt || a.row.KSJCDM - b.row.KSJCDM);
    let block: typeof blocks[number] | undefined;
    for (const { row, startAt, endAt } of occurrences) {
      // Adjacent sections can include a normal break, while separate morning/afternoon/evening lessons have longer gaps.
      if (!block || row.KSJCDM > block.endSection + 1 || startAt - block.endAt > 30 * 60000) {
        block = { row, startAt, endAt, endSection: row.JSJCDM, rooms: [] };
        blocks.push(block);
      } else {
        block.endAt = Math.max(block.endAt, endAt);
        block.endSection = Math.max(block.endSection, row.JSJCDM);
      }
      if (row.JASMC && !block.rooms.includes(row.JASMC)) block.rooms.push(row.JASMC);
    }
  }
  return blocks.map(({ row, startAt, endAt, endSection, rooms }) => ({
    identifier: 'school-class:' + JSON.stringify([accountId, schedule.jwTermCode, row.BJDM, startAt, endAt, row.KSJCDM, endSection, row.JCFADM]),
    accountId, startAt, at: startAt - minutes * 60000, course: row.KCMC, time: row.KSSJ, rooms,
  })).filter(item => item.startAt > now).sort((a, b) => a.at - b.at);
}
