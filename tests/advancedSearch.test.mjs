import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_FILTERS,
  activeFilterCount,
  advancedSearch,
  discoverPath,
  discoverPaths,
  genreCombinations,
  filtersActive,
  genreIdsFor,
  languageName,
  matchesFilters,
  normalizeFilters,
  searchPaths,
  sortResults,
  updateFilters,
} from "../src/utils/advancedSearch.js";

const f = (over = {}) => ({ ...DEFAULT_FILTERS, ...over });
const params = (path) => Object.fromEntries(new URL(`https://x${path}`).searchParams);
const tv = (over = {}) => ({ id: 1, media_type: "tv", genre_ids: [18], original_language: "en", first_air_date: "2020-05-01", vote_average: 7, ...over });
const movie = (over = {}) => ({ ...tv(over), media_type: "movie", first_air_date: undefined, release_date: "2020-05-01", ...over });

test("genres map between movies and series", () => {
  assert.deepEqual(genreIdsFor("tv", 28), [10759]); // Action -> Action & Adventure
  assert.deepEqual(genreIdsFor("movie", 10765), [878, 14]); // Sci-Fi & Fantasy -> both
  assert.deepEqual(genreIdsFor("movie", 18), [18]);
  assert.deepEqual(genreIdsFor("tv", 10770), []); // TV Movie has no series equivalent
  assert.deepEqual(genreIdsFor("tv", ""), []);
});

test("stored filters: unknown values dropped, inconsistent category reset", () => {
  assert.deepEqual(normalizeFilters(null), DEFAULT_FILTERS);
  const n = normalizeFilters({ type: "movie", category: "reality", lang: "xx", sort: "bogus", minRating: "7", genre: 35, yearFrom: "1999", yearTo: "abc" });
  assert.equal(n.type, "movie");
  assert.equal(n.category, "all"); // reality is series-only
  assert.equal(n.lang, "");
  assert.equal(n.sort, "relevance");
  assert.equal(n.minRating, "7");
  assert.equal(n.genre, "35");
  assert.equal(n.yearFrom, "1999");
  assert.equal(n.yearTo, "");
  assert.equal(filtersActive(DEFAULT_FILTERS), false);
  assert.equal(activeFilterCount(f({ type: "tv", sort: "newest" })), 2);
  // A year only counts once it is complete
  assert.equal(activeFilterCount(f({ yearFrom: "19" })), 0);
  assert.equal(filtersActive(f({ yearTo: "199" })), false);
  assert.equal(activeFilterCount(f({ yearFrom: "1999" })), 1);
});

test("changing the type keeps genre and category consistent", () => {
  assert.equal(updateFilters(f({ genre: "28" }), "type", "tv").genre, "10759");
  assert.equal(updateFilters(f({ genre: "10770" }), "type", "tv").genre, ""); // no equivalent
  assert.equal(updateFilters(f({ type: "tv", genre: "10759" }), "type", "all").genre, "28");
  assert.equal(updateFilters(f({ type: "tv", category: "kdrama" }), "type", "movie").category, "all");
  assert.equal(updateFilters(f({ category: "kdrama" }), "type", "tv").category, "kdrama");
});

test("categories", () => {
  const anime = tv({ genre_ids: [16], original_language: "ja", origin_country: ["JP"] });
  const cartoon = tv({ genre_ids: [16, 35] });
  const donghua = tv({ genre_ids: [16], original_language: "zh", origin_country: ["CN"] });
  const live = tv();
  const is = (cat, r) => matchesFilters(r, f({ category: cat }));
  assert.deepEqual([is("anime", anime), is("anime", cartoon), is("anime", live)], [true, false, false]);
  assert.deepEqual([is("cartoon", cartoon), is("cartoon", anime), is("cartoon", donghua)], [true, false, false]);
  assert.deepEqual([is("donghua", donghua), is("donghua", anime)], [true, false]);
  assert.deepEqual([is("live", live), is("live", cartoon)], [true, false]);
  assert.equal(is("kdrama", tv({ original_language: "ko" })), true);
  assert.equal(is("kdrama", movie({ original_language: "ko" })), false); // series only
  assert.equal(is("kids", tv({ genre_ids: [10762] })), true);
  assert.equal(is("kids", movie({ genre_ids: [10751] })), true);
  assert.equal(is("indian", movie({ original_language: "ta" })), true);
  assert.equal(is("indian", movie({ original_language: "ja" })), false);
});

test("type, genre, language, year range and rating", () => {
  assert.equal(matchesFilters(movie(), f({ type: "tv" })), false);
  assert.equal(matchesFilters({ media_type: "person", id: 1 }, f()), false);
  // A movie genre matches series through its equivalent
  assert.equal(matchesFilters(tv({ genre_ids: [10759] }), f({ genre: "28" })), true);
  assert.equal(matchesFilters(tv({ genre_ids: [18] }), f({ genre: "28" })), false);
  assert.equal(matchesFilters(tv({ original_language: "de" }), f({ lang: "de" })), true);
  assert.equal(matchesFilters(tv(), f({ lang: "de" })), false);
  // A language outside the category's can't match anything
  assert.equal(matchesFilters(tv({ genre_ids: [16], original_language: "ja" }), f({ category: "anime", lang: "en" })), false);
  // Years: inclusive, and swapped when entered backwards
  assert.equal(matchesFilters(tv(), f({ yearFrom: "2020", yearTo: "2020" })), true);
  assert.equal(matchesFilters(tv(), f({ yearFrom: "2021", yearTo: "2019" })), true);
  assert.equal(matchesFilters(tv(), f({ yearFrom: "2021" })), false);
  assert.equal(matchesFilters(tv({ first_air_date: "" }), f({ yearTo: "2030" })), false);
  assert.equal(matchesFilters(tv({ vote_average: 7.4 }), f({ minRating: "7.5" })), false);
  assert.equal(matchesFilters(tv({ vote_average: 7.5 }), f({ minRating: "7.5" })), true);
});

