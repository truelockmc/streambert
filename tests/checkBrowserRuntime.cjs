const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { app, BrowserWindow } = require("electron");

const root = path.resolve(__dirname, "..");
const address = process.env.SB_TEST_ORIGIN || "http://127.0.0.1:18080";
const password = "streambert-runtime-smoke";
const playback = process.env.SB_TEST_PLAYBACK === "1";
const directHls = process.env.SB_TEST_DIRECT_HLS === "1";
const filePlayback = process.env.SB_TEST_FILE_PLAYBACK === "1";
const playbackSource = process.env.SB_TEST_PLAYBACK_SOURCE || "vidfast";
const anime = playbackSource === "hianime";
const fixtureId = anime ? 30991 : 550;
const fixtureTitle = anime ? "Cowboy Bebop" : "Fixture movie";
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
app.on("window-all-closed", () => {});

async function until(action, limit = 15000) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    const result = await action().catch(() => false);
    if (result) return result;
    await delay(150);
  }
  throw new Error("Timed out waiting for browser runtime");
}

async function run() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "streambert-server-test-"));
  const viewers = [];
  const packagePath = process.env.SB_TEST_PACKAGED;
  let proc;
  try {
    if (!process.env.SB_TEST_ORIGIN) {
      proc = spawn(packagePath || process.execPath, [
        ...(packagePath ? [] : [root]), `--user-data-dir=${profile}`,
      ], {
        cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...environment, STREAMBERT_SERVER: "1", STREAMBERT_HOST: "127.0.0.1",
          STREAMBERT_PORT: "18080", STREAMBERT_PASSWORD: password,
        },
      });
      proc.stdout.on("data", (chunk) => process.stdout.write(chunk));
      proc.stderr.on("data", (chunk) => process.stderr.write(chunk));
    }
    await until(async () => (await fetch(address + "/login")).ok);
    assert.equal((await fetch(address + "/api/bootstrap")).status, 401);
    for (let i = 0; i < 2; i++) {
      const window = new BrowserWindow({ show: false, webPreferences: { partition: "viewer-" + i, backgroundThrottling: false } });
      viewers.push(window);
      const wc = window.webContents;
      if (playback || filePlayback) {
        const movie = {
          id: fixtureId, title: fixtureTitle, overview: "Playback check", original_language: anime ? "ja" : "en",
          release_date: "1999-10-15", media_type: "movie", vote_average: 8, genres: anime ? [{ id: 16, name: "Animation" }] : [],
          runtime: 139, videos: { results: [] }, credits: { cast: [], crew: [] },
          release_dates: { results: [] },
        };
        const show = {
          ...movie, name: fixtureTitle, media_type: "tv",
          first_air_date: "1998-04-03", number_of_seasons: 1,
          seasons: [{ id: 51, season_number: 1, name: "Season 1", episode_count: 1 }],
        };
        wc.session.protocol.handle("https", (request) => {
          const url = new URL(request.url);
          const headers = {
            "Access-Control-Allow-Origin": address,
            "Access-Control-Allow-Methods": "GET, OPTIONS",
            "Access-Control-Allow-Headers": "authorization, content-type",
          };
          if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
          if (url.hostname !== "api.themoviedb.org") return new Response(null, { status: 404, headers });
          if (anime && url.pathname === `/3/tv/${fixtureId}`) return Response.json(show, { headers });
          if (anime && url.pathname === `/3/tv/${fixtureId}/season/1`) {
            return Response.json({ episodes: [
              { id: 101, episode_number: 1, name: "Asteroid Blues", air_date: "1998-04-03", runtime: 24 },
            ] }, { headers });
          }
          return Response.json(url.pathname === `/3/movie/${fixtureId}` ? movie : {
            results: url.pathname.includes("/trending/movie") ? [movie] : [],
          }, { headers });
        });
      }
      await wc.loadURL(address);
      assert.equal(new URL(wc.getURL()).pathname, "/login");
      await wc.executeJavaScript(`
        document.querySelector("#password").value = ${JSON.stringify(password)};
        document.querySelector("form").requestSubmit();
      `);
      await until(() => wc.executeJavaScript('Boolean(document.querySelector(".profile-tile"))'));
      await wc.executeJavaScript('document.querySelector(".profile-tile").click()');
      await until(() => wc.executeJavaScript("window.electron?.isWeb === true && document.querySelector('#root').children.length > 0"));
      const session = await wc.session.cookies.get({ url: address, name: "sb_session" });
      assert.equal(session[0].httpOnly, true);
    }
    const [phone, tv] = viewers.map((window) => window.webContents);
    await delay(300);
    const listen = (wc) => wc.executeJavaScript(`window.__storageEvents = [];
      window.addEventListener("streambert:storage-changed", (event) => window.__storageEvents.push(...event.detail.keys));`);
    await Promise.all([listen(phone), listen(tv)]);
    const post = (wc, change) => wc.executeJavaScript(`
      fetch("/api/storage", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: "default", change: ${JSON.stringify(change)} }) }).then(r => r.status)
    `);
    assert.deepEqual(await Promise.all([
      post(phone, { merge: { progress: { movie_550: 10 } } }),
      post(tv, { merge: { progress: { tv_1396_s1e1: 20 } } }),
    ]), [204, 204]);
    for (const wc of [phone, tv]) {
      await until(() => wc.executeJavaScript('window.__storageEvents.includes("progress")'));
      assert.deepEqual(await wc.executeJavaScript('fetch("/api/bootstrap").then(r => r.json()).then(value => value.storage.progress)'), {
        movie_550: 10, tv_1396_s1e1: 20,
      });
    }
    const unsupported = await phone.executeJavaScript(`
      fetch("/api/play/resolve", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: "vidnest", mediaType: "movie", id: "550/invalid" }) }).then(r => r.status)
    `);
    assert.equal(unsupported, 400);
    console.log("Browser login, React mount, shared progress, SSE and source restrictions passed.");
    if (filePlayback) {
      const result = await phone.executeJavaScript('window.electron.secureSet("apikey", "runtime-fixture-key")');
      assert.ok(result.ok);
      assert.equal(await post(phone, { set: { startPage: "downloads" } }), 204);
      await phone.loadURL(address);
      await until(() => phone.executeJavaScript('!!document.querySelector(".dl-card button[title=Watch]")'));
      await phone.executeJavaScript('document.querySelector(".dl-card button[title=Watch]").click()');
      await until(() => phone.executeJavaScript('document.querySelector(".web-player video")?.currentTime > 0.5'));
      await phone.executeJavaScript('document.querySelector(".web-player video").currentTime = 4');
      await until(() => phone.executeJavaScript('document.querySelector(".web-player video")?.currentTime > 4.25'));
      console.log("ARM64 Downloads page played and sought in a generated MP4.");
    }
    if (directHls) {
      const asset = fs.readdirSync(path.join(root, "dist-web", "assets"))
        .find((name) => /^hls-.*\.js$/.test(name));
      assert.ok(asset);
      const startedAt = Date.now();
      await phone.executeJavaScript(`(async () => {
        const response = await fetch("/api/play/hianime", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sourceId: "hianime", args: { title: "Cowboy Bebop", seasonNumber: 1, episodeNumber: 1 } }),
        });
        const stream = await response.json();
        if (!response.ok || stream.kind !== "hls") throw new Error(stream.error || "Expected HLS");
        const { default: Hls } = await import(${JSON.stringify("/assets/" + asset)});
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;z-index:99999";
        document.body.append(video);
        window.__testVideo = video;
        window.__testHls = new Hls();
        window.__testEvents = [];
        window.__testRanges = (ranges) => Array.from({ length: ranges?.length || 0 }, (_, i) => [ranges.start(i), ranges.end(i)]);
        window.__testHls.on(Hls.Events.BUFFER_CREATED, (_, data) => {
          window.__testBuffers = Object.fromEntries(Object.entries(data.tracks).map(([kind, track]) => [kind, track.buffer]));
        });
        window.__testHls.on(Hls.Events.ERROR, (_, error) => {
          window.__testEvents.push(error.details);
          if (error.fatal) window.__testMediaError = error.details;
        });
        window.__testHls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
          window.__testEvents.push(data.levels.map(({ videoCodec, audioCodec }) => ({ videoCodec, audioCodec })));
          video.play().catch((error) => { window.__testMediaError = error.message; });
        });
        window.__testHls.on(Hls.Events.FRAG_BUFFERED, (_, data) => {
          window.__testEvents.push([data.frag.start, data.frag.duration]);
          if (video.currentTime === 0 && video.buffered.length && video.buffered.start(0) > 0) {
            window.__testOffset = video.buffered.start(0);
            video.currentTime = window.__testOffset + 0.1;
          }
        });
        window.__testHls.loadSource(stream.src);
        window.__testHls.attachMedia(video);
      })()`, true);
      try {
        await until(() => phone.executeJavaScript('window.__testVideo?.currentTime > 0.5'), 30000);
        await phone.executeJavaScript('window.__testVideo.currentTime = 15');
        await until(() => phone.executeJavaScript('window.__testVideo?.currentTime > 15.5 && !window.__testVideo.seeking'), 30000);
      } catch (error) {
        const details = await phone.executeJavaScript(`({
          error: window.__testMediaError || window.__testVideo?.error?.message,
          events: window.__testEvents?.slice(-12),
          time: window.__testVideo?.currentTime,
          paused: window.__testVideo?.paused,
          readyState: window.__testVideo?.readyState,
          buffered: window.__testRanges(window.__testVideo?.buffered),
          tracks: Object.fromEntries(Object.entries(window.__testBuffers || {}).map(([type, buffer]) => [type, window.__testRanges(buffer?.buffered)])),
        })`);
        throw new Error(JSON.stringify(details));
      }
      const offset = await phone.executeJavaScript("window.__testOffset");
      console.log(`ARM64 HiAnime HLS played and sought in ${((Date.now() - startedAt) / 1000).toFixed(1)} seconds (${offset ?? 0}s first buffer).`);
    }
    if (playback) {
      const result = await phone.executeJavaScript('window.electron.secureSet("apikey", "runtime-fixture-key")');
      assert.ok(result.ok);
      const set = { playerSource: playbackSource, startPage: anime ? "history" : "home" };
      if (anime) set.saved = { [`tv_${fixtureId}`]: {
        id: fixtureId, title: fixtureTitle, media_type: "tv", original_language: "ja", genre_ids: [16],
      } };
      assert.equal(await post(phone, { set, remove: ["trendingCache"] }), 204);
      await phone.loadURL(address);
      if (anime) {
        const selector = `.card-title[title="${fixtureTitle}"]`;
        await until(() => phone.executeJavaScript(`!!document.querySelector(${JSON.stringify(selector)})`));
        await phone.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).closest(".card").click()`);
        await until(() => phone.executeJavaScript('!!document.querySelector(".episode-card")'));
        await phone.executeJavaScript('document.querySelector(".episode-card").click()');
      } else {
        await until(() => phone.executeJavaScript(`document.querySelector(".hero-title")?.textContent === ${JSON.stringify(fixtureTitle)}`));
        await phone.executeJavaScript('document.querySelector(".hero-actions .btn-primary").click()');
        await until(() => phone.executeJavaScript('!!document.querySelector(".detail-actions .btn-primary:not([disabled])")'));
        await phone.executeJavaScript('document.querySelector(".detail-actions .btn-primary").click()');
      }
      try {
        await until(() => phone.executeJavaScript('document.querySelector(".web-player video")?.currentTime > 0.5'), 50000);
      } catch (error) {
        const message = await phone.executeJavaScript('document.querySelector(".web-player-status-message")?.textContent');
        throw new Error(message || error.message);
      }
      await phone.executeJavaScript('document.querySelector("[aria-label=Options]").click()');
      await until(() => phone.executeJavaScript('!!document.querySelector("[data-menu=source]")'));
      assert.ok((await phone.executeJavaScript('document.querySelector("[data-menu=source]").textContent')).toLowerCase().includes(playbackSource));
      await phone.executeJavaScript('document.querySelector("[data-menu=source]").click()');
      await until(() => phone.executeJavaScript('document.querySelectorAll(".web-player-panel [role=menuitemradio]").length > 1'));
      assert.equal(await phone.executeJavaScript('[...document.querySelectorAll(".web-player-panel [role=menuitemradio]")].find((row) => /vidnest/i.test(row.textContent)).disabled'), !anime);
      await phone.executeJavaScript('document.querySelector("[aria-label=Options]").click()');
      await phone.executeJavaScript('document.querySelector("[data-web-player]").focus()');
      const time = await phone.executeJavaScript('document.querySelector(".web-player video").currentTime');
      await phone.executeJavaScript(`document.querySelector("[data-web-player]").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))`);
      await until(() => phone.executeJavaScript(`document.querySelector(".web-player video")?.currentTime > ${time + 8}`));
      await phone.executeJavaScript(`document.querySelector("[data-web-player]").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
      await until(() => phone.executeJavaScript('document.querySelector(".web-player video")?.paused'));
      const progressKey = anime ? `dlTime_tv_${fixtureId}_s1e1` : `dlTime_movie_${fixtureId}`;
      await until(() => phone.executeJavaScript(`fetch("/api/bootstrap").then(r => r.json()).then(value => value.storage[${JSON.stringify(progressKey)}] >= 10)`));
      console.log(`${anime ? "TV" : "Movie"} page played HLS, sought, paused, and saved resume through the browser player.`);
    }
  } finally {
    for (const window of viewers) window.destroy();
    if (proc && proc.exitCode === null) proc.kill();
  }
}

app.whenReady().then(run).then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
