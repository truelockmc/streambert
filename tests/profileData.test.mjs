import assert from "node:assert/strict";
import { test } from "node:test";
import { bootstrapStorage, changeError, splitChange, watchedDiff } from "../src/server/profileData.js";

test("routes personal and household changes across all storage operations", () => {
  assert.deepEqual(splitChange({
    set: { history: [], playerSources: [] },
    merge: { watched: { movie_1: true } },
    remove: ["invidiousBase", "saved"],
  }), {
    profile: { set: { history: [] }, merge: { watched: { movie_1: true } }, remove: ["saved"] },
    household: { set: { playerSources: [] }, remove: ["invidiousBase"] },
  });
  assert.deepEqual(splitChange({ set: {} }), { profile: null, household: null });
});

test("household keys are main-only and kids rating settings are fixed", () => {
  const main = { main: true };
  const adult = { main: false };
  const kid = { main: false, kids: true };
  assert.equal(changeError({ set: { playerSources: [] } }, main), null);
  assert.equal(changeError({ remove: ["downloadCleanupDays"] }, adult), "household");
  assert.equal(changeError({ set: { ageLimit: "18" } }, kid), "kidsLocked");
  assert.equal(changeError({ remove: ["ratingCountry"] }, kid), "kidsLocked");
  assert.equal(changeError({ set: { ageLimit: "18" } }, adult), null);
});

test("bootstrap uses only household values for shared keys and overlays kids settings", () => {
  assert.deepEqual(bootstrapStorage(
    { theme: "dark", ageLimit: "18", playerSources: "stale", invidiousBase: "stale" },
    { playerSources: [], history: ["private"] },
    { kids: true, ageLimit: "7", ratingCountry: "DE" },
  ), { theme: "dark", playerSources: [], ageLimit: "7", ratingCountry: "DE" });
});

test("watched diff follows storage precedence and reports only changed marks", () => {
  const before = { a: true, b: true };
  assert.deepEqual(watchedDiff({ merge: { watched: { a: true, b: null, c: true } } }, before),
    { watched: ["c"], unwatched: ["b"] });
  assert.deepEqual(watchedDiff({ set: { watched: { a: true, c: true } }, merge: { watched: { c: null } } }, before),
    { watched: [], unwatched: ["b"] });
  assert.deepEqual(watchedDiff({ set: { watched: { c: true } }, remove: ["watched"] }, before),
    { watched: [], unwatched: ["a", "b"] });
});