test("discover requests carry the filters to TMDB", () => {
  const anime = params(discoverPath("tv", f({ category: "anime", sort: "newest", minRating: "8" }), 2, "2026-11-30"));
  assert.equal(anime.page, "2");
  assert.equal(anime.with_genres, "16");
  assert.equal(anime.with_original_language, "ja");
  assert.equal(anime.sort_by, "first_air_date.desc");
  assert.equal(anime["first_air_date.lte"], "2026-11-30"); // newest: nothing unreleased
  assert.equal(anime["vote_average.gte"], "8");
  assert.equal(anime["vote_count.gte"], "30");
  assert.equal(anime.include_adult, "false");

  const live = params(discoverPath("movie", f({ category: "live", genre: "28", yearFrom: "1990", yearTo: "1999", sort: "rating" }), 1));
  assert.equal(live.without_genres, "16");
  assert.equal(live.with_genres, "28");
  assert.equal(live["primary_release_date.gte"], "1990-01-01");
  assert.equal(live["primary_release_date.lte"], "1999-12-31");
  assert.equal(live.sort_by, "vote_average.desc");
  assert.equal(live["vote_count.gte"], "200");

  // An any-of group goes to TMDB when it is the only genre group
  assert.equal(params(discoverPath("tv", f({ category: "reality" }), 1)).with_genres, "10764|10767");
  assert.equal(params(discoverPath("tv", f({ category: "indian" }), 1)).with_original_language, "hi|ta|te|ml|kn|bn|mr|pa");
});

test("search requests: one type's own search when only one type can match", () => {
  assert.match(searchPaths("naruto", f())[0].path, /^\/search\/multi\?query=naruto&page=1$/);
  const series = searchPaths("dark", f({ type: "tv", yearFrom: "2017", yearTo: "2017" }));
  assert.equal(series.length, 3);
  assert.equal(series[0].type, "tv");
  assert.match(series[0].path, /^\/search\/tv\?query=dark&first_air_date_year=2017&page=1$/);
  // Reality is series only, so a category alone narrows it to series
  assert.equal(searchPaths("x", f({ category: "reality" }))[0].type, "tv");
  // A year range (not one exact year) isn't sent; it's checked locally
  assert.doesNotMatch(searchPaths("x", f({ type: "movie", yearFrom: "2000", yearTo: "2010" }))[0].path, /year=/);
  // Filters that can't match anything send nothing
  assert.deepEqual(searchPaths("x", f({ category: "anime", lang: "en" })), []);
});

test("sorting and language names", () => {
  const list = [tv({ id: 1, name: "b", vote_average: 6, first_air_date: "2001-01-01" }), tv({ id: 2, name: "A", vote_average: 9, first_air_date: "" })];
  assert.deepEqual(sortResults(list, "rating").map((r) => r.id), [2, 1]);
  assert.deepEqual(sortResults(list, "title").map((r) => r.id), [2, 1]);
  assert.deepEqual(sortResults(list, "oldest").map((r) => r.id), [1, 2]); // undated last
  assert.equal(languageName("ja", "en"), "Japanese");
  assert.equal(languageName("de", "de"), "Deutsch");
  assert.equal(languageName("cn", "en"), "Cantonese");
});

test("genre combinations: each any-of group becomes its own all-of request", () => {
  assert.deepEqual(genreCombinations([]), [[]]);
  assert.deepEqual(genreCombinations([[35], [10762, 10751]]), [[35, 10762], [35, 10751]]);
  assert.deepEqual(genreCombinations([[16], [16]]), [[16]]);
  // Series, Kids & Family + Comedy: kids and family are each asked for together with comedy
  const kidsComedy = discoverPaths("tv", f({ type: "tv", category: "kids", genre: "35" }), "2026-11-30").map(params);
  assert.deepEqual(kidsComedy.map((p) => `${p.with_genres}@${p.page}`), ["10762,35@1", "10762,35@2", "10751,35@1", "10751,35@2"]);
  // One combination keeps 3 pages
  assert.deepEqual(discoverPaths("tv", f({ category: "anime" }), "2026-11-30").map((p) => params(p).page), ["1", "2", "3"]);
  // Reality alone: the any-of pair as two requests rather than a single "|" query is fine too
  assert.equal(discoverPaths("tv", f({ category: "reality" }), "2026-11-30").length, 4);
});

test("sorting with search text: relevance keeps TMDB's order, popularity sorts, newest puts unreleased last", async (t) => {
  const pages = {
    1: [
      { id: 1, media_type: "movie", title: "Old", release_date: "2001-01-01", popularity: 5, genre_ids: [] },
      { id: 2, media_type: "movie", title: "Future", release_date: "2031-01-01", popularity: 9, genre_ids: [] },
      { id: 3, media_type: "movie", title: "Recent", release_date: "2024-01-01", popularity: 7, genre_ids: [] },
    ],
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    const page = new URL(url).searchParams.get("page");
    return new Response(JSON.stringify({ results: pages[page] || [] }), { status: 200 });
  });
  const run = async (sort) => (await advancedSearch("x", f({ type: "movie", sort }), `key-${sort}`, undefined, "2026-11-30")).map((r) => r.id);
  assert.deepEqual(await run("relevance"), [1, 2, 3]);
  assert.deepEqual(await run("popularity"), [2, 3, 1]);
  assert.deepEqual(await run("newest"), [3, 1, 2]);
});
