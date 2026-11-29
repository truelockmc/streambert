import "../styles/mobile.css";
import { apiRequest, getClientId, installWebBridge } from "./bridge";
import { createServerStorage } from "./serverStorage";
import { PROFILE_SWITCH_KEY } from "./profiles/profilesApi";
import { detectAndroidTv } from "../utils/tvRemoteMode";

export async function initWeb() {
  detectAndroidTv();
  window.addEventListener("storage", (event) => {
    if (event.key === PROFILE_SWITCH_KEY) window.location.reload();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) window.location.reload();
  });
  let boot;
  try {
    boot = await apiRequest("/api/bootstrap", undefined, { allowPicker: true });
  } catch (error) {
    if (error.code === "profile" || error.status === 401) return { needsProfile: true };
    throw error;
  }
  const announce = (keys) => window.dispatchEvent(new CustomEvent("streambert:storage-changed", { detail: { keys } }));
  const storage = createServerStorage({
    initial: boot.storage,
    fixed: { downloadPath: boot.downloadDir, downloaderFolder: boot.downloaderDir },
    post: (change, mutationId) => apiRequest("/api/storage", { clientId: getClientId(), change, mutationId }),
    onChange: announce,
  });
  let reconnecting = false;
  let bufferedEvents = [];
  const handle = (apply, payload) => {
    if (reconnecting) bufferedEvents.push(() => announce(apply(payload)));
    else announce(apply(payload));
  };
  installWebBridge(boot, {
    flushStorage: storage.flush,
    onStorageChanged: (change) => handle(storage.applyRemote, change),
    onStorageAck: (ack) => handle((payload) => storage.acknowledge(payload), ack),
    onReconnect: async () => {
      if (reconnecting) return;
      reconnecting = true;
      try {
        announce(storage.replace((await apiRequest("/api/bootstrap")).storage));
        window.dispatchEvent(new Event("streambert:downloads-refresh"));
      } catch {} finally {
        reconnecting = false;
        for (const event of bufferedEvents) event();
        bufferedEvents = [];
        void storage.flush();
      }
    },
  });
  const { setStorageBackend } = await import("../utils/storage");
  setStorageBackend(storage);
  window.addEventListener("pagehide", () => { void storage.flush(); });
  window.addEventListener("online", () => { void storage.flush(); });
  return { needsProfile: false };
}
