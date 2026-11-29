import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createServerRuntime } from "../src/server/runtime.js";
import { createEventHub, createWindowStub } from "../src/server/events.js";
import { captureIpc, makePathGuard } from "../src/server/ipcRegistry.js";

async function runtimeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "streambert-profile-routes-"));
  const downloadDir = path.join(dir, "Downloads");
  const legacy = path.join(dir, "profiles", "default");
  fs.mkdirSync(downloadDir);
  fs.mkdirSync(legacy, { recursive: true });
  fs.writeFileSync(path.join(legacy, "storage.json"), JSON.stringify({
    history: ["old"], playerSources: [], invidiousBase: "https://example.org", watched: { movie_1: true },
  }));
  const filename = (id) => path.join(downloadDir, id + ".mp4");
  const entries = [{
    id: "legacy", name: "Main movie", status: "completed", filePath: filename("legacy"), mediaType: "movie", tmdbId: 1,
  }];
  fs.writeFileSync(entries[0].filePath, Buffer.alloc(200));
  const downloads = {
    getDownloads: () => entries,
    updateDownload: (id, patch) => Object.assign(entries.find((entry) => entry.id === id), patch),
    isActive: () => false,
    deleteDownload(id) {
      const index = entries.findIndex((entry) => entry.id === id);
      if (index < 0) return { ok: false };
      fs.rmSync(entries[index].filePath);
      entries.splice(index, 1);
      return { ok: true };
    },
  };
  const hub = createEventHub();
  const runtime = createServerRuntime({
    config: { downloadDir, allowedDirs: [], port: 0, host: "127.0.0.1", password: "test", maxHiddenPages: 2 },
    userData: dir, root: process.cwd(), hub, bootstrap: () => ({}), downloads,
  });
  t.after(async () => {
    await runtime.close();
    fs.rmSync(dir, { force: true, recursive: true });
  });
  const ipc = { handle() {} };
  const registry = captureIpc(ipc, { isPathAllowed: makePathGuard([downloadDir]), prepare: runtime.prepare, override: runtime.override });
  ipc.handle("secure-store-set", () => true);
  const server = await runtime.start(registry);
  const origin = "http://127.0.0.1:" + server.address().port;
  const window = createWindowStub(hub, { route: runtime.routeEvent });
  async function device() {
    const cookies = new Map();
    async function request(route, body, method = body === undefined ? "GET" : "POST", extra = {}) {
      const headers = { cookie: [...cookies].map(([key, val]) => key + "=" + val).join("; "), ...extra };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const response = await fetch(origin + route, { method, headers, body: JSON.stringify(body) });
      for (const item of response.headers.getSetCookie()) {
        const [key, val] = item.split(";")[0].split("=");
        if (val) cookies.set(key, val);
        else cookies.delete(key);
      }
      return response;
    }
    assert.equal((await request("/api/login", { password: "test" })).status, 204);
    return request;
  }
  return { device, dir, entries, filename, hub, window };
}

test("the storage route writes source results to disk before acknowledging them", async (t) => {
  const { device, dir } = await runtimeFixture(t);
  const main = await device();
  await main("/api/profiles/select", { id: "default" });
  const file = path.join(dir, "profiles", "household", "storage.json");
  const playerSources = [{ id: "vidfast", web: { movie: "failed", reasons: { movie: "timed out" } } }];
  assert.equal((await main("/api/storage", { change: { set: { playerSources } } })).status, 204);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).playerSources, playerSources);
  assert.equal((await main("/api/storage", { change: { remove: ["playerSources"] } })).status, 204);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).playerSources, undefined);
});

async function messagesUntil(request) {
  const response = await request("/api/events");
  assert.equal(response.status, 200);
  const iterator = response.body.pipeThrough(new TextDecoderStream()).values();
  let pending = "";
  return async (channel) => {
    const messages = [];
    for (;;) {
      const end = pending.indexOf("\n\n");
      if (end < 0) {
        const { value, done } = await iterator.next();
        assert.equal(done, false);
        pending += value;
        continue;
      }
      const packet = pending.slice(0, end);
      pending = pending.slice(end + 2);
      if (!packet.startsWith("data: ")) continue;
      const message = JSON.parse(packet.slice(6));
      if (message.channel === channel) return messages;
      messages.push(message);
    }
  };
}

