import { useState } from 'react';
import { Text } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { Button, DetailScreen, Note, RowGroup, Segments, SettingRow, s } from '@/ui';
import { lightFeedback } from '@/haptics';
import { sendTestReminder, type TestReminder } from '@/test-reminders';
import { VersionUpdateDebugRow } from '@/version-update-view';
import { showSystemToast } from '@/system-toast';

const demoOptions = [
  { label: '关闭', mode: null },
  { label: '示例数据', mode: 'sample' },
  { label: '空数据', mode: 'empty' },
] as const;
const demoLabels = demoOptions.map(option => option.label);

export default function Lab() {
  const { data, demo, demoMode, setDemo, simulation, endSimulation, schoolRemindersAvailable } = useLearning();
  const [testing, setTesting] = useState(false);
  async function testReminder(kind: TestReminder) {
    if (testing || !schoolRemindersAvailable) return;
    setTesting(true);
    try {
      if (!await sendTestReminder(kind)) showSystemToast('请允许通知权限');
    } catch {
      showSystemToast('发起提醒失败');
    } finally {
      setTesting(false);
    }
  }
  if (!data.developerMode) return <DetailScreen title="调试设置"><Note>请先在关于页开启开发者模式。</Note></DetailScreen>;
  const demoSettings = <>
    <Text accessibilityRole="header" style={s.sectionTitle}>演示数据</Text>
    <Segments labels={demoLabels} index={demoOptions.findIndex(option => option.mode === demoMode)}
      onChange={index => {
        const { mode } = demoOptions[index];
        if (mode === demoMode) return;
        lightFeedback();
        setDemo(mode);
        router.dismissTo('/');
      }} />
  </>;
  if (demo) return <DetailScreen title="调试设置">{demoSettings}</DetailScreen>;
  return <DetailScreen title="调试设置">
    {demoSettings}
    <Text accessibilityRole="header" style={s.sectionTitle}>诊断</Text>
    <RowGroup>
      <VersionUpdateDebugRow />
      {simulation ? <Button secondary label="结束模拟签到" onPress={() => endSimulation(simulation.id)} /> :
        <SettingRow haptic icon="flask-outline" title="发起模拟签到" onPress={() => router.push('/simulation-settings')} />}
      <SettingRow haptic icon="notifications-outline" title="发起签到提醒" disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('attendance')} />
      <SettingRow haptic icon="calendar-outline" title="发起考试提醒" disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('exam')} />
      <SettingRow haptic icon="time-outline" title="发起课前提醒" last disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('class')} />
    </RowGroup>
  </DetailScreen>;
}
