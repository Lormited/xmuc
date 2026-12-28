import assert from 'node:assert/strict';
import { groupSessions, cleanCode, historyLabel, periods } from '../src/learning-model.ts';
import { pageAtOffset, shouldRefresh, movedBeyondTap, canActivatePress } from '../src/gestures.ts';

assert.equal(cleanCode(' 0a2-06x9'), '0206');
assert.equal(periods.length, 11);
const intervals = [
  { id: 'c', courseId: 'design', day: 0, start: 3, length: 2 },
  { id: 'a', courseId: 'design', day: 0, start: 0, length: 2 },
  { id: 'next-day', courseId: 'design', day: 1, start: 0, length: 2 },
  { id: 'b', courseId: 'design', day: 0, start: 1, length: 3 },
  { id: 'adjacent', courseId: 'design', day: 0, start: 5, length: 2 },
];
const original = structuredClone(intervals);
const grouped = groupSessions(intervals);
assert.deepEqual(grouped.map(group => group.sessions.map(item => item.id)), [['a', 'b', 'c'], ['adjacent'], ['next-day']], 'transitive overlaps merge; touching endpoints and other days stay separate');
assert.equal(grouped[0].end, 5);
assert.deepEqual(intervals, original, 'grouping must not mutate fixture order or values');
assert.deepEqual(groupSessions([]), []);
for (const [start, end] of periods) {
  const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  assert.equal(minutes(end) - minutes(start), 45);
}
assert.equal(pageAtOffset(127, 320, 0, 1), 0);
assert.equal(pageAtOffset(129, 320, 0, 1), 1, 'labels update at 40 percent instead of waiting for half a page');
assert.equal(pageAtOffset(193, 320, 0, 1, 1), 1);
assert.equal(pageAtOffset(191, 320, 0, 1, 1), 0, 'reverse swipes also update after 40 percent');
assert.equal(pageAtOffset(160, 320, 0, 1, 0), 1, 'keep the drag origin after the selected label changes');
assert.equal(pageAtOffset(0, 320, 0, 1, 0), 0, 'an abandoned swipe restores the original selection');
for (const origin of [1, 8, 18]) {
  let forward = 1;
  let backward = 18;
  for (let offset = 0; offset <= 17 * 320; offset += 16) {
    const next = pageAtOffset(offset, 320, 1, 18, origin);
    const previous = pageAtOffset(17 * 320 - offset, 320, 1, 18, origin);
    assert.ok(next >= forward && previous <= backward, 'early labels must not oscillate during continuous travel');
    forward = next;
    backward = previous;
  }
}
assert.equal(pageAtOffset(7 * 320, 320, 1, 18), 8);
assert.equal(pageAtOffset(-50, 320, 1, 18), 1, 'leading edge bounce stays in range');
assert.equal(pageAtOffset(20 * 320, 320, 1, 18), 18, 'trailing edge bounce stays in range');
assert.equal(pageAtOffset(100, 0, 1, 18), 1, 'initial unmeasured viewport is safe');
assert.equal(movedBeyondTap(104, 203, 100, 200), false);
assert.equal(movedBeyondTap(108, 200, 100, 200), false);
assert.equal(movedBeyondTap(109, 200, 100, 200), true, 'a slide within a large card must not activate it');
assert.equal(movedBeyondTap(106, 206, 100, 200), true, 'diagonal travel also cancels a tap');
assert.equal(canActivatePress({ pageX: 100, pageY: 200 }, true), false);
assert.equal(canActivatePress({ pageX: 100, pageY: 200 }, false), true);
assert.equal(canActivatePress(undefined, true), true, 'keyboard callbacks may have no native event');
assert.equal(canActivatePress({ detail: 0, pageX: 0 }, true), true);
assert.equal(canActivatePress({ target: 1 }, true), true, 'assistive activation is not a drag release');
assert.equal(shouldRefresh(63, true, false), false);
assert.equal(shouldRefresh(64, true, false), true);
assert.equal(shouldRefresh(90, true, true), false);
assert.equal(shouldRefresh(90, false, false), false);


assert.equal(historyLabel('success'), '已签到');
assert.equal(historyLabel('absent'), '缺勤');
