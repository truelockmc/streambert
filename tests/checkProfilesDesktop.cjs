const assert = require("node:assert/strict");
const Module = require("node:module");
const mainFile = require("node:path").resolve(__dirname, "../index.js");
const electron = require("electron");
const { setTimeout: delay } = require("node:timers/promises");

process.env.STREAMBERT_SERVER = "0";
const load = Module._load;
let desktopWindow;
class HiddenWindow extends electron.BrowserWindow {
  constructor(options) {
    super({ ...options, show: false, webPreferences: { ...options.webPreferences, backgroundThrottling: false } });
    desktopWindow = this;
  }
}
Module._load = function (request, parent, isMain) {
  if (request === "electron" && parent?.filename === mainFile) {
    return { ...electron, BrowserWindow: HiddenWindow };
  }
  return load.call(this, request, parent, isMain);
};
require("../index.js");
Module._load = load;

async function until(check) {
  for (let i = 0; i < 120; i++) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    await delay(125);
  }
  throw new Error("Timed out waiting for desktop renderer");
}

electron.app.whenReady().then(async () => {
  const wc = await until(() => desktopWindow?.webContents);
  await until(() => wc.executeJavaScript(`(() => {
    const choice = [...document.querySelectorAll("button")].find((button) => button.textContent.trim() === "Skip for now");
    if (choice) choice.click();
    return !!document.querySelector(".sidebar");
  })()`));
  assert.equal(await wc.executeJavaScript('!!window.electron && !window.electron.isWeb && !document.querySelector(".profile-sidebar-button")'), true);
  await wc.executeJavaScript('[...document.querySelectorAll(".sidebar-btn")].find((button) => button.textContent.trim() === "Settings").click()');
  const tabCount = await until(() => wc.executeJavaScript('document.querySelectorAll(".settings-tab").length'));
  assert.equal(tabCount, 7);
  console.log("Desktop app launched in single-profile mode with all seven settings tabs.");
  electron.app.exit(0);
}).catch((error) => {
  console.error(error);
  electron.app.exit(1);
});
