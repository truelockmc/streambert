import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { mapRemoteKey, actionScript, run, noteConsoleMessage, isEditableFocused } = require("../src/ipc/remoteKeys.js");

// Fake webContents built from a frame tree. Each frame answers video actions
// with `video` and the centre-click script with `click` (true, false, or the
// index of the child iframe under the centre). Calls are logged by frame name.
function fakeWc(tree) {
  const calls = [];
  const all = [];
  const build = (spec) => {
    const node = {
      frames: [],
      executeJavaScript: async (s, gesture) => {
        const kind = s === actionScript("clickCentre") ? "click"
          : s === actionScript("hint") ? "hint"
          : s === actionScript("exitFullscreen") ? "fullscreen"
          : "video";
        calls.push([spec.name, kind, !!gesture]);
        if (spec.throws) throw new Error("detached");
        return spec[kind] ?? false;
      },
    };
    all.push(node);
    node.frames = (spec.children || []).map(build);
    return node;
  };
  const root = build(tree);
  root.framesInSubtree = all;
  return { calls, mainFrame: root };
}

test("play/pause with no video descends to the frame under the centre and clicks there, as a user gesture", async () => {
  const wc = fakeWc({
    name: "top", click: { src: "", i: 1 },
    children: [
      { name: "ad", click: true },
      { name: "player", click: { src: "", i: 0 }, children: [{ name: "poster", click: true }] },
    ],
  });
  await run(wc, "playPause");
  const clicks = wc.calls.filter((c) => c[1] === "click");
  assert.deepEqual(clicks, [["top", "click", true], ["player", "click", true], ["poster", "click", true]]);
});

test("centre click stops when the child index is unknown", async () => {
  const wc = fakeWc({ name: "top", click: 5 });
  await assert.doesNotReject(run(wc, "playPause"));
});

test("play/pause on a real video does not click", async () => {
  const wc = fakeWc({ name: "top", children: [{ name: "player", video: true }] });
  await run(wc, "playPause");
  assert.equal(wc.calls.filter((c) => c[1] === "click").length, 0);
});

test("play/pause fallback survives detached frames", async () => {
  const wc = fakeWc({ name: "top", throws: true, children: [{ name: "x", throws: true }] });
  await assert.doesNotReject(run(wc, "playPause"));
});

test("centre click over an iframe returns that iframe's index", () => {
  const w1 = {}, w2 = {};
  const doc = { elementFromPoint: () => ({ tagName: "IFRAME", contentWindow: w2 }) };
  const r = new Function("innerWidth", "innerHeight", "document", "window",
    `return ${actionScript("clickCentre")}`)(1280, 720, doc, { frames: [w1, w2] });
  assert.deepEqual(r, { src: "", i: 1 });
});

test("centre click skips tiny or hidden frames (trackers, ads)", () => {
  let clicked = false;
  const doc = { elementFromPoint: () => ({ tagName: "DIV", dispatchEvent: () => (clicked = true) }) };
  const runClick = (w, h) =>
    new Function("innerWidth", "innerHeight", "document", "window", "MouseEvent", "PointerEvent",
      `return ${actionScript("clickCentre")}`)(w, h, doc, {}, function () {}, function () {});
  assert.equal(runClick(1, 1), false);
  assert.equal(runClick(0, 0), false);
  assert.equal(clicked, false);
  assert.equal(runClick(1280, 720), true);
  assert.equal(clicked, true);
});

test("seek with no video does not click", async () => {
  const wc = fakeWc({ name: "top" });
  await run(wc, "seekForward");
  assert.equal(wc.calls.filter((c) => c[1] === "click").length, 0);
});

const m = (key, rep = false, type = "keyDown") =>
  mapRemoteKey({ type, key, isAutoRepeat: rep }, true);

test("disabled mode never handles keys", () => {
  for (const key of ["ArrowLeft", " ", "Enter", "Escape"])
    assert.equal(
      mapRemoteKey({ type: "keyDown", key, isAutoRepeat: false }, false),
      null,
      key,
    );
});

test("player key mapping", () => {
  assert.equal(m("Enter"), "playPause");
  assert.equal(m(" "), "playPause");
  assert.equal(m("ArrowLeft"), "seekBack");
  assert.equal(m("ArrowRight", true), "seekForward");
  assert.equal(m("ArrowDown"), "downPress");
  assert.equal(m("ArrowUp"), null);
  for (const k of ["Escape", "Backspace", "GoBack", "BrowserBack"])
    assert.equal(m(k), "back", k);
});

test("held Down is swallowed (no accidental exit)", () => {
  assert.equal(m("ArrowDown", true), "ignore");
});

test("held play/pause and back are swallowed; keyUp ignored", () => {
  assert.equal(m("Enter", true), "ignore");
  assert.equal(m(" ", true), "ignore");
  assert.equal(m("Escape", true), "ignore");
  assert.equal(m("ArrowLeft", false, "keyUp"), null);
});

test("unrelated keys pass through to the page", () => {
  assert.equal(m("f"), null);
  assert.equal(m("m"), null);
});

test("action scripts are self-contained expressions", () => {
  for (const a of ["playPause", "seekBack", "seekForward", "exitFullscreen", "clickCentre", "hint"])
    assert.doesNotThrow(() => new Function(`return ${actionScript(a)}`), a);
});

