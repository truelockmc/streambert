// ── Advanced search ───────────────────────────────────────────────────────────
// Filters for the search box. With search text, TMDB search results are
// filtered here (TMDB search takes no filters). Without text, matching titles
// are browsed with TMDB /discover, which applies most filters server side;
// every result is still checked here so both paths agree.
//
// Based on the idea and filter set of truelockmc/streambert#219.

import { isAnimeContent, tmdbFetch } from "./api";
import { localDate } from "./dates";

const ANIMATION = 16; // the same genre id for movies and series on TMDB
export const MAX_RESULTS = 60;
const PAGES = [1, 2, 3];

// TMDB genre ids per media type
const MOVIE_GENRES = new Set([
  28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878,
  10770, 53, 10752, 37,
]);
const TV_GENRES = new Set([
  10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10763, 10764, 10765, 10766,
  10767, 10768, 37,
]);
const GENRES = { movie: MOVIE_GENRES, tv: TV_GENRES };

// Series use combined genres where movies have separate ones
const GENRE_EQUIV = {
  28: [10759], // Action -> Action & Adventure
  12: [10759], // Adventure -> Action & Adventure
  878: [10765], // Science Fiction -> Sci-Fi & Fantasy
  14: [10765], // Fantasy -> Sci-Fi & Fantasy
  10752: [10768], // War -> War & Politics
  10759: [28, 12],
  10765: [878, 14],
  10768: [10752],
};

/** The genre ids (any of them) that stand for genre `id` on `type`. */
export function genreIdsFor(type, id) {
  const n = Number(id);
  if (!n) return [];
  if (GENRES[type]?.has(n)) return [n];
  return (GENRE_EQUIV[n] || []).filter((g) => GENRES[type]?.has(g));
}

export const DEFAULT_FILTERS = {
  type: "all", // all | movie | tv
  category: "all", // a key of CATEGORIES
  genre: "", // TMDB genre id
  lang: "", // original language (TMDB code)
  yearFrom: "",
  yearTo: "",
  minRating: "",
  // "relevance": TMDB's own order for a text search, most popular when browsing
  sort: "relevance",
};

export const TYPES = ["all", "movie", "tv"];
export const SORTS = ["relevance", "popularity", "rating", "votes", "newest", "oldest", "title"];
export const MIN_RATINGS = ["5", "6", "7", "7.5", "8", "8.5"];

const isDonghua = (r) =>
  ["zh", "cn"].includes(r.original_language) ||
  (r.origin_country || []).some((c) => ["CN", "HK", "TW"].includes(c));

// - types:    media types the category exists for (default: both)
// - animated: true = animation only, false = no animation
// - genres:   per type, ids of which ANY must match
// - langs:    original languages it covers (sent to TMDB)
// - match:    extra check on a result; replaces the language check
const CATEGORIES = {
  live: { animated: false },
  // The same rule the rest of the app uses to treat a title as anime
  anime: { animated: true, langs: ["ja"], match: (r) => isAnimeContent(r) },
  cartoon: { animated: true, match: (r) => !isAnimeContent(r) && !isDonghua(r) },
  donghua: { animated: true, langs: ["zh", "cn"], match: isDonghua },
  documentary: { genres: { movie: [99], tv: [99] } },
  kids: { genres: { movie: [10751], tv: [10762, 10751] } },
  reality: { types: ["tv"], genres: { tv: [10764, 10767] } },
  kdrama: { types: ["tv"], animated: false, langs: ["ko"] },
  indian: { animated: false, langs: ["hi", "ta", "te", "ml", "kn", "bn", "mr", "pa"] },
};
export const CATEGORY_IDS = ["all", ...Object.keys(CATEGORIES)];

/** Whether `category` exists for the `type` filter. */
export const categoryFitsType = (category, type) => {
  const types = CATEGORIES[category]?.types;
  return !types || type === "all" || types.includes(type);
};

// Original languages offered (TMDB codes; "cn" is TMDB's code for Cantonese)
export const LANGUAGES = [
  "ar", "bn", "cn", "zh", "cs", "da", "nl", "en", "fi", "fr", "de", "el", "he",
  "hi", "hu", "is", "id", "it", "ja", "kn", "ko", "ms", "ml", "mr", "no", "fa",
  "pl", "pt", "pa", "ro", "ru", "sr", "es", "sv", "tl", "ta", "te", "th", "tr",
  "uk", "vi",
];

