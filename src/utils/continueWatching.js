// Progress at or above this percentage counts as finished.
export const FINISHED_PERCENT = 90;

// Whether a title/episode counts as finished: marked watched, or played to
// the end. `watched[key] === false` is an explicit "unwatched" set by the
// user, which progress alone can't override (a player still running near
// the end keeps saving 95%).
export function isFinished(key, watched, progress) {
  const mark = watched?.[key];
  if (mark === true) return true;
  return mark !== false && (progress?.[key] ?? 0) >= FINISHED_PERCENT;
}

// The watched map plus everything played to the end, for showing what has
// been finished. Explicit "unwatched" marks (false) are left out. Returns
// `previous` when the result has the same keys, so memoized consumers don't
// re-render on every progress save.
export function withFinishedProgress(watched, progress, previous = null) {
  const out = {};
  for (const [key, mark] of Object.entries(watched || {})) if (mark === true) out[key] = true;
  for (const [key, pct] of Object.entries(progress || {})) {
    if (pct >= FINISHED_PERCENT && watched?.[key] !== false) out[key] = true;
  }
  if (previous) {
    const keys = Object.keys(out);
    if (keys.length === Object.keys(previous).length && keys.every((k) => previous[k] === true)) return previous;
  }
  return out;
}
// At or below this percentage an entry was only opened, not really started.
// Progress is saved as a whole percentage (rounded down), so 0 means it never
// reached 1%: about 15 s of a 24-minute episode. A short watch (under a
// minute is 2-4%) still counts and shows in Continue Watching.
const STARTED_PERCENT = 0;

// The key a title is removed from Continue Watching under: the whole movie
// or show, not one episode.
export const continueKey = (item) => `${item.media_type === "tv" ? "tv" : "movie"}_${item.id}`;

// `dismissed` maps continueKey -> when the user removed it from Continue
// Watching. A removed title comes back once it is played again after that.
export function getContinueWatching(history, progress, watched, dismissed = {}) {
  const shows = new Set();
  const items = [];
  for (const item of history) {
    let key = `movie_${item.id}`;
    const isShow = item.media_type === "tv";
    if (isShow) {
      if (item.season == null || item.episode == null || shows.has(item.id)) continue;
      key = `tv_${item.id}_s${item.season}e${item.episode}`;
    }
    const removedAt = dismissed[continueKey(item)];
    if (removedAt && (item.watchedAt || 0) <= removedAt) {
      // Older episodes of a removed show don't take its place either
      if (isShow) shows.add(item.id);
      continue;
    }
    const percent = progress[key];
    const finished = isFinished(key, watched, progress);
    // An episode that was only opened doesn't say where the user is in the
    // show, so an older half-watched episode can still be the show's card.
    if (!finished && !(percent > STARTED_PERCENT)) continue;
    if (isShow) shows.add(item.id);
    if (!finished) items.push({ ...item, _pk: key });
  }
  return items;
}

// Where the user is in a show: the episode they should watch next, judged
// from the furthest regular episode they started (specials are ignored).
// - that episode unfinished  -> resume it            (reason "resume")
// - that episode finished    -> the one after it     (reason "next")
// - nothing started yet      -> the first episode    (reason "start")
// Returns null when they have finished the last episode in `seasons`.
// `seasons` is [{ season_number, episode_count }] in the same numbering as
// the progress keys (tv_<id>_s<season>e<episode>).
export function nextEpisodeToWatch(showId, seasons, progress = {}, watched = {}) {
  const regular = (seasons || [])
    .filter((s) => s.season_number > 0)
    .sort((a, b) => a.season_number - b.season_number);
  if (regular.length === 0) return null;

  const pattern = new RegExp(`^tv_${showId}_s(\\d+)e(\\d+)$`);
  let furthest = null;
  for (const key of new Set([...Object.keys(progress), ...Object.keys(watched)])) {
    const match = pattern.exec(key);
    if (!match) continue;
    const season = Number(match[1]);
    const episode = Number(match[2]);
    if (season === 0 || !(watched[key] || progress[key] > STARTED_PERCENT)) continue;
    if (!furthest || isEarlierEpisode(furthest, { season, episode })) {
      furthest = { season, episode, key };
    }
  }

  if (!furthest) {
    return { season: regular[0].season_number, episode: 1, reason: "start" };
  }
  const { season, episode, key } = furthest;
  if (!isFinished(key, watched, progress)) {
    return { season, episode, reason: "resume" };
  }
  const current = regular.find((s) => s.season_number === season);
  // A season still airing may have no episode count yet (AniList): assume
  // there is a next episode rather than skipping to the next season.
  if (current && (!current.episode_count || episode < current.episode_count)) {
    return { season, episode: episode + 1, reason: "next" };
  }
  const following = regular.find((s) => s.season_number > season);
  return following ? { season: following.season_number, episode: 1, reason: "next" } : null;
}

// True when episode `a` comes before episode `b` ({ season, episode }).
export function isEarlierEpisode(a, b) {
  return a.season < b.season || (a.season === b.season && a.episode < b.episode);
}

// Whether an entry was really started (not only opened), the same rule
// Continue Watching uses.
export const wasStarted = (percent) => percent > STARTED_PERCENT;
