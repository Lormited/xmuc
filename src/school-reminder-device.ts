import { requireOptionalNativeModule } from 'expo';
import { File, Paths } from 'expo-file-system';
import { moveAsync } from 'expo-file-system/legacy';
import { Alert, Linking, Platform } from 'react-native';
import { methodLabel, type Rollcall } from './learning-model';
import { createLearning, type Account } from './learning';
import { nextReminderWindow } from './schedule';
import { schoolDevice } from './school-device';
import { settleExamAccount, syncExamReminders as syncExams } from './exam-notifications';
import { settleClassAccount, syncClassReminders as syncClasses } from './class-notifications';
import { logRuntime } from './runtime-logger';
import { matchesReminderCleanup, prepareReminderChannel, reminderChannels, type ReminderKind } from './scheduled-reminder-queue';

type JobData = { token: string };
type NativeJob = {
  schedule(at: number): Promise<void>;
  cancel(): Promise<void>;
  finish(token: string, nextAt: number | null): Promise<void>;
  post(token: string, endAt: number, rollcallId: string, accountId: number, course: string, method: string): Promise<boolean>;
  isCurrent(token: string): boolean;
  isBatteryOptimizationExempt?(): boolean;
  addListener(event: 'onStop', listener: (data: JobData) => void): { remove(): void };
};
type SavedReminders = { accountId: number; sent: string[] };
const { id: channelId, name: channelName } = reminderChannels.attendance;
const pollInterval = 60_000;
const job = Platform.OS === 'android' ? requireOptionalNativeModule<NativeJob>('SchoolReminderJob') : null;
export const schoolRemindersAvailable = !!job;
export function isBatteryOptimizationExempt() {
  try { return job?.isBatteryOptimizationExempt?.() === true; }
  catch { return false; }
}
let foregroundAttendanceAccount: Account | null = null;
export const schoolLearning = createLearning(schoolDevice, Date.now,
  account => running?.scope?.valid() === true || foregroundAttendanceAccount === account, stopSchoolReminders, settleReminderAccount);
export const syncExamReminders = () => syncExams(schoolLearning.getSnapshot);
export const syncClassReminders = () => syncClasses(schoolLearning.getSnapshot);
const file = (id: number) => new File(Paths.document, `school-reminders-${id}.json`);
const temporaryFile = (id: number) => new File(Paths.document, `school-reminders-${id}.tmp`);
const notifications = () => import('expo-notifications');
let pending = Promise.resolve();
let running: { token: string; stop(): void; task: Promise<void>;
  scope?: { start: number; end: number; valid(): boolean } } | undefined;

function serialize<Result>(work: () => Promise<Result>): Promise<Result> {
  const task = pending.then(work);
  pending = task.then(() => {}, () => {});
  return task;
}
function currentAccount() {
  const { ready, account, authenticated, loggingIn } = schoolLearning.getSnapshot();
  return ready && authenticated && !loggingIn ? account : null;
}
async function loadSent(id: number): Promise<Set<string>> {
  const saved = file(id);
  if (!saved.exists) return new Set();
  const value = JSON.parse(await saved.text()) as SavedReminders;
  if (!value || !Number.isSafeInteger(value.accountId) || value.accountId <= 0
    || !Array.isArray(value.sent)
    || !value.sent.every(id => typeof id === 'string' && id.trim())) throw Error('REMINDER_STORAGE');
  return new Set(value.accountId === id ? value.sent : []);
}
async function save(value: SavedReminders) {
  const temporary = temporaryFile(value.accountId);
  try {
    await temporary.write(JSON.stringify(value));
    await moveAsync({ from: temporary.uri, to: file(value.accountId).uri });
  } finally { if (temporary.exists) temporary.delete(); }
}
export async function requestReminderAccess(kind: ReminderKind) {
  if (Platform.OS !== 'android') return false;
  const { id, name } = reminderChannels[kind];
  if (Number(Platform.Version) < 26) {
    Alert.alert('无法开启提醒', `${name}需要 Android 8.0 或更高版本，当前系统不支持。`);
    return false;
  }
  try {
    if (await prepareReminderChannel(await notifications(), id, name, true, true)) return true;
    Alert.alert('无法开启提醒', `请在系统设置中允许应用通知及${name}频道。`, [
      { text: '取消', style: 'cancel' },
      { text: '打开系统设置', onPress: () => { void Linking.openSettings().catch(() => Alert.alert('无法打开系统设置')); } },
    ]);
  } catch (error) {
    void logRuntime('notification', 'failed', error);
    Alert.alert('无法开启提醒', '无法检查通知权限，请重试。');
  }
  return false;
}

