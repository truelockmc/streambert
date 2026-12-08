import { Capacitor } from '@capacitor/core';
import type { RuntimePlatform } from './types';

declare global {
  interface Window {
    electron?: Record<string, any>;
    __STREAMBERT_APP_VERSION__?: string;
    __STREAMBERT_BUILD_TARGET__?: string;
  }
}

/** True when running inside the Electron desktop shell. */
export function isElectronEnv(): boolean {
  return typeof window !== 'undefined' && !!window.electron;
}

/** True when running inside a native Capacitor container (iOS/Android). */
export function isCapacitorNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** True when running on iOS (Capacitor native iOS or iOS Safari/WebView). */
export function isIOSEnv(): boolean {
  try {
    if (Capacitor.getPlatform() === 'ios') return true;
  } catch {
    // ignore
  }
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/** True when compiled for the mobile/iOS target or running in Capacitor/mobile viewport. */
export function isMobileMode(): boolean {
  if (isElectronEnv()) return false;
  if (isCapacitorNative() || isIOSEnv()) return true;
  if (typeof window !== 'undefined' && window.__STREAMBERT_BUILD_TARGET__ === 'ios') {
    return true;
  }
  return typeof window !== 'undefined' && window.innerWidth <= 900;
}

export function getRuntimePlatform(): RuntimePlatform {
  if (isElectronEnv()) return 'electron';
  try {
    const p = Capacitor.getPlatform();
    if (p === 'ios') return 'ios';
    if (p === 'android') return 'android';
  } catch {
    // ignore
  }
  return isIOSEnv() ? 'ios' : 'web';
}
