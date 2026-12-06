import assert from "node:assert/strict";
import { test } from "node:test";
import { dashLevels } from "../src/web/dashLevels.js";
import { pickPreferredLevel, preferredQualityHeight } from "../src/web/preferredQuality.js";

test("preferred quality parses auto, numbers and numeric strings", () => {
  assert.equal(preferredQualityHeight("auto"), 0);
  assert.equal(preferredQualityHeight(null), 0);
  assert.equal(preferredQualityHeight(""), 0);
  assert.equal(preferredQualityHeight(720), 720);
  assert.equal(preferredQualityHeight("1080"), 1080);
  assert.equal(preferredQualityHeight(0), 0);
  assert.equal(preferredQualityHeight("nope"), 0);
});

test("pickPreferredLevel uses the highest level at or below the preference", () => {
  const levels = [{ height: 480 }, { height: 720 }, { height: 1080 }];
  assert.equal(pickPreferredLevel(levels, 1080), 2);
  assert.equal(pickPreferredLevel(levels, 720), 1);
  assert.equal(pickPreferredLevel(levels, 999), 1);
  assert.equal(pickPreferredLevel(levels, 360), 0);
});

test("pickPreferredLevel stays on the lowest level when all levels are above the preference", () => {
  assert.equal(pickPreferredLevel([{ height: 1080 }, { height: 720 }], 480), 1);
});

test("pickPreferredLevel works with sorted DASH levels and skips unusable entries", () => {
  const levels = dashLevels([
    { height: 480, bandwidth: 1 },
    { height: 1080, bandwidth: 5 },
    { height: 0, bandwidth: 2 },
  ]);
  assert.equal(pickPreferredLevel(levels, 720), 1);
  assert.equal(pickPreferredLevel(levels, 1080), 0);
  assert.equal(pickPreferredLevel([{}, { height: 720 }], 720), 1);
  assert.equal(pickPreferredLevel([], 720), -1);
  assert.equal(pickPreferredLevel(levels, 0), -1);
});
