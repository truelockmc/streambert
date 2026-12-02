export function isSameDestination(page, item, nextPage, nextItem) {
  if (page !== nextPage) return false;
  if (page === "settings") return item?.section === nextItem?.section;
  if (page !== "movie" && page !== "tv") return true;
  if (item?.id == null || nextItem?.id == null || String(item.id) !== String(nextItem.id)) return false;
  if (nextItem.autoPlay && (!item.autoPlay || Boolean(item.checkCaughtUp) !== Boolean(nextItem.checkCaughtUp))) return false;
  if (page === "movie") return true;
  return ["season", "episode", "tmdbSeason", "tmdbEpisode"].every((key) =>
    nextItem[key] == null || String(item[key]) === String(nextItem[key]));
}
