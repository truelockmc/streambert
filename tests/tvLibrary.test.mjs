import assert from "node:assert/strict";
import { test } from "node:test";
import { getContinueWatching } from "../src/utils/continueWatching.js";
import { restoreBackupData } from "../src/utils/backup.js";
import { loadHomeLayout } from "../src/utils/homeLayout.js";
import { filterNewEpisodes, loadLatestEpisodes, recentShowIds } from "../src/utils/newEpisodes.js";
import { recordProgress } from "../src/utils/progressTracking.js";
import { storage } from "../src/utils/storage.js";
import { createServerStorage } from "../src/web/serverStorage.js";
import { hasReachedCredits } from "../src/web/skipSegments.js";

function mockDevice(t) {
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) },
  });
  t.after(() => delete globalThis.localStorage);
}

async function collectEpisodes(ids, token = "token") {
  const items = [];
  await loadLatestEpisodes(ids, token, new AbortController().signal, (item) => items.push(item));
  return items;
}

test("only the latest episode can appear in Continue Watching", () => {
  const episode = (id, episode) => ({ id, media_type: "tv", season: 1, episode });
  const history = [
    episode(1, 2), episode(1, 1), episode(2, 3), episode(2, 2), episode(3, 4), episode(3, 2),
    { id: 1, media_type: "movie" }, { id: 2, media_type: "movie" },
  ];
  const progress = {
    tv_1_s1e2: 90, tv_1_s1e1: 10, tv_2_s1e3: 89, tv_2_s1e2: 60,
    tv_3_s1e4: 15, tv_3_s1e2: 40, movie_1: 89, movie_2: 90,
  };
  assert.deepEqual(
    getContinueWatching(history, progress, { tv_3_s1e4: true }).map((item) => item._pk),
    ["tv_2_s1e3", "movie_1"],
  );
});

test("new episodes use the most recent 40 shows and exclude watched or continuing episodes", () => {
  const continueWatching = Array.from({ length: 42 }, (_, id) => ({ id, media_type: "tv", watchedAt: id + 1 }));
  const saved = { first: { id: 42, media_type: "tv", savedAt: 45 }, movie: { id: 43, media_type: "movie", savedAt: 46 } };
  const ids = recentShowIds({ continueWatching, saved });
  assert.deepEqual(ids, Array.from({ length: 40 }, (_, i) => 42 - i));

  const episodes = ["2026-11-14", "2026-11-28", "2026-11-26", "2026-11-25", "2026-11-13", "2026-11-29"]
    .map((airDate, id) => ({ id, season: 1, episode: 2, airDate }));
  const items = filterNewEpisodes(episodes, [{ _pk: "tv_3_s1e2" }], { tv_2_s1e2: true }, new Date(2026, 10, 28));
  assert.deepEqual(items.map(({ id, daysSinceAired }) => [id, daysSinceAired]), [[1, 0], [0, 14]]);
});

test("new episodes follow Continue Watching, Watchlist and recently caught-up shows only", () => {
  const day = 24 * 60 * 60 * 1000;
  const now = Date.parse("2026-11-28T12:00:00Z");
  const continueWatching = [{ id: 1, media_type: "tv", watchedAt: now - 1 * day }, { id: 9, media_type: "movie", watchedAt: now }];
  const saved = { tv_2: { id: 2, media_type: "tv", savedAt: now - 5 * day }, tv_1: { id: 1, media_type: "tv", savedAt: now - 9 * day } };
  const episode = (id, number, daysAgo) => ({ id, media_type: "tv", season: 1, episode: number, watchedAt: now - daysAgo * day });
  const history = [
    episode(3, 8, 2), // caught up: latest episode watched 2 days ago
    episode(4, 5, 3), // caught up: latest episode at 95%
    episode(5, 2, 4), // only opened, not caught up
    episode(6, 9, 31), // caught up too long ago
    episode(4, 4, 6),
  ];
  const progress = { tv_4_s1e5: 95, tv_5_s1e2: 30, tv_6_s1e9: 100 };
  const watched = { tv_3_s1e8: true, tv_6_s1e9: true };
  assert.deepEqual(recentShowIds({ continueWatching, saved, history, progress, watched, now }), [1, 3, 4, 2]);
  assert.deepEqual(recentShowIds({ continueWatching: [], saved: {} }), []);
});

