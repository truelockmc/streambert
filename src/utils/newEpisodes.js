import { buildAnilistSeasons, fetchAnilistData, fetchEpisodeGroup, getTmdbLanguage, isAnimeContent, tmdbFetch } from "./api";
import { isFinished, wasStarted } from "./continueWatching";
import { EPISODE_GROUP_IDS, buildEpisodeGroupMap, findAnilistEpisode } from "./episodeMappings";

const CACHE_KEY = "streambert_newEpisodesCache";
const CACHE_TTL = 6 * 60 * 60 * 1000;
const LOOKUP_TIMEOUT = 8000;
const DAY = 24 * 60 * 60 * 1000;

const CAUGHT_UP_DAYS = 30;

// Shows the user is following: the ones in Continue Watching, the ones on
// their Watchlist, and the ones they caught up on recently (the latest
// episode they played is finished and was played in the last 30 days).
// Older watch history and the Completed list don't count.
export function recentShowIds({ continueWatching, saved, history = [], progress = {}, watched = {}, now = Date.now() }) {
  const caughtUp = [];
  const seen = new Set();
  for (const item of history) {
    if (item.media_type !== "tv" || seen.has(item.id) || item.season == null || item.episode == null) continue;
    seen.add(item.id);
    const key = `tv_${item.id}_s${item.season}e${item.episode}`;
    const finished = isFinished(key, watched, progress);
    if (finished && now - (item.watchedAt || 0) <= CAUGHT_UP_DAYS * DAY) caughtUp.push(item);
  }
  const items = [
    ...continueWatching,
    ...caughtUp,
    ...Object.values(saved).reverse(),
  ];
  const shows = new Map();
  for (const item of items) {
    if (item.media_type !== "tv") continue;
    const time = item.watchedAt || item.savedAt || 0;
    if (!shows.has(item.id) || time > shows.get(item.id)) shows.set(item.id, time);
  }
  return [...shows].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([id]) => id);
}

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY)) || {};
  } catch {
    return {};
  }
}

async function episodePosition(id, show, episode, apiKey, signal) {
  const { season_number: season, episode_number: number } = episode;
  const groupId = EPISODE_GROUP_IDS[id];
  if (groupId) {
    const group = await fetchEpisodeGroup(groupId, apiKey, { signal });
    return buildEpisodeGroupMap(group).get(`${season}_${number}`);
  }
  if (!isAnimeContent(show)) return { season, episode: number };
  if (season === 0) return null;
  const regularSeasons = (show.seasons || []).filter((entry) => entry.season_number > 0);
  if (season !== 1 || regularSeasons.length > 1) return { season, episode: number };
  const anime = await fetchAnilistData(show.name, "ANIME", id, { signal });
  const seasons = buildAnilistSeasons(anime);
  if (!seasons?.length) return { season, episode: number };
  const data = await tmdbFetch(`/tv/${id}/season/1`, apiKey, { signal });
  return findAnilistEpisode(seasons, data.episodes || [], number);
}

function seasonCounts(seasons) {
  const counts = {};
  for (const season of seasons || []) {
    if (season.season_number > 0 && season.episode_count > 0) counts[season.season_number] = season.episode_count;
  }
  return counts;
}

function daysSinceAirDate(airDate, now = new Date()) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return (today - Date.parse(airDate)) / DAY;
}

// The show's latest aired episode, whenever it aired: New Episodes keeps the
// last 14 days (filterNewEpisodes), Up next uses it to know what has aired.
async function getLatestEpisode(id, apiKey, signal) {
  const key = `v3:${getTmdbLanguage()}:${id}`;
  const cached = readCache()[key];
  if (cached?.expiresAt > Date.now()) return cached.item;
  const show = await tmdbFetch(`/tv/${id}`, apiKey, { signal });
  const episode = show.last_episode_to_air;
  let item = null;
  if (episode?.air_date && Number.isInteger(episode.season_number) && Number.isInteger(episode.episode_number)) {
    const position = await episodePosition(id, show, episode, apiKey, signal);
    // Season lengths, for moving from a season's last episode to the next
    // season's first. Only when the page numbers episodes like TMDB does
    // (not AniList seasons or episode groups, which number them their own way).
    const tmdbNumbering = position && !EPISODE_GROUP_IDS[id] &&
      position.season === episode.season_number && position.episode === episode.episode_number;
    if (position) item = {
      id, media_type: "tv", name: show.name, poster_path: show.poster_path ?? null,
      vote_average: show.vote_average ?? 0, first_air_date: show.first_air_date ?? null,
      ...position, tmdbSeason: episode.season_number, tmdbEpisode: episode.episode_number,
      episodeName: episode.name ?? null, airDate: episode.air_date,
      seasonCounts: tmdbNumbering ? seasonCounts(show.seasons) : null,
    };
  }
  if (signal.aborted) return null;
  const now = Date.now();
  const entries = Object.entries(readCache()).filter(([, value]) => value.expiresAt > now);
  const next = Object.fromEntries(entries.slice(-199));
  next[key] = { item, expiresAt: now + CACHE_TTL };
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(next)); } catch {}
  return item;
}

