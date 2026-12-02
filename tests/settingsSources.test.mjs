import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import { test } from "node:test";
import { DEFAULT_SOURCES, buildSourceUrl, loadSources, newDefaultSources, resetStatusOnEdit, validateSource } from "../src/shared/sources.js";
import { SETTINGS_TABS, tabForSection } from "../src/utils/settingsTabs.js";
import { getEnabledSources, getNextNonAsyncSource, getSourceUrl, pickSource, webSourceChoices } from "../src/utils/api.js";
import { storage, setStorageBackend } from "../src/utils/storage.js";
import { createServerStorage } from "../src/web/serverStorage.js";
import { applyTestResult, moveSource, planSourceEdits } from "../src/utils/sourceList.js";
import { createSettingsSaveQueue } from "../src/utils/useSettingsAutosave.js";

const require = createRequire(import.meta.url);
const { classifyResponse, createHiddenPageCapture } = require("../src/server/hiddenPage");
const { createSourceTester } = require("../src/server/sourceTest");
const { createPlayHandler } = require("../src/server/playRoutes");
const { createResolver } = require("../src/server/resolver");
const find = (id) => DEFAULT_SOURCES.find((source) => source.id === id);
const vidfast = find("vidfast");

test("autosave reconciles a partial write and a revert queued during the failure", async () => {
  const starting = { first: "", second: "" };
  const queue = createSettingsSaveQueue(starting);
  const persisted = { ...starting };
  let finish;
  const partial = queue.commit({ first: "one", second: "two" }, async (_keys, confirm) => {
    persisted.first = "one";
    confirm("first");
    return new Promise((resolve) => { finish = resolve; });
  });
  await queue.commit({ first: "", second: "two" }, (keys) => {
    assert.deepEqual(keys, new Set(["first", "second"]));
    persisted.first = "";
    persisted.second = "two";
  });
  finish(false);
  await partial;
  assert.deepEqual(persisted, { first: "", second: "two" });
  assert.equal(queue.hasUnconfirmed(), false);
});

test("a failed write can be retried without changing the field again", async () => {
  const queue = createSettingsSaveQueue({ threshold: 20 });
  const values = { threshold: 25 };
  await queue.commit(values, () => false);
  assert.equal(queue.hasUnconfirmed(), true);
  let retries = 0;
  const retry = (keys) => {
    assert.deepEqual(keys, new Set(["threshold"]));
    retries++;
  };
  await queue.commit(values, retry);
  assert.equal(retries, 0);
  await queue.commit(values, retry, true);
  assert.equal(retries, 1);
  assert.equal(queue.hasUnconfirmed(), false);
});

test("settings tabs map every supported deep link", () => {
  assert.deepEqual(SETTINGS_TABS.map(({ id }) => id),
    ["general", "playback", "sources", "appearance", "library", "downloads", "data"]);
  assert.equal(new Set(SETTINGS_TABS.flatMap(({ sections }) => sections)).size, 12);
  assert.equal(tabForSection("subtitles"), "playback");
  assert.equal(tabForSection("notifications"), "general");
  assert.equal(tabForSection("interface"), "appearance");
  assert.equal(tabForSection("storage"), "data");
  assert.equal(tabForSection("unknown"), null);
});

test("source templates support typed IDs, anime, and desktop query settings", () => {
  assert.deepEqual(DEFAULT_SOURCES.map(({ id }) => id),
    ["vidsrc", "vidfast", "vidlove", "aether", "vidrift", "vidnest", "devideosrc", "frembed", "kinohub",
      "vidy", "embedwave", "viduki", "moviesapi", "hianime"]);
  assert.equal(buildSourceUrl(find("frembed"), { kind: "tv", id: 1396, season: 1, episode: 2 }),
    "https://frembed.uno/embed/serie/1396?sa=1&epi=2");
  assert.equal(buildSourceUrl(find("vidnest"), { kind: "anime", anilist: 1, episode: 2, lang: "dub" }),
    "https://vidnest.fun/anime/1/2/dub");
  assert.equal(buildSourceUrl(vidfast, { kind: "movie", id: "550?x=yes" }), null);
  assert.equal(buildSourceUrl(find("devideosrc"), { kind: "movie", id: "550" }), null);
  assert.equal(getSourceUrl("devideosrc", "movie", "tt0137523", null, null, {}, "e50914"),
    "https://devideosrc.co/custom/movie/tt0137523?autoplay=1&muted=0&color=%23e50914");
});

test("loading ignores malformed entries, duplicate IDs, and future fields", () => {
  const badTemplates = ["http://example.com/{id}", "https://{id}.example.com/x", "https://example.com/{episode}",
    "https://example.com/{id", "https://user:pass@example.com/{id}"];
  for (const movieUrl of badTemplates) {
    const result = validateSource({ ...vidfast, movieUrl });
    assert.equal(result.ok, false);
    assert.equal(result.errors[0].field, "movieUrl");
  }
  const kept = loadSources([{ ...vidfast, future: true }, vidfast, {}]);
  assert.deepEqual(kept, [vidfast]);
  assert.equal(loadSources([{}]), DEFAULT_SOURCES);
  assert.equal(loadSources([]), DEFAULT_SOURCES);
  assert.equal(newDefaultSources(kept).length, DEFAULT_SOURCES.length - 1);
});

