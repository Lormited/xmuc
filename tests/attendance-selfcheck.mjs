import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mock, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';
import { ES2022, transpileSource } from './test-module.mjs';
import { findElement } from './react-tree.mjs';
import * as demo from '../src/demo.ts';
import * as data from '../src/learning-model.ts';
import * as schedule from '../src/schedule.ts';
import * as styleOptions from '../src/style-options.ts';
import { createLearning, defaultSettings, todayAttendanceStatuses, todoView } from '../src/learning.ts';

const require = createRequire(import.meta.url);
const source = transpileSource('../app/attendance.tsx', ES2022);
const layoutSource = transpileSource('../app/_layout.tsx', ES2022);

const locationEpoch = Date.UTC(2026, 11, 17);
let sharedUploads;
mock.method(globalThis, 'fetch', async (url, options) => {
  assert.equal(new URL(url).origin, 'https://cf.kpoier.com');
  assert.equal(options.method, 'POST');
  sharedUploads.push({ id: new URL(url).pathname.split('/').at(-1), ...JSON.parse(options.body) });
  return new Response(null, { status: 204 });
});

const providerSource = transpileSource('../src/learning-context.tsx', ES2022);
const bridgeSource = transpileSource('../src/notification-bridge.tsx', ES2022);

// Execute the installed router's native callbacks and screen-listener selection.
const routerBuild = new URL('../node_modules/expo-router/build/', import.meta.url);
const builderFile = ts.createSourceFile('useNavigationBuilder.js', readFileSync(new URL('react-navigation/core/useNavigationBuilder.js', routerBuild), 'utf8'), ts.ScriptTarget.Latest, true);
let routeListenerSource;
function findRouteListener(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(builderFile) === 'emitter') routeListenerSource = node.initializer.arguments[0].getText(builderFile);
  ts.forEachChild(node, findRouteListener);
}
findRouteListener(builderFile);
assert.ok(routeListenerSource);
const nativeStack = {};
runInNewContext(readFileSync(new URL('react-navigation/native-stack/views/NativeStackView.native.js', routerBuild), 'utf8'), {
  exports: nativeStack, require(name) {
    if (name === 'react') return { ...React, use: () => null };
    if (name === 'react-native') return { Platform: { OS: 'android' }, StyleSheet: { create: value => value } };
    if (name === 'react-native-screens') return { ScreenStack: 'NativeScreenStack' };
    if (name === '../../native') return { useTheme: () => ({ colors: {} }) };
    if (name === '../../elements') return { SafeAreaProviderCompat: 'SafeAreaProvider' };
    if (name === '../utils/useDismissedRouteError') return { useDismissedRouteError: () => ({ setNextDismissedKey() {} }) };
    if (name === '../utils/useInvalidPreventRemoveError') return { useInvalidPreventRemoveError() {} };
    if (name === '../utils/getModalRoutesKeys') return require(fileURLToPath(new URL('react-navigation/native-stack/utils/getModalRoutesKeys.js', routerBuild)));
    if (name === 'react/jsx-runtime') return require(name);
    return {};
  },
});

// Drive the real screen callbacks; native dismissal is represented separately from requesting back.
function screen(learning, params, { location = {}, platform = 'android', parent, queryReply = async () => '0000' } = {}) {
  const stackState = parent?.stackState ?? { routes: [{ key: 'tabs-1', name: '(tabs)' }], index: 0 };
  let route, nativeScene;
  const queries = [], uploads = [], toasts = [];
  sharedUploads = uploads;
  let settingsRequests = 0;
  const systemToast = { showSystemToast: message => toasts.push(message) };
  const screenHooks = [], providerHooks = [];
  let hooks = screenHooks, context;
  const timers = new Map();
  const navigationListeners = new Map();
  let cursor = 0, sequence = 0, now = 0, backRequests = 0, pulses = 0, tree, focused = true;
  const clock = {
    setTimeout: (callback, delay) => { const timer = ++sequence; timers.set(timer, { callback, due: now + delay }); return timer; },
    clearTimeout: timer => timers.delete(timer),
  };
  let effects = [];
  const navigation = { isFocused: () => focused, addListener: (name, listener) => { navigationListeners.set(name, listener); return () => navigationListeners.delete(name); } };
  function memo(factory, deps) {
    const slot = hooks[cursor++] ??= {};
    if (!slot.deps || deps.some((value, i) => !Object.is(value, slot.deps[i]))) {
      slot.value = factory(); slot.deps = deps;
    }
    return slot.value;
  }
  const react = {
    ...React,
    useState(value) {
      const slot = hooks[cursor++] ??= { value: typeof value === 'function' ? value() : value };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useMemo: memo,
    useCallback: (callback, deps) => memo(() => callback, deps),
    useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
    useRef(value) { return hooks[cursor++] ??= { current: value }; },
    useEffect(effect, deps) {
      const slot = hooks[cursor++] ??= {};
      if (!slot.deps || deps.some((value, i) => !Object.is(value, slot.deps[i]))) {
        effects.push(() => { slot.cleanup?.(); slot.cleanup = effect(); slot.deps = deps; });
      }
    },
  };
  const provider = {};
  runInNewContext(providerSource, {
    exports: provider, ...clock, require(name) {
      if (name === 'react') return react;
      if (name === 'react-native') return { AppState: { addEventListener: () => ({ remove() {} }) }, Platform: { OS: 'android' }, AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() { } }) } };
      if (name === './learning-model') return data;
      if (name === './system-toast') return systemToast;
      if (name === './demo') return demo;
      if (name === './schedule') return schedule;
      if (name === './learning') return { todoView };
      if (name === './school-reminder-device') return { schoolLearning: learning, schoolRemindersAvailable: false, syncClassReminders: async () => true, syncExamReminders: async () => true };
      if (name === './exam-notifications') return { syncExamReminders: async () => true };
      return require(name);
    }
  });
  const exports = {};
  const goBack = () => { focused = false; navigationListeners.get('blur')?.(); backRequests++; };
  runInNewContext(source, {
    exports,
    ...clock,
    Date: class extends Date { static now() { return locationEpoch + now; } },
    require(name) {
      if (name === 'react') return react;
      if (name === 'react-native') return { Keyboard: { dismiss() { } }, Platform: { OS: platform }, ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: value => value },
        Linking: { openSettings: async () => { settingsRequests++; await location.openSettings?.(); } },
      };
      if (name === 'expo-router') return { useLocalSearchParams: () => route.params, useNavigation: () => navigation, useIsFocused: () => focused };
      if (name === 'expo-location') return { Accuracy: { High: 4 }, ...location };
      if (name === 'expo-location/next') {
        assert.equal(platform, 'android', 'only Android loads the system-location module');
        return {
          Location: { setLocationProvider() {}, ...location },
          LocationProfile: { OTHER_NAVIGATION: 'otherNavigation' },
          LocationProvider: { Android: () => 'Android' },
        };
      }
      if (name === 'react-native-safe-area-context') return { useSafeAreaInsets: () => ({ bottom: 0 }) };
      if (name === '@/learning-context') return { useLearning: () => context };
      if (name === '@/learning-model') return data;
      if (name === '@/system-toast') return systemToast;
      if (name === '@/attendance-code') return {
        attendanceCodeQueryErrorText: error => error?.httpStatus === 404 ? '没有找到对应的测试记录' : '签到码服务异常，请稍后重试',
        queryAttendanceCodeTest: async queryId => { queries.push(queryId); return queryReply(queryId); },
      };
      if (name === '@/ui') return { Button: 'Button', Icon: 'Icon', Note: 'Note', SchoolLoginNotice: 'SchoolLoginNotice', SheetFrame: 'SheetFrame', Tap: 'Tap', c: {}, s: {}, goBack };
      if (name === '@/status-motion') return { AttendanceMark: 'AttendanceMark' };
      if (name === '@/qr-attendance') return { QrAttendance: 'QrAttendance' };
      if (name === '@/haptics') return { lightFeedback: () => pulses++ };
      return require(name);
    },
  });
  // Render the actual debug settings and home routes with the same provider as the sheet.
  const pageHooks = new Map();
  const navigationLog = [];
  function page(path) {
    const pageExports = {};
    const code = transpileSource(path);
    const push = route => {
      navigationLog.push(route);
      if (route === '/') {
        stackState.routes.splice(1);
        stackState.index = 0;
        unmount();
      }
      if (route.pathname === '/attendance') pushAttendance(route.params);
    };
    const dependencies = {
      react, 'react/jsx-runtime': require('react/jsx-runtime'),
      'expo-router': { router: { push, dismissTo: push } },
      'react-native': { Text: 'Text', View: 'View', Switch: 'Switch', TextInput: 'TextInput', useWindowDimensions: () => ({ width: 400 }) },
      '@/learning-context': { useLearning: () => context }, '@/learning-model': data, '@/learning': { todayAttendanceStatuses },
      '@/style-options': styleOptions, '@/schedule': schedule,
      '@/haptics': { lightFeedback: () => pulses++, withLightFeedback: action => action }, '@/version-update-view': { VersionUpdateDebugRow: 'VersionUpdateDebugRow' },
      '@/test-reminders': {}, '@/system-toast': systemToast, '@/today-course-card': { TodayCourseCard: 'TodayCourseCard' },
      '@/ui': new Proxy({ s: {}, c: {}, settingSwitchColors: {} }, { get: (target, key) => target[key] ?? key }),
    };
    runInNewContext(code, { exports: pageExports, require: name => dependencies[name] });
    if (!pageHooks.has(path)) pageHooks.set(path, []);
    hooks = pageHooks.get(path); cursor = 0; effects = [];
    const pageTree = pageExports.default();
    for (const effect of effects) effect();
    return predicate => find(predicate, pageTree);
  }
  const renderProvider = parent?.renderProvider ?? (() => {
    hooks = providerHooks; cursor = 0; effects = [];
    context = provider.LearningProvider({ children: null }).props.value;
    for (const effect of effects) effect();
    return context;
  });
  function render() {
    context = renderProvider();
    if (!stackState.routes.includes(route)) return;
    hooks = screenHooks; cursor = 0; effects = []; tree = exports.default();
    for (const effect of effects) effect();
  }
  const find = (predicate, node = tree) => findElement(node, predicate);
  const layout = {};
  const Stack = Object.assign(() => null, { Screen: 'StackScreen', Protected: 'Protected' });
  runInNewContext(layoutSource + '\nexports.navigation = Navigation;', {
    exports: layout, require(name) {
      if (name === 'react') return react;
      if (name === 'react-native') return { Platform: { OS: 'android' }, View: 'View' };
      if (name === 'expo-router') return { Stack, useNavigationContainerRef: () => ({ getRootState: () => stackState }) };
      if (name === '@/learning-context') return { useLearning: () => context ?? { reducedMotion: false } };
      if (name === '@/style-options') return styleOptions;
      if (name === '@/notification-bridge') return { NotificationBridge: () => null };
      if (name === '@/version-update-view') return { VersionUpdateProvider: ({ children }) => children };
      if (name === 'expo-splash-screen') return { preventAutoHideAsync() {} };
      if (name === 'expo-font' || name === 'expo-status-bar' || name === '@expo/vector-icons/Ionicons' || name === 'react-native-safe-area-context' || name === 'react-native-gesture-handler') return {};
      return require(name);
    }
  });
  const layoutTree = layout.navigation();
  const attendanceProps = find(node => node.props?.name === 'attendance', layoutTree).props;
  for (const name of ['attendance', 'accounts', 'conflicts', 'schedule-terms', 'version-update', 'exam-reminder-settings', 'homework-limit', 'simulation-settings', ...Object.keys(styleOptions.styleSheets)]) {
    const options = find(node => node.props?.name === name, layoutTree).props.options;
    assert.equal(options.presentation, 'transparentModal', name);
    assert.equal(options.gestureEnabled, false, name);
    assert.equal(options.animation, 'fade', name);
  }
  function stack() {
    const descriptors = Object.fromEntries(stackState.routes.map(item => [item.key, { navigation, options: item.name === 'attendance' ? attendanceProps.options : {} }]));
    const emit = runInNewContext('(' + routeListenerSource + ')', { state: stackState, screens: { attendance: { props: attendanceProps } }, descriptors, screenListeners: undefined });
    return nativeStack.NativeStackView({ state: stackState, descriptors, emit, pop, isPreloaded: () => false, isRemovalPrevented: () => false,
      unstable_nativeProps: find(node => node.type === Stack, layout.navigation()).props.unstable_nativeProps });
  }
  function pushAttendance(params) {
    focused = true;
    route = { key: 'attendance-' + stackState.routes.length, name: 'attendance', params };
    stackState.index = stackState.routes.push(route) - 1;
    nativeScene = stack().props.children.props.children.at(-1).props;
  }
  function unmount() {
    for (const slot of screenHooks) slot.cleanup?.();
    screenHooks.length = 0;
  }
  function pop(count, key) {
    assert.equal(count, 1);
    assert.equal(stackState.routes.at(-1).key, key);
    stackState.routes.pop();
    stackState.index = stackState.routes.length - 1;
    unmount();
  }
  function dismiss() { pop(1, route.key); }
  function transitionEnd(closing) {
    if (closing) nativeScene.onDisappear(); else nativeScene.onAppear();
    stack().props.children.props.onFinishTransitioning?.();
    render();
  }
  pushAttendance(params);
  render();
  return {
    stackState, renderProvider,
    blocked(name) {
      return !!find(node => node.type === Stack.Protected && !node.props.guard &&
        find(screen => screen.props?.name === name, node), layout.navigation());
    },
    get state() { return context.data; },
    get context() { return context; },
    rerender: render,
    page, navigationLog, toasts,
    get settingsRequests() { return settingsRequests; },
    async flush() { await new Promise(resolve => setImmediate(resolve)); render(); },
    find,
    get backRequests() { return backRequests; },
    get pulses() { return pulses; },
    get timerCount() { return timers.size; },
    queries, uploads,
    enter(value) { find(node => node.type === 'TextInput').props.onChangeText(value); render(); },
    close() { find(node => node.props?.label === '关闭签到').props.onPress(); },
    reopen() { focused = true; pushAttendance(params); render(); },
    blur() { focused = false; navigationListeners.get('blur')?.(); render(); },
    focus() { focused = true; navigationListeners.get('focus')?.(); render(); },
    transitionEnd,
    nativeDismiss(gesture = false) {
      if (gesture) nativeScene.onDismissed({ nativeEvent: { dismissCount: 1 } });
      else dismiss();
      transitionEnd(true);
    },
    advance(ms) {
      const end = now + ms;
      for (; ;) {
        const next = [...timers].filter(([, timer]) => timer.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        now = next[1].due; timers.delete(next[0]); next[1].callback(); render();
      }
      now = end;
    },
    dismiss,
  };
}

