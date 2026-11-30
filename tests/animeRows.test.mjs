import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeAnimeResults, mixSeriesAndFilms, recentTitles } from "../src/utils/animeRows.js";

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