test("source edits reset affected tests and preserve IDs and unrelated status", () => {
  const movieEdit = resetStatusOnEdit(vidfast, { ...vidfast, movieUrl: "https://example.com/m/{id}" });
  assert.equal(movieEdit.web.movie, "untested");
  assert.equal(movieEdit.web.tv, "works");
  assert.equal(resetStatusOnEdit(vidfast, { ...vidfast, label: "Renamed" }).web.movie, "works");
  const test = applyTestResult(movieEdit, { movie: { status: "failed", reason: "no stream found" } }, 10);
  const { list, errors } = planSourceEdits([], [
    { ...test, rowKey: 1 }, { ...vidfast, id: "", rowKey: 2 },
  ], []);
  assert.deepEqual(errors, []);
  assert.equal(list[0].id, vidfast.id);
  assert.equal(list[0].web.movie, "failed");
  assert.equal(list[0].web.testedAt, 10);
  assert.deepEqual(list[0].web.reasons, { movie: "no stream found" });
  assert.equal(list[1].id, "vidfast-2");
  assert.deepEqual(moveSource(list, 1, -1), [list[1], list[0]]);
  assert.equal(planSourceEdits([], [{ ...test, rowKey: 1 }, { ...test, rowKey: 2 }], [])
    .errors[0].message, "duplicateId");
});

test("source choices preserve preferred sources and respect availability and order", () => {
  globalThis.window = {};
  const map = new Map();
  setStorageBackend({
    get: (key) => map.get(key) ?? null,
    set: (key, value) => map.set(key, value),
    remove: (key) => map.delete(key),
  });
  assert.deepEqual(webSourceChoices("movie").slice(0, 6).map(({ id }) => id),
    ["vidfast", "aether", "vidy", "embedwave", "viduki", "moviesapi"]);
  assert.equal(webSourceChoices("movie").at(-1).id, "vidnest");
  assert.deepEqual(webSourceChoices("anime").map(({ id }) => id), ["hianime", "vidnest"]);
  storage.set("playerSources", [find("aether"), { ...vidfast, enabled: false }, find("vidsrc")]);
  assert.equal(pickSource("vidfast", () => true).id, "aether");
  assert.equal(pickSource("vidsrc", () => true).id, "vidsrc");
  assert.equal(getNextNonAsyncSource("aether"), "vidsrc");
  storage.set("playerSources", [{ ...vidfast, enabled: false }]);
  assert.deepEqual(getEnabledSources(), []);
  assert.equal(pickSource("vidfast", () => true), null);
  assert.equal(getSourceUrl("vidfast", "movie", 550), null);
  storage.remove("playerSources");
});

test("an explicit flush waits for the latest source save", async () => {
  const sent = [];
  const complete = [];
  const backend = createServerStorage({ initial: {}, batchMs: 60000, post: (change) => new Promise((resolve) => {
    sent.push(change);
    complete.push(resolve);
  }) });
  backend.set("settingsTab", "sources");
  const first = backend.flush();
  backend.set("playerSources", [vidfast]);
  const second = backend.flush();
  complete.shift()();
  assert.equal(await first, true);
  assert.equal(sent[1].set.playerSources[0].id, "vidfast");
  complete.shift()();
  assert.equal(await second, true);
});

test("capture recognizes HLS, direct MP4, DASH, and subtitles", () => {
  assert.equal(classifyResponse("/master.m3u8", ""), "hls");
  assert.equal(classifyResponse("/media", "application/x-mpegURL"), "hls");
  assert.equal(classifyResponse("/video.mp4", ""), "mp4");
  assert.equal(classifyResponse("/video", "video/mp4"), "mp4");
  assert.equal(classifyResponse("/manifest.mpd", ""), "dash");
  assert.equal(classifyResponse("/manifest", "application/dash+xml"), "dash");
  assert.equal(classifyResponse("/track.vtt", ""), "vtt");
  assert.equal(classifyResponse("/player", "text/html"), null);
});