export async function loadLatestEpisodes(ids, apiKey, signal, onItem) {
  let index = 0;
  // Leave a slot in the shared TMDB queue for foreground requests.
  await Promise.all(Array.from({ length: Math.min(3, ids.length) }, async () => {
    while (index < ids.length && !signal.aborted) {
      const id = ids[index++];
      const lookup = new AbortController();
      const cancel = () => lookup.abort();
      signal.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(cancel, LOOKUP_TIMEOUT);
      try {
        const item = await getLatestEpisode(id, apiKey, lookup.signal);
        if (item && !lookup.signal.aborted) onItem(item);
      } catch {} finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
      }
    }
  }));
}

export function filterNewEpisodes(items, inProgress, watched, now = new Date()) {
  const continuing = new Set(inProgress.map((item) => item._pk));
  return items.flatMap((item) => {
    const daysSinceAired = daysSinceAirDate(item.airDate, now);
    const key = `tv_${item.id}_s${item.season}e${item.episode}`;
    if (!(daysSinceAired >= 0 && daysSinceAired <= 14) || watched[key] || continuing.has(key)) return [];
    return [{ ...item, daysSinceAired }];
  }).sort((a, b) => a.daysSinceAired - b.daysSinceAired || a.id - b.id);
}

// ── Up next ──────────────────────────────────────────────────────────────────
// Shows whose newest watched episode is finished, played in the last 30 days,
// with the next episode already out: that next episode, as a Continue
// Watching card. `latest` are the shows' latest aired episodes (getLatestEpisode).
const isEarlier = (a, b) => a.season < b.season || (a.season === b.season && a.episode < b.episode);

// The episode after `done`, if it has aired (up to `latest`). Crossing into the
// next season needs the season lengths; without them, only within a season.
export function episodeAfter(done, latest) {
  if (!isEarlier(done, latest)) return null;
  if (latest.season === done.season) return { season: done.season, episode: done.episode + 1 };
  const counts = latest.seasonCounts;
  if (!counts) return null;
  if (done.episode < (counts[done.season] ?? 0)) return { season: done.season, episode: done.episode + 1 };
  const nextSeason = Object.keys(counts).map(Number).sort((a, b) => a - b).find((n) => n > done.season);
  if (nextSeason == null || nextSeason > latest.season) return null;
  return { season: nextSeason, episode: 1 };
}

export function upNextEpisodes({ history = [], progress = {}, watched = {}, dismissed = {}, latest = [], now = Date.now() }) {
  const latestById = new Map(latest.map((item) => [item.id, item]));
  const seen = new Set();
  const out = [];
  for (const entry of history) {
    if (entry.media_type !== "tv" || entry.season == null || entry.episode == null || seen.has(entry.id)) continue;
    const key = `tv_${entry.id}_s${entry.season}e${entry.episode}`;
    const finished = isFinished(key, watched, progress);
    // An episode only opened (0%) doesn't say where the user is: look further back
    if (!finished && !wasStarted(progress[key])) continue;
    seen.add(entry.id);
    if (!finished) continue; // started but not finished: it's a Continue Watching card already
    if (now - (entry.watchedAt || 0) > CAUGHT_UP_DAYS * DAY) continue;
    const removedAt = dismissed[`tv_${entry.id}`];
    if (removedAt && (entry.watchedAt || 0) <= removedAt) continue;
    const show = latestById.get(entry.id);
    if (!show) continue;
    const next = episodeAfter({ season: entry.season, episode: entry.episode }, show);
    if (!next) continue;
    const nextKey = `tv_${entry.id}_s${next.season}e${next.episode}`;
    if (isFinished(nextKey, watched, progress)) continue;
    const isLatest = next.season === show.season && next.episode === show.episode;
    out.push({
      id: entry.id, media_type: "tv", name: show.name || entry.title,
      poster_path: show.poster_path ?? entry.poster_path ?? null,
      vote_average: show.vote_average, first_air_date: show.first_air_date,
      season: next.season, episode: next.episode,
      episodeName: isLatest ? show.episodeName : null,
      ...(isLatest ? { tmdbSeason: show.tmdbSeason, tmdbEpisode: show.tmdbEpisode } : {}),
      watchedAt: entry.watchedAt, upNext: true, _pk: nextKey,
    });
  }
  return out;
}
