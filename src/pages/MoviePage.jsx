import {
  useState,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  memo,
  useCallback,
  useMemo,
} from "react";
import {
  tmdbFetch,
  imgUrl,
  findSource,
  getEnabledSources,
  pickSource,
  getSourceUrl,
  sourceSupportsProgress,
  sourceSkipsResetGuard,
  sourceProgressViaFrames,
  sourceIsAsync,
  sourceSupportsAnime,
  getAnimeSourceUrl,
  fetchAnilistData,
  cleanAnilistDescription,
  isAnimeContent,
  ANIME_DEFAULT_SOURCE,
  NON_ANIME_DEFAULT_SOURCE,
  sourceInterceptsFullscreen,
  CLEAN_USER_AGENT,
  sourceUsesCleanUa,
  getNextNonAsyncSource,
} from "../utils/api";
import {
  PlayIcon,
  BookmarkIcon,
  BookmarkFillIcon,
  BackIcon,
  StarIcon,
  FilmIcon,
  DownloadIcon,
  WatchedIcon,
  TrailerIcon,
  RatingShieldIcon,
  RatingLockIcon,
  SourceIcon,
  ShieldBlockIcon,
  PopOutIcon,
  CastIcon,
} from "../components/Icons";
import DownloadModal from "../components/DownloadModal";
import { isKidsProfile } from "../utils/profile";
import TrailerModal from "../components/TrailerModal";
import BlockedStatsModal from "../components/BlockedStatsModal";
import { useBlockedStats } from "../utils/useBlockedStats";
import MediaCard from "../components/MediaCard";
import { CastStrip, DetailsPanel, MoreLikeThis } from "../components/DetailSections";
import {
  storage,
  STORAGE_KEYS,
  getFailoverSource,
  setFailoverSource,
  clearFailoverSource,
} from "../utils/storage";
import {
  fetchMovieRating,
  isRestricted,
  getAgeLimitSetting,
  getRatingCountry,
} from "../utils/ageRating";
import CastModal from "../components/CastModal";
import { useCredits } from "../utils/useCredits";
import {
  GAMEPAD_PLAYER_SCRIPT,
  GAMEPAD_EXIT_CHECK_JS,
  GAMEPAD_EXIT_RESET_JS,
  GAMEPAD_CLEANUP_JS,
} from "../utils/playerGamepadScript";
import { useSourceRules } from "../utils/useSourceRules";
import { useSourceId } from "../utils/useSourceId";
import { setPlayerGamepadActive } from "../utils/gamepadPlayerState";
import { useTvRemoteMode } from "../utils/tvRemoteMode";
import { PLAYER_BACK_EVENT } from "../utils/useKeyboardNav";
import { dismissActiveOverlay } from "../utils/gamepadSpatialNav";
import HiAnimeLoader from "../components/HiAnimeLoader";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";

import { isWebBuild } from "../utils/capabilities";
const BrowserMediaPlayer = import.meta.env.MODE === "web"
  ? lazy(() => import("../components/BrowserMediaPlayer")) : null;

