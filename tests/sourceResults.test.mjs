import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SOURCES, buildSourceUrl, loadingFieldsEqual, loadSources, resetStatusOnEdit } from "../src/shared/sources.js";
import { applyTestResult, planSourceEdits, rowHasLoadingEdits, storeTestResult, testAllSummary } from "../src/utils/sourceList.js";

const find = (id) => DEFAULT_SOURCES.find((source) => source.id === id);
const vidfast = find("vidfast");

test("new built-in sources use the planned templates and statuses", () => {
  const title = { kind: "tv", id: "1396", season: "1", episode: "2" };
  assert.equal(buildSourceUrl(find("vidy"), title), "https://www.vidy.st/tv/1396/1/2?autoplay=true");
  assert.equal(buildSourceUrl(find("embedwave"), title), "https://embedwave.cc/embed/tv/1396/1/2");
  assert.equal(buildSourceUrl(find("viduki"), title), "https://www.viduki.net/1/tv/1396/1/2");
  assert.equal(buildSourceUrl(find("moviesapi"), title), "https://moviesapi.to/tv/1396/1/2");
  assert.equal(find("moviesapi").web.tv, "untested");
  assert.equal(find("vidy").web.testedAt, Date.UTC(2026, 10, 27));
});

test("loading test reasons preserves valid failed results and tolerates older data", () => {
  const web = { movie: "failed", tv: "works", anime: "failed" };
  assert.deepEqual(loadSources([{ ...vidfast, web }])[0].web.reasons, {});
  assert.deepEqual(loadSources([{ ...vidfast, web: { ...web, reasons: "junk" } }])[0].web.reasons, {});
  const reasons = { movie: "timed out", tv: "no stream found", anime: "x".repeat(101) };
  const [loaded] = loadSources([{ ...vidfast, web: { ...web, reasons } }]);
  assert.deepEqual(loaded.web.reasons, { movie: "timed out" });
  assert.equal(loaded.web.anime, "failed");
});

test("editing a template clears only the affected result and a passing test clears its reason", () => {
  const failures = { movie: { status: "failed", reason: "timed out" }, tv: { status: "failed", reason: "timed out" } };
  const tested = applyTestResult(vidfast, failures, 7);
  const changed = { ...tested, tvUrl: "https://example.com/tv/{id}/{season}/{episode}" };
  assert.equal(loadingFieldsEqual(tested, changed, "movie"), true);
  assert.equal(loadingFieldsEqual(tested, changed), false);
  assert.deepEqual(resetStatusOnEdit(tested, changed).web.reasons, { movie: "timed out" });
  assert.deepEqual(applyTestResult(tested, { movie: { status: "works" } }, 8).web.reasons, { tv: "timed out" });
});

test("test completion updates only the stored result for matching loading fields", () => {
  const stored = [vidfast, find("vidy")];
  const tested = applyTestResult(vidfast, { movie: { status: "failed", reason: "timed out" } }, 9);
  const renamed = { ...tested, label: "Renamed" };
  const next = storeTestResult(stored, renamed);
  assert.equal(next[0].label, vidfast.label);
  assert.equal(next[0].web, tested.web);
  assert.equal(next[1], stored[1]);
  assert.equal(rowHasLoadingEdits(renamed, stored), false);
  for (const entry of [{ ...tested, clickFirst: "#play" }, { ...tested, id: "new" }]) {
    assert.equal(rowHasLoadingEdits(entry, stored), true);
    assert.equal(storeTestResult(stored, entry), null);
  }
});

test("source autosave preserves remote edits and saves valid rows alongside invalid drafts", () => {
  const second = find("vidy");
  const remote = {
    ...applyTestResult(vidfast, { movie: { status: "works" } }, 20),
    label: "Renamed remotely",
  };
  const baseline = [{ rowKey: 1, source: vidfast }, { rowKey: 2, source: second }];
  const draft = [
    { ...second, rowKey: 2, enabled: false },
    { ...vidfast, rowKey: 1, movieUrl: "invalid" },
  ];
  const first = planSourceEdits(baseline, draft, [remote, second]);
  assert.deepEqual(first.errors, [{ rowKey: 1, field: "movieUrl", message: "invalidUrl" }]);
  assert.deepEqual(first.list, [{ ...second, enabled: false }, remote]);
  const corrected = planSourceEdits(first.rows, [
    draft[0], { ...draft[1], movieUrl: "https://example.com/{id}" },
  ], first.list);
  assert.deepEqual(corrected.errors, []);
  assert.equal(corrected.list[1].web.movie, "untested");
  assert.equal(corrected.list[1].label, "Renamed remotely");
});

test("Test all counts sources and reports request errors as failed", () => {
  const results = [
    { id: "a", result: { movie: { status: "works" }, tv: { status: "failed" } } },
    { id: "b", result: { movie: { status: "failed" } } },
    { id: "c", result: { error: "Invalid source" } },
  ];
  assert.deepEqual(testAllSummary(results), { tested: 3, works: 1, failed: 2 });
});

import { exportSources, parseSourceImport, importSources, importSummary } from "../src/utils/sourceList.js";
import { validateSource as validate } from "../src/shared/sources.js";

test("export leaves out test results and import validates the file", () => {
  const file = exportSources(DEFAULT_SOURCES.slice(0, 3));
  assert.equal(file.app, "streambert");
  assert.equal(file.type, "sources");
  assert.equal("web" in file.sources[0], false);
  const parsed = parseSourceImport(JSON.stringify({ ...file, sources: [...file.sources, { id: "bad id", label: "" }, file.sources[0]] }));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.sources.map(({ id }) => id), ["vidsrc", "vidfast", "vidlove"]);
  assert.equal(parsed.invalid, 2);
  assert.equal(parsed.sources[1].web.movie, "untested");
  assert.equal(parseSourceImport("{").error, "notJson");
  assert.equal(parseSourceImport(JSON.stringify({ saved: [] })).error, "notSources");
  assert.equal(parseSourceImport(JSON.stringify({ ...file, version: 99 })).error, "newerVersion");
  assert.equal(parseSourceImport(JSON.stringify({ ...file, sources: [] })).error, "empty");
});

test("import adds and updates by id, or replaces the list", () => {
  const vidfast = DEFAULT_SOURCES.find((s) => s.id === "vidfast");
  const mine = [vidfast, DEFAULT_SOURCES.find((s) => s.id === "aether")];
  const fresh = { ...validate({ id: "mysite", label: "My site", movieUrl: "https://my.site/m/{id}" }).source };
  const renamed = { ...validate({ ...vidfast, label: "Vidfast 2", web: undefined }).source };
  const moved = { ...validate({ ...vidfast, movieUrl: "https://vidfast.pro/movie/{id}", web: undefined }).source };
  assert.deepEqual(importSummary(mine, [renamed, fresh]), { added: 1, updated: 1 });
  const merged = importSources(mine, [renamed, fresh], "merge");
  assert.deepEqual(merged.map(({ id, label }) => [id, label]), [["vidfast", "Vidfast 2"], ["aether", "Aether"], ["mysite", "My site"]]);
  assert.equal(merged[0].web.movie, "works"); // same addresses keep their result
  assert.equal(importSources(mine, [moved], "merge")[0].web.movie, "untested");
  assert.deepEqual(importSources(mine, [fresh], "replace").map(({ id }) => id), ["mysite"]);
});
