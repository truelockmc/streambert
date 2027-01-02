// ── IPC: audio/video sync offset for the embedded players ─────────────────────
// Keeps the current offset and applies it to every frame of all player
// webContents (webview + pop-out), including frames that load later on.

const { ipcMain } = require("electron");
const { ENGINE_JS } = require("./avSyncEngine");

const MAX_OFFSET_MS = 1000;
const HOTKEY_STEP_MS = 50;

const players = new Set(); // attached webContents
let offsetMs = 0;
let getMainWindow = () => null;

function clampOffset(ms) {
  const n = Math.round(Number(ms)) || 0;
  return Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, n));
}

function applyToFrame(frame, osdText = "") {
  const call = `window.__sbAvSync?.set(${offsetMs}, ${JSON.stringify(osdText)});`;
  // Pages stay completely untouched until an offset is actually used
  const js = offsetMs === 0 ? call : ENGINE_JS + call;
  // userGesture: lets the page start an AudioContext
  return frame.executeJavaScript(`${js}void 0`, true).catch(() => {});
}

function forEachFrame(fn) {
  const results = [];
  for (const wc of players) {
    try {
      if (wc.isDestroyed()) continue;
      for (const frame of wc.mainFrame.framesInSubtree) {
        try {
          results.push(fn(frame));
        } catch {}
      }
    } catch {}
  }
  return results;
}

function setOffset(ms, osd = false) {
  offsetMs = clampOffset(ms);
  const text = osd ? `♪ ${offsetMs > 0 ? "+" : ""}${offsetMs} ms` : "";
  forEachFrame((frame) => applyToFrame(frame, text));
  return offsetMs;
}

// "unsupported" if a player can't be adjusted, "ok" if one is, else "novideo"
async function getStatus() {
  const pending = forEachFrame((frame) =>
    Promise.race([
      frame
        .executeJavaScript("window.__sbAvSync?.status() ?? null")
        .catch(() => null),
      new Promise((r) => setTimeout(r, 1000, null)),
    ]),
  );
  const all = await Promise.all(pending);
  return ["unsupported", "ok"].find((s) => all.includes(s)) ?? "novideo";
}

/** Track a player webContents (webview or pop-out window). */
function attach(wc) {
  if (!wc || wc.isDestroyed() || players.has(wc)) return;
  players.add(wc);
  wc.once("destroyed", () => players.delete(wc));

  wc.on("frame-created", (_e, { frame }) => {
    frame?.on("dom-ready", () => {
      if (offsetMs !== 0) applyToFrame(frame);
    });
  });
  wc.on("did-frame-finish-load", () => {
    if (offsetMs === 0) return;
    try {
      wc.mainFrame.framesInSubtree.forEach((frame) => applyToFrame(frame));
    } catch {}
  });

  // Alt+Up / Alt+Down while the player has focus (works in fullscreen too)
  wc.on("before-input-event", (event, input) => {
    if (!input.alt || input.control || input.meta || input.shift) return;
    if (input.key !== "ArrowUp" && input.key !== "ArrowDown") return;
    event.preventDefault();
    if (input.type !== "keyDown") return;
    const step = input.key === "ArrowUp" ? HOTKEY_STEP_MS : -HOTKEY_STEP_MS;
    setOffset(offsetMs + step, true);
    const mw = getMainWindow();
    if (mw && !mw.isDestroyed()) {
      mw.webContents.send("av-sync-changed", offsetMs);
    }
  });
}

function register(getMainWindowFn) {
  getMainWindow = getMainWindowFn;
  ipcMain.handle("set-av-sync", (_, ms) => setOffset(ms));
  ipcMain.handle("get-av-sync-status", getStatus);
}

module.exports = { register, attach };
