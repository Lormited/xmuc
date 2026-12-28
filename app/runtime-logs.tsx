import { useCallback, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { runtimeLogs } from '@/runtime-logs';
import { Button, Note, Screen, s } from '@/ui';
import { showSystemToast } from '@/system-toast';

export default function RuntimeLogs() {
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (action: '读取' | '清空' | '分享') => {
    if (!runtimeLogs) return;
    setBusy(true);
    try {
      if (action === '读取') setLines((await runtimeLogs.readRuntimeLogs()).split('\n').filter(Boolean).reverse());
      else if (action === '清空') {
        await runtimeLogs.clearRuntimeLogs();
        setLines([]);
      } else await runtimeLogs.shareRuntimeLogs();
    } catch { showSystemToast(action + '日志失败'); }
    finally { setBusy(false); }
  }, []);
  useFocusEffect(useCallback(() => { void run('读取'); }, [run]));

  return <Screen title="运行日志" back scroll={false}>
    <View style={{ paddingHorizontal: 24, gap: 10, flex: 1 }}>
      {!runtimeLogs ? <Note>当前环境不支持本机运行日志。</Note> : <>
        <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Button secondary disabled={busy} label="刷新" onPress={() => void run('读取')} />
          <Button secondary disabled={busy} label="清空" onPress={() => void run('清空')} />
          <Button disabled={busy} label="分享 TXT" onPress={() => void run('分享')} />
        </View>
        <FlatList data={lines} keyExtractor={(_, index) => String(index)} renderItem={({ item }) => <Text selectable style={[s.small, { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#eee7f4' }]}>{item}</Text>}
          ListEmptyComponent={<Text style={s.body}>{busy ? '正在读取' : '暂无运行日志'}</Text>} contentContainerStyle={{ paddingBottom: 24 }} />
      </>}
    </View>
  </Screen>;
}
