import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLearning, defaultSettings, homeworkText, todoDetail, todoView } from '../src/learning.ts';
import { numberReceipt, rollcallsFrom } from '../src/attendance.ts';
import { schoolScheduleView } from '../src/schedule.ts';
import { examTermCode } from '../src/exams.ts';
import { configureRuntimeLogger } from '../src/runtime-logger.ts';

const credentials = { username: '001234', password: 'fixture-password' };
const boundAccount = { lntId: 42, studentNumber: '001234', name: '测试同学' };
const todo = { id: 7, course_id: 3, course_name: '测试课程', title: '学校待办', type: 'homework', end_time: '2026-11-10T12:00:00Z' };
const course = { id: 3, course_code: '001-A', name: '学校课程', semester_id: 9 };
const terms = { code: 'fixture-status', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: '2026 秋季学期', XNXQYWMC: 'Fall' }] } } };
const term = { id: 9, name: 'LNT 秋季' };
const lntTerms = { semesters: [{ ...term, is_active: true }] };
const weeks = { success: true, currentZc: '8', zcList: Array.from({ length: 18 }, (_, i) => ({ ZC: String(i + 1) })) };
const scheduleRow = { WID: 'row-1', BJDM: '001-A', KCMC: '学校课程', JASMC: '教学楼 101', JSXM: '张老师', XQ: '1', KSJCDM: '1', JSJCDM: '2', KSSJ: '0800', JSSJ: '0940', ZCMC: '1-2,7-9周', JCFADM: 'plan-a' };
const todoWithDetail = { ...todo, detail: { description: '', uploads: [] } };
const schoolData = action => ({ todos: { todo_list: [todo] }, rollcalls: { rollcalls: [] }, lntTerms, jwTerms: terms, jwWeek: weeks, courses: { courses: [{ ...course, timetables: ['unused'] }] }, history: { rollcalls: [] }, homework: { ...todo, data: { description: '' }, uploads: [] }, jwSchedule: { success: true, pkjgList: [scheduleRow] },
  jwClass: { success: true, data: [{ BJQH: null }] } })[action];
const previous = JSON.stringify({ version: 1, account: boundAccount, todos: [todo], todosAt: 1000, term, courses: [], coursesAt: 1000,
  schedule: null, scheduleAt: null, history: [], historyAt: null, rollcalls: [], attendance: {}, refreshSchedule: false });
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(raw = null, account = raw ? boundAccount : null) {
  const calls = [];
  let loginAccount = boundAccount;
  let settings = defaultSettings();
  let selected = account;
  let previousSelection = null;
  const entries = new Map();
  try {
    const initial = JSON.parse(raw);
    if (typeof initial?.refreshSchedule === 'boolean') settings.refreshSchedule = initial.refreshSchedule;
    selected = initial?.account ?? (initial?.todosAt ? account : null);
    if (selected) entries.set(selected.lntId, { account: selected, session: account, learning: initial });
  } catch {}
  function store(value) {
    raw = value ? JSON.stringify({ ...value, refreshSchedule: settings.refreshSchedule }) : null;
  }
  const snapshot = () => ({ learning: selected ? entries.get(selected.lntId)?.learning ?? null : null,
    selected, account, accounts: [...entries.values()].map(entry => entry.account), settings, exams: selected ? entries.get(selected.lntId)?.exams ?? null : null });
  const device = {
    load: async () => { calls.push('load'); JSON.parse(raw); return snapshot(); },
    save: async (value, exams) => { calls.push('save'); entries.set(value.account.lntId, { ...entries.get(value.account.lntId), account: value.account, session: account, learning: value, ...(exams !== undefined ? { exams } : {}) }); store(value); },
    saveSettings: async patch => { settings = { ...settings, ...patch }; store(snapshot().learning ?? { version: 1 }); return settings; },
    select: async id => { const entry = entries.get(id); selected = entry.account; account = entry.session; store(entry.learning); return snapshot(); },
    remove: async ids => { calls.push('clear'); for (const id of ids) entries.delete(id); if (ids.includes(selected?.lntId)) { const first = entries.values().next().value; selected = first?.account ?? null; account = first?.session ?? null; store(first?.learning ?? null); } return snapshot(); },
    clear: async () => { calls.push('clear'); raw = null; account = null; },
    openSession: async (system, input) => {
      assert.deepEqual(input, credentials);
      calls.push(system);
      return { system };
    },
    bindSessions: async (input, sessions) => {
      assert.deepEqual(input, credentials);
      calls.push('bind');
      if (!sessions.lnt && !(sessions.jw && entries.has(loginAccount.lntId))) throw { code: 'AUTH_REQUIRED' };
      previousSelection = selected;
      selected = account = loginAccount;
      const cached = entries.get(account.lntId);
      return { ...snapshot(), learning: cached?.learning ?? null };
    },
    discardLogin: async () => {
      selected = previousSelection;
      account = selected ? entries.get(selected.lntId)?.session ?? null : null;
      store(snapshot().learning);
      return snapshot();
    },
    read: async action => { calls.push(action); return schoolData(action); },
    readExams: async (_account, term) => ({ term: examTermCode(term), rows: [] }),
    saveExams: async (owner, exams) => {
      assert.equal(owner.lntId, selected.lntId);
      entries.get(owner.lntId).exams = exams;
    },
  };
  return { device, calls, loginAs: next => { loginAccount = next; }, stored: () => raw, learning: createLearning(device, () => 2000) };
}

test('a failed poll save rejects without publishing and the next poll can save', async t => {
  const f = fixture(previous);
  await f.learning.restore();
  const activity = { rollcall_id: 81, course_id: 3, course_title: '学校活动', is_number: true };
  f.device.read = async () => ({ rollcalls: [activity] });
  const failure = Error('save failed');
  t.mock.method(f.device, 'save', async () => { throw failure; }, { times: 1 });
  const poll = () => f.learning.refreshPendingRollcalls(boundAccount, new AbortController().signal, () => true);

  await assert.rejects(poll(), error => error === failure);
  assert.deepEqual(f.learning.getSnapshot().rollcalls, []);
  assert.deepEqual((await poll()).map(item => item.id), ['81']);
  assert.deepEqual(f.learning.getSnapshot().rollcalls, JSON.parse(f.stored()).rollcalls);
});

test('one refresh shares the detail of repeated homework and stores only learning fields', async () => {
  const detail = { description: '正文', uploads: [] };
  const legacyTodo = { ...todo, is_locked: false };
  const cached = { ...JSON.parse(previous), todos: [{ ...legacyTodo, detail }] };
  const f = fixture(JSON.stringify(cached));
  await f.learning.restore();
  const before = todoDetail(f.learning.getSnapshot(), 'homework:3:7', '42');
  assert.deepEqual(before.detail, detail);
  const read = f.device.read;
  let details = 0;
  f.device.read = async (action, params) => {
    if (action === 'todos') return { todo_list: [todo, { ...legacyTodo, routing: 'unused' }] };
    if (action === 'homework') {
      details++;
      return { ...todo, data: { description: '正文' }, uploads: [] };
    }
    return read(action, params);
  };
  assert.equal(await f.learning.refresh(), true);
  assert.equal(details, 1);
  const expected = { ...todo, detail };
  assert.deepEqual(JSON.parse(f.stored()).todos, [expected, expected]);
  const reopened = fixture(f.stored());
  await reopened.learning.restore();
  assert.deepEqual(todoDetail(reopened.learning.getSnapshot(), 'homework:3:7', '42'), before);
});

test('refresh overlaps homework and courses before reading activities or committing the batch', async () => {
  const f = fixture(previous), detail = deferred();
  await f.learning.restore();
  const before = f.stored(), read = f.device.read;
  f.device.read = async (action, params) => {
    if (action === 'homework') {
      f.calls.push(action);
      await detail.promise;
      return { ...todo, data: { description: '新正文' }, uploads: [] };
    }
    return read(action, params);
  };
  const refreshing = f.learning.refresh();
  await tick();
  try {
    assert.deepEqual(f.calls, ['load', 'todos', 'lntTerms', 'rollcalls', 'homework', 'courses']);
    assert.equal(f.stored(), before);
    assert.equal(f.learning.getSnapshot().todosAt, 1000);
  } finally { detail.resolve(); }
  assert.equal(await refreshing, true);
  assert.deepEqual(f.calls, ['load', 'todos', 'lntTerms', 'rollcalls', 'homework', 'courses', 'save']);
  assert.equal(f.learning.getSnapshot().todos[0].detail.description, '新正文');
});


test('concurrent refresh drains every detail and prioritizes authentication over core failures', async () => {
  for (const [core, expired] of [['lntTerms', false], ['courses', false], ['courses', true]]) {
    const f = fixture(previous), gate = deferred(), detailsStarted = deferred(), coreFailed = deferred();
    await f.learning.restore();
    const before = f.stored(), read = f.device.read;
    f.device.read = async (action, params) => {
      if (action === 'todos') return { todo_list: [todo, { ...todo, id: 8 }] };
      if (action === core) { await detailsStarted.promise; await coreFailed.promise; throw Error('HTTP_ERROR'); }
      if (action === 'homework') {
        if (params.activityId === 7) { await coreFailed.promise; throw Error('HTTP_ERROR'); }
        detailsStarted.resolve();
        await gate.promise;
        if (expired) throw Object.assign(Error('expired'), { code: 'AUTH_REQUIRED' });
      }
      return read(action);
    };
    let finished = false;
    const refreshing = f.learning.refresh().then(result => { finished = true; return result; });
    await detailsStarted.promise;
    coreFailed.resolve();
    await tick();
    try {
      assert.equal(finished, false);
      assert.equal(f.learning.getSnapshot().refreshing, true);
      assert.equal(f.stored(), before);
    } finally { gate.resolve(); }
    assert.equal(await refreshing, false);
    assert.notEqual(f.stored(), before);
    assert.equal(f.learning.getSnapshot().authenticated, true);
    assert.equal(f.learning.getSnapshot().message, expired ? '畅课登录失效，请稍后重试' : '学校服务异常');
    assert.equal(f.learning.getSnapshot().todos.length, 2);
    assert.equal(f.learning.getSnapshot().coursesAt, 1000);
    assert.equal(f.calls.includes('rollcalls'), true);
    assert.equal(f.calls.includes('save'), true);
  }
});

test('account replacement during concurrent refresh stops old semester work and ignores late detail expiry', async () => {
  const f = fixture(previous), termGate = deferred(), detailGate = deferred();
  await f.learning.restore();
  const read = f.device.read, calls = [];
  f.device.read = async (action, params, account) => {
    calls.push([action, account.lntId]);
    if (account.lntId === 42 && action === 'lntTerms') await termGate.promise;
    if (account.lntId === 42 && action === 'homework') {
      await detailGate.promise;
      throw Object.assign(Error('expired'), { code: 'AUTH_REQUIRED' });
    }
    if (action === 'jwClass') return { success: true, data: [] };
    return read(action, params);
  };
  const refreshing = f.learning.refresh();
  await tick();
  f.loginAs({ lntId: 99, studentNumber: '009999', name: '新账号' });
  try {
    assert.equal(await f.learning.login(credentials), true);
  } finally { termGate.resolve(); detailGate.resolve(); }
  assert.equal(await refreshing, false);
  assert.deepEqual(calls.filter(([, id]) => id === 42), [['todos', 42], ['lntTerms', 42], ['rollcalls', 42], ['homework', 42]]);
  assert.equal(f.learning.getSnapshot().account.lntId, 99);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.equal(JSON.parse(f.stored()).account.lntId, 99);
  assert.equal(f.calls.filter(action => action === 'save').length, 1);
});

