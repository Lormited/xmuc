import { decodeHTMLStrict } from 'entities';
import { uploadAttendanceCodeTest } from './attendance-code.ts';
import { coursesOnDay, schoolScheduleView, readAcademicCalendar, readSchedule, readScheduleTerms, readTemporarySchedule, scheduleCacheFrom, type SchoolSchedule, type ScheduleTerm, type TemporarySchedule } from './schedule.ts';
import { rollcallsFrom, type AttendanceReceipt, type CompletedAttendance } from './attendance.ts';
import { fullTodoDeadline, historyDate, methodLabel, relativeTodoDeadline, schoolClock, sessionTime, type HistoryItem, type Rollcall, type Session, type TodayAttendance } from './learning-model.ts';
import { isPosition, type Position } from './location-attendance.ts';
import { qrData } from './qr.ts';
import { defaultExamOffsets, examOffsets, type ExamOffset, type ExamCache } from './exams.ts';
import { logRuntime } from './runtime-logger.ts';

export type Account = { lntId: number; studentNumber: string; name: string };
export const homeworkLimits = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 'all'] as const;
export type GlobalSettings = {
  homeworkLimit: typeof homeworkLimits[number];
  refreshSchedule: boolean; reminders: boolean; showWeekends: boolean;
  listStyle: 'space' | 'soft' | 'group'; courseStyle: 'grid' | 'list';
  accountCardStyle: 'original' | 'stacked'; conflictStyle: 'stack' | 'fold';
  autoCheckUpdates: boolean; examReminders: boolean; examOffsets: ExamOffset[];
  classReminders: boolean; classReminderMinutes: number;
  developerModeUnlocked: boolean; developerMode: boolean; attendanceCodeQuery: boolean;
};
const defaultHomeworkLimit = 3;
export const defaultSettings = (): GlobalSettings => ({ refreshSchedule: false, reminders: false, showWeekends: false, homeworkLimit: defaultHomeworkLimit,
  listStyle: 'space', courseStyle: 'list', accountCardStyle: 'stacked', conflictStyle: 'fold',
  autoCheckUpdates: true, examReminders: false, examOffsets: [...defaultExamOffsets], classReminders: false, classReminderMinutes: 10,
  developerModeUnlocked: false, developerMode: false, attendanceCodeQuery: false });
export function settingsFrom(value: unknown): GlobalSettings {
  const settings = value as GlobalSettings;
  if (!settings || ![settings.refreshSchedule, settings.reminders, settings.showWeekends, settings.autoCheckUpdates,
    settings.examReminders, settings.classReminders, settings.developerModeUnlocked, settings.developerMode, settings.attendanceCodeQuery].every(value => typeof value === 'boolean')
    || !['space', 'soft', 'group'].includes(settings.listStyle) || !['grid', 'list'].includes(settings.courseStyle)
    || !['original', 'stacked'].includes(settings.accountCardStyle) || !['stack', 'fold'].includes(settings.conflictStyle)
    || !Array.isArray(settings.examOffsets) || !settings.examOffsets.length || settings.examOffsets.some(offset => !examOffsets.includes(offset))
    || !Number.isInteger(settings.classReminderMinutes) || settings.classReminderMinutes < 1 || settings.classReminderMinutes > 999) throw Error('INVALID_SETTINGS');
  const { homeworkLimit = defaultHomeworkLimit, refreshSchedule, reminders, showWeekends, autoCheckUpdates, listStyle, courseStyle, accountCardStyle, conflictStyle,
    examReminders, classReminders, classReminderMinutes, developerModeUnlocked, developerMode, attendanceCodeQuery } = settings;
  if (!homeworkLimits.includes(homeworkLimit)) throw Error('INVALID_SETTINGS');
  return { homeworkLimit, refreshSchedule, reminders, showWeekends, autoCheckUpdates, listStyle, courseStyle, accountCardStyle, conflictStyle,
    examReminders, examOffsets: examOffsets.filter(offset => settings.examOffsets.includes(offset)), classReminders, classReminderMinutes,
    developerModeUnlocked, developerMode: developerModeUnlocked && developerMode, attendanceCodeQuery };
}
export type SchoolTodo = {
  id: number; course_id: number; course_name: string;
  title: string; type: string; end_time: string | null;
  detail?: HomeworkDetail;
};
export type HomeworkUpload = { reference_id: number; name: string; size: number; type: string; allow_download: boolean; status: string };
type HomeworkDetail = { description: string; uploads: HomeworkUpload[] };
export type SchoolTerm = { id: number; name: string };
export type SchoolCourse = {
  id: number; course_code: string; name: string; semester_id: number;
};
export type SchoolHistory = {
  course_id: number; course_name: string; rollcall_id: number;
  rollcall_time: string; status: string;
  student_status_detail: string | null; is_number?: boolean; is_radar?: boolean; type?: string;
};
type LearningData = {
  todos: SchoolTodo[]; todosAt: number | null;
  term: SchoolTerm | null; courses: SchoolCourse[]; coursesAt: number | null;
  schedule: SchoolSchedule | null; scheduleAt: number | null;
  rollcalls: Rollcall[]; rollcallsAt: number | null; attendance: CompletedAttendance;
  history: SchoolHistory[]; historyAt: number | null;
};
type SavedLearning = LearningData & { version: 1; account: Account };
export type LearningSnapshot = LearningData & GlobalSettings & {
  scheduleTerms: ScheduleTerm[] | null; temporarySchedule: TemporarySchedule | null; scheduleTermLoading: boolean;
  accounts: Account[]; account: Account | null; pendingAttendance: CompletedAttendance;
  exams: ExamCache | null; examRefreshing: boolean; examMessage: string | null;
  historyRefreshing: boolean; historyMessage: string | null;
  homeRefreshAt: Date | null;
  authenticated: boolean; ready: boolean; refreshing: boolean; loggingIn: boolean; loginProgress: string | null; message: string | null; metadataRestoreFailed: boolean; reminderCleanupFailed: boolean;
};
type SchoolRead =
  | [action: 'todos' | 'rollcalls' | 'lntTerms' | 'jwTerms', params: undefined]
  | [action: 'jwWeek', params: { jwTermCode: string }]
  | [action: 'jwSchedule', params: { jwTermCode: string }]
  | [action: 'jwClass', params: { classCode: string }]
  | [action: 'courses', params: { semesterId: number }]
  | [action: 'history', params: { courseId: number }]
  | [action: 'homework', params: { activityId: number }]
  | [action: 'homeworkUpload', params: { referenceId: number }];

export type Credentials = { username: string; password: string };
export type SchoolSessions = Partial<Record<'lnt' | 'jw', import('tough-cookie').CookieJar>>;

// A refresh shares one renewal allowance across the reads for each system.
export type SchoolReadOperation = { renewed?: boolean; signal?: AbortSignal };