test('local number receipt leaves school history, cards and worker untouched', async () => {
  const { app, answers } = await realScreen();
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
  const sheet = () => app.page('../app/simulation-settings.tsx');
  sheet()(node => node.props?.accessibilityLabel === '模拟签到码').props.onChangeText('02');
  assert.equal(sheet()(node => node.props?.label === '发起模拟签到').props.disabled, true);
  sheet()(node => node.props?.accessibilityLabel === '模拟签到码').props.onChangeText('0206');
  sheet()(node => node.props?.label === '发起模拟签到').props.onPress();
  assert.equal(app.navigationLog.at(-1), '/'); app.rerender();
  const home = app.page('../app/(tabs)/index.tsx');
  assert.ok(home(node => node.props?.label === '学校返回的活动名称，数字签到，去签到'));
  home(node => node.props?.label === '同课另一个活动，数字签到，去签到').props.onPress();
  assert.deepEqual({ ...app.navigationLog.at(-1).params }, { id: '82' });
  home(node => node.props?.label === '模拟签到，数字签到，去签到').props.onPress();
  assert.equal(app.navigationLog.at(-1).pathname, '/attendance');
  assert.deepEqual({ ...app.navigationLog.at(-1).params }, { simulationId: app.context.simulations[0].id });
  app.rerender();
  assert.ok(app.find(node => node.props?.label === '查询签到码'));
  app.enter('9999'); await app.flush();
  assert.equal(app.toasts.at(-1), '签到码不正确');
  app.find(node => node.props?.label === '重新签到').props.onPress(); app.rerender();
  app.enter('0206'); await app.flush();
  assert.ok(app.find(node => node.props?.children === '签到成功（模拟）'));
  assert.equal(app.page('../app/(tabs)/index.tsx')(node => node.props?.label === '模拟签到，数字签到，去签到'), undefined);
  assert.deepEqual(answers, []); assert.deepEqual(app.queries, []);
  assert.equal(app.state.history.length, 0); assert.equal(app.state.rollcalls.length, 2);
});

test('debug QR and location simulate permission, receipt and ending on the current home page', async () => {
  for (const [method, receipt] of [['qr', 'ended'], ['qr', 'success'], ['radar', 'ended'], ['radar', 'success'], ['radar', 'failed']]) {
    const { app, answers } = await realScreen();
    const lab = () => app.page('../app/lab.tsx');
    const sheet = () => app.page('../app/simulation-settings.tsx');
    const home = () => app.page('../app/(tabs)/index.tsx');
    const button = label => node => node.props?.label === label;
    assert.equal(sheet()(button('发起模拟签到')), undefined);
    await app.context.setSettings({ developerModeUnlocked: true, developerMode: true }); app.rerender();
    lab()(node => node.props?.title === '发起模拟签到').props.onPress();
    assert.equal(app.navigationLog.at(-1), '/simulation-settings');
    sheet()(node => node.props?.title === (method === 'qr' ? '二维码' : '雷达')).props.onPress();
    assert.equal(sheet()(node => node.props?.accessibilityLabel === '模拟签到码'), undefined);
    sheet()(node => node.props?.title === { ended: '签到已结束', success: '签到成功', failed: '签到失败' }[receipt]).props.onPress();
    sheet()(button('发起模拟签到')).props.onPress(); app.rerender();
    const card = button('模拟签到，' + data.methodLabel[method] + '，去签到');
    home()(card).props.onPress(); app.rerender();
    app.find(button('暂不允许')).props.onPress(); app.rerender();
    app.find(button('重新允许（模拟）')).props.onPress(); app.rerender();
    app.find(button(method === 'qr' ? '读取模拟二维码' : '确认模拟位置')).props.onPress(); app.rerender();
    if (receipt === 'failed') {
      assert.equal(app.toasts.at(-1), '签到失败');
      assert.ok(home()(card));
      app.close(); app.nativeDismiss();
      assert.ok(home()(card), 'a failed activity remains available after closing');
    } else {
      assert.ok(app.find(node => node.props?.children === (receipt === 'ended' ? '签到已结束' : '签到成功（模拟）')));
      const panel = app.find(node => node.props?.accessibilityViewIsModal);
      assert.equal(panel.props.style.at(-1).height, 408, method + ' ' + receipt);
    }
    assert.equal(!!home()(card), receipt === 'failed');
    assert.equal(app.state.history.length, 0); assert.equal(app.state.rollcalls.length, 2);
    assert.deepEqual(answers, []); assert.deepEqual(app.queries, []);
    sheet()(button('发起模拟签到')).props.onPress(); app.rerender();
    await app.context.setSettings({ developerMode: false }); app.rerender();
    assert.equal(home()(card), undefined);
    await app.context.setSettings({ developerMode: true }); app.rerender();
    assert.equal(home()(card), undefined);
  }
});

