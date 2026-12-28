import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { router } from 'expo-router';
import { CourseList } from './course-list';
import { useLearning } from './learning-context';
import { styleSheets } from './style-options';
import { Button, Choice, RowGroup, SheetScreen, TodoRow, s } from './ui';

function StylePage({ route, children }: { route: keyof typeof styleSheets; children?: ReactNode }) {
  const sheet = styleSheets[route];
  const { data, setSettings } = useLearning();
  if ('developerOnly' in sheet && !data.developerMode) {
    return <SheetScreen title={sheet.title}><Text style={s.body}>请先开启开发者模式。</Text></SheetScreen>;
  }
  return <SheetScreen title={sheet.title} height={sheet.height}>
    {Object.entries(sheet.labels).map(([value, label]) =>
      <Choice key={value} title={label} selected={data[sheet.key] === value}
        onPress={() => void setSettings({ [sheet.key]: value })} />)}
    {'action' in sheet && <Button haptic secondary label={sheet.action.label} onPress={() => router.dismissTo(sheet.action.target)} />}
    {children && <Text style={[s.sectionTitle, { marginTop: 16, marginBottom: 4 }]}>预览</Text>}
    {children}
  </SheetScreen>;
}

export const AccountCardStyles = () => <StylePage route="debug-choice" />;
export const ConflictStyles = () => <StylePage route="conflict-styles" />;
export const CourseStyles = () => <StylePage route="course-styles"><CourseList preview /></StylePage>;

export function ListStyles() {
  const examples = useLearning().todos.slice(0, 3);
  return <StylePage route="list-styles">
    <RowGroup>
      {examples.length ? examples.map((todo, index) =>
        <TodoRow key={todo.id} preview todo={todo} last={index === examples.length - 1} />
      ) : <TodoRow preview last />}
    </RowGroup>
  </StylePage>;
}