export type SchoolDevice = {
  openSession(system: 'lnt' | 'jw', credentials: Credentials, signal?: AbortSignal): Promise<import('tough-cookie').CookieJar>;
  bindSessions(credentials: Credentials, sessions: SchoolSessions, retainSession?: keyof SchoolSessions): Promise<{ learning: unknown; account: Account; accounts: Account[]; settings: GlobalSettings; exams?: ExamCache | null }>;
  load(): Promise<{ learning: unknown; account: Account | null; selected: Account | null; accounts: Account[]; settings: GlobalSettings; reminderCleanupFailed?: boolean; exams?: ExamCache | null }>;
  select(id: number): ReturnType<SchoolDevice['load']>;
  remove(ids: number[], keepSelectedId?: number): ReturnType<SchoolDevice['load']>;
  saveSettings(settings: Partial<GlobalSettings>): Promise<GlobalSettings>;
  save(learning: SavedLearning, exams?: ExamCache): Promise<void>;
  discardLogin(): ReturnType<SchoolDevice['load']>;
  clear(): Promise<void>;
  retryReminderData(accounts: Account[]): Promise<void>;
  read(...args: [...SchoolRead, account: Account, signal?: AbortSignal, operation?: SchoolReadOperation]): Promise<unknown>;
  readExams(account: Account, jwTermCode: string, operation?: SchoolReadOperation): Promise<ExamCache>;
  saveExams(account: Account, exams: ExamCache): Promise<void>;
  answerNumber(rollcallId: string, numberCode: string, account: Account): Promise<AttendanceReceipt>;
  submitLocation(rollcallId: string, position: Position, account: Account): Promise<AttendanceReceipt>;
  submitQr(rollcallId: string, data: unknown, account: Account): Promise<AttendanceReceipt>;
};
export const todoKey = (item: SchoolTodo) => `${item.type}:${item.course_id}:${item.id}`;
export function todoView(item: SchoolTodo, now = new Date()) {
  return { id: todoKey(item), title: item.title, course: item.course_name, type: item.type, deadline: relativeTodoDeadline(item.end_time, now) };
}
export function todoDetail(snapshot: Pick<LearningSnapshot, 'account' | 'todos'>, id: string, accountId: string | undefined) {
  if (!snapshot.account || String(snapshot.account.lntId) !== accountId) return;
  const item = snapshot.todos.find(todo => todoKey(todo) === id);
  if (!item) return;
  return { title: item.title, course: item.course_name,
    deadline: fullTodoDeadline(item.end_time),
    ...(item.detail ? { detail: item.detail } : {}) };
}
function homeworkDetailFrom(value: unknown): HomeworkDetail {
  const detail = value as HomeworkDetail;
  if (typeof detail?.description !== 'string' || !Array.isArray(detail.uploads)) throw Error('INVALID_RESPONSE');
  const uploads = detail.uploads.map(upload => {
    if (!upload) throw Error('INVALID_RESPONSE');
    const { reference_id, name, size, type, allow_download, status } = upload;
    if (!Number.isSafeInteger(reference_id) || reference_id <= 0 || typeof name !== 'string'
      || !Number.isSafeInteger(size) || size < 0 || typeof type !== 'string'
      || typeof allow_download !== 'boolean' || typeof status !== 'string') throw Error('INVALID_RESPONSE');
    return { reference_id, name, size, type, allow_download, status };
  });
  return { description: detail.description, uploads };
}
export const downloadableHomeworkUpload = (upload: HomeworkUpload) => upload.type === 'document' && upload.allow_download && upload.status === 'ready';
export function homeworkText(description: string) {
  const lists: (number | null)[] = [];
  let link = '';
  const text = description.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(\/?)(a|article|b|big|blockquote|br|center|cite|code|dd|del|div|dl|dt|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|s|section|small|span|strike|strong|sub|sup|table|tbody|td|tfoot|th|thead|tr|u|ul|wbr)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag, closing, name: string) => {
      switch (name.toLowerCase()) {
        case 'ol': case 'ul':
          if (closing) { lists.pop(); return '\n'; }
          lists.push(name.toLowerCase() === 'ol' ? 0 : null);
          return '';
        case 'li': {
          if (closing) return '\n';
          const index = lists.length - 1;
          const number = lists[index];
          return typeof number === 'number' ? `\n${lists[index] = number + 1}. ` : '\n• ';
        }
        case 'img': return closing ? '' : '[图片]';
        case 'a': {
          if (closing) { const text = link ? ` (${link})` : ''; link = ''; return text; }
          const href = tag.match(/\s+href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
          link = (href?.[1] ?? href?.[2] ?? href?.[3] ?? '').trim();
          return '';
        }
        case 'td': case 'th': return closing ? '　' : '';
        case 'br': case 'hr': return '\n';
        case 'p': case 'div': case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        case 'tr': case 'table': case 'pre': return closing ? '\n' : '';
        default: return '';
      }
    });
  return decodeHTMLStrict(text).replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
function historyStatus(status: string): HistoryItem['status'] {
  switch (status) {
    case 'on_call_fine': return 'success';
    case 'on_call_arrive_late': return 'late';
    case 'absent': return 'absent';
    default: return 'unknown';
  }
}
export function historyView(item: SchoolHistory): HistoryItem {
  const type = item.is_radar ? methodLabel.radar : item.is_number ? methodLabel.number : item.type === 'qr_rollcall' ? methodLabel.qr
    : item.type && item.type !== 'manual' ? item.type : '教师点名';
  const time = schoolClock(new Date(item.rollcall_time)).toISOString();
  return { id: item.course_id + ':' + item.rollcall_id, course: item.course_name, date: time.slice(0, 10),
    time: time.slice(11, 16),
    type, status: historyStatus(item.status), detail: item.student_status_detail };
}
export function todayAttendanceStatuses(sessions: Session[], history: SchoolHistory[], rollcalls: Rollcall[], date: Date, rollcallsAt: number | null) {
  const statuses = new Map<string, TodayAttendance>();
  if (!sessions.length) return statuses;
  const day = historyDate(date);
  const readToday = rollcallsAt !== null && historyDate(new Date(rollcallsAt)) === day;
  const courseSessions = new Map<string, Session[]>();
  for (const session of sessions) {
    const group = courseSessions.get(session.courseId);
    if (group) group.push(session); else courseSessions.set(session.courseId, [session]);
  }
  const recorded = new Set<string>();
  function match(candidates: Session[], time: string, allowUntimed = false) {
    const at = /(?:Z|[+-]\d{2}:\d{2})$/.test(time) ? Date.parse(time) : NaN;
    if (Number.isFinite(at) ? historyDate(new Date(at)) !== day : !allowUntimed || !!time) return;
    const matches = candidates.length === 1 ? candidates : candidates.filter(session => {
      const [start, end] = sessionTime(session).split(' — ');
      return at >= Date.parse(`${day}T${start}:00+08:00`) && at <= Date.parse(`${day}T${end}:00+08:00`);
    });
    return matches.length === 1 ? matches[0].id : undefined;
  }
  for (const item of history) {
    const candidates = courseSessions.get(String(item.course_id));
    if (!candidates) continue;
    if (rollcalls.length && item.status !== 'absent') recorded.add(item.course_id + ':' + item.rollcall_id);
    const id = match(candidates, item.rollcall_time);
    if (!id || statuses.get(id) === 'not-signed') continue;
    const status = historyStatus(item.status);
    if (status === 'absent') statuses.set(id, 'not-signed');
    else if (status === 'unknown') statuses.set(id, 'unknown');
    else if (!statuses.has(id)) statuses.set(id, 'signed');
  }
  for (const item of rollcalls) {
    const candidates = courseSessions.get(item.courseId);
    if (!candidates || recorded.has(item.courseId + ':' + item.id)) continue;
    const id = match(candidates, item.time, readToday);
    if (id) statuses.set(id, 'not-signed');
  }
  return statuses;
}
const refreshFailureLabels = {
  profile: '身份读取失败',
  upload: '附件下载失败',
  attendance: '签到提交失败',
  lnt: '登录失败',
  jw: '登录失败',
  todos: '待办更新失败',
  homework: '部分作业详情更新失败',
  term: '当前学期读取失败',
  courses: '课程更新失败',
  history: '历史签到读取失败',
  rollcalls: '进行中签到更新失败',
  schedule: '课表更新失败',
  exams: '考试安排更新失败',
};
type RefreshResource = keyof typeof refreshFailureLabels;
type ReadResource = <T>(kind: RefreshResource, read: () => Promise<T>) => Promise<T | undefined>;

