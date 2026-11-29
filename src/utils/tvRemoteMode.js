import { useEffect, useState } from "react";
import { storage, STORAGE_KEYS } from "./storage";
import { androidRequest, isAndroidApp } from "../web/androidApp";

const CHANGED_EVENT = "streambert:tv-remote-settings-changed";
const DEVICE_KEY = "streambert_androidTvRemoteMode";
let deviceInfoRequest;
let deviceIsTv = globalThis.window?.__streambertAndroid?.tv;

export function detectAndroidTv() {
  if (typeof deviceIsTv === "boolean" || !isAndroidApp()) return;
  return deviceInfoRequest ??= androidRequest("getInfo").then((info) => {
    deviceIsTv = info.tv === true;
    window.dispatchEvent(new Event(CHANGED_EVENT));
  }).catch(() => {}).finally(() => { deviceInfoRequest = undefined; });
}

export function isTvRemoteModeEnabled() {
  if (deviceIsTv === true) {
    try {
      return localStorage.getItem(DEVICE_KEY) !== "false";
    } catch {
      return true;
    }
  }
  return storage.get(STORAGE_KEYS.TV_REMOTE_MODE) === true;
}

export async function setTvRemoteModeEnabled(on) {
  if (isAndroidApp() && typeof deviceIsTv !== "boolean") {
    await detectAndroidTv();
    if (typeof deviceIsTv !== "boolean") return false;
  }
  if (deviceIsTv === true) {
    try { localStorage.setItem(DEVICE_KEY, String(on)); } catch { return false; }
  } else {
    storage.set(STORAGE_KEYS.TV_REMOTE_MODE, on);
  }
  window.dispatchEvent(new Event(CHANGED_EVENT));
  return true;
}

export function useTvRemoteMode() {
  const [enabled, setEnabled] = useState(isTvRemoteModeEnabled);
  useEffect(() => {
    const handler = () => setEnabled(isTvRemoteModeEnabled());
    window.addEventListener(CHANGED_EVENT, handler);
    handler();
    detectAndroidTv();
    return () => window.removeEventListener(CHANGED_EVENT, handler);
  }, []);
  return enabled;
}
