import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { jsx, jsxs } from 'react/jsx-runtime';
import { ES2022, transpileSource } from './test-module.mjs';
import { StackRouter } from 'expo-router/build/react-navigation/routers/StackRouter.js';
import { TabRouter } from 'expo-router/build/react-navigation/routers/TabRouter.js';
import { RouterActionHandling } from 'expo-router/build/react-navigation/routers/types.js';
import { resolveNavigationDestination } from 'expo-router/build/global-state/resolveNavigationDestination.js';
import appConfig from '../app.config.ts';

const expo = appConfig();
assert.deepEqual([...expo.platforms].sort(), ['android', 'ios']);

const originalVariant = process.env.XMUC_VARIANT;
try {
  for (const variant of ['dev', 'release']) {
    process.env.XMUC_VARIANT = variant;
    const config = appConfig();
    const icon = config.android.icon ?? config.icon;
    assert.equal(icon, './assets/icon-placeholder.png', variant);
    assert.equal(config.android.adaptiveIcon, undefined, variant);
    const splash = config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen');
    assert.deepEqual(splash?.[1], { image: './assets/icon-mark.png', imageWidth: 144, backgroundColor: '#FDEDEE' }, variant);
    const notifications = config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-notifications');
    assert.deepEqual(notifications?.[1], { icon: './assets/icon-mark.png', color: '#2C062C' }, variant);
    const mark = readFileSync(new URL('../assets/icon-mark.png', import.meta.url));
    assert.equal(mark.readUInt32BE(16), mark.readUInt32BE(20), 'the shared notification PNG must be square');
    const bytes = readFileSync(new URL('../' + icon, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),
      '8ed01e7ca1fd006b731462b89b920f2d81c52f02cb67de71d44119516201637c', variant);
  }
} finally {
  if (originalVariant === undefined) delete process.env.XMUC_VARIANT;
  else process.env.XMUC_VARIANT = originalVariant;
}

const accountSource = readFileSync(new URL('../app/accounts.tsx', import.meta.url), 'utf8');
assert.match(accountSource, /router\.dismissTo\('\/'\)/);
const stack = StackRouter({ initialRouteName: '(tabs)' });
const layout = {};
const layoutSource = transpileSource('../app/(tabs)/_layout.tsx', ES2022);
const Tabs = Object.assign(() => null, { Screen: 'Screen' });
runInNewContext(layoutSource, { exports: layout, require: name => ({
  'react/jsx-runtime': { jsx, jsxs }, 'expo-router': { Tabs },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
})[name] ?? {} });
const { backBehavior } = layout.default().props;
assert.equal(backBehavior, 'none');
const tabs = TabRouter({ initialRouteName: 'index', backBehavior });
const names = ['index', 'schedule', 'learning', 'profile'];
const tabState = {
  stale: false, type: 'tab', key: 'navigator:0', routeKeySeq: 4, index: 1, routeNames: names,
  routes: names.map((name, index) => ({ name, key: `${name}:0-${index}` })),
  history: [{ type: 'route', key: 'schedule:0-1' }],
};
const root = {
  stale: false, type: 'stack', key: 'navigator:root', routeKeySeq: 2, index: 1,
  routeNames: ['(tabs)', 'course'],
  routes: [{ name: '(tabs)', key: '(tabs):0', state: tabState }, { name: 'course', key: 'course:1' }],
};
const entry = router => ({ reduce: (state, action) => router.getStateForAction(state, action, { routeNames: state.routeNames, routeGetIdList: {} }) });
for (const index of names.keys()) {
  const state = { ...tabState, index, history: [{ type: 'route', key: tabState.routes[index].key }] };
  assert.equal(entry(tabs).reduce(state, { type: 'GO_BACK' }), RouterActionHandling.Unhandled, names[index]);
  const rootOnly = { ...root, index: 0, routes: [{ ...root.routes[0], state }] };
  assert.equal(entry(stack).reduce(rootOnly, { type: 'GO_BACK' }), RouterActionHandling.Unhandled, names[index]);
}
const registry = new Map([[root.key, entry(stack)], [tabState.key, entry(tabs)]]);
const routeNode = { children: [{ route: '(tabs)', children: names.map(route => ({ route, children: [] })) }, { route: 'course', children: [] }] };

for (const name of ['index', 'learning', 'profile']) {
  const params = name === 'learning' ? { section: 'courses' } : undefined;
  const action = resolveNavigationDestination({
    targetState: { routes: [{ name: '(tabs)', state: { routes: [{ name, params }] } }] },
    navigationState: root, routeNode, registry, action: { type: 'POP_TO', payload: {} },
  });
  const result = registry.get(root.key).reduce(root, action).state;
  assert.deepEqual(result.routes.map(route => route.key), ['(tabs):0']);
  assert.equal(result.index, 0);
  const selectedTabs = result.routes[0].state;
  assert.equal(selectedTabs.routes[selectedTabs.index].name, name);
  if (params) assert.equal(selectedTabs.routes[selectedTabs.index].params.section, 'courses');
}

for (const name of ['index', 'learning']) {
  const source = { ...tabState, index: names.indexOf(name) };
  const todoRoot = { ...root, index: 1, routeNames: ['(tabs)', 'todo'], routes: [
    { name: '(tabs)', key: '(tabs):0', state: source },
    { name: 'todo', key: 'todo:1', params: { id: 'homework:3:7', accountId: '42' } },
  ] };
  const result = entry(stack).reduce(todoRoot, { type: 'GO_BACK' }).state;
  assert.deepEqual(result.routes.map(route => route.key), ['(tabs):0']);
  assert.equal(result.routes[0].state.routes[result.routes[0].state.index].name, name);
}

console.log('Navigation self-check passed');