test("capture prefers HLS over DASH over a direct MP4", async (t) => {
  class Window {
    webContents = { id: 1, loadURL: async () => {}, setAudioMuted() {}, setWindowOpenHandler() {} };
    isDestroyed() { return !!this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const capture = createHiddenPageCapture({ BrowserWindow: Window });
  t.mock.timers.enable({ apis: ["Date"] });
  for (const [paths, expected] of [
    [["video.mp4"], "mp4"],
    [["video.mp4", "manifest.mpd"], "dash"],
    [["video.mp4", "manifest.mpd", "master.m3u8"], "hls"],
  ]) {
    const pending = capture.openPage({ url: "https://example.com" }, new AbortController().signal);
    for (const [id, path] of paths.entries()) {
      const request = {
        webContentsId: 1, id, url: "https://example.com/" + path, statusCode: 200,
        responseHeaders: { "Content-Length": ["10000000"] },
      };
      capture.beforeSend(request);
      capture.onResponse(request);
    }
    t.mock.timers.tick(1500);
    assert.equal((await pending).kind, expected);
  }
});

test("source testing replays the first HLS variant, init segment and media segment", async () => {
  const calls = [];
  const reply = (status, body = "", url) => ({ status, url, text: async () => body });
  const tester = createSourceTester({
    resolve: async () => ({ url: "https://example.com/master", kind: "hls", headers: { referer: "https://player.example/" } }),
    fetch: async (url, headers, options) => {
      calls.push([url, headers.Referer, options.range]);
      if (url.endsWith("/master")) return reply(200, "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=130000\nvideo\n", "https://cdn.example/path/master");
      if (url.endsWith("/video")) return reply(200, '#EXTM3U\n#EXT-X-MAP:URI="init"\n#EXTINF:2,\npart\n');
      return reply(url.endsWith("/init") ? 206 : 403);
    },
  });
  const result = await tester.test({ ...vidfast, tvUrl: null });
  assert.deepEqual(result, { movie: { status: "failed", reason: "stream refused replay (403)" } });
  assert.deepEqual(calls.slice(1).map(([url]) => url), ["https://cdn.example/path/video", "https://cdn.example/path/init", "https://cdn.example/path/part"]);
  assert.deepEqual(calls.at(-1).slice(1), ["https://player.example/", "bytes=0-1023"]);
  const mp4Tester = createSourceTester({
    resolve: async () => ({ url: "https://example.com/movie.mp4", kind: "mp4", headers: {} }),
    fetch: async (_url, _headers, { range }) => { assert.equal(range, "bytes=0-1023"); return reply(206); },
  });
  assert.deepEqual(await mp4Tester.test({ ...vidfast, tvUrl: null }), { movie: { status: "works" } });
});

test("play builds the saved source address, refreshes retries, and validates draft tests", async (t) => {
  let sources = DEFAULT_SOURCES;
  let last;
  let tested;
  let captures = 0;
  const resolver = createResolver({
    maxPages: 1,
    openPage: async (input) => {
      last = input;
      return { url: `https://1.1.1.1/${++captures}.m3u8`, kind: "hls", headers: {} };
    },
  });
  t.after(() => resolver.close());
  const handle = createPlayHandler({
    resolver,
    hub: { sendTo() {} },
    streams: { add: (media) => ({ ...media, id: "a".repeat(32), path: "/s" + new URL(media.url).pathname }) },
    auth: { signUrl: () => "exp=1&sig=abc" },
    getSources: () => sources,
    tester: { test: async (entry) => { tested = entry; return { movie: { status: "works" } }; } },
  });
  async function post(path, body) {
    const request = Readable.from([Buffer.from(JSON.stringify(body))]);
    request.method = "POST";
    request.headers = { "content-type": "application/json" };
    const res = Object.assign(new EventEmitter(), {
      writeHead(status) { this.status = status; },
      end(value) { this.body = JSON.parse(value); this.writableEnded = true; },
    });
    assert.equal(await handle(request, res, { url: new URL(path, "http://localhost"), origin: "http://localhost" }), true);
    return res;
  }
  const movie = { sourceId: "vidfast", mediaType: "movie", id: 550, subtitleLang: "en", url: "https://other.example/" };
  assert.equal((await post("/api/play/resolve", movie)).status, 200);
  assert.equal(last.url, "https://vidfast.vc/movie/550?autoPlay=true&poster=true&title=true&pip=hide&sub=en");
  assert.equal(last.cleanUa, true);
  const episode = { sourceId: "vidfast", mediaType: "tv", id: 1396, season: 1, episode: 2 };
  assert.match((await post("/api/play/resolve", episode)).body.src, /^\/s\/2\.m3u8\?/);
  assert.match((await post("/api/play/resolve", { ...episode, refresh: "true" })).body.src, /^\/s\/2\.m3u8\?/);
  assert.match((await post("/api/play/resolve", { ...episode, refresh: true })).body.src, /^\/s\/3\.m3u8\?/);
  assert.match((await post("/api/play/resolve", episode)).body.src, /^\/s\/3\.m3u8\?/);
  assert.equal((await post("/api/play/resolve", { ...movie, id: "550?x=yes" })).status, 400);
  assert.equal((await post("/api/play/resolve", { sourceId: "vidnest", mediaType: "anime", anilist: 1, episode: 1, lang: "dub" })).status, 200);
  assert.equal(last.url, "https://vidnest.fun/anime/1/1/dub");
  sources = [{ ...vidfast, enabled: false }];
  assert.equal((await post("/api/play/resolve", movie)).status, 400);
  assert.equal((await post("/api/play/hianime", { sourceId: "hianime", args: {} })).status, 400);
  assert.equal((await post("/api/sources/test", { entry: { ...vidfast, movieUrl: "http://example.com" } })).status, 400);
  assert.equal((await post("/api/sources/test", { entry: { ...vidfast, movieUrl: "https://example.com/{id}" } })).status, 200);
  assert.equal(tested.movieUrl, "https://example.com/{id}");
});
