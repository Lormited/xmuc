import { useEffect, useMemo } from 'react';
import { Clipboard, Image, Linking, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useLearning } from '@/learning-context';
import { Button, DetailScreen, Note, Tap, s } from '@/ui';
import { lightFeedback } from '@/haptics';
import { usePressGuard } from '@/press-guard';
import { showSystemToast } from '@/system-toast';

function openQQGroup(digits: string) {
  void Linking.openURL(`mqqapi://card/show_pslcard?src_type=internal&version=1&uin=${digits}&card_type=group&source=qrcode`)
    .catch(() => showSystemToast('无法打开 QQ'));
}

function copyQQGroup(digits: string) {
  Clipboard.setString(digits);
  lightFeedback();
  showSystemToast('已复制');
}

export default function CourseDetail() {
  const { id, term } = useLocalSearchParams<{ id: string; term?: string }>();
  const { data, timetableForTerm } = useLearning();
  const timetable = timetableForTerm(term);
  const detail = useMemo(() => {
    const course = timetable?.courseFor(id);
    return course && timetable && { course, arrangements: timetable.courseArrangements(id), termName: timetable.name };
  }, [timetable, id]);
  const unavailable = !data.account || !detail;
  useEffect(() => { if (data.ready && unavailable) showSystemToast('课程不可用'); }, [data.ready, unavailable]);
  const group = detail?.course.qqGroup;
  const [groupMatch, extraNumber] = group?.matchAll(/[0-9０-９]{6,}/g) ?? [];
  const groupNumber = !extraNumber && groupMatch && groupMatch[0].length <= 10
    ? { text: groupMatch[0], digits: groupMatch[0].normalize('NFKC'), start: groupMatch.index }
    : undefined;
  const groupPress = usePressGuard(() => { if (groupNumber) openQQGroup(groupNumber.digits); });
  if (unavailable) return <DetailScreen title="课程详情"><Button label="返回学习" onPress={() => router.dismissTo({ pathname: '/learning', params: { section: 'courses' } })} /></DetailScreen>;
  const { course, arrangements, termName } = detail;
  return <DetailScreen title="课程详情">
    <Text selectable style={s.title}>{course.title}</Text>
    <View style={s.detailBox}>
      <View style={s.detailLine}><Text style={s.small}>任课教师</Text><Text selectable style={s.rowLabel}>{course.teacher || '未提供'}</Text></View>
      <View style={s.detailLine}><Text style={s.small}>授课学期</Text><Text selectable style={s.rowLabel}>{termName}</Text></View>
      {group && <View style={s.detailLine}>
        <Text style={s.small}>课程群号</Text>
        <Text style={s.rowLabel}>{groupNumber ? <>
          {group.slice(0, groupNumber.start)}
          <Text {...groupPress} accessibilityRole="link" accessibilityHint="长按复制群号" style={{ textDecorationLine: 'underline' }}
            onLongPress={() => copyQQGroup(groupNumber.digits)}>{groupNumber.text}</Text>{'\u2060'}
          {/* Inline views sit above the text baseline on Android. */}
          <Tap label="打开 QQ 群名片" role="link" accessibilityHint="长按复制群号"
            style={{ width: 24, height: 18, alignItems: 'center', justifyContent: 'center', transform: [{ translateY: 4 }] }}
            onPress={() => openQQGroup(groupNumber.digits)} onLongPress={() => copyQQGroup(groupNumber.digits)}>
            <Image source={require('../assets/qq.png')} style={{ width: 15, height: 18 }} resizeMode="contain" accessible={false} />
          </Tap>
          {group.slice(groupNumber.start + groupNumber.text.length)}
        </> : group}</Text>
      </View>}
    </View>
    <View style={s.detailBox}>
      <Text style={s.rowLabel}>上课时间</Text>
      {arrangements.length === 0 ? <Note>暂无本学期排课</Note> : arrangements.map(item => {
        const firstSection = item.start + 1;
        const sections = item.length === 1 ? firstSection : firstSection + '-' + (item.start + item.length);
        return <View key={JSON.stringify([item.day, item.start, item.length, item.time, item.room, item.weeks])} style={s.detailLine}>
          <Text selectable style={s.rowLabel}>{'周' + ['一', '二', '三', '四', '五', '六', '日'][item.day] + ' ' + item.time.replace(/\b0(?=\d:)/g, '')}</Text>
          <Text selectable style={s.body}>{item.room || '教室未提供'}</Text>
          <Text selectable style={s.small}>{item.weeks.join('、') + ' 第' + sections + '节'}</Text>
        </View>;
      })}
    </View>
  </DetailScreen>;
}