test('homework refresh caches only matching details and reads allowed attachments on demand', async () => {
  const f = fixture(previous);
  const uploads = [
    { reference_id: 11, name: '作业.pdf', size: 3, type: 'document', allow_download: true, status: 'ready' },
    { reference_id: 12, name: '禁止.pdf', size: 3, type: 'document', allow_download: false, status: 'ready' },
  ];
  const description = '<h2>题目</h2><p>说明 &amp; 要求</p><ul><li>第一项</li></ul><table><tr><td>甲</td><td>乙</td></tr></table>';
  const response = { ...todo, is_closed: false, data: { description }, uploads };
  const other = { ...todo, id: 8, title: '另一项' };
  const questionnaire = { ...todo, id: 9, type: 'questionnaire' };
  const requests = [];
  let fail = false;
  let attachment = new Uint8Array([1, 2, 3]);
  f.device.read = async (action, params, account) => {
    if (action === 'todos') return { todo_list: [todo, other, questionnaire] };
    if (action === 'homework' || action === 'homeworkUpload') {
      requests.push([action, params, account.lntId]);
      if (action === 'homeworkUpload') return attachment;
      if (fail) throw Error('HTTP_ERROR');
      return response;
    }
    return schoolData(action);
  };
  await f.learning.restore();
  assert.equal(await f.learning.refresh(), true);
  const key = 'homework:3:7';
  const getDetail = () => todoDetail(f.learning.getSnapshot(), key, '42').detail;
  assert.deepEqual(getDetail(), { description, uploads });
  assert.equal(todoDetail(f.learning.getSnapshot(), 'homework:3:8', '42').detail, undefined);
  assert.equal(todoDetail(f.learning.getSnapshot(), 'questionnaire:3:9', '42').detail, undefined);
  assert.deepEqual(requests, [['homework', { activityId: 7 }, 42], ['homework', { activityId: 8 }, 42]]);
  const reopened = fixture(f.stored());
  await reopened.learning.restore();
  assert.deepEqual(todoDetail(reopened.learning.getSnapshot(), key, '42').detail, { description, uploads });
  fail = true;
  assert.equal(await f.learning.refresh(), true);
  assert.equal(f.learning.getSnapshot().message, '学校服务异常');
  assert.deepEqual(getDetail(), { description, uploads });
  await assert.rejects(f.learning.readHomeworkUpload(key, '42', 12));
  await assert.rejects(f.learning.readHomeworkUpload(key, '99', 11));
  assert.deepEqual(await f.learning.readHomeworkUpload(key, '42', 11), new Uint8Array([1, 2, 3]));
  assert.deepEqual(requests.filter(([action]) => action === 'homeworkUpload'), [['homeworkUpload', { referenceId: 11 }, 42]]);
  for (const size of [0, 2, 4]) {
    attachment = new Uint8Array(size);
    await assert.rejects(f.learning.readHomeworkUpload(key, '42', 11), /INVALID_RESPONSE/);
  }
  const next = { lntId: 99, studentNumber: '009999', name: '新账号' };
  f.loginAs(next);
  assert.equal(await f.learning.login(credentials), true);
  assert.equal(await f.learning.selectAccount(42), true);
  const gate = deferred();
  attachment = gate.promise;
  const pending = assert.rejects(f.learning.readHomeworkUpload(key, '42', 11));
  assert.equal(await f.learning.selectAccount(99), true);
  gate.resolve(new Uint8Array([1, 2, 3]));
  await pending;
  assert.equal(await f.learning.selectAccount(42), true);
  await f.learning.logout();
  await assert.rejects(f.learning.readHomeworkUpload(key, '42', 11));
});
test('attachment failures report the affected system and leave the account usable', async () => {
  const upload = { reference_id: 11, name: '作业.pdf', size: 3, type: 'document', allow_download: true, status: 'ready' };
  const detail = { description: '正文', uploads: [upload] };
  const key = 'homework:3:7';
  const cached = JSON.stringify({ ...JSON.parse(previous), todos: [{ ...todo, detail }] });
  for (const error of [{ code: 'AUTH_REQUIRED' }, { code: 'NETWORK' }, { code: 'AUTH_FAILED' }]) {
    const f = fixture(cached);
    await f.learning.restore();
    f.device.read = async () => { throw Object.assign(Error('NETWORK'), { code: 'NETWORK' }); };
    await assert.rejects(f.learning.readHomeworkUpload(key, '42', 11), { code: 'NETWORK' });
    assert.equal(f.learning.getSnapshot().authenticated, true);
    f.device.read = async () => { throw Object.assign(Error('failure'), error); };
    await assert.rejects(f.learning.readHomeworkUpload(key, '42', 11), { code: error.code });
    assert.equal(f.learning.getSnapshot().authenticated, true);
    assert.equal(f.learning.getSnapshot().message, null);
    assert.deepEqual(f.learning.getSnapshot().account, boundAccount);
    assert.deepEqual(todoDetail(f.learning.getSnapshot(), key, '42').detail, detail);
  }
  const f = fixture(cached);
  await f.learning.restore();
  const gate = deferred();
  f.device.read = async action => action === 'homeworkUpload' ? gate.promise : schoolData(action);
  const pending = assert.rejects(f.learning.readHomeworkUpload(key, '42', 11));
  f.loginAs({ lntId: 99, studentNumber: '009999', name: '新账号' });
  assert.equal(await f.learning.login(credentials), true);
  gate.resolve(Promise.reject(Object.assign(Error('failure'), { code: 'AUTH_REQUIRED' })));
  await pending;
  assert.equal(f.learning.getSnapshot().account.lntId, 99);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.equal(f.learning.getSnapshot().loggingIn, false);
});
test('login expiry across learning, homework, history and reminders keeps the same cached state', async () => {
  for (const source of ['todos', 'homework', 'history', 'rollcalls']) {
    const f = fixture();
    assert.equal(await f.learning.login(credentials), true);
    const before = f.learning.getSnapshot(), read = f.device.read;
    f.device.read = async action => {
      if (action === source) throw Object.assign(Error('expired'), { code: 'AUTH_REQUIRED' });
      return read(action);
    };
    if (source === 'history') assert.equal(await f.learning.refreshHistory(), false);
    else if (source === 'rollcalls') await assert.rejects(f.learning.refreshPendingRollcalls(boundAccount, new AbortController().signal, () => true), { code: 'AUTH_REQUIRED' });
    else assert.equal(await f.learning.refresh(), false);
    const after = f.learning.getSnapshot();
    assert.equal(after.authenticated, true, source);
    assert.strictEqual(after.account, before.account, source);
    assert.match(source === 'history' ? after.historyMessage : after.message, /畅课登录失效/, source);
    assert.equal(after.refreshing, false, source);
    assert.equal(after.historyRefreshing, false, source);
    for (const key of ['todos', 'courses', 'schedule', 'history']) assert.deepEqual(after[key], before[key], source + ': ' + key);
    f.device.read = read;
    assert.equal(await f.learning.refresh(), true);
    assert.equal(f.learning.getSnapshot().authenticated, true);
  }
});
test('教务考试续登失败保留缓存且不打断畅课刷新', async () => {
  const f = fixture(), gate = deferred();
  const exams = { term: '2026-2027-1', rows: [{ id: 'exam', course: '合成考试', date: '2027-01-05', time: '08:00-10:00', room: '', startAt: Date.parse('2027-01-05T08:00:00+08:00') }] };
  let failure = null;
  f.device.readExams = async () => {
    f.calls.push('readExams');
    if (failure) throw failure;
    return exams;
  };
  f.device.saveExams = async () => { assert.fail('failed exam refresh cannot save'); };
  assert.equal(await f.learning.login(credentials), true);
  const before = f.learning.getSnapshot(), read = f.device.read;
  failure = Object.assign(Error('exam unavailable'), { code: 'AUTH_REQUIRED' });
  assert.equal(await f.learning.refreshExams(), false);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.strictEqual(f.learning.getSnapshot().exams, before.exams);

  f.device.read = async action => {
    if (action === 'todos') await gate.promise;
    return read(action);
  };
  const pending = f.learning.refresh();
  await tick();
  try {
    failure = { code: 'AUTH_FAILED', system: 'jw' };
    assert.equal(await f.learning.refreshExams(), false);
    const after = f.learning.getSnapshot();
    assert.equal(after.authenticated, true);
    assert.equal(after.examMessage, '统一认证失败');
    assert.equal(after.refreshing, true);
    assert.equal(after.examRefreshing, false);
    assert.strictEqual(after.exams, before.exams);
  } finally { gate.resolve(); }
  assert.equal(await pending, true);
  assert.deepEqual((await f.device.load()).exams, exams);
  assert.equal(f.learning.getSnapshot().examMessage, '统一认证失败');
});
test('首次登录后考试读取失败不撤销已保存的畅课账号，考试页提示具体原因', async () => {
  for (const [code, expected] of [['AUTH_REQUIRED', /教务.*登录失效/], ['TIMEOUT', /^连接超时$/],
    ['NETWORK', /^网络连接失败$/], ['HTTP_ERROR', /^学校服务异常$/]]) {
    const f = fixture();
    f.device.readExams = async () => { throw { system: 'jw', code }; };
    assert.equal(await f.learning.login(credentials), true);
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.authenticated, true);
    assert.match(snapshot.examMessage, expected);
    assert.match(snapshot.message, expected);
    assert.deepEqual((await f.device.load()).account, boundAccount);
  }
});
test('background authentication expiry leaves concurrent refresh and cache usable', async () => {
  const f = fixture();
  assert.equal(await f.learning.login(credentials), true);
  const before = f.learning.getSnapshot(), read = f.device.read, gate = deferred();
  f.device.read = async action => {
    if (action === 'todos') await gate.promise;
    if (action === 'rollcalls') throw Object.assign(Error('expired'), { code: 'AUTH_REQUIRED', httpStatus: 302 });
    return read(action);
  };
  const pending = f.learning.refresh();
  await tick();
  await assert.rejects(f.learning.refreshPendingRollcalls(boundAccount, new AbortController().signal, () => true), { code: 'AUTH_REQUIRED' });
  gate.resolve();
  assert.equal(await pending, false);
  const after = f.learning.getSnapshot();
  assert.equal(after.authenticated, true);
  assert.equal(after.refreshing, false);
  assert.deepEqual(after.todos, before.todos);
  assert.strictEqual(after.schedule, before.schedule);
});
test('a save already in progress keeps the committed cache visible after another request expires', async () => {
  for (const source of ['refresh', 'refreshHistory']) {
    const f = fixture();
    assert.equal(await f.learning.login(credentials), true);
    const { read, save } = f.device;
    const entered = deferred(), gate = deferred();
    const newTodo = { ...todo, title: '已验证的新待办' };
    const history = { rollcall_id: 1, rollcall_time: '2026-11-08T08:00:00+08:00', title: '签到记录', student_status: 'on_call', status: 'on_call_fine', student_status_detail: null };
    f.device.read = async action => action === 'todos' ? { todo_list: [newTodo] }
      : action === 'history' ? { rollcalls: [history] }
      : read(action);
    f.device.save = async value => { entered.resolve(); await gate.promise; return save(value); };
    const pending = f.learning[source]();
    await entered.promise;
    const successfulRead = f.device.read;
    f.device.read = async action => {
      if (action === 'rollcalls') throw Object.assign(Error('expired'), { code: 'AUTH_REQUIRED' });
      return successfulRead(action);
    };
    try {
      await assert.rejects(f.learning.refreshPendingRollcalls(boundAccount, new AbortController().signal, () => true), { code: 'AUTH_REQUIRED' });
      assert.equal(f.learning.getSnapshot().authenticated, true);
    } finally { gate.resolve(); }
    assert.equal(await pending, true);
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.authenticated, true);
    const disk = await f.device.load();
    assert.deepEqual(snapshot.todos, disk.learning.todos);
    assert.deepEqual(snapshot.history, disk.learning.history);
    if (source === 'refresh') assert.equal(snapshot.todos[0].title, newTodo.title);
    else assert.equal(snapshot.history[0].rollcall_id, history.rollcall_id);
  }
});
test('homework descriptions become selectable plain text with list and table separators', () => {
  assert.equal(homeworkText('令 x<y 且 y>z'), '令 x<y 且 y>z');
  assert.equal(homeworkText('<p title="a > b">作业内容</p>'), '作业内容');
  assert.equal(homeworkText('<p>计算 &times; 及 &le;</p>'), '计算 × 及 ≤');
  assert.equal(homeworkText('<h2>题目</h2><p>正文 &amp; &#x4e2d;</p><ul><li>第一项</li></ul><table><tr><td>甲</td><td>乙</td></tr></table>'), '题目\n正文 & 中\n\n• 第一项\n\n甲　乙');
  assert.equal(homeworkText('<script>ignored()</script><img src="https://example.invalid/image"><p>&lt;b&gt;</p>'), '[图片]<b>');
  assert.equal(homeworkText('<p><img src="https://example.invalid/image"></p>'), '[图片]');
  assert.equal(homeworkText('<ol><li>甲</li><li>乙</li></ol>'), '1. 甲\n\n2. 乙');
  assert.equal(homeworkText('<a href="https://example.invalid/?a=1&amp;b=2"><b>资料</b></a>'), '资料 (https://example.invalid/?a=1&b=2)');
  assert.equal(homeworkText(''), '');
});
test('unchanged global settings skip disk writes and queued changes use the latest saved value', async () => {
  const f = fixture();
  await f.learning.restore();
  const writes = [];
  const save = f.device.saveSettings;
  f.device.saveSettings = async patch => { writes.push(patch); return save(patch); };
  assert.equal(await f.learning.setSettings({ listStyle: 'space' }), true);
  assert.deepEqual(await Promise.all([
    f.learning.setSettings({ listStyle: 'group' }),
    f.learning.setSettings({ listStyle: 'group' }),
    f.learning.setSettings({ listStyle: 'space' }),
  ]), [true, true, true]);
  assert.deepEqual(writes, [{ listStyle: 'group' }, { listStyle: 'space' }]);
  assert.equal(f.learning.getSnapshot().listStyle, 'space');
});
test('refresh logs the known validation failure without recording the invalid response', async () => {
  const f = fixture(previous), records = [];
  await f.learning.restore();
  configureRuntimeLogger((...fields) => records.push(fields));
  try {
    f.device.read = async action => action === 'todos' ? { todo_list: ['private-todo'] } : schoolData(action);
    assert.equal(await f.learning.refresh(), false);
    assert.deepEqual(records.map(([operation, result, , status, code]) => [operation, result, status, code]), [
      ['school-request', 'failed', null, 'INVALID_TODOS'],
      ['refresh', 'failed', null, 'INVALID_TODOS'],
    ]);
    assert.doesNotMatch(JSON.stringify(records), /private-todo/);
  } finally { configureRuntimeLogger(() => {}); }
});
test('schedule refresh records each fixed validation code without logging response data', async () => {
  const cases = [
    ['jwSchedule', { pkjgList: ['private-response'] }, 'INVALID_SCHEDULE'],
    ['jwSchedule', { success: true, pkjgList: [{ ...scheduleRow, ZCMC: 'private-response' }] }, 'INVALID_SCHEDULE_WEEKS'],
    ['jwTerms', { private: 'private-response' }, 'INVALID_TERMS'],
    ['jwWeek', { success: true, zcList: [{ ZC: 'private-response' }], currentZc: 8 }, 'INVALID_WEEKS'],
    ['jwWeek', { ...weeks, currentZc: 0 }, 'NO_CURRENT_TERM'],
  ];
  const records = [];
  configureRuntimeLogger((...fields) => records.push(fields));
  try {
    for (const [action, response, code] of cases) {
      const f = fixture();
      f.device.read = async requested => requested === action ? response : schoolData(requested);
      assert.equal(await f.learning.login(credentials), true);
      assert.equal(records.at(-1)[1], 'failed');
      assert.equal(records.at(-1)[4], code);
    }
    assert.doesNotMatch(JSON.stringify(records), /private-response/);
  } finally { configureRuntimeLogger(() => {}); }
});
test('authentication logs an account switch only when the current account changes', async () => {
  const f = fixture(), records = [];
  configureRuntimeLogger((...fields) => records.push(fields));
  try {
    assert.equal(await f.learning.login(credentials), true);
    assert.equal(await f.learning.login(credentials), true);
    const authenticate = f.device.bindSessions;
    f.loginAs({ lntId: 77, studentNumber: '007777', name: '新账号' });
    f.device.bindSessions = async () => { throw Object.assign(Error('cancelled'), { code: 'CANCELLED' }); };
    assert.equal(await f.learning.login(credentials), false);
    assert.equal(f.learning.getSnapshot().account.lntId, boundAccount.lntId);
    assert.deepEqual(records.filter(([operation]) => operation === 'account-switch'), []);
    f.device.bindSessions = authenticate;
    f.device.read = async action => action === 'todos' ? { todo_list: [] } : Promise.reject(Error('NETWORK'));
    assert.equal(await f.learning.login(credentials), true);
    assert.equal(f.learning.getSnapshot().account.lntId, 77);
    const switches = records.filter(([operation]) => operation === 'account-switch');
    assert.equal(switches.length, 1);
    const [operation, result, duration, status, code] = switches[0];
    assert.deepEqual([operation, result, status, code], ['account-switch', 'success', null, null]);
    assert.ok(Number.isSafeInteger(duration) && duration >= 0);
  } finally { configureRuntimeLogger(() => {}); }
});
test('a late reminder failure cannot invalidate a newly authenticated session for the same account', async () => {
  const f = fixture(previous);
  await f.learning.restore();
  const read = f.device.read;
  const delayed = Promise.withResolvers();
  f.device.read = () => delayed.promise;
  const polling = f.learning.refreshPendingRollcalls(boundAccount, new AbortController().signal, () => true);
  f.device.read = read;
  assert.equal(await f.learning.login(credentials), true);
  await tick();
  const snapshot = f.learning.getSnapshot();
  delayed.reject(Object.assign(Error('renewal failed'), { needsLogin: true }));
  await assert.rejects(polling, { needsLogin: true });
  assert.strictEqual(f.learning.getSnapshot(), snapshot);
  assert.equal(snapshot.authenticated, true);
});

test('login saves one account, preserves the school collection, and publishes only after saving', async () => {
  const f = fixture(), gate = deferred();
  const { save, read } = f.device;
  f.device.read = async action => action === 'jwClass'
    ? (f.calls.push(action), { success: true, data: [] }) : read(action);
  f.device.save = async (...args) => { await gate.promise; await save(...args); };
  const progress = [];
  f.learning.subscribe(() => {
    const { loginProgress } = f.learning.getSnapshot();
    if (loginProgress && progress.at(-1) !== loginProgress) progress.push(loginProgress);
  });
  const login = f.learning.login(credentials);
  assert.strictEqual(f.learning.login(credentials), login);
  await tick();
  assert.deepEqual(progress, ['正在登录畅课', '正在登录教务', '正在读取畅课数据', '正在读取教务数据', '正在保存学习数据']);
  assert.equal(f.learning.getSnapshot().authenticated, false);
  assert.equal(f.learning.getSnapshot().account, null);
  assert.equal(f.learning.getSnapshot().term, null);
  assert.equal(f.learning.getSnapshot().exams, null);
  assert.deepEqual(f.learning.getSnapshot().courses, []);
  gate.resolve();
  assert.equal(await login, true);
  const exams = { term: '2026-2027-1', rows: [] };
  assert.deepEqual(f.learning.getSnapshot().exams, exams);
  const reopened = createLearning(f.device);
  assert.deepEqual(f.calls, ['load', 'lnt', 'jw', 'bind', 'todos', 'lntTerms', 'rollcalls', 'homework', 'courses', 'history', 'jwTerms', 'jwWeek', 'jwSchedule', 'jwClass', 'save']);
  await reopened.restore();
  assert.deepEqual(reopened.getSnapshot().exams, exams);
  assert.equal(JSON.parse(f.stored()).account.studentNumber, '001234');
  assert.deepEqual(f.learning.getSnapshot().todos, [todoWithDetail]);
  assert.equal(f.learning.getSnapshot().todosAt, 2000);
  assert.deepEqual(f.learning.getSnapshot().courses, [course]);
  assert.deepEqual(f.learning.getSnapshot().history, []);
  assert.equal(f.learning.getSnapshot().historyAt, 2000);
  assert.equal(f.learning.getSnapshot().term.id, 9);
  assert.equal(todoView(todo).id, 'homework:3:7');
  f.device.read = async action => action === 'todos' ? { todo_list: [{ ...todo, type: 'unknown' }, todo] } : schoolData(action);
  assert.equal(await f.learning.refresh(), true);
  assert.equal(f.learning.getSnapshot().todos.length, 2, 'no type, status, or deadline filtering');
});
test('todos are ordered by deadline for cached, login, and refreshed data without changing school items', async () => {
  const items = [null, '2027-01-01T12:00:00Z', '2026-11-12T10:00:00Z', '2026-11-12T18:00:00+08:00',
    '2026-11-12T17:00:00+08:00', '2026-11-10T12:00:00Z', null].map((end_time, index) => ({ ...todo, id: index + 1, end_time }));
  const original = structuredClone(items);
  const ordered = [items[5], items[4], items[2], items[3], items[1], items[0], items[6]];
  for (const entry of ['restore', 'login', 'refresh']) {
    const f = fixture(entry === 'login' ? null : JSON.stringify({ ...JSON.parse(previous), todos: items }));
    f.device.read = async action => action === 'todos' ? { todo_list: items } : schoolData(action);
    await f.learning.restore();
    if (entry !== 'restore') assert.equal(await (entry === 'login' ? f.learning.login(credentials) : f.learning.refresh()), true);
    const fields = todos => todos.map(({ detail, ...item }) => item);
    assert.deepEqual(fields(f.learning.getSnapshot().todos), ordered, entry);
    if (entry !== 'restore') assert.deepEqual(fields(JSON.parse(f.stored()).todos), ordered, entry + ' cache');
    assert.deepEqual(items, original, 'sorting does not change the school response');
  }
});

