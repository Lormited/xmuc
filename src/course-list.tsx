import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from './learning-context';
import { Icon, Tap, c, s } from './ui';

export function CourseList({ preview = false }: { preview?: boolean }) {
  const { data, timetable } = useLearning();
  const grid = data.courseStyle === 'grid';
  const courses = preview ? data.courses.slice(0, 2) : data.courses;
  const items = preview && !courses.length ? [undefined] : courses;
  return <View style={[{ marginHorizontal: preview ? 0 : 24 }, grid && k.grid]}>{items.map(course => {
    const style = grid ? k.card : k.row;
    const content = <>
      {!grid && <View style={s.todoIcon}><Icon name="book-outline" size={21} color="#8b759f" /></View>}
      <View style={{ flex: 1, minWidth: 0, gap: grid ? 16 : 7, justifyContent: 'space-between' }}>
        <Text style={[k.title, grid && k.gridTitle]} numberOfLines={grid ? 3 : 2}>{course?.name ?? '课程名称'}</Text>
        <Text style={k.teacher} numberOfLines={1}>{course ? timetable.courseFor(String(course.id))?.teacher : '授课教师'}</Text>
      </View>
      {!grid && <Icon name="chevron-forward" size={14} />}
    </>;
    return preview || !course ? <View key={course?.id ?? 'preview'} style={style}>{content}</View>
      : <Tap haptic key={course.id} label={'查看课程：' + course.name} onPress={() => router.push({ pathname: '/course', params: { id: String(course.id) } })} style={style}>{content}</Tap>;
  })}</View>;
}
const k = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  card: { width: '48%', minHeight: 152, padding: 18, borderRadius: 24, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,.56)', borderWidth: 1, borderColor: 'rgba(255,255,255,.82)' },
  row: { minHeight: 92, paddingVertical: 20, flexDirection: 'row', alignItems: 'center', gap: 16 },
  title: { fontSize: 16, lineHeight: 24, fontWeight: '600', color: c.ink, letterSpacing: 0 },
  gridTitle: { fontSize: 17, lineHeight: 25 },
  teacher: { fontSize: 13, lineHeight: 20, color: c.muted },
});
