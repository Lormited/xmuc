import { Platform, ToastAndroid } from 'react-native';

export function showSystemToast(message: string) {
  if (Platform.OS === 'android' && message.trim()) ToastAndroid.show(message, ToastAndroid.SHORT);
}