test("profile routes preserve legacy data and scope storage, events and downloads", { timeout: 15000 }, async (t) => {
  const { device, entries, filename, hub, window } = await runtimeFixture(t);
  const [main, adult, kids] = await Promise.all([device(), device(), device()]);
  assert.equal((await main("/api/bootstrap")).status, 409);
  const color = "#3498db";
  const adultId = (await (await main("/api/profiles", { name: "Adult", color })).json()).id;
  const kidsId = (await (await main("/api/profiles", { name: "Kid", color, kids: true, ageLimit: "7" })).json()).id;
  for (const [request, id] of [[main, "default"], [adult, adultId], [kids, kidsId]]) {
    assert.equal((await request("/api/profiles/select", { id })).status, 204);
  }
  assert.equal((await adult("/api/profiles", { name: "Other", color })).status, 403);
  assert.equal((await kids("/api/storage", { change: { remove: ["ageLimit"] } })).status, 403);
  assert.equal((await adult("/api/storage", { change: { set: { invidiousBase: "example" } } })).status, 403);
  assert.equal((await main("/api/storage", { change: { set: { downloadCleanupDays: -1 } } })).status, 403);
  const boot = await (await main("/api/bootstrap")).json();
  assert.deepEqual(boot.storage.history, ["old"]);
  assert.equal(boot.storage.invidiousBase, "https://example.org");
  assert.equal((await (await kids("/api/bootstrap")).json()).storage.ageLimit, "7");
  assert.ok(entries[0].watchedAt > Date.now() - 10000);

  const streams = await Promise.all([main, adult, kids].map(messagesUntil));
  await Promise.all(streams.map((read) => read("hello")));
  assert.equal((await adult("/api/storage", { profileId: "default", change: { merge: { progress: { movie_1: 10 } } } })).status, 204);
  assert.equal((await main("/api/storage", { change: { set: { downloadCleanupDays: 5 } } })).status, 204);
  assert.equal((await main("/api/storage", { change: { merge: { progress: { movie_2: 20 } } } })).status, 204);
  assert.deepEqual((await (await adult("/api/bootstrap")).json()).storage.progress, { movie_1: 10 });
  assert.deepEqual((await (await main("/api/bootstrap")).json()).storage.progress, { movie_2: 20 });
  assert.equal((await (await adult("/api/bootstrap")).json()).storage.history, undefined);

  const filePath = filename("owned");
  fs.writeFileSync(filePath, Buffer.alloc(100));
  entries.push({ id: "owned", filePath, status: "completed", profileId: adultId, mediaType: "movie", tmdbId: 1 });
  window.webContents.send("download-progress", { id: "owned", progress: 50 });
  hub.broadcast("end-check");
  const [mainEvents, adultEvents, kidsEvents] = await Promise.all(streams.map((read) => read("end-check")));
  assert.deepEqual(mainEvents.map(({ channel }) => channel), ["storage-changed", "storage-changed", "download-progress"]);
  assert.deepEqual(adultEvents.map(({ channel }) => channel), ["storage-changed", "storage-changed", "download-progress"]);
  assert.deepEqual(kidsEvents.map(({ channel }) => channel), ["storage-changed"]);
  assert.deepEqual(mainEvents[1].payload.merge.progress, { movie_2: 20 });
  assert.deepEqual(adultEvents[0].payload.merge.progress, { movie_1: 10 });
  assert.deepEqual(kidsEvents[0].payload.set, { downloadCleanupDays: 5 });

  const rpc = (request, channel, ...args) => request("/api/rpc/" + channel, { args });
  assert.deepEqual((await (await rpc(adult, "get-downloads")).json()).result.map(({ id }) => id), ["owned"]);
  assert.deepEqual((await (await rpc(main, "get-downloads")).json()).result.map(({ ownerName }) => ownerName), ["Main", "Adult"]);
  assert.equal((await rpc(kids, "run-download", {})).status, 403);
  assert.equal((await rpc(adult, "delete-download", { id: "legacy" })).status, 403);
  assert.equal((await rpc(adult, "secure-store-set", {})).status, 403);
  assert.equal((await adult("/api/files/prepare/legacy", {})).status, 404);
  assert.equal((await adult("/api/files/download/legacy")).status, 404);
  assert.equal((await adult("/api/files/prepare/owned", {})).status, 200);
  const legacyTime = entries[0].watchedAt;
  assert.equal((await adult("/api/storage", { change: { merge: { watched: { movie_1: true } } } })).status, 204);
  assert.ok(entries[1].watchedAt);
  assert.equal(entries[0].watchedAt, legacyTime);
  assert.equal((await adult("/api/storage", { change: { merge: { watched: { movie_1: null } } } })).status, 204);
  assert.equal(entries[1].watchedAt, null);
  assert.equal((await rpc(main, "delete-all-downloads", { ids: ["legacy"] })).status, 200);
  assert.deepEqual(entries.map(({ id }) => id), ["owned"]);
  assert.equal((await adult("/api/storage", { change: { set: { history: [] } } }, "POST", {
    "X-Streambert-Profile": "default",
  })).status, 409);
});

test("PIN changes revoke existing event streams and management checks the main PIN", { timeout: 15000 }, async (t) => {
  const { device } = await runtimeFixture(t);
  const [first, second, picker] = await Promise.all([device(), device(), device()]);
  const select = (request, pin) => request("/api/profiles/select", { id: "default", pin });
  assert.equal((await select(first)).status, 204);
  assert.equal((await select(second)).status, 204);
  const read = await messagesUntil(second);
  await read("hello");
  assert.equal((await first("/api/profiles/me/pin", { pin: "1111" })).status, 204);
  await read("profile-invalidated");
  assert.equal((await second("/api/bootstrap")).status, 409);
  assert.equal((await first("/api/bootstrap")).status, 200); // the device that set the PIN stays in
  const creation = { name: "Adult", color: "#3498db" };
  assert.equal((await picker("/api/profiles", creation)).status, 403);
  const created = await picker("/api/profiles", { ...creation, pin: "1111" });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.equal((await first("/api/profiles/select", { id })).status, 204);
  assert.equal((await picker("/api/profiles/" + id, { pin: "1111" }, "DELETE")).status, 204);
  assert.equal((await first("/api/bootstrap")).status, 409);
  for (let i = 0; i < 4; i++) assert.equal((await select(first, "2222")).status, 403);
  const locked = await select(first, "2222");
  assert.equal(locked.status, 429);
  assert.equal((await locked.json()).retryAfter, 300);
  assert.equal((await select(first, "1111")).status, 429);
});
