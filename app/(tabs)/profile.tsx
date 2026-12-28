import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { AccountCard, Button, Icon, RowGroup, Screen, SettingRow, Tap, s } from '@/ui';
export default function Profile() {
  const { data, demo, logout } = useLearning();
  const [confirmLogout, setConfirmLogout] = useState<'cleanup' | 'reminders' | null>(null);
  const cleanup = !data.account && data.metadataRestoreFailed;
  const reminderCleanup = !cleanup && data.reminderCleanupFailed;
  const logoutTarget = cleanup ? 'cleanup' : reminderCleanup ? 'reminders' : null;
  const logoutTitle = cleanup ? '清除学校登录数据' : '清理其他账号提醒数据';
  useEffect(() => { setConfirmLogout(null); }, [logoutTarget]);
  return <Screen tab title="我的" allowRefresh={false} headerAction={!demo && <Tap haptic label="设置" onPress={() => router.push('/settings')} style={[s.iconButton, { backgroundColor: 'transparent' }]}><Icon name="settings-outline" size={23} /></Tap>}>
    <AccountCard />
    <View style={{ marginHorizontal: 24, marginTop: 28 }}><RowGroup>
      <SettingRow haptic icon="calendar-outline" title="考试安排" onPress={() => router.push('/exams')} />
      <SettingRow haptic icon="time-outline" title="历史签到" onPress={() => router.push('/history')} />
      {logoutTarget !== null && <SettingRow haptic icon="trash-outline" title={logoutTitle} danger onPress={() => setConfirmLogout(logoutTarget)} />}
      <SettingRow haptic icon="people-outline" title="切换账号" disabled={demo || data.loggingIn} onPress={() => router.push('/accounts')} />
      <SettingRow haptic icon="log-out-outline" title="退出账号" disabled={demo || data.loggingIn || !data.accounts.length} danger onPress={() => router.push({ pathname: '/accounts', params: { mode: 'logout' } })} />
      <SettingRow haptic icon="information-circle-outline" title="关于" last onPress={() => router.push('/about')} />
    </RowGroup>
    {logoutTarget !== null && confirmLogout === logoutTarget && <View style={[s.detailBox, { marginTop: 16 }]}><Text style={s.cardTitle}>{logoutTitle}？</Text><Text style={s.body}>{cleanup ? '清除无法读取的本机登录数据。' : '重试清理其他账号遗留的提醒数据。'}</Text><Button label={reminderCleanup ? "确认清理" : "确认退出"} busy={data.loggingIn} onPress={async () => { if (await logout()) setConfirmLogout(null); }} /><Button secondary label="取消" onPress={() => setConfirmLogout(null)} /></View>}
    </View>
  </Screen>;
}
