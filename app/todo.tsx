import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Directory } from 'expo-file-system';
import { useLocalSearchParams } from 'expo-router';
import { useLearning } from '@/learning-context';
import { downloadableHomeworkUpload, homeworkText, todoDetail, type HomeworkUpload } from '@/learning';
import { schoolLearning } from '@/school-reminder-device';
import { DetailScreen, Icon, c, s } from '@/ui';
import { showSystemToast } from '@/system-toast';

function attachmentSize(bytes: number) {
  const megabytes = bytes >= 1024 * 1024;
  if (bytes > 0 && bytes < 11) return '<0.01 KB';
  return `${Number((bytes / (megabytes ? 1024 * 1024 : 1024)).toFixed(2))} ${megabytes ? 'MB' : 'KB'}`;
}

export default function TodoDetail() {
  const { id, accountId } = useLocalSearchParams<{ id: string; accountId?: string }>();
  const { data, demo } = useLearning();
  const [downloading, setDownloading] = useState(false);
  const todo = todoDetail(data, id, accountId);
  const unavailable = !data.account || !todo;
  useEffect(() => { if (data.ready && unavailable) showSystemToast('作业不可用'); }, [data.ready, unavailable]);
  async function download(upload: HomeworkUpload) {
    setDownloading(true);
    try {
      const directory = await Directory.pickDirectoryAsync();
      const bytes = await schoolLearning.readHomeworkUpload(id, accountId, upload.reference_id);
      const name = upload.name.replace(/[\\/\u0000-\u001f]/g, '_').trim();
      if (!name || name === '.' || name === '..') throw Error('INVALID_RESPONSE');
      if (directory.list().some(item => item.name === name)) throw Error('INVALID_RESPONSE');
      const file = directory.createFile(name, 'application/octet-stream');
      try { await file.write(bytes); }
      catch (error) { file.delete(); throw error; }
      showSystemToast('附件已保存');
    } catch (error) {
      showSystemToast((error as { code?: string })?.code === 'NETWORK' ? '网络连接失败' : '附件未保存');
    }
    finally { setDownloading(false); }
  }
  if (unavailable) return <DetailScreen title="作业详情">{null}</DetailScreen>;
  const { deadline, detail } = todo;
  const uploads = detail?.uploads ?? [];
  const hasUploads = uploads.length > 0;
  const description = detail ? homeworkText(detail.description) : '';
  return <DetailScreen title="作业详情">
    <Text selectable style={s.title}>{todo.title}</Text><Text selectable style={s.body}>{todo.course}</Text>
    {(deadline || hasUploads || !!description) && <View style={s.detailBox}>
      {deadline && <View style={s.detailLine}><Text accessibilityRole="header" style={s.small}>截止时间</Text><Text selectable style={s.rowLabel}>{deadline}</Text></View>}
      {hasUploads && <View style={s.detailLine}><Text accessibilityRole="header" style={s.small}>附件</Text>
        {uploads.map(upload => <View key={upload.reference_id} style={[s.between, { gap: 12 }]}>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}><Text selectable style={s.rowLabel}>{upload.name}</Text><Text style={s.small}>{attachmentSize(upload.size)}</Text></View>
          {!demo && downloadableHomeworkUpload(upload) ? <Pressable accessibilityRole="button" accessibilityLabel={`下载 ${upload.name}`} disabled={downloading || !data.authenticated} onPress={() => void download(upload)} style={[s.inline, { minHeight: 44, gap: 5, opacity: downloading || !data.authenticated ? 0.5 : 1 }]}>
            <Icon name="download-outline" color={c.accent} size={20} /><Text style={s.actionText}>{downloading ? '下载中…' : '下载'}</Text>
          </Pressable> : <Text style={s.small}>不可下载</Text>}
        </View>)}
      </View>}
      {!!description && <View style={s.detailLine}><Text accessibilityRole="header" style={s.small}>正文</Text><Text selectable style={s.rowLabel}>{description}</Text></View>}
    </View>}
  </DetailScreen>;
}
