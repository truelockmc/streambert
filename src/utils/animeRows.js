// ── Home page anime rows ──────────────────────────────────────────────────────
// "Trending Anime": what is popular on TMDB right now among Japanese
// animation, series and films, limited to titles that are already out.
// "Recommended Anime": TMDB recommendations for the anime in the user's
// recent history, or well-rated popular anime when they haven't watched any.

import { isAnimeContent, tmdbFetch } from "./api";

const ANIME = "with_genres=16&with_original_language=ja";
const ROW_SIZE = 20;
// How many recent history titles to check for anime, how many of those to
// ask TMDB for recommendations, and how many lookups to run at once (the
// TMDB queue is shared with the rest of Home, New Episodes especially).
const HISTORY_CANDIDATES = 12;
const ANIME_SOURCES = 5;
const CONCURRENCY = 2;
// Whether a title is anime never changes, so it is remembered across
// launches and a title is only ever looked up once.
const FLAGS_KEY = "streambert_animeFlags";
const MAX_FLAGS = 500;

const tag = (items, type) => (items || []).map((i) => ({ ...i, media_type: type }));
const keyOf = (item) => `${item.media_type}_${item.id}`;

// Two series, then a film, and so on, so the row isn't all one kind.
export function mixSeriesAndFilms(series, films, size = ROW_SIZE) {
  const out = [];
  let s = 0;
  let f = 0;
  while (out.length < size && (s < series.length || f < films.length)) {
    const filmTurn = out.length % 3 === 2;
    if ((filmTurn && f < films.length) || s >= series.length) out.push(films[f++]);
    else out.push(series[s++]);
  }
  return out;
}

// Round-robin over several result lists, keeping only anime, dropping
// duplicates and anything in `exclude` (keys like "tv_123").
export function mergeAnimeResults(lists, exclude = new Set(), size = ROW_SIZE) {
  const seen = new Set(exclude);
  const out = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest && out.length < size; i++) {
    for (const list of lists) {
      const item = list[i];
      if (!item || !isAnimeContent(item) || seen.has(keyOf(item))) continue;
      seen.add(keyOf(item));
      out.push(item);
      if (out.length >= size) break;
    }
  }
  return out;
}

// Most recent first, one entry per title.
export function recentTitles(history, count) {
  const seen = new Set();
  const out = [];
  for (const item of [...(history || [])].sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0))) {
    const type = item.media_type === "tv" ? "tv" : "movie";
    const key = `${type}_${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: item.id, media_type: type });
    if (out.length >= count) break;
  }
  return out;
}

// The user's local date (TMDB release dates are plain dates)
export function localDate(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function readFlags() {
  try {
    return JSON.parse(localStorage.getItem(FLAGS_KEY)) || {};
  } catch {
    return {};
  }
}

function saveFlags(flags) {
  const entries = Object.entries(flags);
  try {
    localStorage.setItem(FLAGS_KEY, JSON.stringify(Object.fromEntries(entries.slice(-MAX_FLAGS))));
  } catch {}
}

// Runs `fn` over `items` CONCURRENCY at a time, in order, until `done()`.
async function eachLimited(items, fn, done = () => false) {
  for (let i = 0; i < items.length && !done(); i += CONCURRENCY) {
    await Promise.all(items.slice(i, i + CONCURRENCY).map(fn));
  }
}

// The first `count` anime among `candidates` (most recent first), using the
// remembered flags and looking up only titles never seen before.
export async function findAnimeSources(candidates, lookup, count = ANIME_SOURCES) {
  const flags = readFlags();
  let changed = false;
  const unknown = candidates.filter((c) => flags[`${c.media_type}_${c.id}`] === undefined);
  // Done once `count` anime are known with no unchecked title ahead of them,
  // so a newly watched title is never skipped for older known anime
  const enough = () => {
    let found = 0;
    for (const c of candidates) {
      const flag = flags[`${c.media_type}_${c.id}`];
      if (flag === undefined) return false;
      if (flag && ++found >= count) return true;
    }
    return false;
  };
  await eachLimited(unknown, async (c) => {
    const details = await lookup(c);
    if (details) {
      flags[`${c.media_type}_${c.id}`] = isAnimeContent(details);
      changed = true;
    }
  }, enough);
  if (changed) saveFlags(flags);
  return candidates.filter((c) => flags[`${c.media_type}_${c.id}`] === true).slice(0, count);
}

export async function loadTrendingAnime(apiKey, signal) {
  const date = localDate();
  const [series, films] = await Promise.all([
    tmdbFetch(`/discover/tv?${ANIME}&sort_by=popularity.desc&first_air_date.lte=${date}`, apiKey, { signal }),
    tmdbFetch(`/discover/movie?${ANIME}&sort_by=popularity.desc&primary_release_date.lte=${date}`, apiKey, { signal }),
  ]);
  return mixSeriesAndFilms(tag(series.results, "tv"), tag(films.results, "movie"));
}

async function wellRatedAnime(apiKey, signal, exclude) {
  const [series, films] = await Promise.all([
    tmdbFetch(`/discover/tv?${ANIME}&sort_by=vote_average.desc&vote_count.gte=500`, apiKey, { signal }),
    tmdbFetch(`/discover/movie?${ANIME}&sort_by=vote_average.desc&vote_count.gte=1000`, apiKey, { signal }),
  ]);
  const mixed = mixSeriesAndFilms(tag(series.results, "tv"), tag(films.results, "movie"), 40);
  return mergeAnimeResults([mixed], exclude);
}

export async function loadRecommendedAnime(history, apiKey, signal) {
  const exclude = new Set((history || []).map((h) => `${h.media_type === "tv" ? "tv" : "movie"}_${h.id}`));
  const fetchList = (path, type) =>
    tmdbFetch(path, apiKey, { signal }).then((d) => tag(d.results, type));

  // History entries don't record genre or language, so a title is looked up
  // the first time it is seen and remembered from then on.
  const sources = await findAnimeSources(
    recentTitles(history, HISTORY_CANDIDATES),
    (c) => tmdbFetch(`/${c.media_type}/${c.id}`, apiKey, { signal }).catch((e) => {
      if (signal?.aborted) throw e;
      return null;
    }),
  );

  const lists = new Array(sources.length);
  await eachLimited(sources.map((s, i) => [s, i]), async ([{ id, media_type: type }, i]) => {
    try {
      const recs = await fetchList(`/${type}/${id}/recommendations`, type);
      // Recommendations for an anime film are often Western animation: use
      // "similar" too when none of them are anime
      lists[i] = recs.some(isAnimeContent) ? recs : await fetchList(`/${type}/${id}/similar`, type);
    } catch (e) {
      if (signal?.aborted) throw e;
      lists[i] = [];
    }
  });
  const merged = mergeAnimeResults(lists.filter(Boolean), exclude);
  if (merged.length >= ROW_SIZE) return merged;

  // Top up a short row with well-rated anime, so it stays full (and still has
  // something once age-restricted titles are filtered out on Home)
  const topUp = await wellRatedAnime(apiKey, signal, new Set([...exclude, ...merged.map(keyOf)]));
  return [...merged, ...topUp].slice(0, ROW_SIZE);
}
