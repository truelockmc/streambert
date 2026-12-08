import { isAnimeContent, tmdbFetch } from "./api.js";

export const DEFAULT_SEARCH_CATEGORIES = {
  movie: true,
  tv: true,
  anime: true,
};

/**
 * Normalizes a persisted category map so all three keys are booleans and at
 * least one category remains enabled.
 */
export function sanitizeCategories(raw) {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SEARCH_CATEGORIES };
  }
  const next = {
    movie: Boolean(raw.movie),
    tv: Boolean(raw.tv),
    anime: Boolean(raw.anime),
  };
  if (!next.movie && !next.tv && !next.anime) {
    return { ...DEFAULT_SEARCH_CATEGORIES };
  }
  return next;
}

/**
 * Toggles a single search category while preventing all three from being
 * disabled simultaneously.
 */
export function toggleSearchCategory(current, key) {
  const safe = sanitizeCategories(current);
  const next = { ...safe, [key]: !safe[key] };
  if (!next.movie && !next.tv && !next.anime) {
    return safe;
  }
  return next;
}

/** Returns "anime", "tv", or "movie" for a TMDB search item. */
export function getSearchCategory(item) {
  if (isAnimeContent(item)) return "anime";
  return item?.media_type === "tv" ? "tv" : "movie";
}

/** Filters TMDB results against the active category toggles. */
export function filterSearchResults(items, categories) {
  const active = sanitizeCategories(categories);
  return (items || []).filter((r) => {
    if (!r || r.media_type === "person") return false;
    return Boolean(active[getSearchCategory(r)]);
  });
}

/**
 * Queries the optimal TMDB search endpoint(s) for the selected category mix,
 * deduplicates, and filters results.
 */
export async function fetchSearchResults(
  query,
  categories,
  apiKey,
  fetchFn = tmdbFetch,
) {
  const active = sanitizeCategories(categories);
  const encoded = encodeURIComponent(query);

  if ((active.movie && active.tv) || (!active.movie && !active.tv && !active.anime)) {
    const data = await fetchFn(`/search/multi?query=${encoded}&page=1`, apiKey);
    return filterSearchResults(data?.results, active).slice(0, 12);
  }

  if (active.movie && !active.tv && !active.anime) {
    const data = await fetchFn(`/search/movie?query=${encoded}&page=1`, apiKey);
    const tagged = (data?.results || []).map((r) => ({ ...r, media_type: "movie" }));
    return filterSearchResults(tagged, active).slice(0, 12);
  }

  if (!active.movie && active.tv && !active.anime) {
    const data = await fetchFn(`/search/tv?query=${encoded}&page=1`, apiKey);
    const tagged = (data?.results || []).map((r) => ({ ...r, media_type: "tv" }));
    return filterSearchResults(tagged, active).slice(0, 12);
  }

  // Combinations involving Anime (Anime only, Movie + Anime, or TV + Anime)
  const [movieRes, tvRes] = await Promise.all([
    fetchFn(`/search/movie?query=${encoded}&page=1`, apiKey),
    fetchFn(`/search/tv?query=${encoded}&page=1`, apiKey),
  ]);

  const merged = [
    ...(tvRes?.results || []).map((r) => ({ ...r, media_type: "tv" })),
    ...(movieRes?.results || []).map((r) => ({ ...r, media_type: "movie" })),
  ];

  const seen = new Set();
  const deduped = [];
  for (const item of merged) {
    const key = `${item.media_type}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  deduped.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  return filterSearchResults(deduped, active).slice(0, 12);
}
