import { useState } from 'react';
import { Text, TextInput } from 'react-native';
import { router } from 'expo-router';
import { useLearning } from '@/learning-context';
import { cleanCode, type Method, type AttendanceResult } from '@/learning-model';
import { Button, Choice, Note, SheetScreen, s } from '@/ui';

const methods = { number: '四位数字码', qr: '二维码', radar: '雷达' } as const;
const outcomes = { success: '签到成功', ended: '签到已结束', failed: '签到失败' } as const;

export default function SimulationSettings() {
  const { data, startSimulation } = useLearning();
  const [code, setCode] = useState('0000');
  const [method, setMethod] = useState<Method>('number');
  const [outcome, setOutcome] = useState<AttendanceResult>('success');

  if (!data.developerMode) return <SheetScreen title="模拟签到" height="auto">
    <Note>请先开启开发者模式。</Note>
  </SheetScreen>;
  return <SheetScreen title="模拟签到" height="auto">
    <Text accessibilityRole="header" style={s.small}>签到方式</Text>
    {(Object.keys(methods) as Method[]).map(key => <Choice key={key} title={methods[key]} selected={method === key} onPress={() => setMethod(key)} />)}
    {method === 'number' && <TextInput value={code} onChangeText={value => setCode(cleanCode(value))} accessibilityLabel="模拟签到码" inputMode="numeric" maxLength={4} placeholder="四位签到码" style={s.detailBox} />}
    <Text accessibilityRole="header" style={s.small}>模拟回执</Text>
    {(Object.keys(outcomes) as AttendanceResult[]).map(key => <Choice key={key} title={outcomes[key]} selected={outcome === key} onPress={() => setOutcome(key)} />)}
    <Button haptic label="发起模拟签到" disabled={method === 'number' && code.length !== 4} onPress={() => {
      if (startSimulation({ method, outcome, code })) router.dismissTo('/');
    }} />
  </SheetScreen>;
}
