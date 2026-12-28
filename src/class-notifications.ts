import { Platform } from 'react-native';
import { classReminderPlan, type SchoolSchedule } from './schedule';
import type { LearningSnapshot } from './learning';
import { logRuntime } from './runtime-logger';
import { createScheduledReminderQueue, prepareReminderChannel, reminderChannels } from './scheduled-reminder-queue';

const { id: channelId, name: channelName } = reminderChannels.class;
const { serialize, settleAccount: settleClassAccount } = createScheduledReminderQueue(channelId);
export { settleClassAccount };
let queuedTimetableSync: Promise<boolean> | undefined;

export function syncClassReminders(getSnapshot: () => LearningSnapshot, previousSchedule?: SchoolSchedule | null) {
  if (Platform.OS !== 'android') return Promise.resolve(false);
  const timetableSync = previousSchedule !== undefined;
  if (timetableSync && queuedTimetableSync) return queuedTimetableSync;
  const task = serialize(async () => {
    if (timetableSync) queuedTimetableSync = undefined;
    const snapshot = getSnapshot();
    if (!snapshot.ready || snapshot.metadataRestoreFailed || snapshot.loggingIn) return false;
    const { account, schedule, classReminders, classReminderMinutes } = snapshot;
    const accountId = account?.lntId ?? null;
    const now = Date.now();
    const plan = classReminderPlan(classReminders ? accountId : null, schedule, classReminderMinutes, now);
    if (previousSchedule !== undefined && classReminders &&
      JSON.stringify(plan) === JSON.stringify(classReminderPlan(accountId, previousSchedule, classReminderMinutes, now))) return true;
    const api = await import('expo-notifications');
    const permitted = await prepareReminderChannel(api, channelId, channelName, classReminders, false);
    const desired = new Map(plan.map(item => {
      const room = item.rooms.join('、');
      const body = (room || '地点待定') + ' ' + item.time.replace(/^0(?=\d:)/, '');
      return [item.identifier, { item, room, body }];
    }));
    const replacements = new Set<string>();
    for (const item of await api.getAllScheduledNotificationsAsync()) {
      if (!item.identifier.startsWith(channelId + ':')) continue;
      const next = desired.get(item.identifier);
      if (!next || item.content.data?.at !== next.item.at) await api.cancelScheduledNotificationAsync(item.identifier);
      else if (item.content.title === next.item.course && item.content.body === next.body
        && "autoDismiss" in item.content && item.content.autoDismiss === false) desired.delete(item.identifier);
      else replacements.add(item.identifier);
    }
    for (const { item, room, body } of desired.values()) {
      const latest = getSnapshot();
      if (!permitted || latest.account?.lntId !== accountId || !latest.classReminders
        || latest.classReminderMinutes !== classReminderMinutes) break;
      if (item.at <= Date.now() && !replacements.has(item.identifier)) continue;
      await api.scheduleNotificationAsync({
        identifier: item.identifier,
        content: {
          title: item.course, body, autoDismiss: false,
          data: { source: channelId, accountId, at: item.at, startAt: item.startAt, room },
        },
        trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: item.at, channelId },
      });
    }
    return !classReminders || !!permitted;
  }).catch(error => { void logRuntime('notification', 'failed', error); return false; });
  if (timetableSync) queuedTimetableSync = task;
  return task;
}
