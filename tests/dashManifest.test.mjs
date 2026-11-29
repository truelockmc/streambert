import assert from "node:assert/strict";
import { test } from "node:test";
import manifest from "../src/server/dashManifest.js";

const { inspectManifest, rewriteManifest, firstSegmentUrls } = manifest;
const address = "https://cdn.example/a/manifest.mpd";
const mpd = `<?xml version="1.0"?><MPD type="static">
  <Period><AdaptationSet mimeType="video/mp4">
    <SegmentTemplate initialization="init-$RepresentationID$.m4s" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="3"/>
    <Representation id="v1" bandwidth="800000"/>
  </AdaptationSet></Period>
</MPD>`;

test("inspect requires an MPD root and rejects live and protected streams", () => {
  assert.deepEqual(inspectManifest(mpd), { ok: true });
  assert.equal(inspectManifest(mpd.replace("static", "dynamic")).reason, "live stream, not supported");
  assert.equal(inspectManifest(mpd.replace("<Period>", "<Period><ContentProtection/>")).reason, "protected stream, not supported");
  assert.equal(inspectManifest("<html><MPD/></html>").reason, "no stream found");
  assert.equal(inspectManifest("<MPD><!-- <ContentProtection/> --></MPD>").ok, true);
});

test("rejects manifest features that fetch resources outside the signed media paths", () => {
  assert.equal(inspectManifest('<MPD><Period xlink:href="https://example.org/period"/></MPD>').reason, "stream format not supported");
  assert.equal(inspectManifest('<MPD><ContentSteering>https://example.org/steering</ContentSteering></MPD>').reason, "stream format not supported");
});

test("rewrites nested BaseURLs, parent-relative and absolute URLs and keeps DASH templates", () => {
  const folders = [];
  const baseFor = (folder) => `/proxy/${folders.push(folder)}/`;
  const out = rewriteManifest(mpd, address, baseFor);
  assert.match(out, /<BaseURL>\/proxy\/1\/<\/BaseURL>/);
  assert.match(out, /media="chunk-\$RepresentationID\$-\$Number%05d\$\.m4s"/);
  assert.deepEqual(folders, ["https://cdn.example/a/"]);
  folders.length = 0;
  const nested = mpd.replace("<Period>", "<BaseURL>https://other.example/v/</BaseURL><Period><BaseURL>low/</BaseURL>")
    .replace('media="chunk', 'media="https://segments.example/x/chunk')
    .replace('.m4s" startNumber', '.m4s?a=1&amp;b=2" startNumber')
    .replace('initialization="init', 'initialization="../init');
  const rewritten = rewriteManifest(nested, address, baseFor);
  assert.match(rewritten, /<BaseURL>\/proxy\/1\/<\/BaseURL><Period><BaseURL>\/proxy\/2\/<\/BaseURL>/);
  assert.match(rewritten, /initialization="\/proxy\/3\/init-\$RepresentationID\$\.m4s"/);
  assert.match(rewritten, /media="\/proxy\/4\/chunk-\$RepresentationID\$-\$Number%05d\$\.m4s\?a=1&amp;b=2"/);
  assert.deepEqual(folders, [
    "https://other.example/v/", "https://other.example/v/low/", "https://other.example/v/", "https://segments.example/x/",
  ]);
});

test("selects the first video representation and expands inherited number and timeline templates", () => {
  assert.deepEqual(firstSegmentUrls(mpd, address), {
    init: "https://cdn.example/a/init-v1.m4s", media: "https://cdn.example/a/chunk-v1-00003.m4s",
  });
  const timeline = mpd.replace("<Period>", '<Period><AdaptationSet mimeType="audio/mp4"><Representation/></AdaptationSet>')
    .replace('startNumber="3"/>', '><SegmentTimeline><S t="900" d="100"/></SegmentTimeline></SegmentTemplate>')
    .replace("$Number%05d$", "$Time$");
  assert.equal(firstSegmentUrls(timeline, address).media, "https://cdn.example/a/chunk-v1-900.m4s");
});

test("resolves SegmentList and single-file representations", () => {
  const wrap = (body) => `<MPD><Period><AdaptationSet><Representation>${body}</Representation></AdaptationSet></Period></MPD>`;
  const list = wrap('<BaseURL>video/</BaseURL><SegmentList><Initialization sourceURL="init"/><SegmentURL media="first"/></SegmentList>');
  assert.deepEqual(firstSegmentUrls(list, address), {
    init: "https://cdn.example/a/video/init", media: "https://cdn.example/a/video/first",
  });
  assert.deepEqual(firstSegmentUrls(wrap("<BaseURL>video.mp4</BaseURL>"), address), {
    init: null, media: "https://cdn.example/a/video.mp4",
  });
});
