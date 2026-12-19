import { logRuntime } from './runtime-logger.ts';

const SERVICE_URL = 'https://cf.kpoier.com/attendances';

export type AttendanceCodeTestRecord = {
  code: string;
  id: string;
  courseName: string;
  attendanceStartAt: string;
};

type QueryErrorCode = 'HTTP_ERROR' | 'NETWORK' | 'INVALID_RESPONSE' | 'INVALID_TEST_CODE';

export type AttendanceCodeQueryError = Error & {
  code: QueryErrorCode;
  httpStatus: number | null;
};

export function attendanceCodeQueryErrorText(error: unknown) {
  const failure = error as AttendanceCodeQueryError;
  return failure.code === 'NETWORK' ? '网络连接失败'
    : failure.code === 'HTTP_ERROR' && failure.httpStatus === 404 ? '没有找到对应的测试记录'
      : '签到码服务异常';
}

function requestError(code: QueryErrorCode, httpStatus: number | null = null): AttendanceCodeQueryError {
  return Object.assign(new Error(code), { code, httpStatus });
}

function logQuery(result: 'success' | 'failed', startedAt: number, httpStatus: number | null = null) {
  void logRuntime('attendance-code', result, httpStatus === null ? undefined : { httpStatus }, Date.now() - startedAt);
}

export async function uploadAttendanceCodeTest(record: AttendanceCodeTestRecord): Promise<void> {
  const response = await fetch(`${SERVICE_URL}/${encodeURIComponent(record.id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      courseName: record.courseName,
      code: record.code,
      attendanceStartAt: record.attendanceStartAt,
    }),
  });
  if (response.status !== 204) throw requestError('HTTP_ERROR', response.status);
}

export async function queryAttendanceCodeTest(id: string): Promise<string> {
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(`${SERVICE_URL}/${encodeURIComponent(id)}?t=${Date.now()}`);
  } catch {
    logQuery('failed', startedAt);
    throw requestError('NETWORK');
  }
  if (!response.ok) {
    logQuery('failed', startedAt, response.status);
    throw requestError('HTTP_ERROR', response.status);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    logQuery('failed', startedAt, response.status);
    throw requestError('INVALID_RESPONSE', response.status);
  }
  const code = (payload as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') {
    logQuery('failed', startedAt, response.status);
    throw requestError('INVALID_TEST_CODE', response.status);
  }
  logQuery('success', startedAt, response.status);
  return code;
}
