import { useLocalSearchParams, useNavigation } from 'expo-router';
import { View } from 'react-native';
import { useLearning } from '@/learning-context';
import { SwipePages } from '@/swipe-pages';
import { CourseList } from '@/course-list';
import { ResourceBlock, RowGroup, Screen, Segments, TodoRow } from '@/ui';

export default function LearningScreen() {
  const { todos } = useLearning();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const navigation = useNavigation<{ setParams(params: { section: 'homework' | 'courses' }): void }>();
  const page = section === 'courses' ? 1 : 0;
  const selectPage = (index: number) => navigation.setParams({ section: index === 1 ? 'courses' : 'homework' });
  return <Screen tab scroll={false} resource="lnt" title="学习">
    <View style={{ marginHorizontal: 24, marginBottom: 18 }}><Segments labels={['作业', '课程']} index={page} onChange={selectPage} /></View>
    <SwipePages index={page} max={1} onChange={selectPage}>{index => index === 0
      ? <ResourceBlock resource="lnt" emptyTitle="暂无作业"><View style={{ marginHorizontal: 24 }}><RowGroup>{todos.map((todo, i) => <TodoRow key={todo.id} todo={todo} last={i === todos.length - 1} />)}</RowGroup></View></ResourceBlock>
      : <ResourceBlock resource="courses" emptyTitle="暂无课程"><CourseList /></ResourceBlock>}
    </SwipePages>
  </Screen>;
}
