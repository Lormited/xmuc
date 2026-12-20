import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { moveAsync } from 'expo-file-system/legacy';
import { defaultSettings, settingsFrom, type GlobalSettings, type Account, type SchoolDevice, type Credentials, type SchoolSessions, type SchoolReadOperation } from './learning';
import { schoolHttpUrl, schoolJarFrom, setSchoolCookies } from './school-cookies';
import { extractSchoolLoginForm, encryptSchoolPassword, schoolLoginError } from './school-auth.ts';
import { CookieJar } from 'tough-cookie';
import { numberReceipt } from './attendance.ts';
import { isPosition, wgs84ToGcj02 } from './location-attendance.ts';
import { qrReceipt } from './qr.ts';
import './runtime-logs';
import { examTermCode, examsFrom, examCacheFrom, type ExamCache } from './exams.ts';
import { logRuntime, trackRuntime, type RuntimeOperation } from './runtime-logger';

const fail = (code: string, httpStatus?: number) => Object.assign(Error(code), { code, httpStatus });
const validId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const validStudentNumber = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const cache = () => new File(Paths.document, 'school-learning.json');
const temporary = () => new File(Paths.document, 'school-learning.tmp');
const logoutMarker = () => new File(Paths.document, 'school-logout');
function clearAccountReminderFiles(id: number) {
  for (const suffix of ['tmp', 'json']) {
    const file = new File(Paths.document, `school-reminders-${id}.${suffix}`);
    if (file.exists) file.delete();
  }
}
const reminderJob = Platform.OS === 'android' ? requireOptionalNativeModule<{
  retainClassReminderDeliveries(ids: number[]): Promise<void>;
}>('SchoolReminderJob') : null;
async function clearUnownedReminderData(accounts: Account[] = []) {
  const owners = new Set(accounts.map(account => account.lntId));
  let failed = false;
  for (const file of Paths.document.list()) {
    const match = /^school-reminders-([1-9]\d*)\.(?:json|tmp)$/.exec(file.name);
    if (!(file instanceof File) || !match || owners.has(Number(match[1]))) continue;
    try { file.delete(); } catch { failed = true; }
  }
  try { await reminderJob?.retainClassReminderDeliveries([...owners]); } catch { failed = true; }
  if (failed) throw fail('CLEANUP_FAILED');
}
const requestTimeout = 30000;
const CAS_LOGIN = 'https://ids.xmu.edu.cn/authserver/login';
const JW_LOGIN = 'https://jw.xmu.edu.cn/login';
const JW_APP = 'https://jw.xmu.edu.cn/appShow?appId=4979568947762216';
const LNT_HOME = 'https://lnt.xmu.edu.cn/';
const endpoints = {
  profile: 'https://lnt.xmu.edu.cn/api/profile',
  todos: 'https://lnt.xmu.edu.cn/api/todos?no-intercept=true',
  lntTerms: 'https://lnt.xmu.edu.cn/api/semesters',
  courses: 'https://lnt.xmu.edu.cn/api/my-courses',
  rollcalls: 'https://lnt.xmu.edu.cn/api/radar/rollcalls?api_version=1.1.0',
  jwTerms: 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/modules/xskcb/kfdxnxqcx.do',
};
let generation = 0;
let clearing: Promise<void> | null = null;
let mustClear = false;
type System = keyof SchoolSessions;
function systemError(system: System, error: unknown) {
  const failure = error as { code?: string; message?: string; httpStatus?: number; officialMessage?: string };
  // Background polling relies on AUTH_REQUIRED to stop.
  if (failure?.code === 'SESSION_MISSING') return Object.assign(fail('AUTH_REQUIRED'), { system, missingSession: true });
  const code = failure?.code ?? (['INVALID_EXAM_TERM', 'INVALID_EXAMS', 'INVALID_LNT_TERM', 'UNTRUSTED_LINK'].includes(failure?.message ?? '')
    ? failure.message! : 'INVALID_RESPONSE');
  return Object.assign(fail(code, failure?.httpStatus), { system, ...(failure?.officialMessage && { officialMessage: failure.officialMessage }) });
}
type BoundSession = SchoolSessions & { staged?: boolean; account: Account; credentials?: Credentials };
type CachedLearning = { version: 1; account: Account };
type CachedSession = { account: Account; credentials?: Credentials; lnt?: unknown; jw?: unknown };
type SchoolResponse = { url: string; httpStatus: number; contentType: string; text: string; bytes?: Uint8Array; location: string | null; headers: readonly (readonly [string, string])[] };
const lntOrigin = new URL(LNT_HOME).origin;
const lntLogin = 'https://c-identity.xmu.edu.cn/auth/realms/xmu/protocol/cas/login';
const renewalHosts = new Set(['lnt.xmu.edu.cn', 'c-identity.xmu.edu.cn', 'ids.xmu.edu.cn']);
const academicHosts = new Set(['ids.xmu.edu.cn', 'jw.xmu.edu.cn']);
const redirects = new Set([301, 302, 303, 307, 308]);
let active: BoundSession | null = null;
let restored = false;
let sessionFailure = 'AUTH_REQUIRED';
let persistence = Promise.resolve();
type Recovery = { examWarmed: boolean; abort(): void; signal: AbortSignal; drain: Promise<void>; result: Promise<void>; waiters: number; foregroundWaiters: number; committing: boolean; settled: boolean; abandoned: boolean };
const recovering = new Map<System, Recovery>();
const requests = new Map<AbortController, Promise<unknown>>();
const writes = new Set<Promise<unknown>>();
function check(version: number, signal?: AbortSignal) {
  if (generation !== version || mustClear || signal?.aborted) throw fail('CANCELLED');
}
function assertLntAccount(expected: Account, actual: Account) {
  if (expected.lntId !== actual.lntId || expected.studentNumber !== actual.studentNumber) throw fail('AUTH_REQUIRED');
}
function boundSession(version: number, account: Account) {
  check(version);
  if (!active) throw fail(sessionFailure);
  if (!account) throw fail('AUTH_REQUIRED');
  assertLntAccount(account, active.account);
  return active;
}
type RequestOptions = { jar?: CookieJar; signal?: AbortSignal; read?: 'json' | 'binary' | 'navigation'; logOperation?: RuntimeOperation };
function request(url: string, version: number, init: RequestInit, { jar, signal, read, logOperation = 'school-request' }: RequestOptions = {}) {
  check(version, signal);
  const target = schoolHttpUrl(url);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, requestTimeout);
  const started = Date.now();
  let httpStatus: number | undefined;
  let stopWaiting: (() => void) | undefined;
  const interrupted = read ? new Promise<never>((_, reject) => {
    stopWaiting = () => reject(fail('TIMEOUT'));
    controller.signal.addEventListener('abort', stopWaiting, { once: true });
  }) : null;
  const transport = (async () => {
    const { fetch } = await import('expo/fetch');
    check(version, controller.signal);
    const headers = new Headers(init.headers);
    const cookie = jar?.getCookieStringSync(target.href);
    if (cookie) headers.set('Cookie', cookie);
    const response = await fetch(target.href, { ...init, headers, credentials: 'omit', redirect: 'manual', signal: controller.signal });
    httpStatus = response.status;
    if (read) check(version, controller.signal);
    const bytes = read === 'binary' && response.status === 200 ? new Uint8Array(await response.arrayBuffer()) : undefined;
    const text = bytes ? '' : await response.text();
    check(version, controller.signal);
    let actual: URL;
    try { actual = schoolHttpUrl(response.url); }
    catch (error) {
      if (read === 'navigation' && logOperation !== 'school-request') throw fail('UNTRUSTED_LANDING', httpStatus);
      throw error;
    }
    if (actual.href !== target.href && read !== 'navigation') throw fail('INVALID_RESPONSE');
    return { url: actual.href, text, bytes, contentType: response.headers.get('content-type') ?? '', httpStatus: response.status,
      location: response.headers.get('location'), headers: response._rawHeaders } satisfies SchoolResponse;
  })();
  const task = (interrupted ? Promise.race([transport, interrupted]) : transport).catch(error => {
    check(version, signal);
    const code = (error as { code?: string } | null)?.code;
    if (code === 'INVALID_RESPONSE' || code === 'UNTRUSTED_LANDING') throw error;
    throw fail(controller.signal.aborted ? 'TIMEOUT' : 'NETWORK', httpStatus);
  }).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (stopWaiting) controller.signal.removeEventListener('abort', stopWaiting);
  });
  requests.set(controller, task);
  if (init.method === 'PUT') writes.add(task);
  const finished = () => { requests.delete(controller); writes.delete(task); };
  void task.then(finished, finished);
  void task.then(response => logRuntime(logOperation, response.httpStatus < 400 ? 'success' : 'failed', { httpStatus: response.httpStatus }, Date.now() - started),
    error => logRuntime(logOperation, error?.code === 'CANCELLED' ? 'cancelled' : 'failed', error, Date.now() - started));
  return task;
}
function sessionExpired(response: SchoolResponse) {
  if (response.httpStatus === 401) return true;
  if (!redirects.has(response.httpStatus) || !response.location) return false;
  try {
    const target = schoolHttpUrl(new URL(response.location, response.url).href);
    const page = target.origin + target.pathname;
    return page === CAS_LOGIN || (new URL(response.url).origin === lntOrigin && page === lntLogin);
  } catch { return false; }
}
function schoolResult(response: SchoolResponse, write = false) {
  const { httpStatus } = response;
  if (sessionExpired(response)) throw fail('AUTH_REQUIRED', httpStatus);
  if (httpStatus !== 200 && (!write || redirects.has(httpStatus))) throw fail('HTTP_ERROR', httpStatus);
  return response;
}
function cachedSession({ account, credentials, lnt, jw }: BoundSession): CachedSession {
  return { account, credentials, lnt: lnt?.serializeSync(), jw: jw?.serializeSync() };
}
async function persistSession(session: BoundSession, version: number,
  { signal, beforeCommit, rotation }: {
    signal?: AbortSignal; beforeCommit?: () => void; rotation: { system: System; jar: CookieJar };
  }) {
  if (session.staged) return;
  try {
    return await persistCache(cache => {
      const { account } = session;
      const entry = selectedEntry(cache);
      if (!entry?.session || cache.selectedId !== account.lntId) throw fail('AUTH_REQUIRED');
      assertLntAccount(entry.account, account);
      entry.session[rotation.system] = rotation.jar.serializeSync();
      return cache;
    }, version, signal, beforeCommit);
  } catch (error) {
    check(version, signal);
    if (['AUTH_REQUIRED', 'TIMEOUT'].includes((error as { code?: string })?.code ?? '')) throw error;
    throw fail('COOKIE_STORAGE');
  }
}
function profileAccount(value: unknown): Account {
  const profile = value as { id?: unknown; user_no?: unknown; name?: unknown; success?: boolean } | null;
  if (profile?.success === false || !validId(profile?.id) || !validStudentNumber(profile.user_no)) throw fail('INVALID_RESPONSE');
  return { lntId: profile.id, studentNumber: profile.user_no, name: typeof profile.name === 'string' ? profile.name : '' };
}
async function verifyProfile(jar: CookieJar, version: number) {
  const url = endpoints.profile;
  const response = schoolResult(await request(url, version, { headers: { Accept: 'application/json' } }, { jar }));
  const account = profileAccount(jsonResponse(response));
  setSchoolCookies(jar, url, response.headers);
  return account;
}
function recover(system: System, session: BoundSession, version: number, url: string, expired?: SchoolResponse) {
  const exam = url === examQuery;
  const controller = new AbortController();
  const { signal } = controller;
  let interrupt!: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const abort = (code = 'CANCELLED') => { interrupt(fail(code)); controller.abort(); };
  const deadline = Date.now() + requestTimeout;
  const timer = setTimeout(() => abort('TIMEOUT'), requestTimeout);
  const drain = (async () => {
    if (system === 'lnt' && writes.size) await Promise.allSettled(writes);
    check(version, signal);
    const saved = session[system]!.serializeSync()!;
    const path = exam ? '/jwapp/' : '/gsapp/';
    const previous = schoolJarFrom(system === 'jw' ? {
      cookies: saved.cookies.filter(cookie => cookie.path !== path || !jwSessionCookies.some(key => cookie.key === key)),
    } : saved);
    if (system === 'lnt' && expired) setSchoolCookies(previous, url, expired.headers);
    const { jar: renewed } = await openSession(system, () => recovery.foregroundWaiters > 0 && !session.staged ? session.credentials : undefined, signal, previous, exam);
    let jar = renewed;
    if (system === 'jw') {
      const current = session.jw!.serializeSync()!.cookies;
      const fresh = renewed.serializeSync()!.cookies;
      // Keep the shared cookies from this login and the other application's path-scoped cookies.
      const otherPath = exam ? '/gsapp' : '/jwapp';
      const otherAppCookie = ({ path }: { [key: string]: unknown }) =>
        typeof path === 'string' && (path === otherPath || path.startsWith(otherPath + '/'));
      jar = schoolJarFrom({ cookies: [...fresh.filter(cookie => !otherAppCookie(cookie)), ...current.filter(otherAppCookie)] });
    }
    await persistSession(session, version, {
      signal, rotation: { system, jar }, beforeCommit: () => {
        if (Date.now() >= deadline) throw fail('TIMEOUT');
        recovery.committing = true;
        clearTimeout(timer);
      },
    });
    check(version);
    session[system] = jar;
  })().then(() => {
    recovery.examWarmed = exam;
  }).finally(() => { recovery.settled = true; });
  const result = trackRuntime('renewal', () => Promise.race([drain, interrupted])).finally(() => clearTimeout(timer));
  const recovery: Recovery = { examWarmed: false, abort, signal, drain, result, waiters: 0, foregroundWaiters: 0, committing: false, settled: false, abandoned: false };
  recovering.set(system, recovery);
  return recovery;
}
async function waitForRecovery(recovery: Recovery, version: number, signal?: AbortSignal, foreground = !signal, exam = false) {
  check(version, signal);
  if (recovery.abandoned) {
    await recovery.drain.catch(() => {});
    check(version, signal);
    return false;
  }
  if (foreground) recovery.foregroundWaiters++;
  recovery.waiters++;
  let abort: (() => void) | undefined;
  try {
    if (!signal) await recovery.result;
    else await Promise.race([recovery.result, new Promise<never>((_, reject) => {
      abort = () => reject(fail('CANCELLED'));
      signal.addEventListener('abort', abort, { once: true });
    })]);
    check(version, signal);
    return true;
  } catch (error) {
    check(version, signal);
    if (!exam && (error as { code?: string })?.code === 'EXAM_ACCESS_DENIED') return false;
    throw error;
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    if (foreground) recovery.foregroundWaiters--;
    if (--recovery.waiters === 0 && signal?.aborted && !recovery.committing && !recovery.settled && !recovery.signal.aborted) {
      recovery.abandoned = true;
      recovery.abort();
    }
  }
}
function cancelRecoveries() {
  const drains = Array.from(recovering.values(), recovery => {
    recovery.abort();
    return recovery.drain;
  });
  recovering.clear();
  return drains;
}
const examOrigin = 'https://jw.xmu.edu.cn';
const examEntry = examOrigin + '/appShow?appId=4768687067472349';
const examRoot = '/jwapp/sys/studentWdksapApp';
const examLanding = examRoot + '/*default/index.do';
const examQuery = examOrigin + examRoot + '/modules/wdksap/cxxsksap.do';
const timetableRoot = 'https://jw.xmu.edu.cn/gsapp/sys/wdkbapp/wdkcb/';
const classQuery = timetableRoot + 'acquireJxbxx.do';
const jwSessionCookies = ['GS_SESSIONID', '_WEU'];
function hasJwSession(jar: CookieJar, url: string, path: string) {
  const cookies = jar.getCookiesSync(url).filter(cookie => cookie.path === path && cookie.value);
  return jwSessionCookies.every(key => cookies.some(cookie => cookie.key === key));
}
const jwReadLogOperations: Partial<Record<Parameters<SchoolDevice['read']>[0], RuntimeOperation>> = {
  jwTerms: 'jw-terms-request', jwWeek: 'jw-week-request', jwSchedule: 'jw-timetable-request', jwClass: 'jw-class-request',
};
type QueryContext = {
  version: number; account: Account; signal?: AbortSignal; binary?: boolean;
  operation: SchoolReadOperation; logOperation?: RuntimeOperation;
};
async function query(url: string, context: QueryContext, init: RequestInit = { headers: { Accept: context.binary ? '*/*' : 'application/json' } }, replayed = false): Promise<unknown> {
  const { version, account, binary, operation, logOperation } = context;
  const signal = context.signal ?? operation.signal;
  const foreground = !context.signal;
  check(version, signal);
  const session = boundSession(version, account);
  const system = new URL(url).origin === lntOrigin ? 'lnt' : 'jw';
  const exam = url === examQuery;
  const canRenew = url !== classQuery;
  // 同时发出的请求即使稍后才收到 401，也共享这一轮续登的失败结果。
  let observed = recovering.get(system);
  if (canRenew && observed && !observed.settled && await waitForRecovery(observed, version, signal, foreground, exam)) operation.renewed = true;
  const jar = session[system];
  if (!jar) throw fail('SESSION_MISSING');
  let entryChanged = false;
  let response: SchoolResponse | undefined;
  let authStatus: number | undefined;
  try {
    // A shared timetable recovery may have left the expired exam session in place.
    if (exam && !(replayed && observed?.examWarmed)) {
      entryChanged = (await openSession('jw', undefined, signal, jar, true)).changed;
    }
    if (session[system] === jar) {
      response = await request(url, version, init, { jar, signal, read: binary ? 'binary' : 'json', logOperation });
    }
  } catch (error) {
    const failure = error as { code?: string; httpStatus?: number };
    if (failure?.code !== 'AUTH_REQUIRED') throw error;
    authStatus = failure.httpStatus;
  }
  check(version, signal);
  if (!response || sessionExpired(response)) {
    if (replayed || !canRenew) {
      if (session[system] !== jar) throw fail('CANCELLED');
      throw fail('AUTH_REQUIRED', response?.httpStatus ?? authStatus);
    }
    while (session[system] === jar) {
      const latest = recovering.get(system);
      let recovery = latest && latest !== observed ? latest : undefined;
      if (!recovery) {
        if (operation.renewed) throw fail('AUTH_REQUIRED', response?.httpStatus ?? authStatus);
        operation.renewed = true;
        recovery = recover(system, session, version, url, response);
      }
      if (await waitForRecovery(recovery, version, signal, foreground, exam)) break;
      observed = recovery;
    }
    operation.renewed = true;
    return query(url, context, init, true);
  }
  if (response.httpStatus !== 200) {
    throw fail(exam && response.httpStatus === 403 ? 'EXAM_ACCESS_DENIED' : 'HTTP_ERROR', response.httpStatus);
  }
  if (binary && (!response.bytes || response.contentType.includes('json') || response.contentType.includes('html'))) throw fail('INVALID_RESPONSE');
  const data = binary ? response.bytes : jsonResponse(response);
  const latest = recovering.get(system);
  if (session[system] === jar && (!latest || latest.settled) && (setSchoolCookies(jar, url, response.headers) || entryChanged)) {
    await persistSession(session, version, { rotation: { system, jar } });
  }
  check(version, signal);
  return data;
}
async function read(...[action, params, account, signal, operation = {}]: Parameters<SchoolDevice['read']>): Promise<unknown> {
  const version = generation;
  check(version, signal);
  const context = { version, account, signal, operation, logOperation: jwReadLogOperations[action] };
  if (action === 'homework') {
    if (!validId(params?.activityId) || !account) throw fail('INVALID_RESPONSE');
    return query(`${lntOrigin}/api/activities/${params.activityId}`, context);
  }
  if (action === 'homeworkUpload') {
    if (!validId(params?.referenceId) || !account) throw fail('INVALID_RESPONSE');
    return query(`${lntOrigin}/api/uploads/reference/${params.referenceId}/blob`, { ...context, binary: true });
  }
  if (action === 'courses') {
    if (!validId(params?.semesterId)) throw fail('INVALID_SEMESTER');
    const courses: unknown[] = [];
    let pages = 1, total = 0;
    for (let page = 1; page <= pages; page++) {
      const result = await query(endpoints.courses, context, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ page, page_size: 100, fields: 'id,course_code,name,semester_id', conditions: { semester_id: [params.semesterId] } }),
      }) as { success?: unknown; courses?: unknown; pages?: unknown; total?: unknown } | null;
      if (result?.success === false || !Array.isArray(result?.courses) || !Number.isSafeInteger(result.pages) || (result.pages as number) < 0
        || !Number.isSafeInteger(result.total) || (result.total as number) < 0
        || page > 1 && (result.pages !== pages || result.total !== total)) throw fail('INVALID_RESPONSE');
      pages = result.pages as number; total = result.total as number;
      if (pages > Math.max(1, total) || (pages === 0 && total !== 0) || result.courses.length > 100
        || (page < pages && result.courses.length === 0)) throw fail('INVALID_RESPONSE');
      courses.push(...result.courses);
      if (courses.length > total) throw fail('INVALID_RESPONSE');
    }
    if (courses.length !== total) throw fail('INVALID_RESPONSE');
    return { courses };
  }
  if (action === 'history') {
    if (!validId(params?.courseId)) throw fail('INVALID_HISTORY_QUERY');
    const owner = boundSession(version, account).account;
    return query(`${lntOrigin}/api/course/${params.courseId}/student/${owner.lntId}/rollcalls`, context);
  }
  if (action === 'jwTerms') return query(endpoints.jwTerms, context, { method: 'POST', headers: { Accept: 'application/json' } });
  if (action === 'jwWeek') {
    if (!/^\d{4}[123]$/.test(params?.jwTermCode ?? '')) throw fail('INVALID_TERM');
    return query(timetableRoot + 'getZcxx.do?' + new URLSearchParams({ XNXQDM: params.jwTermCode }), context);
  }
  if (action === 'jwSchedule' || action === 'jwClass') {
    let url, form;
    if (action === 'jwSchedule') {
      if (!/^\d{4}[123]$/.test(params?.jwTermCode ?? '')) throw fail('INVALID_TERM');
      url = timetableRoot + 'queryXspkjg.do';
      form = { XNXQDM: params.jwTermCode };
    } else {
      if (typeof params?.classCode !== 'string' || !params.classCode.trim()) throw fail('INVALID_RESPONSE');
      url = classQuery;
      form = { BJDM: params.classCode };
    }
    return query(url, context, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(),
    });
  }
  return query(endpoints[action], context);
}
function jsonResponse(response: { contentType: string; text: string }): unknown {
  if (!response.contentType.includes('json')) throw fail('INVALID_RESPONSE');
  try { return JSON.parse(response.text); } catch { throw fail('INVALID_RESPONSE'); }
}
type CachedAccount = { account: Account; learning: CachedLearning | null; session: CachedSession | null; exams?: ExamCache | null };
type LocalCache = { version: 6; selectedId: number | null; settings: GlobalSettings; accounts: CachedAccount[] };
const emptyCache = (): LocalCache => ({ version: 6, selectedId: null, settings: defaultSettings(), accounts: [] });
const selectedEntry = (data: LocalCache) => data.accounts.find(entry => entry.account.lntId === data.selectedId);
function learningAccount(learning: CachedLearning | null) {
  const account = learning?.account;
  if (!validId(account?.lntId) || !validStudentNumber(account.studentNumber)) throw fail('INVALID_CACHE');
  return account;
}
function readCache(): Promise<LocalCache> { return trackRuntime('cache-read', async () => {
  const file = cache();
  if (!file.exists) return emptyCache();
  const contents = await file.text();
  let data;
  try { data = JSON.parse(contents); } catch { throw fail('INVALID_CACHE'); }
  if (Number.isInteger(data?.version) && data.version >= 1 && data.version < 6) return emptyCache();
  if (data?.version !== 6 || !Array.isArray(data.accounts)) throw fail('INVALID_CACHE');
  const accounts: CachedAccount[] = data.accounts.map((entry: CachedAccount) => {
    const { account, learning, session } = entry;
    const exams = entry.exams === undefined ? undefined : examCacheFrom(entry.exams);
    if (!validId(account?.lntId) || !validStudentNumber(account.studentNumber) || typeof account.name !== 'string'
      || learning?.version !== 1) throw fail('INVALID_CACHE');
    assertLntAccount(account, learningAccount(learning));
    try {
      if (session) assertLntAccount(account, session.account);
      return { account, learning, session, exams };
    } catch { return { account, learning, session: null, exams }; }
  });
  if (new Set(accounts.map(entry => entry.account.lntId)).size !== accounts.length
    || (data.selectedId !== null && !accounts.some(entry => entry.account.lntId === data.selectedId))) throw fail('INVALID_CACHE');
  return { version: 6, selectedId: data.selectedId, settings: settingsFrom(data.settings), accounts };
}); }
function persistCache(update: (previous: LocalCache) => LocalCache | Promise<LocalCache>, version: number, signal?: AbortSignal, beforeCommit?: () => void) {
  const saved = persistence.then(() => trackRuntime('cache-write', async () => {
    check(version, signal);
    const previous = await readCache();
    check(version, signal);
    const next = await update(previous);
    check(version, signal);
    const value = JSON.stringify(next);
    const file = temporary();
    try {
      try { await file.write(value); } catch { throw fail('CACHE_STORAGE'); }
      const move = { from: file.uri, to: cache().uri };
      check(version, signal);
      beforeCommit?.();
      // File.move deletes the destination first; legacy moveAsync uses Android's same-directory renameTo.
      try { await moveAsync(move); } catch { throw fail('CACHE_STORAGE'); }
    } finally { if (file.exists) file.delete(); }
    return next;
  }));
  persistence = saved.then(() => {}, () => {});
  return saved;
}
async function stopSession() {
  const version = ++generation;
  const drains = cancelRecoveries();
  for (const controller of requests.keys()) controller.abort();
  await Promise.allSettled([...drains, persistence, ...requests.values()]);
  check(version);
  return version;
}
function clear(): Promise<void> {
  if (clearing) return clearing;
  generation++; mustClear = true;
  active = null;
  restored = false;
  sessionFailure = 'AUTH_REQUIRED';
  const drains = cancelRecoveries();
  for (const controller of requests.keys()) controller.abort();
  const pending = [...requests.values(), ...drains, persistence];
  clearing = (async () => {
    const marker = logoutMarker();
    // An interrupted logout must never restore the previous account on the next launch.
    try { await marker.write('pending'); } catch { /* Still attempt cache removal. */ }
    await Promise.allSettled(pending);
    try {
      for (const file of [cache(), temporary()]) if (file.exists) file.delete();
      await clearUnownedReminderData();
    } catch { throw fail('CLEANUP_FAILED'); }
    if (marker.exists) marker.delete();
    mustClear = false;
  })().finally(() => { clearing = null; });
  return clearing;
}
async function answerRollcall(rollcallId: string, kind: 'number' | 'qr' | 'location', payload: Record<string, unknown>, receipt: typeof numberReceipt, account: Account) {
  if (typeof rollcallId !== 'string' || !rollcallId.trim()) throw fail('INVALID_ATTENDANCE');
  const version = generation;
  if (!account) throw fail('AUTH_REQUIRED');
  const recovery = recovering.get('lnt');
  if (recovery && !recovery.settled) await waitForRecovery(recovery, version);
  const session = boundSession(version, account);
  if (!session.lnt) throw fail('SESSION_MISSING');
  const url = `https://lnt.xmu.edu.cn/api/rollcall/${encodeURIComponent(rollcallId)}/${kind === 'location' ? 'answer' : `answer_${kind}_rollcall`}`;
  const response = schoolResult(await request(url, version, {
    method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: Crypto.randomUUID(), ...payload }),
  }, { jar: session.lnt }), true);
  if (response.contentType.includes('html')) throw fail('INVALID_RESPONSE', response.httpStatus);
  const body = response.text.trim() ? jsonResponse(response) : null;
  if (active === session && setSchoolCookies(session.lnt, url, response.headers)) {
    await persistSession(session, version, { rotation: { system: 'lnt', jar: session.lnt } }).catch(() => {});
  }
  check(version);
  return receipt(response.httpStatus, body);
}
async function restoreCache(data: LocalCache, version: number) {
  check(version);
  const accounts = data.accounts.map(entry => entry.account);
  let reminderCleanupFailed = false;
  try { await clearUnownedReminderData(accounts); }
  catch (error) {
    reminderCleanupFailed = true;
    void logRuntime('cache-clear', 'failed', error);
  }
  check(version);
  const entry = selectedEntry(data);
  const session = entry?.session;
  if (!restored) {
    if (session && entry?.learning) {
      try {
        active = { account: session.account, credentials: session.credentials, lnt: session.lnt ? schoolJarFrom(session.lnt) : undefined,
          jw: session.jw ? schoolJarFrom(session.jw) : undefined };
      }
      catch { sessionFailure = 'COOKIE_STORAGE'; }
    }
    restored = true;
  }
  return { exams: entry?.exams ?? null, learning: entry?.learning ?? null, account: entry?.account.lntId === active?.account.lntId ? active?.account ?? null : null, selected: entry?.account ?? null, accounts, settings: data.settings, reminderCleanupFailed };
}


