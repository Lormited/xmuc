import { Platform } from 'react-native';

type Notifications = typeof import('expo-notifications');

export const reminderChannels = {
  attendance: { id: 'school-attendance', name: '签到提醒' },
  exam: { id: 'school-exam', name: '考试提醒' },
  class: { id: 'school-class', name: '课前提醒' },
} as const;

export type ReminderKind = keyof typeof reminderChannels;

export function matchesReminderCleanup(target: number | null | number[], accountId: unknown) {
  if (Array.isArray(target)) return typeof accountId === 'number' && target.includes(accountId);
  return target === null || accountId !== target;
}

export async function prepareReminderChannel(api: Notifications, id: string, name: string, enabled: boolean, prompt: boolean) {
  if (!enabled) return false;
  await api.setNotificationChannelAsync(id, {
    name, importance: api.AndroidImportance.DEFAULT, lockscreenVisibility: api.AndroidNotificationVisibility.PRIVATE,
  });
  let permission = await api.getPermissionsAsync();
  if (prompt && !permission.granted && permission.canAskAgain !== false) permission = await api.requestPermissionsAsync();
  if (!permission.granted || permission.status === 'denied') return false;
  const channel = await api.getNotificationChannelAsync(id);
  return !!channel && channel.importance !== api.AndroidImportance.NONE;
}

export function createReminderQueue() {
  let pending = Promise.resolve();
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const task = pending.then(work);
    pending = task.then(() => {}, () => {});
    return task;
  }
  return { serialize, settled: () => pending };
}

export function createScheduledReminderQueue(channelId: string) {
  const { serialize, settled } = createReminderQueue();
  function settleAccount(target?: number | null | number[]) {
    if (target === undefined || Platform.OS !== 'android') return settled();
    return serialize(async () => {
      const api = await import('expo-notifications');
      for (const item of await api.getAllScheduledNotificationsAsync()) {
        if (item.identifier.startsWith(channelId + ':') && matchesReminderCleanup(target, item.content.data?.accountId)) await api.cancelScheduledNotificationAsync(item.identifier);
      }
      for (const item of await api.getPresentedNotificationsAsync()) {
        if (item.request.identifier.startsWith(channelId + ':') && matchesReminderCleanup(target, item.request.content.data?.accountId)) await api.dismissNotificationAsync(item.request.identifier);
      }
    });
  }
  return { serialize, settleAccount };
}