test('three local activities settle independently and local queries preserve leading zero without network', async () => {
  const { app, answers, device } = await realScreen();
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
  const sheet = () => app.page('../app/simulation-settings.tsx');
  const home = () => app.page('../app/(tabs)/index.tsx');
  const button = label => node => node.props?.label === label;
  const field = () => app.find(node => node.type === 'TextInput');
  function start(method, outcome, code) {
    sheet()(node => node.props?.title === method).props.onPress();
    sheet()(node => node.props?.title === outcome).props.onPress();
    if (code) sheet()(node => node.props?.accessibilityLabel === '模拟签到码').props.onChangeText(code);
    sheet()(button('发起模拟签到')).props.onPress(); app.rerender();
    assert.equal(app.navigationLog.at(-1), '/');
  }
  function card(method, index = 0) {
    return home()(node => button('模拟签到，' + method + '，去签到')(node) && index-- === 0);
  }
  function open(method, index) {
    assert.ok(card(method, index));
    card(method, index).props.onPress(); app.rerender();
    return app.navigationLog.at(-1).params.simulationId;
  }
  function close() { app.close(); app.nativeDismiss(); }
  const schoolReads = [];
  const read = device.read;
  device.read = (...args) => { schoolReads.push(args[0]); return read(...args); };

  start('四位数字码', '签到成功', '0206');
  start('四位数字码', '签到已结束', '0049');
  start('雷达', '签到成功');
  const first = open('数字签到', 0);
  app.enter('02'); close();
  const second = open('数字签到', 1);
  assert.notEqual(second, first);
  app.find(button('查询签到码')).props.onPress();
  app.advance(120); assert.equal(field().props.value, '0');
  app.advance(120); assert.equal(field().props.value, '00');
  close();
  app.advance(1000);
  assert.ok(card('数字签到', 1), 'closing during query retains the activity');
  open('雷达签到', 0);
  app.find(button('允许定位（模拟）')).props.onPress(); app.rerender();
  app.find(button('确认模拟位置')).props.onPress(); app.rerender();
  assert.ok(app.find(node => node.props?.children === '签到成功（模拟）'));
  close();
  assert.equal(card('雷达签到'), undefined);
  assert.equal(open('数字签到', 1), second);
  assert.equal(field().props.value, '');
  app.find(button('查询签到码')).props.onPress();
  for (const value of ['0', '00', '004', '0049']) {
    app.advance(120); assert.equal(field().props.value, value);
  }
  app.advance(160);
  assert.ok(app.find(node => node.props?.children === '签到已结束'));
  close();
  assert.equal(card('数字签到', 1), undefined);
  assert.equal(open('数字签到', 0), first);
  await app.context.setSettings({ attendanceCodeQuery: false }); app.rerender();
  assert.equal(app.find(button('查询签到码')), undefined);
  app.enter('0049');
  assert.equal(app.toasts.at(-1), '签到码不正确');
  app.find(button('重新签到')).props.onPress(); app.rerender();
  app.enter('0206');
  assert.ok(app.find(node => node.props?.children === '签到成功（模拟）'));
  close();
  assert.equal(card('数字签到'), undefined);
  assert.ok(home()(button('学校返回的活动名称，数字签到，去签到')));
  assert.equal(app.state.rollcalls.length, 2);
  assert.equal(app.state.history.length, 0);
  assert.deepEqual(answers, []);
  assert.deepEqual(schoolReads, []);
  assert.deepEqual(app.queries, []);
  assert.deepEqual(app.uploads, []);
});

test('disabling developer mode during a simulated query cancels its receipt', async () => {
  const { app, answers } = await realScreen();
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
  const sheet = () => app.page('../app/simulation-settings.tsx');
  const home = () => app.page('../app/(tabs)/index.tsx');
  const card = node => node.props?.label === '模拟签到，数字签到，去签到';
  sheet()(node => node.props?.label === '发起模拟签到').props.onPress(); app.rerender();
  home()(card).props.onPress(); app.rerender();
  app.find(node => node.props?.label === '查询签到码').props.onPress();
  app.advance(120);
  await app.context.setSettings({ developerMode: false }); app.rerender();
  app.advance(1000);
  assert.equal(app.find(node => node.props?.children === '签到成功（模拟）'), undefined);
  assert.equal(home()(card), undefined);
  assert.equal(app.backRequests, 0);
  assert.deepEqual(answers, []);
  assert.deepEqual(app.queries, []);
  assert.deepEqual(app.uploads, []);
});

for (const developerMode of [false, true]) for (const attendanceCodeQuery of [false, true]) {
  test(`T93 number attendance with developer mode ${developerMode} and sharing ${attendanceCodeQuery}`, async () => {
    const { app, answers } = await realScreen();
    await app.context.setSettings({ developerModeUnlocked: true, developerMode, attendanceCodeQuery }); app.rerender();
    const enabled = developerMode && attendanceCodeQuery;
    assert.equal(!!app.find(node => node.props?.label === '查询签到码'), enabled);
    app.enter('0206'); await app.flush();
    assert.deepEqual(answers, [{ id: '81', code: '0206' }]);
    assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
    assert.deepEqual(app.queries, []);
    assert.deepEqual(app.uploads, enabled ? [{ id: '81', code: '0206', courseName: '学校返回的活动名称', attendanceStartAt: '2026-12-09T08:30:00+08:00' }] : []);
  });
}

for (const setting of ['developerMode', 'attendanceCodeQuery']) {
  test(`T93 uses the latest ${setting} when a school receipt arrives`, async () => {
    for (const initiallyEnabled of [false, true]) {
      const { promise, resolve } = Promise.withResolvers();
      const { app, answers } = await realScreen(() => promise);
      await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true, [setting]: initiallyEnabled });
      app.rerender();
      app.enter('0206'); await app.flush();
      assert.deepEqual(answers, [{ id: '81', code: '0206' }]);
      await app.context.setSettings({ [setting]: !initiallyEnabled });
      resolve({ result: 'success', message: '学校确认签到成功' });
      await app.flush();
      assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
      assert.equal(app.uploads.length, initiallyEnabled ? 0 : 1);
      assert.deepEqual(app.queries, []);
    }
  });

  test(`T93 a captured query button cannot request a code after closing ${setting}`, async () => {
    const { app, answers } = await realScreen();
    await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true });
    app.rerender();
    const query = app.find(node => node.props?.label === '查询签到码').props.onPress;
    await app.context.setSettings({ [setting]: false });
    query();
    await app.flush();
    assert.deepEqual(app.queries, []);
    assert.equal(app.find(node => node.props?.label === '查询签到码'), undefined);
    app.enter('0206'); await app.flush();
    assert.deepEqual(answers, [{ id: '81', code: '0206' }]);
    assert.deepEqual(app.uploads, []);
  });
}

test('T93 school rejection never shares the attempted number code', async () => {
  const { app, answers } = await realScreen(async () => ({ result: 'failed', message: '学校拒绝签到' }));
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
  app.enter('0206'); await app.flush();
  assert.deepEqual(answers, [{ id: '81', code: '0206' }]);
  assert.equal(app.toasts.at(-1), '学校拒绝签到');
  assert.deepEqual(app.queries, []);
  assert.deepEqual(app.uploads, []);
});

test('a missing worker record shows a query error without filling or submitting', async () => {
  const { learning } = await realScreen();
  const app = screen(learning, { id: '81' }, { queryReply: async () => {
    throw Object.assign(new Error('HTTP_ERROR'), { code: 'HTTP_ERROR', httpStatus: 404 });
  } });
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
  app.find(node => node.props?.label === '查询签到码').props.onPress();
  await app.flush();
  await app.flush();
  assert.equal(app.toasts.at(-1), '没有找到对应的测试记录');
  assert.equal(app.pulses, 0);
});

test('the query button is locked while filling', async () => {
  const { learning } = await realScreen();
  const app = screen(learning, { id: '81' });
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
  const queryButton = app.find(node => node.props?.label === '查询签到码');
  queryButton.props.onPress();
  queryButton.props.onPress();
  await app.flush();
  await app.flush();
  assert.deepEqual(app.queries, ['81']);
  app.advance(2000); await app.flush();
  assert.equal(app.pulses, 1);
});

