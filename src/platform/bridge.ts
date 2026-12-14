import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Network } from '@capacitor/network';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isCapacitorNative, isElectronEnv, isIOSEnv } from './env';
import { hydrateStorageFromPreferences } from './storage';

const FALLBACK_VERSION = '2.7.0';

let shellInitialized = false;

/**
 * Initializes native mobile integrations (StatusBar, storage hydration,
 * safe-area/mobile body classes) on Capacitor iOS startup.
 */
export async function initPlatformShell(): Promise<void> {
  if (shellInitialized) return;
  shellInitialized = true;

  if (typeof document !== 'undefined') {
    if (!isElectronEnv()) {
      document.documentElement.classList.add('platform-web');
    }
    if (isIOSEnv()) {
      document.documentElement.classList.add('platform-ios');
    }
    if (isCapacitorNative()) {
      document.documentElement.classList.add('platform-capacitor');
    }
  }

  await hydrateStorageFromPreferences();

  if (isCapacitorNative()) {
    try {
      await StatusBar.setStyle({ style: Style.Dark });
      if (Capacitor.getPlatform() !== 'ios') {
        await StatusBar.setBackgroundColor({ color: '#0a0a0a' });
      }
      await StatusBar.setOverlaysWebView({ overlay: true });
    } catch {
      // StatusBar plugin may not be active on web or older targets.
    }
  }
}

/** Opens an external URL in Electron's default browser, Capacitor SafariVC, or a new tab. */
export async function openExternalUrl(url: string): Promise<void> {
  if (!url) return;
  if (isElectronEnv() && window.electron?.openExternal) {
    await window.electron.openExternal(url);
    return;
  }
  if (isCapacitorNative()) {
    try {
      await Browser.open({ url, presentationStyle: 'popover' });
      return;
    } catch {
      // fall through
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Returns the running app version across Electron, Capacitor native, and Vite builds. */
export async function getPlatformAppVersion(): Promise<string> {
  if (isElectronEnv() && window.electron?.getAppVersion) {
    try {
      return await window.electron.getAppVersion();
    } catch {
      return FALLBACK_VERSION;
    }
  }
  if (isCapacitorNative()) {
    try {
      const info = await CapApp.getInfo();
      if (info?.version) return info.version;
    } catch {
      // ignore
    }
  }
  return window.__STREAMBERT_APP_VERSION__ || FALLBACK_VERSION;
}

/** Sends a local notification on Electron or iOS (requesting permission if needed). */
export async function showPlatformNotification(opts: {
  title: string;
  body: string;
  silent?: boolean;
}): Promise<void> {
  if (isElectronEnv() && window.electron?.showNotification) {
    await window.electron.showNotification(opts);
    return;
  }
  if (isCapacitorNative()) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') {
        const req = await LocalNotifications.requestPermissions();
        if (req.display !== 'granted') return;
      }
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.floor(Date.now() % 2147483647),
            title: opts.title,
            body: opts.body,
            schedule: { at: new Date(Date.now() + 250) },
          },
        ],
      });
    } catch {
      // Ignore notification failures when denied.
    }
  }
}

/** Subscribes to online/offline transitions using both Capacitor Network and browser events. */
export function subscribeNetworkStatus(onChange: (offline: boolean) => void): () => void {
  const onOnline = () => onChange(false);
  const onOffline = () => onChange(true);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  let removeCapListener: (() => void) | null = null;
  if (isCapacitorNative()) {
    Network.getStatus()
      .then((st) => onChange(!st.connected))
      .catch(() => {});
    Network.addListener('networkStatusChange', (st) => {
      onChange(!st.connected);
    })
      .then((handle) => {
        removeCapListener = () => {
          void handle.remove();
        };
      })
      .catch(() => {});
  }

  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    removeCapListener?.();
  };
}

/**
 * Exports a JSON backup file via Capacitor Share sheet on iOS or browser download on web.
 */
export async function exportBackupFile(jsonText: string, filename: string): Promise<void> {
  if (isCapacitorNative()) {
    try {
      const writeRes = await Filesystem.writeFile({
        path: filename,
        data: jsonText,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: 'Streambert Backup',
        files: [writeRes.uri],
      });
      return;
    } catch {
      // Fall through to browser download fallback.
    }
  }

  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Fetches an external image via CapacitorHttp on native iOS to avoid CORS/referrer issues
 * (e.g., release note images) and returns a data URI.
 */
export async function fetchImageAsDataUri(url: string): Promise<string | null> {
  if (isElectronEnv() && window.electron?.fetchReleaseImage) {
    return window.electron.fetchReleaseImage(url);
  }
  if (!isCapacitorNative()) return url;
  try {
    const res = await CapacitorHttp.get({
      url,
      responseType: 'arraybuffer',
      connectTimeout: 10000,
      readTimeout: 10000,
    });
    if (res.status < 200 || res.status >= 300 || !res.data) return url;
    const contentType = res.headers?.['content-type'] || res.headers?.['Content-Type'] || 'image/png';
    return `data:${contentType};base64,${res.data}`;
  } catch {
    return url;
  }
}
