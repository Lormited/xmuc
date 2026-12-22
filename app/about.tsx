import { Linking, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { AppIcon, DetailScreen, RowGroup, SettingRow, settingSwitchColors, s } from '@/ui';
import { withLightFeedback } from '@/haptics';
import { AutomaticUpdateRow, CurrentVersionRow } from '@/version-update-view';
import { showSystemToast } from '@/system-toast';
import { repository } from '@/version-updates';

export default function About() {
  const { data, demo, setSettings } = useLearning();
  function setDeveloperMode(enabled: boolean) {
    return setSettings({ developerModeUnlocked: true, developerMode: enabled });
  }
  async function unlockDeveloperMode() {
    if (data.developerMode) showSystemToast('已处于开发者模式');
    else if (await setDeveloperMode(true)) showSystemToast('开发者模式已开启');
  }
  return <DetailScreen title="关于">
    <View style={{ gap: 6, alignItems: 'center' }}>
      <AppIcon size={88} withBackground />
      <Text style={[s.title, { textAlign: 'center' }]}>厦课</Text>
      <Text style={[s.body, { textAlign: 'center' }]}>把厦门大学分散的功能，装进一个好看的 App 里。</Text>
    </View>
    <RowGroup>
      {!demo && <CurrentVersionRow onUnlock={() => { void unlockDeveloperMode(); }} />}
      {!demo && <SettingRow haptic icon="logo-github" title="GitHub 仓库" description={`github.com/${repository}`} onPress={() => { void Linking.openURL(`https://github.com/${repository}`).catch(() => showSystemToast('无法打开仓库')); }} />}
      {!demo && <AutomaticUpdateRow automatic={data.ready ? data.autoCheckUpdates : undefined} onAutomaticChange={enabled => { void setSettings({ autoCheckUpdates: enabled }); }} />}
      {!demo && <SettingRow haptic icon="document-text-outline" title="查看日志" last={!data.developerModeUnlocked} onPress={() => router.push('/runtime-logs')} />}
      {!demo && data.developerModeUnlocked && <SettingRow icon="code-slash-outline" title="开发者模式" last={!data.developerMode} trailing={<Switch accessibilityLabel="开发者模式" value={data.developerMode}
        onValueChange={withLightFeedback((enabled: boolean) => { void setDeveloperMode(enabled); })} {...settingSwitchColors} />} />}
      {!demo && data.developerMode && <SettingRow icon="search-outline" title="签到码共享" trailing={<Switch accessibilityLabel="签到码共享" value={data.attendanceCodeQuery}
        onValueChange={withLightFeedback((enabled: boolean) => { void setSettings({ attendanceCodeQuery: enabled }); })} {...settingSwitchColors} />} />}
      {!demo && data.developerMode && <SettingRow haptic icon="color-palette-outline" title="外观切换" onPress={() => router.push('/appearance')} />}
      {data.developerMode && <SettingRow haptic icon="flask-outline" title="调试设置" last onPress={() => router.push('/lab')} />}
    </RowGroup>
  </DetailScreen>;
}