test('reopen publishes the saved batch before refreshing', async () => {
  const f = fixture(previous), gate = deferred();
  await f.learning.restore();
  assert.deepEqual(f.calls, ['load']);
  assert.equal(f.learning.getSnapshot().todosAt, 1000);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  f.device.read = async action => { await gate.promise; return action === 'todos' ? { todo_list: [] } : schoolData(action); };
  const refreshing = f.learning.refresh();
  assert.strictEqual(f.learning.refresh(), refreshing);
  assert.deepEqual(f.learning.getSnapshot().todos, [todo]);
  gate.resolve();
  assert.equal(await refreshing, true);
  assert.deepEqual(f.learning.getSnapshot().todos, []);
  assert.equal(f.calls.filter(x => x === 'load').length, 1, 'saving does not read the file back');
});

test('incomplete and obsolete learning snapshots are rejected without changing the file', async () => {
  const saved = JSON.parse(previous);
  for (const invalid of [
    { ...saved, coursesAt: undefined },
    { ...saved, attendance: undefined },
    { ...saved, account: { ...boundAccount, lntId: null } },
    { ...saved, term: { id: null, name: term.name } },
    { ...saved, term: { jwTermCode: '20261', lntTermCode: '2026-1', name: term.name }, courses: [{ ...course, semester: { code: '2026-1' } }] },
  ]) {
    const raw = JSON.stringify(invalid), f = fixture(raw, null);
    f.device.load = async () => ({ learning: invalid, account: null, selected: null, accounts: [], settings: defaultSettings() });
    await f.learning.restore();
    assert.equal(f.learning.getSnapshot().account, null);
    assert.equal(f.learning.getSnapshot().ready, true);
    assert.match(f.learning.getSnapshot().message, /读取失败/);
    assert.equal(f.stored(), raw);
  }
});

test('invalid learning data preserves the independently restored accounts and global settings', async () => {
  const f = fixture(JSON.stringify({ ...JSON.parse(previous), coursesAt: null }), null);
  const second = { ...boundAccount, lntId: 43 }, load = f.device.load;
  await f.device.saveSettings({ reminders: true, showWeekends: true });
  const raw = f.stored();
  f.device.load = async () => ({ ...await load(), accounts: [boundAccount, second] });
  await f.learning.restore();
  const snapshot = f.learning.getSnapshot();
  assert.deepEqual(snapshot.accounts, [boundAccount, second]);
  assert.deepEqual(snapshot.account, boundAccount);
  assert.equal(snapshot.reminders, true);
  assert.equal(snapshot.showWeekends, true);
  assert.equal(snapshot.authenticated, false);
  assert.equal(snapshot.todosAt, null);
  assert.match(snapshot.message, /读取失败/);
  assert.equal(snapshot.courseStyle, 'list');
  assert.equal(await f.learning.setSettings({ reminders: false, courseStyle: 'grid' }), true);
  assert.equal(f.learning.getSnapshot().reminders, false);
  assert.equal(f.learning.getSnapshot().courseStyle, 'grid');
  assert.equal(f.stored(), raw);
  const reopened = createLearning(f.device);
  assert.equal(await reopened.restore(), true);
  assert.deepEqual(reopened.getSnapshot().accounts, [boundAccount, second]);
  assert.equal(reopened.getSnapshot().reminders, false);
  assert.equal(reopened.getSnapshot().courseStyle, 'grid');
  assert.equal(reopened.getSnapshot().showWeekends, true);
  assert.match(reopened.getSnapshot().message, /读取失败/);
});

test('damaged learning caches record fixed diagnostics during restore, selection and authentication', async () => {
  const invalid = { ...JSON.parse(previous), coursesAt: null };
  const records = [];
  configureRuntimeLogger((...fields) => records.push(fields));
  try {
    const f = fixture(JSON.stringify(invalid));
    await f.learning.restore();
    const other = { ...boundAccount, lntId: 43 };
    f.device.select = async () => ({ learning: { ...invalid, account: other }, account: null, selected: other,
      accounts: [boundAccount, other], settings: defaultSettings() });
    f.device.load = async () => ({ learning: invalid, account: boundAccount, selected: boundAccount,
      accounts: [boundAccount, other], settings: defaultSettings() });
    const reopened = createLearning(f.device);
    await reopened.restore();
    assert.equal(await reopened.selectAccount(43), true);
    f.device.bindSessions = async () => ({ learning: invalid, account: boundAccount, accounts: [boundAccount, other], settings: defaultSettings() });
    f.device.read = async () => { throw Error('NETWORK'); };
    await reopened.login(credentials);
    assert.equal(records.filter(([operation, result, , , code]) => operation === 'cache-read' && result === 'failed' && code === 'INVALID_CACHE').length, 4);
    assert.doesNotMatch(JSON.stringify(records), /001234|测试同学/);
  } finally { configureRuntimeLogger(() => {}); }
});

test('failed first save returns to the previous account and requires login when its cache is damaged', async () => {
  const damaged = { ...JSON.parse(previous), coursesAt: null };
  const f = fixture(JSON.stringify(damaged));
  await f.learning.restore();
  assert.equal(f.learning.getSnapshot().authenticated, false);
  f.loginAs({ lntId: 43, studentNumber: '004343', name: '第二账号' });
  f.device.save = async () => { throw Error('CACHE_STORAGE'); };
  assert.equal(await f.learning.login(credentials), false);
  const restored = f.learning.getSnapshot();
  assert.deepEqual(restored.account, boundAccount);
  assert.deepEqual(restored.accounts, [boundAccount]);
  assert.deepEqual(restored.todos, []);
  assert.equal(restored.authenticated, false);
  assert.equal(await f.learning.refresh(), false);
});

test('login waits for cold restoration and cancellation retains the existing account', async () => {
  const f = fixture(previous), gate = deferred(), load = f.device.load;
  f.device.load = async () => { await gate.promise; return load(); };
  let authenticated = false;
  f.device.bindSessions = async () => {
    authenticated = true;
    assert.deepEqual(f.learning.getSnapshot().accounts, [boundAccount]);
    throw Object.assign(Error('cancelled'), { code: 'CANCELLED' });
  };
  const restoring = f.learning.restore();
  const login = f.learning.login(credentials);
  await tick();
  assert.equal(authenticated, false);
  gate.resolve();
  assert.equal(await restoring, true);
  assert.equal(await login, false);
  assert.deepEqual(f.learning.getSnapshot().accounts, [boundAccount]);
  assert.deepEqual(f.learning.getSnapshot().todos, [todo]);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.equal(f.learning.getSnapshot().message, null);
});
test('a current learning snapshot without a usable session requires manual login', async () => {
  const f = fixture(previous, null); await f.learning.restore();
  const restored = f.learning.getSnapshot();
  assert.deepEqual(restored.todos, [todo]);
  assert.equal(restored.todosAt, 1000);
  assert.equal(restored.authenticated, false);
  assert.deepEqual(restored.account, boundAccount);
  assert.equal(await f.learning.refresh(), false);
  assert.equal(await f.learning.refreshHistory(), false);
  assert.deepEqual(f.calls, ['load']);
  assert.equal(f.stored(), previous);
  assert.equal(await f.learning.login(credentials), true);
});
test('an account without a learning cache requires explicit login', async () => {
  const f = fixture(null, boundAccount);
  await f.learning.restore();
  assert.equal(f.learning.getSnapshot().authenticated, false);
  assert.equal(await f.learning.refresh(), false);
  assert.deepEqual(f.calls, ['load']);
  assert.equal(await f.learning.login(credentials), true);
  assert.deepEqual(f.learning.getSnapshot().accounts, [boundAccount]);
  const { todosAt, coursesAt, scheduleAt, historyAt } = f.learning.getSnapshot();
  assert.deepEqual([todosAt, coursesAt, scheduleAt, historyAt], [2000, 2000, 2000, 2000]);
});

test('first login saves the account after identity is known even if business reads fail', async () => {
  for (const failure of ['todos', 'rollcalls', 'jwTerms', 'jwWeek', 'courses', 'jwSchedule', 'history', 'save', 'all']) {
    const f = fixture();
    const { read } = f.device;
    if (failure === 'save') f.device.save = async () => { throw Error('DISK'); };
    else f.device.read = async action => {
      if (failure === 'all') throw { code: 'NETWORK' };
      if (action === failure) throw Error('INVALID_RESPONSE');
      return read(action);
    };
    const success = failure !== 'save';
    assert.equal(await f.learning.login(credentials), success);
    const state = f.learning.getSnapshot();
    assert.equal(state.loggingIn, false);
    assert.equal(state.authenticated, success);
    assert.equal(state.accounts.length, success ? 1 : 0);
    if (!success) {
      assert.equal(f.stored(), null);
      continue;
    }
    const saved = JSON.parse(f.stored());
    assert.deepEqual(saved.account, boundAccount);
    assert.equal(saved.todosAt, ['todos', 'all'].includes(failure) ? null : 2000);
    assert.equal(saved.coursesAt, ['todos', 'rollcalls', 'courses', 'all'].includes(failure) ? null : 2000);
    assert.equal(saved.rollcallsAt, ['rollcalls', 'all'].includes(failure) ? null : 2000);
    assert.equal(saved.scheduleAt, failure.startsWith('jw') || failure === 'all' ? null : 2000);
    assert.equal(saved.historyAt, ['todos', 'rollcalls', 'courses', 'history', 'all'].includes(failure) ? null : 2000);
    assert.match(state.message, /失败|学校数据异常/);
    const reopened = fixture(f.stored()); await reopened.learning.restore();
    assert.equal(reopened.learning.getSnapshot().authenticated, true);
    assert.equal(reopened.learning.getSnapshot().coursesAt, saved.coursesAt);
  }
});

test('invalid school data and failed storage retain the last saved page', async () => {
  for (const failure of ['todos', 'rollcalls', 'jwTerms', 'jwWeek', 'courses', 'jwSchedule', 'save']) {
    const f = fixture(previous); await f.learning.restore();
    assert.equal(await f.learning.setSettings({ refreshSchedule: true }), true);
    const saved = f.stored();
    if (failure === 'save') f.device.save = async () => { throw Error('DISK'); };
    else f.device.read = async action => action === failure ? { success: false } : schoolData(action);
    assert.equal(await f.learning.refresh(), false);
    if (failure === 'save') assert.equal(f.stored(), saved);
    else assert.notEqual(f.stored(), saved);
    assert.deepEqual(f.learning.getSnapshot().todos.map(({ detail, ...item }) => item), [todo]);
    assert.equal(f.learning.getSnapshot().refreshing, false);
    assert.equal(f.learning.getSnapshot().message, failure === 'save' ? '学校数据保存失败' : '学校数据异常');
  }
  const f = fixture(previous); await f.learning.restore();
  f.device.read = async () => { throw Object.assign(Error('opaque'), { code: 'AUTH_REQUIRED' }); };
  assert.equal(await f.learning.refresh(), false);
  assert.deepEqual(f.learning.getSnapshot().account, boundAccount);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.match(f.learning.getSnapshot().message, /畅课登录失效/);
  f.device.read = async action => schoolData(action);
  assert.equal(await f.learning.refresh(), true);
  assert.equal(f.calls.includes('bind'), false);
});
test('late reads and saves cannot undo current-account removal', async () => {
  for (const phase of ['read', 'save']) {
    const f = fixture(previous), gate = deferred();
    await f.learning.restore();
    if (phase === 'read') f.device.read = async action => { await gate.promise; return schoolData(action); };
    if (phase === 'save') { const save = f.device.save; f.device.save = async value => { await gate.promise; await save(value); }; }
    const pending = f.learning.refresh();
    await tick();
    const logout = f.learning.logout();
    assert.equal(f.learning.getSnapshot().loggingIn, true);
    if (phase === 'save') assert.equal(f.calls.includes('clear'), false);
    gate.resolve(); await pending;
    assert.equal(await logout, true);
    assert.equal(f.stored(), null);
    assert.equal(f.learning.getSnapshot().authenticated, false);
    assert.equal(f.learning.getSnapshot().account, null);
    assert.deepEqual(f.learning.getSnapshot().todos, []);
  }
});

test('removing another account preserves the current refresh and its saved result', async () => {
  const f = fixture(previous), gate = deferred(), reading = deferred();
  const other = { lntId: 43, studentNumber: '004343', name: '另一账号' };
  await f.learning.restore();
  f.loginAs(other);
  assert.equal(await f.learning.login(credentials), true);
  assert.equal(await f.learning.selectAccount(boundAccount.lntId), true);
  assert.equal(await f.learning.refresh(), true);
  f.calls.length = 0;
  const read = f.device.read;
  f.device.read = async (action, ...args) => {
    if (action !== 'todos') return read(action, ...args);
    f.calls.push(action);
    reading.resolve();
    await gate.promise;
    return { todo_list: [] };
  };

  const refresh = f.learning.refresh();
  await reading.promise;
  try {
    assert.equal(await f.learning.logout([other.lntId]), true);
    assert.equal(f.learning.getSnapshot().refreshing, true);
    assert.deepEqual(f.learning.getSnapshot().accounts, [boundAccount]);
  } finally { gate.resolve(); }
  assert.equal(await refresh, true);
  assert.deepEqual(f.learning.getSnapshot().todos, []);
  assert.deepEqual(JSON.parse(f.stored()).todos, []);
  assert.equal(f.calls.filter(action => action === 'todos').length, 1);
});
test('failed account removal retains the account until cleanup is retried', async () => {
  const f = fixture(previous); await f.learning.restore();
  const clear = f.device.remove;
  f.device.remove = async () => { throw Error('COOKIES'); };
  assert.equal(await f.learning.logout(), false);
  assert.equal(f.learning.getSnapshot().account.lntId, boundAccount.lntId);
  assert.match(f.learning.getSnapshot().message, /账号操作失败/);
  f.device.remove = clear;
  assert.equal(await f.learning.logout(), true);
  assert.equal(await f.learning.login(credentials), true);
});
test('a replacement login cannot be overwritten by an older refresh', async () => {
  const f = fixture(previous), gate = deferred(); await f.learning.restore();
  f.device.read = async action => { await gate.promise; return schoolData(action); };
  const old = f.learning.refresh(); await tick();
  f.loginAs({ lntId: 77, studentNumber: '007777', name: '新账号' });
  f.device.read = async action => action === 'todos' ? { todo_list: [] } : schoolData(action);
  assert.equal(await f.learning.login(credentials), true);
  gate.resolve(); assert.equal(await old, false);
  assert.equal(f.learning.getSnapshot().account.lntId, 77);
  assert.equal(JSON.parse(f.stored()).account.studentNumber, '007777');
});

test('the timetable selects its teaching term while LNT courses use their own semester id', async () => {
  for (const inactiveWeek of ['-1', '0', '19', null, '']) {
    const f = fixture(), checked = [];
    const selected = [course, { ...course, id: 4, course_code: ' 001-A ', name: course.name }];
    f.device.read = async (action, params) => {
      if (action === 'jwTerms') return { code: 'fixture-status', datas: { kfdxnxqcx: { rows: [
        { XNXQDM: '20252', XNXQDM_DISPLAY: '旧学期', XNXQYWMC: 'Spring' },
        { XNXQDM: '20261', XNXQDM_DISPLAY: '授课学期', XNXQYWMC: 'Fall' },
        { XNXQDM: '20262', XNXQDM_DISPLAY: '未来学期', XNXQYWMC: 'Spring' },
      ] } } };
      if (action === 'jwWeek') {
        checked.push(params.jwTermCode);
        return { ...weeks, currentZc: params.jwTermCode === '20262' ? inactiveWeek : '8' };
      }
      if (action === 'courses') return { courses: [
        { ...course, id: 1, semester_id: 10 },
        ...selected, { ...course, id: 5, semester_id: 11, semester: null },
        { ...course, id: 6, semester_id: 12 },
        { ...course, id: 7, semester_id: 13 },
      ] };
      return schoolData(action);
    };
    assert.equal(await f.learning.login(credentials), true);
    assert.deepEqual(checked, ['20262', '20261'], 'term array order and the newest code alone do not select a term');
    const snapshot = f.learning.getSnapshot();
    assert.deepEqual(snapshot.term, { id: 9, name: 'LNT 秋季' });
    assert.equal(snapshot.schedule.name, '授课学期');
    assert.equal(snapshot.schedule.currentWeek, 8);
    assert.deepEqual(snapshot.courses, selected, 'ids, exact class codes, duplicate names, and school fields survive');
    assert.equal(snapshot.coursesAt, 2000);
    assert.deepEqual(snapshot.todos, [todoWithDetail]);
  }
});