async function realScreen(reply = async () => ({ result: 'success', message: '学校确认签到成功' }), method = 'number', selectedId = '81', location = {}, demoMode = false, platform = 'android') {
  const answers = [], activities = [
    { rollcall_id: 81, course_id: 301, course_title: '学校返回的活动名称', rollcall_time: '2026-12-09T08:30:00+08:00', is_number: method === 'number', is_radar: method === 'radar' },
    { rollcall_id: 82, course_id: 301, course_title: '同课另一个活动', is_number: true },
  ];
  const account = { lntId: 42, studentNumber: '001234', name: '' };
  const credentials = { username: account.studentNumber, password: 'fixture' };
  const sessions = { lnt: { system: 'lnt' }, jw: { system: 'jw' } };
  let settings = defaultSettings(), saved = null, exams = null;
  const load = async () => ({ learning: saved, account: saved?.account ?? null, accounts: saved ? [account] : [], selected: saved?.account ?? null, settings, exams });
  const device = {
    load, discardLogin: load,
    save: async (value, examCache) => { saved = value; exams = examCache ?? exams; },
    clear: async () => { saved = exams = null; },
    readExams: async (_account, term) => {
      assert.equal(term, '20261');
      return { term: '2026-2027-1', rows: [] };
    },
    saveExams: async (owner, value) => { assert.equal(owner.lntId, account.lntId); exams = value; },
    openSession: async (system, input) => {
      assert.deepEqual(input, credentials);
      return sessions[system];
    },
    bindSessions: async (input, opened) => {
      assert.deepEqual(input, credentials);
      assert.deepEqual(opened, sessions);
      return { learning: null, account, accounts: [], settings };
    },
    saveSettings: async patch => settings = { ...settings, ...patch },
    read: async action => ({
      todos: { todo_list: [] }, rollcalls: { rollcalls: activities },
      lntTerms: { semesters: [{ id: 9, name: 'LNT 当前学期', is_active: true }] },
      jwTerms: { code: '0', datas: { kfdxnxqcx: { rows: [{ XNXQDM: '20261', XNXQDM_DISPLAY: '当前学期' }] } } },
      jwWeek: { success: true, currentZc: '8', zcList: [{ ZC: '8' }] }, courses: { courses: [] },
      jwSchedule: { success: true, pkjgList: [] },
    })[action],
    answerNumber: async (id, code) => { answers.push({ id, code }); return reply(); },
    submitLocation: async (id, position) => { answers.push({ id, position: { ...position } }); return reply(); },
    submitQr: async (id, data) => { answers.push({ id, data }); return reply(); },
  };
  const learning = createLearning(device);
  assert.equal(await learning.login(credentials), true);
  assert.equal(saved?.account.lntId, account.lntId);
  const app = screen(learning, { id: selectedId, ...(demoMode ? { demo: '1' } : {}) }, { location, platform });
  await app.flush();
  return { app, learning, answers, device };
}

async function notificationScreen(app, learning, id) {
  let click, opened;
  const bridge = {};
  runInNewContext(bridgeSource, { exports: bridge, require(name) {
    if (name === 'react') return { useEffect: effect => effect() };
    if (name === 'react-native') return { Platform: { OS: 'android' } };
    if (name === 'expo-router') return { useRootNavigationState: () => ({ key: 'root' }), router: { push: route => {
      app.blur();
      opened = screen(learning, route.params, { parent: app });
    } } };
    if (name === './learning-context') return { useLearning: () => app.context };
    if (name === './school-reminder-device') return { schoolLearning: learning };
    if (name === './runtime-logger') return { logRuntime: () => {} };
    if (name === 'expo-notifications') return { DEFAULT_ACTION_IDENTIFIER: 'default',
      getAllScheduledNotificationsAsync: async () => [], cancelAllScheduledNotificationsAsync: async () => {},
      addNotificationResponseReceivedListener: listener => { click = listener; return { remove() {} }; },
      getLastNotificationResponse: () => null, clearLastNotificationResponse: () => {} };
    return require(name);
  } });
  bridge.NotificationBridge();
  await app.flush();
  click({ actionIdentifier: 'default', notification: { request: { identifier: 'issued-notice', content: { data: { source: 'school', rollcallId: id, accountId: learning.getSnapshot().account.lntId } } } } });
  await app.flush();
  assert.ok(opened, 'the real notification bridge pushes the requested activity');
  await opened.flush();
  return opened;
}

test('dismissing a school notification over a simulation settles only the school receipt', async () => {
  const { app, answers, learning } = await realScreen();
  const openIds = [];
  const dismissed = learning.attendanceDismissed;
  learning.attendanceDismissed = event => { openIds.push(Array.from(event.openIds)); dismissed(event); };
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true }); app.rerender();
  app.page('../app/simulation-settings.tsx')(node => node.props?.label === '发起模拟签到').props.onPress(); app.rerender();
  app.page('../app/(tabs)/index.tsx')(node => node.props?.label === '模拟签到，数字签到，去签到').props.onPress(); app.rerender();
  const simulation = app.context.simulations[0];
  app.enter('02');
  const school = await notificationScreen(app, learning, '81');
  school.transitionEnd(false);
  assert.deepEqual(openIds.at(-1), ['81']);
  school.enter('0007'); await school.flush();
  assert.equal(school.state.pendingAttendance['81'], 'success');
  school.nativeDismiss(true); app.focus();
  assert.deepEqual(openIds.at(-1), []);
  assert.equal(app.state.attendance['81'], 'success');
  assert.equal(app.context.simulations[0].id, simulation.id);
  assert.equal(app.find(node => node.type === 'TextInput').props.value, '02');
  app.enter(simulation.code); await app.flush();
  assert.ok(app.find(node => node.props?.children === '签到成功（模拟）'));
  app.nativeDismiss();
  assert.deepEqual(openIds.at(-1), []);
  assert.deepEqual(answers, [{ id: '81', code: '0007' }]);
  assert.deepEqual(app.state.attendance, { '81': 'success' });
});

test('a school notification cancels a simulated code query and allows a local retry', async () => {
  for (const digits of [1, 4]) {
    const { app, answers, learning, device } = await realScreen();
    await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
    const settings = () => app.page('../app/simulation-settings.tsx');
    const query = () => app.find(node => node.props?.label === '查询签到码');
    const field = () => app.find(node => node.type === 'TextInput');
    settings()(node => node.props?.accessibilityLabel === '模拟签到码').props.onChangeText('0206');
    settings()(node => node.props?.label === '发起模拟签到').props.onPress(); app.rerender();
    app.page('../app/(tabs)/index.tsx')(node => node.props?.label === '模拟签到，数字签到，去签到').props.onPress(); app.rerender();
    const simulation = app.context.simulations[0];
    const schoolReads = [];
    const read = device.read;
    device.read = (...args) => { schoolReads.push(args[0]); return read(...args); };

    query().props.onPress();
    app.advance(120 * digits);
    const partial = '0206'.slice(0, digits);
    assert.equal(field().props.value, partial);
    const school = await notificationScreen(app, learning, '81');
    app.advance(1000);
    assert.equal(field().props.value, partial, 'the covered simulation stops filling');
    assert.equal(app.timerCount, 0);
    assert.equal(app.context.simulations[0].id, simulation.id);
    assert.equal(app.pulses, 0);
    school.nativeDismiss(); app.focus();
    assert.equal(query().props.disabled, false);
    assert.equal(query().props.busy, false);
    app.enter('02');
    assert.equal(field().props.value, '02', 'the field accepts input again');
    query().props.onPress();
    app.advance(640);
    assert.ok(app.find(node => node.props?.children === '签到成功（模拟）'));
    assert.equal(app.context.simulations.length, 0);
    assert.deepEqual(app.state.attendance, {});
    assert.deepEqual(answers, []);
    assert.deepEqual(schoolReads, []);
    assert.deepEqual(app.queries, []);
    assert.deepEqual(app.uploads, []);
    assert.deepEqual(school.queries, []);
    assert.deepEqual(school.uploads, []);
  }
});

test('stacked notification sheets submit independently and remove only the card whose exit finished', async () => {
  for (const outcome of ['success', 'ended', 'failed']) {
    let count = 0;
    const { app: a, learning } = await realScreen(async () => ({ result: ++count === 1 ? 'success' : outcome, message: count === 1 ? 'A confirmed' : 'B ' + outcome }));
    await a.flush(); a.enter('0206'); await a.flush();
    const b = await notificationScreen(a, learning, '82');
    a.advance(2000); assert.equal(a.backRequests, 0, 'covered A cannot close B');
    b.enter('0206'); await b.flush();
    if (outcome === 'failed') assert.equal(b.toasts.at(-1), 'B failed');
    else assert.ok(b.find(node => node.type === 'Text' && node.props.children === 'B ' + outcome));
    assert.equal(b.state.attendance['81'], undefined);
    assert.equal(b.state.attendance['82'], undefined, 'B card remains until native exit ends');
    b.nativeDismiss(); a.focus();
    assert.equal(a.state.attendance['82'], outcome === 'failed' ? undefined : outcome, 'B exit settles B while A remains on the stack');
    assert.equal(a.state.attendance['81'], undefined, 'A card remains until A exits');
    assert.ok(a.find(node => node.type === 'Text' && node.props.children === 'A confirmed'));
    a.nativeDismiss();
    assert.equal(a.state.attendance['81'], 'success');
    assert.equal(a.state.attendance['82'], outcome === 'failed' ? undefined : outcome);
  }
});

test('a notification preserves the unfinished underlying code when the second sheet closes', async () => {
  const { app: a, learning } = await realScreen();
  a.enter('02');
  const b = await notificationScreen(a, learning, '82');
  b.enter('0206'); await b.flush(); b.nativeDismiss(); a.focus();
  assert.equal(a.find(node => node.type === 'TextInput').props.value, '02');
  assert.equal(a.state.attendance['82'], 'success');
  a.enter('0206'); await a.flush(); a.nativeDismiss();
  assert.deepEqual(a.state.attendance, { '81': 'success', '82': 'success' });
});

