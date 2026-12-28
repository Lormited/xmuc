export type Exam = { id: string; course: string; date: string; time: string; room: string; startAt: number };

export function examTermCode(jwTermCode: string) {
  const match = /^(\d{4})([123])$/.exec(jwTermCode);
  if (!match) throw Error('INVALID_EXAM_TERM');
  return match[1] + '-' + (Number(match[1]) + 1) + '-' + match[2];
}

function examFrom({ id, course, date, time, room }: Omit<Exam, 'startAt'>): Exam {
  if ([id, course, date, time].some(text => typeof text !== 'string' || !text.trim()) || typeof room !== 'string') throw Error('INVALID_EXAMS');
  const times = /^(?:\d{4}-\d{2}-\d{2}\s+)?([01]\d|2[0-3]):([0-5]\d)\s*[-—–至]\s*([01]\d|2[0-3]):([0-5]\d)(?:\s*[（(][^）)]*[）)])?$/.exec(time.trim());
  if (!times || !/^\d{4}-\d{2}-\d{2}$/.test(date) || times[1] + times[2] >= times[3] + times[4]) throw Error('INVALID_EXAMS');
  const startAt = Date.parse(date + 'T' + times[1] + ':' + times[2] + ':00+08:00');
  if (!Number.isFinite(startAt) || new Date(startAt + 28800000).toISOString().slice(0, 10) !== date) throw Error('INVALID_EXAMS');
  return { id, course, date, time: times[1] + ':' + times[2] + '-' + times[3] + ':' + times[4], room, startAt };
}

export function examsFrom(value: unknown, term: string, studentNumber: string): Exam[] {
  const response = value as { code?: string; datas?: { cxxsksap?: { rows?: unknown; totalSize?: number } } } | null;
  const result = response?.datas?.cxxsksap;
  if (response?.code !== '0' || !Array.isArray(result?.rows) || result.totalSize !== result.rows.length) throw Error('INVALID_EXAMS');
  const exams: Exam[] = [];
  for (const row of result.rows) {
    if (!row || row.XH !== studentNumber || row.XNXQDM !== term || !['0', '1'].includes(row.SFAPSJ)) throw Error('INVALID_EXAMS');
    if (row.SFAPSJ === '0') continue;
    const { KSRWID: id, KCM: course, KSRQ: date, KSSJMS: time, JASMC: room } = row;
    exams.push(examFrom({ id, course, date, time, room }));
  }
  return sortedExams(exams);
}
function sortedExams(exams: Exam[]) {
  if (new Set(exams.map(exam => exam.id)).size !== exams.length) throw Error('INVALID_EXAMS');
  return exams.sort((a, b) => a.startAt - b.startAt);
}
export const examOffsets = [15, 30, 60, 1440] as const;
export type ExamOffset = typeof examOffsets[number];
export const defaultExamOffsets: ExamOffset[] = [60, 1440];

export function examReminderPlan(accountId: number | null, exams: Exam[], offsets: ExamOffset[], now: number) {
  if (!accountId || !offsets.length) return [];
  return exams.filter(exam => exam.startAt > now).flatMap(exam => offsets.map(offset => ({
    identifier: 'school-exam:' + accountId + ':' + exam.id + ':' + offset,
    accountId, exam, offset, at: exam.startAt - offset * 60000,
  }))).sort((a, b) => a.at - b.at);
}

export type ExamCache = { term: string; rows: Exam[] };

export function examCacheFrom(value: unknown): ExamCache | null {
  const cache = value as ExamCache | null;
  if (!cache || typeof cache.term !== 'string' || !/^\d{4}-\d{4}-[123]$/.test(cache.term) || !Array.isArray(cache.rows)) return null;
  try {
    const [from, , semester] = cache.term.split('-');
    if (examTermCode(from + semester) !== cache.term) return null;
    const rows = cache.rows.map(row => {
      const parsed = examFrom(row);
      if (parsed.startAt !== row.startAt) throw Error('INVALID_EXAMS');
      return parsed;
    });
    return { term: cache.term, rows: sortedExams(rows) };
  } catch { return null; }
}
export async function reconcileExamSchedules(plan: ReturnType<typeof examReminderPlan>,
  existing: { identifier: string; at: number; revision?: string }[],
  cancel: (identifier: string) => Promise<unknown>, schedule: (item: ReturnType<typeof examReminderPlan>[number], replace: boolean) => Promise<unknown>) {
  const remaining = new Map(plan.map(item => [item.identifier, item]));
  const replacements = new Set<string>();
  for (const item of existing) {
    if (!item.identifier.startsWith('school-exam:')) continue;
    const desired = remaining.get(item.identifier);
    if (!desired || desired.at !== item.at) await cancel(item.identifier);
    else if (item.revision === examRevision(desired.exam)) remaining.delete(item.identifier);
    else replacements.add(item.identifier);
  }
  for (const item of remaining.values()) await schedule(item, replacements.has(item.identifier));
}

export function examRevision(exam: Exam) {
  return JSON.stringify([4, exam.course, exam.date, exam.time, exam.room]);
}
