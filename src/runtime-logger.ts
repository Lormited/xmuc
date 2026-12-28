const operations = ['login', 'login-browser', 'renewal', 'account-switch', 'refresh', 'refresh-history', 'cache-read', 'cache-write', 'cache-clear', 'attendance', 'attendance-code', 'background-job', 'background-job-work', 'notification', 'school-request',
  'jw-timetable-entry', 'jw-exam-entry', 'jw-timetable-entry-request', 'jw-exam-entry-request', 'jw-terms-request', 'jw-week-request', 'jw-timetable-request', 'jw-class-request', 'jw-exam-request', 'jw-timetable', 'jw-exams', 'jw-exams-save', 'jw-course-group'] as const;
const results = ['start', 'success', 'failed', 'cancelled', 'ended', 'skipped', 'stop'] as const;
const codes = new Set(['AUTH_REQUIRED', 'AUTH_FAILED', 'INVALID_CREDENTIALS', 'HTTP_ERROR', 'NETWORK', 'TIMEOUT', 'INVALID_RESPONSE', 'UNTRUSTED_LINK', 'COOKIE_STORAGE', 'CACHE_STORAGE', 'INVALID_CACHE', 'CANCELLED', 'CLEANUP_FAILED', 'INVALID_ROLLCALLS', 'INVALID_TODOS', 'INVALID_COURSES', 'INVALID_HISTORY', 'INVALID_LNT_TERM', 'INVALID_ATTENDANCE', 'UNEXPECTED',
  'INVALID_SCHEDULE', 'INVALID_SCHEDULE_WEEKS', 'INVALID_TERMS', 'INVALID_WEEKS', 'NO_CURRENT_TERM', 'LEARNING_RESTORE', 'REMINDER_STORAGE',
  'INVALID_SEMESTER', 'INVALID_TERM', 'INVALID_HISTORY_QUERY', 'INVALID_QR', 'QR_ACTIVITY_MISMATCH', 'INVALID_SETTINGS',
  'UNTRUSTED_LANDING', 'UNTRUSTED_REDIRECT_URL', 'UNTRUSTED_REDIRECT_TARGET', 'UNTRUSTED_SERVICE', 'GROUP_FOUND', 'GROUP_NOT_PROVIDED', 'INVALID_GROUP_FIELD', 'EMPTY_TIMETABLE', 'EMPTY_EXAMS', 'INVALID_EXAM_TERM', 'INVALID_EXAMS', 'EXAM_ACCESS_DENIED']);
export type RuntimeOperation = typeof operations[number];
type Result = typeof results[number];
type Sink = (operation: RuntimeOperation, result: Result, durationMs: number | null, httpStatus: number | null, code: string | null) => unknown;

export function createRuntimeLogger(sink: Sink) {
  return (operation: RuntimeOperation, result: Result, error?: unknown, durationMs?: number) => {
    if (!operations.includes(operation) || !results.includes(result)) return;
    try {
      const details = error as { code?: unknown; httpStatus?: unknown; message?: unknown } | null;
      const status = details?.httpStatus;
      const code = details?.code ?? details?.message;
      return Promise.resolve(sink(operation, result,
        typeof durationMs === 'number' && Number.isSafeInteger(durationMs) && durationMs >= 0 ? durationMs : null,
        typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
        typeof code === 'string' && codes.has(code) ? code : null)).catch(() => {});
    } catch { return; }
  };
}

let sink: Sink = () => {};
export const configureRuntimeLogger = (write: Sink) => { sink = write; };
export const logRuntime = createRuntimeLogger((...fields) => sink(...fields));

export async function trackRuntime<Value>(operation: RuntimeOperation, work: () => Promise<Value>) {
  const started = Date.now();
  try {
    const value = await work();
    void logRuntime(operation, 'success', undefined, Date.now() - started);
    return value;
  } catch (error) {
    void logRuntime(operation, (error as { code?: string } | null)?.code === 'CANCELLED' ? 'cancelled' : 'failed', error, Date.now() - started);
    throw error;
  }
}
