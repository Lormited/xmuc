const repository = 'Lormited/xmu-commute';
const releaseApi = `https://api.github.com/repos/${repository}/releases/latest`;

export function versionCode(version: string): number | null {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.test(version)) return null;
  const [major, minor, patch] = version.split('.').map(Number);
  const code = major * 1_000_000 + minor * 1_000 + patch;
  return code > 0 && code <= 2_100_000_000 ? code : null;
}

export const releaseAssetName = (version: string) => `xmuc-v${version}-android.apk`;
export const releaseAssetUrl = (version: string) => `https://github.com/${repository}/releases/download/v${version}/${releaseAssetName(version)}`;

export type AvailableUpdate = { version: string; body: string };
export type UpdateDownload = {
  version: string;
  status: 'downloading' | 'failed' | 'downloaded';
  progress: number;
};

export async function checkLatestRelease(installed: string, request: typeof fetch = fetch): Promise<AvailableUpdate | null> {
  const current = versionCode(installed);
  if (current === null) throw Error('Invalid installed version');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Error('Release check timed out'));
      controller.abort();
    }, 15_000);
  });
  const task = (async () => {
    const response = await request(releaseApi, { headers: { Accept: 'application/vnd.github+json' }, signal: controller.signal });
    if (response.status === 404) return null;
    if (!response.ok) throw Error(`Release check failed: ${response.status}`);
    const data = await response.json();
    const version = typeof data?.tag_name === 'string' && data.tag_name.startsWith('v') ? data.tag_name.slice(1) : '';
    const latest = versionCode(version);
    const asset = Array.isArray(data?.assets) ? data.assets.find((item: { name?: string } | null) => item?.name === releaseAssetName(version)) : null;
    if (latest === null || data.draft !== false || data.prerelease !== false || asset?.browser_download_url !== releaseAssetUrl(version)) throw Error('Invalid formal release');
    const body = typeof data.body === 'string' ? data.body.trim() : '';
    return latest > current ? { version, body } : null;
  })();
  try { return await Promise.race([task, timeout]); } finally { clearTimeout(timer); }
}

export function createVersionPresses() {
  let count = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deferredReport: ((manual: boolean) => void) | undefined;
  function cancel() {
    clearTimeout(timer);
    count = 0;
    deferredReport = undefined;
  }
  return {
    report(action: (manual: boolean) => void) {
      if (count) deferredReport = action;
      else action(false);
    },
    press(check: () => void, unlock: () => void) {
      clearTimeout(timer);
      if (++count === 8) unlock();
      timer = setTimeout(() => {
        const manual = count < 8;
        const report = deferredReport;
        cancel();
        if (report) report(manual);
        else if (manual) check();
      }, 400);
    },
    cancel,
  };
}

export function createVersionUpdateChecks<T>(
  check: () => Promise<T | null>,
  report: (release: T | null, manual: boolean) => void,
  failed: (manual: boolean) => void,
  scanDownload?: () => Promise<unknown>,
) {
  let started = false;
  let checking: Promise<void> | undefined;
  let reportManual: boolean | undefined;
  function run(manual: boolean) {
    if (checking) {
      if (manual) reportManual = true;
      return checking;
    }
    reportManual = manual;
    checking = check().then(
      release => { if (reportManual !== undefined) report(release, reportManual); },
      () => { if (reportManual !== undefined) failed(reportManual); },
    ).finally(() => { checking = undefined; });
    return checking;
  }
  return {
    async startup(automatic: boolean | undefined) {
      if (automatic === undefined || started) return;
      started = true;
      if (automatic) await run(false);
      else await scanDownload?.().catch(() => {});
    },
    manual: () => run(true),
    discardPendingReport() { reportManual = undefined; },
  };
}
