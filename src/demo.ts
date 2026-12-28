import { periods } from './learning-model.ts';
import { settingsFrom, type LearningSnapshot } from './learning.ts';

const account = { lntId: -1, name: '林知夏', studentNumber: '20260101234567' };

const now = new Date('2026-12-14T10:15:00+08:00');
const at = now.getTime();
const term = { id: 1, name: '2026-2027第1学期' };
const lessons: [string, string, string, number, number][] = [
  ['数据结构', '许知远', '海韵楼 203', 1, 1],
  ['计算机网络', '沈南星', '海韵楼 305', 1, 3],
  ['交互设计', '江澄', '创意楼 102', 1, 5],
  ['操作系统', '顾云帆', '海韵楼 402', 2, 3],
  ['概率论与数理统计', '陈思宁', '博学楼 206', 3, 1],
  ['大学英语', '陆青禾', '博学楼 303', 4, 5],
  ['数据库原理', '林书言', '海韵楼 306', 5, 3],
];
const courses = lessons.map(([name], index) => ({ name, id: index + 1, course_code: 'CS' + (101 + index), semester_id: term.id }));
const rows = lessons.map(([KCMC, JSXM, JASMC, XQ, start], index) => ({
  WID: String(index), BJDM: courses[index].course_code, KCMC, JSXM, JASMC, XQ,
  KSJCDM: start, JSJCDM: start + 1, KSSJ: periods[start - 1][0], JSSJ: periods[start][1], ZCMC: '1-16周', JCFADM: '1',
}));
const schedule = { jwTermCode: '20261', name: term.name, currentWeek: 15, weeks: Array.from({ length: 18 }, (_, i) => i + 1), weekAt: at, rows };
function signed(index: number, time: string) {
  const course = courses[index];
  return { course_id: course.id, course_name: course.name, rollcall_id: course.id, rollcall_time: time,
    status: 'on_call_fine', student_status_detail: null, is_number: true };
}
const history = [
  signed(0, '2026-12-14T08:05:00+08:00'), signed(6, '2026-12-11T10:12:00+08:00'),
  signed(4, '2026-12-09T08:03:00+08:00'), signed(3, '2026-12-08T10:15:00+08:00'),
];
const assignments: [number, string, string][] = [
  [1, '实验四：可靠数据传输', '根据实验指导书完成丢包与重传实验，提交抓包记录与分析报告。'],
  [0, '二叉树的遍历与应用', '分别用递归和非递归方法实现中序遍历，比较空间复杂度。'],
  [2, '校园导航可用性测试', '邀请三位同学试用导航原型，记录任务完成时间并提出修改建议。'],
  [4, '第七章习题：参数估计', '完成课后第 2、5、8 题，写出计算过程。'],
  [3, '进程调度算法实验', '对比先来先服务与时间片轮转算法的平均等待时间。'],
  [5, '英文摘要写作', '选取一篇专业文献，用英文概括研究问题、方法与结论。'],
  [6, '图书借阅系统建模', '绘制实体关系图，标注主键及实体间的联系。'],
  [0, '最短路径算法练习', '以校园地图为例，求出图书馆到各教学楼的最短路径。'],
  [1, '子网划分与路由规划', '为三个实验室分配地址段，列出网络地址与子网掩码。'],
  [2, '交互原型迭代', '根据测试反馈完善高保真原型，并说明三处关键修改。'],
  [3, '虚拟内存读书笔记', '整理页面置换策略，举例说明缺页率与物理页数的关系。'],
  [6, '事务与并发控制', '构造两个并发事务，记录不同隔离级别下的查询结果。'],
];
const todos = assignments.map(([index, title, description], i) => {
  const course = courses[index];
  const end = new Date(now);
  end.setUTCDate(end.getUTCDate() + i);
  end.setUTCHours(15, 59);
  return { id: i + 1, course_id: course.id, course_name: course.name, title, type: 'homework', end_time: end.toISOString(),
    detail: { description, uploads: i === 0 ? [{ reference_id: 1, name: '实验指导书.pdf', size: 325632, type: 'document', status: 'ready', allow_download: true }] : [] } };
});
const exams = { term: '2026-2027-1', rows: courses.slice(0, 2).map(({ id, name }, index) => {
  const date = ['2027-01-05', '2027-01-07'][index];
  return { id: String(id), course: name, date, time: '09:00-11:00', room: rows[index].JASMC, startAt: Date.parse(date + 'T09:00:00+08:00') };
}) };

export type DemoMode = 'sample' | 'empty' | null;

const samples = {
  sample: { courses, schedule, todos, exams, history,
    rollcalls: [{ id: 'demo-number', courseId: String(courses[1].id), method: 'number', time: now.toISOString() }] },
  empty: { courses: [], schedule: { ...schedule, rows: [] }, todos: [], exams: { ...exams, rows: [] }, history: [], rollcalls: [] },
} satisfies Record<NonNullable<DemoMode>, Pick<LearningSnapshot, 'courses' | 'schedule' | 'todos' | 'exams' | 'history' | 'rollcalls'>>;

export function demoSnapshot(real: LearningSnapshot, mode: NonNullable<DemoMode>): LearningSnapshot {
  return {
    ...settingsFrom(real), account, accounts: [account], ready: true, authenticated: true,
    loggingIn: false, loginProgress: null, metadataRestoreFailed: false, reminderCleanupFailed: false,
    refreshing: false, message: null, homeRefreshAt: now,
    scheduleTerms: null, temporarySchedule: null, scheduleTermLoading: false,
    ...samples[mode], examRefreshing: false, examMessage: null,
    historyRefreshing: false, historyMessage: null, historyAt: at,
    term, coursesAt: at, scheduleAt: at, todosAt: at, rollcallsAt: at,
    attendance: {}, pendingAttendance: {},
  };
}
