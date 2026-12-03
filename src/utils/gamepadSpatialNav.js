// Generic spatial navigation over whatever's currently in the DOM. Works
// without touching individual pages/components. It just looks at real
// interactive elements (cards, buttons, links, inputs) and moves a virtual
// "gamepad focus" between them based on on-screen geometry.
//
// Add `data-gamepad-ignore` to any container to exclude it (and everything
// inside it) from navigation. Add `data-gamepad-close` to a modal's
// close/cancel button so the B button can find it reliably. Add
// `data-gamepad-inner` to a control inside a card (e.g. a remove button): it is
// reached only with Up from that card, so moving into or along a row of cards
// lands on the cards, never on their inner controls.

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not(:disabled)",
  '[role="button"]:not([aria-disabled="true"])',
  ".card",
  ".sidebar-btn",
  '[tabindex]:not([tabindex="-1"])',
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
].join(",");

const FOCUS_CLASS = "gamepad-focused";
const INNER_SELECTOR = "[data-gamepad-inner]";
const isInner = (el) => !!el.matches?.(INNER_SELECTOR);

let currentEl = null;

function isVisible(el) {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.closest("[data-gamepad-ignore]")) return false;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden" || style.display === "none") return false;
  if (el.offsetParent === null && style.position !== "fixed") return false;
  const rect = el.getBoundingClientRect();
  // Items scrolled out of view still count: moving to one scrolls it into
  // view, which is the only way a remote can reach the rest of a long page.
  return rect.width > 0 || rect.height > 0;
}

function isOnScreen(el) {
  const rect = el.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
}

const CLICKABLE_CURSORS = new Set(["pointer", "grab"]);

function collectPointerRoots(root) {
  const nodes = root.querySelectorAll(
    "div, span, li, article, section, figure",
  );
  const out = [];
  for (const el of nodes) {
    if (!CLICKABLE_CURSORS.has(getComputedStyle(el).cursor)) continue;
    const parent = el.parentElement;
    if (parent && CLICKABLE_CURSORS.has(getComputedStyle(parent).cursor))
      continue;
    if (!isVisible(el)) continue;
    out.push(el);
  }
  return out;
}

function isModalRoot(el) {
  if (!(el instanceof HTMLElement)) return false;
  const style = getComputedStyle(el);
  if (style.position !== "fixed") return false;
  const rect = el.getBoundingClientRect();
  // Must cover (most of) the viewport, not just be a small fixed element.
  return rect.width >= window.innerWidth * 0.6 &&
    rect.height >= window.innerHeight * 0.6;
}

function getScopeRoot() {
  const dialogs = document.querySelectorAll("dialog[open]");
  if (dialogs.length) return dialogs[dialogs.length - 1];
  const overlays = Array.from(
    document.querySelectorAll('[role="dialog"][aria-modal="true"], [class*="overlay"], [class*="backdrop"]'),
  ).filter((el) => isVisible(el) && isModalRoot(el));
  if (overlays.length) return overlays[overlays.length - 1];
  const popovers = Array.from(document.querySelectorAll("[data-gamepad-popover]"));
  return popovers.findLast(isVisible) ?? document;
}

function getCandidates() {
  const root = getScopeRoot();
  const semantic = root.querySelectorAll(FOCUSABLE_SELECTOR);
  const pointerRoots = collectPointerRoots(root);
  const seen = new Set();
  const out = [];
  for (const el of semantic) {
    if (isInner(el) || !isVisible(el) || seen.has(el)) continue;
    seen.add(el);
    out.push(el);
  }
  for (const el of pointerRoots) {
    if (seen.has(el)) continue;
    seen.add(el);
    out.push(el);
  }
  return out;
}

function clearHighlight() {
  currentEl?.classList.remove(FOCUS_CLASS);
}

export function setGamepadFocus(el, { scroll = true } = {}) {
  clearHighlight();
  currentEl = el || null;
  if (!currentEl) return;
  currentEl.classList.add(FOCUS_CLASS);
  try {
    currentEl.focus?.({ preventScroll: true });
  } catch {}
  if (scroll) {
    currentEl.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
      behavior: "smooth",
    });
  }
}

// Before a highlighted control inside `container` disappears (e.g. a badge
// that removes itself), move the highlight to the container, so the next
// arrow press continues from there instead of the top of the screen.
export function keepGamepadFocusIn(container) {
  const focused = getGamepadFocus();
  if (container && focused && focused !== container && container.contains(focused)) {
    setGamepadFocus(container, { scroll: false });
  }
}

export function getGamepadFocus() {
  return currentEl && document.contains(currentEl) ? currentEl : null;
}

export function clearGamepadFocus() {
  clearHighlight();
  currentEl = null;
}

// Fields you type into. click() doesn't put the cursor in them, so OK focuses
// them instead; every other input (checkbox, colour swatch, file...) is clicked.
const TEXT_INPUT_TYPES = new Set(["", "text", "search", "number", "email", "password", "url", "tel"]);

export function isTextField(el) {
  if (el?.tagName === "TEXTAREA") return true;
  return el?.tagName === "INPUT" && TEXT_INPUT_TYPES.has((el.getAttribute("type") || "").toLowerCase());
}

