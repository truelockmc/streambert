import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, memo } from "react";
import { flushSync } from "react-dom";
import { imgUrl, isAnimeContent } from "../utils/api";
import { isDragging, isSideways } from "../utils/dragScroll";
import { StarIcon, ChevronLeftIcon, ChevronRightIcon } from "./Icons";

// ── Helpers ───────────────────────────────────────────────────────────────────

const scaleAt = (distance) => Math.max(0.55, 1 - 0.15 * distance);

// A flick (a release shorter than one slot) moves one title when it travels
// at least FLICK_MIN_PX and was moving faster than FLICK_VELOCITY px/ms,
// measured over the last FLICK_WINDOW_MS so lift-off jitter doesn't count.
const FLICK_MIN_PX = 20;
const FLICK_VELOCITY = 0.4;
const FLICK_WINDOW_MS = 100;

// Average px/ms over the samples in the window before `now`; 0 if the
// pointer had stopped before it was released.
function flickVelocity(samples, now) {
  const recent = samples.filter((s) => now - s.t <= FLICK_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  return last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
}

// Poster size and slot positions for a track `width` px wide, the same for
// every row. Posters grow with the width, and as many fit as the room allows
// (at least two each side, which may peek past the edge), spread to the edges.
function carouselLayout(width, edge) {
  const card = Math.round(Math.min(220, Math.max(130, 120 + width * 0.04)));
  const room = width / 2 - edge;
  const gap = card * 0.12;
  const xs = [0];
  for (;;) {
    const d = xs.length - 1;
    const next = xs[d] + ((scaleAt(d) + scaleAt(d + 1)) * card) / 2 + gap;
    if (d >= 2 && next + (scaleAt(d + 1) * card) / 2 > room) break;
    xs.push(next);
  }
  const half = xs.length - 1;
  const spare = (room - xs[half] - (scaleAt(half) * card) / 2) / half;
  return { card, half, xs: xs.map((x, d) => x + Math.max(0, spare) * d) };
}

// Compute visibility ratio of el inside scrollRoot (or viewport)
function visibilityRatio(el, scrollRoot) {
  const r = el.getBoundingClientRect();
  const rootTop = scrollRoot ? scrollRoot.getBoundingClientRect().top : 0;
  const rootHeight = scrollRoot
    ? scrollRoot.getBoundingClientRect().height
    : window.innerHeight;
  const visTop = Math.max(r.top, rootTop);
  const visBottom = Math.min(r.bottom, rootTop + rootHeight);
  const px = Math.max(0, visBottom - visTop);
  return r.height > 0 ? px / r.height : 0;
}

// ── Sub-components ────────────────────────────────────────────────────────────

const RatingBadge = memo(function RatingBadge({ cert, restricted }) {
  if (!cert) return null;
  return (
    <span
      className={`carousel-rating-badge${restricted ? " carousel-rating-badge--restricted" : ""}`}
      title={restricted ? "Age-restricted" : `Rated ${cert}`}
    >
      {cert}
    </span>
  );
});

const CarouselSlot = memo(function CarouselSlot({
  item,
  offset,
  x,
  onSelect,
  onFocus,
  animating,
  ageRating,
  restricted,
  isAnime,
}) {
  if (!item) return null;
  const isCenter = offset === 0;
  const abs = Math.abs(offset);
  const title = item.title || item.name;
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const poster = imgUrl(item.poster_path, "w342");

  const scale = scaleAt(abs);
  const opacity = Math.max(0.3, 1 - 0.2 * abs);
  const tx = Math.sign(offset) * x;

  // Stable date comparison — avoids new Date() on every render by caching today
  const rawDate = item.release_date || item.first_air_date;
  const isUnreleased = useMemo(() => {
    if (!rawDate) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return new Date(rawDate) > today;
  }, [rawDate]);

  const releaseLabel = useMemo(
    () =>
      rawDate
        ? new Date(rawDate).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
            timeZone: "UTC", // TMDB dates have no time
          })
        : null,
    [rawDate],
  );

  return (
    <div
      className={`carousel-item${isCenter ? " carousel-item--active" : ""}${animating ? " carousel-item--animating" : ""}`}
      style={{
        transform: `translateX(${tx}px) scale(${scale})`,
        opacity,
        zIndex: 10 - abs,
        cursor: "pointer",
        pointerEvents: "auto",
      }}
      onClick={isCenter ? onSelect : onFocus}
    >
      <div className="carousel-poster-wrap">
        {poster ? (
          <img
            src={poster}
            alt={title}
            className="carousel-poster"
            draggable={false}
            loading={abs > 1 ? "lazy" : "eager"}
          />
        ) : (
          <div className="carousel-poster carousel-poster--placeholder">
            <span>{title}</span>
          </div>
        )}

        {isUnreleased && (
          <div className="carousel-unreleased-overlay">
            <span className="carousel-unreleased-label">🔒 Coming Soon</span>
            {releaseLabel && (
              <span className="carousel-unreleased-date">{releaseLabel}</span>
            )}
          </div>
        )}

        {isCenter && item.vote_average > 0 && (
          <div className="carousel-score">
            <StarIcon size={10} />
            {item.vote_average.toFixed(1)}
          </div>
        )}
        {isCenter && (
          <div className="carousel-badge-wrap">
            <RatingBadge cert={ageRating} restricted={restricted} />
          </div>
        )}
        {isCenter && isAnime && (
          <div className="carousel-anime-badge">ANIME</div>
        )}
      </div>

      {isCenter && (
        <div className="carousel-info">
          <div className="carousel-info__title">{title}</div>
          <div className="carousel-info__meta">
            {year && <span>{year}</span>}
            {item.media_type && (
              <span className="carousel-info__type">
                {item.media_type === "tv" ? "Series" : "Movie"}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

// ── Main component ────────────────────────────────────────────────────────────

export default function TrendingCarousel({
  items,
  onSelect,
  title,
  titleHighlight,
  ratingsMap = {},
}) {
  const count = items.length;
  const activeRef = useRef(0);
  const [active, setActive] = useState(0);
  const [direction, setDirection] = useState(1);
  const [animating, setAnimating] = useState(false);
  const [dragging, setDragging] = useState(false);

  const intervalRef = useRef(null);
  const isFocusedRef = useRef(false);
  const wheelThrottle = useRef(false);
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);
  const trackRef = useRef(null);
  const containerRef = useRef(null);
  const animTimeout = useRef(null);
  const sectionRef = useRef(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const [edge, setEdge] = useState(0);

  // Track the carousel's width so the layout fills it.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setTrackWidth(el.clientWidth);
      setEdge((el.querySelector(".carousel-btn")?.offsetWidth || 0) + 32);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [count > 0]);

  const layout = useMemo(() => carouselLayout(trackWidth, edge), [trackWidth, edge]);
  // A row with few titles shows fewer slots rather than repeating any.
  const half = Math.min(layout.half, Math.floor((count - 1) / 2));

  // ── Navigation ─────────────────────────────────────────────────────────────

  // `instant`: no slide-in animation (steps taken while dragging).
  const go = useCallback(
    (idx, { instant = false } = {}) => {
      const next = ((idx % count) + count) % count;
      const curr = activeRef.current;
      if (next === curr) return;
      const fwd = (next - curr + count) % count;
      clearTimeout(animTimeout.current);
      if (instant) {
        setAnimating(false);
      } else {
        setDirection(fwd <= count / 2 ? 1 : -1);
        setAnimating(true);
        animTimeout.current = setTimeout(() => setAnimating(false), 420);
      }
      activeRef.current = next;
      setActive(next);
    },
    [count],
  );

  const goNext = useCallback(() => go(activeRef.current + 1), [go]);
  const goPrev = useCallback(() => go(activeRef.current - 1), [go]);

  // Never cycles under a held pointer; the drag resumes it when it ends.
  const startCycle = useCallback(() => {
    clearInterval(intervalRef.current);
    if (dragRef.current) return;
    intervalRef.current = setInterval(() => go(activeRef.current + 1), 4500);
  }, [go]);

  // After manual interaction: restart the cycle, but only on the carousel
  // that owns it (the most visible one), so other rows don't start cycling.
  const resetInterval = useCallback(() => {
    if (isFocusedRef.current) startCycle();
    else clearInterval(intervalRef.current);
  }, [startCycle]);

  // ── Focus-aware auto-cycle ─────────────────────────────────────────────────
  // Only the carousel that is MOST visible in .main cycles automatically.

  useEffect(() => {
    if (count <= 1) return;
    const sectionEl = sectionRef.current;
    if (!sectionEl) return;
    const scrollRoot = document.querySelector(".main");

    const updateFocus = () => {
      const allSections = document.querySelectorAll(".carousel-section");
      let bestEl = null;
      let bestRatio = -1;
      allSections.forEach((el) => {
        const r = visibilityRatio(el, scrollRoot);
        if (r > bestRatio) {
          bestRatio = r;
          bestEl = el;
        }
      });

      const should = bestEl === sectionEl && bestRatio > 0.1;
      if (should && !isFocusedRef.current) {
        isFocusedRef.current = true;
        startCycle();
      } else if (!should && isFocusedRef.current) {
        isFocusedRef.current = false;
        clearInterval(intervalRef.current);
      }
    };

    const scrollEl = scrollRoot || window;
    scrollEl.addEventListener("scroll", updateFocus, { passive: true });
    window.addEventListener("resize", updateFocus, { passive: true });

    // IntersectionObserver for out-of-view fast-path (stop immediately when hidden)
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          isFocusedRef.current = false;
          clearInterval(intervalRef.current);
        } else {
          updateFocus();
        }
      },
      { root: scrollRoot, threshold: 0 },
    );
    observer.observe(sectionEl);

    // Initial check after first paint
    const id = requestAnimationFrame(updateFocus);

    return () => {
      scrollEl.removeEventListener("scroll", updateFocus);
      window.removeEventListener("resize", updateFocus);
      observer.disconnect();
      cancelAnimationFrame(id);
      clearInterval(intervalRef.current);
    };
  }, [count, startCycle]);

  // ── Wheel ──────────────────────────────────────────────────────────────────

  const handleWheel = useCallback(
    (e) => {
      // Only capture the event when the gesture is horizontal.
      const isHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!isHorizontal) return;

      e.preventDefault();
      if (wheelThrottle.current || dragRef.current) return;
      wheelThrottle.current = true;
      setTimeout(() => {
        wheelThrottle.current = false;
      }, 600);
      if (e.deltaX > 0) {
        goNext();
      } else {
        goPrev();
      }
      resetInterval();
    },
    [goNext, goPrev, resetInterval],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  // ── Drag / swipe (mouse, touch, pen) ───────────────────────────────────────
  // The selection follows the pointer: every slot-width dragged moves one
  // title, and the track shifts by the remainder so it tracks the finger.
  // A quick flick shorter than a slot still moves one title.

  // Ends the current press. `release` is the pointerup event when the user
  // let go normally (a flick only counts then); null when it was cancelled,
  // lost, or abandoned.
  const endDrag = useCallback(
    (release) => {
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      if (d.axis === "x") {
        // The class goes first so the snap-back below gets its transition
        flushSync(() => setDragging(false));
        const track = trackRef.current;
        if (track) track.style.transform = "";
        if (release) {
          const dx = release.clientX - d.x;
          const vx = flickVelocity(d.samples, release.timeStamp);
          if (d.steps === 0 && Math.abs(dx) >= FLICK_MIN_PX &&
              Math.abs(vx) > FLICK_VELOCITY && Math.sign(vx) === Math.sign(dx)) {
            go(d.start + (dx < 0 ? 1 : -1));
          }
        }
        // The release must not also click the poster under the pointer
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
      resetInterval();
    },
    [go, resetInterval],
  );

  const onPointerDown = useCallback(
    (e) => {
      if (count <= 1 || !e.isPrimary) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.target.closest("button")) return;
      // A new primary press means any earlier one ended without us seeing it
      endDrag(null);
      // Hold still while pressed, so the steps below count from this title
      clearInterval(intervalRef.current);
      dragRef.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        samples: [{ x: e.clientX, t: e.timeStamp }],
        start: activeRef.current,
        steps: 0,
        axis: null,
      };
    },
    [count, endDrag],
  );

  const onPointerMove = useCallback(
    (e) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.id) return;
      // Mouse released somewhere we didn't hear about: the drag is over
      if (e.pointerType === "mouse" && !(e.buttons & 1)) return endDrag(null);
      const dx = e.clientX - d.x;
      if (!d.axis) {
        const dy = e.clientY - d.y;
        if (!isDragging(dx, dy)) return;
        // A mostly vertical drag is the page scrolling: let it go
        if (!isSideways(dx, dy)) return endDrag(null);
        d.axis = "x";
        d.start = activeRef.current;
        containerRef.current?.setPointerCapture?.(e.pointerId);
        flushSync(() => setDragging(true));
      }
      d.samples.push({ x: e.clientX, t: e.timeStamp });
      while (d.samples.length > 2 && e.timeStamp - d.samples[0].t > FLICK_WINDOW_MS) {
        d.samples.shift();
      }

      const step = layout.xs[1] || layout.card;
      const steps = Math.round(-dx / step);
      if (steps !== d.steps) {
        d.steps = steps;
        // Commit the new selection now, so it paints in the same frame as
        // the track offset below instead of one frame later
        flushSync(() => go(d.start + steps, { instant: true }));
      }
      const track = trackRef.current;
      if (track) track.style.transform = `translateX(${dx + steps * step}px)`;
    },
    [go, layout, endDrag],
  );

  const onPointerUp = useCallback(
    (e) => {
      if (dragRef.current?.id === e.pointerId) endDrag(e);
    },
    [endDrag],
  );
  const onPointerCancel = useCallback(
    (e) => {
      if (dragRef.current?.id === e.pointerId) endDrag(null);
    },
    [endDrag],
  );
  // Only the capture the drag itself took counts. Touch presses are also
  // captured implicitly to the poster under the finger, and that release
  // bubbles up here too: it is not the end of the drag.
  const onLostPointerCapture = useCallback(
    (e) => {
      if (e.target === containerRef.current && dragRef.current?.axis &&
          dragRef.current.id === e.pointerId) endDrag(null);
    },
    [endDrag],
  );

  const onClickCapture = useCallback((e) => {
    if (!suppressClickRef.current) return;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handlePrev = useCallback(() => {
    goPrev();
    resetInterval();
  }, [goPrev, resetInterval]);
  const handleNext = useCallback(() => {
    goNext();
    resetInterval();
  }, [goNext, resetInterval]);
  const handleDot = useCallback(
    (i) => {
      if (i === activeRef.current) return;
      go(i);
      resetInterval();
    },
    [go, resetInterval],
  );

  // ── Slot & rating data ─────────────────────────────────────────────────────

  // Stable slot array — only rebuilt when active or count changes
  const slots = useMemo(
    () =>
      Array.from({ length: half * 2 + 1 }, (_, i) => {
        const offset = i - half;
        const idx = (((active + offset) % count) + count) % count;
        return { offset, idx };
      }),
    [active, count, half],
  );

  // Stable per-slot onSelect/onFocus handlers — keyed by offset so memo works
  const slotHandlers = useMemo(() => {
    const handlers = {};
    for (let offset = -half; offset <= half; offset++) {
      const idx = (((active + offset) % count) + count) % count;
      if (offset === 0) {
        handlers[offset] = {
          onSelect: () => onSelect(items[idx]),
          onFocus: null,
        };
      } else {
        const captured = idx;
        handlers[offset] = {
          onSelect: null,
          onFocus: () => {
            go(captured);
            resetInterval();
          },
        };
      }
    }
    return handlers;
  }, [active, count, items, onSelect, go, resetInterval, half]);

  const activeItem = items[active % count];
  const activeType = activeItem?.media_type === "tv" ? "tv" : "movie";
  const activeRatingKey = activeItem ? `${activeType}_${activeItem.id}` : null;
  const activeRating = activeRatingKey ? ratingsMap[activeRatingKey] || {} : {};

  const dotCount = Math.min(count, 15);

  if (!items || count === 0) return null;

  return (
    <div className="carousel-section" ref={sectionRef}>
      <div className="section-title">
        {titleHighlight ? (
          <>
            {title}&nbsp;
            <span style={{ color: "var(--red)" }}>{titleHighlight}</span>
          </>
        ) : (
          title
        )}
      </div>

      <div
        className="carousel-wrapper"
        ref={containerRef}
        style={{ "--carousel-card": `${layout.card}px` }}
        data-swipe-x={count > 1 ? "" : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
        onClickCapture={onClickCapture}
      >
        <button
          className="carousel-btn carousel-btn--left"
          onClick={handlePrev}
          aria-label="Previous"
        >
          <ChevronLeftIcon size={22} />
        </button>

        <div
          ref={trackRef}
          className={`carousel-track${animating ? ` carousel-track--dir-${direction > 0 ? "fwd" : "bwd"}` : ""}${dragging ? " carousel-track--dragging" : ""}`}
        >
          {slots.map(({ offset, idx }) => {
            const isCenter = offset === 0;
            const ratingData = isCenter ? activeRating : {};
            const h = slotHandlers[offset];
            return (
              <CarouselSlot
                key={offset}
                item={items[idx]}
                offset={offset}
                x={layout.xs[Math.abs(offset)]}
                onSelect={h.onSelect}
                onFocus={h.onFocus}
                animating={animating}
                ageRating={isCenter ? ratingData.cert : null}
                restricted={isCenter ? ratingData.restricted : false}
                isAnime={isCenter ? isAnimeContent(items[idx]) : false}
              />
            );
          })}
        </div>

        <button
          className="carousel-btn carousel-btn--right"
          onClick={handleNext}
          aria-label="Next"
        >
          <ChevronRightIcon size={22} />
        </button>
      </div>

      <div className="carousel-dots">
        {Array.from({ length: dotCount }, (_, i) => (
          <button
            key={`dot-${i}`}
            className={`carousel-dot${active === i ? " carousel-dot--active" : ""}`}
            onClick={() => handleDot(i)}
            aria-current={active === i ? "true" : undefined}
            aria-label={`Go to ${i + 1}`}
          />
        ))}
        {count > 15 && (
          <span className="carousel-dots__more">+{count - 15}</span>
        )}
      </div>
    </div>
  );
}