for (const [result, title] of [['success', '签到成功'], ['ended', '签到已结束']]) test(`a notification shows the saved ${result} receipt and title after the Job removes its activity`, async () => {
  const { app, learning, answers, device } = await realScreen(async () => ({ result, message: title }));
  let saved;
  device.save = async value => { saved = value; };
  app.enter('0206'); await app.flush(); app.nativeDismiss();
  const read = device.read;
  device.read = action => action === 'rollcalls' ? Promise.resolve({ rollcalls: [] }) : read(action);
  await learning.refreshPendingRollcalls(learning.getSnapshot().account, new AbortController().signal, () => true);
  assert.deepEqual(saved.rollcalls, []);
  assert.equal(saved.attendance['81'], result);
  const reopened = await notificationScreen(app, learning, '81');
  assert.equal(reopened.find(node => node.type === 'Text' && node.props.accessibilityRole === 'header').props.children, title);
  assert.ok(reopened.find(node => node.type === 'Text' && node.props.accessibilityRole !== 'header' && node.props.children === title));
  assert.equal(reopened.find(node => node.type === 'TextInput'), undefined);
  assert.equal(answers.length, 1);
});

test('school sheets accept both in-flight writes and keep out-of-order and late receipts on their own activity', async () => {
  for (const first of ['81', '82']) {
    const replies = {};
    let count = 0;
    const { app: a, learning, answers } = await realScreen(() => new Promise(resolve => { replies[++count === 1 ? '81' : '82'] = resolve; }));
    a.enter('0206'); await a.flush();
    const b = await notificationScreen(a, learning, '82');
    b.enter('0206'); await b.flush();
    assert.equal(answers.length, 2, 'B can submit while A is still waiting');
    replies[first]({ result: 'success', message: first + ' confirmed' }); await b.flush();
    b.nativeDismiss(); a.focus();
    const second = first === '81' ? '82' : '81';
    replies[second]({ result: 'ended', message: second + ' ended' }); await a.flush();
    assert.equal(a.state.attendance['81'], undefined, 'B closing cannot mark A dismissed');
    assert.equal(a.state.attendance['82'], first === '82' ? 'success' : 'ended');
    assert.ok(a.find(node => node.type === 'Text' && node.props.children === (first === '81' ? '81 confirmed' : '81 ended')));
    a.nativeDismiss();
    assert.equal(a.state.attendance['81'], first === '81' ? 'success' : 'ended');
  }
});

for (const timing of ['before', 'after']) test('native exit settles a refreshed-away activity when its receipt arrives ' + timing + ' dismissal', async () => {
  let resolveReceipt, resolveRollcalls, saved;
  const receipt = new Promise(resolve => { resolveReceipt = resolve; });
  const { app, learning, answers, device } = await realScreen(() => receipt);
  const read = device.read;
  device.read = action => action === 'rollcalls' ? new Promise(resolve => { resolveRollcalls = resolve; }) : read(action);
  device.save = async value => { saved = value; };
  const refreshing = learning.refresh(); await app.flush();
  app.enter('0206'); await app.flush();
  resolveRollcalls({ rollcalls: [] }); await refreshing; await app.flush();
  assert.equal(app.state.rollcalls.length, 0, 'the earlier refresh can remove the submitted activity');
  if (timing === 'before') { resolveReceipt({ result: 'success', message: '学校确认签到成功' }); await app.flush(); }
  app.nativeDismiss();
  if (timing === 'after') { resolveReceipt({ result: 'success', message: '学校确认签到成功' }); await app.flush(); }
  assert.deepEqual(learning.getSnapshot().pendingAttendance, {});
  assert.equal(learning.getSnapshot().attendance['81'], 'success');
  assert.equal(saved.attendance['81'], 'success', 'confirmed results remain cached');
  assert.equal(answers.length, 1, 'closing cannot retry a school submission');
});

test('real number screen submits only at four digits, preserves zeros, shows school feedback and auto-closes after one second', async () => {
  const { app, answers } = await realScreen();
  assert.equal(app.state.todos.length, 0, 'activities remain usable even when the todo list is empty');
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校返回的活动名称'));
  app.enter('0'); app.enter('00'); app.enter('000');
  assert.equal(answers.length, 0);
  const field = app.find(node => node.type === 'TextInput');
  assert.equal(field.props.accessibilityLabel, '四位签到码');
  field.props.onChangeText('0007'); field.props.onChangeText('0007'); app.rerender();
  assert.deepEqual(answers, [{ id: '81', code: '0007' }]);
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '签到中'));
  await app.flush();
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
  assert.equal(app.state.rollcalls.length, 2);
  assert.equal(app.state.pendingAttendance['81'], 'success');
  app.transitionEnd(false); app.advance(999); assert.equal(app.backRequests, 0);
  app.advance(1); assert.equal(app.backRequests, 1);
  assert.equal(app.state.rollcalls.length, 2);
  app.dismiss(); app.transitionEnd(true);
  assert.deepEqual(app.state.rollcalls.map(item => item.id), ['82']);
  assert.equal(app.state.history.length, 0, 'real receipts never fabricate demo history');
});

test('the real number screen queries 0000, fills sequentially, and submits through the school flow', async () => {
  const { app, answers } = await realScreen();
  assert.equal(app.find(node => node.props?.label === '查询签到码'), undefined);
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
  app.find(node => node.props?.label === '查询签到码').props.onPress();
  await app.flush();
  await app.flush();
  assert.deepEqual(app.queries, ['81']);
  app.advance(2000);
  assert.deepEqual(JSON.parse(JSON.stringify(answers)), [{ id: '81', code: '0000' }]);
  await app.flush();
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
  assert.deepEqual(app.uploads, [{ id: '81', code: '0000', courseName: '学校返回的活动名称', attendanceStartAt: '2026-12-09T08:30:00+08:00' }]);
});

test('the retired APK demo parameter cannot open a synthetic activity in school mode', async () => {
  const { app, answers } = await realScreen(undefined, 'number', '00001', {}, true);
  assert.equal(app.find(node => node.type === 'TextInput'), undefined);
  assert.equal(app.toasts.at(-1), '签到不可用');
  assert.deepEqual(answers, []);
});

test('closing an unavailable activity preserves an underlying school receipt', async () => {
  const real = await realScreen();
  real.app.enter('0206');
  await real.app.flush();
  assert.equal(real.learning.getSnapshot().pendingAttendance['81'], 'success');

  const invalid = screen(real.learning, { id: '00001', demo: '1' }, { parent: real.app });
  await invalid.flush();
  invalid.nativeDismiss();
  assert.equal(real.learning.getSnapshot().pendingAttendance['81'], 'success');
});

test('real network errors show an uncertain result; explicit re-entry and manual success closing share native dismissal', async () => {
  let attempt = 0;
  const { app, answers, learning } = await realScreen(async () => {
    if (++attempt === 1) throw Object.assign(Error('private transport error'), { code: 'NETWORK', system: 'lnt' });
    return { result: 'success', message: '学校确认签到成功' };
  });
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); app.rerender();
  app.enter('0206'); await app.flush();
  assert.deepEqual(app.uploads, []);
  assert.match(app.toasts.at(-1), /网络连接失败.*提交结果未知，请核实本人记录/);
  assert.equal(app.find(node => node.props?.accessibilityRole === 'alert'), undefined);
  app.advance(1000); await app.flush();
  assert.equal(app.backRequests, 0);
  assert.equal(answers.length, 1, 'an uncertain write is not retried automatically');
  assert.deepEqual(learning.getSnapshot().pendingAttendance, {});
  assert.deepEqual(app.state.rollcalls.map(item => item.id), ['81', '82']);
  app.find(node => node.props?.label === '重新签到').props.onPress(); app.rerender();
  assert.equal(app.find(node => node.type === 'TextInput').props.value, '');
  app.enter('0000'); await app.flush();
  assert.deepEqual(answers.map(item => item.code), ['0206', '0000']);
  assert.deepEqual(app.uploads.map(item => item.code), ['0000']);
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
  app.close(); app.dismiss(); app.transitionEnd(true); app.advance(1000);
  assert.equal(app.backRequests, 1);
  assert.deepEqual(app.state.rollcalls.map(item => item.id), ['82']);
});

test('closing a real request before its receipt keeps the write result and prevents late screen navigation', async () => {
  let resolve;
  const reply = new Promise(done => { resolve = done; });
  const { app, learning } = await realScreen(() => reply);
  app.enter('0206'); app.close(); app.dismiss(); app.transitionEnd(true);
  assert.equal(app.state.rollcalls.length, 2);
  resolve({ result: 'success', message: '延迟学校成功回执' }); await app.flush();
  assert.equal(learning.getSnapshot().attendance['81'], 'success');
  assert.deepEqual(learning.getSnapshot().pendingAttendance, {});
  app.advance(2000); assert.equal(app.backRequests, 1);
});

