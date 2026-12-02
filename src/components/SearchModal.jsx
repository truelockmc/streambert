import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import { SearchIcon, CloseIcon, FilterIcon } from "./Icons";
import { storage } from "../utils/storage";
import { useTranslation, Trans } from "react-i18next";
import FilterDropdown from "./FilterDropdown";
import { useRatings } from "../utils/useRatings";
import { getAgeLimitSetting, isRestricted } from "../utils/ageRating";
import {
  CATEGORY_IDS,
  DEFAULT_FILTERS,
  LANGUAGES,
  MIN_RATINGS,
  SORTS,
  TYPES,
  activeFilterCount,
  advancedSearch,
  categoryFitsType,
  fetchGenres,
  languageName,
  normalizeFilters,
  updateFilters,
} from "../utils/advancedSearch";

const HISTORY_KEY = "searchHistory";
const MAX_HISTORY = 12;
const FILTERS_KEY = "searchFilters";

const loadFilters = () => normalizeFilters(storage.get(FILTERS_KEY));

const NO_ITEMS = [];
const ratingKey = (r) => `${r.media_type === "tv" ? "tv" : "movie"}_${r.id}`;

// A 4-digit year; a text field (not type="number") so the mouse wheel and
// arrow keys don't change it by accident, with a numeric keypad on phones.
function YearInput({ value, onChange, placeholder, ariaLabel }) {
  return (
    <input
      className="search-filter-input search-filter-year"
      inputMode="numeric"
      maxLength={4}
      placeholder={placeholder}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
    />
  );
}

function loadHistory() {
  return storage.get(HISTORY_KEY) || [];
}

function saveHistory(history) {
  storage.set(HISTORY_KEY, history);
}

