import assert from "node:assert/strict";
import { test } from "node:test";
import { isSameDestination } from "../src/utils/navigation.js";

test("reselecting a page or section keeps the current destination", () => {
  for (const page of ["home", "history", "downloads"]) {
    assert.equal(isSameDestination(page, null, page, null), true);
  }
  assert.equal(isSameDestination("home", null, "downloads", null), false);
  assert.equal(isSameDestination("settings", { section: "subtitles" }, "settings", { section: "subtitles" }), true);
  assert.equal(isSameDestination("settings", { section: "subtitles" }, "settings", { section: "downloads" }), false);
});

test("media navigation distinguishes new titles, episodes, and playback requests", () => {
  const movie = { id: 42 };
  assert.equal(isSameDestination("movie", movie, "movie", { id: "42", title: "Updated title" }), true);
  assert.equal(isSameDestination("movie", movie, "movie", { id: 43 }), false);
  assert.equal(isSameDestination("movie", movie, "movie", { id: 42, autoPlay: true }), false);
  const episode = { id: 42, season: 2, episode: 3 };
  assert.equal(isSameDestination("tv", episode, "tv", { id: 42 }), true);
  assert.equal(isSameDestination("tv", episode, "tv", { id: 42, season: "2", episode: "3" }), true);
  assert.equal(isSameDestination("tv", episode, "tv", { id: 42, season: 2, episode: 4 }), false);
  assert.equal(isSameDestination("tv", episode, "tv", { id: 42, season: 3 }), false);
});
