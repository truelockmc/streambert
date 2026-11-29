// Progress at or above this percentage counts as finished.
export const FINISHED_PERCENT = 90;
// Below this percentage an entry was only opened, not really started.
const STARTED_PERCENT = 2;

export function getContinueWatching(history, progress, watched) {
  const shows = new Set();
  const items = [];
  for (const item of history) {
    let key = `movie_${item.id}`;
    const isShow = item.media_type === "tv";
    if (isShow) {
      if (item.season == null || item.episode == null || shows.has(item.id)) continue;
      key = `tv_${item.id}_s${item.season}e${item.episode}`;
    }
    const percent = progress[key];
    const finished = watched[key] || percent >= FINISHED_PERCENT;
    // An episode that was only opened doesn't say where the user is in the
    // show, so an older half-watched episode can still be the show's card.
    if (!finished && !(percent > STARTED_PERCENT)) continue;
    if (isShow) shows.add(item.id);
    if (!finished) items.push({ ...item, _pk: key });
  }
  return items;
}
