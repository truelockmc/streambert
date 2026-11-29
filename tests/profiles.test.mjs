import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createAuth } from "../src/server/auth.js";
import { parseServerConfig } from "../src/server/config.js";
import { createProfiles, COLORS, MAIN_ID } from "../src/server/profiles.js";
import { createProfileStore } from "../src/server/profileStore.js";

function fixture(t, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "streambert-profiles-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "profiles.json");
  return { dir, file, profiles: createProfiles({ file, ...options }) };
}

test("main profile reuses existing storage and is created only once", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "streambert-upgrade-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createProfileStore(dir);
  store.apply("default", { set: { history: ["legacy"] } });
  await store.flush();

  const file = path.join(dir, "profiles.json");
  const profiles = createProfiles({ file });
  assert.deepEqual(profiles.list(), [
    { id: MAIN_ID, name: "Main", color: COLORS[0], kids: false, main: true, hasPin: false },
  ]);
  assert.deepEqual(createProfileStore(dir).load(profiles.list()[0].id), { history: ["legacy"] });
  await profiles.update(MAIN_ID, { name: "Family" });
  assert.equal(createProfiles({ file }).list()[0].name, "Family");
});

test("validates profile changes and enforces the household limit", async (t) => {
  const { profiles } = fixture(t);
  const color = COLORS[1];
  const kid = await profiles.create({ name: " Kid ", color, kids: true, ageLimit: "13" });
  assert.match(kid.id, /^p-[a-f0-9]{10}$/);
  assert.deepEqual(kid, { id: kid.id, name: "Kid", color, kids: true, main: false, hasPin: false });
  assert.equal(profiles.get(kid.id).ratingCountry, "US");
  await assert.rejects(profiles.create({ name: " ", color }), { code: "invalidName" });
  await assert.rejects(profiles.update(kid.id, { color: "#123456" }), { code: "invalidColor" });
  await assert.rejects(profiles.update(kid.id, { ageLimit: "none" }), { code: "invalidAge" });
  await assert.rejects(profiles.update(kid.id, { ratingCountry: "USA" }), { code: "invalidCountry" });
  await assert.rejects(profiles.update(MAIN_ID, { kids: true }), { code: "mainLocked" });
  await assert.rejects(profiles.remove(MAIN_ID), { code: "mainLocked" });
  for (let i = 0; i < 6; i++) await profiles.create({ name: `Profile ${i}`, color });
  await assert.rejects(profiles.create({ name: "Ninth", color }), { code: "tooMany" });
});

test("PIN attempts are serialized and the lock expires after five minutes", async (t) => {
  let now = 1000;
  const { profiles, file } = fixture(t, { now: () => now });
  const { id } = await profiles.create({ name: "Adult", color: COLORS[2] });
  assert.equal(await profiles.setOwnPin(id, { pin: "0123" }), "ok");
  const version = profiles.get(id).version;
  assert.equal(profiles.list().find((p) => p.id === id).hasPin, true);
  assert.equal(Object.hasOwn(profiles.list().find((p) => p.id === id), "pin"), false);
  assert.match(createProfiles({ file }).get(id).pin.hash, /^[a-f0-9]{64}$/);
  assert.equal(await profiles.setOwnPin(id, { current: "9999", pin: null }), "wrong");
  assert.deepEqual(await Promise.all(Array.from({ length: 4 }, () => profiles.checkPin(id, "9999"))),
    ["wrong", "wrong", "wrong", { lockedFor: 300 }]);
  assert.deepEqual(await profiles.checkPin(id, "0123"), { lockedFor: 300 });
  now += 300000;
  assert.equal(await profiles.setOwnPin(id, { current: "0123", pin: "9876" }), "ok");
  assert.equal(profiles.get(id).version, version + 1);
  assert.equal(await profiles.checkPin(id, "9876"), "ok");
  assert.equal(await profiles.checkPin(MAIN_ID), "ok");
});

test("management can remove another profile PIN and startup can reset the main PIN", async (t) => {
  const { profiles } = fixture(t);
  const { id } = await profiles.create({ name: "Adult", color: COLORS[2] });
  await profiles.update(id, { pin: "1111" });
  assert.equal(profiles.get(id).pin, null);
  await assert.rejects(profiles.setOwnPin(id, { pin: 1111 }), { code: "invalidPin" });
  await profiles.setOwnPin(id, { pin: "1111" });
  const version = profiles.get(id).version;
  await profiles.update(id, { removePin: true });
  assert.equal(profiles.get(id).pin, null);
  assert.equal(profiles.get(id).version, version + 1);
  await profiles.setOwnPin(MAIN_ID, { pin: "1111" });
  await assert.rejects(profiles.update(MAIN_ID, { removePin: true }), { code: "mainLocked" });
  assert.equal(profiles.resetMainPin(), true);
  assert.equal(profiles.resetMainPin(), false);
  assert.equal(parseServerConfig({ STREAMBERT_RESET_MAIN_PIN: "1" }, "/config").resetMainPin, false);
  assert.equal(parseServerConfig({
    STREAMBERT_SERVER: "1", STREAMBERT_PASSWORD: "password", STREAMBERT_RESET_MAIN_PIN: "1",
  }, "/config").resetMainPin, true);
});

test("profile cookies expire and reject modifications or a changed password", () => {
  let now = 0;
  const options = { secret: Buffer.alloc(32, 1), now: () => now };
  const auth = createAuth({ ...options, password: "a" });
  const token = auth.issueProfile("p-0123456789", 3);
  assert.deepEqual(auth.verifyProfile(token), { profileId: "p-0123456789", version: 3 });
  assert.equal(auth.verifyProfile(token.replace(".3.", ".4.")), null);
  assert.equal(auth.verifyProfile(auth.issueSession()), null);
  assert.equal(createAuth({ ...options, password: "b" }).verifyProfile(token), null);
  now = 2592000 * 1000;
  assert.equal(auth.verifyProfile(token), null);
});

test("removing storage drops pending and persisted data while protecting reserved IDs", async (t) => {
  const { dir } = fixture(t);
  const store = createProfileStore(dir);
  const id = "p-0123456789";
  store.apply(id, { set: { history: ["watched"] } });
  await store.flush();
  store.apply(id, { set: { history: ["pending"] } });
  store.remove(id);
  await store.flush();
  assert.deepEqual(store.load(id), {});
  assert.deepEqual(createProfileStore(dir).load(id), {});
  assert.throws(() => store.remove(MAIN_ID), /reserved/);
  assert.throws(() => store.remove("household"), /reserved/);
  assert.throws(() => store.remove(".."), /bad profile id/);
});
