import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { createHiddenPageCapture } = require("../src/server/hiddenPage.js");

let nextId = 1;
class FakeWindow {
  constructor() {
    const id = nextId++;
    this.destroyed = false;
    this.webContents = {
      id,
      setAudioMuted() {},
      setWindowOpenHandler() {},
      loadURL: () => new Promise(() => {}),
      executeJavaScript: async () => false,
      getURL: () => "https://player.example/",
    };
    FakeWindow.last = this;
  }
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; }
}

const capture = createHiddenPageCapture({
  BrowserWindow: FakeWindow,
  clickPlayDeep: async () => {},
  buildCleanUserAgent: () => "test",
  extractSubtitleLang: () => "en",
});

let requestId = 1;
function respond(webContentsId, url, contentType, extraHeaders = {}) {
  const id = requestId++;
  capture.beforeSend({ id, webContentsId, url, requestHeaders: { Referer: "https://player.example/" } });
  capture.onResponse({
    id, webContentsId, url, statusCode: 200,
    responseHeaders: { "Content-Type": [contentType], ...extraHeaders },
  });
}

// Opens a capture, plays the given responses (each after `wait` ms), and returns the chosen media.
async function chosen(responses) {
  const result = capture.openPage({ url: "https://player.example/movie/1" }, new AbortController().signal);
  const { id } = FakeWindow.last.webContents;
  for (const [wait, url, type, headers] of responses) {
    await delay(wait);
    respond(id, url, type, headers);
  }
  return result;
}

const bigMp4 = { "Content-Length": [String(50 * 1024 * 1024)] };

test("capture prefers HLS over DASH over MP4", { timeout: 20000 }, async () => {
  assert.equal((await chosen([
    [50, "https://cdn.example/a.mpd", "application/dash+xml"],
    [200, "https://cdn.example/a.m3u8", "application/vnd.apple.mpegurl"],
  ])).kind, "hls");

  assert.equal((await chosen([
    [50, "https://cdn.example/a.mp4", "video/mp4", bigMp4],
    [200, "https://cdn.example/b.mpd", "application/dash+xml"],
  ])).kind, "dash");

  const mp4 = await chosen([[50, "https://cdn.example/c.mp4", "video/mp4", bigMp4]]);
  assert.equal(mp4.kind, "mp4");
  assert.equal(mp4.url, "https://cdn.example/c.mp4");
});

test("a short MP4 (an ad) is ignored in favour of the DASH stream", { timeout: 20000 }, async () => {
  const media = await chosen([
    [50, "https://ads.example/ad.mp4", "video/mp4", { "Content-Length": ["300000"] }],
    [100, "https://cdn.example/d.mpd", "application/dash+xml"],
  ]);
  assert.equal(media.kind, "dash");
  assert.equal(media.url, "https://cdn.example/d.mpd");
});
