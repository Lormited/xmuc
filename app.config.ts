import packageJson from './package.json' with { type: 'json' };
import { versionCode } from './src/version-updates.ts';

const baseConfig = {
  slug: 'xmuc',
  scheme: 'xmuc',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  plugins: [
    'expo-router',
    'expo-status-bar',
    'expo-font',
    ['expo-splash-screen', { image: './assets/icon-mark.png', imageWidth: 144, backgroundColor: '#E2DBEB' }],
    [
      'expo-camera',
      {
        cameraPermission: '允许厦课使用相机扫描签到二维码',
        microphonePermission: false,
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission: '允许厦课获取当前位置完成定位签到',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        locationFullAccuracyPermission: false,
      },
    ],
    'expo-notifications',
  ],
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'dev.lormited.xmuc',
  },
  android: {
    adaptiveIcon: {
      foregroundImage: './assets/icon-adaptive-foreground.png',
      backgroundImage: './assets/icon-adaptive-background.png',
      monochromeImage: './assets/icon-adaptive-monochrome.png',
    },
    softwareKeyboardLayoutMode: 'resize',
    allowBackup: false,
  },
  platforms: ['android', 'ios'],
};

export default () => {
  const variant = process.env.XMUC_VARIANT ?? 'dev';
  if (variant !== 'dev' && variant !== 'release') throw Error(`Invalid XMUC_VARIANT: ${variant}`);
  const version = packageJson.version ?? '';
  const code = versionCode(version);
  if (code === null) throw Error(`Invalid package version: ${version}`);
  const formal = variant === 'release';
  return {
    ...baseConfig,
    name: formal ? '厦课' : '厦课 Dev',
    version,
    android: {
      ...baseConfig.android,
      package: formal ? 'lormited.xmuc' : 'lormited.xmuc.dev',
      versionCode: code,
      ...(formal ? {
        blockedPermissions: [
          'android.permission.SYSTEM_ALERT_WINDOW',
          'android.permission.READ_EXTERNAL_STORAGE',
          'android.permission.WRITE_EXTERNAL_STORAGE',
        ],
      } : {}),
    },
  };
};
