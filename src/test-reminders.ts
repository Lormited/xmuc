import { Platform } from 'react-native';
import { methodLabel, schoolClock } from './learning-model';
import { prepareReminderChannel, reminderChannels } from './scheduled-reminder-queue';

export type TestReminder = 'attendance' | 'exam' | 'class';

export async function sendTestReminder(kind: TestReminder) {
  if (Platform.OS !== 'android') return false;
  const api = await import('expo-notifications');
  const { id: channelId, name } = reminderChannels[kind];
  if (!await prepareReminderChannel(api, channelId, name, true, true)) return false;
  const at = Date.now();
  const startAt = at + (kind === 'class' ? 120000 : 3600000);
  const start = schoolClock(new Date(startAt)).toISOString();
  const time = start.slice(11, 16);
  const endTime = schoolClock(new Date(startAt + 90 * 60000)).toISOString().slice(11, 16);
  const content = kind === 'attendance' ? {
    title: '测试签到课程', body: methodLabel.number, data: { source: 'school' },
  } : kind === 'exam' ? {
    title: '测试考试科目', body: start.slice(0, 10) + ' ' + time + '-' + endTime + ' · 测试考场',
    data: { source: channelId, room: '测试考场', time: time + '-' + endTime },
  } : {
    title: '测试课程', body: '测试教室 ' + time.replace(/^0(?=\d:)/, ''),
    data: { source: channelId, room: '测试教室' },
  };
  await api.scheduleNotificationAsync({
    identifier: 'test-reminder:' + kind + ':' + at,
    content: { ...content, autoDismiss: false, data: { ...content.data, at, startAt } },
    trigger: { channelId },
  });
  return true;
}
