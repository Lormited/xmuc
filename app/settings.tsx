import { useCallback, useState } from 'react';
import { AppState, Keyboard, Linking, Switch, Text } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useLearning } from '@/learning-context';
import { Button, DetailScreen, Note, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { showSystemToast } from '@/system-toast';
import { withLightFeedback } from '@/haptics';
import { homeworkLimitLabel, usePendingHomeworkLimit } from '@/homework-limit';
import { ClassReminderSettingsRows } from '@/class-reminder-settings';
import { isBatteryOptimizationExempt } from '@/school-reminder-device';

export default function Settings() {
  const { setSettings, data, schoolRemindersAvailable, changeSchoolReminders, changeExamReminders } = useLearning();
  const homeworkLimit = usePendingHomeworkLimit() ?? data.homeworkLimit;
  const [batteryExempt, setBatteryExempt] = useState<boolean | null>(null);
  useFocusEffect(useCallback(() => {
    const check = () => setBatteryExempt(isBatteryOptimizationExempt());
    check();
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') check(); });
    return () => subscription.remove();
  }, []));
  const [changingReminder, setChangingReminder] = useState(false);
  const [examSave, setExamSave] = useState<boolean | 'saving' | null>(null);
  async function toggleReminder(enabled: boolean) {
    if (changingReminder) return;
    Keyboard.dismiss();
    setChangingReminder(true);
    await changeSchoolReminders(enabled);
    setChangingReminder(false);
  }
  async function toggleExam(enabled: boolean) {
    if (examSave === 'saving') return;
    Keyboard.dismiss();
    setExamSave('saving');
    const updated = await changeExamReminders(enabled);
    setExamSave(updated === false ? enabled : null);
  }
  return <DetailScreen title="设置">
    <Text accessibilityRole="header" style={s.sectionTitle}>通知</Text>
    {batteryExempt === false && <Note action="打开系统设置" onPress={() => {
      Keyboard.dismiss();
      void Linking.openSettings().catch(() => showSystemToast('无法打开系统设置'));
    }}>提醒功能需要允许自启动，并将省电策略设为无限制。</Note>}
    <RowGroup>
      <SettingRow icon="notifications-outline" title="签到提醒" trailing={<Switch disabled={!schoolRemindersAvailable || changingReminder || data.loggingIn} accessibilityLabel="签到提醒" value={data.reminders} onValueChange={withLightFeedback((enabled: boolean) => {
        void toggleReminder(enabled);
      })} {...settingSwitchColors} />} />
      <SettingRow icon="calendar-outline" title="考试提醒" trailing={<Switch
        accessibilityLabel="考试提醒" disabled={examSave === 'saving' || data.loggingIn} value={data.examReminders}
        onValueChange={withLightFeedback((enabled: boolean) => { void toggleExam(enabled); })} {...settingSwitchColors} />} />
      {data.examReminders && <SettingRow haptic icon="calendar-outline" title="提前时间" value={`已选 ${data.examOffsets.length} 项`} onPress={() => router.push('/exam-reminder-settings')} />}
      <ClassReminderSettingsRows />
    </RowGroup>
    {typeof examSave === 'boolean' && <Button secondary label="重试考试提醒设置" onPress={() => void toggleExam(examSave)} />}
    <Text accessibilityRole="header" style={s.sectionTitle}>通用</Text>
    <RowGroup>
      <SettingRow icon="sync-outline" title="刷新课表" trailing={<Switch accessibilityLabel="刷新课表" accessibilityHint="开启后，普通刷新会更新课表" value={data.refreshSchedule} onValueChange={withLightFeedback((enabled: boolean) => {
        Keyboard.dismiss();
        void setSettings({ refreshSchedule: enabled });
      })} {...settingSwitchColors} />} />
      <SettingRow icon="calendar-outline" title="课表显示周末" trailing={<Switch accessibilityLabel="课表显示周末" value={data.showWeekends} onValueChange={withLightFeedback((enabled: boolean) => {
        Keyboard.dismiss();
        void setSettings({ showWeekends: enabled });
      })} {...settingSwitchColors} />} />
      <SettingRow haptic icon="document-text-outline" title="作业显示数量" value={homeworkLimitLabel(homeworkLimit)} last onPress={() => router.push('/homework-limit')} />
    </RowGroup>
  </DetailScreen>;
}
