import { useState } from 'react';
import { Switch, Text } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { DetailScreen, Note, RowGroup, Segments, SettingRow, settingSwitchColors, s } from '@/ui';
import { lightFeedback, withLightFeedback } from '@/haptics';
import { styleSheets } from '@/style-options';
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
  const { data, demo, demoMode, setDemo, setSettings, schoolRemindersAvailable } = useLearning();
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
    <Text accessibilityRole="header" style={s.sectionTitle}>外观</Text>
    <RowGroup>
      {Object.entries(styleSheets).map(([route, sheet], index, sheets) =>
        <SettingRow key={route} haptic icon={sheet.icon} title={sheet.title} value={sheet.currentLabel(data)}
          last={index === sheets.length - 1} onPress={() => router.push(`/${route}`)} />)}
    </RowGroup>
    {demoSettings}
    <Text accessibilityRole="header" style={s.sectionTitle}>诊断</Text>
    <RowGroup>
      <SettingRow icon="search-outline" title="签到码查询" trailing={<Switch accessibilityLabel="签到码查询" value={data.attendanceCodeQuery}
        onValueChange={withLightFeedback((enabled: boolean) => { void setSettings({ attendanceCodeQuery: enabled }); })} {...settingSwitchColors} />} />
      <VersionUpdateDebugRow />
      <SettingRow haptic icon="notifications-outline" title="发起签到提醒" disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('attendance')} />
      <SettingRow haptic icon="calendar-outline" title="发起考试提醒" disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('exam')} />
      <SettingRow haptic icon="time-outline" title="发起课前提醒" last disabled={testing || !schoolRemindersAvailable} onPress={() => void testReminder('class')} />
    </RowGroup>
    <Text accessibilityRole="header" style={s.sectionTitle}>模拟签到</Text>
    <RowGroup><SettingRow haptic icon="flask-outline" title="发起模拟签到" last onPress={() => router.push('/simulation-settings')} /></RowGroup>
  </DetailScreen>;
}
