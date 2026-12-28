import { useRef } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { canActivatePress, movedBeyondTap } from './gestures';
import { lightFeedback } from './haptics';

export function usePressGuard(onPress: () => void, haptic = false) {
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  function begin(event: GestureResponderEvent) { touch.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, moved: false }; }
  function track(event: GestureResponderEvent) {
    const { pageX, pageY } = event.nativeEvent;
    const start = touch.current;
    if (start && movedBeyondTap(pageX, pageY, start.x, start.y)) start.moved = true;
  }
  return {
    onTouchStart: begin,
    onTouchMove: track,
    onTouchCancel: () => { if (touch.current) touch.current.moved = true; },
    onPress: (event?: GestureResponderEvent) => {
      // Fabric can deliver the responder release before onTouchEnd.
      if (event?.nativeEvent) track(event);
      if (canActivatePress(event?.nativeEvent, touch.current?.moved ?? false)) {
        if (haptic) lightFeedback();
        onPress();
      }
    },
  };
}
