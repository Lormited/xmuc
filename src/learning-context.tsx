import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { historyDate, type AttendanceResult, type Method } from './learning-model';
import { todoView, type Credentials, type GlobalSettings } from './learning';
import { schoolLearning, schoolRemindersAvailable, setSchoolReminders, requestReminderAccess, syncSchoolReminders, syncExamReminders, syncClassReminders, recoverSchoolReminderJob } from './school-reminder-device';
import { demoSnapshot, type DemoMode } from './demo';
import { schoolScheduleView } from './schedule';
import { showSystemToast } from './system-toast';

type SimulationOptions = { method: Method; outcome: AttendanceResult; code: string };
type Simulation = SimulationOptions & { id: string; owner: number | null };
const Context = createContext<ReturnType<typeof useLearningValue> | null>(null);
type SyncFeedback = { refreshing: boolean; result: 'success' | 'error' | null };
const idleFeedback: SyncFeedback = { refreshing: false, result: null };
const readOnly = async () => false;
const pendingFeedback: SyncFeedback = { refreshing: true, result: null };

function useSyncFeedback(refreshing?: boolean, message?: string | null) {
  const [previous, setFeedback] = useState(idleFeedback);
  let feedback = previous;
  if (refreshing !== undefined && refreshing !== previous.refreshing) {
    feedback = refreshing ? pendingFeedback : { refreshing: false, result: message ? 'error' : 'success' };
    setFeedback(feedback);
  }
  useEffect(() => {
    if (!feedback.result) return;
    const timer = setTimeout(() => setFeedback(current => current === feedback ? idleFeedback : current), 1000);
    return () => clearTimeout(timer);
  }, [feedback]);
  return [feedback, setFeedback] as const;
}

function useSchoolData(demo: boolean) {
  const learning = schoolLearning;
  const data = useSyncExternalStore(learning.subscribe, learning.getSnapshot, learning.getSnapshot);
  useEffect(() => {
    if (demo) return;
    let previous = learning.getSnapshot();
    return learning.subscribe(() => {
      const current = learning.getSnapshot();
      const before = previous;
      previous = current;
      if (AppState.currentState !== 'active') return;
      const messages = new Set([
        !current.refreshing && !current.loggingIn && (current.message !== before.message || before.refreshing || before.loggingIn) && current.message,
        !current.historyRefreshing && (current.historyMessage !== before.historyMessage || before.historyRefreshing) && current.historyMessage,
        !current.examRefreshing && before.examRefreshing && current.examMessage,
      ]);
      for (const message of messages) if (message) showSystemToast(message);
    });
  }, [demo, learning]);
  useEffect(() => {
    let previous = learning.getSnapshot();
    let accountTransition = previous.loggingIn;
    return learning.subscribe(() => {
      const current = learning.getSnapshot();
      if (current.loggingIn) {
        accountTransition = true;
        return;
      }
      if (!current.ready || current.metadataRestoreFailed || (accountTransition && current.reminderCleanupFailed)) return;
      const before = previous;
      const resumed = accountTransition;
      previous = current;
      accountTransition = false;
      // Startup separately checks for a missing attendance Job after the first refresh.
      if (!before.ready || before.metadataRestoreFailed) return;
      const ownerChanged = before.account?.lntId !== current.account?.lntId;
      const timetableChanged = before.schedule !== current.schedule;
      const attendanceOwnerChanged = resumed || ownerChanged || before.authenticated !== current.authenticated;
      if (schoolRemindersAvailable && current.reminders && (attendanceOwnerChanged || timetableChanged)) {
        void syncSchoolReminders(attendanceOwnerChanged ? undefined : before.schedule).catch(() => {});
      }
      if (current.examReminders && (ownerChanged ||
        before.exams !== current.exams && JSON.stringify(before.exams) !== JSON.stringify(current.exams))) void syncExamReminders();
      if (current.classReminders && (ownerChanged || timetableChanged)) void syncClassReminders(ownerChanged ? undefined : before.schedule);
    });
  }, [learning]);
  return data;
}

function clampWeek(timetable: ReturnType<typeof schoolScheduleView>, value: number) {
  return Math.max(timetable.minWeek, Math.min(timetable.weeks, value));
}