test('real ended and expired-session feedback use the same sheet without pretending to succeed', async () => {
  const ended = await realScreen(async () => ({ result: 'ended', message: '学校提示：活动已结束' }));
  await ended.app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); ended.app.rerender();
  ended.app.enter('0206'); await ended.app.flush();
  assert.deepEqual(ended.app.uploads, []);
  assert.ok(ended.app.find(node => node.type === 'Text' && node.props.children === '学校提示：活动已结束'));
  ended.app.advance(1000); ended.app.dismiss(); ended.app.transitionEnd(true);
  assert.deepEqual(ended.app.state.rollcalls.map(item => item.id), ['82']);
  const expired = await realScreen(async () => { throw Object.assign(Error('private'), { code: 'AUTH_REQUIRED', system: 'lnt' }); });
  const account = expired.learning.getSnapshot().account;
  await expired.app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); expired.app.rerender();
  expired.app.enter('0206'); await expired.app.flush();
  assert.deepEqual(expired.app.uploads, []);
  assert.match(expired.app.toasts.at(-1), /畅课登录失效/);
  assert.ok(expired.app.find(node => node.props?.label === '重新签到'));
  expired.app.advance(1000); await expired.app.flush();
  assert.equal(expired.app.backRequests, 0);
  assert.deepEqual(expired.answers, [{ id: '81', code: '0206' }]);
  const snapshot = expired.learning.getSnapshot();
  assert.equal(snapshot.authenticated, true);
  assert.strictEqual(snapshot.account, account);
  assert.deepEqual(snapshot.pendingAttendance, {});
  assert.deepEqual(snapshot.rollcalls.map(item => item.id), ['81', '82']);
});

test('invalid activity routes cannot run the demo submit path', async () => {
  const { app, answers } = await realScreen(undefined, 'number', 'missing');
  assert.equal(app.find(node => node.type === 'TextInput'), undefined);
  assert.equal(app.toasts.at(-1), '签到不可用');
  assert.equal(answers.length, 0);
});

function locationFix(position, timestamp = locationEpoch) {
  const { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed } = position;
  return {
    coordinates: { latitude, longitude }, horizontalAccuracy: accuracy, altitude,
    verticalAccuracy: altitudeAccuracy, heading, speed, timestamp,
    mslAltitude: null, mocked: false, headingAccuracy: null, speedAccuracy: null,
  };
}

test('location attendance requests one high-accuracy Android system fix on tap and shows the school receipt', async () => {
  const calls = [];
  const { app, answers } = await realScreen(undefined, 'radar', '81', {
    requestForegroundPermissions: async () => {
      calls.push('permission');
      return { status: 'granted', granted: true, canAskAgain: true, scope: 'whenInUse', accuracy: 'full', expires: 'never' };
    },
    setLocationProvider: provider => calls.push(provider),
    getPosition: async options => {
      calls.push({ ...options });
      return locationFix({ latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: 18, altitudeAccuracy: 3, heading: 0, speed: 0 });
    },
  });
  assert.deepEqual(calls, []);
  const button = app.find(node => node.props?.label === '获取位置并签到');
  button.props.onPress(); button.props.onPress(); app.rerender();
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '正在获取位置'));
  await app.flush();
  assert.deepEqual(calls, ['permission', 'Android', { profile: 'otherNavigation', timeout: 15, maxCachedAge: 0 }]);
  assert.equal(app.find(node => node.props?.label === '继续签到'), undefined);
  assert.deepEqual(answers, [{ id: '81', position: {
    latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: 18, altitudeAccuracy: 3, heading: 0, speed: 0,
  } }]);
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
  assert.equal(app.state.rollcalls.length, 2);
  app.advance(1000); assert.equal(app.backRequests, 1);
  app.dismiss(); app.transitionEnd(true);
  assert.deepEqual(app.state.rollcalls.map(item => item.id), ['82']);
});

test('location attendance on iOS and web uses legacy permission and high-accuracy coordinates', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
  for (const platform of ['ios', 'web']) {
    const calls = [];
    const { app, answers } = await realScreen(undefined, 'radar', '81', {
      requestForegroundPermissionsAsync: async () => { calls.push('legacy permission'); return { granted: true }; },
      getCurrentPositionAsync: async options => { calls.push({ ...options }); return { coords: position, timestamp: 0 }; },
    }, false, platform);
    const button = app.find(node => node.props?.label === '获取位置并签到');
    button.props.onPress(); button.props.onPress(); await app.flush();
    assert.deepEqual(calls, ['legacy permission', { accuracy: 4 }], platform);
    assert.deepEqual(answers, [{ id: '81', position }], platform);
    assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
  }
});

test('location attendance rejects stale fixes, including a cached fix returned at timeout, and accepts a 3-second-old fix on retry', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
  let complete, reads = 0;
  const timed = new Promise(resolve => { complete = resolve; });
  const { app, answers } = await realScreen(undefined, 'radar', '81', {
    requestForegroundPermissions: async () => ({ granted: true }),
    getPosition: async () => {
      reads++;
      if (reads === 1) return locationFix(position, locationEpoch - 3001);
      if (reads === 2) return timed;
      return locationFix(position, locationEpoch + 12000);
    },
  });
  const tap = () => app.find(node => node.props?.label === '获取位置并签到').props.onPress();
  tap(); await app.flush();
  assert.deepEqual(answers, []);
  assert.equal(app.toasts.at(-1), '无法获取当前位置');
  tap(); await app.flush();
  app.advance(14999);
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '正在获取位置'));
  app.advance(1);
  complete(locationFix(position));
  await app.flush();
  assert.deepEqual(answers, []);
  assert.deepEqual(app.toasts, ['无法获取当前位置', '无法获取当前位置']);
  tap(); await app.flush();
  assert.equal(reads, 3);
  assert.deepEqual(answers, [{ id: '81', position }]);
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
});

test('denied location permission and a failed location fix leave a retryable sheet without school writes', async () => {
  let granted = false, reads = 0;
  const { app, answers } = await realScreen(undefined, 'radar', '81', {
    requestForegroundPermissions: async () => ({ granted }),
    getPosition: async () => {
      if (++reads === 1) return null;
      throw Error('private native location');
    },
  });
  app.find(node => node.props?.label === '获取位置并签到').props.onPress(); await app.flush();
  assert.equal(app.toasts.at(-1), '定位权限未允许');
  assert.equal(reads, 0); assert.equal(answers.length, 0);
  granted = true;
  app.find(node => node.props?.label === '获取位置并签到').props.onPress(); await app.flush();
  assert.equal(app.toasts.at(-1), '无法获取当前位置');
  assert.equal(reads, 1); assert.equal(answers.length, 0);
  app.find(node => node.props?.label === '获取位置并签到').props.onPress(); await app.flush();
  assert.deepEqual(app.toasts, ['定位权限未允许', '无法获取当前位置', '无法获取当前位置']);
  assert.equal(reads, 2); assert.equal(answers.length, 0);
  assert.equal(app.state.rollcalls.length, 2);
});

test('permanent location denial offers system settings and requires a new tap after authorization', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
  let granted = false, reads = 0, permissions = 0;
  const { app, answers } = await realScreen(undefined, 'radar', '81', {
    requestForegroundPermissions: async () => {
      permissions++;
      return { status: granted ? 'granted' : 'denied', granted, canAskAgain: granted, scope: granted ? 'whenInUse' : 'notGranted', accuracy: granted ? 'full' : 'notGranted', expires: 'never' };
    },
    getPosition: async () => { reads++; return locationFix(position); },
  });
  const tap = () => app.find(node => node.props?.label === '获取位置并签到').props.onPress();
  tap(); await app.flush();
  assert.ok(app.find(node => node.type === 'Text' && typeof node.props.children === 'string' && /系统设置/.test(node.props.children)));
  app.find(node => node.props?.label === '取消').props.onPress();
  await app.flush();
  assert.equal(app.settingsRequests, 0);
  assert.equal(reads, 0); assert.deepEqual(answers, []);

  tap(); await app.flush();
  app.find(node => node.props?.label === '打开系统设置').props.onPress();
  await app.flush();
  assert.equal(app.settingsRequests, 1);
  assert.equal(reads, 0); assert.deepEqual(answers, []);
  granted = true;
  app.blur(); app.focus(); await app.flush();
  assert.equal(permissions, 2, 'returning from settings does not start attendance');
  tap(); await app.flush();
  assert.equal(reads, 1);
  assert.deepEqual(answers, [{ id: '81', position }]);
});

test('a pending settings jump keeps its location request locked and stale failure stays silent', async () => {
  for (const leave of [false, true]) {
    const pending = Promise.withResolvers();
    let permissions = 0, reads = 0;
    const { app, answers } = await realScreen(undefined, 'radar', '81', {
      requestForegroundPermissions: async () => {
        permissions++;
        return { granted: false, canAskAgain: false };
      },
      getPosition: async () => { reads++; return null; },
      openSettings: () => pending.promise,
    });
    const start = app.find(node => node.props?.label === '获取位置并签到').props.onPress;
    start(); await app.flush();
    const open = app.find(node => node.props?.label === '打开系统设置').props.onPress;
    const cancel = app.find(node => node.props?.label === '取消').props.onPress;
    open(); open(); cancel(); start(); await app.flush();
    assert.equal(app.settingsRequests, 1);
    assert.equal(permissions, 1);
    assert.equal(app.find(node => node.props?.label === '获取位置并签到'), undefined);
    if (leave) {
      app.blur(); app.focus();
      app.find(node => node.props?.label === '获取位置并签到').props.onPress();
      await app.flush();
      assert.equal(permissions, 2);
    }
    pending.reject(Error('settings unavailable'));
    await app.flush();
    assert.deepEqual(app.toasts, leave ? [] : ['无法打开系统设置']);
    if (leave) {
      assert.ok(app.find(node => node.props?.label === '打开系统设置'));
      app.find(node => node.props?.label === '取消').props.onPress();
      await app.flush();
    }
    assert.ok(app.find(node => node.props?.label === '获取位置并签到'));
    assert.equal(reads, 0);
    assert.deepEqual(answers, []);
  }
});

