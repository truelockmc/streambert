import { Preferences } from '@capacitor/preferences';
import { isCapacitorNative, isElectronEnv } from './env';

const STORAGE_PREFIX = 'streambert_';
const SECURE_PREFIX = 'streambert_secure_';

let hydrated = false;

/**
 * Hydrates localStorage from Capacitor Preferences (iOS UserDefaults) on startup.
 * Ensures watchlists, history, progress, and preferences survive WKWebView cache purges.
 */
export async function hydrateStorageFromPreferences(): Promise<void> {
  if (hydrated || isElectronEnv() || !isCapacitorNative()) {
    hydrated = true;
    return;
  }
  hydrated = true;
  try {
    const { keys } = await Preferences.keys();
    const appKeys = keys.filter((k) => k.startsWith(STORAGE_PREFIX) && !k.startsWith(SECURE_PREFIX));
    await Promise.all(
      appKeys.map(async (fullKey) => {
        if (localStorage.getItem(fullKey) !== null) return;
        const { value } = await Preferences.get({ key: fullKey });
        if (value !== null) {
          localStorage.setItem(fullKey, value);
        }
      }),
    );
  } catch {
    // Best-effort hydration; localStorage remains functional.
  }
}

/** Mirror a key write to Capacitor Preferences when running natively. */
export function mirrorSetToPreferences(fullKey: string, serialized: string): void {
  if (isElectronEnv() || !isCapacitorNative()) return;
  void Preferences.set({ key: fullKey, value: serialized }).catch(() => {});
}

/** Mirror a key deletion to Capacitor Preferences when running natively. */
export function mirrorRemoveFromPreferences(fullKey: string): void {
  if (isElectronEnv() || !isCapacitorNative()) return;
  void Preferences.remove({ key: fullKey }).catch(() => {});
}

/** Clear all app keys from Capacitor Preferences (preserves nothing on full reset). */
export async function clearAllPreferences(): Promise<void> {
  if (isElectronEnv() || !isCapacitorNative()) return;
  try {
    const { keys } = await Preferences.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith(STORAGE_PREFIX))
        .map((k) => Preferences.remove({ key: k })),
    );
  } catch {
    // ignore
  }
}

/** Read a sensitive key (TMDB/SubDL/Wyzie API key) across Electron, Capacitor, and Web. */
export async function platformSecureGet(key: string): Promise<string | null> {
  if (isElectronEnv() && window.electron?.secureGet) {
    return window.electron.secureGet(key);
  }
  const fullKey = `${SECURE_PREFIX}${key}`;
  if (isCapacitorNative()) {
    try {
      const { value } = await Preferences.get({ key: fullKey });
      if (value) return value;
    } catch {
      // fall through to localStorage fallback
    }
  }
  try {
    return localStorage.getItem(fullKey) || null;
  } catch {
    return null;
  }
}

/** Write or delete a sensitive key across Electron, Capacitor, and Web. */
export async function platformSecureSet(key: string, value: string | null): Promise<void> {
  if (isElectronEnv() && window.electron?.secureSet) {
    await window.electron.secureSet(key, value);
    return;
  }
  const fullKey = `${SECURE_PREFIX}${key}`;
  const clean = value ? String(value) : '';
  if (isCapacitorNative()) {
    try {
      if (clean) {
        await Preferences.set({ key: fullKey, value: clean });
      } else {
        await Preferences.remove({ key: fullKey });
      }
    } catch {
      // fall through to localStorage
    }
  }
  try {
    if (clean) {
      localStorage.setItem(fullKey, clean);
    } else {
      localStorage.removeItem(fullKey);
    }
  } catch {
    // ignore quota errors
  }
}
