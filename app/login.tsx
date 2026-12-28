import { useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';
import { router, useNavigation, usePreventRemove } from 'expo-router';
import { useLearning } from '@/learning-context';
import { Button, Glass, Note, Screen, c, s } from '@/ui';

export default function Login() {
  const { data, login } = useLearning();
  const navigation = useNavigation();
  const allowRemove = usePreventRemove(data.loggingIn);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [succeeded, setSucceeded] = useState(false);
  const disabled = !data.ready || !username.trim() || !password || succeeded;
  async function submit() {
    if (disabled || data.loggingIn) return;
    Keyboard.dismiss();
    const ok = await login({ username: username.trim(), password });
    if (ok) {
      setSucceeded(true);
      setPassword('');
      allowRemove();
      if (navigation.isFocused()) router.dismissTo('/');
    }
  }
  return <Screen back title="学校统一登录" showStatus={false}>
    <Glass style={{ marginHorizontal: 24, padding: 20, gap: 16 }}>
      <View style={s.detailLine}>
        <Text style={s.rowLabel}>学号</Text>
        <TextInput accessibilityLabel="学号" placeholder="请输入学号" autoComplete="username" autoCapitalize="none" autoCorrect={false}
          style={field} editable={!data.loggingIn && !succeeded} value={username} onChangeText={setUsername} />
      </View>
      <View style={s.detailLine}>
        <Text style={s.rowLabel}>密码</Text>
        <TextInput accessibilityLabel="密码" placeholder="请输入统一认证密码" autoComplete="current-password" secureTextEntry
          style={field} editable={!data.loggingIn && !succeeded} value={password} onChangeText={setPassword} />
      </View>
      {succeeded && <Note tone="success">登录成功</Note>}
      {data.loggingIn && <Text accessibilityLiveRegion="polite" style={s.body}>{data.loginProgress ?? '正在登录'}</Text>}
      <Button label="登录" busy={data.loggingIn} disabled={disabled} onPress={submit} />
    </Glass>
  </Screen>;
}

const field = { backgroundColor: '#fff', color: c.ink, borderRadius: 14, paddingHorizontal: 14, minHeight: 48, fontSize: 16 };