test('approximate location needs explicit consent before one fix and submission', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 1500, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
  for (const platform of ['android', 'ios']) {
    let reads = 0, permissions = 0;
    const permission = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
    const { app, answers } = await realScreen(undefined, 'radar', '81', {
      requestForegroundPermissions: async () => { permissions++; return { ...permission, accuracy: 'reduced', scope: 'whenInUse' }; },
      requestForegroundPermissionsAsync: async () => { permissions++; return { ...permission, ios: { accuracy: 'reduced', scope: 'whenInUse' } }; },
      getPosition: async () => { reads++; return locationFix(position); },
      getCurrentPositionAsync: async () => { reads++; return { coords: position, timestamp: locationEpoch }; },
    }, false, platform);
    const start = () => app.find(node => node.props?.label === '获取位置并签到').props.onPress;
    const tap = start(); tap(); tap(); await app.flush();
    assert.ok(app.find(node => node.type === 'Text' && typeof node.props.children === 'string' && /签到范围/.test(node.props.children)));
    assert.equal(permissions, 1); assert.equal(reads, 0); assert.deepEqual(answers, []);
    app.find(node => node.props?.label === '取消').props.onPress(); await app.flush();
    assert.equal(reads, 0); assert.deepEqual(answers, []);

    start()(); await app.flush();
    const confirm = app.find(node => node.props?.label === '继续签到').props.onPress;
    confirm(); confirm(); tap(); await app.flush();
    assert.equal(permissions, 2);
    assert.equal(reads, 1);
    assert.deepEqual(answers, [{ id: '81', position }]);
  }
});

test('a closed or covered location sheet cannot act on a late permission choice', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 1500, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
  for (const kind of ['approximate', 'denied']) for (const leave of ['close', 'blur', 'system-back', 'gesture']) {
    let reads = 0, permissions = 0;
    const { app, answers } = await realScreen(undefined, 'radar', '81', {
      requestForegroundPermissions: async () => {
        permissions++;
        return kind === 'approximate'
          ? { status: 'granted', granted: true, canAskAgain: true, scope: 'whenInUse', accuracy: 'reduced', expires: 'never' }
          : { status: 'denied', granted: false, canAskAgain: false, scope: 'notGranted', accuracy: 'notGranted', expires: 'never' };
      },
      getPosition: async () => { reads++; return locationFix(position); },
    });
    const tap = () => app.find(node => node.props?.label === '获取位置并签到').props.onPress();
    tap(); await app.flush();
    const action = kind === 'approximate' ? '继续签到' : '打开系统设置';
    const choiceButton = () => app.find(node => node.props?.label === action);
    const oldChoice = choiceButton().props.onPress;
    if (leave === 'close') app.close();
    else if (leave === 'blur') {
      app.blur();
      assert.equal(choiceButton(), undefined, 'the prompt belongs to the focused sheet');
      app.focus(); tap(); await app.flush();
      assert.ok(choiceButton());
    } else app.nativeDismiss(leave === 'gesture');
    oldChoice(); await app.flush();
    assert.equal(reads, 0, kind + ' ' + leave);
    assert.equal(app.settingsRequests, 0);
    assert.deepEqual(answers, []);
    if (leave === 'blur') {
      assert.equal(app.find(node => node.props?.label === '获取位置并签到'), undefined, 'old choice cannot unlock a new request');
      assert.equal(permissions, 2);
      choiceButton().props.onPress(); await app.flush();
      assert.equal(reads, kind === 'approximate' ? 1 : 0);
      assert.equal(app.settingsRequests, kind === 'denied' ? 1 : 0);
      assert.deepEqual(answers, kind === 'approximate' ? [{ id: '81', position }] : []);
    }
  }
});

test('leaving during permission or location lookup prevents a late location from submitting', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: 18, altitudeAccuracy: null, heading: 0, speed: 0 };
  for (const stage of ['permission', 'location']) for (const leave of ['close', 'blur', 'system-back', 'gesture']) {
    let resolve, reads = 0;
    const pending = new Promise(done => { resolve = done; });
    const { app, answers } = await realScreen(undefined, 'radar', '81', {
      requestForegroundPermissions: async () => stage === 'permission' ? pending : { granted: true },
      getPosition: async () => { reads++; return pending; },
    });
    app.find(node => node.props?.label === '获取位置并签到').props.onPress(); await app.flush();
    if (leave === 'close') app.close();
    else if (leave === 'blur') app.blur();
    else app.nativeDismiss(leave === 'gesture');
    resolve(stage === 'permission' ? { granted: true } : locationFix(position));
    await app.flush();
    assert.equal(answers.length, 0, stage + ' ' + leave);
    assert.equal(reads, stage === 'permission' ? 0 : 1);
    assert.deepEqual(app.toasts, []);
    assert.equal(app.state.rollcalls.length, 2);
  }
});

test('QR camera result submits once, shows school feedback and removes only its entry after closing', async () => {
  const { app, answers } = await realScreen(undefined, 'qr');
  const scan = app.find(node => node.type === 'QrAttendance').props.onScan;
  scan('/j?p=4~%1029!3~++opaque%2B%2F%3D%1F%1E++');
  scan('{"rollcallId":81,"data":"duplicate frame"}');
  app.rerender();
  assert.equal(app.find(node => node.type === 'QrAttendance'), undefined, 'camera stops while the request is pending');
  assert.deepEqual(answers, [{ id: '81', data: '  opaque+/=~!  ' }]);
  await app.flush();
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
  assert.equal(app.state.rollcalls.length, 2);
  app.advance(1000); app.dismiss(); app.transitionEnd(true);
  assert.deepEqual(app.state.rollcalls.map(item => item.id), ['82']);
});

test('wrong-activity QR stays retryable and closing rejects late camera callbacks', async () => {
  const { app, answers } = await realScreen(undefined, 'qr');
  app.find(node => node.type === 'QrAttendance').props.onScan('{"rollcallId":82,"data":"x"}');
  await app.flush();
  assert.equal(answers.length, 0);
  assert.equal(app.toasts.at(-1), '二维码与当前签到活动不符');
  app.find(node => node.props?.label === '重新签到').props.onPress(); app.rerender();
  const scan = app.find(node => node.type === 'QrAttendance').props.onScan;
  app.close(); scan('{"rollcallId":81,"data":"x"}'); await app.flush();
  assert.equal(answers.length, 0);
  app.dismiss(); app.transitionEnd(true);
  assert.equal(app.state.rollcalls.length, 2);
  const blurred = await realScreen(undefined, 'qr');
  const lateScan = blurred.app.find(node => node.type === 'QrAttendance').props.onScan;
  blurred.app.blur(); lateScan('{"rollcallId":81,"data":"x"}'); await blurred.app.flush();
  assert.equal(blurred.answers.length, 0);
});

test('a QR receipt during dismissal records the result without scheduling another navigation', async () => {
  let resolve;
  const reply = new Promise(done => { resolve = done; });
  const { app, learning } = await realScreen(() => reply, 'qr');
  app.find(node => node.type === 'QrAttendance').props.onScan('{"rollcallId":81,"data":"x"}');
  app.close();
  resolve({ result: 'success', message: '学校确认' }); await app.flush();
  app.advance(2000);
  assert.equal(app.backRequests, 1);
  app.dismiss(); app.transitionEnd(true);
  assert.equal(learning.getSnapshot().attendance['81'], 'success');
});



test('a covered QR sheet releases the camera and accepts a fresh scan when focused again', async () => {
  const { app, answers } = await realScreen(undefined, 'qr');
  const lateScan = app.find(node => node.type === 'QrAttendance').props.onScan;
  app.blur();
  assert.equal(app.find(node => node.type === 'QrAttendance'), undefined, 'covering the sheet unmounts the camera and its frame lock');
  lateScan('{"rollcallId":81,"data":"hidden frame"}'); await app.flush();
  assert.equal(answers.length, 0);
  app.focus();
  app.find(node => node.type === 'QrAttendance').props.onScan('{"rollcallId":81,"data":"fresh frame"}'); await app.flush();
  assert.deepEqual(answers, [{ id: '81', data: 'fresh frame' }]);
  assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
});

test('a reopened Android sheet accepts a tap without starting a second native fix', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: 18, altitudeAccuracy: null, heading: 0, speed: 0 };
  let completeOld, reads = 0;
  const old = new Promise(resolve => { completeOld = resolve; });
  const { app, answers } = await realScreen(undefined, 'radar', '81', {
    requestForegroundPermissions: async () => ({ granted: true }),
    getPosition: async () => ++reads === 1 ? old : locationFix(position),
  });
  const button = () => app.find(node => node.props?.label === '获取位置并签到');
  button().props.onPress();
  await app.flush();
  app.close();
  app.nativeDismiss();
  app.reopen();
  try {
    assert.ok(button());
    assert.ok(!button().props.disabled);
    button().props.onPress();
    await app.flush();
    assert.equal(reads, 1);
    assert.deepEqual(answers, []);
  } finally {
    completeOld(locationFix(position));
    await app.flush();
  }
  assert.deepEqual(answers, [], 'the old result belongs to the closed sheet');
  button().props.onPress();
  await app.flush();
  assert.equal(reads, 2);
  assert.deepEqual(answers, [{ id: '81', position }]);
});

