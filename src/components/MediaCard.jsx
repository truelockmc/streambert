import { useState, useEffect, useRef, useCallback, memo } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl, isAnimeContent } from "../utils/api";
import { keepGamepadFocusIn } from "../utils/gamepadSpatialNav";
import {
  CloseIcon,
  PlayIcon,
  FilmIcon,
  TVIcon,
  WatchedIcon,
  RatingShieldIcon,
  RatingLockIcon,
} from "./Icons";

const MediaCard = memo(function MediaCard({
  item,
  onClick,
  progress,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  ageRating,
  restricted,
  // Set on Continue Watching cards: removes the title from that row
  onRemove,
  // Set on a card just removed from Continue Watching (item.removed): puts
  // it back. The card stays in its place until then, showing "Removed · Undo".
  onRestore,
}) {
  const { t } = useTranslation();
  const title = item.title || item.name;
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const isTV = item.media_type === "tv";
  const isAnime = isAnimeContent(item);

  // Unreleased detection
  const rawDate = item.release_date || item.first_air_date;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const isUnreleased = rawDate ? new Date(rawDate) > today : false;

  // Build watched key for TV cards from Continue Watching we get season/episode
  const watchedKey = isTV
    ? item.season != null && item.episode != null
      ? `tv_${item.id}_s${item.season}e${item.episode}`
      : `tv_${item.id}`
    : `movie_${item.id}`;

  const isWatched = !!watched?.[watchedKey];

  // Context menu state
  const [menu, setMenu] = useState(null); // { x, y }
  const menuRef = useRef(null);

  // For TV series cards without a specific episode, watched marking is disabled
  const canMarkWatched = !isTV || (item.season != null && item.episode != null);

  const openMenu = useCallback(
    (e) => {
      if (!canMarkWatched && !onRemove) return; // nothing to offer for a whole series
      e.preventDefault();
      e.stopPropagation();
      setMenu({ x: e.clientX, y: e.clientY });
    },
    [canMarkWatched, onRemove],
  );

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
    };
  }, [menu]);

  const handleMarkWatched = (e) => {
    e.stopPropagation();
    onMarkWatched?.(watchedKey);
    setMenu(null);
  };
  const cardRef = useRef(null);
  const handleMarkUnwatched = (e) => {
    e.stopPropagation();
    keepGamepadFocusIn(cardRef.current);
    onMarkUnwatched?.(watchedKey);
    setMenu(null);
  };
  const handleRemove = (e) => {
    // Never also open the title (a Continue Watching card would start playing)
    e.stopPropagation();
    e.preventDefault();
    setMenu(null);
    // The button goes away but the card stays (as "Removed · Undo"): keep the
    // remote's highlight on the card, so OK undoes and arrows carry on from here
    keepGamepadFocusIn(cardRef.current);
    onRemove?.();
  };

  if (item.removed) {
    // Same outer element as the normal card (a fragment holding the card
    // div), so React keeps the DOM node and the remote's highlight on it
    return (
      <>
      <div
        ref={cardRef}
        className="card card--removed"
        role="button"
        aria-label={`${title}: ${t("mediaCard.removedFromContinue")}. ${t("mediaCard.undo")}`}
        onClick={(e) => {
          e.stopPropagation();
          onRestore?.();
        }}
      >
        <div className="card-poster">
          {item.poster_path ? (
            <img src={imgUrl(item.poster_path, "w342")} alt="" loading="lazy" />
          ) : (
            <div className="no-poster">{isTV ? <TVIcon /> : <FilmIcon />}</div>
          )}
          <div className="card-removed-overlay">
            <span className="card-removed-undo">{t("mediaCard.undo")}</span>
          </div>
        </div>
        <div className="card-info">
          <div className="card-title" title={title}>{title}</div>
          <div className="card-year">{t("mediaCard.removedFromContinue")}</div>
        </div>
      </div>
      </>
    );
  }

  return (
    <>
      <div
        ref={cardRef}
        className={`card${isWatched ? " ep-watched" : ""}${isUnreleased ? " card--unreleased" : ""}`}
        onClick={onClick}
        onContextMenu={isUnreleased ? undefined : openMenu}
      >
        <div className="card-poster">
          {item.poster_path ? (
            <img
              src={imgUrl(item.poster_path, "w342")}
              alt={title}
              loading="lazy"
            />
          ) : (
            <div className="no-poster">
              {isTV ? <TVIcon /> : <FilmIcon />}
              <span style={{ fontSize: 10, color: "var(--text3)" }}>
                {t("mediaCard.noImage")}
              </span>
            </div>
          )}
          {ageRating && (
            <div
              className={`card-age-badge${restricted ? " card-age-badge--restricted" : ""}`}
            >
              {restricted ? (
                <RatingLockIcon size={9} />
              ) : (
                <RatingShieldIcon size={9} />
              )}
              {ageRating}
            </div>
          )}

          <div className="card-overlay">
            {isUnreleased ? (
              <div className="card-unreleased-overlay">
                <span className="card-unreleased-label">{t("mediaCard.unreleased")}</span>
              </div>
            ) : (
              <div className="card-play">
                <PlayIcon />
              </div>
            )}
          </div>
          {!isUnreleased && progress > 0 && !isWatched && (
            <div className="card-progress">
              <div
                className="card-progress-fill"
                style={{ width: `${Math.min(progress, 100)}%` }}
              />
            </div>
          )}
          {!isUnreleased && isWatched && (
            onMarkUnwatched ? (
              // Click/tap/OK marks it unwatched again (with Undo)
              // Remote/gamepad skip it (data-gamepad-ignore): arrows move card
              // to card, and OK on a card opens it. Unwatch from the title page.
              <button
                type="button"
                data-gamepad-ignore=""
                className="card-watched-badge card-watched-badge--button"
                title={t("mediaCard.markUnwatchedShort")}
                aria-label={t("mediaCard.markUnwatchedShort")}
                onClick={handleMarkUnwatched}
              >
                <WatchedIcon size={26} />
              </button>
            ) : (
              <div className="card-watched-badge">
                <WatchedIcon size={26} />
              </div>
            )
          )}
          {onRemove && (
            <button
              type="button"
              // Remote/gamepad: reached only with Up from its own card, so
              // moving into or along the row lands on cards, never on it
              data-gamepad-inner=""
              className="card-remove"
              onClick={handleRemove}
              aria-label={t("mediaCard.removeFromContinue")}
              title={t("mediaCard.removeFromContinue")}
            >
              <CloseIcon />
            </button>
          )}
        </div>
        <div className="card-info">
          <div className="card-title" title={title}>
            {title}
          </div>
          <div className="card-year">
            {isTV && item.season != null && item.episode != null
              ? `${item.upNext ? `${t("mediaCard.upNext")} · ` : ""}S${item.season}E${item.episode}${item.episodeName ? ` · ${item.episodeName}` : ""}`
              : `${year} · ${isTV ? t("common.series") : t("common.movie")}`}
          </div>
          {item.daysSinceAired != null && (
            <div className="card-year">{t("home.aired", { count: item.daysSinceAired })}</div>
          )}
        </div>
        <span
          className={`card-badge${isUnreleased ? " card-badge--unreleased" : ""}${isAnime && !isUnreleased ? " card-badge--anime" : ""}`}
        >
          {isUnreleased
            ? t("mediaCard.badgeSoon")
            : isAnime
              ? t("mediaCard.badgeAnime")
              : isTV
                ? t("mediaCard.badgeTV")
                : t("mediaCard.badgeHD")}
        </span>
      </div>

      {menu && (
        <div
          ref={menuRef}
          className="context-menu"
          style={{ top: menu.y, left: menu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          {canMarkWatched && (isWatched ? (
            <button className="context-menu-item" onClick={handleMarkUnwatched}>
              {t("mediaCard.markUnwatched")}
            </button>
          ) : (
            <button className="context-menu-item" onClick={handleMarkWatched}>
              {t("mediaCard.markWatched")}
            </button>
          ))}
          {onRemove && (
            <button className="context-menu-item" onClick={handleRemove}>
              {t("mediaCard.removeFromContinue")}
            </button>
          )}
        </div>
      )}
    </>
  );
});
export default MediaCard;
