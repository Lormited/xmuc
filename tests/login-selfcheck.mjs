import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jsx, jsxs } from 'react/jsx-runtime';
import { createLearning, defaultSettings } from '../src/learning.ts';
import { findElement } from './react-tree.mjs';
import { loadInCurrentRealm } from './test-module.mjs';

const signedOut = { account: null, selected: null, learning: null, accounts: [], settings: defaultSettings() };
const signedOutDevice = {
  load: async () => signedOut,
  readExams: async () => assert.fail('No exam load without a 教务 calendar'),
  saveExams: async () => assert.fail('No exam save without an authenticated account'),
};

function page(path, learning) {
  const routes = [];
  let preventRemove;
  const hooks = [];
  let cursor;
  const router = {
    push: href => routes.push({ method: 'push', href }),
    replace: href => routes.push({ method: 'replace', href }),
    dismissTo: href => routes.push({ method: 'dismissTo', href }),
  };
  const context = { useLearning: () => ({ ...learning, data: learning.getSnapshot() }) };
  const dependencies = {
    react: {
      useState(initial) {
        const index = cursor++;
        if (!(index in hooks)) hooks[index] = initial;
        return [hooks[index], next => { hooks[index] = next; }];
      },
      useMemo: fn => fn(), useEffect() {},
    },
    'react/jsx-runtime': { jsx, jsxs },
    'react-native': { Platform: { OS: 'android' }, StyleSheet: { create: styles => styles }, Keyboard: { dismiss() {} }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    'expo-router': {
      router, useLocalSearchParams: () => ({}), useNavigation: () => ({ isFocused: () => true }),
      usePreventRemove(value) {
        preventRemove = value;
        return () => { preventRemove = false; };
      },
    },
    '@/learning-context': context, './learning-context': context,
  };
  const load = file => loadInCurrentRealm(file, name => dependencies[name] ?? {});
  const ui = dependencies['@/ui'] = load('../src/ui.tsx');
  const Page = load(path).default;
  function render() {
    cursor = 0;
    return Page();
  }
  const button = label => findElement(render(), node => node.props.label === label)?.props;
  const input = label => findElement(render(), node => node.type === 'TextInput' && node.props.accessibilityLabel === label)?.props;
  const visible = text => !!findElement(render(), node => node.props.children === text && node.props.style?.opacity !== 0);
  return { routes, render, button, input, visible, ui, blocksBack: () => { render(); return preventRemove; } };
}

test('新增账号打开独立登录页并保留切换账号页作为返回目标', async () => {
  const learning = createLearning(signedOutDevice);
  await learning.restore();
  const accounts = page('../app/accounts.tsx', learning);
  await accounts.button('新增账号').onPress();
  assert.deepEqual(accounts.routes, [{ method: 'push', href: '/login' }]);
});

test('未登录的学习数据入口打开同一登录页', async () => {
  const learning = createLearning(signedOutDevice);
  await learning.restore();
  const app = page('../app/login.tsx', learning);
  const gate = app.ui.ResourceBlock({ resource: 'lnt', emptyTitle: '暂无作业' });
  const login = findElement(gate.type(gate.props), node => node.props.label === '学校统一登录');
  login.props.onPress();
  assert.deepEqual(app.routes, [{ method: 'push', href: '/login' }]);
  assert.equal(learning.getSnapshot().loggingIn, false);
});

async function loginPage(device) {
  const learning = createLearning({ ...signedOutDevice, ...device });
  await learning.restore();
  return { ...page('../app/login.tsx', learning), learning };
}

test('学号和密码都填好才能登录，认证未完成后可更正输入并重试', async () => {
  const submitted = [];
  const app = await loginPage({
    async openSession(system, credentials) {
      submitted.push([system, credentials]);
      throw { code: 'AUTH_FAILED', system };
    },
  });
  assert.ok(app.input('密码')?.secureTextEntry);
  assert.ok(app.button('登录').disabled);
  app.input('学号').onChangeText(' 001234 ');
  assert.ok(app.button('登录').disabled);
  app.input('密码').onChangeText(' fixture ');
  await app.button('登录').onPress();
  assert.deepEqual(submitted, [['lnt', { username: '001234', password: ' fixture ' }]]);
  assert.equal(app.learning.getSnapshot().message, '统一认证失败');
  assert.equal(app.visible('统一认证失败'), false);
  assert.deepEqual(app.routes, []);
  app.input('密码').onChangeText('corrected');
  assert.ok(!app.visible('统一认证失败'));
  await app.button('登录').onPress();
  assert.equal(submitted.at(-1)[1].password, 'corrected');
});

function submit(app) {
  app.input('学号').onChangeText('001234');
  app.input('密码').onChangeText('fixture');
  return app.button('登录').onPress();
}

test('登录时锁定表单并依次展示两套登录、数据读取和保存进度', async () => {
  const app = await loginPage({
    openSession: async system => ({ system }),
    bindSessions: async () => ({ learning: null, accounts: [], settings: defaultSettings(), account: { lntId: 42, name: '测试同学', studentNumber: '001234' } }),
    read: async action => {
      if (action.startsWith('jw')) throw { code: 'NETWORK', system: 'jw' };
      return {
        lntTerms: { semesters: [{ id: 9, name: '秋季', is_active: true }] },
        courses: { courses: [] }, todos: { todo_list: [] }, rollcalls: { rollcalls: [] },
      }[action];
    },
    save: async () => {},
    discardLogin: async () => signedOut,
  });
  const stages = ['正在登录畅课', '正在登录教务', '正在读取畅课数据', '正在读取教务数据', '正在保存学习数据'];
  const seen = new Set();
  app.learning.subscribe(() => {
    for (const stage of stages) if (app.visible(stage)) seen.add(stage);
  });
  const pending = submit(app);
  assert.equal(app.input('密码').editable, false);
  assert.ok(app.button('登录').busy);
  assert.equal(app.blocksBack(), true);
  await pending;
  assert.equal(app.blocksBack(), false);
  assert.deepEqual([...seen], stages);
  assert.ok(app.visible('登录成功'));
  assert.deepEqual(app.routes, [{ method: 'dismissTo', href: '/' }]);
  assert.equal(app.learning.getSnapshot().message, '网络连接失败');
});

test('登录断网后留在登录页，表单内不显示报错文字', async () => {
  const app = await loginPage({
    async openSession(system) {
      throw { code: system === 'lnt' ? 'NETWORK' : 'HTTP_ERROR', system };
    },
  });
  await submit(app);
  assert.equal(app.learning.getSnapshot().message, '网络连接失败');
  assert.equal(app.visible('网络连接失败'), false);
  assert.deepEqual(app.routes, []);
  assert.equal(app.input('密码').editable, true);
  assert.equal(app.button('登录').busy, false);
});

test('无效响应和请求超时各自显示原因', async () => {
  for (const [code, message] of [['INVALID_RESPONSE', '学校数据异常'], ['TIMEOUT', '连接超时']]) {
    const app = await loginPage({ async openSession() { throw Error(code); } });
    await submit(app);
    assert.equal(app.learning.getSnapshot().message, message);
    assert.equal(app.visible(message), false);
  }
});
