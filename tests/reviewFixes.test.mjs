import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { DEFAULT_SOURCES } from "../src/shared/sources.js";
import { getSources } from "../src/utils/api.js";
import { setStorageBackend, storage } from "../src/utils/storage.js";

const require = createRequire(import.meta.url);
const { responseSize } = require("../src/server/hiddenPage");
const { createSourceTester } = require("../src/server/sourceTest");
const vidfast = DEFAULT_SOURCES.find((source) => source.id === "vidfast");

test("MP4 size comes from Content-Range, then Content-Length", () => {
  assert.equal(responseSize({ "Content-Range": ["bytes 0-1/734003200"] }), 734003200);
  assert.equal(responseSize({ "content-length": ["2048"] }), 2048);
  assert.equal(responseSize({ "Content-Range": ["bytes 0-1/*"], "Content-Length": ["2"] }), 2);
  assert.equal(responseSize({}), 0);
});

test("source testing fetches the HLS key and reports a refused key", async () => {
  const calls = [];
  const tester = createSourceTester({
    resolve: async () => ({ url: "https://cdn.example/a/index.m3u8", kind: "hls", headers: {} }),
    fetch: async (url, _headers, options) => {
      calls.push([url, options.range]);
      if (url.endsWith(".m3u8")) {
        return { status: 200, text: async () => '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:4,\ns1.ts\n' };
      }
      return { status: url.endsWith("key.bin") ? 403 : 206 };
    },
  });
  const result = await tester.test({ ...vidfast, tvUrl: null });
  assert.deepEqual(result, { movie: { status: "failed", reason: "stream refused replay (403)" } });
  assert.deepEqual(calls[1], ["https://cdn.example/a/key.bin", undefined]);
});

test("unencrypted playlists skip the key", async () => {
  const urls = [];
  const tester = createSourceTester({
    resolve: async () => ({ url: "https://cdn.example/a/index.m3u8", kind: "hls", headers: {} }),
    fetch: async (url) => {
      urls.push(url);
      return url.endsWith(".m3u8")
        ? { status: 200, text: async () => "#EXTM3U\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:4,\ns1.ts\n" }
        : { status: 206 };
    },
  });
  assert.deepEqual(await tester.test({ ...vidfast, tvUrl: null }), { movie: { status: "works" } });
  assert.deepEqual(urls, ["https://cdn.example/a/index.m3u8", "https://cdn.example/a/s1.ts"]);
});

test("the source list is cached until storage changes", () => {
  globalThis.window ??= { electron: {} };
  const memory = new Map();
  setStorageBackend({
    get: (key) => memory.has(key) ? structuredClone(memory.get(key)) : null,
    set: (key, value) => memory.set(key, structuredClone(value)),
    remove: (key) => memory.delete(key),
    clearAll: () => memory.clear(),
  });
  const first = getSources();
  assert.equal(getSources(), first);
  storage.set("playerSources", DEFAULT_SOURCES.map((source) => ({ ...source, enabled: source.id !== "vidfast" })));
  assert.equal(getSources().find((source) => source.id === "vidfast").enabled, false);
  storage.remove("playerSources");
  assert.equal(getSources(), DEFAULT_SOURCES);
});

test("a refused storage change is dropped instead of blocking later saves", async () => {
  const { createServerStorage } = await import("../src/web/serverStorage.js");
  const posted = [];
  let refuse = true;
  const storage = createServerStorage({
    initial: {},
    post: async (change) => {
      posted.push(change);
      if (refuse) throw Object.assign(new Error("Not allowed for this profile"), { status: 403 });
    },
  });
  storage.set("playerSources", []);
  assert.equal(await storage.flush(), false);
  refuse = false;
  storage.set("history", ["a"]);
  assert.equal(await storage.flush(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(posted.at(-1))), { set: { history: ["a"] } });
});

test("a server error is retried rather than dropped", async () => {
  const { createServerStorage } = await import("../src/web/serverStorage.js");
  const posted = [];
  let fail = true;
  const storage = createServerStorage({
    initial: {}, retryMs: 60000,
    post: async (change) => {
      posted.push(change);
      if (fail) throw Object.assign(new Error("Server error"), { status: 500 });
    },
  });
  storage.set("history", ["a"]);
  assert.equal(await storage.flush(), false);
  fail = false;
  assert.equal(await storage.flush(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(posted.at(-1))), { set: { history: ["a"] } });
});

test("a damaged profiles.json stops start-up with recovery steps", async (t) => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-prof-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "profiles.json");
  fs.writeFileSync(file, "{broken");
  const { createProfiles } = require("../src/server/profiles.js");
  assert.throws(() => createProfiles({ file }), /move it aside to start again/);
});
