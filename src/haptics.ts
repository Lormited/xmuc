import { AndroidHaptics, ImpactFeedbackStyle, impactAsync, performAndroidHapticsAsync, selectionAsync } from 'expo-haptics';
import { Platform } from 'react-native';

export function lightFeedback() {
  const feedback = Platform.OS === 'android'
    ? performAndroidHapticsAsync(AndroidHaptics.Virtual_Key)
    : impactAsync(ImpactFeedbackStyle.Light);
  void feedback.catch(() => {});
}

export function segmentFeedback() {
  const feedback = Platform.OS === 'android'
    ? performAndroidHapticsAsync(Platform.Version >= 34 ? AndroidHaptics.Segment_Tick : AndroidHaptics.Clock_Tick)
    : selectionAsync();
  void feedback.catch(() => {});
}

export function withLightFeedback<Args extends unknown[], Result>(action: (...args: Args) => Result) {
  return (...args: Args) => {
    lightFeedback();
    return action(...args);
  };
}
