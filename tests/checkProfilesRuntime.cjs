const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { app, BrowserWindow } = require("electron");

const root = path.resolve(__dirname, "..");
const origin = "http://127.0.0.1:18090";
const password = "profiles-smoke";
const windows = [];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "streambert-profiles-browser-"));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
app.on("window-all-closed", () => {});

function silentWave(seconds) {
  const rate = 8000;
  const samples = rate * seconds;
  const wave = Buffer.alloc(44 + samples * 2);
  wave.write("RIFF", 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(samples * 2, 40);
  return wave;
}

async function until(label, check) {
  let error;
  for (let i = 0; i < 120; i++) {
    try {
      const value = await check();
      if (value) return value;
    } catch (problem) { error = problem; }
    await delay(125);
  }
  throw new Error("Timed out: " + label, { cause: error });
}

async function run() {
  const legacy = path.join(profile, "profiles", "default");
  fs.mkdirSync(legacy, { recursive: true });
  const history = [{ id: 8, media_type: "movie", title: "Legacy fixture", timestamp: Date.now() }];
  fs.writeFileSync(path.join(legacy, "storage.json"), JSON.stringify({ history, playerSources: [] }));
  const launch = () => spawn(process.execPath, [root, `--user-data-dir=${profile}`], {
    cwd: root, windowsHide: true, stdio: ["ignore", "inherit", "inherit"],
    env: { ...env, STREAMBERT_SERVER: "1", STREAMBERT_HOST: "127.0.0.1", STREAMBERT_PORT: "18090", STREAMBERT_PASSWORD: password },
  });
  let proc = launch();
  async function stop() {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    const exited = once(proc, "exit");
    proc.kill();
    await exited;
  }
  try {
    await until("isolated server", async () => (await fetch(origin + "/login")).ok);
    const device = async (name, width) => {
      const window = new BrowserWindow({ show: false, width, height: 740, useContentSize: true,
        webPreferences: { partition: "profiles-" + name, backgroundThrottling: false } });
      windows.push(window);
      const wc = window.webContents;
      wc.on("console-message", ({ level, message }) => { if (level === "error") console.error(name, message); });
      wc.session.protocol.handle("https", (request) => {
        const headers = {
          "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, content-type",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
        };
        if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
        return Response.json({ results: [] }, { headers });
      });
      wc.on("render-process-gone", (_, details) => console.error(name, details.reason));
      await wc.loadURL(origin);
      await wc.executeJavaScript(`document.querySelector("#password").value = ${JSON.stringify(password)};
        document.querySelector("form").requestSubmit();`);
      await until(name + " picker", () => wc.executeJavaScript('Boolean(document.querySelector(".profile-tile"))'));
      return wc;
    };
    const evaluate = (wc, fn, ...args) => wc.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`);
    const click = (wc, label, selector = "button") => until(label, () => evaluate(wc, (value, target) => {
      const button = [...document.querySelectorAll(target)].find((node) =>
        (node.querySelector(".profile-tile-name") ?? node).textContent.trim() === value && node.getClientRects().length);
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, label, selector)).catch(async (error) => {
      console.error(await evaluate(wc, () => document.body.innerText.slice(0, 700)));
      throw error;
    });
    const profileId = (wc) => evaluate(wc, () => window.electron?.profile?.id);
    const post = (wc, route, payload) => evaluate(wc, async (target, body) => {
      const res = await fetch(target, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return res.status === 204 ? { status: res.status } : { status: res.status, body: await res.json() };
    }, route, payload);

    const main = await device("main", 1000);
    await click(main, "Manage profiles");
    await click(main, "Add profile");
    await evaluate(main, () => {
      const input = document.querySelector(".profile-form input.apikey-input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Kid");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector(".profile-form input[type=checkbox]").click();
    });
    await click(main, "Save");
    await until("kid added", () => evaluate(main, () => document.querySelector(".profile-manage-list")?.textContent.includes("Kid")));
    await click(main, "Close");
    const adult = await post(main, "/api/profiles", { name: "Adult", color: "#3498db" });
    assert.equal(adult.status, 201);
    await main.reload();
    await click(main, "Main", ".profile-tile");
    await until("main app bridge", () => profileId(main));
    const upgraded = await evaluate(main, async () => (await fetch("/api/bootstrap")).json());
    assert.deepEqual(upgraded.storage.history, history);
    assert.deepEqual(upgraded.storage.playerSources, []);
    assert.equal((await evaluate(main, () => window.electron.secureSet("apikey", "fixture-token"))).ok, true);

    const phone = await device("phone", 390);
    phone.debugger.attach("1.3");
    await phone.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    assert.equal(await evaluate(phone, () => document.querySelector(".profile-gate").scrollWidth <= innerWidth), true);
    const kidId = await evaluate(phone, async () =>
      (await (await fetch("/api/profiles")).json()).profiles.find((item) => item.kids).id);
    const focusedProfile = await evaluate(phone, () => {
      const press = (key) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      press("ArrowRight");
      const name = document.querySelector(".profile-tile.gamepad-focused .profile-tile-name")?.textContent;
      press("Enter");
      return name;
    });
    assert.equal(focusedProfile, "Kid");
    await until("kid app", async () => (await profileId(phone)) === kidId);
    await until("kid settings entry", () => evaluate(phone, () => document.querySelector("button[title=Settings], .sidebar-btn .tooltip") !== null));
    await click(phone, "Home", ".sidebar-btn");
    assert.equal(await evaluate(phone, () => Boolean(document.querySelector(".sidebar [data-nav-back]"))), false);
    await click(phone, "Library & History", ".sidebar-btn");
    await click(phone, "Library & History", ".sidebar-btn");
    await click(phone, "Back (Ctrl+Z)", ".sidebar-btn");
    await until("one Back leaves Library", () => evaluate(phone, () =>
      document.querySelector(".sidebar-btn[aria-current=page]")?.textContent.trim() === "Home"));
    assert.equal((await post(phone, "/api/storage", { change: { set: { settingsTab: "appearance" } } })).status, 204);
    await click(phone, "Settings", ".sidebar-btn");
    await until("kids settings", () => evaluate(phone, () => !!document.querySelector("#settings-tab-library")));
    const selectedSettingsTab = () => evaluate(phone, () => document.querySelector(".settings-tab[aria-selected=true]")?.id);
    assert.equal(await selectedSettingsTab(), "settings-tab-general");
    const tabs = await evaluate(phone, () => [...document.querySelectorAll(".settings-tab")].map((element) => element.id));
    assert.deepEqual(tabs, ["settings-tab-general", "settings-tab-playback", "settings-tab-appearance", "settings-tab-library"]);
    assert.equal(await evaluate(phone, () => [...document.querySelectorAll(".sidebar-btn")].some((button) => button.textContent.trim() === "Downloads")), false);
    assert.equal(await evaluate(phone, () => !!document.querySelector("#settings-panel-library #settings-tab-sources")), false);

    await click(phone, "Appearance", ".settings-tab");
    for (const [index, direction, edge] of [[1, 0, 0], [-2, 1, -1]]) {
      const label = await evaluate(phone, (index, direction) => {
        const row = [...document.querySelectorAll(".home-layout-move")].at(index);
        const arrow = row.children[direction];
        arrow.focus();
        arrow.click();
        return row.children[1 - direction].getAttribute("aria-label");
      }, index, direction);
      await until("focus follows the moved category", () => evaluate(phone, (label, direction, edge) => {
        const row = [...document.querySelectorAll(".home-layout-move")].at(edge);
        return row.children[direction].disabled &&
          document.activeElement === row.children[1 - direction] &&
          document.activeElement.getAttribute("aria-label") === label;
      }, label, direction, edge));
    }
    const settingsStorage = (wc) => evaluate(wc, async () => (await (await fetch("/api/bootstrap")).json()).storage);
    await until("category moves save automatically", async () => {
      const { homeRowOrder } = await settingsStorage(phone);
      return homeRowOrder?.[0] === "newEpisodes" && homeRowOrder.at(-1) === "recommendedAnime";
    });

    await click(phone, "Playback", ".settings-tab");
    const beforeThreshold = (await settingsStorage(phone)).watchedThreshold;
    const newThreshold = beforeThreshold === 45 ? 46 : 45;
    const editSetting = (wc, selector, value) => evaluate(wc, (selector, value) => {
      const input = document.querySelector(selector);
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(value));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, selector, value);
    await editSetting(phone, '#settings-panel-playback input[type="number"][max="300"]', newThreshold);
    await delay(350);
    assert.equal((await settingsStorage(phone)).watchedThreshold, beforeThreshold);
    await evaluate(phone, () => document.activeElement.blur());
    await until("text field saves on blur", async () => (await settingsStorage(phone)).watchedThreshold === newThreshold);
    await evaluate(phone, () => {
      const fetchOriginal = window.fetch;
      window.fetch = (url, options) => {
        if (url === "/api/storage" && JSON.parse(options.body).change.set?.watchedThreshold === 51) {
          window.fetch = fetchOriginal;
          return Promise.resolve(Response.json({ error: "Fixture rejected the setting" }, { status: 403 }));
        }
        return fetchOriginal(url, options);
      };
    });
    await editSetting(phone, '#settings-panel-playback input[type="number"][max="300"]', 51);
    await evaluate(phone, () => document.activeElement.blur());
    await until("server rejection is shown", () => evaluate(phone, () =>
      [...document.querySelectorAll("#settings-panel-playback [role=alert]")].some((element) =>
        element.textContent.includes("The request failed"))));
    assert.equal((await settingsStorage(phone)).watchedThreshold, newThreshold);
    await evaluate(phone, () => {
      const input = document.querySelector('#settings-panel-playback input[type="number"][max="300"]');
      input.focus();
      input.blur();
    });
    await until("same value can be retried", async () => (await settingsStorage(phone)).watchedThreshold === 51);

    await click(phone, "Home", ".sidebar-btn");
    await until("left Settings", async () => !(await selectedSettingsTab()));
    await click(phone, "Settings", ".sidebar-btn");
    await until("Settings reopens on General", async () => (await selectedSettingsTab()) === "settings-tab-general");
    await click(phone, "Appearance", ".settings-tab");
    await until("Appearance selected", async () => (await selectedSettingsTab()) === "settings-tab-appearance");
    await click(phone, "Settings", ".sidebar-btn");
    await until("Settings button returns to General", async () => (await selectedSettingsTab()) === "settings-tab-general");
    const scrollPosition = await evaluate(phone, () => {
      const main = document.querySelector(".main");
      main.style.height = "220px";
      main.scrollTop = 60;
      return main.scrollTop;
    });
    assert.ok(scrollPosition > 0);
    await click(phone, "Settings", ".sidebar-btn");
    assert.equal(await selectedSettingsTab(), "settings-tab-general");
    assert.equal(await evaluate(phone, () => document.querySelector(".main").scrollTop), scrollPosition);
    await evaluate(phone, () => { document.querySelector(".main").style.height = ""; });
    await click(phone, "Back (Ctrl+Z)", ".sidebar-btn");
    await until("Back leaves Settings without duplicate entries", async () => !(await selectedSettingsTab()));

    const switchProfile = async (wc) => {
      await until("profile menu", () => evaluate(wc, () => {
        const button = document.querySelector(".profile-sidebar-button");
        if (!button) return false;
        button.click();
        return true;
      }));
      await click(wc, "Switch profile");
      await until("picker after switch", () => evaluate(wc, () => !!document.querySelector(".profile-tile")));
    };
    await switchProfile(phone);
    await click(phone, "Adult", ".profile-tile");
    await until("adult app", async () => (await profileId(phone)) === adult.body.id);
    await click(phone, "Settings", ".sidebar-btn");
    await click(phone, "Sources", ".settings-tab");
    assert.ok(await evaluate(phone, () => document.querySelector("#settings-panel-sources").textContent.includes("Managed by the main profile")));
    windows[1].setContentSize(320, 740);
    await until("phone resized", () => evaluate(phone, () => innerWidth === 320));
    assert.ok(await evaluate(phone, () => {
      const nav = document.querySelector(".sidebar");
      return nav.scrollWidth <= nav.clientWidth;
    }));
    assert.equal((await post(phone, "/api/profiles/me/pin", { pin: "1234" })).status, 204);
    await until("picker after PIN change", () => evaluate(phone, () => !!document.querySelector(".profile-tile")));
    await click(phone, "Adult 🔒", ".profile-tile");
    for (const digit of "0000") await click(phone, digit, ".profile-keypad button");
    await until("wrong PIN displayed", () => evaluate(phone, () => document.querySelector(".profile-error")?.textContent === "Wrong PIN"));
    for (const digit of "1234") await click(phone, digit, ".profile-keypad button");
    await until("PIN unlock", async () => (await profileId(phone)) === adult.body.id);

    main.debugger.attach("1.3");
    await main.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await click(main, "Settings", ".sidebar-btn");
    await click(main, "Sources", ".settings-tab");
    await evaluate(main, () => document.querySelector(".source-row button[aria-expanded]").click());
    const sourceAddress = ".source-editor .source-field:nth-of-type(2) input";
    await editSetting(main, sourceAddress, "not an address");
    await evaluate(main, () => document.activeElement.blur());
    await until("invalid source address is marked", () => evaluate(main, (selector) =>
      document.querySelector(selector)?.getAttribute("aria-invalid") === "true", sourceAddress));
    assert.deepEqual((await settingsStorage(main)).playerSources, []);
    const correctedAddress = "https://example.test/movie/{id}";
    await editSetting(main, sourceAddress, correctedAddress);
    await evaluate(main, () => document.activeElement.blur());
    await until("corrected source autosaves", async () =>
      (await settingsStorage(main)).playerSources?.[0]?.movieUrl === correctedAddress);

    await Promise.all([
      post(main, "/api/storage", { change: { merge: { progress: { movie_1: 10 } } } }),
      post(phone, "/api/storage", { change: { merge: { progress: { movie_2: 20 } } } }),
    ]);
    assert.deepEqual(await evaluate(main, async () => (await (await fetch("/api/bootstrap")).json()).storage.progress), { movie_1: 10 });
    assert.deepEqual(await evaluate(phone, async () => (await (await fetch("/api/bootstrap")).json()).storage.progress), { movie_2: 20 });
    console.log("Browser picker, phone layout, profile management, PIN, kids settings, adult settings and isolated progress passed.");

    await delay(700);
    await stop();
    const fixture = (id, name, tmdbId, extra = {}) => {
      const filePath = path.join(profile, "Downloads", id + ".webm");
      fs.writeFileSync(filePath, silentWave(24));
      return { id, filePath, name, tmdbId, status: "completed", mediaType: "movie", completedAt: Date.now(), ...extra };
    };
    const mainDownload = fixture("main-file", "Main sample", 101);
    const adultDownload = fixture("adult-file", "Adult sample", 102, { profileId: adult.body.id });
    const expired = fixture("expired-file", "Expired sample", 103, { watchedAt: Date.now() - 8 * 86400000 });
    fs.writeFileSync(path.join(profile, "downloads.json"), JSON.stringify([mainDownload, adultDownload, expired]));
    proc = launch();
    await until("server after fixture restart", async () => (await fetch(origin + "/login")).ok);
    assert.equal(fs.existsSync(expired.filePath), false);
    await Promise.all([main.loadURL(origin), phone.loadURL(origin)]);
    await until("main ready after restart", () => evaluate(main, () => {
      const skip = [...document.querySelectorAll("button")].find((button) => button.textContent.trim() === "Skip for now");
      if (skip) skip.click();
      return !!document.querySelector(".sidebar");
    }));
    await Promise.all([click(main, "Downloads", ".sidebar-btn"), click(phone, "Downloads", ".sidebar-btn")]);
    const list = (wc) => evaluate(wc, () => window.electron.getDownloads());
    assert.deepEqual((await list(main)).map(({ name }) => name).sort(), ["Adult sample", "Main sample"]);
    assert.deepEqual((await list(phone)).map(({ name }) => name), ["Adult sample"]);
    await until("open download subtitles", () => evaluate(phone, () => {
      const badge = document.querySelector('[title="No subtitles: click to download"]');
      if (!badge) return false;
      badge.click();
      return true;
    }));
    await click(phone, "Open Settings → Subtitles");
    await until("Subtitles shortcut opens Playback", async () => (await selectedSettingsTab()) === "settings-tab-playback");
    await evaluate(phone, () => document.querySelector('#settings-panel-playback button[aria-expanded="false"]').click());
    await until("settings dropdown opened", () => evaluate(phone, () => Boolean(document.querySelector("[data-gamepad-popover]"))));
    await evaluate(phone, () => {
      const trigger = document.querySelector('[data-gamepad-popover] [data-gamepad-close]');
      const current = [...trigger.parentElement.querySelectorAll("button")].find((button) =>
        button !== trigger && button.textContent.trim() === trigger.textContent.trim());
      current.focus();
      current.click();
    });
    assert.equal(await evaluate(phone, () => {
      const trigger = document.querySelector('[data-gamepad-popover] [data-gamepad-close]');
      if (!trigger) return false;
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      return document.activeElement === trigger;
    }), true);
    await until("Back closes the dropdown without leaving Settings", async () =>
      (await selectedSettingsTab()) === "settings-tab-playback" &&
      await evaluate(phone, () => !document.querySelector("[data-gamepad-popover]")));
    await click(phone, "Settings", ".sidebar-btn");
    await until("reset to General", async () => (await selectedSettingsTab()) === "settings-tab-general");
    await click(phone, "Home", ".sidebar-btn");
    await click(phone, "Back (Ctrl+Z)", ".sidebar-btn");
    await until("Back restores General after the shortcut was cleared", async () =>
      (await selectedSettingsTab()) === "settings-tab-general");
    await click(phone, "Downloads", ".sidebar-btn");

    const play = (wc, name) => until(name + " play", () => evaluate(wc, (title) => {
      const card = [...document.querySelectorAll(".dl-card")].find((item) => item.textContent.includes(title));
      const button = card?.querySelector('button[title="Watch"]');
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, name));
    await Promise.all([play(main, "Main sample"), play(phone, "Adult sample")]);
    await Promise.all([main, phone].map((wc) => until("media playback", () =>
      evaluate(wc, () => document.querySelector(".web-player video")?.currentTime > 0.25))));
    const progress = (wc, key) => evaluate(wc, async (item) =>
      (await (await fetch("/api/bootstrap")).json()).storage.progress?.[item], key);
    await Promise.all([
      until("main playback progress", () => progress(main, "movie_101")),
      until("adult playback progress", () => progress(phone, "movie_102")),
    ]);
    assert.equal(await progress(main, "movie_102"), undefined);
    assert.equal(await progress(phone, "movie_101"), undefined);
    for (const wc of [main, phone]) await evaluate(wc, () => document.querySelector(".web-player [data-gamepad-close]").click());
    await evaluate(main, (id) => {
      const menu = document.querySelector(".profile-admin select");
      menu.value = id;
      menu.dispatchEvent(new Event("change", { bubbles: true }));
      window.confirm = () => true;
    }, adult.body.id);
    await until("owner filter", () => evaluate(main, () => !document.querySelector(".dl-page__local-list")?.textContent.includes("Main sample")));
    await evaluate(main, () => document.querySelector(".profile-download-owner input").click());
    await click(main, "Delete selected");
    await until("bulk delete propagated", async () => (await list(phone)).length === 0);
    assert.equal(fs.existsSync(adultDownload.filePath), false);
    assert.equal(fs.existsSync(mainDownload.filePath), true);
    console.log("Concurrent fixture playback, owner filtering, bulk deletion and startup clean-up passed.");
  } finally {
    for (const window of windows) if (!window.isDestroyed()) window.destroy();
    await stop();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

app.whenReady().then(run).then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
