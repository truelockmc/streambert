import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createServerStorage } from "../src/web/serverStorage.js";
import { installWebBridge } from "../src/web/bridge.js";
import { mapPlayerKey } from "../src/web/playerKeys.js";
import { externalLinks } from "../src/web/externalLinks.js";
import { languageLabel, trackLanguage } from "../src/web/subtitleLabel.js";
const require = createRequire(import.meta.url);
const { createAuth, loadOrCreateSecret } = require("../src/server/auth");
const { parseServerConfig } = require("../src/server/config");
const { captureIpc, makePathGuard } = require("../src/server/ipcRegistry");
const { createProfileStore } = require("../src/server/profileStore");
const { createProfiles } = require("../src/server/profiles");
const { createProfileHandler } = require("../src/server/profileRoutes");
const { createEventHub } = require("../src/server/events");
const { startHttpServer } = require("../src/server/httpServer");
const { createStreamRegistry, createStreamHandler, signedStreamPath, streamLink } = require("../src/server/streams");
const { createFileHandler } = require("../src/server/fileRoutes");
const { createResolver } = require("../src/server/resolver");
const { authorizePublicUrl } = require("../src/server/netGuard");
const { rewritePlaylist } = require("../src/ipc/streamProxy");
const { DEFAULT_SOURCES } = require("../src/shared/sources");

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "streambert-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const post = (value, headers = {}) => ({
  method: "POST", headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("server config and auth validate defaults, passwords and expiry", async (t) => {
  assert.equal(parseServerConfig({}, "/config").enabled, false);
  assert.throws(() => parseServerConfig({ STREAMBERT_SERVER: "1" }, "/config"), /PASSWORD/);
  const config = parseServerConfig({
    STREAMBERT_SERVER: "1", STREAMBERT_PASSWORD: "secret", STREAMBERT_PORT: "8100", STREAMBERT_MAX_HIDDEN_PAGES: "-2",
  }, "/config");
  assert.equal(config.port, 8100);
  assert.equal(config.maxHiddenPages, 1);
  const file = path.join(temp(t), "secret");
  const secret = loadOrCreateSecret(file);
  assert.deepEqual(loadOrCreateSecret(file), secret);
  let now = 0;
  const auth = createAuth({ password: "secret", secret, now: () => now });
  assert.ok(await auth.checkPassword("secret"));
  assert.ok(!await auth.checkPassword("Secret"));
  const session = auth.issueSession();
  assert.ok(auth.verifySession(session));
  assert.ok(!createAuth({ password: "updated", secret, now: () => now }).verifySession(session));
  const params = new URLSearchParams(auth.signUrl("/s/a", 60));
  const verify = (url) => auth.verifyUrl(url, params.get("exp"), params.get("sig"));
  assert.ok(verify("/s/a"));
  assert.ok(!verify("/s/b"));
  now = 61000;
  assert.ok(!verify("/s/a"));
  now = 32 * 86400e3;
  assert.ok(!auth.verifySession(session));
});

test("static and RPC path containment checks resolve filesystem links", (t) => {
  const dir = temp(t);
  const allowed = path.join(dir, "allowed");
  const other = path.join(dir, "other");
  fs.mkdirSync(allowed);
  fs.mkdirSync(other);
  fs.symlinkSync(other, path.join(allowed, "link"), process.platform === "win32" ? "junction" : "dir");
  const guard = makePathGuard([allowed]);
  assert.ok(guard(path.join(allowed, "new.mp4")));
  assert.ok(!guard(other));
  assert.ok(!guard(path.join(allowed, "link", "new.mp4")));
});

