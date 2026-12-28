import { useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useDerivedValue, withTiming, type DerivedValue } from 'react-native-reanimated';
import { homeworkLimits, type GlobalSettings } from '@/learning';
import { useLearning } from '@/learning-context';
import { segmentFeedback } from '@/haptics';
import { c, s } from '@/ui';

type Limit = GlobalSettings['homeworkLimit'];
const last = homeworkLimits.length - 1;
const trackHeight = 16;
const trackRadius = trackHeight / 2;
const trackInset = 12;
const thumbInset = trackInset + trackRadius;
const indicatorWidth = 64;
export const homeworkLimitLabel = (limit: Limit) => limit === 'all' ? '全部' : limit + ' 条';

let pending: { limit: Limit } | null = null;
const pendingListeners = new Set<() => void>();
function subscribePending(listener: () => void) {
  pendingListeners.add(listener);
  return () => { pendingListeners.delete(listener); };
}
function setPending(request: typeof pending) {
  pending = request;
  pendingListeners.forEach(listener => listener());
}
const pendingLimit = () => pending?.limit;
export function usePendingHomeworkLimit() {
  return useSyncExternalStore(subscribePending, pendingLimit, pendingLimit);
}

function Tick({ offset, span, position }: { offset: number; span: number; position: DerivedValue<number> }) {
  const color = useAnimatedStyle(() => ({ backgroundColor: offset <= position.get() * span ? c.pale : c.icon }));
  return <Animated.View style={[styles.tick, { left: trackRadius + offset - 2 }, color]} />;
}

export function HomeworkLimitSlider() {
  const { data, reducedMotion, setSettings } = useLearning();
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const saving = usePendingHomeworkLimit();
  const lastDragIndex = useRef<number | null>(null);
  const index = drag ?? homeworkLimits.indexOf(saving ?? data.homeworkLimit);
  const label = homeworkLimitLabel(homeworkLimits[index]);
  const pressed = drag !== null;
  const span = Math.max(0, width - 2 * thumbInset);
  const gap = pressed ? 5 : 6;
  const thumbWidth = pressed ? 2 : 4;
  const position = useDerivedValue(() => withTiming(index / last, {
    duration: reducedMotion ? 0 : 75,
    easing: Easing.bezier(0.42, 0, 0.58, 1),
  }));
  const activeTrack = useAnimatedStyle(() => {
    const travel = position.get() * span;
    return { width: travel > 0.5 ? trackRadius + travel - gap : 0 };
  });
  const inactiveTrack = useAnimatedStyle(() => {
    const travel = (1 - position.get()) * span;
    return { width: travel > 0.5 ? trackRadius + travel - gap : 0 };
  });
  const thumb = useAnimatedStyle(() => ({ left: thumbInset + position.get() * span - thumbWidth / 2 }));
  const indicator = useAnimatedStyle(() => ({
    left: Math.max(0, Math.min(width - indicatorWidth, thumbInset + position.get() * span - indicatorWidth / 2)),
  }));

  function touchIndex(event: GestureResponderEvent) {
    return Math.round(Math.min(1, Math.max(0, (event.nativeEvent.locationX - thumbInset) / span)) * last);
  }
  function tickOnChange(next: number) {
    if (next !== (lastDragIndex.current ?? index)) segmentFeedback();
  }
  function updateDrag(event: GestureResponderEvent) {
    const next = touchIndex(event);
    if (lastDragIndex.current === next) return;
    tickOnChange(next);
    lastDragIndex.current = next;
    setDrag(next);
  }
  async function save(next: number) {
    const request = { limit: homeworkLimits[next] };
    setPending(request);
    endDrag();
    // Share the released value between the settings row and a reopened sheet until it is saved.
    try {
      await setSettings({ homeworkLimit: request.limit });
    } finally {
      if (pending === request) setPending(null);
    }
  }
  function endDrag() {
    lastDragIndex.current = null;
    setDrag(null);
  }

  return <View>
    <View style={styles.readout}>
      {pressed ? <Animated.View pointerEvents="none" style={[styles.indicator, indicator]}><Text style={styles.indicatorText}>{label}</Text></Animated.View> :
        <Text style={s.sectionTitle}>{label}</Text>}
    </View>
    <View accessible accessibilityRole="adjustable" accessibilityLabel="作业显示数量" accessibilityValue={{ min: 1, max: last + 1, now: index + 1, text: label }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const next = index + (nativeEvent.actionName === 'increment' ? 1 : -1);
        if (next >= 0 && next <= last) { segmentFeedback(); void save(next); }
      }}
      style={styles.touchArea}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => span > 0}
      onResponderGrant={event => { updateDrag(event); return true; }}
      onResponderMove={updateDrag}
      onResponderRelease={event => {
        const next = touchIndex(event);
        tickOnChange(next);
        void save(next);
      }}
      onResponderTerminate={endDrag}>
      {span > 0 && <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <View style={styles.track}>
          <Animated.View style={[styles.trackSegment, styles.activeTrack, activeTrack]} />
          <Animated.View style={[styles.trackSegment, styles.inactiveTrack, inactiveTrack]} />
          {homeworkLimits.map((limit, stop) => <Tick key={limit} position={position} offset={span * stop / last} span={span} />)}
        </View>
        <Animated.View style={[styles.thumb, { width: thumbWidth }, thumb]} />
      </View>}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  readout: { height: 32, alignItems: 'center', justifyContent: 'center' },
  indicator: { position: 'absolute', width: indicatorWidth, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: c.ink },
  indicatorText: { color: 'white', fontSize: 14, fontWeight: '600' },
  touchArea: { height: 48 },
  track: { position: 'absolute', left: trackInset, right: trackInset, top: 16, height: trackHeight, borderRadius: trackRadius, overflow: 'hidden' },
  trackSegment: { position: 'absolute', height: trackHeight },
  activeTrack: { left: 0, borderTopRightRadius: 2, borderBottomRightRadius: 2, backgroundColor: c.icon },
  inactiveTrack: { right: 0, borderTopLeftRadius: 2, borderBottomLeftRadius: 2, backgroundColor: '#ded6e4' },
  tick: { position: 'absolute', top: 6, width: 4, height: 4, borderRadius: 2 },
  thumb: { position: 'absolute', top: 2, height: 44, borderRadius: 2, backgroundColor: c.icon },
});