async function permitted() {
  return prepareReminderChannel(await notifications(), channelId, channelName, true, false);
}
function nextAt(now = Date.now()) {
  const window = nextReminderWindow(schoolLearning.getSnapshot().schedule, now);
  return window ? Math.max(now, window.start) : null;
}
async function schedule(enabled: boolean) {
  if (!job) return;
  const at = enabled ? nextAt() : null;
  if (at === null) await job.cancel();
  else await job.schedule(at);
}

async function dismissAttendanceNotices(matches: (accountId: number, rollcallId: string) => boolean) {
  const api = await notifications();
  for (const { request: { identifier, content: { data } } } of await api.getPresentedNotificationsAsync()) {
    const { source, accountId, rollcallId } = data ?? {};
    if (source !== 'school' || typeof rollcallId !== 'string') continue;
    if (typeof accountId === 'number' && identifier === `${channelId}:${accountId}:${rollcallId}` && matches(accountId, rollcallId)) {
      await api.dismissNotificationAsync(identifier);
    }
  }
}

async function reconcileAttendanceNotices() {
  const snapshot = schoolLearning.getSnapshot();
  if (!snapshot.ready || snapshot.metadataRestoreFailed || snapshot.loggingIn) return;
  const { account, rollcalls, rollcallsAt, attendance, pendingAttendance } = snapshot;
  const active = new Set(rollcalls.map(item => item.id));
  await dismissAttendanceNotices((id, rollcallId) => id !== account?.lntId
    || Object.hasOwn(attendance, rollcallId) || Object.hasOwn(pendingAttendance, rollcallId)
    || rollcallsAt !== null && !active.has(rollcallId));
}

if (schoolRemindersAvailable) {
  let previous = schoolLearning.getSnapshot();
  schoolLearning.subscribe(() => {
    const current = schoolLearning.getSnapshot();
    const changed = previous.ready !== current.ready || previous.loggingIn !== current.loggingIn
      || previous.metadataRestoreFailed !== current.metadataRestoreFailed
      || previous.account !== current.account
      || (!running?.scope?.valid() && foregroundAttendanceAccount !== current.account && previous.rollcalls !== current.rollcalls)
      || previous.attendance !== current.attendance || previous.pendingAttendance !== current.pendingAttendance;
    previous = current;
    if (changed && current.ready && !current.metadataRestoreFailed && !current.loggingIn) {
      void serialize(reconcileAttendanceNotices).catch(error => { void logRuntime('notification', 'failed', error); });
    }
  });
}

export async function refreshAttendanceNotices() {
  const account = currentAccount();
  if (!schoolRemindersAvailable || !account || foregroundAttendanceAccount || running?.scope?.valid()
    || schoolLearning.getSnapshot().refreshing) return;
  try {
    const api = await notifications();
    const valid = () => currentAccount()?.lntId === account.lntId && !running?.scope?.valid();
    const presented = await api.getPresentedNotificationsAsync();
    if (!valid() || foregroundAttendanceAccount || schoolLearning.getSnapshot().refreshing || !presented.some(({ request }) => request.identifier.startsWith(`${channelId}:${account.lntId}:`))) return;
    // The ordinary batch already defers its activity read to an active reminder read.
    foregroundAttendanceAccount = account;
    try {
      await schoolLearning.refreshPendingRollcalls(account, new AbortController().signal, valid);
      await serialize(reconcileAttendanceNotices);
    } finally {
      foregroundAttendanceAccount = null;
    }
  } catch (error) {
    void logRuntime('notification', 'failed', error);
  }
}

async function settleReminderAccount(target?: number | null | number[]) {
  if (Platform.OS !== 'android') return;
  const attendance = target === undefined ? pending : serialize(() => dismissAttendanceNotices(id => matchesReminderCleanup(target, id)));
  const results = await Promise.allSettled([attendance, settleExamAccount(target), settleClassAccount(target)]);
  if (results.some(result => result.status === 'rejected')) throw Error('CLEANUP_FAILED');
}

export function syncSchoolReminders() {
  if (!schoolRemindersAvailable) return Promise.resolve(false);
  if (running?.scope && !running.scope.valid()) {
    running.stop();
    void job?.cancel().catch(error => { void logRuntime('background-job-work', 'failed', error); });
  }
  return serialize(async () => {
    const { account, reminders: enabled } = schoolLearning.getSnapshot();
    try {
      const allowed = enabled && !!currentAccount() && await permitted();
      const accountId = currentAccount()?.lntId;
      const scope = running?.scope;
      const window = allowed && scope?.valid() ? nextReminderWindow(schoolLearning.getSnapshot().schedule, Date.now()) : null;
      if (!window || window.start !== scope?.start || window.end !== scope.end) {
        running?.stop();
        await schedule(allowed && accountId === account?.lntId);
      }
    } finally {
      await reconcileAttendanceNotices();
    }
    return enabled;
  }).catch(error => {
    void logRuntime('background-job-work', 'failed', error);
    throw error;
  });
}