test('courses and todos reopen from the current batch before any new requests', async () => {
  const f = fixture(); await f.learning.restore();
  assert.deepEqual(f.learning.getSnapshot().courses, []);
  assert.equal(f.learning.getSnapshot().term, null);
  assert.equal(await f.learning.login(credentials), true);
  const reopened = fixture(f.stored()); await reopened.learning.restore();
  assert.deepEqual(reopened.calls, ['load']);
  assert.deepEqual(reopened.learning.getSnapshot().courses, [course]);
  assert.equal(reopened.learning.getSnapshot().term.id, 9);
  assert.equal(reopened.learning.getSnapshot().coursesAt, 2000);
  const saved = reopened.stored();
  reopened.device.read = async () => { throw Error('NETWORK'); };
  assert.equal(await reopened.learning.refresh(), false);
  assert.equal(reopened.stored(), saved);
  assert.deepEqual(reopened.learning.getSnapshot().courses, [course]);
  assert.deepEqual(reopened.learning.getSnapshot().todos, [todoWithDetail]);
});

test('invalid term, week, and course responses retain the entire saved batch', async () => {
  const invalid = [
    ['lntTerms', { semesters: [] }],
    ['lntTerms', { semesters: [{ id: 9, name: '未来', is_active: false }] }],
    ['lntTerms', { semesters: [{ id: 9, name: '当前', is_active: true }, { id: 10, name: '另一个', is_active: true }] }],
    ['lntTerms', { semesters: [{ id: '9', name: '当前', is_active: true }] }],
    ['lntTerms', { semesters: [{ id: 9, is_active: true }] }],
    ['lntTerms', { success: false, ...lntTerms }],
    ['jwTerms', { code: 'fixture-status', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261&XH=other', XNXQDM_DISPLAY: '无效' }] } } }],
    ['jwTerms', { code: 'fixture-status', datas: { kfdxnxqcx: { rows: [] } } }],
    ['jwWeek', { ...weeks, success: false }], ['jwWeek', { zcList: weeks.zcList, success: true }],
    ['jwWeek', { ...weeks, currentZc: '1.5' }], ['jwWeek', { ...weeks, zcList: [{ ZC: 'not-week' }] }],
    ['jwWeek', { ...weeks, currentZc: '19' }], ['jwWeek', { ...weeks, currentZc: 0 }],
    ['courses', { courses: [{ ...course, id: '3' }] }], ['courses', { courses: [{ ...course, course_code: 3 }] }],
    ['courses', { courses: [{ ...course, semester_id: undefined }] }],
    ['courses', { courses: [course, course] }],
    ['courses', { success: false, courses: [] }],
  ];
  for (const [failedAction, response] of invalid) {
    let clock = 2000;
    const f = fixture(); f.learning = createLearning(f.device, () => clock);
    assert.equal(await f.learning.login(credentials), true);
    await f.learning.setSettings({ refreshSchedule: true });
    const saved = f.stored(), before = f.learning.getSnapshot();
    clock += 20 * 604800000;
    f.device.read = async action => action === failedAction ? response : schoolData(action);
    assert.equal(await (failedAction === 'jwTerms' || failedAction === 'jwWeek' ? f.learning.login(credentials) : f.learning.refresh()), failedAction === 'jwTerms' || failedAction === 'jwWeek', failedAction);
    assert.notEqual(f.stored(), saved);
    assert.deepEqual(f.learning.getSnapshot().courses, before.courses);
    assert.deepEqual(f.learning.getSnapshot().term, before.term);
    assert.deepEqual(f.learning.getSnapshot().todos, before.todos);
    assert.equal(f.learning.getSnapshot().coursesAt, failedAction.startsWith('jw') ? clock : before.coursesAt);
  }
});

test('LNT current semester ignores unrelated semester metadata and accepts an empty course semester', async () => {
  const f = fixture(); await f.learning.login(credentials);
  const before = f.learning.getSnapshot(), savedSchedule = before.schedule;
  f.device.read = async action => {
    if (action.startsWith('jw')) assert.fail('a disabled refresh is LNT-only');
    return action === 'lntTerms' ? { semesters: [{ id: 77, name: '当前 LNT 学期', is_active: true }, { id: 999, name: '未来学期', is_active: false }] }
      : action === 'courses' ? { courses: [{ ...course, semester_id: 77, semester: [] }] } : schoolData(action);
  };
  assert.equal(await f.learning.refresh(), true);
  assert.deepEqual(f.learning.getSnapshot().term, { id: 77, name: '当前 LNT 学期' });
  assert.equal(f.learning.getSnapshot().courses.length, 1);
  assert.strictEqual(f.learning.getSnapshot().schedule, savedSchedule);
  f.device.read = async action => action === 'lntTerms' ? { semesters: [{ id: 78, name: '无课程的新学期', is_active: true }] }
    : action === 'courses' ? { courses: [] } : schoolData(action);
  assert.equal(await f.learning.refresh(), true);
  assert.deepEqual(f.learning.getSnapshot().courses, []);
  assert.deepEqual(f.learning.getSnapshot().history, []);
  assert.strictEqual(f.learning.getSnapshot().schedule, savedSchedule);
});

test('empty school courses and todos are saved independently and damaged course caches are rejected', async () => {
  const f = fixture();
  f.device.read = async action => action === 'courses' ? { courses: [] } : action === 'todos' ? { todo_list: [] } : schoolData(action);
  assert.equal(await f.learning.login(credentials), true);
  assert.deepEqual(f.learning.getSnapshot().courses, []);
  assert.deepEqual(f.learning.getSnapshot().todos, []);
  assert.deepEqual(f.learning.getSnapshot().history, []);
  assert.equal(f.learning.getSnapshot().historyAt, 2000);
  assert.equal(f.learning.getSnapshot().schedule.currentWeek, 8);
  const saved = JSON.parse(f.stored());
  for (const patch of [
    { term: { ...saved.term, id: 1.5 } },
    { term: { ...saved.term, id: -1 } }, { coursesAt: null },
    { courses: [{ ...course, semester_id: 10 }] },
  ]) {
    const raw = JSON.stringify({ ...saved, ...patch }), broken = fixture(raw);
    await broken.learning.restore();
    assert.equal(broken.learning.getSnapshot().authenticated, false, 'damaged learning data requires login');
    assert.deepEqual(broken.learning.getSnapshot().account, boundAccount);
    assert.match(broken.learning.getSnapshot().message, /读取失败/);
    assert.equal(broken.stored(), raw);
  }
});

test('late term, week, or course responses cannot restore courses after logout', async () => {
  for (const paused of ['jwTerms', 'jwWeek', 'courses']) {
    let clock = 2000;
    const f = fixture(); f.learning = createLearning(f.device, () => clock);
    await f.learning.login(credentials);
    await f.learning.setSettings({ refreshSchedule: true });
    const gate = deferred(), read = f.device.read;
    let waiting = false;
    f.device.read = async (action, params) => {
      if (action === paused) { waiting = true; await gate.promise; }
      return read(action, params);
    };
    clock += 20 * 604800000;
    const pending = f.learning.refresh(); await tick();
    assert.equal(waiting, true, paused);
    assert.equal(await f.learning.logout(), true);
    gate.resolve(); assert.equal(await pending, false);
    assert.equal(f.stored(), null);
    assert.equal(f.learning.getSnapshot().term, null);
    assert.deepEqual(f.learning.getSnapshot().courses, []);
    assert.equal(f.learning.getSnapshot().coursesAt, null);
  }
});
test('login saves the timetable and course group in one write', async () => {
  const f = fixture(), group = deferred(), lookupStarted = deferred();
  const { read } = f.device;
  const exams = { term: '2026-2027-1', rows: [] };
  f.device.readExams = async () => exams;
  f.device.read = async (action, params) => {
    if (action !== 'jwClass') return read(action, params);
    lookupStarted.resolve();
    return group.promise;
  };
  const login = f.learning.login(credentials);
  try {
    await lookupStarted.promise;
    await tick();
    assert.equal(f.calls.filter(action => action === 'save').length, 0);
    assert.equal(f.learning.getSnapshot().schedule, null);
  } finally {
    group.resolve({ success: true, data: [{ BJQH: 'QQ: 123456789' }] });
    await login;
  }
  assert.equal(await login, true);
  assert.equal(f.calls.filter(action => action === 'save').length, 1);
  const snapshot = f.learning.getSnapshot();
  assert.deepEqual(snapshot.courses, [course]);
  assert.deepEqual(snapshot.exams, exams);
  assert.equal(schoolScheduleView(snapshot).courseFor('3').qqGroup, 'QQ: 123456789');
  assert.equal(JSON.parse(f.stored()).schedule.qqGroups['001-A'], 'QQ: 123456789');

  f.calls.length = 0;
  assert.equal(await f.learning.refresh(), true);
  assert.ok(!f.calls.includes('jwClass'));
});

test('logging out during the timetable group read discards the entire result', async () => {
  const f = fixture(previous), group = deferred(), lookupStarted = deferred();
  const { read } = f.device;
  let pendingSignal;
  f.device.read = async (action, params, account, signal, operation) => {
    if (action !== 'jwClass') return read(action, params);
    pendingSignal = operation?.signal ?? signal;
    lookupStarted.resolve();
    return group.promise;
  };
  await f.learning.restore();
  await f.learning.setSettings({ refreshSchedule: true });
  const refresh = f.learning.refresh();
  await lookupStarted.promise;
  try {
    assert.equal(await f.learning.logout(), true);
  } finally {
    group.resolve({ success: true, data: [{ BJQH: 'QQ: 123456789' }] });
  }
  assert.equal(await refresh, false);
  assert.ok(pendingSignal);
  assert.equal(f.learning.getSnapshot().schedule, null);
  assert.equal(f.stored(), null);
});

for (const change of ['term', 'account']) {
  test(`a cached group is not shared with a new ${change} that uses the same teaching-class code`, async () => {
    const f = fixture();
    let clock = Date.parse('2026-11-16T08:00:00+08:00'), termCode = '20261', group = 'QQ: 123456789';
    f.learning = createLearning(f.device, () => clock);
    const { read } = f.device;
    f.device.read = async (action, params) => {
      if (action === 'jwTerms' && termCode === '20262') {
        return { code: '0', datas: { kfdxnxqcx: { rows: [{ XNXQDM: termCode, XNXQDM_DISPLAY: '新学期' }] } } };
      }
      if (action === 'jwClass') return { success: true, data: [{ BJQH: group }] };
      return read(action, params);
    };
    assert.equal(await f.learning.login(credentials), true);
    assert.equal(schoolScheduleView(f.learning.getSnapshot()).courseFor('3').qqGroup, 'QQ: 123456789');
    group = null;
    if (change === 'term') {
      termCode = '20262';
      clock += 20 * 7 * 86_400_000;
      await f.learning.setSettings({ refreshSchedule: true });
      assert.equal(await f.learning.refresh(), true);
    } else {
      f.loginAs({ lntId: 99, studentNumber: '009999', name: '新账号' });
      assert.equal(await f.learning.login(credentials), true);
    }
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.schedule.jwTermCode, termCode);
    assert.equal(snapshot.account.lntId, change === 'term' ? 42 : 99);
    assert.equal(schoolScheduleView(snapshot).courseFor('3').qqGroup, undefined);
    assert.equal(JSON.parse(f.stored()).schedule.qqGroups, undefined);
  });
}

test('first login saves school timetable without section metadata, then cache reopens before requests', async () => {
  const f = fixture();
  assert.equal(await f.learning.login(credentials), true);
  const schedule = f.learning.getSnapshot().schedule;
  assert.equal(schedule?.jwTermCode, '20261');
  assert.equal(schedule.rows[0].BJDM, '001-A');
  assert.equal(schedule.rows[0].KSSJ, '08:00');
  assert.equal(Object.hasOwn(schedule, 'periods'), false);
  assert.equal(f.learning.getSnapshot().scheduleAt, 2000);
  const reopened = fixture(f.stored()); await reopened.learning.restore();
  assert.deepEqual(reopened.calls, ['load']);
  assert.deepEqual(reopened.learning.getSnapshot().schedule, schedule);
  assert.equal(reopened.learning.getSnapshot().scheduleAt, 2000);
});

test('enabled refresh preserves the calendar across weeks and recalibrates beyond its range', async () => {
  let clock = new Date(2026, 9, 26, 12).getTime();
  const f = fixture(); f.learning = createLearning(f.device, () => clock);
  assert.equal(await f.learning.login(credentials), true);
  assert.equal(await f.learning.setSettings({ refreshSchedule: true }), true);
  const initial = f.learning.getSnapshot().schedule;
  clock += 7 * 86400000; f.calls.length = 0;
  assert.equal(await f.learning.refresh(), true);
  assert.deepEqual(f.calls.filter(action => action.startsWith('jw')), ['jwSchedule', 'jwClass']);
  assert.equal(f.learning.getSnapshot().schedule.weekAt, initial.weekAt);
  assert.equal(schoolScheduleView(f.learning.getSnapshot(), new Date(clock)).currentWeek, 9);
  await tick();
  f.calls.length = 0;
  assert.equal(await f.learning.login(credentials), true);
  assert.deepEqual(f.calls, ['lnt', 'jw', 'bind', 'todos', 'lntTerms', 'rollcalls', 'homework', 'courses', 'history', 'jwSchedule', 'jwClass', 'save']);
  assert.equal(f.learning.getSnapshot().schedule.weekAt, initial.weekAt);
  const current = JSON.parse(f.stored());
  const reopened = fixture(JSON.stringify({ ...current, schedule: { ...current.schedule, extra: ['unused'] } }));
  await reopened.learning.restore();
  assert.deepEqual(reopened.learning.getSnapshot().schedule, current.schedule);
  assert.equal(await reopened.learning.setSettings({ refreshSchedule: false }), true);
  assert.deepEqual(JSON.parse(reopened.stored()).schedule, { ...current.schedule, extra: ['unused'] });
  clock += 20 * 7 * 86400000;
  for (const failedAction of ['jwTerms', 'jwWeek', 'jwSchedule']) {
    const before = f.learning.getSnapshot(), raw = f.stored(), read = f.device.read;
    f.device.read = async (action, params) => { if (action === failedAction) throw Error('NETWORK'); return read(action, params); };
    assert.equal(await f.learning.refresh(), false);
    assert.equal(JSON.parse(f.stored()).scheduleAt, before.scheduleAt);
    assert.strictEqual(f.learning.getSnapshot().schedule, before.schedule);
    f.device.read = read;
  }
  f.calls.length = 0;
  assert.equal(await f.learning.refresh(), true);
  assert.deepEqual(f.calls.filter(action => action.startsWith('jw')), ['jwTerms', 'jwWeek', 'jwSchedule', 'jwClass']);
  assert.equal(f.learning.getSnapshot().schedule.weekAt, clock);
  const gate = deferred(), read = f.device.read;
  f.device.read = async (action, params) => { if (action === 'jwSchedule') await gate.promise; return read(action, params); };
  const pending = f.learning.refresh(); await tick();
  assert.equal(await f.learning.logout(), true);
  gate.resolve(); assert.equal(await pending, false);
  assert.equal(f.learning.getSnapshot().schedule, null);
  assert.equal(f.stored(), null);
});
test('invalid timetable data never replaces a saved batch or expands unknown teaching weeks', async () => {
  for (const [action, response] of [
    ['jwSchedule', { success: false, pkjgList: [] }],
    ['jwSchedule', { success: true, pkjgList: [{ ...scheduleRow, ZCMC: '单周' }] }],
    ['jwSchedule', { success: true, pkjgList: [{ ...scheduleRow, ZCMC: '未知周次' }] }],
    ['jwSchedule', { success: true, pkjgList: [{ ...scheduleRow, KSSJ: null }] }],
    ['jwSchedule', { success: true, pkjgList: [{ ...scheduleRow, JSJCDM: 101 }] }],
  ]) {
    const f = fixture(); assert.equal(await f.learning.login(credentials), true);
    const before = f.learning.getSnapshot(), saved = f.stored();
    f.device.read = async name => name === action ? response : schoolData(name);
    assert.equal(await f.learning.login(credentials), true);
    assert.equal(f.stored(), saved);
    assert.deepEqual(f.learning.getSnapshot().schedule, before.schedule);
    assert.deepEqual(f.learning.getSnapshot().courses, before.courses);
    assert.deepEqual(f.learning.getSnapshot().todos, before.todos);
  }
});

test('ordinary refresh keeps the cached timetable and late timetable reads cannot undo logout', async () => {
  const f = fixture(); assert.equal(await f.learning.login(credentials), true);
  const original = f.learning.getSnapshot().schedule;
  f.calls.length = 0;
  assert.equal(await f.learning.refresh(), true);
  assert.deepEqual(f.calls.filter(action => action.startsWith('jw')), []);
  assert.deepEqual(f.learning.getSnapshot().schedule, original);
  const pending = fixture(previous), gate = deferred(), read = pending.device.read;
  await pending.learning.restore();
  await pending.learning.setSettings({ refreshSchedule: true });
  pending.device.read = async (action, params) => { if (action === 'jwSchedule') await gate.promise; return read(action, params); };
  const login = pending.learning.refresh(); await tick();
  assert.equal(await pending.learning.logout(), true);
  gate.resolve(); assert.equal(await login, false);
  assert.equal(pending.learning.getSnapshot().schedule, null);
  assert.equal(pending.learning.getSnapshot().scheduleAt, null);
  assert.equal(pending.stored(), null);
});
test('damaged timetable caches are rejected without modifying the file', async () => {
  const f = fixture(); await f.learning.login(credentials);
  const saved = JSON.parse(f.stored());
  for (const patch of [
    { scheduleAt: null }, { schedule: { ...saved.schedule, jwTermCode: 'invalid' } },
    { schedule: { ...saved.schedule, weekAt: undefined } },
    { schedule: { ...saved.schedule, rows: [{ ...saved.schedule.rows[0], ZCMC: 'unknown' }] } },
  ]) {
    const raw = JSON.stringify({ ...saved, ...patch }), reopened = fixture(raw);
    await reopened.learning.restore();
    assert.equal(reopened.learning.getSnapshot().schedule, null);
    assert.match(reopened.learning.getSnapshot().message, /读取失败/);
    assert.equal(reopened.stored(), raw);
  }
});

test('failed login timetable reads retain the batch belonging to the verified LNT id and global settings', async () => {
  const initial = fixture(); initial.learning = createLearning(initial.device, () => 1000);
  assert.equal(await initial.learning.login(credentials), true);
  assert.equal(await initial.learning.setSettings({ refreshSchedule: true }), true);
  const savedA = initial.stored(), oldBatch = JSON.parse(savedA);
  const nextTodo = { ...todo, id: 9, title: '新账号待办' };
  const nextCourse = { ...course, id: 9, course_code: '009-B', name: '新账号课程' };
  const nextRow = { ...scheduleRow, WID: 'row-b', BJDM: '009-B', KCMC: nextCourse.name, JASMC: '教学楼 202' };
  for (const account of [
    { lntId: 99, studentNumber: '009999', name: '新账号' },
    { ...boundAccount, name: '新名字' },
    { ...boundAccount, lntId: 99 },
  ]) {
    const f = fixture(savedA); await f.learning.restore();
    const keep = account.lntId === boundAccount.lntId;
    f.loginAs(account);
    let failedAction = 'jwSchedule';
    const scheduleCalls = [];
    f.device.read = async (action, params, owner) => {
      f.calls.push(action);
      if (action.startsWith('jw')) scheduleCalls.push([action, params, owner]);
      if (action === failedAction) throw Error('NETWORK');
      return action === 'todos' ? { todo_list: [nextTodo] }
        : action === 'courses' ? { courses: [nextCourse] }
        : action === 'jwSchedule' ? { success: true, pkjgList: [nextRow] } : schoolData(action);
    };
    assert.equal(await f.learning.login(credentials), true);
    assert.equal(f.learning.getSnapshot().authenticated, true);
    assert.equal(f.learning.getSnapshot().loggingIn, false);
    assert.deepEqual(f.learning.getSnapshot().account, account);
    const expectedScheduleCalls = [...(keep ? [] : [['jwTerms', undefined, account], ['jwWeek', { jwTermCode: '20261' }, account]]),
      ['jwSchedule', { jwTermCode: '20261' }, account]];
    assert.deepEqual(scheduleCalls, expectedScheduleCalls);
    const partial = JSON.parse(f.stored());
    assert.deepEqual(partial.account, account);
    assert.deepEqual(partial.todos, [nextTodo]);
    assert.deepEqual(partial.courses, [nextCourse]);
    assert.deepEqual(partial.schedule, keep ? oldBatch.schedule : null);
    assert.equal(partial.scheduleAt, keep ? oldBatch.scheduleAt : null);
    assert.equal(partial.refreshSchedule, true);
    assert.equal(await f.learning.setSettings({ refreshSchedule: true }), true);
    assert.deepEqual(JSON.parse(f.stored()), partial);
    failedAction = null; scheduleCalls.length = 0; f.calls.length = 0;
    assert.equal(await f.learning.refresh(), true);
    await tick();
    assert.deepEqual(scheduleCalls, [...expectedScheduleCalls, ['jwClass', { classCode: '009-B' }, account]]);
    const snapshot = f.learning.getSnapshot(), savedB = JSON.parse(f.stored());
    assert.deepEqual(snapshot.account, account);
    assert.deepEqual(snapshot.todos, [nextTodo]);
    assert.deepEqual(snapshot.courses, [nextCourse]);
    assert.deepEqual(snapshot.schedule.rows.map(row => row.BJDM), ['009-B']);
    assert.equal(snapshot.schedule.rows[0].JASMC, '教学楼 202');
    assert.equal(snapshot.scheduleAt, 2000);
    assert.deepEqual(savedB.schedule, snapshot.schedule);
    const reopened = fixture(f.stored(), account); await reopened.learning.restore();
    assert.deepEqual(reopened.calls, ['load']);
    for (const [key, value] of Object.entries(savedB)) if (key !== 'version') {
      assert.deepEqual(reopened.learning.getSnapshot()[key], value, key);
    }
  }
});

const schoolRollcalls = [
  { rollcall_id: 81, course_id: 301, course_title: '学校活动名称', is_number: true },
  { id: '82', course_id: '302', course_name: '另一门课程', is_radar: true },
  { rollcall_id: '83', course: { id: 301 }, course_title: '同课二维码活动' },
];
async function attendanceFixture() {
  const f = fixture(previous), read = f.device.read;
  f.device.read = async action => action === 'rollcalls' ? { rollcalls: schoolRollcalls } : read(action);
  f.answers = [];
  f.device.answerNumber = async (id, code) => { f.answers.push({ id, code }); return { result: 'success', message: '学校确认签到成功' }; };
  await f.learning.restore();
  assert.equal(await f.learning.refresh(), true);
  return f;
}

test('cached timetable and activities remain readable without admitting unauthenticated actions', async () => {
  const initial = await attendanceFixture();
  assert.equal(await initial.learning.login(credentials), true);
  const saved = initial.stored();
  const f = fixture(saved, null); await f.learning.restore();
  assert.deepEqual(f.learning.getSnapshot().account, boundAccount);
  assert.equal(f.learning.getSnapshot().authenticated, false);
  assert.ok(f.learning.getSnapshot().schedule);
  assert.equal(f.learning.getSnapshot().rollcalls.length, 3);
  assert.equal(await f.learning.refresh(), false);
  assert.equal(await f.learning.refreshHistory(), false);
  f.device.answerNumber = async () => { f.calls.push('answerNumber'); return { result: 'success' }; };
  assert.equal((await f.learning.submitNumber('81', '0007')).result, 'failed');
  assert.deepEqual(f.calls, ['load']);
  assert.equal(f.stored(), saved);
});

test('school activities preserve identities, names and methods; malformed collections cannot clear the batch', async () => {
  assert.deepEqual(rollcallsFrom({ rollcalls: schoolRollcalls }).map(({ id, courseId, title, method }) => ({ id, courseId, title, method })), [
    { id: '81', courseId: '301', title: '学校活动名称', method: 'number' },
    { id: '82', courseId: '302', title: '另一门课程', method: 'radar' },
    { id: '83', courseId: '301', title: '同课二维码活动', method: 'qr' },
  ]);
  const f = await attendanceFixture(), saved = f.stored(), before = f.learning.getSnapshot();
  for (const payload of [null, {}, { rollcalls: null }, { rollcalls: [null] }, { rollcalls: [{}] },
    { rollcalls: [{ ...schoolRollcalls[0], course_id: null }] }, { rollcalls: [{ ...schoolRollcalls[0], is_number: 'true' }] },
    { rollcalls: [{ ...schoolRollcalls[0], status: 'on_call_fine', course_id: null }] },
    { rollcalls: [schoolRollcalls[0], schoolRollcalls[0]] }, { success: false, rollcalls: [] }]) {
    assert.throws(() => rollcallsFrom(payload), /INVALID_ROLLCALLS/);
    f.device.read = async action => action === 'rollcalls' ? payload : action === 'todos' ? { todo_list: [] } : schoolData(action);
    assert.equal(await f.learning.refresh(), false);
    assert.deepEqual(f.learning.getSnapshot().todos, []);
    assert.deepEqual(JSON.parse(f.stored()).rollcalls, JSON.parse(saved).rollcalls);
    assert.strictEqual(f.learning.getSnapshot().rollcalls, before.rollcalls);
  }
});

test('a refresh waits for activities and publishes the whole saved batch together', async () => {
  const f = await attendanceFixture(), gate = deferred(), before = f.learning.getSnapshot();
  f.device.read = async action => action === 'rollcalls' ? gate.promise : action === 'todos' ? { todo_list: [] } : schoolData(action);
  const refresh = f.learning.refresh(); await tick();
  assert.strictEqual(f.learning.getSnapshot().todos, before.todos);
  assert.strictEqual(f.learning.getSnapshot().rollcalls, before.rollcalls);
  gate.resolve({ rollcalls: [] });
  assert.equal(await refresh, true);
  assert.deepEqual(f.learning.getSnapshot().todos, []);
  assert.deepEqual(f.learning.getSnapshot().rollcalls, []);
});

test('refresh drops an ongoing activity marked complete by school and restores only pending activities', async () => {
  const f = await attendanceFixture();
  assert.deepEqual(f.learning.getSnapshot().rollcalls.map(item => item.id), ['81', '82', '83']);
  const read = f.device.read;
  f.device.read = async action => action === 'rollcalls'
    ? { rollcalls: [{ ...schoolRollcalls[0], status: 'on_call_fine' }, ...schoolRollcalls.slice(1)] }
    : read(action);
  assert.equal(await f.learning.refresh(), true);
  assert.deepEqual(f.learning.getSnapshot().rollcalls.map(item => item.id), ['82', '83']);
  assert.deepEqual(f.learning.getSnapshot().attendance, {});
  assert.deepEqual(f.answers, []);

  const reopened = createLearning(f.device);
  await reopened.restore();
  assert.deepEqual(reopened.getSnapshot().rollcalls.map(item => item.id), ['82', '83']);
});

test('refresh and reopen do not revive an activity with a local ended receipt', async () => {
  const { device, learning, stored } = await attendanceFixture();
  device.answerNumber = async () => ({ result: 'ended', message: '学校确认结束' });
  assert.equal((await learning.submitNumber('81', '0206')).result, 'ended');
  assert.equal(await learning.refresh(), true);
  assert.deepEqual(JSON.parse(stored()).rollcalls.map(item => item.id), ['82', '83']);
  assert.deepEqual(learning.getSnapshot().rollcalls.map(item => item.id), ['81', '82', '83']);

  learning.attendanceDismissed({ openIds: [] });
  assert.deepEqual(learning.getSnapshot().rollcalls.map(item => item.id), ['82', '83']);
  assert.equal(await learning.refresh(), true);
  assert.deepEqual(learning.getSnapshot().rollcalls.map(item => item.id), ['82', '83']);
  const saved = JSON.parse(stored());
  assert.deepEqual(saved.rollcalls.map(item => item.id), ['82', '83']);

  for (const rollcalls of [saved.rollcalls, rollcallsFrom({ rollcalls: schoolRollcalls })]) {
    const reopened = fixture(JSON.stringify({ ...saved, rollcalls })).learning;
    assert.equal(await reopened.restore(), true);
    assert.deepEqual(reopened.getSnapshot().rollcalls.map(item => item.id), ['82', '83']);
    assert.deepEqual(reopened.getSnapshot().attendance, { '81': 'ended' });
  }
});

test('number submission validates the activity, keeps leading zeroes and sends one request while busy', async () => {
  const f = await attendanceFixture(), gate = deferred();
  f.device.answerNumber = async (id, code) => { f.answers.push({ id, code }); return gate.promise; };
  for (const [id, code] of [['missing', '0206'], ['82', '0206'], ['83', '0206'], ['81', '206'], ['81', 'abcd']]) {
    assert.equal((await f.learning.submitNumber(id, code)).result, 'failed');
  }
  assert.equal(f.answers.length, 0);
  const answer = f.learning.submitNumber('81', '0007');
  assert.strictEqual(f.learning.submitNumber('81', '1234'), answer);
  assert.deepEqual(f.answers, [{ id: '81', code: '0007' }]);
  gate.resolve({ result: 'success', message: '学校确认' });
  assert.equal((await answer).message, '学校确认');
  assert.equal(f.learning.getSnapshot().attendance['81'], undefined, 'the entry stays until dismissal');
  assert.deepEqual(f.learning.getSnapshot().pendingAttendance, { '81': 'success' });
  assert.equal((await f.learning.submitNumber('81', '0007')).result, 'failed');
  f.learning.attendanceDismissed({ openIds: [] });
  assert.equal(f.learning.getSnapshot().attendance['81'], 'success');
  assert.equal(f.learning.getSnapshot().attendance['82'], undefined);
  await tick();
  const reopened = createLearning(f.device); await reopened.restore();
  assert.equal(reopened.getSnapshot().attendance['81'], 'success');
  assert.deepEqual(reopened.getSnapshot().rollcalls, f.learning.getSnapshot().rollcalls);
  assert.doesNotMatch(f.stored(), /0007|numberCode|deviceId|学校确认/);
});

test('location submission passes device coordinates to its activity and applies the receipt only on dismissal', async () => {
  const f = await attendanceFixture(), gate = deferred();
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: 18, altitudeAccuracy: null, heading: 0, speed: 0 };
  f.device.submitLocation = async (id, value) => { f.answers.push({ id, position: value }); return gate.promise; };
  for (const [id, value] of [['missing', position], ['81', position], ['83', position], ['82', { ...position, latitude: NaN }]]) {
    assert.equal((await f.learning.submitLocation(id, value)).result, 'failed');
  }
  assert.equal(f.answers.length, 0);
  const answer = f.learning.submitLocation('82', position);
  assert.strictEqual(f.learning.submitLocation('82', position), answer);
  assert.deepEqual(f.answers, [{ id: '82', position }]);
  gate.resolve({ result: 'success', message: '学校确认定位签到' });
  assert.equal((await answer).message, '学校确认定位签到');
  assert.deepEqual(f.learning.getSnapshot().pendingAttendance, { '82': 'success' });
  assert.equal(f.learning.getSnapshot().attendance['82'], undefined);
  f.learning.attendanceDismissed({ openIds: [] });
  assert.deepEqual(f.learning.getSnapshot().attendance, { '82': 'success' });
  await tick();
  assert.doesNotMatch(f.stored(), /24\.441|118\.103|latitude|longitude|altitude|accuracy/);
});

