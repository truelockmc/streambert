import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseEnvDefaults } = require("../src/ipc/envDefaults.js");

test("desktop defaults when env is empty", () => {
  assert.deepEqual(parseEnvDefaults({}), { zoom: 1, dragScroll: false });
});

test("STREAMBERT_ZOOM accepted within 0.5-3", () => {
  assert.equal(parseEnvDefaults({ STREAMBERT_ZOOM: "1.5" }).zoom, 1.5);
  assert.equal(parseEnvDefaults({ STREAMBERT_ZOOM: "0.5" }).zoom, 0.5);
  assert.equal(parseEnvDefaults({ STREAMBERT_ZOOM: "3" }).zoom, 3);
});

test("invalid or out-of-range zoom falls back to 1", () => {
  for (const z of ["abc", "0", "0.4", "3.5", "-1", ""])
    assert.equal(parseEnvDefaults({ STREAMBERT_ZOOM: z }).zoom, 1, z);
});

test("STREAMBERT_DRAG_SCROLL=1 turns drag-to-scroll on", () => {
  assert.equal(parseEnvDefaults({ STREAMBERT_DRAG_SCROLL: "1" }).dragScroll, true);
  assert.equal(parseEnvDefaults({ STREAMBERT_DRAG_SCROLL: "0" }).dragScroll, false);
});
