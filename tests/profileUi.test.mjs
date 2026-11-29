import assert from "node:assert/strict";
import { test } from "node:test";
import profileData from "../src/server/profileData.js";
import { canManageHousehold, HOUSEHOLD_KEYS, restorableKeys } from "../src/utils/profile.js";
import { filterByOwner, groupByOwner, sortDownloads } from "../src/utils/downloadAdmin.js";
import { nextPin } from "../src/web/profiles/pin.js";

test("backup restore omits shared and kids-locked keys when required", (t) => {
  t.after(() => { delete globalThis.window; });
  assert.deepEqual(HOUSEHOLD_KEYS, profileData.HOUSEHOLD_KEYS);
  const keys = ["history", "playerSources", "ageLimit"];
  assert.equal(canManageHousehold(), true);
  assert.deepEqual(restorableKeys(keys), keys);
  globalThis.window = { electron: { profile: { main: false } } };
  assert.deepEqual(restorableKeys(keys), ["history", "ageLimit"]);
  globalThis.window.electron.profile.kids = true;
  assert.deepEqual(restorableKeys(keys), ["history"]);
});

test("PIN entry retains leading zeros and handles backspace", () => {
  assert.equal(nextPin("", "0"), "0");
  assert.equal(nextPin("0123", "4"), "0123");
  assert.equal(nextPin("0123", "back"), "012");
  assert.equal(nextPin("012", "a"), "012");
});

test("download admin groups, filters and sorts current and legacy records", () => {
  const entries = [
    { id: 1, ownerName: "Main", sizeBytes: 10, completedAt: 3 },
    { id: 2, profileId: "adult", sizeBytes: 30, completedAt: 1 },
    { id: 3, profileId: "adult", sizeBytes: 5, startedAt: 2 },
  ];
  assert.deepEqual(groupByOwner(entries).map((group) => [group.ownerId, group.count, group.bytes]),
    [["adult", 2, 35], ["default", 1, 10]]);
  assert.deepEqual(filterByOwner(entries, "default").map(({ id }) => id), [1]);
  assert.deepEqual(sortDownloads(entries, "size", "desc").map(({ id }) => id), [2, 1, 3]);
  assert.deepEqual(sortDownloads(entries, "date", "asc").map(({ id }) => id), [2, 3, 1]);
});
