import { test } from "node:test";
import assert from "node:assert/strict";
import { isDragging, isSideways, canScroll, skipsDragScroll, leavesToSwipe, enableDragScroll } from "../src/utils/dragScroll.js";

// Minimal browser globals for enableDragScroll
function setupDom(closest = () => null) {
  const handlers = {};
  globalThis.HTMLElement = function () {};
  const scroller = Object.assign(Object.create(HTMLElement.prototype), {
    scrollTop: 100, scrollLeft: 0, scrollHeight: 2000, clientHeight: 500, scrollWidth: 0, clientWidth: 0, parentElement: null,
  });
  globalThis.getComputedStyle = () => ({ overflowY: "auto", overflowX: "hidden" });
  globalThis.document = { body: { classList: { add() {}, remove() {} } }, scrollingElement: null };
  globalThis.window = {
    addEventListener: (t, fn) => (handlers[t] ||= []).push(fn),
    removeEventListener: () => {},
  };
  const target = { closest, parentElement: scroller };
  const fire = (t, e) => (handlers[t] || []).forEach((fn) => fn({ preventDefault() {}, target, button: 0, buttons: 1, ...e }));
  return { scroller, fire };
}

test("small finger wobble is still a tap", () => {
  assert.equal(isDragging(3, 4), false);
  assert.equal(isDragging(0, 7), false);
});

test("moving 8px or more is a drag", () => {
  assert.equal(isDragging(0, 8), true);
  assert.equal(isDragging(-6, 6), true);
});

test("only overflowing auto/scroll containers can scroll", () => {
  const el = (over, h = 100, sh = 300) => ({ style: { overflowY: over }, clientHeight: h, scrollHeight: sh });
  const gs = (e) => e.style;
  assert.equal(canScroll(el("auto"), "y", gs), true);
  assert.equal(canScroll(el("scroll"), "y", gs), true);
  assert.equal(canScroll(el("hidden"), "y", gs), false);
  assert.equal(canScroll(el("visible"), "y", gs), false);
  assert.equal(canScroll(el("auto", 300, 300), "y", gs), false);
});

test("text fields, players and draggable items keep their own drag", () => {
  const at = (sel) => ({ closest: (s) => (s.split(",").map((x) => x.trim()).includes(sel) ? {} : null) });
  assert.equal(skipsDragScroll(at("input")), true);
  assert.equal(skipsDragScroll(at("textarea")), true);
  assert.equal(skipsDragScroll(at("webview")), true);
  assert.equal(skipsDragScroll(at('[draggable="true"]')), true);
  assert.equal(skipsDragScroll(at("div")), false);
});

test("drag scrolls, and stops once no button is held (missed pointerup)", () => {
  const { scroller, fire } = setupDom();
  const off = enableDragScroll();
  fire("pointerdown", { clientX: 0, clientY: 300 });
  fire("pointermove", { clientX: 0, clientY: 200 });
  assert.equal(scroller.scrollTop, 200);
  fire("pointermove", { clientX: 0, clientY: 100, buttons: 0 });
  fire("pointermove", { clientX: 0, clientY: 0, buttons: 0 });
  assert.equal(scroller.scrollTop, 200);
  off();
});

test("a cancelled touch stops the drag", () => {
  const { scroller, fire } = setupDom();
  const off = enableDragScroll();
  fire("pointerdown", { clientX: 0, clientY: 300 });
  fire("pointermove", { clientX: 0, clientY: 200 });
  fire("pointercancel", {});
  fire("pointermove", { clientX: 0, clientY: 0 });
  assert.equal(scroller.scrollTop, 200);
  off();
});

test("leavesToSwipe: sideways drags on a [data-swipe-x] element are left to it", () => {
  const inCarousel = { closest: (sel) => (sel === "[data-swipe-x]" ? {} : null) };
  const onArrow = { closest: () => ({}) }; // inside the carousel and a button
  const elsewhere = { closest: () => null };
  assert.equal(leavesToSwipe(inCarousel, 20, 5), true);
  assert.equal(leavesToSwipe(inCarousel, 6, 6), true); // a tie is sideways, for both handlers
  assert.equal(leavesToSwipe(inCarousel, 5, 20), false); // vertical still scrolls
  assert.equal(leavesToSwipe(onArrow, 20, 5), false);
  assert.equal(leavesToSwipe(elsewhere, 20, 5), false);
  assert.equal(leavesToSwipe(null, 20, 5), false);
  assert.equal(isSideways(6, 6), true);
  assert.equal(isSideways(5, 6), false);
});

test("on a swipe element, sideways drags don't scroll and vertical ones still do", () => {
  const swipeOnly = (sel) => (sel === "[data-swipe-x]" ? {} : null);
  let { scroller, fire } = setupDom(swipeOnly);
  let off = enableDragScroll();
  fire("pointerdown", { clientX: 100, clientY: 300 });
  fire("pointermove", { clientX: 60, clientY: 290 });
  fire("pointermove", { clientX: 0, clientY: 250 });
  assert.equal(scroller.scrollTop, 100);
  fire("pointerup", {});
  off();

  ({ scroller, fire } = setupDom(swipeOnly));
  off = enableDragScroll();
  fire("pointerdown", { clientX: 100, clientY: 300 });
  fire("pointermove", { clientX: 95, clientY: 200 });
  assert.equal(scroller.scrollTop, 200);
  off();
});