async function openSession(system: System, getCredentials?: () => Credentials | undefined, signal?: AbortSignal, previous?: CookieJar, exam = false) {
  const version = generation;
  const jar = previous ?? new CookieJar();
  const headers = { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36' };
  const lnt = system === 'lnt';
  const hosts = lnt ? renewalHosts : academicHosts;
  const entryOperation = lnt ? undefined : exam ? 'jw-exam-entry' : 'jw-timetable-entry';
  const logOperation = lnt ? 'school-request' : exam ? 'jw-exam-entry-request' : 'jw-timetable-entry-request';
  let blockedLink: { code: string; httpStatus: number } | undefined;
  const rejectLink = (code: string, httpStatus: number): never => {
    blockedLink = { code, httpStatus };
    throw fail('UNTRUSTED_LINK');
  };
  const trusted = (page: URL) => hosts.has(page.hostname)
    && (!exam || page.origin === examOrigin || page.origin + page.pathname === CAS_LOGIN);
  let url = lnt ? LNT_HOME : exam ? examEntry : JW_APP;
  let init: RequestInit = { headers };
  let submitted = false;
  let changed = false;
  const started = Date.now();
  try {
    for (let hop = 0; hop < 15; hop++) {
      const response = await request(url, version, init, { jar, signal, read: 'navigation', logOperation });
      const page = schoolHttpUrl(response.url);
      if (!trusted(page)) rejectLink('UNTRUSTED_LANDING', response.httpStatus);
      if (submitted && page.href === url && page.origin + page.pathname === CAS_LOGIN && !redirects.has(response.httpStatus)
        && response.contentType.split(';', 1)[0].trim().toLowerCase() === 'text/html') {
        const officialMessage = schoolLoginError(response.text);
        if (officialMessage || response.httpStatus === 200 || response.httpStatus === 401) {
          throw Object.assign(fail('AUTH_FAILED', response.httpStatus), { officialMessage });
        }
      }
      if (exam && response.httpStatus === 401) throw fail('AUTH_REQUIRED', 401);
      if (exam && page.origin === examOrigin && response.httpStatus === 403) throw fail('EXAM_ACCESS_DENIED', 403);
      changed = setSchoolCookies(jar, page.href, response.headers) || changed;
      if (redirects.has(response.httpStatus)) {
        if (!response.location) throw fail('INVALID_RESPONSE');
        let target: URL;
        try { target = new URL(response.location, page); }
        catch { return rejectLink('UNTRUSTED_REDIRECT_URL', response.httpStatus); }
        // The exam launcher can report denial via a first-party 403 page, including over HTTP.
        if (exam && page.origin === examOrigin && (target.origin === examOrigin || target.origin === 'http://jw.xmu.edu.cn')
          && !target.username && !target.password && target.pathname === '/resources/html/403.html') {
          throw fail('EXAM_ACCESS_DENIED', response.httpStatus);
        }
        let next: URL;
        try { next = schoolHttpUrl(target.href); }
        catch { return rejectLink('UNTRUSTED_REDIRECT_URL', response.httpStatus); }
        if (!trusted(next)) rejectLink('UNTRUSTED_REDIRECT_TARGET', response.httpStatus);
        url = next.href;
        init = { headers };
        continue;
      }
      if (response.httpStatus !== 200) throw fail('HTTP_ERROR', response.httpStatus);
      const landed = lnt ? page.origin === lntOrigin && page.pathname === '/user/index'
        : page.origin === examOrigin && page.pathname === (exam ? examLanding : '/gsapp/sys/wdkbapp/*default/index.do');
      if ((submitted || previous) && landed && (lnt
        ? jar.getCookiesSync(endpoints.profile).some(cookie => cookie.key === 'session' && cookie.value)
        : response.contentType.includes('html') && hasJwSession(jar, page.href, exam ? '/jwapp/' : '/gsapp/'))) {
        if (entryOperation) void logRuntime(entryOperation, 'success', undefined, Date.now() - started);
        return { jar, changed };
      }
      if (submitted && page.origin + page.pathname === CAS_LOGIN) throw fail('AUTH_FAILED', response.httpStatus);
      if (submitted || page.origin + page.pathname !== CAS_LOGIN) throw fail('INVALID_RESPONSE');
      const credentials = getCredentials?.();
      if (!exam && !credentials) throw fail('AUTH_REQUIRED', response.httpStatus);
      const services = page.searchParams.getAll('service');
      if (services.length !== 1) rejectLink('UNTRUSTED_SERVICE', response.httpStatus);
      let service: URL;
      try { service = schoolHttpUrl(services[0]); }
      catch { return rejectLink('UNTRUSTED_SERVICE', response.httpStatus); }
      const serviceTarget = service.origin + service.pathname;
      const target = lnt ? 'https://c-identity.xmu.edu.cn/auth/realms/xmu/broker/cas-client/endpoint' : JW_LOGIN;
      if (serviceTarget !== target && !(exam && serviceTarget === examOrigin + examLanding)) {
        rejectLink('UNTRUSTED_SERVICE', response.httpStatus);
      }
      if (!credentials) throw fail('AUTH_REQUIRED', response.httpStatus);
      const { fields, salt } = extractSchoolLoginForm(response.text);
      const bytes = await Crypto.getRandomBytesAsync(80);
      const password = encryptSchoolPassword(credentials.password, salt, bytes);
      url = page.href;
      init = {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded', Origin: page.origin, Referer: url },
        body: new URLSearchParams({ ...fields, username: credentials.username, password, cllt: 'userNameLogin', _eventId: 'submit' }).toString(),
      };
      submitted = true;
    }
    throw fail('INVALID_RESPONSE');
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (entryOperation) void logRuntime(entryOperation, code === 'CANCELLED' ? 'cancelled' : 'failed',
      blockedLink ?? error, Date.now() - started);
    if (code === 'UNTRUSTED_LANDING') throw fail('UNTRUSTED_LINK');
    throw error;
  }
}

async function bindSessions(credentials: Credentials, { lnt, jw }: SchoolSessions, retainSession?: System) {
  const version = await stopSession();
  const cache = await readCache();
  const account = lnt ? await verifyProfile(lnt, version).catch(error => { throw Object.assign(error, { system: 'lnt' }); })
    : jw && cache.accounts.find(entry => entry.session?.credentials?.username === credentials.username)?.account;
  if (!account) throw fail('AUTH_REQUIRED');
  const entry = cache.accounts.find(item => item.account.lntId === account.lntId);
  if (entry) assertLntAccount(entry.account, account);
  check(version);
  const staged: BoundSession = { account, credentials, lnt, jw, staged: true };
  if (retainSession && !staged[retainSession] && entry?.session?.[retainSession]) {
    try { staged[retainSession] = schoolJarFrom(entry.session[retainSession]); }
    catch (error) { void logRuntime('cache-read', 'failed', error); }
  }
  active = staged;
  restored = true;
  return { account, exams: entry?.exams ?? null, learning: entry?.learning ?? null,
    accounts: cache.accounts.map(item => item.account), settings: cache.settings };
}

export const schoolDevice: SchoolDevice = {
  async openSession(system, credentials, signal) {
    try { return (await openSession(system, () => credentials, signal)).jar; }
    catch (error) { throw systemError(system, error); }
  },
  bindSessions,
  async load() {
    if (logoutMarker().exists || mustClear) await clear();
    const version = generation;
    await persistence;
    return restoreCache(await readCache(), version);
  },
  async readExams(account, jwTermCode, operation = {}) {
    const started = Date.now();
    const version = generation;
    try {
      if (!boundSession(version, account).jw) throw fail('SESSION_MISSING');
      const term = examTermCode(jwTermCode);
      check(version);
      const result = await query(examQuery, { version, account, operation, logOperation: 'jw-exam-request' }, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ XNXQDM: term }).toString(),
      });
      const rows = examsFrom(result, term, account.studentNumber);
      void logRuntime('jw-exams', 'success', rows.length ? undefined : { code: 'EMPTY_EXAMS' }, Date.now() - started);
      return { term, rows };
    } catch (error) { throw systemError('jw', error); }
  },
  async saveExams(account, exams) {
    await persistCache(previous => {
      const entry = selectedEntry(previous);
      if (!entry) throw fail('AUTH_REQUIRED');
      assertLntAccount(entry.account, account);
      return { ...previous, accounts: previous.accounts.map(item => item === entry ? { ...item, exams } : item) };
    }, generation);
  },
  async save(learning, exams) {
    const login = active?.staged ? active : null;
    await persistCache(previous => {
      if (learning?.version !== 1) throw fail('INVALID_CACHE');
      const account = learningAccount(learning);
      if (login) {
        assertLntAccount(login.account, account);
        const existing = previous.accounts.find(item => item.account.lntId === account.lntId);
        if (!existing) clearAccountReminderFiles(account.lntId);
        const entry = { account, learning, exams: exams ?? existing?.exams, session: cachedSession(login) };
        return { ...previous, selectedId: account.lntId,
          accounts: existing ? previous.accounts.map(item => item === existing ? entry : item) : [...previous.accounts, entry] };
      }
      const entry = selectedEntry(previous);
      if (!entry) throw fail('AUTH_REQUIRED');
      assertLntAccount(entry.account, account);
      const updated = { ...entry, learning, ...(exams !== undefined ? { exams } : {}) };
      return { ...previous, accounts: previous.accounts.map(item => item === entry ? updated : item) };
    }, generation);
    if (login) login.staged = false;
  },
  async discardLogin() {
    const version = await stopSession();
    active = null; restored = false; sessionFailure = 'AUTH_REQUIRED';
    const saved = await readCache();
    return restoreCache(saved, version);
  },
  async saveSettings(patch) {
    const saved = await persistCache(previous => ({ ...previous, settings: settingsFrom({ ...previous.settings, ...patch }) }), generation);
    return saved.settings;
  },
  async select(id) {
    const version = await stopSession();
    const saved = await persistCache(previous => {
      if (!previous.accounts.some(entry => entry.account.lntId === id)) throw fail('AUTH_REQUIRED');
      return { ...previous, selectedId: id };
    }, version);
    active = null; restored = false; sessionFailure = 'AUTH_REQUIRED';
    return restoreCache(saved, version);
  },
  async remove(ids, keepSelectedId) {
    const version = keepSelectedId === undefined ? await stopSession() : generation;
    const removing = new Set(ids);
    let removingSelected = false;
    const saved = await persistCache(cache => {
      const accounts = cache.accounts.filter(entry => !removing.has(entry.account.lntId));
      if (cache.accounts.length - accounts.length !== removing.size) throw fail('AUTH_REQUIRED');
      removingSelected = cache.selectedId !== null && removing.has(cache.selectedId);
      if (keepSelectedId !== undefined && (cache.selectedId !== keepSelectedId || removingSelected)) throw fail('AUTH_REQUIRED');
      return { ...cache, accounts,
        selectedId: removingSelected ? accounts[0]?.account.lntId ?? null : cache.selectedId };
    }, version);
    if (removingSelected) { active = null; restored = false; sessionFailure = 'AUTH_REQUIRED'; }
    return restoreCache(saved, version);
  },
  clear: () => trackRuntime('cache-clear', clear),
  retryReminderData: clearUnownedReminderData,
  async read(...args) {
    try { return await read(...args); }
    catch (error) { throw systemError(args[0].startsWith('jw') ? 'jw' : 'lnt', error); }
  },
  async answerNumber(rollcallId, numberCode, account) {
    if (typeof numberCode !== 'string' || !/^\d{4}$/.test(numberCode)) throw fail('INVALID_ATTENDANCE');
    return answerRollcall(rollcallId, 'number', { numberCode }, numberReceipt, account).catch(error => { throw systemError('lnt', error); });
  },
  async submitLocation(rollcallId, position, account) {
    if (!isPosition(position)) throw fail('INVALID_ATTENDANCE');
    const [latitude, longitude] = wgs84ToGcj02(position.latitude, position.longitude);
    const { accuracy, altitude, altitudeAccuracy, heading, speed } = position;
    return answerRollcall(rollcallId, 'location', { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed }, numberReceipt, account).catch(error => { throw systemError('lnt', error); });
  },
  async submitQr(rollcallId, data, account) {
    if (data === undefined) throw fail('INVALID_ATTENDANCE');
    return answerRollcall(rollcallId, 'qr', { data }, qrReceipt, account).catch(error => { throw systemError('lnt', error); });
  },
};
