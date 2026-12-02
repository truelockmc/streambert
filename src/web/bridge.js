const channels = {
  checkDownloader: "check-downloader", runDownload: "run-download",
  getDownloads: "get-downloads", deleteDownload: "delete-download",
  fileExists: "file-exists", scanDirectory: "scan-directory",
  getAppVersion: "get-app-version", getBlockStats: "get-block-stats",
  getCacheSize: "get-cache-size", getDownloadsSize: "get-downloads-size",
  deleteAllDownloads: "delete-all-downloads", searchSubtitles: "search-subtitles",
  getSubtitleUrl: "get-subtitle-url", downloadSubtitlesForFile: "download-subtitles-for-file",
  deleteSubtitleFile: "delete-subtitle-file", wyzieValidateKey: "wyzie-validate-key",
  getVideoDuration: "get-video-duration",
};
const events = {
  PlayerRemoteBack: ["player-remote-back", false], M3u8Found: ["m3u8-found"],
  SubtitleFound: ["subtitle-found"], DownloadProgress: ["download-progress"],
  ConfirmClose: ["confirm-close"], WebviewEnterFullscreen: ["webview-enter-fullscreen", false],
  WebviewLeaveFullscreen: ["webview-leave-fullscreen", false], BlockedUpdate: ["blocked-stats-update"],
  PipOpened: ["pip-window-opened", false], PipClosed: ["pip-window-closed", false],
  WindowMaximize: ["window-maximized"], UpdateProgress: ["update-progress"],
  ScheduledBackupRequested: ["scheduled-backup-requested", false], PlayQueue: ["play-queue"],
};
const desktopOnly = [
  "showInFolder", "pickFolder", "openPath", "getInstallPath", "openPathAtTime",
  "openStreamExternal", "resolveHiAnime", "setPlayerVideo", "debugHiAnime", "quitApp",
  "clearAppCache", "queryVideoProgress", "clearWatchData", "resetApp", "wyzieOpenRedeem",
  "openPipWindow", "closePipWindow", "getPipWebContentsId", "windowMinimize",
  "windowToggleMaximize", "windowClose", "detectUpdateFormat", "downloadAndInstallUpdate",
  "cancelUpdate", "getScheduledBackupSettings", "setScheduledBackupSettings",
  "performScheduledBackup", "fetchReleaseImage", "discordRpcSetEnabled", "discordRpcUpdateActivity",
];

let clientId = null;
export const getClientId = () => clientId;

export async function apiRequest(path, data, {
  fetch = globalThis.fetch, window = globalThis.window, signal, method, allowPicker = false,
} = {}) {
  const body = data === undefined ? undefined : JSON.stringify(data);
  const profile = window?.electron?.profile?.id;
  const response = await fetch(path, {
    credentials: "same-origin", signal, method: method ?? (body === undefined ? "GET" : "POST"),
    keepalive: (path === "/api/storage" || path === "/api/sources/save") && body?.length < 15000,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(profile ? { "X-Streambert-Profile": profile } : {}),
    },
    body,
  });
  if (response.status === 401) window.location.assign("/login");
  if (response.status === 204) return undefined;
  let result;
  try { result = await response.json(); } catch { throw new Error("Invalid server response"); }
  if (!response.ok) {
    if (response.status === 409 && result.code === "profile" && !allowPicker) window.location.reload();
    throw Object.assign(new Error(result.error || "Request failed"), {
      status: response.status, code: result.code, retryAfter: result.retryAfter,
    });
  }
  return result;
}

export function installWebBridge(boot, {
  fetch = globalThis.fetch, EventSource = globalThis.EventSource, window = globalThis.window,
  onStorageChanged, onStorageAck, onReconnect, flushStorage,
} = {}) {
  clientId = null;
  const source = new EventSource(boot.profile ? `/api/events?profile=${encodeURIComponent(boot.profile.id)}` : "/api/events");
  const listeners = new Map();
  const subscribe = (channel, handler) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(handler);
    return handler;
  };
  source.onmessage = ({ data }) => {
    const { channel, payload } = JSON.parse(data);
    if (channel === "hello") {
      const reconnect = clientId !== null;
      clientId = payload.clientId;
      if (reconnect) onReconnect?.();
    } else if (channel === "profile-invalidated") {
      source.close();
      window.location.reload();
    } else if (channel === "storage-changed") onStorageChanged?.(payload);
    else if (channel === "storage-ack") onStorageAck?.(payload);
    else for (const handler of listeners.get(channel) || []) handler(payload);
  };
  source.onerror = () => {
    if (source.readyState === 2) onReconnect?.();
  };
  const rpc = async (channel, ...args) =>
    (await apiRequest(`/api/rpc/${channel}`, { args, clientId }, { fetch, window }))?.result;
  const bridge = {
    isWeb: true,
    profile: boot.profile,
    flushStorage,
    cleanUserAgent: boot.cleanUserAgent, envDefaults: boot.envDefaults, appVersion: boot.appVersion,
    capabilities: {
      desktop: false, pip: false, externalPlayer: false, folderPicker: false,
      updater: false, discord: false, windowControls: false, scheduledBackup: false,
    },
    pruneSubtitlePaths: (downloadId) => rpc("prune-subtitle-paths", { downloadId }),
    secureGet: async (key) => (await rpc("secure-store-get", key))?.value ?? null,
    secureSet: (key, value) => rpc("secure-store-set", { key, value }),
    setTvRemoteMode() {},
    setSourceRules() {},
    testSource: (entry, signal, subtitleLang) => apiRequest("/api/sources/test", { entry, subtitleLang }, { fetch, window, signal }),
    cancelSourceTest: undefined,
    respondClose() {},
    playerStopped() {},
    async openExternal(url) {
      if (/^https?:\/\//i.test(url)) window.open(url, "_blank", "noopener");
    },
    async showNotification({ title, body, silent }) {
      if (window.Notification?.permission === "granted") new window.Notification(title, { body, silent });
    },
    async windowIsMaximized() { return false; },
    async getPlatform() { return "web"; },
    setZoomFactor(factor) { window.document.documentElement.style.zoom = String(factor); },
    onHiAnimeProgress(callback) {
      const handler = subscribe("hianime-progress", (payload) => callback(payload?.stage));
      return () => listeners.get("hianime-progress")?.delete(handler);
    },
  };
  for (const [key, channel] of Object.entries(channels)) {
    bridge[key] = (...args) => rpc(channel, ...args);
  }
  for (const key of desktopOnly) bridge[key] = async () => null;
  for (const [name, [channel, withPayload = true]] of Object.entries(events)) {
    bridge[`on${name}`] = (callback) =>
      subscribe(channel, (payload) => withPayload ? callback(payload) : callback());
    bridge[`off${name}`] = (handler) => listeners.get(channel)?.delete(handler);
  }
  window.electron = bridge;
}
