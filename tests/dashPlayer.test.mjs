import assert from "node:assert/strict";
import { test } from "node:test";
import { dashLevels } from "../src/web/dashLevels.js";
import { externalLinks } from "../src/web/externalLinks.js";

test("DASH levels sort by height and retain the representation indexes", () => {
  assert.deepEqual(dashLevels([{ height: 480, bandwidth: 1 }, { height: 1080, bandwidth: 5 }]), [
    { index: 1, height: 1080, bitrate: 5 },
    { index: 0, height: 480, bitrate: 1 },
  ]);
});

test("DASH links use the Android MIME type and offer VLC on iOS and desktop", () => {
  const url = "https://h.example/s/x/t/1.ab/index.mpd";
  assert.match(externalLinks(url, { userAgent: "Android 14", kind: "dash" })[0].href, /type=application\/dash\+xml;/);
  assert.deepEqual(externalLinks(url, { userAgent: "iPhone", kind: "dash" }).map(({ label }) => label), ["VLC"]);
  assert.deepEqual(externalLinks(url, { userAgent: "Windows", kind: "dash" }), [{ label: "VLC", href: "vlc://" + url }]);
});
