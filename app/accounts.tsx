import { useMemo, useState } from 'react';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useLearning } from '@/learning-context';
import { Button, Choice, Note, RowGroup, SettingRow, SheetScreen } from '@/ui';

export default function Accounts() {
  const { data, logout, selectAccount } = useLearning();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const removing = mode === 'logout';
  const navigation = useNavigation();
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const accounts = data.accounts;
  const accountIds = useMemo(() => new Set(accounts.map(account => account.lntId)), [accounts]);
  const selectedIds = selected.filter(id => accountIds.has(id));
  const disabled = busy || data.loggingIn;
  async function choose(id: number) {
    if (disabled) return;
    setBusy(true);
    const ok = await selectAccount(id);
    setBusy(false);
    if (ok && navigation.isFocused()) router.dismissTo('/');
  }
  async function confirm() {
    if (disabled || !selectedIds.length) return;
    setBusy(true);
    const ok = await logout(selectedIds);
    setBusy(false);
    if (ok && navigation.isFocused()) router.back();
  }
  return <SheetScreen title={removing ? '退出账号' : '切换账号'} height="auto">
    {removing ? <>
      {accounts.map(account => <Choice key={account.lntId} multiple title={account.name || account.studentNumber} description={account.studentNumber}
        selected={selected.includes(account.lntId)} onPress={() => {
          if (!disabled) setSelected(selectedIds.includes(account.lntId) ? selectedIds.filter(id => id !== account.lntId) : [...selectedIds, account.lntId]);
        }} />)}
      <Note>退出会清除账号厦课缓存</Note>
      <Button label="确定" busy={disabled} disabled={!selectedIds.length} onPress={confirm} />
    </> : <>
      {accounts.length > 0 && <RowGroup>{accounts.map((account, index) =>
        <SettingRow key={account.lntId} haptic disabled={disabled} icon="person-outline" title={account.name || account.studentNumber} value={account.lntId === data.account?.lntId ? '当前账号' : account.studentNumber} last={index === accounts.length - 1} onPress={() => void choose(account.lntId)} />
      )}</RowGroup>}
      <Button haptic label="新增账号" busy={disabled} onPress={() => router.push('/login')} />
    </>}
  </SheetScreen>;
}
