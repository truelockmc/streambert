import assert from "node:assert/strict";
import { test } from "node:test";
import { bufferedAhead, bufferedRanges } from "../src/web/bufferedRanges.js";

function ranges(...pairs) {
  return {
    length: pairs.length,
    start: (index) => pairs[index][0],
    end: (index) => pairs[index][1],
  };
}

test("buffered ranges are clamped to the video and skip empty ones", () => {
  assert.deepEqual(bufferedRanges(ranges([0, 30], [40, 40], [-5, 5], [50, 80], [NaN, 10]), 60), [
    { start: 0, end: 30 },
    { start: 0, end: 5 },
    { start: 50, end: 60 },
  ]);
});

test("live or unknown durations have nothing to draw on the timeline", () => {
  assert.deepEqual(bufferedRanges(ranges([0, Infinity]), Infinity), []);
  assert.deepEqual(bufferedRanges(ranges([0, 30]), 0), []);
  assert.deepEqual(bufferedRanges(null, 60), []);
});

test("bufferedAhead counts only the contiguous buffer from the current position", () => {
  const ranges = [{ start: 0, end: 30 }, { start: 45, end: 60 }];
  assert.equal(bufferedAhead(ranges, 10), 20);
  assert.equal(bufferedAhead(ranges, 35), 0);
  assert.equal(bufferedAhead(ranges, 50), 10);
  assert.equal(bufferedAhead(ranges, 60), 0);
  assert.equal(bufferedAhead(ranges, NaN), 0);
});