export async function setSchoolReminders(enabled: boolean) {
  if (!schoolRemindersAvailable) return false;
  if (enabled && !await requestReminderAccess('attendance')) return null;
  if (!await schoolLearning.setSettings({ reminders: enabled })) return false;
  await syncSchoolReminders();
  return true;
}

export async function stopSchoolReminders(id: number) {
  if (schoolLearning.getSnapshot().account?.lntId === id) {
    running?.stop();
    await job?.cancel().catch(error => { void logRuntime('background-job-work', 'failed', error); });
  }
  await pending;
}

function wait(ms: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function untilAborted<Result>(task: Promise<Result>, signal: AbortSignal) {
  let abort!: () => void;
  const aborted = new Promise<undefined>(resolve => { abort = () => resolve(undefined); });
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  try { return await Promise.race([task, aborted]); }
  finally { signal.removeEventListener('abort', abort); }
}

async function notifyRollcalls(job: NativeJob, token: string, account: Account, rollcalls: Rollcall[], sent: Set<string>, endAt: number, valid: () => boolean) {
  for (const { id, courseId, title, method } of rollcalls) {
    if (!valid()) return;
    if (sent.has(id)) continue;
    await serialize(async () => {
      if (!valid() || !await permitted() || !valid() || !schoolLearning.canNotifyRollcall(id)) return;
      const course = schoolLearning.getSnapshot().courses.find(course => String(course.id) === courseId)?.name ?? title ?? '课程';
      try {
        if (!await job.post(token, endAt, id, account.lntId, course, methodLabel[method])) { void logRuntime('notification', 'skipped'); return; }
      } catch (error) {
        void logRuntime('notification', 'failed', error);
        throw error;
      }
      await save({ accountId: account.lntId, sent: [...sent, id] });
      sent.add(id);
    });
  }
}

export function runSchoolReminderJob(token: string): Promise<void> {
  if (!job || typeof token !== 'string' || !job.isCurrent(token)) return Promise.resolve();
  if (running?.token === token) return running.task;
  const previous = running;
  previous?.stop();
  const abort = new AbortController();
  let stopped = false;
  const stop = () => { stopped = true; abort.abort(); };
  const { signal } = abort;
  const active = () => !signal.aborted && job.isCurrent(token);
  const task = (async () => {
    const listener = job.addListener('onStop', event => { if (event.token === token) stop(); });
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await previous?.task;
      await untilAborted(pending, signal);
      if (!active()) return null;
      if (!await schoolLearning.restore()) throw Error('LEARNING_RESTORE');
      const account = currentAccount();
      if (!active() || !account || !schoolLearning.getSnapshot().reminders || !await permitted() || !active()) return null;
      const sent = await loadSent(account.lntId);
      if (!active()) return null;
      const now = Date.now();
      const { schedule } = schoolLearning.getSnapshot();
      const window = nextReminderWindow(schedule, now);
      if (!window || window.start > now) return window?.start ?? null;
      const valid = () => active() && Date.now() < window.end && schoolLearning.getSnapshot().reminders && currentAccount()?.lntId === account.lntId;
      if (running?.token === token) running.scope = { ...window, valid };
      deadline = setTimeout(() => abort.abort(), window.end - now);
      while (valid()) {
        let delay = pollInterval;
        try {
          const rollcalls = await untilAborted(schoolLearning.refreshPendingRollcalls(account, signal, valid), signal);
          if (rollcalls && valid()) {
            await untilAborted(serialize(reconcileAttendanceNotices), signal);
            if (rollcalls.length) await untilAborted(notifyRollcalls(job, token, account, rollcalls, sent, window.end, valid), signal);
          }
        } catch (error) {
          void logRuntime('background-job-work', 'failed', error);
          const code = (error as { code?: string })?.code;
          if (code === 'AUTH_REQUIRED' || code === 'AUTH_FAILED') break;
          delay *= 2;
        }
        if (valid()) await wait(Math.min(delay, window.end - Date.now()), signal);
      }
      return schoolLearning.getSnapshot().reminders && currentAccount()?.lntId === account.lntId
        ? nextAt(Math.max(Date.now(), window.end)) : null;
    } finally {
      clearTimeout(deadline);
      listener.remove();
    }
  })().then(async following => {
    if (!stopped && job.isCurrent(token)) await job.finish(token, following);
  }).catch(error => { void logRuntime('background-job-work', 'failed', error); }).finally(() => { if (running?.token === token) running = undefined; });
  running = { token, stop, task };
  return task;
}
