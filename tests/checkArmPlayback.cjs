const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const origin = process.env.SB_TEST_ORIGIN || "http://127.0.0.1:18085";
const container = process.env.SB_TEST_CONTAINER || "streambert-web-arm64-verify";

function post(at, body, cookie) {
  return fetch(origin + at, {
    method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
  });
}

async function run() {
  const login = await post("/api/login", { password: "streambert-runtime-smoke" });
  assert.equal(login.status, 204);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const reply = await post("/api/play/hianime", { sourceId: "hianime", args: { title: "Cowboy Bebop", seasonNumber: 1, episodeNumber: 1 } }, cookie);
  assert.equal(reply.status, 200);
  const { external } = await reply.json();
  const address = new URL(external);
  assert.match(address.pathname, /\.m3u8$/);
  const input = "http://127.0.0.1:8080" + address.pathname + address.search;
  const proc = spawn("docker", [
    "exec", "--user", "streambert", container,
    "ffmpeg", "-hide_banner", "-v", "error", "-rw_timeout", "10000000",
    "-i", input, "-map", "0:v:0", "-t", "4", "-f", "null", "-", "-nostats", "-progress", "pipe:1",
  ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "", errors = "";
  proc.stdout.on("data", (chunk) => output += chunk);
  proc.stderr.on("data", (chunk) => errors += chunk);
  const timer = setTimeout(() => proc.kill(), 55000);
  const [code] = await new Promise((resolve, reject) => {
    proc.once("error", reject);
    proc.once("exit", (...args) => resolve(args));
  });
  clearTimeout(timer);
  if (code !== 0) {
    throw new Error("FFmpeg exited " + code + " " + errors.replace(/https?:\/\/[^\s']+/g, "[stream URL]").slice(0, 550));
  }
  const frames = Math.max(...[...output.matchAll(/^frame=(\d+)$/gm)].map((match) => Number(match[1])));
  assert.ok(frames > 0);
  console.log("ARM64 FFmpeg decoded " + frames + " frames from the signed live HiAnime link.");
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
