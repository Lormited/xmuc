import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { styleSheets } from '@/style-options';
import { DetailScreen, Note, RowGroup, SettingRow } from '@/ui';

export default function Appearance() {
  const { data } = useLearning();
  if (!data.developerMode) return <DetailScreen title="外观切换"><Note>请先在关于页开启开发者模式。</Note></DetailScreen>;
  return <DetailScreen title="外观切换">
    <RowGroup>
      {Object.entries(styleSheets).map(([route, sheet], index, sheets) =>
        <SettingRow key={route} haptic icon={sheet.icon} title={sheet.title} value={sheet.currentLabel(data)}
          last={index === sheets.length - 1} onPress={() => router.push(`/${route}`)} />)}
    </RowGroup>
  </DetailScreen>;
}