export function confirmGamepadFocus() {
  const el = getGamepadFocus();
  if (!el) return false;
  if (isTextField(el)) {
    el.focus();
    return true;
  }
  // A native <select> can't be opened from here (that needs a real tap or
  // key press; gamepad presses don't count), so try only when the browser
  // allows it. App dropdowns use FilterDropdown, a button, instead.
  if (el.tagName === "SELECT") {
    el.focus();
    if (navigator.userActivation?.isActive !== false) {
      try {
        el.showPicker?.();
      } catch {}
    }
    return true;
  }
  el.click();
  return true;
}

// True while a modal/overlay scopes navigation (see getScopeRoot).
export function hasActiveOverlay() {
  return getScopeRoot() !== document;
}

// Best-effort dismiss for the B button while a modal is open. Returns false
// if there's nothing to dismiss, so the caller can fall back to page-back.
export function dismissActiveOverlay() {
  const root = getScopeRoot();
  if (root === document) return false;
  const closeBtn = root.querySelector(
    '[data-gamepad-close], [aria-label="Close" i], .modal-close, .close-btn',
  );
  if (closeBtn instanceof HTMLElement) {
    closeBtn.click();
    return true;
  }
  if (root instanceof HTMLElement) {
    // Most overlays here close on a click of the backdrop itself (the inner
    // panel stops propagation), so clicking the root is a safe fallback.
    root.click();
    return true;
  }
  return false;
}

// Where the highlight starts when nothing is highlighted, e.g. after a click
// opened a new page: the page's top-left item, not the sidebar's logo (the
// sidebar runs along the left, so it would always be the most top-left).
function pickInitial(candidates) {
  if (candidates.length === 0) return null;
  const page = candidates.filter((el) => !inSidebar(el));
  const pool = page.length ? page : candidates;
  const onScreen = pool.filter(isOnScreen);
  let best = null;
  let bestScore = Infinity;
  for (const el of onScreen.length ? onScreen : pool) {
    const r = el.getBoundingClientRect();
    const score = Math.max(0, r.top) * 2 + Math.max(0, r.left);
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

const DIR_VECTOR = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export function moveGamepadFocus(direction) {
  const candidates = getCandidates();
  if (candidates.length === 0) return;

  let from = getGamepadFocus();
  // On a card's inner control: Down goes back to the card; the other
  // directions move on as if from the card itself
  if (from && isInner(from)) {
    const owner = from.parentElement?.closest(FOCUSABLE_SELECTOR);
    if (owner && candidates.includes(owner)) {
      if (direction === "down") {
        setGamepadFocus(owner);
        return;
      }
      from = owner;
    }
  } else if (from && direction === "up" && candidates.includes(from)) {
    const inner = innerControlOf(from);
    if (inner) {
      setGamepadFocus(inner, { scroll: false });
      return;
    }
  }
  if (!from || !candidates.includes(from)) {
    setGamepadFocus(pickInitial(candidates));
    return;
  }

  const best = pickFocusTarget(from, candidates, direction);
  if (best) setGamepadFocus(best);
  else if (direction === "up" || direction === "down") scrollPage(from, direction);
}

const inSidebar = (el) => !!el.closest?.(".sidebar");

// A card's inner control (data-gamepad-inner) that can be highlighted now
function innerControlOf(el) {
  for (const inner of el.querySelectorAll?.(INNER_SELECTOR) ?? []) {
    if (!inner.disabled && isVisible(inner)) return inner;
  }
  return null;
}

// Up/Down stays in the sidebar or in the page it started in: the sidebar runs
// the full height of the screen, so otherwise Down at the bottom of the page
// (or above a part without buttons) would jump into it. Left/Right still
// move between them.
export function pickFocusTarget(from, candidates, direction) {
  if (direction !== "up" && direction !== "down") return pickInDirection(from, candidates, direction);
  const sidebar = inSidebar(from);
  return pickInDirection(from, candidates.filter((el) => inSidebar(el) === sidebar), direction);
}

// Nothing further up/down to focus: scroll instead, so text below the last
// button (or above the first) can still be read.
function scrollPage(from, direction) {
  let el = from.parentElement;
  while (el && el !== document.body) {
    const { overflowY } = getComputedStyle(el);
    if (/(auto|scroll)/.test(overflowY) && el.scrollHeight > el.clientHeight) break;
    el = el.parentElement;
  }
  const target = el && el !== document.body ? el : document.scrollingElement;
  target?.scrollBy({ top: (direction === "down" ? 1 : -1) * window.innerHeight * 0.6, behavior: "smooth" });
}

// The candidate nearest to `from` in the pressed direction, or null.
export function pickInDirection(from, candidates, direction) {
  const fromRect = from.getBoundingClientRect();
  const fromCenter = {
    x: fromRect.left + fromRect.width / 2,
    y: fromRect.top + fromRect.height / 2,
  };
  const [dx, dy] = DIR_VECTOR[direction];

  let best = null;
  let bestScore = Infinity;
  for (const el of candidates) {
    if (el === from) continue;
    const r = el.getBoundingClientRect();
    const center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const vx = center.x - fromCenter.x;
    const vy = center.y - fromCenter.y;
    // Candidate must lie (at least a bit) in the pressed direction.
    const primary = vx * dx + vy * dy;
    if (primary <= 0) continue;
    // Penalise perpendicular drift so rows/columns feel straight rather
    // than jumping diagonally to the nearest raw-distance element.
    const perpendicular = Math.abs(vx * dy - vy * dx);
    const score = primary + perpendicular * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

export function ensureInitialFocus() {
  if (getGamepadFocus()) return;
  setGamepadFocus(pickInitial(getCandidates()));
}
