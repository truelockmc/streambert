import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import authModule from "../src/server/auth.js";
import streamsModule from "../src/server/streams.js";
import sourceTestModule from "../src/server/sourceTest.js";
import { DEFAULT_SOURCES } from "../src/shared/sources.js";

const { createAuth } = authModule;
const { createStreamRegistry, createStreamHandler, signedStreamPath } = streamsModule;
const { createSourceTester } = sourceTestModule;
const mpd = `<MPD><Period><AdaptationSet contentType="video">
  <SegmentTemplate initialization="init-$RepresentationID$.m4s" media="chunk-$Number%05d$.m4s" startNumber="3"/>
  <Representation id="v1"/>
</AdaptationSet></Period></MPD>`;

async function serve(t, handler) {
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + server.address().port;
}

test("signed DASH manifest, cross-host base, range requests and raw path validation", async (t) => {
  const requests = [];
  const segments = await serve(t, (req, res) => {
    requests.push([req.url, req.headers.referer, req.headers.range]);
    res.writeHead(206, { "Content-Range": "bytes 0-2/5" }).end("abc");
  });
  const cdn = await serve(t, (req, res) => {
    requests.push([req.url, req.headers.referer, req.headers.range]);
    if (req.url === "/manifest.mpd") res.writeHead(302, { Location: "/a/manifest.mpd" }).end();
    else res.end(mpd.replace("<MPD>", `<MPD><BaseURL>${segments}/video/</BaseURL>`));
  });
  let time = 1000;
  const auth = createAuth({ password: "test", secret: Buffer.alloc(32), now: () => time });
  const streams = createStreamRegistry({ now: () => 1000 });
  const entry = streams.add({ kind: "dash", url: cdn + "/manifest.mpd", headers: { referer: "https://player.example/" } });
  const handle = createStreamHandler({ streams, auth, authorizeUrl: async (target) => ({ url: new URL(target) }) });
  const proxy = await serve(t, async (req, res) => {
    if (!await handle(req, res, { url: new URL(req.url, proxy), signedIn: req.headers.cookie === "signed" })) {
      res.writeHead(404).end();
    }
  });
  const manifest = signedStreamPath(entry, auth);
  const response = await fetch(proxy + manifest, { headers: { Range: "bytes=0-3" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/dash+xml");
  assert.equal(requests.at(-1)[2], undefined);
  const output = await response.text();
  const [, address] = output.match(/<BaseURL>([^<]+)<\/BaseURL>/);
  assert.equal(address, manifest.replace("index.mpd", "b/b0/"));
  const segment = await fetch(proxy + address + "chunk-00003.m4s?token=a%2Fb", { headers: { Range: "bytes=0-2" } });
  assert.equal(segment.status, 206);
  assert.equal(segment.headers.get("content-range"), "bytes 0-2/5");
  assert.equal(await segment.text(), "abc");
  assert.deepEqual(requests.at(-1), ["/video/chunk-00003.m4s?token=a%2Fb", "https://player.example/", "bytes=0-2"]);

  const count = requests.length;
  for (const rest of ["../x", "%2e%2e/x", "a//b", "/x", "https:%2f%2fevil", "%252e%252e/x", "a%5cb", "a%00b"]) {
    const status = await new Promise((resolve, reject) => {
      http.get(proxy, { path: address + rest }, (reply) => { reply.resume(); resolve(reply.statusCode); }).on("error", reject);
    });
    assert.equal(status, 404, rest);
  }
  assert.equal(requests.length, count);
  const tampered = manifest.replace(/\.[\da-f]+\//, ".bad/");
  assert.equal((await fetch(proxy + tampered)).status, 403);
  assert.equal((await fetch(proxy + tampered, { headers: { Cookie: "signed" } })).status, 200);
  time += 7 * 3600 * 1000;
  assert.equal((await fetch(proxy + manifest)).status, 403);
});

test("DASH test replays initialization and media and rejects live and protected manifests", async () => {
  const calls = [];
  let text = mpd;
  const tester = createSourceTester({
    resolve: async () => ({ kind: "dash", url: "https://cdn.example/manifest.mpd", headers: { origin: "https://player.example" } }),
    fetch: async (url, headers, { range }) => {
      calls.push([url, headers.Origin, range]);
      return range ? { status: 206 } : { status: 200, url: "https://cdn.example/a/manifest.mpd", text: async () => text };
    },
  });
  const source = { ...DEFAULT_SOURCES.find(({ id }) => id === "vidfast"), tvUrl: null };
  assert.deepEqual(await tester.test(source), { movie: { status: "works" } });
  assert.deepEqual(calls.slice(1), [
    ["https://cdn.example/a/init-v1.m4s", "https://player.example", "bytes=0-1023"],
    ["https://cdn.example/a/chunk-00003.m4s", "https://player.example", "bytes=0-1023"],
  ]);
  for (const [root, reason] of [
    ['<MPD type="dynamic">', "live stream, not supported"],
    ["<MPD><ContentProtection/>", "protected stream, not supported"],
  ]) {
    text = mpd.replace("<MPD>", root);
    assert.deepEqual(await tester.test(source), { movie: { status: "failed", reason } });
  }
  assert.equal(calls.length, 5);
});