test("seek script clamps to the video's range", () => {
  const video = { currentTime: 5, duration: 100, paused: false, readyState: 4, getBoundingClientRect: () => ({ width: 1280, height: 720 }) };
  const doc = { querySelector: () => video, querySelectorAll: () => [video], documentElement: { appendChild() {} }, createElement: () => ({ style: {} }) };
  new Function("document", `return ${actionScript("seekBack")}`)(doc);
  assert.equal(video.currentTime, 0);
  video.currentTime = 95;
  new Function("document", `return ${actionScript("seekForward")}`)(doc);
  assert.equal(video.currentTime, 100);
});

test("scripts report false when the frame has no video", () => {
  const doc = { querySelector: () => null, querySelectorAll: () => [], fullscreenElement: null };
  for (const a of ["playPause", "seekForward", "exitFullscreen", "hint"])
    assert.equal(new Function("document", `return ${actionScript(a)}`)(doc), false, a);
});

test("Down once shows a hint; Down again within 2s goes back", async () => {
  const wc = fakeWc({ name: "top", children: [{ name: "player", video: true }] });
  const sent = [];
  const backTo = { webContents: { send: (c) => sent.push(c) }, isDestroyed: () => false };
  await run(wc, "downPress", 1000, () => backTo);
  assert.deepEqual(sent, []);
  assert.ok(wc.calls.some((c) => c[1] === "hint"), "hint shown");
  await run(wc, "downPress", 2500, () => backTo);
  assert.deepEqual(sent, ["player-remote-back"]);
});

test("two Downs more than 2s apart only show the hint", async () => {
  const wc = fakeWc({ name: "top", children: [{ name: "player", video: true }] });
  const sent = [];
  const backTo = { webContents: { send: (c) => sent.push(c) }, isDestroyed: () => false };
  await run(wc, "downPress", 10000, () => backTo);
  await run(wc, "downPress", 12500, () => backTo);
  assert.deepEqual(sent, []);
});

// ── review fixes ──────────────────────────────────────────────────────────
test("keys with Ctrl/Alt/Meta pass through to the page", () => {
  for (const mod of ["control", "alt", "meta"])
    assert.equal(mapRemoteKey({ type: "keyDown", key: "ArrowLeft", isAutoRepeat: false, [mod]: true }, true), null, mod);
});

test("while a text box in the player page has focus, keys pass through", () => {
  for (const key of [" ", "Enter", "Backspace", "ArrowLeft", "ArrowDown", "Escape"])
    assert.equal(mapRemoteKey({ type: "keyDown", key, isAutoRepeat: false }, true, { editable: true }), null, key);
});

test("player pages report text-box focus through a console marker", () => {
  const wc = {};
  assert.equal(isEditableFocused(wc), false);
  noteConsoleMessage(wc, "__sb_editable:1");
  assert.equal(isEditableFocused(wc), true);
  noteConsoleMessage(wc, "some other log");
  assert.equal(isEditableFocused(wc), true);
  noteConsoleMessage(wc, "__sb_editable:0");
  assert.equal(isEditableFocused(wc), false);
});

function fakeDoc(videos) {
  return { querySelectorAll: () => videos, querySelector: () => videos[0] || null,
    getElementById: () => null, createElement: () => ({ style: {} }), documentElement: { appendChild() {} } };
}
const vid = (w, h, extra = {}) => ({ getBoundingClientRect: () => ({ width: w, height: h }), readyState: 4, currentSrc: "x",
  paused: true, currentTime: 0, duration: 100, volume: 1, play() { this.paused = false; }, pause() { this.paused = true; }, ...extra });
const runVideo = (action, doc) =>
  new Function("document", "setTimeout", "clearTimeout", "return " + actionScript(action))(doc, () => 0, () => 0);

test("play/pause skips tiny hidden ad videos and acts on the real player", () => {
  const ad = vid(1, 1), real = vid(1280, 720);
  assert.equal(runVideo("playPause", fakeDoc([ad, real])), true);
  assert.equal(ad.paused, true);
  assert.equal(real.paused, false);
});

test("a video with no source yet does not count (poster click is tried instead)", () => {
  const empty = vid(1280, 720, { readyState: 0, currentSrc: "" });
  assert.equal(runVideo("playPause", fakeDoc([empty])), false);
});

test("centre click over an iframe reports its address", () => {
  const doc = { elementFromPoint: () => ({ tagName: "IFRAME", src: "https://player.example/embed", contentWindow: {} }) };
  const r = new Function("innerWidth", "innerHeight", "document", "window",
    "return " + actionScript("clickCentre"))(1280, 720, doc, { frames: [] });
  assert.deepEqual(r, { src: "https://player.example/embed", i: -1 });
});

test("centre click enters the child frame whose url matches, whatever the order", async () => {
  const calls = [];
  const mk = (name, url, answer, children = []) => ({ name, url, frames: children,
    executeJavaScript: async (s) => { calls.push(name); return s === actionScript("clickCentre") ? answer : false; } });
  const player = mk("player", "https://player.example/embed", true);
  const ad = mk("ad", "https://ads.example/x", true);
  // index 0 would be the ad in Electron's order; the url must win
  const top = mk("top", "https://site", { src: "https://player.example/embed", i: 0 }, [ad, player]);
  top.framesInSubtree = [top, ad, player];
  await run({ mainFrame: top }, "playPause");
  const clickedAfterTop = calls.slice(calls.lastIndexOf("top") + 1);
  assert.deepEqual(clickedAfterTop, ["player"]);
});