/** A language's name in the UI language, e.g. "ja" -> "Japanese" / "Japanisch". */
export function languageName(code, uiLang = "en") {
  const iso = { cn: "yue", tl: "fil" }[code] || code;
  try {
    return new Intl.DisplayNames([uiLang, "en"], { type: "language" }).of(iso) || code;
  } catch {
    return code;
  }
}

const validYear = (y) => (/^\d{4}$/.test(String(y)) ? Number(y) : null);

/** How many filters are in effect (sort included). A year counts once it has 4 digits. */
export const activeFilterCount = (f) =>
  Object.keys(DEFAULT_FILTERS).filter((k) =>
    k === "yearFrom" || k === "yearTo" ? !!validYear(f[k]) : f[k] !== DEFAULT_FILTERS[k]).length;

export const filtersActive = (f) => activeFilterCount(f) > 0;

/** Stored filters merged with the defaults; anything unknown is dropped. */
export function normalizeFilters(stored) {
  const f = { ...DEFAULT_FILTERS };
  if (!stored || typeof stored !== "object") return f;
  const pick = (key, allowed) => {
    if (typeof stored[key] === "string" && allowed.includes(stored[key])) f[key] = stored[key];
  };
  pick("type", TYPES);
  pick("category", CATEGORY_IDS);
  pick("lang", LANGUAGES);
  pick("minRating", MIN_RATINGS);
  pick("sort", SORTS);
  if (/^\d+$/.test(String(stored.genre ?? ""))) f.genre = String(stored.genre);
  for (const key of ["yearFrom", "yearTo"]) {
    if (validYear(stored[key])) f[key] = String(stored[key]);
  }
  if (!categoryFitsType(f.category, f.type)) f.category = "all";
  return f;
}

/** Filters after changing one of them, keeping the rest consistent. */
export function updateFilters(prev, key, value) {
  const next = { ...prev, [key]: value };
  if (key === "type") {
    // Genre ids differ between movies and series: switch to the equivalent
    if (prev.genre) {
      const ids = genreIdsFor(value === "all" ? "movie" : value, prev.genre);
      next.genre = value === "all" ? String(ids[0] || prev.genre) : String(ids[0] || "");
    }
    if (!categoryFitsType(prev.category, value)) next.category = "all";
  }
  return next;
}

const dateOf = (r) => r.release_date || r.first_air_date || "";
const titleOf = (r) => r.title || r.name || "";

/** The year range, swapped if entered the wrong way round. */
function yearRange(f) {
  let from = validYear(f.yearFrom);
  let to = validYear(f.yearTo);
  if (from && to && from > to) [from, to] = [to, from];
  return { from, to };
}

/** Languages to ask for: the category's, narrowed to the chosen one; null if they conflict. */
function languagesFor(f) {
  const langs = CATEGORIES[f.category]?.langs;
  if (f.lang) return langs && !langs.includes(f.lang) ? null : [f.lang];
  return langs || [];
}

/** Genre groups a result of `type` must satisfy: every group, any id within it. */
function genreGroups(type, f) {
  const groups = [];
  const cat = CATEGORIES[f.category];
  if (cat?.animated) groups.push([ANIMATION]);
  if (cat?.genres) groups.push(cat.genres[type] || []);
  if (f.genre) groups.push(genreIdsFor(type, f.genre));
  return groups;
}

/** Whether anything of `type` can match the filters at all. */
function typeAllowed(type, f) {
  if (f.type !== "all" && f.type !== type) return false;
  if (!categoryFitsType(f.category, type)) return false;
  if (languagesFor(f) === null) return false;
  return genreGroups(type, f).every((g) => g.length > 0);
}

