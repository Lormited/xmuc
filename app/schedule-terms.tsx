import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { showSystemToast } from '@/system-toast';
import { academicTermLabel } from '@/learning-model';
import { Button, Icon, SheetScreen, Tap, c, s } from '@/ui';

export default function ScheduleTerms() {
  const { data, loadScheduleTerms, selectScheduleTerm } = useLearning();
  const [failed, setFailed] = useState(false);
  async function readTerms(active = () => true) {
    setFailed(false);
    try {
      const success = await loadScheduleTerms();
      if (active()) setFailed(!success);
    } catch (error) {
      if (active()) {
        showSystemToast((error as Error).message);
        setFailed(true);
      }
    }
  }
  useEffect(() => {
    let active = true;
    void readTerms(() => active);
    return () => { active = false; };
  }, [loadScheduleTerms]);
  const selected = data.temporarySchedule?.jwTermCode ?? data.schedule?.jwTermCode;
  return <SheetScreen title="选择学期" height="auto">
    {data.scheduleTerms?.map(term => <Tap haptic key={term.jwTermCode} role="radio" label={academicTermLabel(term.jwTermCode)}
      accessibilityState={{ checked: selected === term.jwTermCode }}
      style={[s.between, { minHeight: 48, paddingHorizontal: 12 }]}
      onPress={() => { router.back(); void selectScheduleTerm(term.jwTermCode); }}>
      <Text style={s.rowLabel}>{academicTermLabel(term.jwTermCode)}</Text>
      {selected === term.jwTermCode && <Icon name="checkmark" color={c.accent} size={22} />}
    </Tap>)}
    {!data.scheduleTerms && (failed
      ? <Button label="重试读取学期" onPress={() => void readTerms()} />
      : <View style={[s.inline, { minHeight: 48 }]}><ActivityIndicator color={c.accent} /><Text style={s.body}>正在读取学期</Text></View>)}
    {data.scheduleTerms?.length === 0 && <Text style={s.body}>暂无开放学期</Text>}
  </SheetScreen>;
}
