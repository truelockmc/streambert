import assert from "node:assert/strict";
import { test } from "node:test";
import { findAnimeSources, mergeAnimeResults, mixSeriesAndFilms, recentTitles } from "../src/utils/animeRows.js";
import { localDate } from "../src/utils/dates.js";

const anime = (id, type = "tv") => ({ id, media_type: type, genre_ids: [16], original_language: "ja" });
const cartoon = (id) => ({ id, media_type: "tv", genre_ids: [16], original_language: "en" });

test("mixSeriesAndFilms: two series then a film, filling from whichever is left", () => {
  const s = [1, 2, 3, 4, 5].map((id) => anime(id));
  const f = [10, 11].map((id) => anime(id, "movie"));
  assert.deepEqual(mixSeriesAndFilms(s, f).map((i) => i.id), [1, 2, 10, 3, 4, 11, 5]);
  assert.deepEqual(mixSeriesAndFilms([], f).map((i) => i.id), [10, 11]);
  assert.equal(mixSeriesAndFilms(s, f, 4).length, 4);
});

test("mergeAnimeResults: round-robin, anime only, no duplicates or excluded titles", () => {
  const a = [anime(1), anime(2), cartoon(3)];
  const b = [anime(2), anime(4), anime(5)];
  const merged = mergeAnimeResults([a, b], new Set(["tv_5"]));
  assert.deepEqual(merged.map((i) => i.id), [1, 2, 4]);
  // A film and a series with the same id are different titles
  assert.equal(mergeAnimeResults([[anime(7), anime(7, "movie")]]).length, 2);
  assert.equal(mergeAnimeResults([b], new Set(), 2).length, 2);
  assert.deepEqual(mergeAnimeResults([]), []);
});

test("recentTitles: newest first, one per title", () => {
  const history = [
    { id: 1, media_type: "tv", watchedAt: 10 },
    { id: 2, media_type: "movie", watchedAt: 30 },
    { id: 1, media_type: "tv", watchedAt: 40 },
    { id: 3, watchedAt: 20 },
  ];
  assert.deepEqual(recentTitles(history, 5), [
    { id: 1, media_type: "tv" },
    { id: 2, media_type: "movie" },
    { id: 3, media_type: "movie" },
  ]);
  assert.equal(recentTitles(history, 2).length, 2);
  assert.deepEqual(recentTitles(undefined, 3), []);
});

function mockLocalStorage(t) {
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (values.has(k) ? values.get(k) : null),
      setItem: (k, v) => values.set(k, String(v)),
      removeItem: (k) => values.delete(k),
    },
  });
  t.after(() => delete globalThis.localStorage);
}

test("findAnimeSources: looks each title up once, remembers it, and stops early", async (t) => {
  mockLocalStorage(t);
  const isAnime = { 1: true, 2: false, 3: true, 4: true, 5: false };
  const lookups = [];
  const lookup = async (c) => {
    lookups.push(c.id);
    return isAnime[c.id] ? anime(c.id) : cartoon(c.id);
  };
  const titles = [1, 2, 3, 4, 5].map((id) => ({ id, media_type: "tv" }));

  assert.deepEqual((await findAnimeSources(titles, lookup, 2)).map((c) => c.id), [1, 3]);
  // Stopped after the pair (1,2) and (3,4): 5 was never needed
  assert.deepEqual(lookups, [1, 2, 3, 4]);

  // Second visit: everything known, no lookups at all
  lookups.length = 0;
  assert.deepEqual((await findAnimeSources(titles, lookup, 2)).map((c) => c.id), [1, 3]);
  assert.deepEqual(lookups, []);

  // A newly watched title at the front is checked even though 2 anime are
  // known (looked up in a batch of two with 5, the only other unchecked one)
  const withNew = [{ id: 9, media_type: "tv" }, ...titles];
  isAnime[9] = true;
  assert.deepEqual((await findAnimeSources(withNew, lookup, 2)).map((c) => c.id), [9, 1]);
  assert.deepEqual(lookups, [9, 5]);

  // A failed lookup isn't remembered, so it is retried next time
  lookups.length = 0;
  const failing = async (c) => (lookups.push(c.id), null);
  assert.deepEqual(await findAnimeSources([{ id: 20, media_type: "movie" }], failing, 1), []);
  await findAnimeSources([{ id: 20, media_type: "movie" }], failing, 1);
  assert.deepEqual(lookups, [20, 20]);
});

test("localDate: the user's calendar date, not UTC", () => {
  assert.equal(localDate(new Date(2026, 0, 5, 23, 30)), "2026-01-05");
  assert.equal(localDate(new Date(2026, 11, 31, 0, 5)), "2026-12-31");
});
