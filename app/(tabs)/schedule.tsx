import { useCallback, useMemo } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useLearning } from '@/learning-context';
import { groupSessions, type Course, type Session, type SessionGroup } from '@/learning-model';
import { Icon, ResourceBlock, Screen, Tap, c, s } from '@/ui';

import { SwipePages } from '@/swipe-pages';

const ROW = 68;
export default function Schedule() {
  const { data, demo, week, selectWeek, scheduleTimetable: timetable, currentScheduleWeek, syncScheduleDay, returnToCurrentSchedule } = useLearning();
  const temporaryTerm = data.temporarySchedule?.jwTermCode;
  const title = '第 ' + week + ' 周' + (temporaryTerm ? ' · ' + timetable.name : '');
  useFocusEffect(useCallback(() => {
    syncScheduleDay();
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') syncScheduleDay(); });
    return () => subscription.remove();
  }, [syncScheduleDay]));
  const grid = <SwipePages key={`${data.account?.lntId}:${temporaryTerm ?? data.schedule?.jwTermCode}`} index={week} min={timetable.minWeek} max={timetable.weeks} onChange={selectWeek}>{week => <WeekGrid week={week} />}</SwipePages>;
  return <Screen tab scroll={false} resource="jw" allowRefresh={false} headerGap={6} title={title}
    headerAction={data.account && <View style={s.inline}>
      {(temporaryTerm || week !== currentScheduleWeek || data.scheduleTermLoading) && <Tap haptic label="回到当前周" onPress={returnToCurrentSchedule} style={[s.iconButton, { backgroundColor: 'transparent' }]}><Icon name="today-outline" size={23} /></Tap>}
      {!demo && data.authenticated && <Tap haptic label="选择学期" onPress={() => router.push('/schedule-terms')} style={[s.iconButton, { backgroundColor: 'transparent' }]}><Icon name="calendar-outline" size={23} /></Tap>}
    </View>}
    titleProps={{
    accessibilityRole: 'adjustable', accessibilityLabel: '课表，' + title, accessibilityValue: { min: timetable.minWeek, max: timetable.weeks, now: week, text: title },
    accessibilityActions: [{ name: 'increment', label: '下一周' }, { name: 'decrement', label: '上一周' }],
    onAccessibilityAction: event => selectWeek(week + (event.nativeEvent.actionName === 'increment' ? 1 : -1)),
  }}>
    {data.scheduleTermLoading && <View style={[s.inline, { justifyContent: 'center', marginBottom: 6 }]}><ActivityIndicator color={c.accent} /><Text accessibilityLiveRegion="polite" style={s.small}>正在加载学期课表</Text></View>}
    {temporaryTerm ? grid : <ResourceBlock resource="jw">{grid}</ResourceBlock>}
  </Screen>;
}
function WeekGrid({ week }: { week: number }) {
  const { data, scheduleTimetable: timetable, scheduleDay } = useLearning();
  const term = data.temporarySchedule?.jwTermCode;
  const periods = timetable.periods;
  const days = timetable.weekDays(week, scheduleDay).slice(0, data.showWeekends ? 7 : 5);
  const groupsByDay = useMemo(() => {
    const days: SessionGroup[][] = Array.from({ length: 7 }, () => []);
    for (const group of groupSessions(timetable.sessionsForWeek(week))) days[group.day].push(group);
    return days;
  }, [timetable, week]);
  return <View style={{ marginRight: 8 }}>
        <View style={t.dayHeader}>
          <View style={{ width: 36 }} />
          {days.map((day, index) => <View key={index} style={t.day}>
            <View accessibilityLabel={day.today ? '今天，周' + day.label + '，' + day.month + '月' + day.date + '日' : undefined} accessible={day.today} style={t.dateCell}>
              <Text style={[t.dayText, day.today && t.todayText]}>周{day.label}</Text>{day.month !== undefined && <Text style={[t.dayText, day.today && t.todayText]}>{String(day.month).padStart(2, '0')}/{String(day.date).padStart(2, '0')}</Text>}
              {day.today && <View style={t.todayLine} />}
            </View>
          </View>)}
        </View>
        <View style={{ height: ROW * periods.length, flexDirection: 'row' }}>
          <View style={{ width: 36 }}>{periods.map((period, index) => <View key={index} style={t.period}>
            <Text style={t.periodNumber}>{index + 1}</Text><View style={{ alignItems: 'center', gap: 1 }}><Text style={t.periodTime}>{period[0]}</Text><Text style={t.periodTime}>{period[1]}</Text></View>
          </View>)}</View>
          {days.map((_, day) => <View key={day} style={{ flex: 1 }}>
            {periods.map((_, row) => <View key={row} style={[t.gridLine, { top: row * ROW }]} />)}
            <View pointerEvents="none" style={t.verticalLine} />
            {groupsByDay[day].map(group => {
              const count = group.sessions.length;
              const folded = count > 1 && data.conflictStyle !== 'stack';
              const visible = folded ? group.sessions : group.sessions.slice(0, 3);
              const lessons = visible.map(session => ({ session, course: timetable.courseFor(session.courseId, session)! }));
              const { session: first, course } = lessons[0];
              const depth = Math.min(count - 1, 2);
              return <Tap haptic key={first.id} label={count > 1 ? '周' + days[day].label + '，第' + (group.start + 1) + '至' + group.end + '节，' + count + '门课程重叠，查看全部' : course.title + '，周' + days[day].label + '，第' + (first.start + 1) + '至' + (first.start + first.length) + '节'}
                onPress={() => router.push(count > 1
                  ? { pathname: '/conflicts', params: { session: first.id, week, ...(term ? { term } : {}) } }
                  : { pathname: '/course', params: { id: course.id, ...(term ? { term } : {}) } })}
                style={{ position: 'absolute', top: group.start * ROW + 3, height: (group.end - group.start) * ROW - 6, left: 2, right: 2 }}>
                {folded ? <ConflictCourses lessons={lessons} showRooms={!data.showWeekends} /> : <>
                  {lessons.slice(1).reverse().map(({ session, course }, index, layers) => <View key={session.id} pointerEvents="none" style={[t.course, { backgroundColor: course.tint, top: (layers.length - index) * 6, left: (layers.length - index) * 5 }]} />)}
                  <View pointerEvents="none" style={[t.course, { backgroundColor: course.tint, right: depth * 5, bottom: depth * 6 }]}>
                    <SessionLabel session={first} course={course} />
                  </View>
                </>}
              </Tap>;
            })}
          </View>)}
        </View>
      </View>;
}
function ConflictCourses({ lessons, showRooms }: { lessons: { session: Session; course: Course }[]; showRooms: boolean }) {
  return <View pointerEvents="none" style={[t.course, t.fold]}>
    {lessons.map(({ session, course }, index) => <View key={session.id} style={[t.conflictPart, t.foldPart, { backgroundColor: course.tint, marginTop: index ? -8 : 0, marginLeft: index % 2 ? 7 : 0, marginRight: index % 2 ? 0 : 7, zIndex: index }]}>
        <SessionLabel session={session} course={course} compact showRoom={showRooms} />
      </View>)}
  </View>;
}
function SessionLabel({ session, course, compact = false, showRoom = true }: { session: Session; course: Course; compact?: boolean; showRoom?: boolean }) {
  return <><Text style={[t.courseName, compact && { fontSize: 11, lineHeight: 14 }]} numberOfLines={3}>{course.title}</Text>
    {showRoom && <Text style={[t.room, compact && { fontSize: 9, lineHeight: 12 }]} numberOfLines={compact ? 1 : 2}>{(session.room ?? course.room).replace('教学楼 ', '').replace('二号楼 ', '2-')}</Text>}</>;
}
const t = StyleSheet.create({
  dayHeader: { flexDirection: 'row', minHeight: 52, alignItems: 'center', marginBottom: 6 },
  day: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  dateCell: { width: '100%', maxWidth: 48, minHeight: 46, alignItems: 'center', justifyContent: 'center', gap: 2 },
  todayLine: { position: 'absolute', bottom: -2, height: 3, width: 18, borderRadius: 2, backgroundColor: c.icon },
  todayText: { color: c.ink, fontWeight: '600' },
  dayText: { fontSize: 12, lineHeight: 17, fontWeight: '500', color: c.muted, fontVariant: ['tabular-nums'] },
  period: { height: ROW, alignItems: 'center', justifyContent: 'center', gap: 5 },
  periodNumber: { fontSize: 16, lineHeight: 20, fontWeight: '500', color: c.ink, textAlign: 'center' },
  periodTime: { fontSize: 9, lineHeight: 12, color: c.muted, fontVariant: ['tabular-nums'], textAlign: 'center' },
  gridLine: { position: 'absolute', left: 0, right: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(166,146,177,.13)' },
  verticalLine: { position: 'absolute', top: 0, bottom: 0, left: 0, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: 'rgba(166,146,177,.10)' },
  course: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, padding: 6, borderRadius: 12, borderCurve: 'continuous', gap: 6, overflow: 'hidden' },
  courseName: { fontSize: 12, lineHeight: 17, fontWeight: '600', color: c.ink },
  room: { fontSize: 10, lineHeight: 14, color: c.secondary },
  conflictPart: { flex: 1, minHeight: 0, gap: 3 },
  fold: { padding: 0, gap: 0, overflow: 'visible' },
  foldPart: { borderRadius: 10, borderCurve: 'continuous', paddingHorizontal: 5, paddingVertical: 6, boxShadow: '0 3px 7px rgba(83,55,95,.07)' },
});
