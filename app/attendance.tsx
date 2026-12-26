import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useIsFocused, useLocalSearchParams, useNavigation } from 'expo-router';
import * as LegacyLocation from 'expo-location';
import { useLearning } from '@/learning-context';
import { cleanCode, type AttendanceResult, type Method } from '@/learning-model';
import { attendanceCodeQueryErrorText, queryAttendanceCodeTest, uploadAttendanceCodeTest } from '@/attendance-code';
import type { AttendanceReceipt } from '@/attendance';
import { Button, Icon, SchoolLoginNotice, Tap, c, goBack, s } from '@/ui';
import { showSystemToast } from '@/system-toast';
import { AttendanceMark } from '@/status-motion';
import { QrAttendance } from '@/qr-attendance';
import { lightFeedback } from '@/haptics';

type Phase = 'input' | 'locating' | 'approximateLocation' | 'locationSettings' | 'submitting' | AttendanceResult;
type LocationRequest = { cancelled: boolean; choose?: (confirmed: boolean) => void };
const maxLocationAgeSeconds = 3;
let androidFix: LocationRequest | null = null;

export default function Attendance() {
  const { demo, simulations, endSimulation, data, timetable, submitNumber, submitQr, submitLocation, canShareAttendanceCode } = useLearning();
  const { id, simulationId } = useLocalSearchParams<{ id?: string; simulationId?: string }>();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const simulated = simulationId !== undefined;
  const local = simulations.find(item => item.id === simulationId);
  const rollcall = simulated ? undefined : data.rollcalls.find(item => item.id === id);
  const rollcallId = id ?? '';
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<Phase>(simulated ? 'input' : data.pendingAttendance[rollcallId] ?? data.attendance[rollcallId] ?? 'input');
  const [receiptMethod, setReceiptMethod] = useState<Method>();
  const [message, setMessage] = useState('');
  const [querying, setQuerying] = useState(false);
  const [permission, setPermission] = useState<'undecided' | 'denied' | 'granted'>('undecided');
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const queryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  const queryLock = useRef(false);
  const mounted = useRef(true);
  const closing = useRef(false);
  const locationRequest = useRef<LocationRequest | null>(null);
  const chooseLocation = locationRequest.current?.choose;
  const busy = phase === 'submitting' || phase === 'locating';
  const receiptTitle = phase === 'success' ? '签到成功' : phase === 'ended' ? '签到已结束' : null;
  const eligible = simulated ? !!local : !!rollcall && data.authenticated && !data.loggingIn && !data.pendingAttendance[rollcallId] && !data.attendance[rollcallId];
  const method = local?.method ?? rollcall?.method ?? receiptMethod ?? 'number';
  const showQuery = canShareAttendanceCode();
  const panelHeight = method === 'number' ? phase === 'failed' ? 316 : phase === 'input' && eligible && !showQuery ? 184 : 256 : 408;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      locationRequest.current?.choose?.(false);
      if (queryTimer.current) clearTimeout(queryTimer.current);
    };
  }, []);
  useEffect(() => {
    if (simulated && !local && queryTimer.current) clearTimeout(queryTimer.current);
  }, [simulated, local]);
  useEffect(() => navigation.addListener('blur', () => {
    if (simulated && queryLock.current) {
      if (queryTimer.current) clearTimeout(queryTimer.current);
      queryTimer.current = null;
      queryLock.current = false;
      setQuerying(false);
    }
    const request = locationRequest.current;
    if (!request) return;
    request.cancelled = true;
    request.choose?.(false);
    if (androidFix === request) return;
    clearLocationRequest(true);
  }), [navigation, simulated]);
  useEffect(() => {
    if (!focused || closing.current || phase !== 'success' && phase !== 'ended') return;
    const timeout = setTimeout(close, 1000);
    return () => clearTimeout(timeout);
  }, [phase, focused, navigation]);
  useEffect(() => {
    if (focused && phase === 'input' && !eligible) showSystemToast('签到不可用');
  }, [eligible, focused, phase]);

  function close() {
    if (!mounted.current || closing.current || !navigation.isFocused()) return;
    closing.current = true;
    goBack();
  }

  const activityTitle = rollcall?.title ?? (rollcall && timetable.courseFor(rollcall.courseId)?.title) ?? '签到活动';
  function finishSchoolReceipt(receipt: AttendanceReceipt, numberCode?: string) {
    if (receipt.result === 'success' && rollcall?.method === 'number' && numberCode && canShareAttendanceCode()) {
      void uploadAttendanceCodeTest({
        code: numberCode,
        id: rollcall.id,
        courseName: activityTitle,
        attendanceStartAt: rollcall.time || new Date().toISOString(),
      }).catch(() => {});
    }
    finish(receipt.result, receipt.message);
  }

  function finish(result: AttendanceResult, feedback = '') {
    if (!mounted.current || closing.current) return;
    lightFeedback();
    busyRef.current = false;
    setPhase(result);
    if (result === 'failed') showSystemToast(feedback || '签到失败');
    else setMessage(feedback);
    if (local && result !== 'failed') {
      setReceiptMethod(local.method);
      endSimulation(local.id);
    }
  }
  function clearLocationRequest(resetPhase: boolean) {
    locationRequest.current = null;
    busyRef.current = false;
    if (resetPhase && mounted.current && !closing.current) setPhase('input');
  }
  async function locate() {
    if (demo || !mounted.current || !navigation.isFocused() || !eligible || busyRef.current || phase !== 'input' || closing.current) return;
    if (Platform.OS === 'android' && androidFix) return;
    const request: LocationRequest = { cancelled: false };
    locationRequest.current = request;
    busyRef.current = true;
    setPhase('locating'); setMessage('');
    try {
      // The next entry point loads its native module on import.
      const systemLocation = Platform.OS === 'android'
        ? require('expo-location/next') as typeof import('expo-location/next')
        : null;
      const permission = await (systemLocation
        ? systemLocation.Location.requestForegroundPermissions()
        : LegacyLocation.requestForegroundPermissionsAsync());
      if (!mounted.current || closing.current || request.cancelled) return;
      if (!permission.granted) {
        if (permission.canAskAgain === false) {
          request.choose = async open => {
            if (!request.choose || !mounted.current || closing.current || !navigation.isFocused() || locationRequest.current !== request || request.cancelled) return;
            request.choose = undefined;
            try { if (open) await Linking.openSettings(); }
            catch {
              if (mounted.current && !closing.current && !request.cancelled) showSystemToast('无法打开系统设置');
            } finally {
              if (locationRequest.current === request) clearLocationRequest(true);
            }
          };
          setPhase('locationSettings');
          return;
        }
        showSystemToast('定位权限未允许');
        setPhase('input');
        return;
      }
      const approximate = 'accuracy' in permission ? permission.accuracy === 'reduced' : permission.ios?.accuracy === 'reduced';
      if (approximate) {
        const proceed = await new Promise<boolean>(resolve => {
          request.choose = resolve;
          setPhase('approximateLocation');
        });
        request.choose = undefined;
        if (!mounted.current || closing.current || request.cancelled) return;
        if (!proceed) { setPhase('input'); return; }
        setPhase('locating');
      }
      let coords: LegacyLocation.LocationObjectCoords;
      if (systemLocation) {
        if (androidFix) { setPhase('input'); return; }
        const { Location, LocationProfile, LocationProvider } = systemLocation;
        Location.setLocationProvider(LocationProvider.Android());
        androidFix = request;
        let position;
        try {
          position = await Location.getPosition({
            profile: LocationProfile.OTHER_NAVIGATION, timeout: 15, maxCachedAge: 0,
          });
        } finally { androidFix = null; }
        // A failed native reading can return an older cached fix.
        const now = Date.now();
        if (!position || !(position.timestamp >= now - maxLocationAgeSeconds * 1000 && position.timestamp <= now)) {
          throw new Error('No recent location available');
        }
        const { coordinates, horizontalAccuracy, altitude, verticalAccuracy, heading, speed } = position;
        coords = { ...coordinates, accuracy: horizontalAccuracy, altitude, altitudeAccuracy: verticalAccuracy, heading, speed };
      } else {
        const position = await LegacyLocation.getCurrentPositionAsync({ accuracy: LegacyLocation.Accuracy.High });
        coords = position.coords;
      }
      if (!mounted.current || closing.current || request.cancelled) return;
      locationRequest.current = null;
      setPhase('submitting');
      const receipt = await submitLocation(rollcallId, coords);
      finishSchoolReceipt(receipt);
    } catch {
      if (mounted.current && !closing.current && !request.cancelled) {
        setPhase('input');
        showSystemToast('无法获取当前位置');
      }
    } finally {
      // The settings prompt retains its request until a choice or navigation away.
      if (!request.choose && (!request.cancelled || locationRequest.current === request)) {
        clearLocationRequest(request.cancelled);
      }
    }
  }
  function submit(value?: string) {
    if (demo || !mounted.current || closing.current || !navigation.isFocused() || !eligible || busyRef.current || phase === 'ended' || phase === 'success') return;
    if (simulated) {
      if (!local) return;
      const wrongCode = method === 'number' && (value ?? code) !== local.code;
      Keyboard.dismiss();
      finish(wrongCode ? 'failed' : local.outcome, wrongCode ? '签到码不正确' : '');
      return;
    }
    const input = value ?? code;
    if (method !== 'number' && method !== 'qr' || method === 'number' && !/^\d{4}$/.test(input)) return;
    busyRef.current = true;
    Keyboard.dismiss();
    setPhase('submitting');
    void (method === 'qr'
      ? submitQr(rollcallId, input).then(finishSchoolReceipt)
      : submitNumber(rollcallId, input).then(receipt => finishSchoolReceipt(receipt, input)));
  }
  function enterCode(input: string) {
    if (busyRef.current || busy || querying || !eligible) return;
    const next = cleanCode(input);
    setCode(next);
    setPhase('input');
    if (next.length === 4) submit(next);
  }
  function resetInput() {
    setCode(''); setPhase('input'); setMessage('');
    if (method === 'number') field.current?.focus();
  }
  async function queryCode() {
    if (!canShareAttendanceCode() || !eligible || queryLock.current || simulated && !navigation.isFocused()) return;
    queryLock.current = true;
    setQuerying(true);
    try {
      const value = local ? local.code : await queryAttendanceCodeTest(rollcallId);
      let length = 0;
      const fillNext = () => {
        if (!mounted.current || closing.current || simulated && !navigation.isFocused()) return;
        length += 1;
        setCode(value.slice(0, length));
        if (length < value.length) {
          queryTimer.current = setTimeout(fillNext, 120);
          return;
        }
        queryTimer.current = setTimeout(() => {
          if (!mounted.current || closing.current) return;
          queryLock.current = false;
          setQuerying(false);
          submit(value);
        }, 160);
      };
      queryTimer.current = setTimeout(fillNext, 120);
    } catch (error) {
      if (mounted.current && !closing.current) {
        queryLock.current = false;
        showSystemToast(attendanceCodeQueryErrorText(error));
        setQuerying(false);
      }
    }
  }
  return <View style={{ height: panelHeight + 12, backgroundColor: '#fcf8fc' }}>
    <View accessibilityViewIsModal style={[a.panel, { height: panelHeight }]}>
      <View style={a.header}><Text accessibilityRole="header" style={a.course}>{simulated ? '模拟签到' : rollcall ? activityTitle : receiptTitle ?? '签到'}</Text><Tap label="关闭签到" onPress={close} style={s.iconButton}><Icon name="close" size={21} /></Tap></View>
      <ScrollView bounces alwaysBounceVertical overScrollMode="always" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={a.content}>
        {phase === 'success' || busy ? <View accessibilityLiveRegion="polite" style={a.result}>
          <AttendanceMark success={phase === 'success'} />
          <Text style={[s.rowLabel, { textAlign: 'center' }]}>{phase === 'success' ? simulated ? '签到成功（模拟）' : message || receiptTitle : phase === 'locating' ? '正在获取位置' : '签到中'}</Text>
        </View> : phase === 'ended' ? <View style={a.result}><Icon name="time-outline" size={34} /><Text style={s.rowLabel}>{message || receiptTitle}</Text></View>
        : !simulated && data.account && !data.authenticated ? <><SchoolLoginNotice /><Button secondary label="返回" onPress={close} /></>
        : phase === 'failed' ? <View style={a.result}><Icon name="close-circle-outline" size={38} color={c.red} /><Button secondary label={eligible ? '重新签到' : '返回'} onPress={eligible ? resetInput : close} /></View>
        : !eligible ? <View style={a.result}><Icon name="close-circle-outline" size={38} color={c.red} /><Button secondary label="返回" onPress={close} /></View>
        : method === 'number' ? <>
          <TextInput ref={field} value={code} onChangeText={enterCode} accessibilityLabel={simulated ? '四位模拟签到码' : '四位签到码'} testID="attendance-code" inputMode="numeric" keyboardType="number-pad" maxLength={4} autoFocus selectTextOnFocus autoComplete="off" placeholder="····" placeholderTextColor="#888888" selectionColor={c.accent} style={a.code} />
          {showQuery && <>
            <Button secondary busy={querying} disabled={busy || querying || !eligible} label="查询签到码" onPress={() => void queryCode()} />
          </>}
        </> : !simulated && method === 'radar' ? <>
          {phase === 'approximateLocation' || phase === 'locationSettings' ? focused && <>
            <View style={a.result}>
              <Icon name="locate-outline" size={40} color="#a08bad" />
              <Text accessibilityLiveRegion="polite" style={[s.rowLabel, { textAlign: 'center' }]}>{phase === 'approximateLocation' ? '近似位置可能影响签到范围判断，是否继续签到？' : '请在系统设置中允许定位权限，再重新签到。'}</Text>
            </View>
            <Button label={phase === 'approximateLocation' ? '继续签到' : '打开系统设置'} onPress={() => chooseLocation?.(true)} />
            <Button secondary label="取消" onPress={() => chooseLocation?.(false)} />
          </> : <>
            <View style={a.scanner}><Icon name="locate-outline" size={76} color="#a08bad" /></View>
            <Button label="获取位置并签到" onPress={() => void locate()} />
            <Text style={a.hint}>获取设备当前位置后提交到本次签到</Text>
          </>}
        </> : !simulated && method === 'qr' ? <>
          {focused && <QrAttendance onScan={submit} />}
        </> : <>
          <View style={a.scanner}><Icon name={method === 'qr' ? 'scan-outline' : 'locate-outline'} size={76} color="#a08bad" /></View>
          {permission === 'granted' ? <Button label={method === 'qr' ? '读取模拟二维码' : '确认模拟位置'} onPress={() => submit()} />
          : <><Button label={permission === 'denied' ? '重新允许（模拟）' : method === 'qr' ? '允许相机（模拟）' : '允许定位（模拟）'} onPress={() => setPermission('granted')} />{permission === 'undecided' && <Tap label="暂不允许" onPress={() => { setPermission('denied'); showSystemToast('权限未允许'); }} style={a.skip}><Text style={s.small}>暂不允许</Text></Tap>}</>}
        </>}
      </ScrollView>
    </View>
  </View>;
}
const a = StyleSheet.create({
  panel: { backgroundColor: '#fcf8fc', borderTopLeftRadius: 30, borderTopRightRadius: 30, overflow: 'hidden', paddingTop: 8, paddingBottom: 12 },
  header: { paddingLeft: 24, paddingRight: 14, minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12 },
  course: { flex: 1, fontSize: 18, lineHeight: 26, color: c.ink, fontWeight: '600' },
  content: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 12, gap: 12 },
  code: { minHeight: 82, borderRadius: 22, borderWidth: 1, borderColor: '#e4d9eb', backgroundColor: '#f1eaf6', color: c.ink, textAlign: 'center', fontSize: 36, letterSpacing: 17, paddingLeft: 17, fontVariant: ['tabular-nums'] },
  hint: { fontSize: 12, color: c.muted, lineHeight: 18, textAlign: 'center' },
  result: { alignItems: 'center', justifyContent: 'center', gap: 14, minHeight: 150 },
  scanner: { height: 160, borderRadius: 24, backgroundColor: '#f1eaf6', justifyContent: 'center', alignItems: 'center' },
  skip: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 22 },
});
