import { HomeworkLimitSlider } from '@/homework-limit';
import { SheetScreen } from '@/ui';

export default function HomeworkLimitSheet() {
  return <SheetScreen title="作业显示数量" height="auto"><HomeworkLimitSlider /></SheetScreen>;
}