type SchoolFailure = { code?: string; system?: 'lnt' | 'jw'; missingSession?: boolean; officialMessage?: string };
const networkFailure = '网络连接失败';
function failureCode(error: unknown) {
  return (error as SchoolFailure)?.code ?? (error instanceof Error ? error.message : undefined);
}
function failureLabel({ kind, error }: { kind: RefreshResource; error: unknown }) {
  const { system, missingSession, officialMessage } = (error as SchoolFailure) ?? {};
  const code = failureCode(error);
  if (officialMessage) return officialMessage;
  if (code === 'NETWORK') return networkFailure;
  if (code === 'TIMEOUT') return '连接超时';
  const source = system ?? (kind === 'schedule' || kind === 'exams' || kind === 'jw' ? 'jw' : 'lnt');
  const school = source === 'jw' ? '教务' : '畅课';
  const label = school + refreshFailureLabels[kind];
  if (missingSession) return school + '未登录，请重新添加同一账号';
  if (code === 'AUTH_FAILED') return '统一认证失败';
  if (code === 'AUTH_REQUIRED') return school + '登录失效，请稍后重试';
  if (code?.startsWith('INVALID_')) return '学校数据异常';
  if (code === 'EXAM_ACCESS_DENIED') return '教务拒绝访问';
  if (code === 'HTTP_ERROR') return '学校服务异常';
  return label;
}
function authFailure(error: unknown) {
  const code = (error as SchoolFailure)?.code;
  return code === 'AUTH_REQUIRED' || code === 'AUTH_FAILED';
}
function serviceFailure(code?: string) {
  return code === 'HTTP_ERROR' || code === 'NETWORK' || code === 'TIMEOUT';
}
function readFailure(responses: PromiseSettledResult<unknown>[]) {
  const failures = responses.filter(result => result.status === 'rejected');
  return failures.find(({ reason }) => authFailure(reason)) ?? failures[0];
}
function todosFrom(list: unknown, cached = false): SchoolTodo[] {
  if (!Array.isArray(list)) throw Error('INVALID_TODOS');
  return list.map(row => {
    if (!row) throw Error('INVALID_TODOS');
    const { id, course_id, course_name, title, type, end_time } = row;
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(course_id)
      || typeof course_name !== 'string' || typeof title !== 'string' || typeof type !== 'string'
      || !(end_time == null || typeof end_time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(end_time) && Number.isFinite(Date.parse(end_time)))) throw Error('INVALID_TODOS');
    const item: SchoolTodo = { id, course_id, course_name, title, type, end_time };
    if (cached && type === 'homework' && row.detail !== undefined) {
      try { item.detail = homeworkDetailFrom(row.detail); } catch {}
    }
    return item;
  }).sort((a, b) => (a.end_time ? Date.parse(a.end_time) : Infinity) - (b.end_time ? Date.parse(b.end_time) : Infinity));
}
export function lntTermFrom(value: unknown): SchoolTerm {
  const response = value as { success?: unknown; semesters?: unknown } | null;
  const list = response?.semesters;
  if (response?.success === false || !Array.isArray(list) || !list.every(item => item && typeof item.is_active === 'boolean')) throw Error('INVALID_LNT_TERM');
  const active = list.filter(item => item.is_active);
  const term = active[0];
  if (active.length !== 1 || !Number.isSafeInteger(term.id) || term.id <= 0
    || typeof term.name !== 'string' || !term.name.trim()) throw Error('INVALID_LNT_TERM');
  return { id: term.id, name: term.name };
}
function coursesFrom(list: unknown, term: SchoolTerm): SchoolCourse[] {
  if (!Array.isArray(list)) throw Error('INVALID_COURSES');
  const courses: SchoolCourse[] = [];
  const ids = new Set<number>();
  for (const row of list) {
    if (!row) throw Error('INVALID_COURSES');
    const { id, course_code, name, semester_id } = row;
    if (!Number.isSafeInteger(id) || ids.has(id) || typeof course_code !== 'string' || typeof name !== 'string'
      || !Number.isSafeInteger(semester_id) || semester_id <= 0) throw Error('INVALID_COURSES');
    ids.add(id);
    if (semester_id === term.id) courses.push({ id, course_code, name, semester_id });
  }
  return courses;
}
function historyRecord(item: SchoolHistory, course: SchoolCourse, day?: string) {
  if (!(item && Number.isSafeInteger(item.rollcall_id)
    && typeof item.rollcall_time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(item.rollcall_time) && Number.isFinite(Date.parse(item.rollcall_time))
    && typeof item.status === 'string'
    && (item.student_status_detail == null || typeof item.student_status_detail === 'string')
    && (item.is_number === undefined || typeof item.is_number === 'boolean') && (item.is_radar === undefined || typeof item.is_radar === 'boolean')
    && (item.type === undefined || typeof item.type === 'string'))) throw Error('INVALID_HISTORY');
  if (day !== undefined && historyDate(new Date(item.rollcall_time)) !== day) return;
  const { rollcall_id, rollcall_time, status, student_status_detail, is_number, is_radar, type } = item;
  return { course_id: course.id, course_name: course.name, rollcall_id, rollcall_time, status,
    student_status_detail: student_status_detail ?? null,
    ...(is_number !== undefined && { is_number }),
    ...(is_radar !== undefined && { is_radar }), ...(type !== undefined && { type }) };
}
function historyFrom(value: unknown, course: SchoolCourse, day?: string): SchoolHistory[] {
  const response = value as { success?: unknown; rollcalls?: unknown } | null;
  if (response?.success === false || !Array.isArray(response?.rollcalls)) throw Error('INVALID_HISTORY');
  const history: SchoolHistory[] = [];
  for (const row of response.rollcalls) {
    const record = historyRecord(row, course, day);
    if (record) history.push(record);
  }
  return history;
}
const sortHistory = (items: SchoolHistory[]) => items.sort((a, b) => Date.parse(b.rollcall_time) - Date.parse(a.rollcall_time));
const remainingRollcalls = (rollcalls: Rollcall[], attendance: CompletedAttendance) =>
  rollcalls.filter(({ id }) => !Object.hasOwn(attendance, id));
function cacheFrom(value: unknown): SavedLearning | null {
  if (value === null) return null;
  const data = value as SavedLearning;
  if (data?.version !== 1) throw Error('INVALID_CACHE');
  const { account, term, schedule: cachedSchedule, scheduleAt, historyAt, rollcalls, attendance } = data;
  if (!account || !Number.isSafeInteger(account.lntId) || account.lntId <= 0
    || typeof account.studentNumber !== 'string' || !account.studentNumber.trim() || typeof account.name !== 'string'
    || !(data.todosAt === null ? Array.isArray(data.todos) && !data.todos.length : Number.isFinite(data.todosAt))
    || !(data.coursesAt === null ? term === null && Array.isArray(data.courses) && !data.courses.length
      : term && Number.isSafeInteger(term.id) && term.id > 0 && typeof term.name === 'string' && term.name.trim() && Number.isFinite(data.coursesAt))) throw Error('INVALID_CACHE');
  const courses = term ? coursesFrom(data.courses, term) : [];
  if (courses.length !== data.courses.length) throw Error('INVALID_CACHE');
  const schedule = scheduleCacheFrom(cachedSchedule, scheduleAt);
  if (!Array.isArray(data.history) || !(historyAt === null ? data.history.length === 0 : Number.isFinite(historyAt))) throw Error('INVALID_CACHE');
  const owners = new Map(courses.map(course => [course.id, course]));
  const history = sortHistory(data.history.map(item => {
    const course = owners.get(item?.course_id);
    if (!course) throw Error('INVALID_CACHE');
    return historyRecord(item, course)!;
  }));
  if (!Array.isArray(rollcalls) || !rollcalls.every(item => item && typeof item.id === 'string' && item.id.trim()
    && typeof item.courseId === 'string' && item.courseId.trim() && typeof item.title === 'string' && typeof item.time === 'string'
    && ['number', 'qr', 'radar'].includes(item.method)) || !attendance || typeof attendance !== 'object' || Array.isArray(attendance)
    || !Object.values(attendance).every(result => result === 'success' || result === 'ended')) throw Error('INVALID_CACHE');
  return { version: 1, account, term, courses, coursesAt: data.coursesAt, schedule, scheduleAt,
    todos: todosFrom(data.todos, true), todosAt: data.todosAt, rollcalls, rollcallsAt: typeof data.rollcallsAt === 'number' && Number.isFinite(new Date(data.rollcallsAt).getTime()) ? data.rollcallsAt : null, attendance, history, historyAt };
}

const reminderCleanupFailure = '账号提醒清理失败，请重试';
const attendanceSaveFailure = '签到结果已收到，但本机保存失败，请刷新核对';

