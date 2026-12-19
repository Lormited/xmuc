import assert from 'node:assert/strict';
import { loadInCurrentRealm } from './test-module.mjs';

const feedback = [];
const platform = { OS: 'android', Version: 34 };
const haptics = {
  AndroidHaptics: { Virtual_Key: 'virtual-key', Segment_Tick: 'segment-tick', Clock_Tick: 'clock-tick' },
  selectionAsync: async () => { feedback.push('selection'); },
  ImpactFeedbackStyle: { Light: 'light' },
  performAndroidHapticsAsync: async type => { feedback.push(type); },
  impactAsync: async style => { feedback.push(style); },
};
function load(path, dependencies) {
  return loadInCurrentRealm(path, name => {
    assert.ok(name in dependencies, `unexpected dependency ${name}`);
    return dependencies[name];
  });
}

const { lightFeedback, withLightFeedback, segmentFeedback } = load('../src/haptics.ts', { 'expo-haptics': haptics, 'react-native': { Platform: platform } });
const actions = [];
const toggle = withLightFeedback(value => actions.push(value));
assert.equal(toggle(true), 1);
assert.equal(toggle(false), 2);
assert.deepEqual(actions, [true, false]);
assert.deepEqual(feedback, ['virtual-key', 'virtual-key'], 'one system virtual-key pulse per Android switch callback');
platform.OS = 'ios';
lightFeedback();
assert.deepEqual(feedback, ['virtual-key', 'virtual-key', 'light'], 'one light impact on iOS');
platform.OS = 'android';

const { usePressGuard } = load('../src/press-guard.ts', {
  react: { useRef: current => ({ current }) },
  './gestures': await import('../src/gestures.ts'),
  './haptics': { lightFeedback },
});
let presses = 0;
const touch = (pageX, pageY) => ({ nativeEvent: { pageX, pageY } });
const navigation = usePressGuard(() => presses++, true);
navigation.onTouchStart(touch(100, 100));
navigation.onTouchMove(touch(120, 100));
navigation.onPress(touch(100, 100));
assert.equal(presses, 0);
assert.equal(feedback.length, 3, 'card swipe must not vibrate');
navigation.onTouchStart(touch(100, 100));
navigation.onPress(touch(109, 100));
assert.equal(presses, 0, 'responder release can precede the last Touch event');
assert.equal(feedback.length, 3);
navigation.onTouchStart(touch(100, 100));
navigation.onTouchCancel();
navigation.onPress(touch(100, 100));
assert.equal(presses, 0);
assert.equal(feedback.length, 3, 'canceled touch must not vibrate');
navigation.onPress({ nativeEvent: {} });
assert.equal(presses, 1, 'accessibility click works after a canceled touch');
assert.equal(feedback.length, 4);
navigation.onTouchStart(touch(100, 100));
navigation.onPress(touch(100, 100));
assert.equal(presses, 2);
assert.deepEqual(feedback, ['virtual-key', 'virtual-key', 'light', 'virtual-key', 'virtual-key'], 'each activated navigation produces one system pulse');
assert.deepEqual(Object.keys(navigation).filter(name => name.startsWith('onPointer')), []);
const ordinary = usePressGuard(() => presses++);
ordinary.onPress();
assert.equal(presses, 3);
assert.equal(feedback.length, 5, 'ordinary taps keep their original feedback');

feedback.length = 0;
segmentFeedback();
platform.Version = 33;
segmentFeedback();
platform.OS = 'ios';
segmentFeedback();
assert.deepEqual(feedback, ['segment-tick', 'clock-tick', 'selection']);

console.log('haptics selfcheck passed');
