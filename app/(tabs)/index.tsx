import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { methodLabel, schoolClock, todayAttendanceLabel, type Course, type Method } from '@/learning-model';
import { currentCourseIndex, schoolWeekday } from '@/schedule';
import { todayAttendanceStatuses } from '@/learning';
import { TodayCourseCard } from '@/today-course-card';
import { AccountCard, Glass, Icon, ResourceBlock, RowGroup, Screen, Section, Tap, TodayEmptyCard, TodoRow, c, s } from '@/ui';

export default function Today() {
  const { data, simulations, todayDate, todos: list, timetable } = useLearning();
  const { width } = useWindowDimensions();
  const [carouselWidth, setCarouselWidth] = useState(width);
  const carousel = useRef<ScrollViewInstance>(null);
  const contentWidth = useRef<number | null>(null);
  const { today, courseIndex } = useMemo(() => {
    const week = timetable.weekFor(todayDate);
    const day = schoolWeekday(todayDate);
    const today = timetable.sessionsForWeek(week).filter(item => item.day === day).sort((a, b) => a.start - b.start);
    return { today, courseIndex: currentCourseIndex(today, todayDate) };
  }, [timetable, todayDate]);
  const statuses = useMemo(() => todayAttendanceStatuses(today, data.history, data.rollcalls, todayDate, data.rollcallsAt),
    [today, data.history, data.rollcalls, todayDate, data.rollcallsAt]);
  const title = schoolClock(todayDate).toLocaleDateString('zh-CN', { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'long' }).replace(/\s*星期/, ' 星期');
  const hasAttendance = simulations.length > 0 || data.rollcalls.length > 0;
  const courseId = today[courseIndex]?.id;
  const cardWidth = Math.min(carouselWidth - 84, 300);
  const offset = Math.max(0, courseIndex) * (cardWidth + 12);
  const centerCourse = useCallback(() => carousel.current?.scrollTo({ x: offset, animated: false }), [offset]);
  useEffect(() => { contentWidth.current = null; centerCourse(); }, [centerCourse, courseId, todayDate]);
  function attendanceCard(params: { id: string } | { simulationId: string }, method: Method, name: string, course?: Course) {
    return <Tap haptic key={'id' in params ? 'school:' + params.id : 'local:' + params.simulationId} label={name + '，' + methodLabel[method] + '，去签到'} onPress={() => router.push({ pathname: '/attendance', params })}>
        <Glass style={{ padding: 14, minHeight: 72, flexDirection: 'row', gap: 12, alignItems: 'center', borderRadius: 22 }}>
          <View style={{ width: 36, height: 36, borderRadius: 13, backgroundColor: course?.tint ?? c.pale, alignItems: 'center', justifyContent: 'center' }}><Icon name={method === 'number' ? 'keypad-outline' : method === 'qr' ? 'scan-outline' : 'locate-outline'} size={20} color={course?.color ?? c.icon} /></View>
          <View style={{ flex: 1, gap: 4 }}><Text style={s.todoTitle} numberOfLines={1}>{name}</Text><Text style={s.todoMeta}>{methodLabel[method]}</Text></View>
          <View style={{ backgroundColor: '#eee5f3', borderRadius: 16, minHeight: 40, paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 12, color: c.secondary, fontWeight: '600' }}>去签到</Text></View>
        </Glass>
    </Tap>;
  }
  const attendanceCards = hasAttendance && <View style={{ marginHorizontal: 24, marginTop: data.account && data.scheduleAt !== null ? 2 : 22, marginBottom: 22, gap: 10 }}>
    {simulations.map(simulation => attendanceCard({ simulationId: simulation.id }, simulation.method, '模拟签到'))}
    {data.rollcalls.map(item => {
      const course = timetable.courseFor(item.courseId);
      return attendanceCard({ id: item.id }, item.method, item.title ?? course?.title ?? '签到活动', course);
    })}
  </View>;
  if (!data.account) return <Screen tab title={title}>
    {attendanceCards}
    <AccountCard />
  </Screen>;
  const preview = data.homeworkLimit === 'all' ? list : list.slice(0, data.homeworkLimit);
  return <Screen tab resource="jw" title={title}>
    <Section title="今日课程" action="全部课表" onPress={() => router.navigate('/schedule')} />
    <ResourceBlock resource="jw">
      {courseId ? <ScrollView ref={carousel} onLayout={event => setCarouselWidth(event.nativeEvent.layout.width)} onContentSizeChange={width => {
        if (contentWidth.current === width) return;
        contentWidth.current = width;
        centerCourse();
      }}
        horizontal directionalLockEnabled nestedScrollEnabled bounces overScrollMode="always" showsHorizontalScrollIndicator={false} snapToInterval={cardWidth + 12} decelerationRate="fast" contentContainerStyle={{ paddingHorizontal: (carouselWidth - cardWidth) / 2, gap: 12, paddingBottom: 20 }}>
        {today.map(session => {
          const course = timetable.courseFor(session.courseId, session)!;
          const status = statuses.get(session.id) ?? 'not-started';
          return <Tap haptic key={session.id} label={'查看' + course.title + '课程详情，' + todayAttendanceLabel[status]} onPress={() => router.push({ pathname: '/course', params: { id: course.id } })}>
            <TodayCourseCard session={session} course={course} width={cardWidth} attendance={status} />
          </Tap>;
        })}
      </ScrollView> : <TodayEmptyCard title="今天没有课程" />}
    </ResourceBlock>
    {attendanceCards}
    <View style={{ marginTop: (list.length || hasAttendance) ? 23 : 43 }}>
      <Section title="作业" action="查看全部" onPress={() => router.navigate({ pathname: '/learning', params: { section: 'homework' } })} />
    </View>
    <ResourceBlock resource="lnt" emptyTitle="暂无作业">
      <View style={{ marginHorizontal: 24 }}><RowGroup>{preview.map((todo, index) => <TodoRow key={todo.id} todo={todo} flushTop={index === 0} last={index === preview.length - 1} />)}</RowGroup></View>
    </ResourceBlock>
  </Screen>;
}
