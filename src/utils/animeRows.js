// ── Home page anime rows ──────────────────────────────────────────────────────
// "Trending Anime": what is popular on TMDB right now among Japanese
// animation, series and films, limited to titles that are already out.
// "Recommended Anime": TMDB recommendations for the anime in the user's
// recent history, or well-rated popular anime when they haven't watched any.

import { isAnimeContent, tmdbFetch } from "./api";

const ANIME = "with_genres=16&with_original_language=ja";
const ROW_SIZE = 20;
// How many recent history titles to check for anime, and how many of those
// to ask TMDB for recommendations.
const HISTORY_CANDIDATES = 12;
const ANIME_SOURCES = 5;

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

const today = () => new Date().toISOString().slice(0, 10);

export async function loadTrendingAnime(apiKey, signal) {
  const date = today();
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

  // History entries don't record genre or language, so look each title up
  // (usually already cached from when its page was opened).
  const candidates = recentTitles(history, HISTORY_CANDIDATES);
  const details = await Promise.all(candidates.map((c) =>
    tmdbFetch(`/${c.media_type}/${c.id}`, apiKey, { signal }).catch(() => null)));
  const sources = candidates.filter((_, i) => details[i] && isAnimeContent(details[i])).slice(0, ANIME_SOURCES);

  if (sources.length > 0) {
    const lists = await Promise.all(sources.map(async ({ id, media_type: type }) => {
      try {
        const recs = tag((await tmdbFetch(`/${type}/${id}/recommendations`, apiKey, { signal })).results, type);
        if (recs.length > 0) return recs;
        return tag((await tmdbFetch(`/${type}/${id}/similar`, apiKey, { signal })).results, type);
      } catch (e) {
        if (signal?.aborted) throw e;
        return [];
      }
    }));
    const merged = mergeAnimeResults(lists, exclude);
    if (merged.length > 0) return merged;
  }
  return wellRatedAnime(apiKey, signal, exclude);
}