/** Whether a TMDB result (with media_type) matches the filters. */
export function matchesFilters(r, f) {
  const type = r.media_type;
  if (type !== "movie" && type !== "tv") return false;
  if (!typeAllowed(type, f)) return false;

  const genres = r.genre_ids || [];
  const cat = CATEGORIES[f.category];
  if (cat?.animated === false && genres.includes(ANIMATION)) return false;
  if (!genreGroups(type, f).every((g) => g.some((id) => genres.includes(id)))) return false;
  if (cat?.match && !cat.match(r)) return false;
  // Anime and donghua match on origin country too, so their own check stands
  const langs = languagesFor(f);
  if (langs.length && !cat?.match && !langs.includes(r.original_language)) return false;
  if (f.lang && r.original_language !== f.lang) return false;

  const { from, to } = yearRange(f);
  if (from || to) {
    const year = Number(dateOf(r).slice(0, 4));
    if (!year || (from && year < from) || (to && year > to)) return false;
  }
  const min = Number(f.minRating);
  return !min || (r.vote_average || 0) >= min;
}

const SORTERS = {
  relevance: null, // keep TMDB's order
  popularity: (a, b) => (b.popularity || 0) - (a.popularity || 0),
  rating: (a, b) => (b.vote_average || 0) - (a.vote_average || 0),
  votes: (a, b) => (b.vote_count || 0) - (a.vote_count || 0),
  newest: (a, b) => dateOf(b).localeCompare(dateOf(a)),
  oldest: (a, b) => (dateOf(a) || "9999").localeCompare(dateOf(b) || "9999"),
  title: (a, b) => titleOf(a).localeCompare(titleOf(b), undefined, { sensitivity: "base" }),
};
export const sortResults = (list, sort) =>
  SORTERS[sort] ? [...list].sort(SORTERS[sort]) : list;

// Every way of picking one id from each genre group, e.g. [[35], [10762, 10751]]
// -> [[35, 10762], [35, 10751]]. TMDB's with_genres can say "all of" (",")
// or "any of" ("|") but not both, so each combination is its own request.
export function genreCombinations(groups) {
  return groups.reduce(
    (combos, group) => combos.flatMap((c) => group.map((id) => [...new Set([...c, id])])),
    [[]],
  );
}

// More combinations than this (only possible with unusual filter mixes)
// fall back to sending the single-id groups and checking the rest here.
const MAX_COMBINATIONS = 4;

/** The /discover requests for `type` under the filters (3 pages in all). */
export function discoverPaths(type, f, today = localDate()) {
  const groups = genreGroups(type, f);
  const combos = genreCombinations(groups);
  const genreSets = combos.length <= MAX_COMBINATIONS
    ? combos
    : [[...new Set(groups.filter((g) => g.length === 1).flat())]];
  // One combination: 3 pages; several: 2 pages each, merged
  const pages = genreSets.length === 1 ? PAGES : PAGES.slice(0, 2);
  return genreSets.flatMap((genres) => pages.map((n) => discoverPath(type, f, n, today, genres)));
}

/** One /discover page of `type`; `genres` are all required (default: worked out from the filters). */
export function discoverPath(type, f, page, today = localDate(), genres = null) {
  const p = new URLSearchParams({ include_adult: "false", page: String(page) });
  const dateField = type === "movie" ? "primary_release_date" : "first_air_date";
  let minVotes = 0;
  switch (f.sort) {
    case "rating":
      p.set("sort_by", "vote_average.desc");
      minVotes = type === "movie" ? 200 : 100;
      break;
    case "votes":
      p.set("sort_by", "vote_count.desc");
      break;
    case "newest":
    case "oldest":
      p.set("sort_by", `${dateField}.${f.sort === "newest" ? "desc" : "asc"}`);
      minVotes = 5; // skips empty placeholder entries
      break;
    case "title":
      p.set("sort_by", type === "movie" ? "title.asc" : "name.asc");
      minVotes = 50; // otherwise mostly obscure titles starting with "!" or digits
      break;
    default:
      p.set("sort_by", "popularity.desc");
  }

  // TMDB genres: "," means all of, "|" means any of, and the two can't be
  // mixed. Without a given combination: an any-of group alone goes as "|",
  // otherwise the single-id groups go as ",". matchesFilters checks the rest.
  if (genres) {
    if (genres.length) p.set("with_genres", genres.join(","));
  } else {
    const groups = genreGroups(type, f);
    const singles = [...new Set(groups.filter((g) => g.length === 1).flat())];
    const anyOf = groups.filter((g) => g.length > 1);
    if (singles.length) p.set("with_genres", singles.join(","));
    else if (anyOf.length) p.set("with_genres", anyOf[0].join("|"));
  }
  if (CATEGORIES[f.category]?.animated === false) p.set("without_genres", String(ANIMATION));

  const langs = languagesFor(f) || [];
  if (langs.length) p.set("with_original_language", langs.join("|"));

  const { from, to } = yearRange(f);
  if (from) p.set(`${dateField}.gte`, `${from}-01-01`);
  let lte = to ? `${to}-12-31` : "";
  // "Newest" would otherwise list announced titles that aren't out yet
  if (f.sort === "newest" && (!lte || lte > today)) lte = today;
  if (lte) p.set(`${dateField}.lte`, lte);

  const min = Number(f.minRating);
  if (min) {
    p.set("vote_average.gte", String(min));
    minVotes = Math.max(minVotes, 30); // a single 10/10 vote shouldn't count
  }
  if (minVotes) p.set("vote_count.gte", String(minVotes));
  return `/discover/${type}?${p}`;
}

