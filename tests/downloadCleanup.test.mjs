import assert from "node:assert/strict";
import { test } from "node:test";
import { planCleanup } from "../src/server/downloadCleanup.js";
import { downloadKey, ownerOf, stampWatched, visibleDownloads } from "../src/server/downloadAccess.js";

const DAY = 86400000;
const GB = 1024 ** 3;
const now = 100 * DAY;
const owned = (id, extra = {}) => ({ id, status: "completed", completedAt: id, size: GB, ...extra });
const options = (isBusy = () => false) => ({ now, sizeOf: (entry) => entry.size, isBusy });

test("cleanup expires watched files and counts busy files toward the space limit", () => {
  const files = [
    owned(1, { watchedAt: now - 9 * DAY }), owned(2, { watchedAt: now - 8 * DAY }),
    owned(3), owned(4, { status: "downloading", watchedAt: 0 }), owned(5, { watchedAt: now - DAY }),
  ];
  const busy = options((entry) => entry.id === 1);
  assert.deepEqual(planCleanup(files, { days: 7, limitGb: 0 }, busy), [2]);
  assert.deepEqual(planCleanup(files, { days: 7, limitGb: 1 }, busy), [2, 5, 3]);
  assert.deepEqual(planCleanup(files, { days: 0, limitGb: 0 }, busy), []);
  assert.deepEqual(planCleanup(files, { days: 0, limitGb: 1 }, options()), [1, 2, 5]);
});

test("ownership and watched timestamps follow the profile and exact episode", () => {
  const entries = [
    { id: 1, tmdbId: 1, mediaType: "movie" },
    { id: 2, tmdbId: 1, mediaType: "movie", profileId: "adult", watchedAt: 10 },
    { id: 3, tmdbId: 1, mediaType: "tv", season: 0, episode: 2, profileId: "adult" },
  ];
  assert.equal(ownerOf(entries[0]), "default");
  assert.equal(downloadKey(entries[2]), "tv_1_s0e2");
  assert.deepEqual(visibleDownloads(entries, { id: "adult" }).map(({ id }) => id), [2, 3]);
  assert.deepEqual(visibleDownloads(entries, { id: "kid", kids: true }), []);
  assert.deepEqual(stampWatched(entries, "default", { watched: ["movie_1"], unwatched: [] }, now),
    [{ id: 1, patch: { watchedAt: now } }]);
  assert.deepEqual(stampWatched(entries, "adult", { watched: ["tv_1_s0e2"], unwatched: ["movie_1"] }, now),
    [{ id: 2, patch: { watchedAt: null } }, { id: 3, patch: { watchedAt: now } }]);
});
