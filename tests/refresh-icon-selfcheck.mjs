import assert from 'node:assert/strict';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { loadInCurrentRealm } from './test-module.mjs';

// Exercise Screen with deterministic React effects and Reanimated frames.
let cursor = 0;
const hooks = [];
let effects = [];
let presses = 0;
let learning = { refresh: () => presses++, data: { account: { lntId: 42 }, authenticated: true }, refreshing: false, syncResult: null, reducedMotion: false };
const values = [];
let timings = 0;
let loops = 0;
function hook(init) {
  const index = cursor++;
  return hooks[index] ??= init();
}
const react = {
  useEffect(effect, deps) {
    const slot = hook(() => ({ deps: null }));
    if (!slot.deps || deps.some((dep, index) => dep !== slot.deps[index])) {
      effects.push(() => { slot.cleanup?.(); slot.cleanup = effect(); });
      slot.deps = deps;
    }
  },
  useState(initial) {
    const slot = hook(() => ({ current: initial }));
    return [slot.current, next => { slot.current = next; }];
  },
};
const reanimated = {
  default: { View: 'AnimatedView' },
  useSharedValue(initial) {
    return hook(() => {
      const shared = {
        current: initial, animation: null,
        get() { return this.current; },
        set(next) {
          this.animation = typeof next === 'object' && next.duration > 0 ? { ...next, start: this.current, elapsed: 0 } : null;
          if (!this.animation) this.current = typeof next === 'object' ? next.target : next;
        },
      };
      values.push(shared);
      return shared;
    });
  },
  cancelAnimation(shared) { shared.animation = null; },
  useAnimatedStyle: style => style,
  Easing: { linear: x => x },
  withTiming: (target, { duration }) => { timings++; return { target, duration }; },
  withRepeat: animation => { loops++; return { ...animation, repeat: true }; },
};
function advance(ms) {
  for (const value of values) {
    const animation = value.animation;
    if (!animation) continue;
    animation.elapsed += ms;
    const fraction = animation.repeat ? (animation.elapsed % animation.duration) / animation.duration : Math.min(1, animation.elapsed / animation.duration);
    value.current = animation.start + (animation.target - animation.start) * fraction;
    if (fraction === 1) value.animation = null;
  }
}
const context = { Provider: 'PageScrollProvider' };
const dependencies = {
  react, 'react/jsx-runtime': { Fragment, jsx, jsxs },
  'react-native': { Platform: { OS: 'android' }, View: 'View', Text: 'Text', StyleSheet: { create: styles => styles } },
  'react-native-reanimated': reanimated,
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
  './learning-context': { useLearning: () => learning },
  './page-scroll': { PageScroll: 'PageScroll', PageScrollContext: context },
  './status-motion': { DrawnCheck: 'DrawnCheck' },
  './haptics': { withLightFeedback: action => action },
};
const exports = loadInCurrentRealm('../src/ui.tsx', name => dependencies[name] ?? {});
function find(element, predicate) {
  if (!element || typeof element !== 'object') return;
  if (predicate(element)) return element;
  for (const child of [element.props?.children].flat()) {
    const found = find(child, predicate);
    if (found) return found;
  }
}
function renderScreen(next = {}, props = {}, passes = 2) {
  learning = { ...learning, ...next };
  let tree, iconViews;
  // A second render reflects any state update scheduled by an effect.
  for (let pass = 0; pass < passes; pass++) {
    cursor = 0;
    effects = [];
    tree = exports.Screen({ title: '今日', tab: true, resource: 'jw', children: null, ...props });
    const body = refreshButton(tree)?.props.children;
    iconViews = body?.type(body.props).props.children;
    effects.forEach(effect => effect());
  }
  return { tree, iconViews };
}
const refreshButton = tree => find(tree, element => element.type === exports.Tap && element.props.label.includes('同步'));
function render(next = {}, passes = 2) {
  const { tree, iconViews } = renderScreen(next, {}, passes);
  const button = refreshButton(tree);
  assert.ok(button, 'refresh button remains available');
  const [icon, result] = iconViews;
  return { label: button.props.label, status: find(tree, element => element.props.accessibilityLiveRegion === 'polite').props.children, press: button.props.onPress, icon: icon.props.style, result: result.props.style, feedback: result.props.children, pull: find(tree, element => element.type === context.Provider).props.value };
}
for (let attempt = 0; attempt < 2; attempt++) {
  render().press();
  assert.equal(presses, attempt + 1);
  const pending = render({ refreshing: true, syncResult: null });
  pending.pull.rotation.set(0); // A pull gesture can finalize after the header starts spinning.
  advance(425);
  assert.equal(pending.icon().transform[0].rotate, '180deg', 'refresh spins forward');
  const success = render({ refreshing: false, syncResult: 'success' }, 1);
  assert.equal(success.feedback.props.active, true, 'the check is ready in the first completed render');
  assert.equal(success.icon().transform[0].rotate, '180deg', 'the refreshing angle is preserved when success begins');
  advance(160);
  assert.equal(success.result().opacity, 1);
  assert.equal(success.feedback.props.active, true);
  assert.equal(success.icon().opacity, 0);
  const idle = render({ syncResult: null });
  advance(80);
  assert.equal(idle.feedback.props.active, true, 'the drawn check remains visible during its fade');
  assert.equal(idle.result().opacity, 0.5);
  assert.equal(idle.icon().transform[0].rotate, '0deg', 'returning icon must be stationary throughout the fade');
  advance(160);
  assert.equal(idle.icon().transform[0].rotate, '0deg');
  assert.equal(idle.icon().opacity, 1);
}
const pulled = render();
pulled.pull.rotation.set(90);
assert.equal(pulled.icon().transform[0].rotate, '90deg', 'the visible icon follows the pull gesture');
const scheduled = render({ refreshing: true });
assert.equal(scheduled.icon().transform[0].rotate, '90deg', 'refresh begins at the current pull angle');
advance(425);
assert.equal(scheduled.icon().transform[0].rotate, '270deg', 'a refresh started without a toolbar press still spins');
const reduced = render({ refreshing: true, reducedMotion: true });
advance(425);
assert.equal(reduced.icon().transform[0].rotate, '0deg');
const reducedSuccess = render({ refreshing: false, syncResult: 'success' });
assert.equal(reducedSuccess.result().opacity, 1);
const reducedIdle = render({ syncResult: null });
assert.equal(reducedIdle.icon().opacity, 1);
assert.equal(reducedIdle.icon().transform[0].rotate, '0deg');
const message = '教务课表更新失败（学校服务异常）';
const failed = render({ syncResult: 'error', data: { ...learning.data, message } });
assert.equal(failed.status, '');
assert.equal(failed.label, '同步失败，重新同步');
assert.equal(failed.feedback.props.name, 'alert-circle-outline');

for (const [props, data] of [
  [{ allowRefresh: false }, learning.data],
  [{}, { ...learning.data, authenticated: false }],
]) {
  hooks.length = 0;
  timings = loops = 0;
  for (const [refreshing, syncResult] of [[true, null], [false, 'success'], [true, null], [false, 'error']]) {
    const { tree } = renderScreen({ data, refreshing, syncResult, reducedMotion: false }, props);
    assert.equal(refreshButton(tree), undefined);
  }
  assert.deepEqual({ loops, timings }, { loops: 0, timings: 0 }, 'a hidden button schedules no refresh animation');
}

console.log('Refresh feedback selfcheck passed');
