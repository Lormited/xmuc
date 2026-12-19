export function academicTermLabel(code?: string) {
  const term = /^(\d{4})([123])$/.exec(code ?? '');
  return term ? `${term[1]}-${Number(term[1]) + 1}学年 第${term[2]}学期` : '当前学期';
}
export type Course = {
  id: string; title: string; teacher: string; room: string; color: string; tint: string; qqGroup?: string;
};
export const courseColors = [
  { color: '#78649c', tint: '#eae3f3' },
  { color: '#8b7550', tint: '#f1e8d9' },
  { color: '#648478', tint: '#e2eee7' },
  { color: '#72869c', tint: '#e3ebf4' },
  { color: '#a0808c', tint: '#f2e4e9' },
  { color: '#957d69', tint: '#efe7df' },
  { color: '#7e8e68', tint: '#e8eedf' },
  { color: '#688f8d', tint: '#dfedeb' },
  { color: '#8a7a9e', tint: '#eae5f0' },
];
export const periods = [
  ['08:00', '08:45'], ['08:55', '09:40'], ['10:10', '10:55'], ['11:05', '11:50'],
  ['14:30', '15:15'], ['15:25', '16:10'], ['16:40', '17:25'], ['17:35', '18:20'],
  ['19:10', '19:55'], ['20:05', '20:50'], ['21:00', '21:45'],
];
export type Session = { id: string; courseId: string; day: number; start: number; length: number; room?: string; teacher?: string; time?: string; weeks?: string };
export type SessionGroup = { day: number; start: number; end: number; sessions: Session[] };
export function groupSessions(sessions: Session[]): SessionGroup[] {
  const groups: SessionGroup[] = [];
  for (const session of [...sessions].sort((a, b) => a.day - b.day || a.start - b.start || b.length - a.length)) {
    const previous = groups.at(-1);
    if (previous && previous.day === session.day && session.start < previous.end) {
      previous.sessions.push(session);
      previous.end = Math.max(previous.end, session.start + session.length);
    } else groups.push({ day: session.day, start: session.start, end: session.start + session.length, sessions: [session] });
  }
  return groups;
}
export function sessionTime(session: Session) {
  return session.time ?? (periods[session.start][0] + ' — ' + periods[session.start + session.length - 1][1]);
}
export type Todo = { id: string; title: string; course: string; type: string; deadline: string | null };
export type Method = 'number' | 'qr' | 'radar';
export const methodLabel: Record<Method, string> = { number: '数字签到', qr: '二维码签到', radar: '雷达签到' };
export type AttendanceResult = 'success' | 'ended' | 'failed';
export type Rollcall = {
  id: string; courseId: string; method: Method; time: string;
  title?: string;
};
export function cleanCode(input: string) { return input.replace(/\D/g, '').slice(0, 4); }
export type HistoryItem = { id: string; course: string; date: string; time: string; type: string; status: 'success' | 'absent' | 'late' | 'unknown'; detail?: string | null };
export function historyLabel(status: HistoryItem['status']) {
  return status === 'success' ? '已签到' : status === 'late' ? '迟到' : status === 'absent' ? '缺勤' : '未知';
}
export type TodayAttendance = 'signed' | 'not-signed' | 'not-started' | 'unknown';
export const todayAttendanceLabel: Record<TodayAttendance, string> = {
  signed: '已签到', 'not-signed': '未签到', 'not-started': '未发起签到', unknown: '未知',
};
export function schoolClock(date = new Date()) {
  return new Date(date.getTime() + 8 * 60 * 60 * 1000);
}
export function historyDate(date = new Date()) {
  return schoolClock(date).toISOString().slice(0, 10);
}
export function dateTimeLabel(date: string, time: string) {
  const [year, month, day] = date.split('-');
  const displayTime = time.split('-').map(part => part.replace(/^0(?=\d:)/, '')).join(' — ');
  return `${year}年${Number(month)}月${Number(day)}日 ${displayTime}`;
}
export function fullTodoDeadline(endTime: string | null) {
  if (!endTime) return null;
  const end = schoolClock(new Date(endTime)).toISOString();
  return dateTimeLabel(end.slice(0, 10), end.slice(11, 16));
}
export function relativeTodoDeadline(endTime: string | null, now = new Date()) {
  if (!endTime) return null;
  const end = schoolClock(new Date(endTime));
  const today = new Date(historyDate(now));
  const days = Math.floor((end.getTime() - today.getTime()) / 86_400_000);
  const dayOfWeek = (today.getUTCDay() + 6) % 7;
  const date = days >= 0 && days < 3 ? ['今天', '明天', '后天'][days]
    : days >= -dayOfWeek && days < 7 - dayOfWeek ? '周' + '日一二三四五六'[end.getUTCDay()]
    : end.getUTCMonth() + 1 + '月' + end.getUTCDate() + '日';
  return date + ' ' + end.toISOString().slice(11, 16);
}
export function historyOnDay(items: HistoryItem[], day = historyDate()) {
  return items.filter(item => item.date === day);
}