/** The search requests for text + filters: one type's own search when only one type can match. */
export function searchPaths(query, f) {
  const types = ["movie", "tv"].filter((t) => typeAllowed(t, f));
  if (types.length === 0) return [];
  const q = encodeURIComponent(query.trim());
  const { from, to } = yearRange(f);
  if (types.length === 1) {
    const type = types[0];
    // An exact year narrows TMDB's own search, so more of the 3 pages match
    const year = from && from === to ? `&${type === "movie" ? "primary_release_year" : "first_air_date_year"}=${from}` : "";
    return PAGES.map((n) => ({ path: `/search/${type}?query=${q}${year}&page=${n}`, type }));
  }
  return PAGES.map((n) => ({ path: `/search/multi?query=${q}&page=${n}`, type: null }));
}

async function fetchResults(requests, apiKey, signal) {
  const pages = await Promise.all(requests.map(({ path, type }) =>
    tmdbFetch(path, apiKey, { signal })
      .then((d) => (d?.results || []).map((r) => (type ? { ...r, media_type: type } : r)))
      .catch((e) => {
        if (signal?.aborted) throw e;
        return [];
      })));
  return pages.flat();
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((r) => {
    const key = `${r.media_type}_${r.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Search with filters: text search filtered here, or /discover without text. */
export async function advancedSearch(query, f, apiKey, signal, today = localDate()) {
  let list;
  if (query.trim()) {
    list = (await fetchResults(searchPaths(query, f), apiKey, signal)).filter((r) => matchesFilters(r, f));
    list = sortResults(list, f.sort);
    // "Newest" means newest released: announced titles go after the rest
    // (browsing leaves them out at TMDB already)
    if (f.sort === "newest") {
      const out = (r) => dateOf(r) > today;
      list = [...list.filter((r) => !out(r)), ...list.filter(out)];
    }
  } else {
    const types = ["movie", "tv"].filter((t) => typeAllowed(t, f));
    const requests = types.flatMap((type) => discoverPaths(type, f, today).map((path) => ({ path, type })));
    // Browsing has no relevance: most popular first
    const sort = f.sort === "relevance" ? "popularity" : f.sort;
    list = sortResults((await fetchResults(requests, apiKey, signal)).filter((r) => matchesFilters(r, f)), sort);
  }
  return dedupe(list).slice(0, MAX_RESULTS);
}

/**
 * Genres for the type filter, in the UI language (tmdbFetch localizes).
 * For both types, series-only combined genres such as "Action & Adventure"
 * are left out: their movie equivalents cover them. Animation is left out
 * too, since the categories handle it.
 */
export async function fetchGenres(type, apiKey, signal) {
  const load = async (t) =>
    ((await tmdbFetch(`/genre/${t}/list`, apiKey, { signal }))?.genres || [])
      .filter((g) => g.id !== ANIMATION);
  if (type === "movie" || type === "tv") return load(type);
  // A failed list just leaves its genres out; a cancelled load is passed on
  const orNothing = (e) => {
    if (signal?.aborted) throw e;
    return [];
  };
  const [movie, tv] = await Promise.all([load("movie").catch(orNothing), load("tv").catch(orNothing)]);
  const seriesOnly = tv.filter((g) => !MOVIE_GENRES.has(g.id) && !GENRE_EQUIV[g.id]);
  return [...movie, ...seriesOnly].sort((a, b) => a.name.localeCompare(b.name));
}