export function createLearning(device: SchoolDevice, now = Date.now, pollingRollcalls = (_account: Account) => false, stopReminders = async (_accountId: number) => {}, settleReminderAccount = async (_target?: number | null | number[]) => {}) {
  const emptyTermBrowse = { scheduleTerms: null, temporarySchedule: null, scheduleTermLoading: false };
  const empty = { ...emptyTermBrowse, account: null, todos: [], todosAt: null, term: null, courses: [], coursesAt: null, schedule: null, scheduleAt: null, exams: null, examRefreshing: false, examMessage: null, history: [], historyAt: null, historyRefreshing: false, historyMessage: null, homeRefreshAt: null, rollcalls: [], rollcallsAt: null, attendance: {}, pendingAttendance: {}, authenticated: false, ready: true, refreshing: false, loggingIn: false, loginProgress: null, message: null, metadataRestoreFailed: false, reminderCleanupFailed: false };
  let state: LearningSnapshot = { ...empty, ...defaultSettings(), accounts: [], ready: false };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<LearningSnapshot>) => {
    state = { ...state, ...patch };
    if (patch.rollcalls || patch.attendance) state.rollcalls = remainingRollcalls(state.rollcalls, state.attendance);
    listeners.forEach(listener => listener());
  };
  let generation = 0;
  let identity = 0;
  let pollRevision = 0;
  let foregroundRollcalls: { identity: number; accountId: number; at: number; result: Promise<Rollcall[]> } | undefined;
  const submissions = new Map<string, { dismissed: boolean; task: Promise<AttendanceReceipt> }>();
  let writing = Promise.resolve();
  let attendanceNeedsSave = false;
  let operation: { task: Promise<boolean>; historySaved: boolean } | null = null;
  let historyOperation: Promise<boolean> | null = null;
  let examOperation: Promise<boolean> | null = null;
  let calendarRead: {
    owner: number;
    task: Promise<{ calendar: Awaited<ReturnType<typeof readAcademicCalendar>>; renewed?: boolean }>;
  } | null = null;
  let termsRequest: { controller: AbortController; task: Promise<boolean> } | null = null;
  let temporaryRequest: AbortController | null = null;
  let restoring: Promise<boolean> | null = null;
  let initialLogin: Promise<boolean> | null = null;
  let accountChange: 'current' | 'others' | null = null;
  let otherReminderCleanup: { ids: number[]; dataFailed: boolean; ownerCleanupFailed: boolean } | undefined;
  const current = (version: number) => generation === version;
  function enqueueWrite<T>(write: () => Promise<T>): Promise<T> {
    const result = writing.then(write);
    writing = result.then(() => {}, () => {});
    return result;
  }
  const completed = () => ({ ...state.attendance, ...state.pendingAttendance });
  async function saveLearning(changes: Partial<LearningData> = {}, exams?: ExamCache, base = state) {
    const { account, todos, todosAt, term, courses, coursesAt, schedule, scheduleAt, rollcalls, rollcallsAt, history, historyAt } = { ...base, ...changes };
    if (!account) throw Error('INVALID_CACHE');
    const attendance = { ...base.attendance, ...base.pendingAttendance };
    await device.save({ version: 1, account, todos, todosAt, term, courses, coursesAt, schedule, scheduleAt,
      rollcalls: remainingRollcalls(rollcalls, attendance), rollcallsAt, history, historyAt, attendance }, exams);
    attendanceNeedsSave = false;
    if (state.message === attendanceSaveFailure) publish({ message: null });
  }
  function canNotifyRollcall(id: string) {
    return state.rollcalls.some(item => item.id === id)
      && !Object.hasOwn(state.attendance, id) && !Object.hasOwn(state.pendingAttendance, id) && !submissions.has(id);
  }
  async function refreshPendingRollcalls(account: Account, signal: AbortSignal, valid: () => boolean) {
    const version = identity;
    const sameIdentity = () => version === identity && state.account?.lntId === account.lntId;
    const sameSession = () => sameIdentity() && state.authenticated && !state.loggingIn;
    if (!valid() || !sameSession()) return [];
    let activities: Rollcall[];
    let rollcallsAt = now();
    const reading = foregroundRollcalls;
    const shared = reading?.identity === version && reading.accountId === account.lntId;
    try {
      if (shared) {
        rollcallsAt = reading.at;
        activities = await reading.result;
      } else activities = rollcallsFrom(await device.read('rollcalls', undefined, account, signal));
    } catch (error) {
      if (signal.aborted || !valid() || !sameSession()) throw error;
      if (!shared) publish({ message: failureLabel({ kind: 'rollcalls', error }) });
      throw error;
    }
    return enqueueWrite(async () => {
      if (!valid() || !sameSession()) return [];
      const rollcalls = remainingRollcalls(activities, state.attendance);
      const unchanged = rollcalls.length === state.rollcalls.length && rollcalls.every((activity, index) => {
        const previous = state.rollcalls[index];
        return activity.id === previous.id && activity.courseId === previous.courseId && activity.method === previous.method
          && activity.time === previous.time && activity.title === previous.title;
      });
      const dayChanged = rollcalls.some(item => !item.time) && (state.rollcallsAt === null || historyDate(new Date(state.rollcallsAt)) !== historyDate(new Date(rollcallsAt)));
      const changed = !unchanged || dayChanged || state.rollcallsAt === null;
      if (changed || attendanceNeedsSave) {
        await saveLearning(changed ? { rollcalls, rollcallsAt } : {});
        if (!sameIdentity()) return [];
      }
      pollRevision++;
      const recovered = ['AUTH_REQUIRED', 'AUTH_FAILED'].some(code =>
        state.message === failureLabel({ kind: 'rollcalls', error: { code } }));
      if (changed || recovered) publish({
        ...(changed ? { rollcalls, rollcallsAt } : {}),
        ...(recovered && valid() && sameSession() ? { message: null } : {}),
      });
      return valid() && sameSession() ? state.rollcalls : [];
    });
  }
  function rememberAttendance() {
    const version = identity;
    writing = writing.then(async () => {
      if (version !== identity || !state.account) return;
      attendanceNeedsSave = true;
      await saveLearning();
    }).catch(() => {
      if (version === identity) publish({ message: attendanceSaveFailure });
    });
  }
  function refreshAfterAttendance() {
    const version = identity;
    if (operation) {
      void operation.task.then(() => {
        if (version === identity) void update();
      });
    } else void update();
  }
  async function cleanReminderOwner(target: number | null | number[]) {
    try {
      await settleReminderAccount(target);
      return true;
    } catch (error) {
      void logRuntime('cache-clear', 'failed', error);
      return false;
    }
  }
  function accountSnapshot(data: Awaited<ReturnType<SchoolDevice['load']>>) {
    const { learning, account, selected, accounts, settings, exams = null } = data;
    let saved: SavedLearning | null = null;
    let message: string | null = null;
    try { saved = cacheFrom(learning); }
    catch (error) { void logRuntime('cache-read', 'failed', error); message = '学校本机数据读取失败，请重试或退出清理'; }
    if (selected && !saved && !message) message = '学校学习数据缺失，请重新登录';
    return { ...empty, ...saved, ...settings, exams, accounts, account: account ?? selected, authenticated: !!account && !!saved,
      reminderCleanupFailed: !!data.reminderCleanupFailed, message };
  }
  async function publishAccount(data: Awaited<ReturnType<SchoolDevice['load']>>, version: number, homeRefreshAt: Date | null = null, cleanupReminders = true) {
    if (!current(version)) return;
    const snapshot = accountSnapshot(data);
    const cleaned = !cleanupReminders || await cleanReminderOwner(snapshot.account?.lntId ?? null);
    if (!current(version)) return;
    otherReminderCleanup = undefined;
    const reminderCleanupFailed = snapshot.reminderCleanupFailed || !cleaned;
    attendanceNeedsSave = false;
    const sameAccount = state.account && state.account.lntId === snapshot.account?.lntId;
    publish({ ...snapshot, ...(sameAccount ? {
      scheduleTerms: state.scheduleTerms, temporarySchedule: state.temporarySchedule, scheduleTermLoading: state.scheduleTermLoading,
    } : {}), homeRefreshAt, reminderCleanupFailed, message: snapshot.message ?? (reminderCleanupFailed ? reminderCleanupFailure : null) });
  }
  function restore(retryCleanup = false): Promise<boolean> {
    if (accountChange === 'current') return Promise.resolve(false);
    if (restoring) return restoring;
    if (state.ready && !state.metadataRestoreFailed && !retryCleanup) return Promise.resolve(true);
    if (accountChange === 'others') return Promise.resolve(false);
    if (state.loggingIn || state.refreshing) return Promise.resolve(false);
    const version = generation;
    const attempt = (async () => {
      try {
        await publishAccount(await device.load(), version, null, retryCleanup);
        return current(version);
      } catch {
        if (current(version)) {
          publish(retryCleanup ? { message: reminderCleanupFailure } : { ready: true, metadataRestoreFailed: true, message: '学校本机数据读取失败，请重试或退出清理' });
        }
        return false;
      }
    })().finally(() => { if (restoring === attempt) restoring = null; });
    return restoring = attempt;
  }
  async function readHomework(todo: SchoolTodo, account: Account, read: SchoolDevice['read']) {
    const response = await read('homework', { activityId: todo.id }, account) as { id?: unknown; course_id?: unknown; type?: unknown; data?: { description?: unknown }; uploads?: unknown } | null;
    if (response?.id !== todo.id || response.course_id !== todo.course_id || response.type !== todo.type) throw Error('INVALID_RESPONSE');
    return homeworkDetailFrom({ description: response.data?.description, uploads: response.uploads });
  }
  async function readTodos(account: Account, version: number, resource: ReadResource, cached: SchoolTodo[], read: SchoolDevice['read']) {
    const listed = await resource('todos', async () => {
      const response = await read('todos', undefined, account) as { success?: unknown; todo_list?: unknown } | null;
      if (response?.success === false) throw Error('INVALID_TODOS');
      return todosFrom(response?.todo_list);
    });
    if (!current(version) || listed === undefined) return;
    const previous = new Map(cached.map(item => [todoKey(item), item.detail]));
    const details = new Map<string, Promise<HomeworkDetail | undefined>>();
    await Promise.all(listed.map(async todo => {
      if (todo.type !== 'homework') return;
      const key = todoKey(todo);
      let reading = details.get(key);
      if (!reading) {
        reading = resource('homework', () => readHomework(todo, account, read));
        details.set(key, reading);
      }
      const detail = await reading ?? previous.get(key);
      if (detail) todo.detail = detail;
    }));
    return { todos: listed, todosAt: now() };
  }
  async function readHistory(courses: SchoolCourse[], account: Account, day?: string, read?: SchoolDevice['read']): Promise<SchoolHistory[]> {
    const controller = read ? undefined : new AbortController();
    const operation = { signal: controller?.signal };
    const responses = await Promise.allSettled(courses.map(async course => {
      try {
        const params = { courseId: course.id };
        const data = await (read ? read('history', params, account) : device.read('history', params, account, undefined, operation));
        return historyFrom(data, course, day);
      } catch (error) {
        if (failureCode(error) === 'NETWORK') controller?.abort();
        throw error;
      }
    }));
    const disconnected = responses.find(result => result.status === 'rejected' && failureCode(result.reason) === 'NETWORK');
    if (disconnected?.status === 'rejected') throw disconnected.reason;
    const failure = readFailure(responses);
    if (failure) throw failure.reason;
    return responses.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  }
  async function refreshAcademicCalendar(account: Account, cached: SchoolSchedule | null, operation: SchoolReadOperation) {
    const owner = identity;
    if (calendarRead?.owner !== owner) {
      const task = readAcademicCalendar(device, account, now, cached, operation)
        .then(calendar => ({ calendar, renewed: operation.renewed }))
        .finally(() => { if (calendarRead?.task === task) calendarRead = null; });
      calendarRead = { owner, task };
    }
    const { calendar, renewed } = await calendarRead.task;
    if (renewed) operation.renewed = true;
    return calendar;
  }
  function resetTermBrowse() {
    termsRequest?.controller.abort();
    termsRequest = null;
    temporaryRequest?.abort();
    temporaryRequest = null;
  }

  function loadScheduleTerms(): Promise<boolean> {
    const { account, authenticated, loggingIn, scheduleTerms } = state;
    if (!account || !authenticated || loggingIn) return Promise.resolve(false);
    if (scheduleTerms) return Promise.resolve(true);
    if (termsRequest) return termsRequest.task;
    const owner = identity;
    const controller = new AbortController();
    const task = readScheduleTerms(device, account, { signal: controller.signal })
      .then(terms => {
        if (controller.signal.aborted || identity !== owner) return false;
        const enrollmentYear = /^\d{3}(20\d{2})\d{7}$/.exec(account.studentNumber)?.[1];
        publish({ scheduleTerms: terms.filter(term => !enrollmentYear
          || term.jwTermCode.slice(0, 4) >= enrollmentYear || term.jwTermCode === state.schedule?.jwTermCode) });
        return true;
      })
      .catch(error => {
        if (controller.signal.aborted || identity !== owner) return false;
        void logRuntime('jw-timetable', 'failed', error);
        throw Error(failureLabel({ kind: 'schedule', error }));
      })
      .finally(() => { if (termsRequest?.task === task) termsRequest = null; });
    termsRequest = { controller, task };
    return task;
  }

  function returnToCurrentSchedule() {
    temporaryRequest?.abort();
    temporaryRequest = null;
    if (state.temporarySchedule || state.scheduleTermLoading) publish({ temporarySchedule: null, scheduleTermLoading: false });
  }

  async function selectScheduleTerm(code: string): Promise<boolean> {
    const { account, authenticated, loggingIn, schedule, scheduleTerms } = state;
    if (!account || loggingIn) return false;
    if (code === schedule?.jwTermCode) {
      returnToCurrentSchedule();
      return true;
    }
    const term = scheduleTerms?.find(item => item.jwTermCode === code);
    if (!authenticated || !term) return false;
    temporaryRequest?.abort();
    const request = temporaryRequest = new AbortController();
    publish({ scheduleTermLoading: true });
    try {
      const temporarySchedule = await readTemporarySchedule(device, account, term, { signal: request.signal });
      if (temporaryRequest !== request) return false;
      publish({ temporarySchedule, scheduleTermLoading: false });
      return true;
    } catch (error) {
      if (temporaryRequest !== request) return false;
      request.abort();
      void logRuntime('jw-timetable', 'failed', error);
      throw Error(failureLabel({ kind: 'schedule', error }));
    } finally {
      if (temporaryRequest === request) {
        temporaryRequest = null;
        if (state.scheduleTermLoading) publish({ scheduleTermLoading: false });
      }
    }
  }

  function update(credentials?: Credentials): Promise<boolean> {
    const login = !!credentials;
    if (accountChange === 'current' || (login && accountChange === 'others')) return Promise.resolve(false);
    if (operation && (!login || state.loggingIn)) return operation.task;
    if (!login && (!state.authenticated || !state.account)) return Promise.resolve(false);
    if (!login && historyOperation) {
      const version = identity;
      return historyOperation.then(() => version === identity && update());
    }
    if (login) { identity++; resetTermBrowse(); submissions.clear(); historyOperation = null; examOperation = null; }
    const version = ++generation;
    const loginIdentity = identity;
    const started = Date.now();
    const refreshAt = new Date(now());
    let diagnosticError: unknown;
    const includeSchedule = login || state.refreshSchedule;
    const progress = (loginProgress: string) => { if (login && current(version)) publish({ loginProgress }); };
    publish({ loggingIn: login, refreshing: !login, message: null, ...(login ? { ...emptyTermBrowse, attendance: completed(), pendingAttendance: {}, examRefreshing: false, historyRefreshing: false, historyMessage: null } : { homeRefreshAt: refreshAt }) });
    const previous = state;
    const active = { task: null! as Promise<boolean>, historySaved: false };
    let remindersClean = true;
    active.task = (async () => {
      const failures: { kind: RefreshResource; error: unknown }[] = [];
      const sessions: SchoolSessions = {};
      let failure = '学校登录失败，请重试';
      let base: LearningSnapshot;
      let bound = false;
      let newAccount = false;
      let changesCurrent = false;
      let reminderOwnerKnown = true;
      try {
        await writing;
        if (!current(version)) return false;
        base = state;
        if (login) {
          await settleReminderAccount();
          if (!current(version)) return false;
          let retainSession: keyof SchoolSessions | undefined;
          for (const system of ['lnt', 'jw'] as const) {
            progress(system === 'lnt' ? '正在登录畅课' : '正在登录教务');
            try { sessions[system] = await device.openSession(system, credentials); }
            catch (error) {
              const code = (error as SchoolFailure)?.code;
              if (code === 'CANCELLED') throw error;
              if (system === 'lnt') {
                failure = failureLabel({ kind: system, error });
                throw error;
              }
              failures.push({ kind: system, error });
              if (serviceFailure(code)) retainSession = system;
            }
          }
          if (failures.length) failure = failureLabel(failures[0]);
          if (sessions.lnt) progress('正在读取畅课数据');
          const { account, learning, accounts, settings, exams = null } = await device.bindSessions(credentials, sessions, retainSession).catch(error => {
            if (!sessions.lnt || error?.system !== 'lnt' || error.code === 'CANCELLED') throw error;
            failures.push({ kind: 'profile', error });
            failure = failureLabel({ kind: 'profile', error });
            if (!sessions.jw) throw error;
            delete sessions.lnt;
            return device.bindSessions(credentials, sessions, serviceFailure(error.code) ? 'lnt' : undefined);
          });
          if (!current(version)) return false;
          let saved: ReturnType<typeof cacheFrom> = null;
          try { saved = cacheFrom(learning); } catch (error) { void logRuntime('cache-read', 'failed', error); }
          bound = true;
          newAccount = !accounts.some(item => item.lntId === account.lntId);
          changesCurrent = state.account !== null && state.account.lntId !== account.lntId;
          base = { ...empty, ...saved, ...settings, exams, accounts, account, authenticated: true,
            loggingIn: true, homeRefreshAt: new Date(now()) };
        }
        if (!current(version)) return false;
        const { account } = base;
        if (!account) return false;
        const stoppedSystems = new Set<keyof SchoolSessions>();
        const skippedRequest = Symbol('skipped school request');
        const refreshController = login ? undefined : new AbortController();
        const signal = refreshController?.signal;
        let networkError: unknown;
        const stopForNetwork = (error: unknown) => {
          if (refreshController && !signal?.aborted && failureCode(error) === 'NETWORK') {
            networkError = error;
            refreshController.abort();
          }
        };
        const readOperations: Record<keyof SchoolSessions, SchoolReadOperation> = { lnt: { signal }, jw: { signal } };
        const read: SchoolDevice['read'] = async (...args) => {
          const system = args[0].startsWith('jw') ? 'jw' : 'lnt';
          if (!current(version) || signal?.aborted || (args[0] !== 'jwClass' && stoppedSystems.has(system))) throw skippedRequest;
          args[4] = readOperations[system];
          try { return await device.read(...args); }
          catch (error) {
            if (args[0] !== 'jwClass') stopForNetwork(error);
            throw error;
          }
        };
        async function resource<T>(kind: RefreshResource, request: () => Promise<T>): Promise<T | undefined> {
          const system = kind === 'schedule' || kind === 'exams' ? 'jw' : 'lnt';
          if (stoppedSystems.has(system)) return;
          const logOperation = kind === 'schedule' ? 'jw-timetable' : kind === 'exams' ? 'jw-exams' : 'school-request';
          const started = Date.now();
          try { return await request(); }
          catch (error) {
            if (error === skippedRequest) return;
            stopForNetwork(error);
            if (signal?.aborted) return;
            const code = failureCode(error);
            if (code?.startsWith('INVALID_') || serviceFailure(code) || authFailure(error)) {
              stoppedSystems.add(system);
            }
            failures.push({ kind, error });
            void logRuntime(logOperation, 'failed', error, logOperation === 'school-request' ? undefined : Date.now() - started);
            return undefined;
          }
        }
        const next: Partial<LearningData> = {};
        let historySaved = false;
        const revisionAtReadStart = pollRevision;
        const day = historyDate(refreshAt);

        async function updateHistory(courses: SchoolCourse[], schedule: SchoolSchedule | null, sameTerm: boolean) {
          const historyCourses = login ? courses : coursesOnDay(courses, schedule, refreshAt);
          if (!login && !historyCourses.length) return;
          const previous = sameTerm ? next.history ?? base.history : [];
          const fetched = await resource('history', () => readHistory(historyCourses, account!, login ? undefined : day, read));
          if (!current(version)) return;
          if (fetched !== undefined) {
            if (login) next.history = sortHistory(fetched);
            else {
              const ids = new Set(historyCourses.map(course => course.id));
              next.history = sortHistory([
                ...previous.filter(item => !ids.has(item.course_id) || historyDate(new Date(item.rollcall_time)) !== day),
                ...fetched,
              ]);
            }
            next.historyAt = now();
            historySaved = login;
          } else {
            next.history = previous;
            next.historyAt = sameTerm ? base.historyAt : null;
          }
        }

        const updateCourses = async () => {
          const term = await resource('term', async () => lntTermFrom(await read('lntTerms', undefined, account)));
          if (!current(version) || !term) return;
          const courses = await resource('courses', async () => {
            const response = await read('courses', { semesterId: term.id }, account) as { success?: unknown; courses?: unknown } | null;
            if (response?.success === false) throw Error('INVALID_COURSES');
            return coursesFrom(response?.courses, term);
          });
          if (!current(version) || courses === undefined) return;
          const sameTerm = base.term?.id === term.id;
          next.term = term;
          next.courses = courses;
          next.coursesAt = now();
          if (!sameTerm) {
            next.history = [];
            next.historyAt = null;
          } else {
            const owners = new Map(courses.map(course => [course.id, course.name]));
            next.history = base.history.filter(item => owners.has(item.course_id)).map(item =>
              item.course_name === owners.get(item.course_id) ? item : { ...item, course_name: owners.get(item.course_id)! });
          }
          // Ordinary history waits for the updated timetable when timetable refresh is enabled.
          if (login || !includeSchedule) await updateHistory(courses, base.schedule, sameTerm);
        };
        const updateRollcalls = async () => {
          if (!login && pollingRollcalls(account)) return;
          const reading = { identity, accountId: account.lntId, at: now(), result: read('rollcalls', undefined, account).then(rollcallsFrom) };
          foregroundRollcalls = reading;
          try {
            const rollcalls = await resource('rollcalls', () => reading.result);
            if (rollcalls !== undefined) {
              next.rollcalls = rollcalls;
              next.rollcallsAt = reading.at;
            }
          } finally { if (foregroundRollcalls === reading) foregroundRollcalls = undefined; }
        };
        if (!login || sessions.lnt) {
          const [todos] = await Promise.all([readTodos(account, version, resource, base.todos, read), updateCourses(), updateRollcalls()]);
          Object.assign(next, todos);
        }
        if (!current(version)) return false;
        if (signal?.aborted) throw networkError;
        if (sessions.jw) progress('正在读取教务数据');
        const calendar = login
          ? sessions.jw && readAcademicCalendar({ read }, account, now, base.schedule)
          : includeSchedule ? refreshAcademicCalendar(account, base.schedule, readOperations.jw) : undefined;
        const [schedule, exams] = await Promise.all([
          calendar ? resource('schedule', async () => readSchedule({ read }, account, await calendar)) : undefined,
          calendar && sessions.jw
            ? resource('exams', async () => {
              const { jwTermCode } = await calendar;
              if (stoppedSystems.has('jw')) throw skippedRequest;
              return device.readExams(account, jwTermCode, readOperations.jw);
            })
            : undefined,
        ]);
        if (!current(version)) return false;
        if (signal?.aborted) throw networkError;
        if (schedule !== undefined) {
          next.schedule = schedule;
          next.scheduleAt = now();
        }
        if (!login && schedule !== undefined && next.courses !== undefined) {
          await updateHistory(next.courses, schedule, base.term?.id === next.term?.id);
        }
        if (!current(version)) return false;
        if (signal?.aborted) throw networkError;
        const firstFailure = failures.find(({ error }) => authFailure(error)) ?? failures.find(({ kind }) => kind !== 'homework') ?? failures[0];
        diagnosticError = firstFailure?.error;
        const message = firstFailure ? failureLabel(firstFailure) : null;
        const examFailure = failures.find(({ kind }) => kind === 'exams' || kind === 'jw');
        const examMessage = examFailure ? failureLabel(examFailure) : null;
        progress('正在保存学习数据');
        failure = attendanceNeedsSave ? attendanceSaveFailure : '学校数据保存失败';
        const success = await enqueueWrite(async () => {
          if (!current(version)) return false;
          if (!login && pollRevision !== revisionAtReadStart) {
            delete next.rollcalls;
            delete next.rollcallsAt;
          }
          if (login || Object.keys(next).length || attendanceNeedsSave) {
            try { await saveLearning(next, exams, login ? base : state); }
            catch (error) {
              if (exams) void logRuntime('jw-exams-save', 'failed', error);
              throw error;
            }
            if (exams) void logRuntime('jw-exams-save', 'success');
          }
          if (identity !== loginIdentity) return false;
          if (login) {
            const accounts = newAccount ? [...base.accounts, account] : base.accounts.map(item => item.lntId === account.lntId ? account : item);
            publish({ ...base, ...settingsFrom(state), ...next, exams: exams ?? base.exams, accounts, examMessage,
              message, loginProgress: state.loginProgress });
          } else publish({ ...next, message });
          return current(version);
        });
        active.historySaved = success && historySaved;
        if (success && changesCurrent) void logRuntime('account-switch', 'success', undefined, Date.now() - started);
        return success && (login || failures.every(({ kind, error }) => kind === 'homework' && !authFailure(error)));
      } catch (error) {
        diagnosticError = error;
        if (current(version)) {
          if (bound) {
            const restored = await device.discardLogin().catch(error => {
              void logRuntime('cache-write', 'failed', error);
              failure += '。恢复原账号失败，请重试';
              return device.load().catch(() => null);
            });
            if (restored && current(version)) {
              const snapshot = accountSnapshot(restored);
              publish({ ...snapshot, loggingIn: true, message: snapshot.message ? failure + '。' + snapshot.message : failure });
            } else if (current(version)) {
              reminderOwnerKnown = false;
              publish({ ...previous, ...settingsFrom(state), authenticated: false, loggingIn: true, refreshing: false,
                historyRefreshing: false, examRefreshing: false, message: failure });
            }
            return false;
          }
          const code = failureCode(error);
          publish({ message: code === 'NETWORK' ? networkFailure : code === 'CANCELLED' ? null : failure });
        }
        return false;
      } finally {
        if (current(version) || (login && identity === loginIdentity)) {
          if (login) {
            remindersClean = reminderOwnerKnown && await cleanReminderOwner(state.account?.lntId ?? null);
            otherReminderCleanup = undefined;
            if (!remindersClean || state.reminderCleanupFailed) {
              remindersClean = false;
              publish({ reminderCleanupFailed: true, message: state.message ? state.message + '。' + reminderCleanupFailure : reminderCleanupFailure });
            }
          }
          operation = null;
          publish({ loggingIn: false, loginProgress: null, refreshing: false });
        }
      }
    })().then(saved => saved && remindersClean);
    void active.task.then(saved => logRuntime(login ? 'login' : 'refresh', saved && !diagnosticError ? 'success' : 'failed', diagnosticError, Date.now() - started));
    operation = active;
    return active.task;
  }
  function submitAttendance(id: string, method: Rollcall['method'], valid: boolean, send: (account: Account) => Promise<AttendanceReceipt>,
    sharing?: { code: string; allowed: () => boolean }): Promise<AttendanceReceipt> {
      const unavailable: AttendanceReceipt = { result: 'failed', message: '签到不可用，请刷新后重试' };
      const existing = submissions.get(id);
      if (existing) return existing.task;
      const { account } = state;
      const activity = state.rollcalls.find(item => item.id === id && item.method === method);
      if (!state.authenticated || state.loggingIn || !account || !valid || state.attendance[id] || state.pendingAttendance[id]
        || !activity) return Promise.resolve(unavailable);
      const record = sharing && {
        code: sharing.code, id: activity.id,
        courseName: activity.title ?? schoolScheduleView(state).courseFor(activity.courseId)?.title ?? '签到活动',
        attendanceStartAt: activity.time || new Date(now()).toISOString(),
      };
      const version = identity;
      const active = { dismissed: false, task: null! as Promise<AttendanceReceipt> };
      const started = Date.now();
      submissions.set(id, active);
      active.task = (async () => {
        let receipt: AttendanceReceipt;
        let diagnosticError: unknown;
        try { receipt = await send(account); }
        catch (error) {
          diagnosticError = error;
          const message = failureLabel({ kind: 'attendance', error });
          receipt = { result: 'failed', message: authFailure(error) ? message : message + '，提交结果未知，请核实本人记录' };
        }
        void logRuntime('attendance', receipt.result, diagnosticError, Date.now() - started);
        if (identity !== version) return { result: 'failed', message: '登录状态已改变，请刷新核对签到结果' } as AttendanceReceipt;
        if (receipt.result === 'success' && record && state.developerMode && state.attendanceCodeQuery && sharing?.allowed()) {
          void uploadAttendanceCodeTest(record).catch(() => {});
        }
        if (receipt.result !== 'failed') {
          if (active.dismissed) publish({ attendance: { ...state.attendance, [id]: receipt.result } });
          else publish({ pendingAttendance: { ...state.pendingAttendance, [id]: receipt.result } });
          rememberAttendance();
          if (active.dismissed && receipt.result === 'success') refreshAfterAttendance();
        }
        return receipt;
      })().finally(() => { if (submissions.get(id) === active) submissions.delete(id); });
      return active.task;
  }
  function refreshHistory(): Promise<boolean> {
    if (accountChange === 'current') return Promise.resolve(false);
    if (operation) {
      const active = operation;
      const version = identity;
      return active.task.then(() => version === identity && (active.historySaved && state.authenticated ? true : refreshHistory()));
    }
    if (!state.ready) return restore().then(restored => restored ? refreshHistory() : false);
    if (historyOperation) return historyOperation;
    if (!state.authenticated) return Promise.resolve(false);
    const { account, courses, coursesAt } = state;
    if (!account || coursesAt === null) {
      publish({ historyMessage: '请先刷新个人资料和当前学期课程' });
      return Promise.resolve(false);
    }
    const version = generation;
    const sessionIdentity = identity;
    const started = Date.now();
    let diagnosticError: unknown;
    publish({ historyRefreshing: true, historyMessage: null });
    const task = (async () => {
      let failure: string | undefined;
      try {
        const history = sortHistory(await readHistory(courses, account));
        if (!current(version)) return false;
        const historyAt = now();
        failure = '历史签到保存失败';
        return await enqueueWrite(async () => {
          if (!current(version)) return false;
          await saveLearning({ history, historyAt });
          if (identity !== sessionIdentity) return false;
          publish({ history, historyAt });
          return current(version);
        });
      } catch (error) {
        diagnosticError = error;
        if (current(version)) publish({ historyMessage: failure ?? failureLabel({ kind: 'history', error }) });
        return false;
      } finally {
        if (current(version)) { historyOperation = null; publish({ historyRefreshing: false }); }
      }
    })();
    void task.then(saved => logRuntime('refresh-history', saved ? 'success' : 'failed', diagnosticError, Date.now() - started));
    historyOperation = task;
    return task;
  }
  function refreshExams(): Promise<boolean> {
    if (examOperation) return examOperation;
    const account = state.account;
    if (accountChange === 'current' || state.loggingIn || !account || !state.authenticated) return Promise.resolve(false);
    const owner = identity;
    const valid = () => identity === owner && state.account?.lntId === account.lntId;
    const started = Date.now();
    let saving = false;
    publish({ examRefreshing: true, examMessage: null });
    const task = (async () => {
      try {
        const operation: SchoolReadOperation = {};
        const { jwTermCode } = await refreshAcademicCalendar(account, state.schedule, operation);
        if (!valid()) return false;
        const exams = await device.readExams(account, jwTermCode, operation);
        if (!valid()) return false;
        saving = true;
        const success = await enqueueWrite(async () => {
          if (!valid()) return false;
          await device.saveExams(account, exams);
          if (!valid()) return false;
          publish({ exams });
          return true;
        });
        void logRuntime('jw-exams-save', success ? 'success' : 'cancelled', undefined, Date.now() - started);
        return success;
      } catch (error) {
        if (valid()) publish({ examMessage: failureLabel({ kind: 'exams', error }) });
        void logRuntime(saving ? 'jw-exams-save' : 'jw-exams', 'failed', error, Date.now() - started);
        return false;
      } finally {
        if (valid()) publish({ examRefreshing: false });
      }
    })().finally(() => { if (examOperation === task) examOperation = null; });
    return examOperation = task;
  }
  async function setSettings(change: Partial<GlobalSettings> | ((current: GlobalSettings) => Partial<GlobalSettings>)): Promise<boolean> {
    if (!await restore()) return false;
    const failure = '设置保存失败，请重试';
    const saved = writing.then(async () => {
      const patch = typeof change === 'function' ? change(state) : change;
      const keys = Object.keys(patch) as (keyof GlobalSettings)[];
      const settings = keys.every(key => state[key] === patch[key]) ? null : await device.saveSettings(patch);
      const clearError = state.message === failure;
      if (settings || clearError) publish({ ...settings, ...(clearError ? { message: null } : {}) });
      return true;
    }).catch(() => { publish({ message: failure }); return false; });
    writing = saved.then(() => {});
    return saved;
  }
  async function changeAccount(target: number | number[]): Promise<boolean> {
    const remove = Array.isArray(target);
    const ids = remove ? [...new Set(target)] : [target];
    if (accountChange || state.loggingIn || !ids.length || ids.some(id => !state.accounts.some(account => account.lntId === id))) return false;
    if (!remove && state.account?.lntId === target) return true;
    const accountId = state.account?.lntId;
    const keepSelectedId = remove && accountId !== undefined && !ids.includes(accountId) ? accountId : undefined;
    const changingSelected = keepSelectedId === undefined;
    if (!changingSelected && restoring) return false;
    const started = Date.now();
    const failure = '账号操作失败，请重试';
    accountChange = changingSelected ? 'current' : 'others';
    if (changingSelected) {
      generation++; identity++; resetTermBrowse(); submissions.clear(); operation = null; historyOperation = null; examOperation = null; restoring = null;
      publish({ ...emptyTermBrowse, refreshing: false, historyRefreshing: false, examRefreshing: false, loggingIn: true });
    }
    try {
      let cleanupFailed;
      if (changingSelected) {
        await writing;
        if (remove) await Promise.all(ids.map(stopReminders));
        await settleReminderAccount();
        const data = await (remove ? device.remove(ids) : device.select(target));
        await publishAccount(data, generation, data.selected && !data.account ? new Date(now()) : null);
        cleanupFailed = state.reminderCleanupFailed;
      } else {
        const data = await device.remove(ids, keepSelectedId);
        const cleaned = await cleanReminderOwner(ids);
        const pending = otherReminderCleanup;
        const failedIds = cleaned ? pending?.ids ?? [] : [...(pending?.ids ?? []), ...ids];
        cleanupFailed = !!data.reminderCleanupFailed || failedIds.length > 0;
        const ownerCleanupFailed = pending?.ownerCleanupFailed ?? state.reminderCleanupFailed;
        otherReminderCleanup = cleanupFailed ? { ids: failedIds, dataFailed: !!data.reminderCleanupFailed, ownerCleanupFailed } : undefined;
        const reminderCleanupFailed = cleanupFailed || ownerCleanupFailed;
        const clearError = state.message === failure || (!reminderCleanupFailed && state.message === reminderCleanupFailure);
        publish({ accounts: data.accounts, reminderCleanupFailed,
          message: cleanupFailed ? reminderCleanupFailure : clearError ? null : state.message });
      }
      if (cleanupFailed) {
        void logRuntime('account-switch', 'failed', Error('CLEANUP_FAILED'), Date.now() - started);
        return false;
      }
    } catch (error) {
      void logRuntime('account-switch', 'failed', error, Date.now() - started);
      publish({ loggingIn: false, message: failure });
      return false;
    } finally { accountChange = null; }
    void logRuntime('account-switch', 'success', undefined, Date.now() - started);
    if (!remove) void update();
    return true;
  }
  async function retryOtherReminderCleanup(cleanup: NonNullable<typeof otherReminderCleanup>) {
    accountChange = 'others';
    try {
      const [noticesClean, data] = await Promise.allSettled([
        cleanup.ids.length ? cleanReminderOwner(cleanup.ids) : true,
        cleanup.dataFailed ? device.retryReminderData(state.accounts) : undefined,
      ]);
      const failedIds = noticesClean.status === 'fulfilled' && noticesClean.value ? [] : cleanup.ids;
      const dataFailed = data.status === 'rejected';
      if (data.status === 'rejected') void logRuntime('cache-clear', 'failed', data.reason);
      const pending = failedIds.length > 0 || dataFailed;
      otherReminderCleanup = pending ? { ...cleanup, ids: failedIds, dataFailed } : undefined;
      const reminderCleanupFailed = pending || cleanup.ownerCleanupFailed;
      publish({ reminderCleanupFailed, ...(!reminderCleanupFailed && state.message === reminderCleanupFailure ? { message: null } : {}) });
      return !reminderCleanupFailed;
    } finally { accountChange = null; }
  }
  return {
    getSnapshot: () => state,
    async readHomeworkUpload(id: string, accountId: string | undefined, referenceId: number) {
      const account = state.account;
      const upload = todoDetail(state, id, accountId)?.detail?.uploads.find(item => item.reference_id === referenceId);
      if (!account || !state.authenticated || state.loggingIn || accountChange === 'current' || !upload || !downloadableHomeworkUpload(upload)) throw Error('INVALID_RESPONSE');
      const version = identity;
      const bytes = await device.read('homeworkUpload', { referenceId }, account);
      if (identity !== version || !state.authenticated || state.account?.lntId !== account.lntId || !(bytes instanceof Uint8Array) || bytes.byteLength !== upload.size) throw Error('INVALID_RESPONSE');
      return bytes;
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    restore,
    refreshPendingRollcalls,
    canNotifyRollcall,
    login(credentials: Credentials) {
      if (initialLogin) return initialLogin;
      if (!state.ready || restoring) {
        return initialLogin = restore().then(() => {
          initialLogin = null;
          return update(credentials);
        });
      }
      return update(credentials);
    },
    refresh: () => update(),
    refreshHistory,
    refreshExams,
    loadScheduleTerms,
    selectScheduleTerm,
    returnToCurrentSchedule,
    setSettings,
    selectAccount: (id: number) => changeAccount(id),
    submitNumber(id: string, numberCode: string, sharingAllowed = () => true): Promise<AttendanceReceipt> {
      return submitAttendance(id, 'number', typeof numberCode === 'string' && /^\d{4}$/.test(numberCode),
        account => device.answerNumber(id, numberCode, account), { code: numberCode, allowed: sharingAllowed });
    },
    submitQr(id: string, rawScanText: string): Promise<AttendanceReceipt> {
      let data: unknown;
      try { data = qrData(rawScanText, id); }
      catch (error) {
        void logRuntime('attendance', 'failed', error);
        return Promise.resolve({ result: 'failed', message: (error as Error).message === 'QR_ACTIVITY_MISMATCH'
          ? '二维码与当前签到活动不符' : '二维码无效，请扫描当前活动的学校二维码' });
      }
      return submitAttendance(id, 'qr', true, account => device.submitQr(id, data, account));
    },
    submitLocation(id: string, position: Position): Promise<AttendanceReceipt> {
      return submitAttendance(id, 'radar', isPosition(position), account => device.submitLocation(id, position, account));
    },
    attendanceDismissed({ openIds }: { openIds: string[] }) {
      const pendingIds = Object.keys(state.pendingAttendance);
      if (!pendingIds.length && !submissions.size) return;
      const isDismissed = (id: string) => !openIds.includes(id);
      for (const [id, submission] of submissions) {
        if (isDismissed(id)) submission.dismissed = true;
      }
      const dismissed = pendingIds.filter(isDismissed);
      if (!dismissed.length) return;
      const attendance = { ...state.attendance }, pendingAttendance = { ...state.pendingAttendance };
      let successful = false;
      for (const id of dismissed) {
        const result = pendingAttendance[id];
        attendance[id] = result;
        delete pendingAttendance[id];
        successful ||= result === 'success';
      }
      publish({ attendance, pendingAttendance });
      if (successful) refreshAfterAttendance();
    },
    async logout(ids?: number[]): Promise<boolean> {
      if (ids) return changeAccount(ids);
      if (accountChange || state.loggingIn) return false;
      if (otherReminderCleanup) return retryOtherReminderCleanup(otherReminderCleanup);
      if (state.reminderCleanupFailed && !state.metadataRestoreFailed) return await restore(true) && !state.reminderCleanupFailed;
      if (state.account) return changeAccount([state.account.lntId]);
      if (!state.metadataRestoreFailed) return false;
      try {
        await settleReminderAccount(null);
        await device.clear();
        publish({ ...empty, ...defaultSettings(), accounts: [] });
        return true;
      } catch { publish({ message: '学校本机数据清理失败，请重试' }); return false; }
    },
  };
}