function useLearningValue() {
  const learning = schoolLearning;
  const [demoMode, setDemoMode] = useState<DemoMode>(null);
  const demo = demoMode !== null;
  const latestDemoMode = useRef(demoMode);
  const real = useSchoolData(demo);
  const data = useMemo(() => demoMode ? demoSnapshot(real, demoMode) : real, [demoMode, real]);
  const now = useMemo(() => data.homeRefreshAt ?? new Date(), [data.homeRefreshAt]);
  async function changeSchoolReminders(enabled: boolean) {
    const previousMessage = learning.getSnapshot().message;
    const updated = await setSchoolReminders(enabled).catch(() => false);
    if (updated === false && learning.getSnapshot().message === previousMessage) showSystemToast('签到提醒设置失败');
    return updated;
  }
  async function setSettings(patch: Partial<GlobalSettings>, { skipUnchangedMinutes = false, onSave }:
    { skipUnchangedMinutes?: boolean; onSave?: () => void } = {}) {
    const current = learning.getSnapshot();
    const enablingExam = patch.examReminders === true && !current.examReminders;
    const enablingClass = patch.classReminders === true && !current.classReminders;
    if (enablingExam && !await requestReminderAccess('exam') || enablingClass && !await requestReminderAccess('class')) return null;
    let savedPatch = patch;
    const saved = await learning.setSettings(settings => {
      if (skipUnchangedMinutes && patch.classReminderMinutes === settings.classReminderMinutes) {
        const { classReminderMinutes, ...change } = patch;
        savedPatch = change;
      }
      if (onSave && Object.keys(savedPatch).length) onSave();
      return savedPatch;
    });
    if (!saved) return false;
    const examSynced = !('examReminders' in patch || 'examOffsets' in patch) || await syncExamReminders();
    const classSynced = !('classReminders' in savedPatch || 'classReminderMinutes' in savedPatch) || await syncClassReminders();
    if (!examSynced || !classSynced) showSystemToast('提醒设置失败');
    return examSynced && classSynced;
  }
  const changeExamReminders = (enabled: boolean) => setSettings({ examReminders: enabled });
  const [selectedWeek, setSelectedWeek] = useState<{ term: string; week: number } | null>(null);
  const scheduleDay = historyDate(demo ? now : new Date());
  const [previousScheduleDay, setScheduleDay] = useState(scheduleDay);
  const syncScheduleDay = useCallback(() => { if (!demo) setScheduleDay(historyDate(new Date())); }, [demo]);
  if (previousScheduleDay !== scheduleDay) setScheduleDay(scheduleDay);
  const { courses, schedule, temporarySchedule } = data;
  const timetableDay = historyDate(now);
  const timetable = useMemo(() => schoolScheduleView({ courses, schedule }, new Date(timetableDay + 'T00:00:00+08:00')), [courses, schedule, timetableDay]);
  const temporaryTimetable = useMemo(() => temporarySchedule ? schoolScheduleView({ courses: [], schedule: temporarySchedule }) : null, [temporarySchedule]);
  const scheduleTimetable = temporaryTimetable ?? timetable;
  const timetableForTerm = (term?: string) => term ? (temporarySchedule?.jwTermCode === term ? temporaryTimetable : null) : timetable;
  const scheduleTerm = temporarySchedule?.jwTermCode ?? schedule?.jwTermCode;
  const currentScheduleWeek = clampWeek(timetable, timetable.weekFor(new Date(scheduleDay + 'T00:00:00+08:00')));
  const defaultWeek = temporarySchedule ? 1 : currentScheduleWeek;
  const week = selectedWeek && selectedWeek.term === scheduleTerm
    ? clampWeek(scheduleTimetable, selectedWeek.week) : defaultWeek;
  function selectWeek(value: number) {
    const next = clampWeek(scheduleTimetable, value);
    if (scheduleTerm) setSelectedWeek(next === defaultWeek ? null : { term: scheduleTerm, week: next });
  }
  function returnToCurrentSchedule() {
    setSelectedWeek(null);
    if (!demo) learning.returnToCurrentSchedule();
  }
  async function selectScheduleTerm(code: string) {
    if (demo) return;
    try {
      if (await learning.selectScheduleTerm(code)) setSelectedWeek(null);
    } catch (error) {
      showSystemToast((error as Error).message);
    }
  }
  const [simulations, setSimulations] = useState<Simulation[]>([]);
  const sequence = useRef(0);
  const owner = data.account?.lntId ?? null;
  const activeSimulations = !demo && data.developerMode && simulations[0]?.owner === owner ? simulations : [];
  if (simulations.length && !activeSimulations.length) setSimulations([]);
  function startSimulation(options: SimulationOptions) {
    if (demo || !data.developerMode) return false;
    const next = { ...options, owner, id: 'local-' + ++sequence.current };
    setSimulations(current => current[0]?.owner === owner ? [...current, next] : [next]);
    return true;
  }
  function endSimulation(id: string) {
    setSimulations(current => current.filter(item => item.id !== id));
  }
  const [syncFeedback, setSyncFeedback] = useSyncFeedback(data.refreshing, data.message);
  const [historyFeedback, setHistoryFeedback] = useSyncFeedback();
  const historyTask = useRef<Promise<boolean> | null>(null);
  const clearHistoryResult = useCallback(() => {
    historyTask.current = null;
    setHistoryFeedback(idleFeedback);
  }, [setHistoryFeedback]);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    void learning.restore().then(learning.refresh).then(() => {
      if (schoolRemindersAvailable) return recoverSchoolReminderJob();
    });
  }, [learning]);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReducedMotion(value); }).catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => { alive = false; listener.remove(); };
  }, []);

  const refreshHistory = useCallback(() => {
    const accountId = learning.getSnapshot().account?.lntId;
    setHistoryFeedback(pendingFeedback);
    const task = learning.refreshHistory();
    historyTask.current = task;
    void task.then(success => {
      if (historyTask.current !== task) return;
      historyTask.current = null;
      const latest = learning.getSnapshot();
      setHistoryFeedback(success && latest.account?.lntId === accountId && latest.authenticated && !latest.loggingIn
        ? { refreshing: false, result: 'success' } : idleFeedback);
    });
  }, [learning, setHistoryFeedback]);

  function login(credentials: Credentials) {
    setSelectedWeek(null);
    clearHistoryResult();
    return learning.login(credentials);
  }
  function logout(ids?: number[]) {
    const { account, reminderCleanupFailed, metadataRestoreFailed } = learning.getSnapshot();
    const retryCleanup = !ids && reminderCleanupFailed && !metadataRestoreFailed;
    if (!retryCleanup && (!ids || account === null || ids.includes(account.lntId))) {
      setSyncFeedback(idleFeedback);
      clearHistoryResult();
      setSelectedWeek(null);
    }
    return learning.logout(ids);
  }
  async function selectAccount(id: number) {
    clearHistoryResult();
    setSelectedWeek(null);
    return learning.selectAccount(id);
  }

  const todos = useMemo(() => data.todos.map(item => todoView(item, now)), [data.todos, now]);
  function setDemo(mode: DemoMode) {
    returnToCurrentSchedule();
    latestDemoMode.current = mode;
    setDemoMode(mode);
  }
  function canShareAttendanceCode() {
    const { developerMode, attendanceCodeQuery } = learning.getSnapshot();
    return latestDemoMode.current === null && developerMode && attendanceCodeQuery;
  }
  const actions = demo ? {
    demo: true as const, submitNumber: null, submitQr: null, submitLocation: null, attendanceDismissed: readOnly,
    login: readOnly, logout: readOnly, selectAccount: readOnly,
    changeSchoolReminders: readOnly, changeExamReminders: readOnly, setSettings: readOnly,
    refresh: readOnly, refreshHistory: readOnly, refreshExams: readOnly,
    refreshing: false, syncResult: null, historyRefreshing: false, historySyncResult: null,
  } : {
    demo: false as const, submitNumber: (id: string, code: string) => learning.submitNumber(id, code, () => latestDemoMode.current === null), submitQr: learning.submitQr, submitLocation: learning.submitLocation, attendanceDismissed: learning.attendanceDismissed,
    login, logout, selectAccount, changeSchoolReminders, changeExamReminders, setSettings,
    refresh: learning.refresh, refreshHistory, refreshExams: learning.refreshExams,
    refreshing: syncFeedback.refreshing, syncResult: data.message ? 'error' as const : syncFeedback.result,
    historyRefreshing: data.historyRefreshing || historyFeedback.refreshing, historySyncResult: historyFeedback.result,
  };
  return { data, demoMode, setDemo, ...actions, reducedMotion, timetable, scheduleTimetable, timetableForTerm, week, selectWeek, currentScheduleWeek, scheduleDay, syncScheduleDay, todayDate: now, todos,
    loadScheduleTerms: demo ? readOnly : learning.loadScheduleTerms, selectScheduleTerm, returnToCurrentSchedule,
    schoolRemindersAvailable,
    simulations: activeSimulations, startSimulation, endSimulation, canShareAttendanceCode };
}
export function LearningProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useLearningValue()}>{children}</Context.Provider>;
}
export function useLearning() {
  const context = useContext(Context);
  if (!context) throw new Error('LearningProvider is required');
  return context;
}
