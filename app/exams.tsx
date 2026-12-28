import { Text, View } from 'react-native';
import { useLearning } from '@/learning-context';
import { dateTimeLabel } from '@/learning-model';
import { AccountCard, Button, Glass, Screen, StateCard, s } from '@/ui';

export default function Exams() {
  const { data, refreshExams } = useLearning();
  const { account, authenticated, exams, examRefreshing, examMessage } = data;
  return <Screen back title="考试安排">
    <View style={{ marginHorizontal: 24, marginBottom: 16 }}>
      <Button secondary label="刷新考试安排" busy={examRefreshing} disabled={!authenticated || data.loggingIn} onPress={refreshExams} />
    </View>
    {account ? <View style={{ marginHorizontal: 24, gap: 16 }}>
      {exams?.rows.map(exam => <Glass key={exam.id} style={{ padding: 20, gap: 10 }}>
        <Text selectable style={s.rowLabel}>{exam.course}</Text>
        <Text selectable style={s.body}>{dateTimeLabel(exam.date, exam.time)}</Text>
        <Text selectable style={s.small}>{exam.room || '地点待定'}</Text>
      </Glass>)}
      {!examRefreshing && !exams?.rows.length &&
        <StateCard icon="calendar-outline" title={examMessage ?? (exams ? '暂无已排考试' : '尚未获取考试安排')} />}
    </View> : <AccountCard />}
  </Screen>;
}
