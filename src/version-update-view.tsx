import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState, Linking, Platform, Switch, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import { router, useRootNavigationState } from 'expo-router';
import { withLightFeedback } from './haptics';
import { checkLatestRelease, createVersionPresses, createVersionUpdateChecks, releaseAssetUrl, repository, type AvailableUpdate, type UpdateDownload } from './version-updates';
import { Button, SettingRow, SheetScreen, c, s, settingSwitchColors } from './ui';
import { showSystemToast } from './system-toast';

type SimulatedRelease = AvailableUpdate & { simulated: true };
type UpdateContent = { release: AvailableUpdate | SimulatedRelease } | { download: UpdateDownload };
type UpdateDevice = {
  currentDownload(): Promise<UpdateDownload | null>;
  download(url: string): Promise<UpdateDownload>;
  install(): Promise<void>;
};
const device = Platform.OS === 'android' ? requireOptionalNativeModule<UpdateDevice>('VersionUpdate') : null;
const UpdateContext = createContext<{
  press: (unlock: () => void) => void;
  simulateRelease: () => void;
  content: UpdateContent | null;
  show: (content: UpdateContent) => void;
} | null>(null);

export function VersionUpdateProvider({ automatic, children }: { automatic: boolean; children: ReactNode }) {
  const navigation = useRootNavigationState();
  const [content, setContent] = useState<UpdateContent | null>(null);
  const [presses] = useState(createVersionPresses);
  function report(result: UpdateContent | null, manual: boolean) {
    if (!result) {
      if (manual) showSystemToast('已是最新版本');
    } else if (manual || 'release' in result) {
      setContent(result);
      router.navigate('/version-update');
    }
  }
  const [checks] = useState(() => createVersionUpdateChecks(async (): Promise<UpdateContent | null> => {
    if (!device) throw Error('Update module unavailable');
    const download = await device.currentDownload();
    if (download) return { download };
    const release = await checkLatestRelease(Constants.expoConfig?.version ?? '');
    return release ? { release } : null;
  }, (result, manual) => presses.report(singlePress => report(result, manual || singlePress)),
  manual => presses.report(singlePress => {
    if (manual || singlePress) showSystemToast('检查更新失败');
  }), async () => device?.currentDownload()));
  useEffect(() => {
    if (Platform.OS !== 'android' || !navigation?.key) return;
    void checks.startup(automatic);
  }, [automatic, checks, navigation?.key]);
  useEffect(() => presses.cancel, [presses]);

  function press(unlock: () => void) {
    presses.press(() => { void checks.manual(); }, unlock);
  }
  function simulateRelease() {
    // A pending real result must not replace the selected simulation.
    presses.cancel();
    checks.discardPendingReport();
    report({ release: {
      version: '9.9.9', simulated: true,
      body: '### ✨ 新增\n- 今日页可以查看上课地点。\n\n### 🧩 修复\n- 修复刷新课表后仍显示旧教室的问题。',
    } }, true);
  }
  return <UpdateContext.Provider value={{ press, simulateRelease, content, show: setContent }}>{children}</UpdateContext.Provider>;
}

export function CurrentVersionRow({ onUnlock }: { onUnlock: () => void }) {
  const update = useContext(UpdateContext);
  if (!update || Platform.OS !== 'android') return null;
  const version = Constants.expoConfig?.version;
  return <SettingRow haptic icon="information-circle-outline" title="版本" description={version ? `v${version}` : undefined} trailing={false} onPress={() => update.press(onUnlock)} />;
}

export function AutomaticUpdateRow({ automatic, onAutomaticChange }: {
  automatic: boolean; onAutomaticChange: (enabled: boolean) => void;
}) {
  if (Platform.OS !== 'android') return null;
  return <SettingRow icon="sync-outline" title="自动检查更新" trailing={<Switch accessibilityLabel="自动检查更新" value={automatic} onValueChange={withLightFeedback(onAutomaticChange)} {...settingSwitchColors} />} />;
}

