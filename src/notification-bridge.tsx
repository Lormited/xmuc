import { useEffect } from 'react';
import { Platform } from 'react-native';
import { router, useRootNavigationState } from 'expo-router';
import type { NotificationResponse } from 'expo-notifications';
import { useLearning } from './learning-context';
import { schoolLearning } from './school-reminder-device';

export function NotificationBridge() {
  const { demo } = useLearning();
  const navigation = useRootNavigationState();
  useEffect(() => {
    if (Platform.OS !== 'android' || !navigation?.key) return;
    let active = true;
    let subscription: { remove(): void } | undefined;
    void import('expo-notifications').then(api => {
      if (!active) return;
      const seen = new Set<string>();
      function handle(response: NotificationResponse | null) {
        if (!active || !response) return;
        const { date, request: { identifier, content: { data } } } = response.notification;
        if (response.actionIdentifier !== api.DEFAULT_ACTION_IDENTIFIER &&
          !(response.actionIdentifier === 'school-attendance-open' && data?.source === 'school')) return;
        const key = `${identifier}:${date}:${response.actionIdentifier}`;
        const sameResponse = (latest: NotificationResponse | null) => latest?.notification.request.identifier === identifier
          && latest.notification.date === date && latest.actionIdentifier === response.actionIdentifier;
        if (seen.has(key) && !sameResponse(api.getLastNotificationResponse())) return;
        seen.add(key);
        const { source, rollcallId, accountId } = data ?? {};
        try {
          const snapshot = demo ? null : schoolLearning.getSnapshot();
          if (source === 'school' && snapshot?.authenticated && !snapshot.loggingIn && accountId === snapshot.account?.lntId && typeof rollcallId === 'string' && rollcallId.trim()) {
            router.push({ pathname: '/attendance', params: { id: rollcallId } });
          } else if (source === 'school-exam' && snapshot && !snapshot.loggingIn && snapshot.account && accountId === snapshot.account.lntId) {
            router.push('/exams');
          }
          if (active && sameResponse(api.getLastNotificationResponse())) {
            api.clearLastNotificationResponse();
          }
        } catch {}
      }
      subscription = api.addNotificationResponseReceivedListener(handle);
      handle(api.getLastNotificationResponse());
    }).catch(() => {});
    return () => { active = false; subscription?.remove(); };
  }, [demo, navigation?.key]);
  return null;
}
