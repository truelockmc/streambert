import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "../components/MediaCard";
import { imgUrl } from "../utils/api";
import { EyeIcon, WatchedIcon } from "../components/Icons";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { isRestricted } from "../utils/ageRating";
import { useContinueRemoval } from "../utils/useContinueRemoval";

export default function LibraryPage({
  history,
  inProgress,
  onRemoveContinue,
  onRestoreContinue,
  saved,
  completed,
  sort,
  onLibraryAction,
  progress,
  onSelect,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  onRemoveHistory,
}) {
  const { t, i18n } = useTranslation();
  const { rows: continueRows, remove: removeContinue, restore: restoreContinue } =
    useContinueRemoval(inProgress, onRemoveContinue, onRestoreContinue);
  const completedItems = useMemo(() => Object.values(completed).reverse(), [completed]);
  const allItems = useMemo(() => [...inProgress, ...saved, ...completedItems], [inProgress, saved, completedItems]);
  const { ratingsMap, ageLimitSetting } = useRatings(allItems);

  const getRating = useCallback(
    (item) => getRatingForItem(item, ratingsMap),
    [ratingsMap],
  );
  const itemRestricted = useCallback(
    (item) => isRestricted(getRating(item).minAge, ageLimitSetting),
    [getRating, ageLimitSetting],
  );

  return (
    <div className="fade-in">
      <div className="library-header">
        <div className="library-title">{t("library.title")}</div>
        <div className="library-sub">{t("library.subtitle")}</div>
      </div>

      {continueRows.length > 0 && (
        <div className="library-section">
          <div className="library-section-title">{t("library.continueWatching")}</div>
          <div className="cards-grid">
            {continueRows.map((item) => {
              const pk = item._pk;
              const r = getRating(item);
              const restr = itemRestricted(item);
              return (
                <MediaCard
                  key={pk}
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
      )}

      {[
        { id: "watchlist", items: saved, remove: "removeSaved", move: "complete", label: "complete" },
        { id: "completed", items: completedItems, remove: "removeCompleted", move: "restore", label: "backToWatchlist" },
      ].map(({ id, items, remove, move, label }) => items.length > 0 && (
        <div className="library-section" key={id}>
          <div className="library-section-title">
            {t(`library.${id}`, { count: items.length })}
            {id === "watchlist" && sort !== "manual" && (
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 400,
                  color: "var(--text3)",
                  marginLeft: 10,
                }}
              >
                {t(`library.sort.${sort}`)}
              </span>
            )}
          </div>
          <div className="cards-grid">
            {items.map((item) => (
              <div className="library-item" key={`${item.media_type}_${item.id}`}>
                <MediaCard
                  item={item}
                  onClick={() => onSelect(item)}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  ageRating={getRating(item).cert}
                  restricted={itemRestricted(item)}
                />
                <div className="library-item-actions">
                  <button className="btn btn-secondary" type="button" onClick={() => onLibraryAction(item, remove)}>
                    {t("library.remove")}
                  </button>
                  <button className="btn btn-secondary" type="button" onClick={() => onLibraryAction(item, move)}>
                    {t(`library.${label}`)}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}

      {history.length > 0 && (
        <div className="library-section">
          <div className="library-section-title">{t("library.watchHistory")}</div>
          <div className="history-rows">
            {history.map((item) => {
              const pk =
                item.media_type === "movie"
                  ? `movie_${item.id}`
                  : `tv_${item.id}_s${item.season}e${item.episode}`;
              const isWatched = !!watched?.[pk];
              return (
                <div
                  key={`${pk}_${item.watchedAt}`}
                  className="history-row"
                  onClick={() => onSelect(item)}
                >
                  <div className="history-thumb">
                    {item.poster_path && (
                      <img src={imgUrl(item.poster_path, "w92")} alt="" />
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 500,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      {item.title}
                      {isWatched && <WatchedIcon size={16} />}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text3)" }}>
                      {item.media_type === "tv" &&
                        item.season != null &&
                        item.episode != null && (
                          <>
                            {`S${item.season}E${item.episode}`}
                            {item.episodeName ? ` · ${item.episodeName}` : ""}
                            {" · "}
                          </>
                        )}
                      {new Date(item.watchedAt).toLocaleDateString(i18n.language, {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                    </div>
                  </div>
                  <span
                    className={`search-result-type ${item.media_type === "tv" ? "type-tv" : "type-movie"}`}
                  >
                    {item.media_type === "tv" ? t("common.series") : t("common.movie")}
                  </span>
                  {onRemoveHistory && (
                    <button
                      className="history-remove-btn"
                      title={t("library.removeFromHistory")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveHistory(item);
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {history.length === 0 && saved.length === 0 && completedItems.length === 0 && (
        <div className="empty-state">
          <EyeIcon />
          <h3>{t("library.emptyTitle")}</h3>
          <p>{t("library.emptyText")}</p>
        </div>
      )}
    </div>
  );
}
