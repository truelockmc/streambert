const assert = require("node:assert/strict");
const { setTimeout: sleep } = require("node:timers/promises");

const origin = process.env.SB_TEST_ORIGIN || "http://127.0.0.1:18081";
const samples = [
  ["VidFast movie", { sourceId: "vidfast", mediaType: "movie", id: 550 }],
  ["VidFast TV", { sourceId: "vidfast", mediaType: "tv", id: 1396, season: 1, episode: 1 }],
  ["Aether movie", { sourceId: "aether", mediaType: "movie", id: 550 }],
  ["Aether TV", { sourceId: "aether", mediaType: "tv", id: 1396, season: 1, episode: 1 }],
  ["VidNest TV", { sourceId: "vidnest", mediaType: "tv", id: 1396, season: 1, episode: 1 }],
  ["HiAnime", { sourceId: "hianime", args: { title: "Cowboy Bebop", seasonNumber: 1, episodeNumber: 1 } }],
];
const post = (path, value, headers = {}) => fetch(origin + path, {
  method: "POST", headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value), signal: AbortSignal.timeout(45000),
});

async function verifyMedia(external) {
  let playlistUrl = external;
  const playlist = async () => {
    const response = await fetch(playlistUrl, { signal: AbortSignal.timeout(18000) });
    assert.equal(response.status, 200);
    const result = await response.text();
    assert.match(result, /^#EXTM3U/);
    return result;
  };
  let body = await playlist();
  if (body.includes("#EXT-X-STREAM-INF")) {
    const variant = body.match(/#EXT-X-STREAM-INF:[^\n]*\n([^\n]+)/)?.[1].trim();
    assert.ok(variant);
    playlistUrl = new URL(variant, playlistUrl);
    body = await playlist();
  }
  const segments = body.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  assert.ok(segments.length > 1);
  for (const index of [0, Math.floor(segments.length / 2)]) {
    const segment = await fetch(new URL(segments[index], playlistUrl), { signal: AbortSignal.timeout(18000) });
    assert.equal(segment.status, 200);
    const reader = segment.body.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    assert.ok(value?.length > 0);
  }
}

async function run() {
  const deadline = Date.now() + 25000;
  let ok = false;
  while (!ok && Date.now() < deadline) {
    ok = await fetch(origin + "/login").then((response) => response.ok).catch(() => false);
    if (!ok) await sleep(300);
  }
  assert.ok(ok, "The server did not start");
  const login = await post("/api/login", { password: "streambert-runtime-smoke" });
  assert.equal(login.status, 204);
  const headers = { cookie: login.headers.get("set-cookie").split(";")[0] };
  const pending = new Set();
  for (const [label, sample] of samples.filter(([name]) => !process.env.SB_TEST_SOURCE || name === process.env.SB_TEST_SOURCE)) {
    const test = (async () => {
      const response = await post("/api/play/" + (sample.args ? "hianime" : "resolve"), sample, headers);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Status ${response.status}`);
      assert.equal(result.kind, "hls");
      assert.equal((await fetch(origin + result.src.split("?")[0])).status, 403);
      await verifyMedia(result.external);
      console.log(`${label}: signed playlist and first/midpoint segments passed`);
    })().catch((error) => {
      console.error(`${label}: ${error.message}`);
      process.exitCode = 1;
    });
    pending.add(test);
    void test.then(() => pending.delete(test));
    if (pending.size >= 2) await Promise.race(pending);
  }
  await Promise.all(pending);
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
