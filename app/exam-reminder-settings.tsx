import { useState } from 'react';
import { useLearning } from '@/learning-context';
import { examOffsets, type ExamOffset } from '@/exams';
import { Button, Choice, SheetScreen } from '@/ui';

const labels = { 15: '15 分钟', 30: '30 分钟', 60: '1 小时', 1440: '1 天' };

export default function ExamReminderSettings() {
  const { data, setSettings } = useLearning();
  const [saveState, setSaveState] = useState<ExamOffset[] | 'saving' | null>(null);
  async function save(offsets: ExamOffset[]) {
    if (saveState === 'saving' || data.loggingIn) return;
    setSaveState('saving');
    const ok = await setSettings({ examOffsets: offsets });
    setSaveState(ok ? null : offsets);
  }
  return <SheetScreen title="考试提醒" height={380}>
    {data.examReminders && examOffsets.map(offset => <Choice key={offset} multiple
      title={'提前 ' + labels[offset]} selected={data.examOffsets.includes(offset)}
      onPress={() => {
        const selected = data.examOffsets.includes(offset);
        if (selected && data.examOffsets.length === 1) return;
        void save(selected ? data.examOffsets.filter(item => item !== offset) : [...data.examOffsets, offset]);
      }} />)}
    {Array.isArray(saveState) && <Button secondary label="重试" onPress={() => void save(saveState)} />}
  </SheetScreen>;
}