export default function MoviePage({
  item,
  apiKey,
  playerSettings,
  onSave,
  isSaved,
  onHistory,
  progress,
  saveProgress,
  onBack,
  onSettings,
  onDownloadStarted,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  downloads,
  onGoToDownloads,
  onSelect,
  onAutoPlayed,
}) {
  const { t } = useTranslation();
  const [details, setDetails] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [trailerKey, setTrailerKey] = useState(null);
  const [showTrailer, setShowTrailer] = useState(false);
  const [showCast, setShowCast] = useState(false);
  const credits = useCredits("movie", item.id, apiKey);

  const [m3u8Url, setM3u8Url] = useState(null);
  const [interceptedSubs, setInterceptedSubs] = useState([]);
  const [playerSource, setPlayerSource] = useState(
    () => pickSource(storage.get(STORAGE_KEYS.PLAYER_SOURCE) || NON_ANIME_DEFAULT_SOURCE,
      (source) => Boolean(source.movieUrl))?.id ?? null,
  );

  // Accent colour + subtitle lang come from App-level state (via props),
  // so they are always fresh after Settings save without any extra storage reads.
  const playerAccentColor = playerSettings?.accentColor ?? null;
  const playerSubLang = playerSettings?.subtitleLang ?? null;
  const progressViaFrames = useMemo(
    () => sourceProgressViaFrames(playerSource),
    [playerSource],
  );
  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [dubMode, setDubMode] = useState(
    () => storage.get(STORAGE_KEYS.HIANIME_DUB_MODE) || "sub",
  );
  const [anilistData, setAnilistData] = useState(null);
  const [animeResultFor, setAnimeResultFor] = useState(null);
  const [menuPos, setMenuPos] = useState(null);
  const sourceRef = useRef(null);
  const playerWrapRef = useRef(null);
  const webviewRef = useRef(null);
  const attachSourceRules = useSourceRules(webviewRef, playerSource);
  // Always-current refs for interval callbacks, avoids stale closures without restarting the interval
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;
  const onMarkWatchedRef = useRef(onMarkWatched);
  onMarkWatchedRef.current = onMarkWatched;
  // HiAnime async URL resolution
  const [resolvedPlayerUrl, setResolvedPlayerUrl] = useState(null);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [resolveError, setResolveError] = useState(null);
  // Refs mirror the above so the resolve-effect can guard without stale closures
  const resolvingUrlRef = useRef(false);
  const resolvedPlayerUrlRef = useRef(null);
  const [collection, setCollection] = useState(null); // { name, parts }
  // Webview loading overlay
  const [webviewLoading, setWebviewLoading] = useState(false);

  // ID the selected source expects (TMDB id, or converted IMDb id)
  const srcId = useSourceId(playerSource, "movie", item.id, apiKey);
  // Re-show the loading overlay once a resolved IMDb id swaps in the real URL
  useEffect(() => {
    if (srcId.id && playing) setWebviewLoading(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcId.id]);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  // pipOpen=true: main webview shows about:blank, pop-out window has the real player
  const [pipOpen, setPipOpen] = useState(false);
  const pipUrlRef = useRef(null); // URL to restore when pop-out closes
  const pipWebContentsIdRef = useRef(null); // cached WebContents ID of the pop-out window

  // Derived: detect anime before any effects so effects can use it
  const isAnime = useMemo(
    () => isAnimeContent(item, details),
    [item.id, details],
  );

  // Direct (non-async) player URL. Anime-capable sources (Vidnest) use their
  // anime route (AniList id + episode 1 + sub/dub) when AniList data exists;
  // otherwise the regular TMDB movie route is used.
  const animeLoading = isAnime && animeResultFor !== item.id;
  const playerDirectUrl = useMemo(() => {
    if (isAnime && sourceSupportsAnime(playerSource)) {
      if (animeLoading) return null;
      const animeUrl = getAnimeSourceUrl(
        playerSource,
        anilistData?.id,
        1,
        dubMode,
      );
      if (animeUrl) return animeUrl;
    }
    return getSourceUrl(
      playerSource,
      "movie",
      srcId.id,
      null,
      null,
      {},
      playerAccentColor,
      playerSubLang,
    );
  }, [
    isAnime,
    playerSource,
    anilistData,
    animeLoading,
    dubMode,
    srcId.id,
    playerAccentColor,
    playerSubLang,
  ]);
  const noSourceAddress = !playerSource || (!sourceIsAsync(playerSource) && !playerDirectUrl && !srcId.loading && !srcId.error && !animeLoading);
  const [downloaderFolder, setDownloaderFolder] = useState(
    () => storage.get("downloaderFolder") || "",
  );

  // Blocked request stats
  const {
    sessionTotal: blockedSession,
    alltimeTotal: blockedAlltime,
    showModal: showBlockedModal,
    setShowModal: setShowBlockedModal,
    getSessionDomains: getBlockedDomains,
  } = useBlockedStats(item.id);

  // Age rating
  const [rating, setRating] = useState({ cert: null, minAge: null });
  const ageLimitSetting = useMemo(() => getAgeLimitSetting(storage), []);
  const ratingCountry = useMemo(() => getRatingCountry(storage), []);
  const restricted = isRestricted(rating.minAge, ageLimitSetting);

  const progressKey = `movie_${item.id}`;
  const pct = progress[progressKey] || 0;
  const isWatched = !!watched?.[progressKey];
  const hasProgress = pct > 0;

  // ── Derived display values (must be declared before any callbacks that use them) ──
  const d = details || item;
  const title = d.title || d.name;
  const year = (d.release_date || "").slice(0, 4);
  const mediaName = `${title}${year ? " (" + year + ")" : ""}`;

  const { watchedSecs, totalSecs, displayPct, progressLabel } = useMemo(() => {
    const watchedSecs = storage.get("dlTime_" + progressKey) || 0;
    const totalSecs = d?.runtime ? d.runtime * 60 : 0;
    const derivedPct =
      watchedSecs > 0 && totalSecs > 0
        ? Math.floor((watchedSecs / totalSecs) * 100)
        : 0;
    const displayPct = pct > 0 ? pct : derivedPct;
    const fmt = (s) => {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = Math.floor(s % 60);
      return h > 0
        ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
        : `${m}:${String(sec).padStart(2, "0")}`;
    };
    const progressLabel =
      watchedSecs > 0 && totalSecs > 0
        ? `${fmt(watchedSecs)} / ${fmt(totalSecs)}`
        : watchedSecs > 0
          ? fmt(watchedSecs)
          : displayPct > 0
            ? `${displayPct}%`
            : null;
    return { watchedSecs, totalSecs, displayPct, progressLabel };
  }, [progressKey, pct, d?.runtime]);

  // Read threshold from settings (default 20s), stable across renders
  const [watchedThreshold] = useState(
    () => storage.get("watchedThreshold") ?? 20,
  );

  // Ref to prevent double-marking
  const autoMarkedRef = useRef(false);
  // Tracks last known playback position, used to detect resolution-change resets
  const lastKnownTimeRef = useRef(0);
  // Timestamp until which we ignore reset detection (post-seekback cooldown)
  const seekBackCooldownRef = useRef(0);

  useEffect(() => {
    let mounted = true;
    tmdbFetch(`/movie/${item.id}`, apiKey)
      .then((d) => {
        if (mounted) setDetails(d);
      })
      .catch(() => {
        if (mounted) setDetails(item);
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  useEffect(() => {
    let mounted = true;
    fetchMovieRating(item.id, apiKey, ratingCountry).then((r) => {
      if (mounted) setRating({ ...r, loaded: true });
    });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, ratingCountry]);

  useEffect(() => {
    let mounted = true;
    tmdbFetch(`/movie/${item.id}/videos`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const videos = data.results || [];
        const trailer =
          videos.find((v) => v.type === "Trailer" && v.site === "YouTube") ||
          videos.find((v) => v.site === "YouTube");
        if (trailer) setTrailerKey(trailer.key);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  // Fetch movie collection (sequels/prequels)
  useEffect(() => {
    setCollection(null);
    if (!details?.belongs_to_collection?.id) return;
    let mounted = true;
    tmdbFetch(`/collection/${details.belongs_to_collection.id}`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const parts = (data.parts || [])
          .map((p) => ({ ...p, media_type: "movie" }))
          .sort((a, b) =>
            (a.release_date || "").localeCompare(b.release_date || ""),
          );
        if (parts.length > 1) {
          setCollection({ name: data.name, parts });
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [details?.belongs_to_collection?.id, apiKey]);

  // Reset m3u8 URL, subtitle URL and source menu whenever the movie or source changes
  useEffect(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    setShowSourceMenu(false);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setWebviewLoading(true); // instantly blank the player on every source/item switch
  }, [item.id, playerSource, dubMode]);

  // Fetch AniList data for the current title.
  useEffect(() => {
    let mounted = true;
    setAnilistData(null);
    if (isAnime) {
      fetchAnilistData(item.title || item.name, "ANIME", item.id).then(
        (data) => {
          if (mounted) setAnilistData(data);
        },
      ).catch(() => {}).finally(() => { if (mounted) setAnimeResultFor(item.id); });
    }
    return () => {
      mounted = false;
    };
  }, [item.id, isAnime]);

  const sourceCanPlay = (source) => Boolean(source.movieUrl || (isAnime && (source.resolver || source.animeUrl)));
  useEffect(() => {
    if (isWebBuild()) return;
    const preferred = storage.get(STORAGE_KEYS.PLAYER_SOURCE);
    const defaultId = isAnime ? ANIME_DEFAULT_SOURCE : NON_ANIME_DEFAULT_SOURCE;
    const animeChoices = (source) => Boolean(source.resolver || source.animeUrl);
    const next = (isAnime && pickSource(preferred || defaultId, animeChoices)) ||
      pickSource(preferred || defaultId, sourceCanPlay);
    setPlayerSource(next?.id ?? null);
  }, [item.id, isAnime]);

  // Resolve HiAnime movie URL via main-process IPC (scraping, no CORS)
  useEffect(() => {
    if (!playing || isWebBuild()) return;
    const epKey = `movie_${item.id}_${dubMode}`;

    // Auto-failover: if a previous attempt taught us HiAnime doesn't have
    // this title, skip straight to the cached fallback source.
    if (sourceIsAsync(playerSource)) {
      const cached = getFailoverSource(epKey);
      if (cached && cached !== playerSource && getEnabledSources().some((source) => source.id === cached && sourceCanPlay(source))) {
        setM3u8Url(null);
        setInterceptedSubs([]);
        resolvedPlayerUrlRef.current = null;
        setResolvedPlayerUrl(null);
        resolvingUrlRef.current = false;
        setResolvingUrl(false);
        setResolveError(null);
        setPlayerSource(cached);
        return;
      }
    }

    if (!sourceIsAsync(playerSource)) return;
    // Use refs as guards
    if (resolvedPlayerUrlRef.current || resolvingUrlRef.current) return;
    resolvingUrlRef.current = true;
    setResolvingUrl(true);
    setResolveError(null);
    const startTime = storage.get("dlTime_" + progressKey) || 0;
    let mounted = true;
    window.electron
      .resolveHiAnime({
        title,
        seasonNumber: 1,
        episodeNumber: 1,
        isMovie: true,
        translationType: dubMode,
      })
      .then((res) => {
        if (!mounted) return;
        if (res?.ok && res.url) {
          clearFailoverSource(epKey);
          if (res.isDirectMp4 !== undefined) {
            window.electron
              .setPlayerVideo({
                url: res.url,
                referer: res.referer || "https://hianime.at/",
                subtitle: res.subtitle || null,
                startTime,
              })
              .then((r) => {
                if (!mounted) return;
                resolvedPlayerUrlRef.current = r.playerUrl;
                setResolvedPlayerUrl(r.playerUrl);
                setM3u8Url(res.url);
              })
              .catch(() => {
                if (mounted) setResolveError(i18n.t("movie.localPlayerFailed"));
              });
          } else {
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
          }
        } else {
          // HiAnime doesn't have this title → switch to the next source
          // automatically and remember the choice for next time.
          const next = getNextNonAsyncSource(playerSource, sourceCanPlay);
          if (next) {
            setFailoverSource(epKey, next);
            setM3u8Url(null);
            setInterceptedSubs([]);
            resolvedPlayerUrlRef.current = null;
            setResolvedPlayerUrl(null);
            setResolveError(null);
            setPlayerSource(next);
          } else {
            setResolveError(res?.error || i18n.t("movie.notFoundOnHiAnime"));
          }
        }
      })
      .catch((e) => {
        if (mounted) setResolveError(e.message || i18n.t("movie.genericError"));
      })
      .finally(() => {
        if (mounted) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [playing, playerSource, dubMode]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onM3u8Found((url) => {
      setM3u8Url((prev) => (prev !== url ? url : prev));
    });
    return () => window.electron.offM3u8Found(handler);
  }, []);

  // Close source dropdown on scroll or click-outside
  useEffect(() => {
    if (!showSourceMenu) return;
    const close = () => setShowSourceMenu(false);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    const handleClick = (e) => {
      if (
        sourceRef.current?.contains(e.target) ||
        e.target.closest(".source-dropdown")
      )
        return;
      close();
    };
    document.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      document.removeEventListener("mousedown", handleClick);
    };
  }, [showSourceMenu]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onSubtitleFound(({ url, lang }) => {
      // Only keep VTT, deduplicate per language (latest wins)
      if (!url || !url.toLowerCase().includes(".vtt")) return;
      setInterceptedSubs((prev) => {
        const filtered = prev.filter((s) => s.lang !== lang);
        return [...filtered, { url, lang: lang || "unknown" }];
      });
    });
    return () => window.electron.offSubtitleFound(handler);
  }, []);

  // Reset auto-mark guard when a new movie loads or playback starts again.
  // Not when the watched state changes: unwatching during playback near the
  // end would otherwise be marked watched again straight away.
  useEffect(() => {
    autoMarkedRef.current = false;
    lastKnownTimeRef.current = 0;
    seekBackCooldownRef.current = 0;
  }, [item.id, playing]);

  // Show loader instantly when play starts
  useEffect(() => {
    if (playing) setWebviewLoading(true);
  }, [playing]);

  // ── Webview memory cleanup ────────────────────────────────────────────────
  // useLayoutEffect fires synchronously BEFORE React mutates the DOM, so the
  // webview is still attached when we navigate it to about:blank.
  // This lets Chromium unload.
  useLayoutEffect(() => {
    if (playing) return;
    const wv = webviewRef.current;
    if (wv) {
      try {
        wv.src = "about:blank";
      } catch {}
    }
  }, [playing]);

  // On unmount: signal main process to destroy the player WebContents and flush session cache.
  useEffect(() => {
    return () => {
      window.electron?.playerStopped?.();
    };
  }, []);

  // ── Controller support: play/pause, seek, volume, fullscreen ─────────────
  // Only active while the "controller support" setting is on.
  const [gamepadEnabled, setGamepadEnabled] = useState(
    () => storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false, // default on
  );
  useEffect(() => {
    const handler = () =>
      setGamepadEnabled(storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false);
    window.addEventListener("streambert:gamepad-settings-changed", handler);
    return () =>
      window.removeEventListener(
        "streambert:gamepad-settings-changed",
        handler,
      );
  }, []);

  const tvRemote = useTvRemoteMode();
  useEffect(() => {
    setPlayerGamepadActive((gamepadEnabled || tvRemote) && playing);
    return () => setPlayerGamepadActive(false);
  }, [playing, gamepadEnabled, tvRemote]);

  // TV remote mode: main handles player keys; it asks us to leave on Back.
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing || !tvRemote) return;
    const focus = () => wv.focus();
    wv.addEventListener("dom-ready", focus);
    focus();
    // An open dialog closes first; otherwise leave the player
    const stop = () => {
      if (!dismissActiveOverlay()) setPlaying(false);
    };
    const h = window.electron?.onPlayerRemoteBack?.(stop);
    window.addEventListener(PLAYER_BACK_EVENT, stop);
    return () => {
      wv.removeEventListener("dom-ready", focus);
      window.removeEventListener(PLAYER_BACK_EVENT, stop);
      if (h) window.electron.offPlayerRemoteBack(h);
    };
  }, [playing, tvRemote, playerSource]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing || !gamepadEnabled) return;

    const inject = () => {
      wv.executeJavaScript(GAMEPAD_PLAYER_SCRIPT).catch(() => {});
    };
    wv.addEventListener("dom-ready", inject);
    try {
      inject();
    } catch {}

    // Poll for a B-button "leave the player" request from the guest script.
    const exitPoll = setInterval(async () => {
      try {
        const requested = await wv.executeJavaScript(GAMEPAD_EXIT_CHECK_JS);
        if (requested) {
          wv.executeJavaScript(GAMEPAD_EXIT_RESET_JS).catch(() => {});
          setPlaying(false);
        }
      } catch {}
    }, 250);

    return () => {
      wv.removeEventListener("dom-ready", inject);
      clearInterval(exitPoll);
      try {
        wv.executeJavaScript(GAMEPAD_CLEANUP_JS);
      } catch {}
    };
    // playerSource: the webview is remounted when the UA mode changes
  }, [playing, gamepadEnabled, playerSource]);

  // Attach webview load events so we know when the new source has painted
  useEffect(() => {
    if (!playing) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const done = () => setWebviewLoading(false);
    wv.addEventListener("did-finish-load", done);
    wv.addEventListener("did-fail-load", done);
    return () => {
      wv.removeEventListener("did-finish-load", done);
      wv.removeEventListener("did-fail-load", done);
    };
  }, [playing, playerSource, item.id]);

  // ── Auto-track progress + auto-watched every 5s ──────────────────────────
  useEffect(() => {
    if (!playing || !sourceSupportsProgress(playerSource)) return;
    let interval = null;
    const timer = setTimeout(() => {
      interval = setInterval(async () => {
        try {
          const wv = webviewRef.current;
          if (!wv) return;
          let result;
          // When the pop-out window is open the main webview shows about:blank
          // -> query the pip window's webContents directly.
          if (
            pipWebContentsIdRef.current != null &&
            window.electron?.queryVideoProgress
          ) {
            result = await window.electron.queryVideoProgress(
              pipWebContentsIdRef.current,
            );
          } else if (progressViaFrames && window.electron?.queryVideoProgress) {
            result = await window.electron.queryVideoProgress(
              wv.getWebContentsId(),
            );
          } else {
            result = await wv.executeJavaScript(`
              (() => {
                const v = document.querySelector('video')
                if (!v || !v.duration || v.duration === Infinity || v.paused) return null
                // Re-attach seek tracker if video element was recreated (e.g. quality change)
                if (!v._seekTracked) {
                  v._seekTracked = true
                  v.addEventListener('seeked', () => {
                    v._lastUserSeek = Date.now()
                    v._lastUserSeekTo = v.currentTime
                  })
                }
                return {
                  currentTime: v.currentTime,
                  duration: v.duration,
                  recentUserSeek: v._lastUserSeek ? (Date.now() - v._lastUserSeek < 6000) : false,
                  lastUserSeekTo: v._lastUserSeekTo ?? null,
                }
              })()
            `);
          }
          if (result && result.duration > 0) {
            const ct = result.currentTime;

            // ── Resolution-change reset detection ──────────────────────────
            // Videasy resets to 0 on quality change. We only seek back if:
            // - ct is near zero (≤5s)
            // - we were well into the video (>30s)
            // - the user did NOT manually seek in the last 6s
            const now = Date.now();
            if (
              !sourceSkipsResetGuard(playerSource) &&
              lastKnownTimeRef.current > 30 &&
              ct <= 5 &&
              !result.recentUserSeek
            ) {
              if (now > seekBackCooldownRef.current) {
                // First reset: seek back and start cooldown
                const seekTo = lastKnownTimeRef.current;
                seekBackCooldownRef.current = now + 8000;
                try {
                  await wv.executeJavaScript(`
                    (() => {
                      const v = document.querySelector('video')
                      if (v) v.currentTime = ${seekTo}
                    })()
                  `);
                } catch {}
              }
              // In both cases (first reset or cooldown): skip progress save with wrong position
              return;
            }

            // If user seeked, update ref to their chosen position immediately
            if (result.recentUserSeek && result.lastUserSeekTo !== null) {
              lastKnownTimeRef.current = result.lastUserSeekTo;
            } else {
              lastKnownTimeRef.current = ct;
            }
            const p = Math.floor((ct / result.duration) * 100);
            saveProgressRef.current(progressKey, Math.min(p, 100));
            // Also persist actual seconds so DownloadsPage can show resume position
            storage.set("dlTime_" + progressKey, Math.floor(ct));

            // Auto-mark watched when remaining time ≤ threshold
            const remaining = result.duration - ct;
            if (
              !autoMarkedRef.current &&
              remaining <= watchedThreshold &&
              remaining >= 0
            ) {
              autoMarkedRef.current = true;
              onMarkWatchedRef.current?.(progressKey);
            }
          }
        } catch {}
      }, 5000);
    }, 3000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [playing, progressKey, watchedThreshold, playerSource, progressViaFrames]);

  // Continue Watching autoplay runs at most once, and never after the user
  // has started playback themselves.
  const autoPlayedRef = useRef(false);
  const consumeAutoPlay = useCallback(() => {
    if (autoPlayedRef.current) return;
    autoPlayedRef.current = true;
    if (item.autoPlay) onAutoPlayed?.();
  }, [item.autoPlay, onAutoPlayed]);

  const handlePlay = useCallback(() => {
    consumeAutoPlay();
    setM3u8Url(null);
    setInterceptedSubs([]);
    setPlaying(true);
    onHistory({ ...d, media_type: "movie" });
  }, [d, onHistory, consumeAutoPlay]);

  // Intercept fullscreen requests from embedded players (vidsrc / 2embed use
  // the native Fullscreen API which would otherwise fullscreen the entire app).
  // Videasy and HiAnime handle fullscreen internally via CSS, skip those.
  useEffect(() => {
    if (!playing) return;
    if (!sourceInterceptsFullscreen(playerSource)) return;
    const enterH = window.electron?.onWebviewEnterFullscreen?.(() => {
      setPlayerFullscreen(true);
      document.documentElement.setAttribute("data-player-fullscreen", "1");
    });
    const leaveH = window.electron?.onWebviewLeaveFullscreen?.(() => {
      setPlayerFullscreen(false);
      document.documentElement.removeAttribute("data-player-fullscreen");
      if (document.fullscreenElement) document.exitFullscreen?.();
    });
    return () => {
      if (enterH) window.electron?.offWebviewEnterFullscreen?.(enterH);
      if (leaveH) window.electron?.offWebviewLeaveFullscreen?.(leaveH);
      document.documentElement.removeAttribute("data-player-fullscreen");
    };
  }, [playing, playerSource]);

  // ── PiP pop-out: navigate main webview away so only one stream is active ──
  useEffect(() => {
    if (!playing) return;
    const openH = window.electron?.onPipOpened?.(async () => {
      setPipOpen(true);
      pipWebContentsIdRef.current =
        (await window.electron.getPipWebContentsId?.()) ?? null;
    });
    const closeH = window.electron?.onPipClosed?.(() => {
      pipUrlRef.current = null;
      pipWebContentsIdRef.current = null;
      setPipOpen(false);
    });
    return () => {
      if (openH) window.electron?.offPipOpened?.(openH);
      if (closeH) window.electron?.offPipClosed?.(closeH);
    };
  }, [playing]);

  const handleSetDownloaderFolder = useCallback((folder) => {
    setDownloaderFolder(folder);
    storage.set("downloaderFolder", folder);
  }, []);

  // Prefer AniList metadata for anime when available
  const displayOverview =
    isAnime && anilistData?.description
      ? cleanAnilistDescription(anilistData.description)
      : d.overview;
  const displayScore =
    isAnime && anilistData?.averageScore
      ? (anilistData.averageScore / 10).toFixed(1)
      : d.vote_average > 0
        ? d.vote_average.toFixed(1)
        : null;
  const displayGenres =
    isAnime && anilistData?.genres?.length
      ? anilistData.genres.map((g, i) => ({ id: i, name: g }))
      : d.genres || [];

  // Unreleased detection
  const isUnreleased = useMemo(() => {
    if (!d.release_date) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return new Date(d.release_date) > today;
  }, [d.release_date]);

  // Opened from Continue Watching: start playing once the details and the
  // age rating are known.
  useEffect(() => {
    if (!item.autoPlay || autoPlayedRef.current || !details) return;
    if (ageLimitSetting != null && !rating.loaded) return;
    if (restricted || isUnreleased) return consumeAutoPlay();
    handlePlay();
  }, [item.autoPlay, details, ageLimitSetting, rating.loaded, restricted, isUnreleased,
    handlePlay, consumeAutoPlay]);

  // Check if this movie is already downloaded or currently downloading
  const movieDownload = (downloads || []).find(
    (dl) =>
      dl.mediaType === "movie" &&
      (dl.tmdbId === item.id || dl.mediaId === item.id) &&
      (dl.status === "completed" ||
        dl.status === "local" ||
        dl.status === "downloading"),
  );

  return (
    <div className="fade-in">
      <div className="detail-hero">
        <div
          className="detail-bg"
          style={{
            backgroundImage: `url(${imgUrl(d.backdrop_path, "w1280")})`,
          }}
        />
        <div className="detail-gradient" />
        <div className="detail-content">
          <div className="detail-poster" style={{ position: "relative" }}>
            {d.poster_path ? (
              <img src={imgUrl(d.poster_path)} alt={title} loading="lazy" />
            ) : (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--text3)",
                }}
              >
                <FilmIcon />
              </div>
            )}
            {isWatched && (
              <div className="detail-watched-badge">
                <WatchedIcon size={36} />
              </div>
            )}
          </div>
          <div className="detail-info">
            <div className="detail-type">{t("common.movie")}</div>
            <div className="detail-title">{title}</div>
            <div className="genres">
              {displayGenres.map((g) => (
                <span key={g.id} className="genre-tag">
                  {g.name}
                </span>
              ))}
            </div>
            <div className="detail-meta">
              {displayScore && (
                <span className="detail-rating">
                  <StarIcon /> {displayScore}
                </span>
              )}
              {year && <span>{year}</span>}
              {d.runtime && <span>{t("movie.runtimeMin", { runtime: d.runtime })}</span>}
              {d.original_language && (
                <span>{d.original_language?.toUpperCase()}</span>
              )}
            </div>
            {rating.cert && (
              <div
                className={`age-rating-pill${restricted ? " age-rating-pill--restricted" : ""}`}
              >
                {restricted ? (
                  <RatingLockIcon size={13} />
                ) : (
                  <RatingShieldIcon size={13} />
                )}
                <span className="age-rating-pill-cert">{rating.cert}</span>
                {restricted && (
                  <span className="age-rating-pill-label">
                    {t("movie.inappropriateAge")}
                  </span>
                )}
              </div>
            )}
            <p className="detail-overview">{displayOverview}</p>
            {!isWatched && displayPct > 0 && (
              <div className="progress-bar-row" style={{ marginBottom: 12 }}>
                <div className="progress-bar-outer">
                  <div
                    className="progress-bar-fill"
                    style={{ width: `${Math.min(displayPct, 100)}%` }}
                  />
                </div>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {progressLabel}
                </span>
              </div>
            )}
            <div className="detail-actions">
              {isUnreleased ? (
                <button
                  className="btn btn-primary btn-restricted"
                  disabled
                  title={t("movie.notReleasedYet")}
                >
                  {t("movie.unreleased")}
                </button>
              ) : restricted ? (
                <button
                  className="btn btn-primary btn-restricted"
                  disabled
                  title={t("movie.restrictedTitle")}
                >
                  {t("movie.restricted")}
                </button>
              ) : (
                <button className="btn btn-primary" onClick={handlePlay}>
                  <PlayIcon /> {playing ? t("movie.restart") : t("movie.play")}
                </button>
              )}
              {trailerKey &&
                (restricted ? (
                  <button
                    className="btn btn-secondary btn-restricted"
                    disabled
                    title={t("movie.restrictedTitle")}
                  >
                    {t("movie.trailerRestricted")}
                  </button>
                ) : (
                  <button
                    className="btn btn-secondary"
                    onClick={() => setShowTrailer(true)}
                  >
                    <TrailerIcon /> {t("movie.trailer")}
                  </button>
                ))}
              <button
                className="btn btn-secondary"
                onClick={() => setShowCast(true)}
              >
                <CastIcon /> {t("movie.cast")}
              </button>
              <button className="btn btn-secondary" onClick={onSave}>
                {isSaved ? <BookmarkFillIcon /> : <BookmarkIcon />}
                {isSaved ? t("movie.saved") : t("movie.save")}
              </button>
              {!isUnreleased &&
                (isWatched ? (
                  <button
                    className="btn btn-ghost watched-btn"
                    onClick={() => onMarkUnwatched?.(progressKey)}
                  >
                    <WatchedIcon size={16} /> {t("movie.watched")}
                  </button>
                ) : (
                  <>
                    <button
                      className="btn btn-ghost"
                      onClick={() => onMarkWatched?.(progressKey)}
                    >
                      {t("movie.markWatched")}
                    </button>
                    {hasProgress && (
                      <button
                        className="btn btn-ghost"
                        style={{ fontSize: 13 }}
                        onClick={() => {
                          saveProgress(progressKey, 0);
                          storage.set("dlTime_" + progressKey, null);
                        }}
                      >
                        {t("movie.notStarted")}
                      </button>
                    )}
                  </>
                ))}
              <button className="btn btn-ghost" onClick={onBack}>
                <BackIcon /> {t("movie.back")}
              </button>
            </div>
          </div>
        </div>
      </div>

      {isWebBuild() && playing && !restricted && !isUnreleased && (
        <Suspense fallback={null}><BrowserMediaPlayer key={progressKey} itemId={item.id} title={title} mediaType="movie"
          anime={isAnime} apiKey={apiKey} anilistId={anilistData?.id} animeLoading={animeLoading} dubMode={dubMode} accent={playerAccentColor} progressKey={progressKey}
          saveProgress={saveProgress} markWatched={onMarkWatched} watchedThreshold={watchedThreshold}
          onClose={() => setPlaying(false)} onResolved={setM3u8Url} onSubtitles={setInterceptedSubs}
          onDubModeChange={(mode) => { setDubMode(mode); storage.set(STORAGE_KEYS.HIANIME_DUB_MODE, mode); }}
          onDownload={isKidsProfile() ? undefined : () => movieDownload ? onGoToDownloads?.(movieDownload.id) : setShowDownload(true)} /></Suspense>
      )}
      {!isWebBuild() && playing && !restricted && !isUnreleased && (
        <div className="section">
          <div
            className={`player-wrap${playerFullscreen ? " player-wrap--fullscreen" : ""}`}
            ref={playerWrapRef}
          >
            {/* Universal source-loading overlay, shown instantly on every source/item switch */}
            {noSourceAddress && <p className="player-no-source" role="alert">{t("player.noSource")}</p>}
            {!noSourceAddress && webviewLoading && !resolveError && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.92)",
                  gap: 14,
                  borderRadius: "inherit",
                }}
              >
                {sourceIsAsync(playerSource) ? (
                  <HiAnimeLoader
                    what="movie"
                    playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                  />
                ) : (
                  <>
                    <div className="spinner" />
                    <span style={{ fontSize: 14, color: "var(--text2)" }}>
                      {t("movie.loadingSource", {
                        source:
                          findSource(playerSource)
                            ?.label ?? t("movie.sourceLower"),
                      })}
                    </span>
                  </>
                )}
              </div>
            )}
            {/* HiAnime: error if lookup failed */}
            {sourceIsAsync(playerSource) && resolveError && !resolvingUrl && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.85)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  {t("movie.notFoundOnHiAnime")}
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {resolveError}
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {t("movie.tryDifferentSourceOrDub")}
                </span>
              </div>
            )}
            {/* ID conversion failed (sources that need an IMDb / Kinopoisk ID) */}
            {srcId.error && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 11,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.85)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  {t("movie.couldNotResolveId", { idLabel: srcId.idLabel })}
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {t("movie.idErrorTryDifferent", { error: srcId.error })}
                </span>
              </div>
            )}
            {/* Pop-out active: main stream is paused, pop-out has the real player */}
            {pipOpen && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 20,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.92)",
                  gap: 16,
                  borderRadius: "inherit",
                }}
              >
                <PopOutIcon size={36} />
                <span
                  style={{
                    fontSize: 15,
                    color: "var(--text1)",
                    fontWeight: 600,
                  }}
                >
                  {t("movie.playingInPopout")}
                </span>
                <span
                  style={{
                    fontSize: 12,
                    color: "var(--text2)",
                    textAlign: "center",
                    maxWidth: 260,
                  }}
                >
                  {t("movie.popoutReloadHint")}
                </span>
                <button
                  className="player-overlay-btn"
                  onClick={() => window.electron?.closePipWindow?.()}
                  style={{ marginTop: 4 }}
                >
                  {t("movie.closePopoutReturn")}
                </button>
              </div>
            )}
            <webview
              ref={attachSourceRules}
              // A fresh guest per UA mode: loadURL's userAgent override sticks
              // to the WebContents, so it can't be unset on a reused webview.
              key={sourceUsesCleanUa(playerSource) ? "ua-clean" : "ua-default"}
              useragent={
                sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : undefined
              }
              src={
                pipOpen
                  ? "about:blank"
                  : sourceIsAsync(playerSource)
                    ? resolvedPlayerUrl || "about:blank"
                    : playerDirectUrl || "about:blank"
              }
              partition="persist:player"
              allowpopups="false"
              sandbox="allow-scripts allow-same-origin allow-forms"
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                border: "none",
                visibility:
                  webviewLoading ||
                  (sourceIsAsync(playerSource) && !resolvedPlayerUrl)
                    ? "hidden"
                    : "visible",
              }}
            />
            {/* Left-side overlay button group, flex row, no fixed px offsets */}
            <div className="player-overlay-group">
              <button
                ref={sourceRef}
                className="player-overlay-btn"
                onClick={() => {
                  const rect = sourceRef.current?.getBoundingClientRect();
                  if (rect)
                    setMenuPos({ top: rect.bottom + 6, left: rect.left });
                  setShowSourceMenu((v) => !v);
                }}
                title={t("movie.changeSource")}
              >
                <SourceIcon />
                {findSource(playerSource)?.label ??
                  t("movie.source")}
              </button>
              {/* Sub/Dub toggle: HiAnime, and anime-capable sources (Vidnest) on anime titles */}
              {(sourceIsAsync(playerSource) ||
                (isAnime && sourceSupportsAnime(playerSource))) && (
                <button
                  className="player-overlay-btn"
                  onClick={() => {
                    const next = dubMode === "sub" ? "dub" : "sub";
                    setDubMode(next);
                    storage.set(STORAGE_KEYS.HIANIME_DUB_MODE, next);
                    setM3u8Url(null);
                    setInterceptedSubs([]);
                    resolvedPlayerUrlRef.current = null;
                    setResolvedPlayerUrl(null);
                    resolvingUrlRef.current = false;
                    setResolvingUrl(false);
                    setResolveError(null);
                  }}
                  title={t("movie.toggleSubDub")}
                >
                  {dubMode === "sub" ? t("movie.sub") : t("movie.dub")}
                </button>
              )}
              {/* Blocked ads & trackers button */}
              <button
                className="player-overlay-btn"
                onClick={() => {
                  setShowSourceMenu(false);
                  setShowBlockedModal(true);
                }}
                title={t("movie.blockedAdsTrackers")}
              >
                <ShieldBlockIcon />
                {blockedSession > 0 && (
                  <span className="player-blocked-badge">{blockedSession}</span>
                )}
              </button>
              {/* Pop-out button*/}
              <button
                className="player-overlay-btn"
                onClick={() => {
                  if (pipOpen) {
                    window.electron?.closePipWindow?.();
                    return;
                  }
                  const url = sourceIsAsync(playerSource)
                    ? resolvedPlayerUrl
                    : playerDirectUrl;
                  if (!url) return;
                  pipUrlRef.current = url;
                  window.electron?.openPipWindow?.(
                    url,
                    item.title,
                    sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : null,
                    findSource(playerSource),
                  );
                }}
                title={pipOpen ? t("movie.closePopout") : t("movie.popOutPlayer")}
                disabled={
                  !pipOpen &&
                  (webviewLoading ||
                    !!(sourceIsAsync(playerSource) && !resolvedPlayerUrl))
                }
                style={pipOpen ? { color: "var(--red)" } : undefined}
              >
                <PopOutIcon />
              </button>
            </div>
            {showSourceMenu && menuPos && (
              <div
                className="source-dropdown source-dropdown--fixed"
                style={{ top: menuPos.top, left: menuPos.left }}
                onClick={(e) => e.stopPropagation()}
              >
                {getEnabledSources().filter(sourceCanPlay).map((src) => (
                  <button
                    key={src.id}
                    className={
                      "source-dropdown__item" +
                      (playerSource === src.id
                        ? " source-dropdown__item--active"
                        : "")
                    }
                    onClick={() => {
                      if (src.id === playerSource) return;
                      setShowSourceMenu(false);
                      // Manual selection wins over auto-failover
                      clearFailoverSource(`movie_${item.id}_${dubMode}`);
                      setPlayerSource(src.id);
                      storage.set(STORAGE_KEYS.PLAYER_SOURCE, src.id);
                      setM3u8Url(null);
                      setInterceptedSubs([]);
                      resolvedPlayerUrlRef.current = null;
                      setResolvedPlayerUrl(null);
                      resolvingUrlRef.current = false;
                      setResolvingUrl(false);
                      setResolveError(null);
                    }}
                  >
                    <span>{src.label}</span>
                    {src.tag && (
                      <span className="source-dropdown__tag">{src.tag}</span>
                    )}
                    {src.note && (
                      <span className="source-dropdown__note">{src.note}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
            <button
              className="player-overlay-btn"
              onClick={() =>
                movieDownload
                  ? onGoToDownloads?.(movieDownload.id)
                  : (setShowSourceMenu(false), setShowDownload(true))
              }
              title={
                movieDownload
                  ? movieDownload.status === "downloading"
                    ? t("movie.downloadingViewInDownloads")
                    : t("movie.alreadyDownloadedViewInDownloads")
                  : t("movie.download")
              }
            >
              {movieDownload ? (
                <span
                  className="player-downloaded-icon"
                  style={{
                    color:
                      movieDownload.status === "downloading"
                        ? "var(--red)"
                        : "#4caf50",
                  }}
                >
                  {movieDownload.status === "downloading" ? "↓" : "✓"}
                </span>
              ) : (
                <DownloadIcon />
              )}
              {!movieDownload && m3u8Url && (
                <span className="player-overlay-dot" />
              )}
              {!sourceSupportsProgress(playerSource) && (
                <span
                  className="player-no-progress-hint"
                  title={t("movie.noProgressTrackingTitle")}
                >
                  {t("movie.noTracking")}
                </span>
              )}
            </button>
          </div>

          {displayPct > 0 && (
            <div className="progress-bar-row">
              <div className="progress-bar-outer">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${Math.min(displayPct, 100)}%` }}
                />
              </div>
              <span style={{ fontSize: 12, color: "var(--text3)" }}>
                {progressLabel}
              </span>
            </div>
          )}
          <div className="progress-mark-row">
            <span
              style={{ fontSize: 12, color: "var(--text3)", marginRight: 4 }}
            >
              {t("movie.markProgress")}
            </span>
            {[25, 50, 75, 100].map((p) => (
              <button
                key={p}
                className="btn btn-ghost"
                style={{ padding: "5px 14px", fontSize: 12 }}
                onClick={() => saveProgress(progressKey, p)}
              >
                {p}%
              </button>
            ))}
          </div>
        </div>
      )}

      <CastStrip cast={credits.cast} onShowAll={() => setShowCast(true)} />

      {collection && onSelect && (
        <div className="section">
          <div className="section-title">{collection.name}</div>
          <div className="scroll-row">
            {collection.parts.map((part) => {
              const pk = `movie_${part.id}`;
              const isCurrent = part.id === item.id;
              return (
                <CollectionCard
                  key={part.id}
                  part={part}
                  pk={pk}
                  isCurrent={isCurrent}
                  onSelect={onSelect}
                  progress={progress[pk] || 0}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                />
              );
            })}
          </div>
        </div>
      )}

      <MoreLikeThis type="movie" id={item.id} apiKey={apiKey} onSelect={onSelect} progress={progress}
        watched={watched} onMarkWatched={onMarkWatched} onMarkUnwatched={onMarkUnwatched} />
      <DetailsPanel type="movie" details={details} crew={credits.crew} />

      {showTrailer && trailerKey && (
        <TrailerModal
          trailerKey={trailerKey}
          title={title}
          onClose={() => setShowTrailer(false)}
        />
      )}

      {showCast && (
        <CastModal
          cast={credits.cast}
          crew={credits.crew}
          title={title}
          onClose={() => setShowCast(false)}
        />
      )}

      {showBlockedModal && (
        <BlockedStatsModal
          sessionDomains={getBlockedDomains()}
          sessionTotal={blockedSession}
          alltimeTotal={blockedAlltime}
          onClose={() => setShowBlockedModal(false)}
        />
      )}

      {showDownload && !isKidsProfile() && (
        <DownloadModal
          onClose={() => setShowDownload(false)}
          m3u8Url={m3u8Url}
          subtitles={interceptedSubs}
          mediaName={mediaName}
          downloaderFolder={downloaderFolder}
          setDownloaderFolder={handleSetDownloaderFolder}
          onOpenSettings={onSettings}
          onDownloadStarted={onDownloadStarted}
          mediaId={item.id}
          mediaType="movie"
          posterPath={d.poster_path}
          tmdbId={item.id}
        />
      )}
    </div>
  );
}

// ── CollectionCard ─────────────────────────────────────────────────────────
// Isolated memo'd wrapper so the onClick for each collection part is stable
// and doesn't cause MediaCard to re-render on every progress tick.
const CollectionCard = memo(function CollectionCard({
  part,
  isCurrent,
  onSelect,
  progress,
  watched,
  onMarkWatched,
  onMarkUnwatched,
}) {
  const handleClick = useCallback(() => onSelect(part), [onSelect, part]);
  return (
    <div
      style={{
        opacity: isCurrent ? 0.5 : 1,
        pointerEvents: isCurrent ? "none" : "auto",
      }}
    >
      <MediaCard
        item={part}
        onClick={handleClick}
        progress={progress}
        watched={watched}
        onMarkWatched={onMarkWatched}
        onMarkUnwatched={onMarkUnwatched}
      />
    </div>
  );
});
