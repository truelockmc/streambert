import assert from "node:assert/strict";
import { test } from "node:test";

// A tiny stand-in for the DOM: elements are boxes, some inside the sidebar.
class FakeElement {
  constructor(name, { left, top, width = 100, height = 100, sidebar = false }) {
    Object.assign(this, { name, sidebar, rect: { left, top, width, height, right: left + width, bottom: top + height } });
    this.classList = { add() {}, remove() {} };
    this.offsetParent = {};
    this.parentElement = null;
    this.scrolledIntoView = false;
  }
  getBoundingClientRect() { return this.rect; }
  closest(selector) { return selector === ".sidebar" && this.sidebar ? {} : null; }
  focus() {}
  scrollIntoView() { this.scrolledIntoView = true; }
}

function installDom(t, elements) {
  const scrolls = [];
  globalThis.HTMLElement = FakeElement;
  globalThis.window = { innerHeight: 600, innerWidth: 1000 };
  globalThis.getComputedStyle = () => ({ visibility: "visible", display: "block", position: "static", cursor: "auto", overflowY: "visible" });
  globalThis.document = {
    body: {},
    scrollingElement: { scrollBy: (options) => scrolls.push(options.top) },
    contains: () => true,
    querySelectorAll: (selector) => (selector.includes(".card") ? elements : []),
  };
  t.after(() => {
    delete globalThis.HTMLElement;
    delete globalThis.window;
    delete globalThis.getComputedStyle;
    delete globalThis.document;
  });
  return scrolls;
}

const sidebar = (name, top) => new FakeElement(name, { left: 0, top, width: 60, height: 60, sidebar: true });

test("Down reaches cards below the screen instead of jumping to the sidebar", async (t) => {
  const card = new FakeElement("Continue Watching card", { left: 200, top: 300, height: 280 });
  const below = new FakeElement("Watchlist card", { left: 200, top: 900, height: 280 });
  const menu = [sidebar("Home", 100), sidebar("Library", 200), sidebar("Downloads", 700)];
  const scrolls = installDom(t, [...menu, card, below]);
  const nav = await import("../src/utils/gamepadSpatialNav.js?offscreen");
  nav.setGamepadFocus(card);
  nav.moveGamepadFocus("down");
  assert.equal(nav.getGamepadFocus(), below);
  assert.equal(below.scrolledIntoView, true);

  nav.moveGamepadFocus("down");
  assert.equal(nav.getGamepadFocus(), below, "nothing further down in the page: focus stays");
  assert.deepEqual(scrolls, [360], "and the page scrolls instead");

  nav.moveGamepadFocus("left");
  assert.ok(nav.getGamepadFocus().sidebar, "Left still goes to the sidebar");
});

test("Up and Down inside the sidebar stay in the sidebar", async (t) => {
  const home = sidebar("Home", 100);
  const library = sidebar("Library", 200);
  const card = new FakeElement("card", { left: 200, top: 260 });
  installDom(t, [home, library, card]);
  const { pickFocusTarget } = await import("../src/utils/gamepadSpatialNav.js?sidebar");
  assert.equal(pickFocusTarget(home, [home, library, card], "down"), library);
  assert.equal(pickFocusTarget(library, [home, library, card], "down"), null);
  assert.equal(pickFocusTarget(library, [home, library, card], "right"), card);
});

test("the first highlight goes to something on screen, not a card scrolled above it", async (t) => {
  const above = new FakeElement("scrolled past", { left: 200, top: -500 });
  const visible = new FakeElement("visible", { left: 200, top: 100 });
  installDom(t, [above, visible]);
  const nav = await import("../src/utils/gamepadSpatialNav.js?initial");
  nav.ensureInitialFocus();
  assert.equal(nav.getGamepadFocus(), visible);
});

test("with nothing highlighted (a page just opened), the first highlight goes to the page, not the sidebar", async (t) => {
  const logo = sidebar("Logo", 16);
  const home = sidebar("Home", 80);
  const card = new FakeElement("first card", { left: 120, top: 300 });
  const below = new FakeElement("card below", { left: 120, top: 450 });
  installDom(t, [logo, home, card, below]);
  const nav = await import("../src/utils/gamepadSpatialNav.js?page-first");
  nav.moveGamepadFocus("down");
  assert.equal(nav.getGamepadFocus(), card, "the first press only shows where you are");
  nav.moveGamepadFocus("down");
  assert.equal(nav.getGamepadFocus(), below);
});

test("the first highlight can still go to the sidebar when the page has nothing to focus", async (t) => {
  const home = sidebar("Home", 80);
  installDom(t, [home]);
  const nav = await import("../src/utils/gamepadSpatialNav.js?sidebar-only");
  nav.ensureInitialFocus();
  assert.equal(nav.getGamepadFocus(), home);
});

test("isTextField: OK focuses fields you type into and clicks every other input", async () => {
  const { isTextField } = await import("../src/utils/gamepadSpatialNav.js");
  const input = (type) => ({ tagName: "INPUT", getAttribute: () => type });
  for (const type of [null, "text", "search", "number", "TEXT"]) assert.equal(isTextField(input(type)), true, String(type));
  for (const type of ["color", "checkbox", "range", "file", "date", "button"]) assert.equal(isTextField(input(type)), false, type);
  assert.equal(isTextField({ tagName: "TEXTAREA" }), true);
  assert.equal(isTextField({ tagName: "SELECT" }), false);
  assert.equal(isTextField(null), false);
});
