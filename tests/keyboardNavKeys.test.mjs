import { test } from "node:test";
import assert from "node:assert/strict";
import { mapNavKey } from "../src/utils/keyboardNavKeys.js";

const k = (key, repeat = false, inEditable = false) =>
  mapNavKey({ key, repeat, inEditable });

test("arrows map to directions", () => {
  assert.equal(k("ArrowUp"), "up");
  assert.equal(k("ArrowDown"), "down");
  assert.equal(k("ArrowLeft"), "left");
  assert.equal(k("ArrowRight", true), "right");
});

test("Enter selects, back keys go back", () => {
  assert.equal(k("Enter"), "select");
  for (const key of ["Escape", "Backspace", "GoBack", "BrowserBack"])
    assert.equal(k(key), "back", key);
});

test("held select/back are swallowed, not re-fired", () => {
  assert.equal(k("Enter", true), "ignore");
  assert.equal(k("Escape", true), "ignore");
  assert.equal(k("Backspace", true), "ignore");
});

test("held keys in text fields still type", () => {
  assert.equal(k("Backspace", true, true), null);
  assert.equal(k("Enter", true, true), null);
});

test("text fields keep their keys", () => {
  for (const key of ["ArrowLeft", "ArrowRight", "Backspace", "Enter"])
    assert.equal(k(key, false, true), null, key);
  assert.equal(k("ArrowDown", false, true), "down");
  assert.equal(k("ArrowUp", false, true), "up");
  assert.equal(k("Escape", false, true), "back");
});

test("other keys ignored", () => {
  assert.equal(k("a"), null);
  assert.equal(k(" "), null);
});