test('multiple school receipts remain saved when another result is received or only one sheet closes', async () => {
  const f = await attendanceFixture();
  await f.learning.submitNumber('81', '0206');
  f.device.submitQr = async () => ({ result: 'ended', message: '学校确认结束' });
  await f.learning.submitQr('83', '{"rollcallId":83,"data":"opaque"}');
  assert.deepEqual(f.learning.getSnapshot().pendingAttendance, { '81': 'success', '83': 'ended' });
  await tick();
  assert.deepEqual(JSON.parse(f.stored()).attendance, { '81': 'success', '83': 'ended' });
  f.learning.attendanceDismissed({ openIds: ['81'] });
  assert.deepEqual(f.learning.getSnapshot().attendance, { '83': 'ended' });
  assert.deepEqual(f.learning.getSnapshot().pendingAttendance, { '81': 'success' });
  f.learning.attendanceDismissed({ openIds: [] });
  assert.deepEqual(f.learning.getSnapshot().attendance, { '81': 'success', '83': 'ended' });
  const reopened = createLearning(f.device); await reopened.restore();
  assert.deepEqual(reopened.getSnapshot().attendance, { '81': 'success', '83': 'ended' });
});

test('school receipts preserve success and expiry; other responses use the uncertain-result fallback', () => {
  for (const [status, body, result] of [
    [200, null, 'success'], [200, { success: true, message: '已签到' }, 'success'],
    [409, { is_expired: true, message: '活动已结束' }, 'ended'],
  ]) assert.equal(numberReceipt(status, body).result, result);
  for (const [status, body] of [
    ...[400, 403, 404, 409, 422, 429, 503].map(status => [status, {}]),
    [200, { success: false }], [200, { error: true }], [403, { success: true }],
  ]) assert.deepEqual(numberReceipt(status, body), { result: 'failed', message: '提交结果未知，请核实本人记录' });
  for (const invalid of [[], 1, 'ok', { success: 'false' }]) assert.throws(() => numberReceipt(200, invalid), /INVALID_RESPONSE/);
  assert.doesNotMatch(numberReceipt(503, { message: '响应说明 token=secret cookie=private Bearer hidden numberCode=0007 deviceId=private-id' }).message, /secret|private|hidden|0007/);
});

