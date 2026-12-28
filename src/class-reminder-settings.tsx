import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Keyboard, Switch, Text, TextInput, View } from 'react-native';
import { useLearning } from './learning-context';
import { withLightFeedback } from './haptics';
import type { GlobalSettings } from './learning';
import { Button, c, SettingRow, settingSwitchColors, s } from './ui';

export function ClassReminderSettingsRows() {
  const { data, setSettings } = useLearning();
  const [draft, setDraft] = useState<string | null>(null);
  const pendingMinutes = useRef<number | null>(null);
  const [changing, setChanging] = useState(false);
  const [retry, setRetry] = useState<Partial<GlobalSettings> | null>(null);
  const requests = useRef({ submitted: 0, feedback: 0 });
  async function save(change: Partial<GlobalSettings>, retrying = false) {
    const request = requests.current;
    const version = ++request.submitted;
    function updateRetry(patch: Partial<GlobalSettings> | null) {
      if (version < request.feedback) return;
      request.feedback = version;
      setRetry(patch);
    }
    const ok = await setSettings(change, {
      skipUnchangedMinutes: !retrying,
      onSave: () => updateRetry(null),
    });
    if (ok === false) updateRetry(change);
  }
  function takeMinutes() {
    const minutes = pendingMinutes.current;
    if (minutes === null) return;
    pendingMinutes.current = null;
    setDraft(null);
    if (minutes >= 1 && minutes <= 999) return minutes;
  }
  function finishEditing() {
    const minutes = takeMinutes();
    if (minutes !== undefined) void save({ classReminderMinutes: minutes });
  }
  const finishOnLeave = useRef(finishEditing);
  useLayoutEffect(() => { finishOnLeave.current = finishEditing; });
  useFocusEffect(useCallback(() => () => finishOnLeave.current(), []));
  function saveAndDismiss(change: Partial<GlobalSettings>, retrying = false) {
    const minutes = takeMinutes();
    // A handled Switch tap keeps the input focused. Consume the draft before dismissing it.
    Keyboard.dismiss();
    return save(minutes === undefined ? change : { ...change, classReminderMinutes: minutes }, retrying);
  }
  async function toggle(enabled: boolean) {
    setChanging(true);
    await saveAndDismiss({ classReminders: enabled });
    setChanging(false);
  }
  return <>
    <SettingRow icon="time-outline" title="课前提醒" last={!data.classReminders}
      trailing={<Switch accessibilityLabel="课前提醒" disabled={changing || data.loggingIn} value={data.classReminders}
        onValueChange={withLightFeedback((enabled: boolean) => { void toggle(enabled); })}
        {...settingSwitchColors} />} />
    {data.classReminders && <SettingRow icon="time-outline" title="提前时间" last trailing={<View style={[s.inline, { alignItems: 'baseline' }]}>
      <TextInput accessibilityLabel="课前提醒提前分钟数" value={draft ?? String(data.classReminderMinutes)}
        inputMode="numeric" keyboardType="number-pad" maxLength={3} selectTextOnFocus editable={!changing}
        onChangeText={text => {
          if (!/^\d{0,3}$/.test(text)) return;
          pendingMinutes.current = Number(text);
          setDraft(text);
        }} onBlur={finishEditing}
        style={[s.body, { minWidth: 54, textAlign: 'right', color: c.ink, paddingVertical: 6 }]} />
      <Text style={s.body}>分钟</Text>
    </View>} />}
    {retry && <Button secondary label="重试课前提醒设置" onPress={() => void saveAndDismiss(retry, true)} />}
  </>;
}