export function VersionUpdateDebugRow() {
  const update = useContext(UpdateContext);
  if (!update) return null;
  return <SettingRow haptic icon="cloud-download-outline" title="模拟发现新版本" onPress={update.simulateRelease} />;
}

function releaseNoteSections(body: string) {
  return body.split(/(?=^ {0,3}#{1,6}[ \t])/m).flatMap(section => {
    const [heading, ...lines] = section.split(/\r?\n/);
    const match = /^ {0,3}(#{2,3})[ \t]+(\S.*?)(?:[ \t]+#+)?[ \t]*$/.exec(heading);
    if (!match || (match[1] === '##' && match[2] !== '本次更新')) return [];
    const items = lines.flatMap(line => {
      const item = /^ {0,3}(?:[-*+]|\d+[.)])[ \t]+(\S.*)$/.exec(line);
      return item ? [item[1].trimEnd()] : [];
    });
    return items.length ? [{ title: match[1] === '###' ? match[2] : undefined, items }] : [];
  });
}

export function VersionUpdateSheet() {
  const update = useContext(UpdateContext);
  const content = update?.content;
  const download = content && 'download' in content ? content.download : null;
  const release = content && 'release' in content ? content.release : null;
  const target = release ?? download;
  const sections = releaseNoteSections(release?.body ?? '');
  const downloaded = download?.status === 'downloaded';
  const [working, setWorking] = useState(false);
  const downloading = download?.status === 'downloading';
  const show = update?.show;
  useEffect(() => {
    if (!downloading || !device || !show) return;
    let active = true;
    let reading = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!active || reading || AppState.currentState !== 'active') return;
      reading = true;
      let finished = false;
      try {
        const current = await device.currentDownload();
        if (active && AppState.currentState === 'active') {
          show({ download: current ?? { ...download, status: 'failed' } });
          finished = current?.status !== 'downloading';
        }
      } catch { /* A subsequent poll can read the system task. */ }
      finally {
        reading = false;
        if (!finished && active && AppState.currentState === 'active') timer = setTimeout(poll, 700);
      }
    };
    const subscription = AppState.addEventListener('change', status => {
      clearTimeout(timer);
      if (status === 'active') void poll();
    });
    void poll();
    return () => { active = false; clearTimeout(timer); subscription.remove(); };
  }, [downloading, show]);

  async function handlePrimaryPress() {
    if (!target || !show || working) return;
    if ('simulated' in target) {
      showSystemToast('模拟版本仅用于验收');
      return;
    }
    if (!device) return;
    setWorking(true);
    try {
      if (downloaded) await device.install();
      else show({ download: await device.download(releaseAssetUrl(target.version)) });
    } catch {
      showSystemToast(downloaded ? '无法打开安装界面' : '下载启动失败');
    } finally {
      setWorking(false);
    }
  }

  return <SheetScreen title="版本更新" height="auto">
    {target && <>
      <Text style={s.title}>厦课 {target.version}</Text>
      {sections.map(({ title, items }, index) => <View key={index} style={{ gap: 4 }}>
        {title && <Text accessibilityRole="header" style={s.sectionTitle}>{title}</Text>}
        {items.map((item, itemIndex) => <Text key={itemIndex} style={s.body}>• {item}</Text>)}
      </View>)}
      {release && <Button secondary label="查看完整说明" onPress={() => {
        void Linking.openURL(`https://github.com/${repository}/releases/tag/v${release.version}`).catch(() => showSystemToast('无法打开完整说明'));
      }} />}
      {downloading ? <>
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: download.progress }} style={{ height: 8, borderRadius: 4, backgroundColor: '#e8dfea', overflow: 'hidden' }}>
          <View style={{ height: 8, width: `${download.progress}%`, backgroundColor: c.accent }} />
        </View>
        <Text style={[s.small, { textAlign: 'center' }]}>{download.progress}%</Text>
      </> : <Button label={downloaded ? '安装' : download?.status === 'failed' ? '重新下载' : '下载'} busy={working} onPress={handlePrimaryPress} />}
    </>}
  </SheetScreen>;
}