test("latest episodes share a six-hour device cache and saved Home layouts append the new row", async (t) => {
  mockDevice(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-28T12:00:00Z") });
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.match(url, /\/tv\/19\?language=en-US$/);
    requests++;
    return Response.json({ name: "Series", last_episode_to_air: {
      air_date: "2026-11-28", season_number: 1, episode_number: 2, name: "Episode",
    } });
  });
  const load = () => collectEpisodes([19]);
  const [item] = await load();
  assert.equal(item.episodeName, "Episode");
  t.mock.timers.tick(6 * 60 * 60 * 1000 - 1);
  assert.deepEqual(await load(), [item]);
  assert.equal(requests, 1);
  t.mock.timers.tick(1);
  await load();
  assert.equal(requests, 2);

  assert.deepEqual(loadHomeLayout().order.slice(0, 2), ["continue", "newEpisodes"]);
  localStorage.setItem("streambert_homeRowOrder", JSON.stringify(["topRated", "trendingTV", "trendingMovies", "recommended", "continue"]));
  // Rows the saved layout doesn't know yet are appended in their default order
  assert.deepEqual(loadHomeLayout().order.slice(-3), ["newEpisodes", "trendingAnime", "recommendedAnime"]);
  assert.equal(loadHomeLayout().visible.newEpisodes, true);
  assert.equal(loadHomeLayout().visible.trendingAnime, true);
});

test("TMDB episode groups and AniList splits resolve to the same keys as TVPage", async (t) => {
  mockDevice(t);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-11-28T12:00:00Z") });
  const episode = { air_date: "2026-11-28", season_number: 1, episode_number: 9, name: "Latest" };
  t.mock.method(globalThis, "fetch", async (url) => {
    const { pathname, hostname } = new URL(url);
    if (hostname === "graphql.anilist.co") return Response.json({ data: { Media: {
      id: 11, episodes: 2, startDate: { year: 2025 },
      relations: { edges: [{ relationType: "SEQUEL", node: {
        id: 12, type: "ANIME", format: "TV", episodes: 2, startDate: { year: 2026 },
      } }] },
    } } });
    if (pathname.includes("/episode_group/")) return Response.json({ groups: [
      { order: 2, episodes: [{ order: 1, season_number: 1, episode_number: 9 }] },
      { order: 1, episodes: [{ order: 1, season_number: 1, episode_number: 6 }] },
    ] });
    if (pathname.endsWith("/season/1")) {
      return Response.json({ episodes: [4, 6, 8, 9].map((episode_number) => ({ episode_number })) });
    }
    const anime = pathname.endsWith("/731");
    return Response.json({
      name: anime ? "Anime" : "Episode group",
      genres: anime ? [{ id: 16 }] : [],
      original_language: anime ? "ja" : "es",
      seasons: [{ season_number: 1 }], last_episode_to_air: episode,
    });
  });
  const items = await collectEpisodes([71446, 731]);
  assert.deepEqual(items.map(({ id, season, episode, tmdbEpisode }) => [id, season, episode, tmdbEpisode])
    .sort((a, b) => a[0] - b[0]), [[731, 2, 2, 9], [71446, 2, 1, 9]]);
  assert.deepEqual(filterNewEpisodes(items, [{ _pk: "tv_731_s2e2" }], { tv_71446_s2e1: true }), []);
});

