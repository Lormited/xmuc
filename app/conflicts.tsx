import { useEffect, useMemo } from 'react';
import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useLearning } from '@/learning-context';
import { groupSessions, sessionTime } from '@/learning-model';
import { Glass, Icon, SheetScreen, Tap, s } from '@/ui';
import { showSystemToast } from '@/system-toast';

export default function Conflicts() {
  const { session, week: param, term } = useLocalSearchParams<{ session: string; week?: string; term?: string }>();
  const { data, timetableForTerm } = useLearning();
  const timetable = timetableForTerm(term);
  const week = Number(param ?? timetable?.currentWeek ?? 1);
  const group = useMemo(() => timetable && groupSessions(timetable.sessionsForWeek(week)).find(item => item.sessions.some(value => value.id === session)),
    [timetable, week, session]);
  const unavailable = !data.account || !group || !timetable;
  useEffect(() => { if (data.ready && unavailable) showSystemToast('课程不可用'); }, [data.ready, unavailable]);
  return <SheetScreen title="重叠课程" height={Math.min(620, 104 + (group?.sessions.length ?? 1) * 154)}>
    {!unavailable && <>
      <Text style={s.body}>周{timetable.weekDays(week)[group.day].label} · 第 {week} 周</Text>
      {group.sessions.map(item => {
        const course = timetable.courseFor(item.courseId, item)!;
        return <Tap haptic key={item.id} label={'查看' + course.title + '课程详情'} onPress={() => router.dismissTo({ pathname: '/course', params: { id: course.id, ...(term ? { term } : {}) } })}>
          <Glass style={{ padding: 18, gap: 8, borderRadius: 22, backgroundColor: course.tint }}>
            <View style={[s.between, { gap: 8 }]}><Text selectable style={[s.rowLabel, { flex: 1 }]}>{course.title}</Text><Icon name="chevron-forward" size={16} /></View>
            <Text style={s.todoMeta}>{sessionTime(item)} · 第 {item.start + 1}—{item.start + item.length} 节</Text>
            <Text selectable style={s.todoMeta}>{course.teacher} · {item.room ?? course.room}</Text>
          </Glass>
        </Tap>;
      })}
    </>}
  </SheetScreen>;
}