test('uncertain results keep the activity available; late ended receipts update only their own entry after closing', async () => {
  const f = await attendanceFixture();
  f.device.answerNumber = async () => { throw Error('NETWORK'); };
  assert.match((await f.learning.submitNumber('81', '0001')).message, /提交结果未知/);
  f.learning.attendanceDismissed({ openIds: [] });
  assert.deepEqual(f.learning.getSnapshot().attendance, {});
  const gate = deferred(); f.device.answerNumber = async () => gate.promise;
  const answer = f.learning.submitNumber('81', '0002');
  f.learning.attendanceDismissed({ openIds: [] });
  gate.resolve({ result: 'ended', message: '学校确认结束' }); await answer;
  assert.deepEqual(f.learning.getSnapshot().pendingAttendance, {});
  assert.deepEqual(f.learning.getSnapshot().attendance, { '81': 'ended' });
});

test('attendance failures preserve fixed codes without logging input or error details', async () => {
  const f = await attendanceFixture(), records = [];
  configureRuntimeLogger((...fields) => records.push(fields));
  try {
    f.device.answerNumber = async () => { throw Object.assign(Error('private-response'), { code: 'NETWORK' }); };
    assert.equal((await f.learning.submitNumber('81', '0001')).result, 'failed');
    assert.equal((await f.learning.submitQr('83', 'private-scan')).result, 'failed');
    assert.deepEqual(records.map(([operation, result, , , code]) => [operation, result, code]), [
      ['attendance', 'failed', 'NETWORK'], ['attendance', 'failed', 'INVALID_QR'],
    ]);
    assert.doesNotMatch(JSON.stringify(records), /private-|0001/);
  } finally { configureRuntimeLogger(() => {}); }
});

test('refresh and cache failures cannot undo an accepted school write', async () => {
  const f = await attendanceFixture(), gate = deferred(), save = f.device.save;
  let firstSave = true;
  f.device.save = async value => { if (firstSave) { firstSave = false; await gate.promise; } await save(value); };
  const refresh = f.learning.refresh(); await tick();
  assert.equal((await f.learning.submitNumber('81', '0206')).result, 'success');
  f.learning.attendanceDismissed({ openIds: [] }); gate.resolve(); assert.equal(await refresh, true); await tick();
  assert.equal(f.learning.getSnapshot().attendance['81'], 'success');
  assert.deepEqual(f.learning.getSnapshot().rollcalls.map(item => item.id), ['82', '83']);
  assert.equal(JSON.parse(f.stored()).attendance['81'], 'success');
  f.device.read = async () => { throw Error('NETWORK'); };
  assert.equal(await f.learning.refresh(), false);
  assert.equal(f.learning.getSnapshot().attendance['81'], 'success');
  const broken = await attendanceFixture();
  broken.device.save = async () => { throw Error('DISK'); };
  assert.equal((await broken.learning.submitNumber('81', '0206')).result, 'success');
  broken.learning.attendanceDismissed({ openIds: [] }); await tick();
  assert.equal(broken.learning.getSnapshot().attendance['81'], 'success');
  assert.match(broken.learning.getSnapshot().message, /本机保存失败/);
});

test('late submission cannot repopulate logout or a replacement account; session expiry keeps the account usable', async () => {
  for (const action of ['logout', 'login']) {
    const f = await attendanceFixture(), gate = deferred();
    f.device.answerNumber = async () => gate.promise;
    const answer = f.learning.submitNumber('81', '0206');
    if (action === 'logout') await f.learning.logout();
    else {
      f.loginAs({ lntId: 99, studentNumber: '009999', name: '新账号' });
      assert.equal(await f.learning.login(credentials), true);
    }
    gate.resolve({ result: 'success', message: '旧账号回执' });
    assert.equal((await answer).result, 'failed');
    assert.deepEqual(f.learning.getSnapshot().pendingAttendance, {});
    assert.deepEqual(f.learning.getSnapshot().attendance, {});
    if (action === 'logout') assert.deepEqual(f.learning.getSnapshot().rollcalls, []);
  }
  const f = await attendanceFixture();
  f.device.answerNumber = async () => { throw Object.assign(Error('private-token'), { code: 'AUTH_REQUIRED' }); };
  assert.match((await f.learning.submitNumber('81', '0206')).message, /畅课登录失效/);
  assert.deepEqual(f.learning.getSnapshot().account, boundAccount);
  assert.equal(f.learning.getSnapshot().authenticated, true);
  assert.equal(f.learning.getSnapshot().rollcalls.length, 3);
  assert.equal(await f.learning.refresh(), true);
});

test('reauthentication keeps a confirmed receipt for the same account; submission failure leaves the concurrent refresh running', async () => {
  const f = await attendanceFixture();
  assert.equal((await f.learning.submitNumber('81', '0206')).result, 'success');
  assert.equal(await f.learning.login(credentials), true);
  assert.equal(f.learning.getSnapshot().attendance['81'], 'success');
  assert.equal(JSON.parse(f.stored()).attendance['81'], 'success');
  const expired = await attendanceFixture(), gate = deferred(), read = expired.device.read;
  expired.device.read = async action => { if (action === 'rollcalls') await gate.promise; return read(action); };
  const refresh = expired.learning.refresh(); await tick();
  expired.device.answerNumber = async () => { throw Object.assign(Error('opaque'), { code: 'AUTH_REQUIRED' }); };
  await expired.learning.submitNumber('81', '0206');
  gate.resolve(); assert.equal(await refresh, true);
  assert.deepEqual(expired.learning.getSnapshot().account, boundAccount);
  assert.equal(expired.learning.getSnapshot().authenticated, true);
  assert.equal(expired.learning.getSnapshot().refreshing, false);
});

test('school p QR submits exact opaque data once and retains the reminder until dismissal', async () => {
  const f = await attendanceFixture(), gate = deferred();
  f.device.submitQr = async (id, data) => { f.answers.push({ id, data }); return gate.promise; };
  const answer = f.learning.submitQr('83', 'https://lnt.xmu.edu.cn/j?p=4~%102b%213~%20+opaque%2B%2F%3D%2525%1F%1E%0A%E7%A0%81++%21ignored~elsewhere');
  assert.deepEqual(f.answers, [{ id: '83', data: '  opaque+/=%25~!\n码  ' }]);
  assert.strictEqual(f.learning.submitQr('83', '{"rollcallId":83,"data":"second scan"}'), answer);
  assert.equal(f.answers.length, 1);
  gate.resolve({ result: 'success', message: '签到成功' });
  assert.equal((await answer).result, 'success');
  assert.deepEqual(f.learning.getSnapshot().pendingAttendance, { '83': 'success' });
  assert.equal(f.learning.getSnapshot().attendance['83'], undefined);
  f.learning.attendanceDismissed({ openIds: [] });
  assert.equal(f.learning.getSnapshot().attendance['83'], 'success');
  await tick();
  assert.doesNotMatch(f.stored(), /opaque|second scan/);
});

test('QR keeps JSON and _p precedence, and decodes official p scalars without rewriting the data', async () => {
  const f = await attendanceFixture();
  f.device.submitQr = async (id, data) => { f.answers.push({ id, data }); return { result: 'failed', message: '学校返回待核对结果' }; };
  for (const [raw, data] of [
    ['{"rollcallId":83,"data":"  raw+/=  ","courseId":301}', '  raw+/=  '],
    ['/j?_p=%7B%22rollcallId%22%3A83%2C%22data%22%3A%22%252B%2B%2F%3D%22%7D&p=4~83!3~ignored', '%2B+/='],
    ['/scanner-jumper?_p=%7B%22rollcallId%22%3A%2283%22%2C%22data%22%3A%7B%22opaque%22%3A%5B%22%20x%20%22%2C7%5D%7D%7D', { opaque: [' x ', 7] }],
    ['/scanner-jumper?_p=broken&p=rollcallId~83!data~%102b.3h!__proto__~ignored!unrelated', 83.125],
    ['/j?_p=null&p=4~%102b!3~fallback', 'fallback'],
    ['/j?p=4~83!3~', ''],
    ['/j?p=4~83!3~%1A0', false],
    ['/j?p=4~83!3~%1A1', true],
    ['/j?p=4~83!3~%1A2', 'classroom-exam'],
    ['/j?p=4~83!3~%1A3', 'feedback'],
    ['/j?p=4~83!3~%1A4', 'vote'],
    ['/j?p=4~83!3~%1AX%1F', '\x1aX\x1f'],
  ]) {
    assert.equal((await f.learning.submitQr('83', raw)).message, '学校返回待核对结果');
    assert.deepEqual(f.answers.pop(), { id: '83', data });
  }
});

test('QR rejects malformed or mismatched scans without a school submission', async () => {
  const f = await attendanceFixture();
  f.device.submitQr = async (id, data) => { f.answers.push({ id, data }); throw Error('unexpected submission'); };
  for (const raw of ['plain text', '{}', '[]', '{"rollcallId":83}', '{"rollcallId":true,"data":"secret"}',
    '/j?p=unknown-school-encoding', '/j?p=4~83', '/j?p=3~x', '/j?p=4~83!3', '/j?p=4~83!3~x~y',
    '/j?p=4~83!rollcallId~82!3~x', '/j?p=4~83!3~x!data~y', '/j?p=4~83!3~x&p=4~82!3~y',
    '/j?p=4~%102b%3F!3~x', '/j?p=4~%102b%0A!3~x', '/j?p=4~%102b.1!3~x', '/j?p=4~%1A1!3~x',
    '/j?p=4~83!3~%102b.1.0', '/j?_p=%7B%7D&p=4~83!3~x',
    'https://lnt.xmu.edu.cn/elsewhere?_p=%7B%22rollcallId%22%3A83%2C%22data%22%3A%22x%22%7D']) {
    assert.deepEqual(await f.learning.submitQr('83', raw), { result: 'failed', message: '二维码无效，请扫描当前活动的学校二维码' }, raw);
  }
  for (const raw of ['{"rollcallId":82,"data":"secret"}', '/j?p=4~%102a!3~x',
    '/j?_p=%7B%22rollcallId%22%3A82%2C%22data%22%3A%22x%22%7D&p=4~83!3~fallback']) {
    assert.deepEqual(await f.learning.submitQr('83', raw), { result: 'failed', message: '二维码与当前签到活动不符' });
  }
  for (const id of ['missing', '81', '82']) await f.learning.submitQr(id, JSON.stringify({ rollcallId: id, data: 'wrong method' }));
  assert.deepEqual(f.answers, [], 'invalid scans never reach the school');
  assert.deepEqual(f.learning.getSnapshot().attendance, {});
});

test('timetable refresh setting defaults off and reopens without authenticating a signed-out device', async () => {
  const f = fixture(); await f.learning.restore();
  assert.equal(f.learning.getSnapshot().refreshSchedule, false);
  assert.equal(await f.learning.setSettings({ refreshSchedule: true }), true);
  assert.deepEqual(JSON.parse(f.stored()), { version: 1, refreshSchedule: true });
  const reopened = fixture(f.stored(), null); await reopened.learning.restore();
  assert.equal(reopened.learning.getSnapshot().refreshSchedule, true);
  assert.equal(reopened.learning.getSnapshot().authenticated, false);
  assert.deepEqual(reopened.calls, ['load']);
  assert.equal(await reopened.learning.setSettings({ refreshSchedule: false }), true);
  const disabled = fixture(reopened.stored(), null); await disabled.learning.restore();
  assert.equal(disabled.learning.getSnapshot().refreshSchedule, false);
  const existing = fixture(previous); await existing.learning.restore();
  assert.equal(existing.learning.getSnapshot().refreshSchedule, false);
});


test('disabled ordinary refresh reads the core batch without timetable requests even when its cache is missing', async () => {
  const initial = fixture(); initial.learning = createLearning(initial.device, () => 1000);
  assert.equal(await initial.learning.login(credentials), true);
  for (const raw of [previous, initial.stored()]) {
    const f = fixture(raw); await f.learning.restore();
    const oldSchedule = f.learning.getSnapshot().schedule;
    f.device.read = async action => {
      f.calls.push(action);
      return action === 'todos' ? { todo_list: [{ ...todo, title: '刷新后的学校待办' }] }
        : action === 'courses' ? { courses: [{ ...course, name: '刷新后的课程' }] }
        : action === 'rollcalls' ? { rollcalls: schoolRollcalls } : schoolData(action);
    };
    assert.equal(await f.learning.refresh(), true);
    assert.deepEqual(f.calls.filter(action => !['load', 'save'].includes(action)).sort(), ['courses', 'homework', 'lntTerms', 'rollcalls', 'todos']);
    const data = f.learning.getSnapshot();
    assert.equal(data.todos[0].title, '刷新后的学校待办');
    assert.equal(data.courses[0].name, '刷新后的课程');
    assert.equal(data.rollcalls.length, 3);
    assert.deepEqual(data.schedule, oldSchedule);
    assert.equal(data.scheduleAt, oldSchedule ? 1000 : null);
    const reopened = fixture(f.stored()); await reopened.learning.restore();
    assert.deepEqual(reopened.learning.getSnapshot().schedule, oldSchedule);
    assert.equal(await reopened.learning.setSettings({ refreshSchedule: true }), true);
    const enabled = fixture(reopened.stored()); await enabled.learning.restore();
    assert.equal(await enabled.learning.refresh(), true);
    assert.deepEqual(enabled.calls.filter(action => !['load', 'save'].includes(action)).sort(), ['courses', 'homework', 'jwClass', 'jwSchedule', ...(!oldSchedule ? ['jwTerms', 'jwWeek'] : []), 'lntTerms', 'rollcalls', 'todos']);
    assert.equal(enabled.learning.getSnapshot().scheduleAt, 2000);
    assert.equal(await enabled.learning.setSettings({ refreshSchedule: false }), true);
    enabled.calls.length = 0;
    assert.equal(await enabled.learning.refresh(), true);
    assert.deepEqual(enabled.calls.filter(action => action.startsWith('jw')), []);
  }
});