test('refocusing permits a retry after the old Android fix settles or before a cancelled permission can start one', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
  for (const stage of ['permission', 'location']) for (const returned of ['before-focus', 'after-focus']) {
    let resolveOld, resolveFresh, permissions = 0, reads = 0;
    const old = new Promise(done => { resolveOld = done; });
    const fresh = new Promise(done => { resolveFresh = done; });
    const { app, answers } = await realScreen(undefined, 'radar', '81', {
      requestForegroundPermissions: async () => ++permissions === 1 && stage === 'permission' ? old : { granted: true },
      getPosition: async () => ++reads === 1 && stage === 'location' ? old : fresh,
    });
    const start = app.find(node => node.props?.label === '获取位置并签到');
    start.props.onPress(); await app.flush();
    app.blur();
    const oldValue = stage === 'permission' ? { granted: true } : locationFix(position);
    if (returned === 'before-focus') { resolveOld(oldValue); await app.flush(); }
    app.focus();
    if (stage === 'location' && returned === 'after-focus') {
      start.props.onPress(); await app.flush();
      assert.equal(permissions, 1, 'an outstanding Android fix blocks a second request');
      assert.equal(reads, 1);
      assert.ok(app.find(node => node.type === 'Text' && node.props.children === '正在获取位置'));
      resolveOld(oldValue); await app.flush();
      assert.deepEqual(answers, []);
      assert.deepEqual(app.toasts, []);
    }
    const retry = app.find(node => node.props?.label === '获取位置并签到');
    assert.ok(retry, stage + ' ' + returned + ' restores a usable sheet');
    retry.props.onPress(); await app.flush();
    if (stage === 'permission' && returned === 'after-focus') { resolveOld(oldValue); await app.flush(); }
    assert.equal(answers.length, 0, 'cancelled work cannot submit after focus returns');
    assert.ok(app.find(node => node.type === 'Text' && node.props.children === '正在获取位置'));
    retry.props.onPress(); await app.flush();
    assert.equal(permissions, 2, 'an old finally cannot unlock the current location request');
    resolveFresh(locationFix(position)); await app.flush();
    assert.deepEqual(answers, [{ id: '81', position }]);
    assert.equal(reads, stage === 'permission' ? 1 : 2);
    assert.ok(app.find(node => node.type === 'Text' && node.props.children === '学校确认签到成功'));
  }
});

test('submitted receipts remain visible after another sheet covers and uncovers each attendance method', async () => {
  for (const method of ['number', 'qr', 'radar']) for (const result of ['success', 'ended', 'failed']) {
    let resolve;
    const receipt = new Promise(done => { resolve = done; });
    const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
    const { app, answers, learning } = await realScreen(() => receipt, method, '81', {
      requestForegroundPermissions: async () => ({ granted: true }),
      getPosition: async () => locationFix(position),
    });
    if (method === 'number') app.enter('0206');
    else if (method === 'qr') app.find(node => node.type === 'QrAttendance').props.onScan('{"rollcallId":81,"data":"valid"}');
    else app.find(node => node.props?.label === '获取位置并签到').props.onPress();
    await app.flush(); assert.equal(answers.length, 1);
    app.blur(); resolve({ result, message: '覆盖期间返回的学校回执' }); await app.flush();
    app.advance(2000); assert.equal(app.backRequests, 0, 'hidden receipt cannot close the covering sheet');
    app.transitionEnd(true); app.focus();
    if (result === 'failed') {
      assert.deepEqual(app.toasts, ['覆盖期间返回的学校回执']);
      assert.ok(app.find(node => node.props?.label === '重新签到'));
      app.advance(2000); assert.equal(app.backRequests, 0);
    } else {
      assert.ok(app.find(node => node.type === 'Text' && node.props.children === '覆盖期间返回的学校回执'), method + ' ' + result);
      assert.equal(learning.getSnapshot().pendingAttendance['81'], result, 'covering another sheet cannot consume this receipt');
      app.advance(999); assert.equal(app.backRequests, 0);
      app.advance(1); assert.equal(app.backRequests, 1);
    }
  }
});

test('a result timer pauses while covered and manual closing cannot navigate a second time', async () => {
  for (const result of ['success', 'ended']) {
    const { app } = await realScreen(async () => ({ result, message: '学校回执' }));
    app.enter('0206'); await app.flush(); app.advance(450);
    app.blur(); app.advance(1000);
    assert.equal(app.backRequests, 0, 'the old timer cannot pop the newer sheet');
    app.focus(); app.advance(999); assert.equal(app.backRequests, 0);
    app.close(); app.advance(2000);
    assert.equal(app.backRequests, 1, 'manual close wins over the restored result timer');
  }
});

test('installed native-stack dismissal consumes school receipts for each method and close action', async () => {
  const position = { latitude: 24.441, longitude: 118.103, accuracy: 7, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
  const location = { requestForegroundPermissions: async () => ({ granted: true }), getPosition: async () => locationFix(position) };
  for (const method of ['number', 'qr', 'radar']) for (const close of ['auto', 'manual', 'outside', 'gesture', 'system-back']) {
    const id = '81';
    const { app } = await realScreen(undefined, method, id, location);
    await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true }); await app.flush();
    if (method === 'number') app.enter('0206');
    else if (method === 'qr') app.find(node => node.type === 'QrAttendance').props.onScan(JSON.stringify({ rollcallId: id, data: 'valid' }));
    else app.find(node => node.props?.label === '获取位置并签到').props.onPress();
    await app.flush();
    assert.equal(app.state.pendingAttendance[id], 'success');
    assert.deepEqual(app.queries, []);
    assert.equal(app.uploads.length, method === 'number' ? 1 : 0);
    assert.ok(app.state.rollcalls.some(item => item.id === id), 'keep the card while its successful receipt is open');
    if (close === 'auto') app.advance(1000);
    if (close === 'manual') app.close();
    if (close === 'outside') app.find(node => node.type === 'SheetFrame').props.onDismiss();
    app.nativeDismiss(close === 'gesture');
    assert.equal(app.state.attendance[id], 'success', [method, close].join(' '));
    assert.deepEqual(Object.keys(app.state.pendingAttendance), []);
    assert.equal(app.state.rollcalls.some(item => item.id === id), false, 'closed successful sheet must not leave an unavailable card');
    app.advance(2000);
    assert.equal(app.backRequests, ['auto', 'manual', 'outside'].includes(close) ? 1 : 0, 'native dismissal cannot schedule a second back');
  }
});

function switchDemo(app, label) {
  const { labels, onChange } = app.page('../app/lab.tsx')(node => node.props?.labels?.includes('空数据')).props;
  onChange(labels.indexOf(label));
  app.rerender();
}

test('T39 demo number sheet accepts input without queries, submissions or receipts, then reopens unchanged', async () => {
  const { app, answers, learning } = await realScreen();
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true });
  app.rerender();
  const before = learning.getSnapshot();
  switchDemo(app, '示例数据');
  const open = () => {
    app.page('../app/(tabs)/index.tsx')(node => node.props?.label === '计算机网络，数字签到，去签到').props.onPress();
    app.rerender();
  };
  open();
  assert.equal(app.find(node => node.props?.label === '查询签到码'), undefined);
  app.enter('1234');
  await app.flush();
  const code = () => app.find(node => node.props?.testID === 'attendance-code')?.props.value;
  assert.equal(code(), '1234');
  app.close();
  app.nativeDismiss();
  app.focus();
  open();
  assert.equal(code(), '');
  assert.equal(learning.getSnapshot(), before);
  assert.deepEqual(answers, []);
  assert.deepEqual(app.queries, []);
  assert.deepEqual(app.uploads, []);
});

test('T39 demo blocks direct access to private and writable routes and preserves the exit', async () => {
  const { app } = await realScreen();
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true });
  app.rerender();
  switchDemo(app, '示例数据');
  for (const route of ['settings', 'accounts', 'login', 'runtime-logs', 'homework-limit', 'simulation-settings', 'exam-reminder-settings', 'version-update', 'appearance', ...Object.keys(styleOptions.styleSheets)]) {
    assert.ok(app.blocked(route), route);
  }
  for (const route of ['attendance', 'about', 'lab', 'history', 'exams', 'todo']) assert.ok(!app.blocked(route), route);
  switchDemo(app, '关闭');
  assert.ok(!app.blocked('settings'));
  assert.ok(!app.blocked('login'));
  assert.ok(!app.blocked('appearance'));
});

test('T93 closing and reopening an in-flight number activity shares only the submitted code', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { app, answers } = await realScreen(() => promise);
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true });
  app.rerender();
  app.enter('0206'); await app.flush();
  app.nativeDismiss();
  app.reopen();
  app.enter('1234'); await app.flush();
  assert.deepEqual(answers, [{ id: '81', code: '0206' }]);
  resolve({ result: 'success', message: '学校确认签到成功' });
  await app.flush();
  assert.deepEqual(app.uploads.map(item => item.code), ['0206']);
});

test('T93 entering demo while a school receipt is pending prevents sharing', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { app, answers } = await realScreen(() => promise);
  await app.context.setSettings({ developerModeUnlocked: true, developerMode: true, attendanceCodeQuery: true });
  app.rerender();
  app.enter('0206'); await app.flush();
  app.context.setDemo('sample');
  app.rerender();
  resolve({ result: 'success', message: '学校确认签到成功' });
  await app.flush();
  assert.deepEqual(answers, [{ id: '81', code: '0206' }]);
  assert.deepEqual(app.uploads, []);
});
