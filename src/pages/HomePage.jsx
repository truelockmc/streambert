import { useState, useEffect, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "../components/MediaCard";
import TrendingCarousel from "../components/TrendingCarousel";
import { PlayIcon, StarIcon } from "../components/Icons";
import { imgUrl, tmdbFetch } from "../utils/api";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { isRestricted } from "../utils/ageRating";
import { storage } from "../utils/storage";
import { loadHomeLayout, loadHomeViewMode } from "../utils/homeLayout";
import { filterNewEpisodes, loadLatestEpisodes, recentShowIds, upNextEpisodes } from "../utils/newEpisodes";
import { loadRecommendedAnime, loadTrendingAnime } from "../utils/animeRows";
import { getContinueWatching, removedTitles } from "../utils/continueWatching";
import { useContinueRemoval } from "../utils/useContinueRemoval";

/**
 * Extract up to `count` unique, recently watched items from the user's
 * history (within the last 30 days).  Returns newest-first and dedupes
 * by TMDB id + media_type so we don't fire duplicate API calls.
 */
function getRecentHistoryItems(history, count = 5) {
  if (!history || history.length === 0) return [];
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const recent = history
    .filter((h) => h.watchedAt && h.watchedAt > thirtyDaysAgo)
    .sort((a, b) => b.watchedAt - a.watchedAt);

  const seen = new Set();
  const unique = [];
  for (const item of recent) {
    const key = `${item.media_type || "movie"}_${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
    if (unique.length >= count) break;
  }
  return unique;
}

export default function HomePage({
  trending,
  trendingTV,
  loading,
  onSelect,
  progress,
  inProgress,
  onRemoveContinue,
  onRestoreContinue,
  offline,
  onRetry,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  history,
  saved,
  apiKey,
  continueDismissed = {},
}) {
  const { t } = useTranslation();
  const hero = trending[0];

  const [recommendedItems, setRecommendedItems] = useState([]);
  const [topRatedItems, setTopRatedItems] = useState([]);
  const [latestEpisodes, setLatestEpisodes] = useState([]);
  const [trendingAnimeItems, setTrendingAnimeItems] = useState([]);
  const [recommendedAnimeItems, setRecommendedAnimeItems] = useState([]);

  // Load layout config (order + visibility) once on mount
  const [layout] = useState(() => loadHomeLayout());
  const { order: rowOrder, visible: rowVisible } = layout;

  const [viewMode] = useState(() => loadHomeViewMode());

  // Shows followed for new episodes. Removing a show from Continue Watching
  // doesn't change this list (it would reload the row and the Up next cards
  // on every remove and Undo); removed shows are left out when shown instead.
  const followed = useMemo(() => getContinueWatching(history || [], progress, watched), [history, progress, watched]);
  const showIds = useMemo(
    () => recentShowIds({ continueWatching: followed, saved, history, progress, watched }).join(","),
    [followed, saved, history, progress, watched],
  );
  // Shows removed from Continue Watching and not played since
  const removedShows = useMemo(
    () => removedTitles(history || [], progress, watched, continueDismissed),
    [history, progress, watched, continueDismissed],
  );
  // Finished a show's episode and the next one is out: an "Up next" card
  const upNext = useMemo(
    () => upNextEpisodes({ history, progress, watched, dismissed: continueDismissed, latest: latestEpisodes }),
    [history, progress, watched, continueDismissed, latestEpisodes],
  );
  // Continue Watching: started episodes and up-next ones, most recent first
  const continueItems = useMemo(
    () => [...inProgress, ...upNext].sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0)),
    [inProgress, upNext],
  );
  const { rows: continueRows, remove: removeContinue, restore: restoreContinue } =
    useContinueRemoval(continueItems, onRemoveContinue, onRestoreContinue);
  // An episode shown as Up next isn't repeated in New Episodes, and a show
  // removed from Continue Watching isn't suggested there either (its next
  // episode would only move one row down)
  const newEpisodes = useMemo(
    () => filterNewEpisodes(latestEpisodes, continueItems, watched)
      .filter((item) => !removedShows.has(`tv_${item.id}`)),
    [latestEpisodes, continueItems, watched, removedShows],
  );

  // All items for batch ratings fetch
  const allItems = useMemo(
    () => [
      ...continueItems,
      ...newEpisodes,
      ...trending.map((i) => ({ ...i, media_type: "movie" })),
      ...trendingTV.map((i) => ({ ...i, media_type: "tv" })),
      // Anime rows wait for ratings on age-limited profiles, so rate them early
      ...trendingAnimeItems,
      ...recommendedAnimeItems,
      ...recommendedItems,
      ...topRatedItems,
    ],
    [continueItems, newEpisodes, trending, trendingTV, recommendedItems, topRatedItems,
      trendingAnimeItems, recommendedAnimeItems],
  );

  const { ratingsMap, ageLimitSetting } = useRatings(allItems);

  const getRating = useCallback(
    (item) => getRatingForItem(item, ratingsMap),
    [ratingsMap],
  );
  const itemRestricted = useCallback(
    (item) =>
      isRestricted(getRatingForItem(item, ratingsMap).minAge, ageLimitSetting),
    [ratingsMap, ageLimitSetting],
  );

  // Enrich ratingsMap with restricted flag for carousels
  const enrichedRatingsMap = useMemo(() => {
    const out = {};
    for (const [k, v] of Object.entries(ratingsMap)) {
      out[k] = { ...v, restricted: isRestricted(v.minAge, ageLimitSetting) };
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratingsMap, ageLimitSetting]);

  // Filter recommended items that exceed age limit setting
  const filteredRecommendedItems = useMemo(() => {
    return recommendedItems.filter((item) => !itemRestricted(item));
  }, [recommendedItems, itemRestricted]);
  // Anime rows hold many 16+/18+ titles: on an age-limited profile a title
  // only shows once its rating is known and allowed (like New Episodes), so
  // restricted ones never flash up before the ratings arrive.
  const animeAllowed = useCallback(
    (item) =>
      (ageLimitSetting == null || ratingsMap[`${item.media_type === "tv" ? "tv" : "movie"}_${item.id}`]) &&
      !itemRestricted(item),
    [ageLimitSetting, ratingsMap, itemRestricted],
  );
  const filteredTrendingAnime = useMemo(
    () => trendingAnimeItems.filter(animeAllowed),
    [trendingAnimeItems, animeAllowed],
  );
  const filteredRecommendedAnime = useMemo(
    () => recommendedAnimeItems.filter(animeAllowed),
    [recommendedAnimeItems, animeAllowed],
  );

  // Recommendations refresh when what was watched recently changes, not just
  // when history grows (it is capped, and re-watching replaces an entry)
  const recentHistoryKey = useMemo(
    () => (history || []).slice().sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0))
      .slice(0, 12).map((h) => `${h.media_type}_${h.id}`).join(","),
    [history],
  );

  // Anime rows: only fetched when the row is shown
  useEffect(() => {
    if (!apiKey || offline || !rowVisible.trendingAnime) return;
    const controller = new AbortController();
    loadTrendingAnime(apiKey, controller.signal)
      .then(setTrendingAnimeItems)
      .catch((e) => {
        if (e.name !== "AbortError") console.warn("Trending anime fetch failed", e);
      });
    return () => controller.abort();
  }, [apiKey, offline, rowVisible.trendingAnime]);

  useEffect(() => {
    if (!apiKey || offline || !rowVisible.recommendedAnime) return;
    const controller = new AbortController();
    loadRecommendedAnime(history, apiKey, controller.signal)
      .then(setRecommendedAnimeItems)
      .catch((e) => {
        if (e.name !== "AbortError") console.warn("Recommended anime fetch failed", e);
      });
    return () => controller.abort();
    // history is read through recentHistoryKey, so progress updates don't refetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, offline, rowVisible.recommendedAnime, recentHistoryKey]);

  // Fetch personalised recommendations from multiple recent history items
  useEffect(() => {
    if (!apiKey || offline || !history || history.length === 0) return;
    const sources = getRecentHistoryItems(history, 5);
    if (sources.length === 0) return;

    const controller = new AbortController();

    // Build a Set of already-watched TMDB ids for dedup
    const watchedIds = new Set(
      (history || []).map((h) => `${h.media_type || "movie"}_${h.id}`),
    );

    // For each source, try /recommendations first, fall back to /similar
    const fetches = sources.map((source) => {
      const type = source.media_type === "tv" ? "tv" : "movie";
      return tmdbFetch(`/${type}/${source.id}/recommendations`, apiKey, {
        signal: controller.signal,
      })
        .then((data) => {
          const results = (data.results || []).map((i) => ({
            ...i,
            media_type: type,
          }));
          if (results.length > 0) return results;
          // Fall back to /similar if /recommendations returned nothing
          return tmdbFetch(`/${type}/${source.id}/similar`, apiKey, {
            signal: controller.signal,
          }).then((d) =>
            (d.results || []).map((i) => ({ ...i, media_type: type })),
          );
        })
        .catch(() => []);
    });

    Promise.all(fetches)
      .then((arrays) => {
        // Interleave results from each source for variety
        const merged = [];
        const maxLen = Math.max(...arrays.map((a) => a.length));
        for (let i = 0; i < maxLen; i++) {
          for (const arr of arrays) {
            if (arr[i]) merged.push(arr[i]);
          }
        }

        // Deduplicate and filter out already-watched items
        const seen = new Set();
        const deduped = merged.filter((item) => {
          const key = `${item.media_type}_${item.id}`;
          if (seen.has(key) || watchedIds.has(key)) return false;
          seen.add(key);
          return true;
        });

        setRecommendedItems(deduped.slice(0, 20));
      })
      .catch((e) => {
        if (e.name !== "AbortError")
          console.warn("Recommendations fetch failed", e);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, offline, recentHistoryKey]);

  // Fetch top rated movies + TV, merge and shuffle
  useEffect(() => {
    if (!apiKey || offline) return;
    const controller = new AbortController();
    Promise.all([
      tmdbFetch("/movie/top_rated?page=1", apiKey, {
        signal: controller.signal,
      }),
      tmdbFetch("/tv/top_rated?page=1", apiKey, { signal: controller.signal }),
    ])
      .then(([moviesData, tvData]) => {
        const movies = (moviesData.results || [])
          .slice(0, 10)
          .map((i) => ({ ...i, media_type: "movie" }));
        const tv = (tvData.results || [])
          .slice(0, 10)
          .map((i) => ({ ...i, media_type: "tv" }));
        // Interleave movies and TV for variety
        const merged = [];
        const max = Math.max(movies.length, tv.length);
        for (let i = 0; i < max; i++) {
          if (movies[i]) merged.push(movies[i]);
          if (tv[i]) merged.push(tv[i]);
        }
        setTopRatedItems(merged);
      })
      .catch((e) => {
        if (e.name !== "AbortError") console.warn("Top rated fetch failed", e);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, offline]);

  useEffect(() => {
    setLatestEpisodes([]);
    // Needed by New Episodes and by Continue Watching's "Up next" cards
    if (!apiKey || offline || !(rowVisible.newEpisodes || rowVisible.continue) || !showIds) return;
    const controller = new AbortController();
    void loadLatestEpisodes(showIds.split(",").map(Number), apiKey, controller.signal, (item) => {
      setLatestEpisodes((items) => [...items, item]);
    });
    return () => controller.abort();
  }, [apiKey, offline, rowVisible.newEpisodes, rowVisible.continue, showIds]);

  // Stable pre-built item arrays for carousels, capped at 10
  const trendingMovieItems = useMemo(
    () => trending.slice(0, 20).map((i) => ({ ...i, media_type: "movie" })),
    [trending],
  );
  const trendingTVItems = useMemo(
    () => trendingTV.slice(0, 20).map((i) => ({ ...i, media_type: "tv" })),
    [trendingTV],
  );

  return (
    <div className="fade-in">
      {/* ── Offline ── */}
      {offline && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            minHeight: "60vh",
            gap: 16,
            color: "var(--text2)",
          }}
        >
          <div style={{ fontSize: 48 }}>📡</div>
          <div style={{ fontSize: 20, fontWeight: 600, color: "var(--text)" }}>
            {t("home.offline.title")}
          </div>
          <div style={{ fontSize: 14, color: "var(--text3)" }}>
            {t("home.offline.text")}
          </div>
          <button
            className="btn btn-primary"
            style={{ marginTop: 8 }}
            onClick={onRetry}
          >
            {t("home.offline.retry")}
          </button>
        </div>
      )}

      {!offline && loading && (
        <div className="loader">
          <div className="spinner" />
        </div>
      )}

      {/* ── Hero (always first) ── */}
      {!loading && hero && (
        <div className="hero">
          <div
            className="hero-bg"
            style={{
              backgroundImage: `url(${imgUrl(hero.backdrop_path, "original")})`,
            }}
          />
          <div className="hero-gradient" />
          <div className="hero-content">
            <div className="hero-type">{t("home.heroType")}</div>
            <div className="hero-title">{hero.title || hero.name}</div>
            <div className="hero-meta">
              <span className="hero-rating">
                <StarIcon /> {hero.vote_average?.toFixed(1)}
              </span>
              <span>{hero.release_date?.slice(0, 4)}</span>
            </div>
            <div className="hero-overview">{hero.overview}</div>
            <div className="hero-actions">
              <button
                className="btn btn-primary"
                onClick={() => onSelect(hero)}
              >
                <PlayIcon /> {t("home.watchNow")}
              </button>
              <button
                className="btn btn-secondary"
                onClick={() => onSelect(hero)}
              >
                {t("home.moreInfo")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Rows in user-configured order ── */}
      {rowOrder.map((id) => {
        if (!rowVisible[id]) return null;

        if (id === "continue") {
          if (continueRows.length === 0) return null;
          return (
            <div key="continue" className="section">
              <div className="section-title">{t("home.rows.continue")}</div>
              <div className="cards-grid">
                {continueRows.map((item) => {
                  const pk = item._pk;
                  const r = getRating(item);
                  const restr = itemRestricted(item);
                  return (
                    <MediaCard
                      key={`${item.media_type}_${item.id}`}
                      item={item}
                      onClick={() => onSelect({ ...item, autoPlay: true })}
                      onRemove={removeContinue ? () => removeContinue(item) : undefined}
                      onRestore={item.removed && restoreContinue ? () => restoreContinue(item) : undefined}
                      progress={progress[pk] || 0}
                      watched={watched}
                      onMarkWatched={onMarkWatched}
                      onMarkUnwatched={onMarkUnwatched}
                      ageRating={r.cert}
                      restricted={restr}
                    />
                  );
                })}
              </div>
            </div>
          );
        }

        // Render a section as a flat cards-grid (list view)
        // `select` is what a card click does: open the title (default), or open
        // and start playing it (rows of specific episodes).
        const renderList = (key, title, titleHighlight, items, select = onSelect) => {
          if (!items || items.length === 0) return null;
          return (
            <div key={key} className="section">
              <div className="section-title">
                {titleHighlight ? (
                  <>
                    {title}&nbsp;
                    <span style={{ color: "var(--red)" }}>
                      {titleHighlight}
                    </span>
                  </>
                ) : (
                  title
                )}
              </div>
              <div className="cards-grid">
                {items.map((item) => {
                  const type = item.media_type === "tv" ? "tv" : "movie";
                  const rk = `${type}_${item.id}`;
                  const rd = enrichedRatingsMap[rk] || {};
                  return (
                    <MediaCard
                      key={`${item.media_type}_${item.id}`}
                      item={item}
                      onClick={() => select(item)}
                      progress={0}
                      watched={watched}
                      onMarkWatched={onMarkWatched}
                      onMarkUnwatched={onMarkUnwatched}
                      ageRating={rd.cert}
                      restricted={rd.restricted}
                    />
                  );
                })}
              </div>
            </div>
          );
        };

        if (id === "newEpisodes") {
          if (offline) return null;
          const items = newEpisodes.filter((item) =>
            (ageLimitSetting == null || ratingsMap[`tv_${item.id}`]) && !itemRestricted(item),
          );
          if (items.length === 0) return null;
          // Always a row of cards like Continue Watching, so every new
          // episode is visible at once (a carousel shows one at a time).
          // Like Continue Watching, a card opens the show and plays that episode,
          // first offering to catch up if earlier episodes are unwatched.
          return renderList(id, t("home.rows.newEpisodes"), null, items,
            (item) => onSelect({ ...item, autoPlay: true, checkCaughtUp: true }));
        }

        if (id === "recommended") {
          if (filteredRecommendedItems.length === 0) return null;
          if (viewMode === "list")
            return renderList(
              "recommended",
              t("home.rows.recommended"),
              null,
              filteredRecommendedItems,
            );
          return (
            <TrendingCarousel
              key="recommended"
              items={filteredRecommendedItems}
              title={t("home.rows.recommended")}
              onSelect={onSelect}
              ratingsMap={enrichedRatingsMap}
            />
          );
        }

        if (id === "trendingMovies") {
          if (trendingMovieItems.length === 0) return null;
          if (viewMode === "list")
            return renderList(
              "trendingMovies",
              t("home.rows.trendingMovies"),
              null,
              trendingMovieItems,
            );
          return (
            <TrendingCarousel
              key="trendingMovies"
              items={trendingMovieItems}
              title={t("home.rows.trendingMovies")}
              onSelect={onSelect}
              ratingsMap={enrichedRatingsMap}
            />
          );
        }

        if (id === "trendingTV") {
          if (trendingTVItems.length === 0) return null;
          if (viewMode === "list")
            return renderList(
              "trendingTV",
              t("home.rows.trendingTV"),
              null,
              trendingTVItems,
            );
          return (
            <TrendingCarousel
              key="trendingTV"
              items={trendingTVItems}
              title={t("home.rows.trendingTV")}
              onSelect={onSelect}
              ratingsMap={enrichedRatingsMap}
            />
          );
        }

        if (id === "trendingAnime" || id === "recommendedAnime") {
          const items = id === "trendingAnime" ? filteredTrendingAnime : filteredRecommendedAnime;
          if (items.length === 0) return null;
          const title = t(`home.rows.${id}`);
          if (viewMode === "list") return renderList(id, title, null, items);
          return (
            <TrendingCarousel
              key={id}
              items={items}
              title={title}
              onSelect={onSelect}
              ratingsMap={enrichedRatingsMap}
            />
          );
        }

        if (id === "topRated") {
          if (topRatedItems.length === 0) return null;
          if (viewMode === "list")
            return renderList("topRated", t("home.rows.topRated"), null, topRatedItems);
          return (
            <TrendingCarousel
              key="topRated"
              items={topRatedItems}
              title={t("home.rows.topRated")}
              onSelect={onSelect}
              ratingsMap={enrichedRatingsMap}
            />
          );
        }

        return null;
      })}
    </div>
  );
}
