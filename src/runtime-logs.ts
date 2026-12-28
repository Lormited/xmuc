import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { configureRuntimeLogger } from './runtime-logger';

type NativeLogs = {
  appendRuntimeLog(operation: string, result: string, durationMs: number | null, httpStatus: number | null, code: string | null): Promise<void>;
  readRuntimeLogs(): Promise<string>;
  clearRuntimeLogs(): Promise<void>;
  shareRuntimeLogs(): Promise<void>;
};

export const runtimeLogs = Platform.OS === 'android' ? requireOptionalNativeModule<NativeLogs>('SchoolReminderJob') : null;
configureRuntimeLogger((...fields) => runtimeLogs?.appendRuntimeLog(...fields));