export default function SearchModal({ apiKey, onSelect, onClose, offline }) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState(loadHistory);
  const [filters, setFilters] = useState(loadFilters);
  // Remembered filters are shown open, so it's clear why results are narrowed
  const [showFilters, setShowFilters] = useState(() => activeFilterCount(loadFilters()) > 0);
  const [genres, setGenres] = useState([]);
  // A search is waiting for its debounce or its results
  const [pending, setPending] = useState(false);
  const inputRef = useRef();
  // What the search uses: a year still being typed ("19") doesn't count yet
  const effective = useMemo(() => normalizeFilters(filters), [filters]);
  const filterCount = activeFilterCount(effective);
  const active = filterCount > 0;
  const filtersKey = JSON.stringify(effective);

  // Age limit: on a limited profile a result only shows once its rating is
  // known and allowed, the same as Home's rows (plain search included)
  const [ageLimit] = useState(() => getAgeLimitSetting(storage));
  const { ratingsMap } = useRatings(ageLimit == null ? NO_ITEMS : results);
  const visibleResults = useMemo(() => {
    if (ageLimit == null) return results;
    return results.filter((r) => {
      const rating = ratingsMap[ratingKey(r)];
      return rating && !isRestricted(rating.minAge, ageLimit);
    });
  }, [results, ratingsMap, ageLimit]);
  const ratingPending = ageLimit != null && results.some((r) => !ratingsMap[ratingKey(r)]);

  const setFilter = useCallback((key, value) => {
    setFilters((prev) => {
      const next = updateFilters(prev, key, value);
      if (next === prev) return prev;
      // Store only what's complete (a half-typed year would be dropped anyway)
      storage.set(FILTERS_KEY, normalizeFilters(next));
      return next;
    });
  }, []);
  const resetFilters = useCallback(() => {
    if (Object.keys(DEFAULT_FILTERS).every((key) => filters[key] === DEFAULT_FILTERS[key])) return;
    setFilters(DEFAULT_FILTERS);
    storage.set(FILTERS_KEY, DEFAULT_FILTERS);
  }, [filters]);

  // Genres for the chosen type, in the UI language (loaded once the panel opens)
  useEffect(() => {
    if (!showFilters || !apiKey || offline) return;
    const controller = new AbortController();
    fetchGenres(filters.type, apiKey, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setGenres(list);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [showFilters, filters.type, apiKey, offline]);

  useEffect(() => {
    const tid = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(tid);
  }, []);

  useEffect(() => {
    if (!query.trim() && !active) {
      setResults([]);
      setLoading(false);
      setPending(false);
      return;
    }
    // From now until results arrive, an empty list doesn't mean "no matches"
    setPending(true);
    let mounted = true;
    // Cancels this search's TMDB requests once a newer one starts
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        if (active) {
          const list = await advancedSearch(query, effective, apiKey, controller.signal);
          if (mounted) setResults(list);
        } else {
          const data = await tmdbFetch(
            `/search/multi?query=${encodeURIComponent(query)}&page=1`,
            apiKey,
            { signal: controller.signal },
          );
          if (mounted) {
            setResults(
              (data.results || [])
                .filter((r) => r.media_type !== "person")
                .slice(0, 12),
            );
          }
        }
      } catch {}
      if (mounted) {
        setLoading(false);
        setPending(false);
      }
    }, 380);
    return () => {
      mounted = false;
      clearTimeout(timer);
      controller.abort();
    };
    // filtersKey stands in for the effective filters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, apiKey, filtersKey]);

  const lang = i18n.resolvedLanguage || i18n.language || "en";
  const filterOptions = useMemo(() => ({
    type: TYPES.map((v) => ({ value: v, label: t(`search.filters.types.${v}`) })),
    category: CATEGORY_IDS.map((v) => ({
      value: v,
      label: t(`search.filters.categories.${v}`),
      disabled: !categoryFitsType(v, filters.type),
    })),
    genre: [
      { value: "", label: t("search.filters.anyGenre") },
      ...genres.map((g) => ({ value: String(g.id), label: g.name })),
      // The saved genre while the list loads (or offline), so it still shows as set
      ...(filters.genre && !genres.some((g) => String(g.id) === filters.genre)
        ? [{ value: filters.genre, label: t("search.filters.selectedGenre") }]
        : []),
    ],
    lang: [
      { value: "", label: t("search.filters.anyLanguage") },
      ...LANGUAGES.map((v) => ({ value: v, label: languageName(v, lang) }))
        .sort((a, b) => a.label.localeCompare(b.label, lang)),
    ],
    minRating: [
      { value: "", label: t("search.filters.anyRating") },
      ...MIN_RATINGS.map((v) => ({ value: v, label: `★ ${v}+` })),
    ],
    sort: SORTS.map((v) => ({ value: v, label: t(`search.filters.sorts.${v}`) })),
  }), [t, lang, genres, filters.type, filters.genre]);

  const addToHistory = useCallback((term) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setHistory((prev) => {
      const next = [trimmed, ...prev.filter((h) => h !== trimmed)].slice(
        0,
        MAX_HISTORY,
      );
      saveHistory(next);
      return next;
    });
  }, []);

  const removeFromHistory = useCallback((e, term) => {
    e.stopPropagation();
    setHistory((prev) => {
      const next = prev.filter((h) => h !== term);
      saveHistory(next);
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    saveHistory([]);
  }, []);

  const handleSelect = (r) => {
    if (onSelect(r) === false) return;
    const trimmed = query.trim();
    if (trimmed) {
      const next = [trimmed, ...history.filter((h) => h !== trimmed)].slice(
        0,
        MAX_HISTORY,
      );
      saveHistory(next);
      setHistory(next);
    }
    onClose();
  };

  const handleHistoryClick = useCallback((term) => {
    setQuery(term);
    inputRef.current?.focus();
  }, []);

  const handleKey = (e) => {
    if (e.key === "Escape") onClose();
    if (e.key === "Enter" && query.trim()) addToHistory(query);
  };

  const showHistory = !query && !active && history.length > 0;

  return (
    <div
      className="modal-overlay"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="search-box">
        <div className="search-input-wrap">
          <SearchIcon />
          <input
            ref={inputRef}
            className="search-input"
            placeholder={t("search.placeholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKey}
          />
          <button
            className={`btn btn-ghost search-filter-toggle${showFilters || active ? " search-filter-toggle--on" : ""}`}
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            aria-controls="search-filters"
            title={t("search.filters.toggle")}
          >
            <FilterIcon />
            <span className="search-filter-toggle-label">{t("search.filters.toggle")}</span>
            {active && <span className="search-filter-count">{filterCount}</span>}
          </button>
          {query ? (
            <button
              className="btn btn-ghost btn-icon"
              onClick={() => setQuery("")}
            >
              <CloseIcon />
            </button>
          ) : (
            <button className="btn btn-ghost btn-icon" onClick={onClose}>
              <CloseIcon />
            </button>
          )}
        </div>

        {showFilters && (
          <div className="search-filters" id="search-filters">
            <FilterDropdown label={t("search.filters.type")} value={filters.type}
              onChange={(v) => setFilter("type", v)} options={filterOptions.type} />
            <FilterDropdown label={t("search.filters.category")} value={filters.category}
              onChange={(v) => setFilter("category", v)} options={filterOptions.category} />
            <FilterDropdown label={t("search.filters.genre")} value={filters.genre}
              onChange={(v) => setFilter("genre", v)} options={filterOptions.genre} />
            <FilterDropdown label={t("search.filters.language")} value={filters.lang}
              onChange={(v) => setFilter("lang", v)} options={filterOptions.lang} />
            <div className="search-filter">
              <span className="search-filter-label">{t("search.filters.year")}</span>
              <div className="search-filter-years">
                <YearInput value={filters.yearFrom} onChange={(v) => setFilter("yearFrom", v)}
                  placeholder={t("search.filters.yearFrom")} ariaLabel={t("search.filters.yearFromLabel")} />
                <span className="search-filter-dash">–</span>
                <YearInput value={filters.yearTo} onChange={(v) => setFilter("yearTo", v)}
                  placeholder={t("search.filters.yearTo")} ariaLabel={t("search.filters.yearToLabel")} />
              </div>
            </div>
            <FilterDropdown label={t("search.filters.rating")} value={filters.minRating}
              onChange={(v) => setFilter("minRating", v)} options={filterOptions.minRating} />
            <FilterDropdown label={t("search.filters.sort")} value={filters.sort}
              onChange={(v) => setFilter("sort", v)} options={filterOptions.sort} />
            {active && (
              <button className="btn btn-ghost search-filter-reset" onClick={resetFilters}>
                {t("search.filters.reset")}
              </button>
            )}
          </div>
        )}

        <div className="search-results">
          {offline && (
            <div
              style={{
                padding: "12px 20px",
                background: "rgba(255,165,0,0.1)",
                borderBottom: "1px solid var(--border)",
                fontSize: 13,
                color: "#ff9800",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              🌐 {t("search.offline")}
            </div>
          )}

          {!offline && (loading || (ratingPending && visibleResults.length === 0)) && (
            <div className="loader">
              <div className="spinner" />
            </div>
          )}

          {!loading && !pending && !ratingPending && (query || active) && visibleResults.length === 0 && (
            <div className="search-empty">
              {!query
                ? t("search.filters.noMatches")
                : active
                  ? t("search.filters.noResults", { query })
                  : t("search.noResults", { query })}
            </div>
          )}

          {!loading &&
            visibleResults.map((r) => (
              <div
                key={`${r.media_type}_${r.id}`}
                className="search-result"
                onClick={() => handleSelect(r)}
              >
                <img
                  src={
                    r.poster_path
                      ? imgUrl(r.poster_path, "w92")
                      : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='58'%3E%3Crect fill='%23222' width='40' height='58'/%3E%3C/svg%3E"
                  }
                  alt=""
                />
                <div className="search-result-info">
                  <div className="search-result-title">{r.title || r.name}</div>
                  <div className="search-result-meta">
                    {(r.release_date || r.first_air_date || "").slice(0, 4)}
                    {r.vote_average ? ` · ★ ${r.vote_average.toFixed(1)}` : ""}
                  </div>
                </div>
                <span
                  className={`search-result-type ${r.media_type === "tv" ? "type-tv" : "type-movie"}`}
                >
                  {r.media_type === "tv" ? t("search.series") : t("search.movie")}
                </span>
              </div>
            ))}

          {showHistory && (
            <div className="search-history">
              <div className="search-history-header">
                <span className="search-history-label">{t("search.recent")}</span>
                <button className="search-history-clear" onClick={clearHistory}>
                  {t("search.clearAll")}
                </button>
              </div>
              {history.map((term) => (
                <div
                  key={term}
                  className="search-history-item"
                  onClick={() => handleHistoryClick(term)}
                >
                  <span className="search-history-icon">
                    <SearchIcon />
                  </span>
                  <span className="search-history-term">{term}</span>
                  <button
                    className="search-history-remove"
                    onClick={(e) => removeFromHistory(e, term)}
                    title={t("search.remove")}
                  >
                    <CloseIcon />
                  </button>
                </div>
              ))}
            </div>
          )}

          {!query && !active && history.length === 0 && (
            <div className="search-hint">
              <Trans i18nKey="search.hint" components={{ kbd: <kbd /> }} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