test('timetable stays cached across terms and when the device rejects a session', async () => {
  const initial = fixture(); initial.learning = createLearning(initial.device, () => 1000);
  assert.equal(await initial.learning.login(credentials), true);
  const saved = initial.stored();
  for (const rejected of [true, false]) {
    const f = fixture(saved); await f.learning.restore();
    const before = f.learning.getSnapshot();
    let failCourses = true;
    f.device.read = async action => {
      f.calls.push(action);
      if (action === 'todos' && rejected) throw Object.assign(Error('AUTH_REQUIRED'), { code: 'AUTH_REQUIRED' });
      if (action === 'courses' && failCourses) throw Error('HTTP_ERROR');
      if (action.startsWith('jw')) assert.fail('disabled refresh cannot access academic endpoints');
      return action === 'lntTerms' ? { semesters: [{ id: 10, name: 'LNT 新学期', is_active: true }] }
        : action === 'courses' ? { courses: [{ ...course, name: '新批课程', semester_id: 10 }] }
        : action === 'todos' ? { todo_list: [{ ...todo, title: '新批待办' }] } : schoolData(action);
    };
    assert.equal(await f.learning.refresh(), false);
    assert.notEqual(f.stored(), saved);
    for (const key of ['account', 'term', 'courses', 'schedule', 'scheduleAt']) assert.strictEqual(f.learning.getSnapshot()[key], before[key], key);
    if (rejected) assert.strictEqual(f.learning.getSnapshot().todos, before.todos);
    if (rejected) {
      assert.equal(f.learning.getSnapshot().authenticated, true);
      assert.match(f.learning.getSnapshot().message, /畅课登录失效/);
      assert.ok(!f.calls.includes('courses'));
      continue;
    }
    failCourses = false;
    assert.equal(await f.learning.refresh(), true);
    const next = f.learning.getSnapshot();
    assert.deepEqual(next.schedule, before.schedule);
    assert.equal(next.scheduleAt, before.scheduleAt);
    assert.equal(next.todos[0].title, '新批待办');
    assert.equal(next.courses[0].name, '新批课程');
    assert.deepEqual(next.account, boundAccount);
    assert.equal(next.term.id, 10);
    const reopened = fixture(f.stored()); await reopened.learning.restore();
    assert.equal(reopened.learning.getSnapshot().authenticated, true);
    assert.deepEqual(reopened.learning.getSnapshot().schedule, before.schedule);
  }
});

test('ordinary refresh saves successful collections and retains the previous snapshot on storage failure', async () => {
  const initial = fixture(); initial.learning = createLearning(initial.device, () => 1000);
  assert.equal(await initial.learning.login(credentials), true);
  for (const enabled of [false, true]) {
    const setup = fixture(initial.stored()); await setup.learning.restore();
    assert.equal(await setup.learning.setSettings({ refreshSchedule: enabled }), true);
    const saved = setup.stored();
    for (const failedAction of ['todos', 'rollcalls', 'lntTerms', 'courses', ...(enabled ? ['jwSchedule'] : []), 'save']) {
      const f = fixture(saved); await f.learning.restore();
      const before = f.learning.getSnapshot(), seen = [];
      f.learning.subscribe(() => seen.push(f.learning.getSnapshot()));
      f.device.read = async action => {
        if (action === failedAction) throw Error('HTTP_ERROR');
        return action === 'todos' ? { todo_list: [{ ...todo, title: '新待办' }] }
          : action === 'rollcalls' ? { rollcalls: schoolRollcalls }
          : action === 'courses' ? { courses: [{ ...course, name: '新课程' }] }
          : action === 'jwWeek' ? { ...weeks, currentZc: '9' }
          : action === 'jwSchedule' ? { success: true, pkjgList: [{ ...scheduleRow, JASMC: '新教室' }] } : schoolData(action);
      };
      if (failedAction === 'save') f.device.save = async () => { throw Error('DISK'); };
      assert.equal(await f.learning.refresh(), false, failedAction);
      const after = f.learning.getSnapshot();
      if (failedAction === 'save') {
        assert.equal(f.stored(), saved);
        for (const snapshot of seen) for (const key of ['account', 'term', 'todos', 'todosAt', 'courses', 'coursesAt', 'rollcalls', 'schedule', 'scheduleAt', 'attendance', 'refreshSchedule']) {
          assert.strictEqual(snapshot[key], before[key], key);
        }
      } else {
        assert.equal(after.todosAt, failedAction === 'todos' ? 1000 : 2000);
        assert.equal(after.coursesAt, failedAction.startsWith('jw') ? 2000 : 1000);
        assert.equal(after.rollcallsAt, failedAction === 'rollcalls' ? 1000 : 2000);
        assert.equal(after.scheduleAt, enabled && failedAction !== 'jwSchedule' ? 2000 : 1000);
      }
      const reopened = fixture(f.stored()); await reopened.learning.restore();
      for (const key of ['todos', 'courses', 'schedule', 'rollcalls']) assert.deepEqual(reopened.learning.getSnapshot()[key], after[key], key);
    }
  }
});


test('a setting change cannot replace unreadable account data with a preference-only cache', async () => {
  for (const failure of ['load', 'parse']) {
    const raw = failure === 'load' ? previous : '{invalid-json', f = fixture(raw);
    if (failure === 'load') f.device.load = async () => { throw Error('DISK'); };
    assert.equal(await f.learning.setSettings({ refreshSchedule: true }), false);
    assert.equal(f.stored(), raw);
    assert.equal(f.learning.getSnapshot().refreshSchedule, false);
    assert.match(f.learning.getSnapshot().message, /读取失败/);
    assert.equal(await f.learning.login(credentials), true);
    assert.equal(await f.learning.setSettings({ refreshSchedule: true }), true);
    const reopened = fixture(f.stored()); await reopened.learning.restore();
    assert.equal(reopened.learning.getSnapshot().authenticated, true);
    assert.equal(reopened.learning.getSnapshot().refreshSchedule, true);
  }
});


test('enabled refresh waits for the timetable and successful saving before publishing its entire new batch', async () => {
  const initial = fixture(); initial.learning = createLearning(initial.device, () => 1000);
  assert.equal(await initial.learning.login(credentials), true);
  assert.equal(await initial.learning.setSettings({ refreshSchedule: true }), true);
  const f = fixture(initial.stored()); await f.learning.restore();
  const before = f.learning.getSnapshot(), saved = f.stored(), reads = deferred(), disk = deferred(), save = f.device.save;
  f.device.read = async action => action === 'jwSchedule' ? reads.promise
    : action === 'todos' ? { todo_list: [{ ...todo, title: '更新待办' }] }
    : action === 'courses' ? { courses: [{ ...course, name: '更新课程' }] }
    : action === 'rollcalls' ? { rollcalls: schoolRollcalls }
    : schoolData(action);
  f.device.save = async value => { await disk.promise; await save(value); };
  const pending = f.learning.refresh(); await tick();
  const assertOld = () => {
    assert.equal(f.stored(), saved);
    for (const key of ['account', 'todos', 'courses', 'term', 'rollcalls', 'schedule', 'todosAt', 'coursesAt', 'scheduleAt']) assert.strictEqual(f.learning.getSnapshot()[key], before[key], key);
  };
  assertOld();
  reads.resolve({ success: true, pkjgList: [{ ...scheduleRow, JASMC: '更新教室' }] }); await tick(); assertOld();
  disk.resolve(); assert.equal(await pending, true);
  const next = f.learning.getSnapshot();
  assert.strictEqual(next.account, before.account);
  assert.equal(next.todos[0].title, '更新待办');
  assert.equal(next.courses[0].name, '更新课程');
  assert.equal(next.schedule.currentWeek, before.schedule.currentWeek);
  assert.equal(next.schedule.weekAt, before.schedule.weekAt);
  assert.equal(next.rollcalls.length, 3);
  assert.equal(next.schedule.rows[0].JASMC, '更新教室');
  assert.deepEqual([next.todosAt, next.coursesAt, next.scheduleAt], [2000, 2000, 2000]);
  const reopened = fixture(f.stored()); await reopened.learning.restore();
  for (const key of ['account', 'todos', 'courses', 'term', 'rollcalls', 'schedule']) assert.deepEqual(reopened.learning.getSnapshot()[key], next[key]);
});

test('global setting writes preserve accepted attendance and survive account removal or replacement', async () => {
  const broken = await attendanceFixture(), old = broken.stored();
  broken.device.saveSettings = async () => { throw Error('DISK'); };
  assert.equal(await broken.learning.setSettings({ refreshSchedule: true }), false);
  assert.equal(broken.learning.getSnapshot().refreshSchedule, false);
  assert.equal(broken.stored(), old);
  assert.match(broken.learning.getSnapshot().message, /设置保存失败/);
  const f = await attendanceFixture(), gate = deferred(), save = f.device.saveSettings;
  let first = true;
  f.device.saveSettings = async value => { if (first) { first = false; await gate.promise; } return save(value); };
  const setting = f.learning.setSettings({ refreshSchedule: true }); await tick();
  assert.equal((await f.learning.submitNumber('81', '0206')).result, 'success');
  f.learning.attendanceDismissed({ openIds: [] }); gate.resolve();
  assert.equal(await setting, true); await tick();
  const reopened = fixture(f.stored()); await reopened.learning.restore();
  assert.equal(reopened.learning.getSnapshot().refreshSchedule, true);
  assert.equal(reopened.learning.getSnapshot().attendance['81'], 'success');
  assert.deepEqual(reopened.learning.getSnapshot().courses, [course]);
  for (const action of ['logout', 'login']) {
    const f = fixture(); await f.learning.login(credentials);
    const gate = deferred(), save = f.device.saveSettings;
    f.device.saveSettings = async value => { await gate.promise; return save(value); };
    const setting = f.learning.setSettings({ refreshSchedule: true }); await tick();
    f.loginAs({ lntId: 99, studentNumber: '009999', name: '新账号' });
    const replacement = action === 'logout' ? f.learning.logout() : f.learning.login(credentials);
    gate.resolve();
    assert.equal(await setting, true);
    assert.equal(await replacement, true);
    assert.equal(f.learning.getSnapshot().refreshSchedule, true);
    if (action === 'logout') assert.equal(f.stored(), null);
    else assert.equal(JSON.parse(f.stored()).account.studentNumber, '009999');
  }
});

test('todo deadlines use calendar days and Monday-based weeks without a year', () => {
  const schoolDate = (year, month, day, hour = 0, minute = 0) => new Date(Date.UTC(year, month, day, hour - 8, minute));
  const monday = schoolDate(2026, 10, 16, 22);
  const cases = [
    [monday, schoolDate(2026, 10, 16, 8, 5), '今天 08:05'],
    [monday, schoolDate(2026, 10, 17), '明天 00:00'],
    [monday, schoolDate(2026, 10, 18, 23, 59), '后天 23:59'],
    [monday, schoolDate(2026, 10, 19, 18), '周四 18:00'],
    [monday, schoolDate(2026, 10, 22, 18), '周日 18:00'],
    [monday, schoolDate(2026, 10, 23, 18), '11月23日 18:00'],
    [monday, schoolDate(2027, 0, 3, 18), '1月3日 18:00'],
    [monday, schoolDate(2026, 10, 15, 18), '11月15日 18:00'],
    [schoolDate(2026, 10, 19), schoolDate(2026, 10, 17, 18), '周二 18:00'],
    [schoolDate(2026, 10, 19), schoolDate(2026, 10, 15, 18), '11月15日 18:00'],
    [schoolDate(2026, 10, 22, 23, 59), schoolDate(2026, 10, 23), '明天 00:00'],
    [schoolDate(2026, 10, 22), schoolDate(2026, 10, 24, 18), '后天 18:00'],
    [schoolDate(2026, 10, 22), schoolDate(2026, 10, 25, 18), '11月25日 18:00'],
    [schoolDate(2026, 10, 30), schoolDate(2026, 11, 1, 18), '明天 18:00'],
    [schoolDate(2026, 11, 31), schoolDate(2027, 0, 1, 18), '明天 18:00'],
    [schoolDate(2026, 11, 31), schoolDate(2027, 0, 2, 18), '后天 18:00'],
    [schoolDate(2026, 11, 31), schoolDate(2027, 0, 3, 18), '周日 18:00'],
    [schoolDate(2026, 11, 31), schoolDate(2027, 0, 4, 18), '1月4日 18:00'],
    [schoolDate(2028, 1, 28, 23), schoolDate(2028, 1, 29, 18), '明天 18:00'],
    [schoolDate(2028, 1, 28), schoolDate(2028, 2, 1, 18), '后天 18:00'],
    [schoolDate(2026, 2, 7, 23), schoolDate(2026, 2, 9, 18), '后天 18:00'],
  ];
  for (const [now, end, expected] of cases) {
    const item = { ...todo, end_time: end.toISOString() };
    assert.equal(todoView(item, now).deadline, expected);
    assert.equal(item.end_time, end.toISOString(), 'display never rewrites the school timestamp');
  }
  assert.equal(todoView({ ...todo, end_time: null }, monday).deadline, null);
});

test('todo details resolve the selected account cache and show the full school deadline offline', async () => {
  const item = { ...todo, end_time: '2026-12-31T16:05:00Z', is_locked: true };
  const f = fixture(JSON.stringify({ ...JSON.parse(previous), todos: [item], rollcalls: [] }), null);
  await f.learning.restore();
  const snapshot = f.learning.getSnapshot();
  assert.deepEqual(todoDetail(snapshot, 'homework:3:7', '42'), {
    title: '学校待办', course: '测试课程', deadline: '2027年1月1日 0:05',
  });
  assert.equal(todoDetail(snapshot, 'homework:3:7', '99'), undefined);
  assert.equal(todoDetail(snapshot, 'homework:4:7', '42'), undefined);
  assert.equal(todoDetail({ ...snapshot, account: null }, 'homework:3:7', '42'), undefined);
  assert.equal(todoDetail({ ...snapshot, todos: [{ ...item, end_time: null, is_locked: false }] }, 'homework:3:7', '42').deadline, null);
});

test('畅课未取得 Cookie 时停止登录，保留缓存并允许重试', async () => {
  for (const [raw, code, message] of [
    [previous, 'AUTH_FAILED', '统一认证失败'],
    [previous, 'NETWORK', '网络连接失败'],
    [null, 'AUTH_FAILED', '统一认证失败'],
  ]) {
    const f = fixture(raw);
    await f.learning.restore();
    const { openSession } = f.device;
    const attempted = [];
    f.device.openSession = async (system, input) => {
      attempted.push(system);
      throw { code };
    };
    assert.equal(await f.learning.login(credentials), false);
    assert.deepEqual(attempted, ['lnt']);
    assert.equal(f.learning.getSnapshot().message, message);
    assert.equal(f.learning.getSnapshot().loggingIn, false);
    assert.equal(f.learning.getSnapshot().loginProgress, null);
    assert.equal(f.stored(), raw);

    f.device.openSession = openSession;
    assert.equal(await f.learning.login(credentials), true);
    assert.equal(f.learning.getSnapshot().message, null);
  }
});

test('教务登录等到畅课 Cookie 返回才开始', async () => {
  const f = fixture();
  const lnt = deferred(), { openSession } = f.device;
  const attempted = [];
  f.device.openSession = async (system, input) => {
    attempted.push(system);
    if (system === 'lnt') await lnt.promise;
    return openSession(system, input);
  };
  const pending = f.learning.login(credentials);
  await tick();
  try { assert.deepEqual(attempted, ['lnt']); }
  finally { lnt.resolve(); }
  assert.equal(await pending, true);
  assert.deepEqual(attempted, ['lnt', 'jw']);
});

test('教务登录失败时整组跳过课表和考试，新账号仍可建立，已有账号保留教务缓存', async () => {
  const f = fixture();
  const exams = { term: '2026-2027-1', rows: [] };
  f.device.readExams = async () => { f.calls.push('exams'); return exams; };
  const { openSession } = f.device;
  const withoutJw = async (system, input) => {
    if (system === 'jw') throw { code: 'TIMEOUT' };
    return openSession(system, input);
  };
  for (const existing of [false, true]) {
    f.device.openSession = withoutJw;
    f.calls.length = 0;
    assert.equal(await f.learning.login(credentials), true);
    assert.ok(!f.calls.some(action => action.startsWith('jw') || action === 'exams'));
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.message, '连接超时');
    assert.deepEqual(snapshot.courses, [course]);
    assert.equal(snapshot.scheduleAt, existing ? 2000 : null);
    assert.deepEqual(snapshot.exams, existing ? exams : null);
    assert.deepEqual((await f.device.load()).exams, snapshot.exams);
    f.device.openSession = openSession;
    assert.equal(await f.learning.login(credentials), true);
  }
});