test("independent first writes merge and pending entries survive server updates", async (t) => {
  const dir = temp(t);
  const server = createProfileStore(dir);
  const createClient = () => createServerStorage({
    initial: server.load("default"),
    post: async (change) => server.apply("default", change),
  });
  const tv = createClient();
  const phone = createClient();
  tv.set("progress", { movie: 15 });
  phone.set("progress", { episode: 28 });
  assert.deepEqual(phone.applyRemote({ merge: { progress: { movie: 15 } } }), ["progress"]);
  assert.deepEqual(phone.get("progress"), { movie: 15, episode: 28 });
  await Promise.all([tv.flush(), phone.flush()]);
  assert.deepEqual(server.load("default").progress, { movie: 15, episode: 28 });
  await server.flush();
  assert.deepEqual(createProfileStore(dir).load("default").progress, { movie: 15, episode: 28 });
});

test("RPC allowlist, browser login, static assets, signed stream children and file ranges", async (t) => {
  const dir = temp(t);
  const ui = path.join(dir, "dist-web");
  fs.mkdirSync(ui);
  const login = path.join(dir, "login.html");
  const movie = path.join(dir, "movie.mp4");
  fs.writeFileSync(login, "login");
  fs.writeFileSync(path.join(ui, "index.html"), "Streambert");
  fs.writeFileSync(movie, Buffer.alloc(1000));
  const auth = createAuth({ password: "secret", secret: Buffer.alloc(32) });
  const hub = createEventHub();
  const store = createProfileStore(dir);
  const profiles = createProfiles({ file: path.join(dir, "profiles.json") });
  const guard = makePathGuard([dir]);
  const ipc = { handle() {} };
  const registry = captureIpc(ipc, { isPathAllowed: guard });
  ipc.handle("get-app-version", () => "2.7.0");
  ipc.handle("file-exists", () => true);
  const upstream = http.createServer((req, res) => {
    if (req.url === "/list.m3u8") res.end("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.key\"\nsegment.ts\n");
    else res.end(req.url === "/segment.ts" ? "segment" : "key");
  }).listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const base = `http://127.0.0.1:${upstream.address().port}`;
  let now = Date.now();
  const streams = createStreamRegistry({ now: () => now });
  const entry = streams.add({ url: base + "/list.m3u8", headers: {}, kind: "hls" });
  const converted = [];
  const files = createFileHandler({
    getDownloads: () => [{ id: "sample", filePath: movie, subtitlePaths: [] }], isPathAllowed: guard, auth,
    getProfile: profiles.get,
    detect: async () => true, convert: async (file) => { converted.push(file); },
  });
  const streamHandler = createStreamHandler({ streams, auth, authorizeUrl: async (value) => {
    const url = new URL(value);
    assert.equal(url.origin, base);
    return url;
  } });
  const server = await startHttpServer({
    port: 0, host: "127.0.0.1", staticDir: ui, auth, registry, hub, store, profiles,
    handleProfiles: createProfileHandler({ profiles, auth, store, hub }),
    loginHtmlPath: login, bootstrap: () => ({ appVersion: "2.7.0" }),
    handleStream: async (req, res, context) => await streamHandler(req, res, context) || await files(req, res, context),
  });
  t.after(async () => {
    hub.close();
    server.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([store.flush(), new Promise((resolve) => server.close(resolve)), new Promise((resolve) => upstream.close(resolve))]);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (name, options) => fetch(origin + name, { redirect: "manual", ...options });
  assert.equal((await request("/")).status, 302);
  assert.equal((await request("/api/bootstrap")).status, 401);
  assert.equal((await request("/api/files/download/sample")).status, 401);
  assert.equal((await request("/login")).status, 200);
  assert.equal((await request("/api/login", post({ password: "secret" }, { Origin: "https://example.org" }))).status, 403);
  const response = await request("/api/login", post({ password: "secret" }));
  assert.equal(response.status, 204);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const headers = { cookie };
  assert.equal(await (await request("/library", { headers })).text(), "Streambert");
  assert.equal((await request("/..%2fpackage.json", { headers })).status, 404);
  assert.equal((await request("/api/bootstrap", { headers })).status, 409);
  const chosen = await request("/api/profiles/select", post({ id: "default" }, headers));
  assert.equal(chosen.status, 204);
  headers.cookie += "; " + chosen.headers.get("set-cookie").split(";")[0];
  const saveSourceList = (sources, previous = DEFAULT_SOURCES) =>
    request("/api/sources/save", post({ previous, sources }, headers)).then((reply) => reply.json());
  const renamed = DEFAULT_SOURCES.map((source, index) => index === 0 ? { ...source, label: "Renamed" } : source);
  const toggled = DEFAULT_SOURCES.map((source, index) => index === 1 ? { ...source, enabled: false } : source);
  const saves = await Promise.all([saveSourceList(renamed), saveSourceList(toggled)]);
  const winner = saves.find(({ applied }) => applied);
  const conflict = saves.find(({ applied }) => !applied);
  assert.ok(winner && conflict);
  assert.deepEqual(conflict.sources, winner.sources);
  const combined = [renamed[0], toggled[1], ...DEFAULT_SOURCES.slice(2)];
  assert.deepEqual(await saveSourceList(combined, conflict.sources), { applied: true, sources: combined });
  assert.deepEqual((await (await request("/api/bootstrap", { headers })).json()).storage.playerSources, combined);
  assert.deepEqual(await (await request("/api/rpc/get-app-version", post({ args: [] }, headers))).json(), { result: "2.7.0" });
  assert.equal((await request("/api/rpc/reset-app", post({ args: [] }, headers))).status, 403);
  assert.equal((await request("/api/rpc/file-exists", post({ args: [path.resolve(dir, "..", "outside.txt")] }, headers))).status, 403);
  assert.equal((await request("/api/storage", post({ profileId: "default", change: { merge: { progress: { a: 1 } } } }, headers))).status, 204);
  assert.deepEqual((await (await request("/api/bootstrap", { headers })).json()).storage.progress, { a: 1 });
  const downloaded = await request("/api/files/download/sample", { headers: { ...headers, range: "bytes=100-199" } });
  assert.equal(downloaded.status, 206);
  assert.equal(downloaded.headers.get("content-range"), "bytes 100-199/1000");
  assert.equal((await downloaded.arrayBuffer()).byteLength, 100);
  // Preparing a TS download converts it once and returns signed links that work without the cookie.
  assert.equal((await request("/api/files/prepare/sample", post({}))).status, 401);
  const prepared = await (await request("/api/files/prepare/sample", post({}, headers))).json();
  assert.deepEqual(converted, [movie]);
  assert.match(prepared.src, /^\/api\/files\/download\/sample\?profile=default&exp=\d+&sig=[a-f0-9]{64}$/);
  assert.equal((await request(prepared.src, { headers: { range: "bytes=0-9" } })).status, 206);
  assert.equal((await request(prepared.src.replace(/sig=[a-f0-9]+/, "sig=" + "0".repeat(64)))).status, 401);
  assert.equal((await request(prepared.src.replace("/download/", "/subtitle/") .replace("?", "/0?"))).status, 401);
  assert.equal((await request(entry.path)).status, 403);
  // The player gets a signed path too: iOS's native HLS player may not send the cookie.
  const playerPath = signedStreamPath(entry, auth);
  assert.equal(playerPath.split("?")[0], entry.path);
  assert.equal((await request(playerPath)).status, 200);
  const external = streamLink(origin, entry, auth);
  assert.match(new URL(external).pathname, /index\.m3u8$/);
  const list = await (await fetch(external)).text();
  const segment = list.split("\n").find((line) => line.startsWith("/s/"));
  assert.match(segment, /\/p\/1\.ts\?exp=/);
  assert.match(list, /\/p\/0\.key\?exp=/);
  assert.equal(await (await request(segment)).text(), "segment");
  assert.equal((await request(segment.replace("/p/1", "/p/999"))).status, 404);
  assert.equal((await request(segment.replace(/sig=[a-f0-9]+/, "sig=bad"))).status, 403);
  now += 21601000;
  assert.equal((await fetch(external)).status, 404);
  await store.flush();
});

test("extensionless HLS children receive resource types from the playlist", () => {
  const base = "https://media.example/";
  const map = (url, suffix) => new URL(url).pathname + suffix;
  assert.equal(rewritePlaylist(
    "#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,URI=\"captions\"\n#EXT-X-STREAM-INF:BANDWIDTH=300000\nauto",
    base, map,
  ), "#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,URI=\"/captions.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=300000\n/auto.m3u8");
  assert.equal(rewritePlaylist("#EXTM3U\n#EXT-X-MAP:URI=\"init\"\n#EXTINF:2\npart", base, map),
    "#EXTM3U\n#EXT-X-MAP:URI=\"/init.mp4\"\n#EXTINF:2\n/part.m4s");
});

test("private upstream requests are refused", async () => {
  for (const host of ["127.0.0.1", "169.254.169.254", "192.168.1.1", "[::ffff:127.0.0.1]"]) {
    await assert.rejects(authorizePublicUrl(`http://${host}/`), /Private/);
  }
});

test("resolver holds the concurrency limit and frees a timed-out slot", async () => {
  let called = 0;
  const queue = [];
  const resolver = createResolver({ maxPages: 1, timeoutMs: 30, openPage: () => {
    called++;
    return called === 1 ? new Promise(() => {}) : Promise.resolve({ kind: "hls" });
  } });
  const first = resolver.resolve({ url: "first" });
  const second = resolver.resolve({ url: "second" }, { onQueue: (pos) => queue.push(pos) });
  await assert.rejects(first, /Timed out/);
  assert.deepEqual(await second, { kind: "hls" });
  assert.ok(queue.includes(1));
  assert.equal(called, 2);
  resolver.close();
});

test("an older capture cannot replace the result of a newer retry", async (t) => {
  const captures = [];
  const resolver = createResolver({
    maxPages: 2,
    openPage: () => new Promise((resolve) => captures.push(resolve)),
  });
  t.after(() => resolver.close());
  const input = { url: "https://provider.example/tv/1/1/1" };
  const first = resolver.resolve(input);
  const retry = resolver.resolve(input, { refresh: true });
  const older = { url: "https://media.example/old.m3u8" };
  const newer = { url: "https://media.example/new.m3u8" };

  captures[1](newer);
  assert.equal(await retry, newer);
  captures[0](older);
  assert.equal(await first, older);
  assert.equal(await resolver.resolve(input), newer);
});

test("web bridge covers preload methods and remotes double Down to exit", () => {
  const shim = {};
  installWebBridge({}, { window: shim, EventSource: class {} });
  const preload = fs.readFileSync("preload.js", "utf8");
  for (const [, key] of preload.matchAll(/^  (\w+):/gm)) assert.ok(key in shim.electron, key);
  assert.equal(mapPlayerKey({ key: "Enter", repeat: true }, { lastDownAt: null, now: 1 }).action, "ignore");
  assert.equal(mapPlayerKey({ key: "ArrowDown" }, { lastDownAt: 1, now: 1999 }).action, "exit");
  assert.equal(mapPlayerKey({ key: "ArrowUp" }, { lastDownAt: null, now: 1 }).action, "showControls");
  assert.equal(languageLabel("en", "Subtitles", "en"), "English");
  assert.equal(languageLabel("unknown", "Subtitles 1", "en"), "Subtitles 1");
  assert.equal(trackLanguage("unknown"), "und");
  const links = externalLinks("https://media.example/s/signed/index?exp=1&sig=ff", { userAgent: "Android 11", kind: "hls" });
  assert.equal(links[0].href, "intent://media.example/s/signed/index?exp=1&sig=ff#Intent;scheme=https;action=android.intent.action.VIEW;type=application/vnd.apple.mpegurl;end");
});