test("fast episode lookups show up while another request is pending, and leaving Home aborts it", async (t) => {
  mockDevice(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-28T12:00:00Z") });
  const controller = new AbortController();
  let stalled;
  t.mock.method(globalThis, "fetch", async (url, { signal }) => {
    if (new URL(url).pathname.endsWith("/801")) {
      stalled = signal;
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    }
    return Response.json({ name: "Fast", last_episode_to_air: {
      air_date: "2026-11-28", season_number: 1, episode_number: 1,
    } });
  });
  let publish;
  const published = new Promise((resolve) => { publish = resolve; });
  const loading = loadLatestEpisodes([801, 802], "token", controller.signal, publish);
  assert.equal((await published).id, 802);
  assert.equal(stalled.aborted, false);
  controller.abort();
  await loading;
  assert.equal(stalled.aborted, true);
});

test("a stalled episode lookup times out and the worker moves to the next show", async (t) => {
  mockDevice(t);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-11-28T12:00:00Z") });
  const started = [];
  t.mock.method(globalThis, "fetch", async (url, { signal }) => {
    const id = Number(new URL(url).pathname.split("/").at(-1));
    started.push(id);
    if (id < 904) {
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    }
    return Response.json({ name: "Fast", last_episode_to_air: {
      air_date: "2026-11-28", season_number: 1, episode_number: 1,
    } });
  });
  const loading = collectEpisodes([901, 902, 903, 904]);
  await Promise.resolve();
  assert.deepEqual(started, [901, 902, 903]);
  t.mock.timers.tick(8000);
  assert.deepEqual((await loading).map((item) => item.id), [904]);
});

test("credits mark watched while honoring the existing seconds-remaining rule", (t) => {
  mockDevice(t);
  const credits = [{ kind: "outro", startTime: 840, endTime: 900, sourceDuration: 1000 }];
  const outro = (time, duration) => hasReachedCredits(credits, time, duration);
  assert.equal(outro(839, 1000), false);
  assert.equal(outro(840, 1000), true);
  assert.equal(outro(920, 1000), true);
  assert.equal(outro(840, 1200), false);
  assert.equal(hasReachedCredits([{ ...credits[0], sourceDuration: undefined }], 840, 1000), false);
  const watched = [];
  const options = {
    progressKey: "movie_1", markWatched: (key) => watched.push(key), watchedThreshold: 20,
    alreadyMarked: { current: false },
  };
  recordProgress({ currentTime: 839, duration: 1000 }, options);
  assert.deepEqual(watched, []);
  recordProgress({ currentTime: 840, duration: 1000, reachedCredits: true }, options);
  recordProgress({ currentTime: 980, duration: 1000 }, options);
  const fresh = (progressKey) => ({ ...options, progressKey, alreadyMarked: { current: false } });
  recordProgress({ currentTime: 7180, duration: 7200 }, fresh("movie_2"));
  assert.deepEqual(watched, ["movie_1", "movie_2"]);
});

test("reaching 90% marks watched so nothing is hidden from Continue Watching without a checkmark", (t) => {
  mockDevice(t);
  const watched = [];
  const options = {
    progressKey: "movie_3", markWatched: (key) => watched.push(key), watchedThreshold: 20,
    alreadyMarked: { current: false },
  };
  recordProgress({ currentTime: 6479, duration: 7200 }, options);
  assert.deepEqual(watched, []);
  recordProgress({ currentTime: 6480, duration: 7200 }, options);
  assert.deepEqual(watched, ["movie_3"]);
});

test("an episode that was only opened doesn't hide an older half-watched one", () => {
  const history = [
    { id: 5, media_type: "tv", season: 1, episode: 6 },
    { id: 5, media_type: "tv", season: 1, episode: 5 },
    { id: 6, media_type: "tv", season: 2, episode: 1 },
    { id: 6, media_type: "tv", season: 1, episode: 9 },
  ];
  // Only opened: closed before 1% was saved
  const progress = { tv_5_s1e6: 0, tv_5_s1e5: 50, tv_6_s1e9: 70 };
  assert.deepEqual(
    getContinueWatching(history, progress, {}).map((item) => item._pk),
    ["tv_5_s1e5", "tv_6_s1e9"],
  );
  assert.deepEqual(getContinueWatching(history, { ...progress, tv_5_s1e6: 95 }, {}).map((item) => item._pk), ["tv_6_s1e9"]);
});

test("AniList 'not found' is cached as no match, while other failures are retried", async (t) => {
  mockDevice(t);
  const { fetchAnilistData } = await import("../src/utils/api.js");
  let calls = 0;
  let answer = () => Response.json({ errors: [{ message: "Not Found.", status: 404 }], data: { Media: null } }, { status: 404 });
  t.mock.method(globalThis, "fetch", async () => { calls++; return answer(); });
  const signal = new AbortController().signal;
  assert.equal(await fetchAnilistData("Unknown show", "ANIME", 5001, { signal }), null);
  assert.equal(await fetchAnilistData("Unknown show", "ANIME", 5001, { signal }), null);
  assert.equal(calls, 1);

  answer = () => new Response("busy", { status: 429 });
  await assert.rejects(fetchAnilistData("Busy show", "ANIME", 5002, { signal }));
  assert.equal(await fetchAnilistData("Busy show", "ANIME", 5002), null);
  assert.equal(calls, 3);
});

test("a save still being sent during a reconnect is confirmed by its HTTP answer", async () => {
  let respond;
  const profile = createServerStorage({
    initial: {},
    post: () => new Promise((resolve) => { respond = resolve; }),
  });
  profile.mergeEntries({ progress: { tv_1_s1e1: 40 } });
  const flush = profile.flush();
  await Promise.resolve();
  profile.replace({ progress: {} });
  respond({ awaitingAck: true });
  await flush;
  profile.applyRemote({ merge: { progress: { tv_1_s1e1: 80 } } });
  assert.equal(profile.get("progress").tv_1_s1e1, 80);
});

test("moving a movie sends the two lists and watched status in the same profile update", async () => {
  const movie = { id: 7, media_type: "movie" };
  const requests = [];
  const storage = createServerStorage({ initial: { saved: { movie_7: movie } }, post: async (change) => requests.push(change) });
  storage.mergeEntries({ saved: { movie_7: null }, completed: { movie_7: movie }, watched: { movie_7: true } });
  assert.deepEqual(storage.get("saved"), {});
  assert.deepEqual(storage.get("completed"), { movie_7: movie });
  assert.deepEqual(storage.get("watched"), { movie_7: true });
  await storage.flush();
  assert.equal(requests.length, 1);
  assert.deepEqual({ ...requests[0].merge }, { saved: { movie_7: null }, completed: { movie_7: movie }, watched: { movie_7: true } });
});

test("acknowledging a move in event order preserves a later move before the HTTP response", async () => {
  const movie = { id: 7, media_type: "movie" };
  let respond;
  const response = new Promise((resolve) => { respond = resolve; });
  const profile = createServerStorage({
    initial: { saved: { movie_7: movie } },
    post: async (change, mutationId) => {
      profile.acknowledge({ mutationId, change });
      return response;
    },
  });
  profile.mergeEntries({ saved: { movie_7: null }, completed: { movie_7: movie } });
  const flush = profile.flush();
  profile.applyRemote({ merge: { saved: { movie_7: movie }, completed: { movie_7: null } } });
  respond({ awaitingAck: true });
  assert.equal(await flush, true);
  assert.deepEqual(profile.get("saved"), { movie_7: movie });
  assert.deepEqual(profile.get("completed"), {});
});

test("an HTTP response does not acknowledge an earlier position in the event stream", async () => {
  let ack;
  const profile = createServerStorage({
    initial: {},
    post: async (change, mutationId) => {
      ack = { mutationId, change };
      return { awaitingAck: true };
    },
  });
  profile.mergeEntries({ saved: { movie_7: { title: "New title" } } });
  await profile.flush();
  profile.applyRemote({ merge: { saved: { movie_7: { title: "Old title" } } } });
  assert.equal(profile.get("saved").movie_7.title, "New title");
  profile.acknowledge(ack);
  profile.applyRemote({ merge: { saved: { movie_7: null } } });
  assert.deepEqual(profile.get("saved"), {});
});

test("restoring either list reconciles duplicate titles while retaining unrelated entries", (t) => {
  mockDevice(t);
  const movie = { id: 7, media_type: "movie" };
  const show = { id: 8, media_type: "tv" };
  storage.set("completed", { movie_7: movie, tv_8: show });
  restoreBackupData({ saved: { movie_7: movie } });
  assert.deepEqual(storage.get("completed"), { tv_8: show });
  assert.deepEqual(storage.get("saved"), { movie_7: movie });
  restoreBackupData({ saved: { movie_7: movie, tv_8: show }, completed: { movie_7: movie } });
  assert.deepEqual(storage.get("saved"), { tv_8: show });
  assert.deepEqual(storage.get("completed"), { movie_7: movie });
});

test("TV remote mode defaults on and a TV override stays on the device", async (t) => {
  mockDevice(t);
  const { setStorageBackend } = await import("../src/utils/storage.js");
  const profile = new Map([["tvRemoteMode", false]]);
  globalThis.window = new EventTarget();
  t.after(() => delete globalThis.window);
  setStorageBackend({ get: (key) => profile.get(key), set: (key, value) => profile.set(key, value) });
  window.__streambertAndroid = { tv: true };
  const tv = await import("../src/utils/tvRemoteMode.js?tv");
  assert.equal(tv.isTvRemoteModeEnabled(), true);
  await tv.setTvRemoteModeEnabled(false);
  assert.equal(tv.isTvRemoteModeEnabled(), false);
  assert.equal(localStorage.getItem("streambert_androidTvRemoteMode"), "false");
  assert.equal(profile.get("tvRemoteMode"), false);
  await tv.setTvRemoteModeEnabled(true);
  assert.equal(profile.get("tvRemoteMode"), false);

  delete window.__streambertAndroid;
  let attempts = 0;
  window.StreambertAndroid = { postMessage(data) {
    if (++attempts < 3) throw new Error("Bridge unavailable");
    this.onmessage({ data: JSON.stringify({ id: JSON.parse(data).id, tv: true }) });
  } };
  const fallback = await import("../src/utils/tvRemoteMode.js?fallback");
  await fallback.detectAndroidTv();
  assert.equal(await fallback.setTvRemoteModeEnabled(false), false);
  assert.equal(await fallback.setTvRemoteModeEnabled(false), true);
  assert.equal(fallback.isTvRemoteModeEnabled(), false);
  await fallback.setTvRemoteModeEnabled(true);
  assert.equal(fallback.isTvRemoteModeEnabled(), true);

  window.__streambertAndroid = { tv: false };
  const phone = await import("../src/utils/tvRemoteMode.js?phone");
  assert.equal(phone.isTvRemoteModeEnabled(), false);
  await phone.setTvRemoteModeEnabled(true);
  assert.equal(profile.get("tvRemoteMode"), true);
});

test("nextEpisodeToWatch: resumes, moves on, starts, or reports caught up", async () => {
  const { nextEpisodeToWatch, isEarlierEpisode } = await import("../src/utils/continueWatching.js");
  const seasons = [
    { season_number: 0, episode_count: 3 }, // specials don't count
    { season_number: 1, episode_count: 10 },
    { season_number: 2, episode_count: 8 },
  ];
  // Never watched: start at S1E1
  assert.deepEqual(nextEpisodeToWatch(7, seasons, {}, {}), { season: 1, episode: 1, reason: "start" });
  // Furthest started episode is half watched: resume it (an older finished one doesn't matter)
  assert.deepEqual(
    nextEpisodeToWatch(7, seasons, { tv_7_s1e4: 50, tv_7_s1e2: 100 }, { tv_7_s1e2: true }),
    { season: 1, episode: 4, reason: "resume" },
  );
  // Finished: the next episode, rolling over into the next season
  assert.deepEqual(nextEpisodeToWatch(7, seasons, { tv_7_s1e5: 95 }, {}), { season: 1, episode: 6, reason: "next" });
  assert.deepEqual(nextEpisodeToWatch(7, seasons, {}, { tv_7_s1e10: true }), { season: 2, episode: 1, reason: "next" });
  // Finished the last episode: caught up
  assert.equal(nextEpisodeToWatch(7, seasons, {}, { tv_7_s2e8: true }), null);
  // Only opened (below the started threshold), specials and other shows are ignored
  assert.deepEqual(
    nextEpisodeToWatch(7, seasons, { tv_7_s1e9: 0, tv_8_s2e5: 100 }, { tv_7_s0e2: true }),
    { season: 1, episode: 1, reason: "start" },
  );
  // Season 10 sorts after season 9, not after season 1
  assert.deepEqual(
    nextEpisodeToWatch(7, [{ season_number: 9, episode_count: 2 }, { season_number: 10, episode_count: 2 }], {}, { tv_7_s9e2: true, tv_7_s10e1: true }),
    { season: 10, episode: 2, reason: "next" },
  );
  // Airing season with no episode count yet: still the next episode
  assert.deepEqual(
    nextEpisodeToWatch(7, [{ season_number: 1, episode_count: null }], {}, { tv_7_s1e5: true }),
    { season: 1, episode: 6, reason: "next" },
  );
  assert.equal(nextEpisodeToWatch(7, [], {}, {}), null);
  assert.equal(isEarlierEpisode({ season: 1, episode: 9 }, { season: 2, episode: 1 }), true);
  assert.equal(isEarlierEpisode({ season: 2, episode: 1 }, { season: 2, episode: 1 }), false);
});

test("getContinueWatching: removed titles stay hidden until played again", async () => {
  const { getContinueWatching } = await import("../src/utils/continueWatching.js");
  const history = [
    { id: 1, media_type: "tv", season: 2, episode: 3, watchedAt: 100 },
    { id: 1, media_type: "tv", season: 2, episode: 2, watchedAt: 90 },
    { id: 7, media_type: "movie", watchedAt: 80 },
  ];
  const progress = { tv_1_s2e3: 40, tv_1_s2e2: 50, movie_7: 30 };
  const ids = (dismissed) => getContinueWatching(history, progress, {}, dismissed).map((i) => i._pk);
  assert.deepEqual(ids({}), ["tv_1_s2e3", "movie_7"]);
  // Removing the show hides it, and its older half-watched episode doesn't replace it
  assert.deepEqual(ids({ tv_1: 150 }), ["movie_7"]);
  assert.deepEqual(ids({ movie_7: 150 }), ["tv_1_s2e3"]);
  // Played again after being removed: back in the list
  const replayed = [{ id: 1, media_type: "tv", season: 2, episode: 4, watchedAt: 200 }, ...history];
  assert.deepEqual(getContinueWatching(replayed, { ...progress, tv_1_s2e4: 10 }, {}, { tv_1: 150 }).map((i) => i._pk), ["tv_1_s2e4", "movie_7"]);
});

test("withFinishedProgress: played to the end counts as watched; explicit unwatched wins; stable when unchanged", async () => {
  const { withFinishedProgress, isFinished, FINISHED_PERCENT } = await import("../src/utils/continueWatching.js");
  const watched = { tv_1_s1e1: true, tv_1_s1e5: false };
  const view = withFinishedProgress(watched, { tv_1_s1e2: FINISHED_PERCENT, tv_1_s1e3: 97, tv_1_s1e4: 89, tv_1_s1e5: 96 });
  // e5 was unwatched by the user: its 96% (a player still running) doesn't bring it back
  assert.deepEqual(view, { tv_1_s1e1: true, tv_1_s1e2: true, tv_1_s1e3: true });
  assert.deepEqual(watched, { tv_1_s1e1: true, tv_1_s1e5: false }); // not modified
  // Same keys as before: the previous object is reused (no re-render on progress saves)
  assert.equal(withFinishedProgress(watched, { tv_1_s1e2: 91, tv_1_s1e3: 99 }, view), view);
  assert.notEqual(withFinishedProgress(watched, { tv_1_s1e2: 91 }, view), view);
  assert.deepEqual(withFinishedProgress(undefined, undefined), {});

  assert.equal(isFinished("k", { k: true }, {}), true);
  assert.equal(isFinished("k", {}, { k: 95 }), true);
  assert.equal(isFinished("k", { k: false }, { k: 95 }), false);
  assert.equal(isFinished("k", {}, { k: 50 }), false);
});

test("getContinueWatching: an unwatched-but-near-the-end episode isn't treated as finished", async () => {
  const { getContinueWatching } = await import("../src/utils/continueWatching.js");
  const history = [{ id: 3, media_type: "tv", season: 1, episode: 2, watchedAt: 10 }];
  assert.deepEqual(getContinueWatching(history, { tv_3_s1e2: 95 }, {}).map((i) => i._pk), []);
  assert.deepEqual(getContinueWatching(history, { tv_3_s1e2: 95 }, { tv_3_s1e2: false }).map((i) => i._pk), ["tv_3_s1e2"]);
});

test("up next: the episode after a finished one, when it has aired", async () => {
  const { upNextEpisodes, episodeAfter } = await import("../src/utils/newEpisodes.js");
  const day = 24 * 60 * 60 * 1000;
  const now = Date.parse("2026-12-01T12:00:00Z");
  const latest = [
    { id: 1, name: "Same season", season: 2, episode: 8, episodeName: "Newest", seasonCounts: { 1: 10, 2: 8 } },
    { id: 2, name: "Next season", season: 2, episode: 3, seasonCounts: { 1: 10, 2: 12 } },
    { id: 3, name: "Caught up", season: 1, episode: 6, seasonCounts: { 1: 6 } },
    { id: 4, name: "Anime (own numbering)", season: 3, episode: 2, seasonCounts: null },
    { id: 5, name: "Old", season: 1, episode: 9, seasonCounts: { 1: 9 } },
    { id: 6, name: "Removed", season: 1, episode: 9, seasonCounts: { 1: 9 } },
  ];
  const history = [
    { id: 1, media_type: "tv", season: 2, episode: 7, watchedAt: now - 1 * day },
    { id: 2, media_type: "tv", season: 1, episode: 10, watchedAt: now - 2 * day },
    { id: 3, media_type: "tv", season: 1, episode: 6, watchedAt: now - 3 * day },
    { id: 4, media_type: "tv", season: 2, episode: 12, watchedAt: now - 4 * day },
    { id: 5, media_type: "tv", season: 1, episode: 2, watchedAt: now - 40 * day },
    { id: 6, media_type: "tv", season: 1, episode: 2, watchedAt: now - 5 * day },
  ];
  const watched = { tv_1_s2e7: true, tv_2_s1e10: true, tv_3_s1e6: true, tv_4_s2e12: true, tv_5_s1e2: true, tv_6_s1e2: true };
  const items = upNextEpisodes({ history, watched, progress: {}, dismissed: { tv_6: now }, latest, now });
  assert.deepEqual(items.map((i) => [i.id, i._pk, i.episodeName ?? null]), [
    [1, "tv_1_s2e8", "Newest"], // same season; it's the latest, so its name is known
    [2, "tv_2_s2e1", null], // last of season 1 -> season 2 episode 1
  ]);
  // 3 caught up; 4 crosses a season without lengths (own numbering); 5 older than 30 days; 6 removed
  assert.equal(items[0].upNext, true);
  assert.equal(items[0].watchedAt, now - 1 * day);

  // A newest episode only opened (0%) doesn't hide the finished one before it
  const opened = upNextEpisodes({
    history: [{ id: 1, media_type: "tv", season: 2, episode: 8, watchedAt: now }, history[0]],
    watched, progress: { tv_1_s2e8: 0 }, latest, now,
  });
  assert.deepEqual(opened.map((i) => i._pk), ["tv_1_s2e8"]);
  // Started (not finished) newest episode: that's a Continue Watching card, no up next
  assert.deepEqual(upNextEpisodes({
    history: [{ id: 1, media_type: "tv", season: 2, episode: 8, watchedAt: now }, history[0]],
    watched, progress: { tv_1_s2e8: 40 }, latest, now,
  }), []);
  // Next episode already watched (out of order): no card
  assert.deepEqual(upNextEpisodes({ history: [history[0]], watched: { ...watched, tv_1_s2e8: true }, latest, now }), []);

  assert.deepEqual(episodeAfter({ season: 1, episode: 3 }, { season: 1, episode: 5 }), { season: 1, episode: 4 });
  assert.equal(episodeAfter({ season: 1, episode: 5 }, { season: 1, episode: 5 }), null);
  assert.deepEqual(episodeAfter({ season: 1, episode: 9 }, { season: 3, episode: 1, seasonCounts: { 1: 9, 3: 8 } }), { season: 3, episode: 1 });
});

test("getContinueWatching: a short watch counts, a title only opened doesn't", async () => {
  const { getContinueWatching } = await import("../src/utils/continueWatching.js");
  const history = [
    { id: 1, media_type: "tv", season: 2, episode: 8, watchedAt: 30 }, // new episode, watched under a minute
    { id: 1, media_type: "tv", season: 2, episode: 7, watchedAt: 20 },
    { id: 2, media_type: "tv", season: 1, episode: 5, watchedAt: 15 }, // only opened (0%)
    { id: 2, media_type: "tv", season: 1, episode: 4, watchedAt: 10 }, // half watched
  ];
  const progress = { tv_1_s2e8: 2, tv_1_s2e7: 100, tv_2_s1e5: 0, tv_2_s1e4: 50 };
  assert.deepEqual(
    getContinueWatching(history, progress, { tv_1_s2e7: true }).map((item) => item._pk),
    // 2% (about 30-60 s) now counts; a 0% open falls back to the show's half-watched episode
    ["tv_1_s2e8", "tv_2_s1e4"],
  );
});

test("removing from Continue Watching stores the last watch, so another device's clock doesn't matter", async () => {
  const { getContinueWatching, removalMark } = await import("../src/utils/continueWatching.js");
  const history = [
    { id: 1, media_type: "tv", season: 1, episode: 3, watchedAt: 100 },
    { id: 1, media_type: "tv", season: 1, episode: 2, watchedAt: 90 },
    { id: 7, media_type: "movie", watchedAt: 80 },
  ];
  assert.equal(removalMark({ id: 1, media_type: "tv", watchedAt: 90 }, history), 100);
  assert.equal(removalMark({ id: 9, media_type: "movie" }, []), 1, "always truthy");
  // Played again on a device whose clock is behind the one that removed it:
  // still newer than the last watch, so it is back
  const replayed = [{ id: 1, media_type: "tv", season: 1, episode: 4, watchedAt: 150 }, ...history];
  const progress = { tv_1_s1e3: 40, tv_1_s1e4: 10 };
  assert.deepEqual(getContinueWatching(replayed, progress, {}, { tv_1: 100 }).map((i) => i._pk), ["tv_1_s1e4"]);
});

test("removedTitles and staleRemovals: only removals still hiding something are kept", async () => {
  const { removedTitles, staleRemovals } = await import("../src/utils/continueWatching.js");
  const history = [
    { id: 1, media_type: "tv", season: 1, episode: 4, watchedAt: 300 }, // only opened after removal
    { id: 1, media_type: "tv", season: 1, episode: 3, watchedAt: 100 },
    { id: 2, media_type: "tv", season: 1, episode: 1, watchedAt: 250 }, // played again
    { id: 7, media_type: "movie", watchedAt: 80 },
  ];
  const progress = { tv_1_s1e3: 40, tv_2_s1e1: 20, movie_7: 30 };
  const dismissed = { tv_1: 100, tv_2: 200, movie_7: 80, movie_99: 50 };
  assert.deepEqual([...removedTitles(history, progress, {}, dismissed)].sort(), ["movie_7", "tv_1"]);
  assert.deepEqual(staleRemovals(history, progress, {}, dismissed), { tv_2: null, movie_99: null });
});

test("withRemovedPlaceholders keeps a removed card in its place until it is back", async () => {
  const { withRemovedPlaceholders } = await import("../src/utils/continueWatching.js");
  const a = { id: 1, media_type: "tv", watchedAt: 300 };
  const b = { id: 2, media_type: "movie", watchedAt: 200 };
  const c = { id: 3, media_type: "tv", watchedAt: 100 };
  const list = [a, c];
  assert.equal(withRemovedPlaceholders(list, []), list);
  const rows = withRemovedPlaceholders(list, [b]);
  assert.deepEqual(rows.map((i) => [i.id, !!i.removed]), [[1, false], [2, true], [3, false]]);
  assert.deepEqual(withRemovedPlaceholders([], [b]).map((i) => i.id), [2], "the last card removed still shows");
  // Restored (or played again): the real card, no placeholder
  assert.deepEqual(withRemovedPlaceholders([a, b, c], [b]).map((i) => [i.id, !!i.removed]), [[1, false], [2, false], [3, false]]);
});