test('畅课 Cookie 建立后，畅课身份读取失败时已有账号仍可更新教务', async () => {
  const withoutTerm = JSON.stringify({ ...JSON.parse(previous), term: null, coursesAt: null });
  for (const raw of [withoutTerm, null]) {
    const f = fixture(raw);
    const bind = f.device.bindSessions;
    f.device.bindSessions = async (input, sessions) => {
      if (sessions.lnt) throw { code: 'NETWORK', system: 'lnt' };
      return bind(input, sessions);
    };
    const exams = { term: '2026-2027-1', rows: [] };
    f.device.readExams = async (owner, jwTermCode) => {
      assert.deepEqual([owner, jwTermCode], [boundAccount, '20261']);
      f.calls.push('exams');
      return exams;
    };
    assert.equal(await f.learning.login(credentials), !!raw);
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.term, null);
    assert.equal(f.calls.includes('exams'), !!raw);
    assert.equal(snapshot.message, '网络连接失败');
    assert.ok(!f.calls.some(action => ['todos', 'homework', 'rollcalls', 'lntTerms', 'courses', 'history'].includes(action)));
    assert.equal(snapshot.scheduleAt, raw ? 2000 : null);
    assert.equal(snapshot.todosAt, raw ? 1000 : null);
    assert.deepEqual(snapshot.exams, raw ? exams : null);
    const saved = await f.device.load();
    assert.deepEqual(saved.exams, raw ? exams : null);
    assert.deepEqual(saved.accounts, raw ? [boundAccount] : []);
  }
});

test('首登遇到请求失败时保存已发出的成功结果，只停止该系统后续请求', async () => {
  const exams = { term: '2026-2027-1', rows: [] };
  for (const [code, label] of [
    ['HTTP_ERROR', '学校服务异常'],
    ['NETWORK', '网络连接失败'],
    ['TIMEOUT', '连接超时'],
  ]) {
    for (const system of ['lnt', 'jw']) {
      const f = fixture();
      const gate = deferred();
      const { read } = f.device;
      f.device.read = async action => {
        if (system === 'lnt' && action === 'rollcalls') throw { code };
        if (system === 'lnt' && ['todos', 'lntTerms'].includes(action) || system === 'jw' && action === 'jwSchedule') {
          f.calls.push(action);
          await gate.promise;
          return schoolData(action);
        }
        return read(action);
      };
      f.device.readExams = async () => {
        f.calls.push('exams');
        if (system === 'jw') throw { code };
        return exams;
      };
      const pending = f.learning.login(credentials);
      await tick();
      try {
        const issued = system === 'lnt' ? ['todos', 'lntTerms'] : ['jwTerms', 'jwWeek', 'jwSchedule', 'exams'];
        assert.ok(issued.every(action => f.calls.includes(action)));
        assert.equal(f.learning.getSnapshot().message, null);
      } finally {
        gate.resolve();
      }
      assert.equal(await pending, true);
      const { todosAt, coursesAt, scheduleAt, exams: savedExams, message } = f.learning.getSnapshot();
      assert.equal(message, label);
      assert.equal(todosAt, 2000);
      assert.equal(coursesAt, system === 'lnt' ? null : 2000);
      assert.equal(scheduleAt, 2000);
      assert.deepEqual(savedExams, system === 'jw' ? null : exams);
      const blocked = system === 'lnt' ? ['homework', 'courses', 'history'] : [];
      assert.ok(blocked.every(action => !f.calls.includes(action)));
    }
  }
});

test('首登响应格式异常时提示数据异常，教务仍保存可用数据', async () => {
  const f = fixture();
  const { read } = f.device;
  f.device.read = async action => action === 'todos' ? { todo_list: null } : read(action);
  assert.equal(await f.learning.login(credentials), true);
  const { message, todosAt, scheduleAt } = f.learning.getSnapshot();
  assert.equal(message, '学校数据异常');
  assert.equal(todosAt, null);
  assert.equal(scheduleAt, 2000);
  assert.ok(f.calls.includes('lntTerms'), 'the in-flight term read may complete');
  assert.ok(!f.calls.includes('courses'), 'format failure stops new course requests');
  assert.ok(!f.calls.includes('history'), 'format failure stops new history requests');
});

test('已有账号重新登录保存失败时保留原账号和学习数据', async () => {
  const f = fixture(previous);
  f.loginAs({ ...boundAccount, name: '新名字' });
  f.device.save = async () => { throw { code: 'CACHE_STORAGE' }; };
  assert.equal(await f.learning.login(credentials), false);
  const snapshot = f.learning.getSnapshot();
  assert.deepEqual(snapshot.account, boundAccount);
  assert.deepEqual(snapshot.accounts, [boundAccount]);
  assert.equal(snapshot.todosAt, 1000);
  assert.match(snapshot.message, /保存失败/);
});

test('畅课续登失败后教务仍能保存课表，完成刷新时给出提示', async () => {
  const f = fixture(previous);
  await f.learning.restore();
  await f.learning.setSettings({ refreshSchedule: true });
  const gate = deferred();
  f.device.read = async action => {
    if (action === 'todos') throw { system: 'lnt', code: 'AUTH_FAILED' };
    if (action === 'jwSchedule') await gate.promise;
    return schoolData(action);
  };
  const pending = f.learning.refresh();
  await tick();
  try {
    assert.equal(f.learning.getSnapshot().message, null);
  } finally { gate.resolve(); }
  assert.equal(await pending, false);
  const snapshot = f.learning.getSnapshot();
  assert.equal(snapshot.authenticated, true);
  assert.equal(snapshot.todosAt, 1000);
  assert.equal(snapshot.scheduleAt, 2000);
  assert.equal(snapshot.message, '统一认证失败');
  assert.equal((await f.device.load()).learning.scheduleAt, 2000);
});

test('畅课身份读取失败时仅已有账号可以继续教务，提示保留真实失败原因', async () => {
  for (const raw of [previous, null]) {
    const f = fixture(raw);
    const bind = f.device.bindSessions;
    f.device.bindSessions = async (input, sessions) => {
      if (sessions.lnt) throw { code: 'TIMEOUT', system: 'lnt' };
      return bind(input, sessions);
    };
    assert.equal(await f.learning.login(credentials), !!raw);
    const snapshot = f.learning.getSnapshot();
    assert.equal(snapshot.message, '连接超时');
    assert.equal(snapshot.scheduleAt, raw ? 2000 : null);
    assert.equal(snapshot.todosAt, raw ? 1000 : null);
    assert.equal(f.calls.includes('lntTerms'), false);
  }
});

test('考试刷新超时时提示连接超时并保留考试缓存', async () => {
  const f = fixture(previous);
  await f.learning.restore();
  f.device.readExams = async () => { throw { system: 'jw', code: 'TIMEOUT' }; };
  f.device.saveExams = async () => assert.fail('未取得考试数据');
  assert.equal(await f.learning.refreshExams(), false);
  assert.equal(f.learning.getSnapshot().examMessage, '连接超时');
});

test('the semester picker only lists terms from the account enrollment year and retains the current term', async () => {
  const termCodes = ['20231', '20243', '20241', '20251', '20261'];
  for (const [studentNumber, expected] of [
    ['12320240000001', ['20261', '20251', '20243', '20241']],
    ['12320260000001', ['20261']],
    ['12320270000001', ['20261']],
    ['001234', ['20261', '20251', '20243', '20241', '20231']],
  ]) {
    const f = fixture();
    f.loginAs({ ...boundAccount, studentNumber });
    assert.equal(await f.learning.login(credentials), true);
    const calls = [];
    f.device.read = async (action, params) => {
      calls.push([action, params]);
      assert.equal(action, 'jwTerms');
      return { code: '0', datas: { kfdxnxqcx: { rows: termCodes.map(code => ({ XNXQDM: code, XNXQDM_DISPLAY: code })) } } };
    };
    assert.equal(await f.learning.loadScheduleTerms(), true);
    assert.equal(await f.learning.loadScheduleTerms(), true);
    assert.deepEqual(f.learning.getSnapshot().scheduleTerms.map(term => term.jwTermCode), expected);
    assert.deepEqual(calls, [['jwTerms', undefined]]);
    if (!expected.includes('20231')) assert.equal(await f.learning.selectScheduleTerm('20231'), false);
  }
});

test('temporary terms are repeatable, stay through ordinary refresh, and never change saved daily data', async () => {
  const f = fixture();
  assert.equal(await f.learning.login(credentials), true);
  const { learning } = f;
  const current = learning.getSnapshot();
  const before = f.stored();
  const read = f.device.read;
  const calls = [];
  let revision = 0;
  f.device.read = async (action, params, owner) => {
    calls.push([action, params]);
    if (action === 'jwTerms') return { code: '0', datas: { kfdxnxqcx: { rows: [
      { XNXQDM: '20253', XNXQDM_DISPLAY: '2025-2026第3学期' }, ...terms.datas.kfdxnxqcx.rows,
      { XNXQDM: '20252', XNXQDM_DISPLAY: '2025-2026第2学期' },
    ] } } };
    if (params?.jwTermCode === '20253' || params?.jwTermCode === '20252') {
      assert.equal(owner.lntId, boundAccount.lntId);
      if (action === 'jwWeek') return { success: true, currentZc: '1', zcList: [{ ZC: '1' }, { ZC: '2' }] };
      assert.equal(action, 'jwSchedule');
      return { success: true, pkjgList: [{ ...scheduleRow, KCMC: `旧课${++revision}`, ZCMC: '1-2周' }] };
    }
    return read(action, params, owner);
  };
  assert.equal(await learning.loadScheduleTerms(), true);
  assert.equal(await learning.loadScheduleTerms(), true);
  assert.deepEqual(learning.getSnapshot().scheduleTerms.map(term => term.jwTermCode), ['20261', '20253', '20252']);
  assert.equal(await learning.selectScheduleTerm('20253'), true);
  assert.equal(await learning.selectScheduleTerm('20253'), true);
  assert.deepEqual(calls, [['jwTerms', undefined], ['jwWeek', { jwTermCode: '20253' }], ['jwSchedule', { jwTermCode: '20253' }], ['jwWeek', { jwTermCode: '20253' }], ['jwSchedule', { jwTermCode: '20253' }]]);
  assert.equal(learning.getSnapshot().temporarySchedule.rows[0].KCMC, '旧课2');
  assert.equal(learning.getSnapshot().schedule, current.schedule);
  assert.equal(learning.getSnapshot().exams, current.exams);
  assert.equal(learning.getSnapshot().history, current.history);
  assert.equal(f.stored(), before);
  calls.length = 0;
  assert.equal(await learning.refresh(), true);
  assert.ok(!calls.some(([action]) => action.startsWith('jw')));
  assert.equal(learning.getSnapshot().temporarySchedule.jwTermCode, '20253');
  assert.deepEqual(JSON.parse(f.stored()).schedule, current.schedule);
  await learning.setSettings({ refreshSchedule: true });
  calls.length = 0;
  assert.equal(await learning.refresh(), true);
  assert.ok(calls.some(([action, params]) => action === 'jwSchedule' && params.jwTermCode === '20261'));
  assert.equal(learning.getSnapshot().temporarySchedule.jwTermCode, '20253');
  assert.equal(JSON.parse(f.stored()).temporarySchedule, undefined);
  const restored = fixture(f.stored());
  await restored.learning.restore();
  assert.equal(restored.learning.getSnapshot().temporarySchedule, null);
  assert.equal(restored.learning.getSnapshot().scheduleTerms, null);
  calls.length = 0;
  assert.equal(await learning.selectScheduleTerm('20261'), true);
  assert.equal(learning.getSnapshot().temporarySchedule, null);
  assert.deepEqual(calls, []);
  await learning.selectScheduleTerm('20252');
  assert.equal(learning.getSnapshot().temporarySchedule.jwTermCode, '20252');
  learning.returnToCurrentSchedule();
  assert.equal(learning.getSnapshot().temporarySchedule, null);
  assert.deepEqual(calls, [['jwWeek', { jwTermCode: '20252' }], ['jwSchedule', { jwTermCode: '20252' }]]);
});

test('a cancelled temporary request cannot restore an old account or a discarded term', async () => {
  const f = fixture(), { learning } = f;
  const other = { lntId: 43, studentNumber: '001235', name: '另一同学' };
  assert.equal(await learning.login(credentials), true);
  f.loginAs(other);
  assert.equal(await learning.login(credentials), true);
  const read = f.device.read;
  let gate, started;
  f.device.read = async (action, params, owner) => {
    if (action === 'jwTerms') return { code: '0', datas: { kfdxnxqcx: { rows: [
      { XNXQDM: '20253', XNXQDM_DISPLAY: '2025-2026第3学期' }, ...terms.datas.kfdxnxqcx.rows,
    ] } } };
    if (params?.jwTermCode === '20253') {
      if (action === 'jwWeek') return { success: true, currentZc: '1', zcList: [{ ZC: '1' }] };
      if (gate) { started.resolve(); await gate.promise; }
      return { success: true, pkjgList: [{ ...scheduleRow, KCMC: `旧课${owner.lntId}` }] };
    }
    return read(action, params, owner);
  };
  await learning.loadScheduleTerms();
  assert.equal(await learning.selectScheduleTerm('20253'), true);
  assert.equal(learning.getSnapshot().temporarySchedule.rows[0].KCMC, '旧课43');
  for (const endBrowse of [() => learning.returnToCurrentSchedule(), () => learning.selectAccount(42)]) {
    gate = deferred(); started = deferred();
    const pending = learning.selectScheduleTerm('20253');
    await started.promise;
    await endBrowse();
    gate.resolve();
    assert.equal(await pending, false);
    assert.equal(learning.getSnapshot().temporarySchedule, null);
    assert.equal(learning.getSnapshot().scheduleTermLoading, false);
  }
  assert.equal(learning.getSnapshot().account.lntId, 42);
  assert.equal(learning.getSnapshot().scheduleTerms, null);
  await learning.refresh();
  gate = null;
  await learning.loadScheduleTerms();
  assert.equal(await learning.selectScheduleTerm('20253'), true);
  assert.equal(learning.getSnapshot().temporarySchedule.rows[0].KCMC, '旧课42');
  assert.equal(await learning.logout([42]), true);
  assert.equal(learning.getSnapshot().account.lntId, 43);
  assert.equal(learning.getSnapshot().temporarySchedule, null);
  assert.equal(learning.getSnapshot().scheduleTerms, null);
});

test('term list reports IDS and missing JW session failures and can retry', async () => {
  const f = fixture(previous);
  await f.learning.restore();
  const read = f.device.read;
  for (const [error, message] of [
    [{ code: 'AUTH_FAILED', system: 'jw', officialMessage: '您提供的用户名或者密码有误' }, '您提供的用户名或者密码有误'],
    [{ code: 'AUTH_REQUIRED', system: 'jw', missingSession: true }, '教务未登录，请重新添加同一账号'],
  ]) {
    f.device.read = async () => { throw error; };
    await assert.rejects(f.learning.loadScheduleTerms(), { message });
    assert.equal(f.learning.getSnapshot().scheduleTerms, null);
  }
  f.device.read = read;
  assert.equal(await f.learning.loadScheduleTerms(), true);
});

test('switching accounts cancels an in-flight term list before selecting the next session', async () => {
  const f = fixture(), { learning } = f;
  await learning.login(credentials);
  f.loginAs({ ...boundAccount, lntId: 43 });
  await learning.login(credentials);
  const gate = deferred(), started = deferred();
  let signal;
  f.device.read = async (action, params, owner, _signal, operation) => {
    assert.equal(action, 'jwTerms');
    assert.equal(owner.lntId, 43);
    signal = operation?.signal;
    started.resolve();
    await gate.promise;
    return terms;
  };
  const reading = learning.loadScheduleTerms();
  await started.promise;
  const select = f.device.select;
  f.device.select = async id => {
    assert.equal(signal?.aborted, true);
    return select(id);
  };
  const switched = await learning.selectAccount(42);
  gate.resolve();
  assert.equal(await reading, false);
  assert.equal(switched, true);
  assert.equal(learning.getSnapshot().scheduleTerms, null);
});

test('a direct number submission shares the original successful payload once even if sharing fails', async t => {
  const f = await attendanceFixture(), gate = deferred();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, method: options.method, body: JSON.parse(options.body) });
    throw Error('sharing unavailable');
  });
  await f.learning.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true });
  const answer = f.device.answerNumber;
  f.device.answerNumber = async (...args) => { await gate.promise; return answer(...args); };
  const first = f.learning.submitNumber('81', '0206');
  f.learning.attendanceDismissed({ openIds: [] });
  const second = f.learning.submitNumber('81', '1234');
  assert.equal(second, first);
  gate.resolve();
  assert.equal((await first).result, 'success');
  assert.equal((await second).result, 'success');
  assert.deepEqual(f.answers, [{ id: '81', code: '0206' }]);
  assert.deepEqual(calls, [{
    url: 'https://cf.kpoier.com/attendances/81',
    method: 'POST', body: { courseName: '学校活动名称', code: '0206', attendanceStartAt: '1970-01-01T00:00:02.000Z' },
  }]);
  assert.equal(f.learning.getSnapshot().attendance['81'], 'success');
});
