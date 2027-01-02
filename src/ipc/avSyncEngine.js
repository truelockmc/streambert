// ── A/V sync engine (runs INSIDE the player page, not in Node) ────────────────
// Serialized with Function#toString() and injected into every player frame by
// avSync.js, so it must stay self-contained (no require / outer variables).
//
//   offset > 0  audio plays later:   audio is routed through a WebAudio delay
//   offset < 0  audio plays earlier: audio can't be pulled forward, so the
//               picture is held back instead. Frames are buffered and painted
//               late on a canvas that sits exactly on top of the <video>.

function avSyncEngine() {
  if (window.__sbAvSync) return;

  const TICK_MS = 500;
  const CONTROLS_H = 96; // strip left uncovered for native <video> controls
  const FRAME_BUDGET = 384 * 1024 * 1024; // max. bytes of buffered frames
  const MIN_VIDEO_DELAY = 0.02; // below one frame: not worth a canvas

  let offset = 0; // seconds
  let status = "novideo"; // "novideo" | "ok" | "unsupported"
  let video = null;
  const audioRoutes = new WeakMap(); // video -> { ctx, source, delay }

  // ── Find the main video (largest one with data) ─────────────────────────────
  function collectVideos(root, out) {
    out.push(...root.querySelectorAll("video"));
    if (out.length) return out;
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) collectVideos(el.shadowRoot, out);
    }
    return out;
  }

  function findVideo() {
    let best = null;
    let bestArea = 0;
    for (const v of collectVideos(document, [])) {
      if (!v.videoWidth) continue;
      const area = v.offsetWidth * v.offsetHeight;
      if (area > bestArea) {
        best = v;
        bestArea = area;
      }
    }
    return best;
  }

  // ── Audio delay ─────────────────────────────────────────────────────────────
  // WebAudio outputs silence for cross-origin media loaded without CORS
  function canRouteAudio(v) {
    if (v.srcObject || v.crossOrigin !== null) return true;
    try {
      const url = new URL(v.currentSrc, location.href);
      return !/^https?:$/.test(url.protocol) || url.origin === location.origin;
    } catch {
      return false;
    }
  }

  function makeDelay(route, seconds) {
    const node = route.ctx.createDelay(3);
    node.delayTime.value = seconds;
    route.source.disconnect();
    route.delay?.disconnect();
    route.source.connect(node);
    node.connect(route.ctx.destination);
    route.delay = node;
    route.seconds = seconds;
  }

  let routing = false;
  async function routeAudio(v) {
    if (routing) return;
    routing = true;
    let ctx = null;
    try {
      ctx = new AudioContext();
      // A suspended context would mute the video, so never route into one
      await Promise.race([
        ctx.resume(),
        new Promise((r) => setTimeout(r, 1000)),
      ]);
      if (ctx.state !== "running") {
        ctx.close();
        return; // retried on the next tick
      }
      if (v !== video || offset <= 0) {
        ctx.close();
        return;
      }
      // Throws if the site already routes this video through its own context
      const source = ctx.createMediaElementSource(v);
      const route = { ctx, source, delay: null, seconds: 0 };
      audioRoutes.set(v, route);
      makeDelay(route, 0);
      // Picked up by the audio-device recovery in player.js
      (window.__audioContexts ||= []).push(ctx);

      // Freeze the delay line with the video, drop stale audio when seeking
      v.addEventListener("pause", () => ctx.suspend().catch(() => {}));
      v.addEventListener("play", () => ctx.resume().catch(() => {}));
      v.addEventListener("seeking", () => makeDelay(route, route.seconds));
    } catch {
      audioRoutes.set(v, { failed: true });
      ctx?.close().catch(() => {});
    } finally {
      routing = false;
    }
    update();
  }

  // ── Video delay ─────────────────────────────────────────────────────────────
  let canvas = null;
  let g = null;
  let videoDelay = 0; // seconds
  let queue = []; // [{ t: mediaTime, c: canvas }]
  let pool = [];
  let showNext = false; // paint the next frame right away (start / seek)
  let hoverUntil = 0;
  let generation = 0;

  function frameSize(v) {
    const frames = 60 * videoDelay * (v.playbackRate || 1) + 4;
    const pixels = v.videoWidth * v.videoHeight;
    const scale = Math.min(1, Math.sqrt(FRAME_BUDGET / 4 / frames / pixels));
    return [
      Math.max(2, Math.round(v.videoWidth * scale)),
      Math.max(2, Math.round(v.videoHeight * scale)),
    ];
  }

  function recycle(frame) {
    if (pool.length < 3) pool.push(frame.c);
  }

  function drawCues() {
    let y = canvas.height * 0.94;
    const size = canvas.height * 0.05;
    for (const track of video.textTracks) {
      if (track.mode !== "showing" || !track.activeCues) continue;
      for (const cue of [...track.activeCues].reverse()) {
        if (!cue.text) continue;
        const lines = (cue.getCueAsHTML?.().textContent || cue.text).split("\n");
        g.font = `${size}px sans-serif`;
        g.textAlign = "center";
        g.textBaseline = "bottom";
        for (const line of lines.reverse()) {
          const w = g.measureText(line).width + size * 0.5;
          g.fillStyle = "rgba(0,0,0,0.8)";
          g.fillRect((canvas.width - w) / 2, y - size * 1.2, w, size * 1.2);
          g.fillStyle = "#fff";
          g.fillText(line, canvas.width / 2, y - size * 0.1);
          y -= size * 1.2;
        }
      }
    }
  }

  function paint(frame) {
    if (canvas.width !== frame.c.width || canvas.height !== frame.c.height) {
      canvas.width = frame.c.width;
      canvas.height = frame.c.height;
    }
    g.drawImage(frame.c, 0, 0);
    // Native captions render inside the <video>, i.e. below our canvas
    if (video.textTracks.length) drawCues();
  }

  function onVideoFrame(gen, meta) {
    if (gen !== generation) return;
    video.requestVideoFrameCallback((_, m) => onVideoFrame(gen, m));
    const [w, h] = frameSize(video);
    let c = pool.pop();
    if (!c || c.width !== w || c.height !== h) {
      c = new OffscreenCanvas(w, h);
    }
    c.getContext("2d", { alpha: false }).drawImage(video, 0, 0, w, h);
    const frame = { t: meta.mediaTime, c };
    queue.push(frame);
    if (queue.length > 240) recycle(queue.shift());
    if (showNext) {
      showNext = false;
      paint(frame);
    }
  }

  function onRaf(gen) {
    if (gen !== generation) return;
    requestAnimationFrame(() => onRaf(gen));
    // currentTime stops while paused / buffering, so the buffer stops with it
    const target = video.currentTime - videoDelay * video.playbackRate;
    let due = null;
    while (queue.length && queue[0].t <= target) {
      if (due) recycle(due);
      due = queue.shift();
    }
    if (due) {
      paint(due);
      recycle(due);
    }
    layoutCanvas();
  }

  const styles = {};
  function setStyle(key, value) {
    if (styles[key] === value) return;
    styles[key] = value;
    canvas.style.setProperty(key, value, "important");
  }

  let lastLayout = 0;
  function layoutCanvas(force) {
    const now = performance.now();
    if (!force && now - lastLayout < 100) return;
    lastLayout = now;

    if (canvas.previousElementSibling !== video) video.after(canvas);

    // The <video> itself is fullscreen: only the top layer can cover it
    const top = document.fullscreenElement === video;
    if (top !== canvas.hasAttribute("popover")) {
      if (top) {
        canvas.setAttribute("popover", "manual");
        canvas.showPopover();
      } else {
        canvas.removeAttribute("popover");
      }
    }

    const cs = getComputedStyle(video);
    setStyle("position", top ? "fixed" : "absolute");
    setStyle("left", top ? "0" : video.offsetLeft + "px");
    setStyle("top", top ? "0" : video.offsetTop + "px");
    setStyle("width", top ? "100vw" : video.offsetWidth + "px");
    setStyle("height", top ? "100vh" : video.offsetHeight + "px");
    setStyle("object-fit", top ? "contain" : cs.objectFit);
    setStyle("object-position", cs.objectPosition);
    setStyle("transform", top ? "none" : cs.transform);
    setStyle("transform-origin", cs.transformOrigin);
    setStyle("z-index", cs.zIndex);
    setStyle("opacity", cs.opacity);
    setStyle("filter", cs.filter);
    // Uncover native controls while they are in use
    const uncover = video.controls && (video.paused || now < hoverUntil);
    setStyle("clip-path", uncover ? `inset(0 0 ${CONTROLS_H}px 0)` : "none");
  }

  function onSeeking() {
    queue.forEach(recycle);
    queue = [];
    showNext = true;
  }
  function onPointerMove() {
    hoverUntil = performance.now() + 3000;
  }

  function startCanvas() {
    canvas = document.createElement("canvas");
    for (const key of Object.keys(styles)) delete styles[key];
    for (const [key, value] of Object.entries({
      display: "block",
      "pointer-events": "none",
      margin: "0",
      padding: "0",
      border: "none",
      background: "transparent",
      "max-width": "none",
      "max-height": "none",
      "min-width": "0",
      "min-height": "0",
    })) {
      setStyle(key, value);
    }
    g = canvas.getContext("2d");
    showNext = true;
    const gen = ++generation;
    video.addEventListener("seeking", onSeeking);
    window.addEventListener("pointermove", onPointerMove, true);
    layoutCanvas(true);
    video.requestVideoFrameCallback((_, m) => onVideoFrame(gen, m));
    requestAnimationFrame(() => onRaf(gen));
  }

  function stopCanvas() {
    if (!canvas) return;
    generation++;
    video.removeEventListener("seeking", onSeeking);
    window.removeEventListener("pointermove", onPointerMove, true);
    canvas.remove();
    canvas = g = null;
    queue = [];
    pool = [];
  }

  // ── Apply the offset ────────────────────────────────────────────────────────
  function update() {
    const found = offset || video ? findVideo() : null;
    if (found !== video) {
      stopCanvas();
      video = found;
    }
    if (!video) {
      status = "novideo";
      return;
    }

    let route = audioRoutes.get(video);
    if (offset > 0) {
      if (!route && canRouteAudio(video)) {
        routeAudio(video);
        return; // calls update() again once routed
      }
      if (!route || route.failed) {
        status = "unsupported";
        stopCanvas();
        return;
      }
    }
    status = "ok";
    if (route?.failed) route = null;

    // WebAudio adds output latency (large on Bluetooth) that Chromium only
    // compensates for un-routed media, so subtract it once audio is routed.
    let audioDelay = offset;
    if (route) {
      if (!video.paused && route.ctx.state !== "running") {
        route.ctx.resume().catch(() => {});
      }
      audioDelay -= route.ctx.outputLatency || route.ctx.baseLatency || 0;
      const seconds = Math.max(0, audioDelay);
      // Ignore latency jitter, every change is briefly audible
      if (Math.abs(seconds - route.seconds) > 0.008) {
        route.seconds = seconds;
        route.delay.delayTime.setTargetAtTime(
          seconds,
          route.ctx.currentTime,
          0.03,
        );
      }
    }

    videoDelay = Math.max(0, -audioDelay);
    if (videoDelay >= MIN_VIDEO_DELAY) {
      if (!canvas) startCanvas();
    } else {
      stopCanvas();
    }
  }

  // ── On-screen hint for the keyboard shortcut ────────────────────────────────
  let osd = null;
  let osdTimer = null;
  function showOsd(text) {
    if (!video) return;
    osd?.remove();
    osd = document.createElement("div");
    osd.textContent = text;
    osd.style.cssText =
      "position:fixed;inset:24px auto auto 50%;transform:translateX(-50%);" +
      "margin:0;border:none;padding:8px 16px;border-radius:8px;" +
      "background:rgba(0,0,0,.75);color:#fff;font:600 16px system-ui;" +
      "pointer-events:none;z-index:2147483647";
    osd.setAttribute("popover", "manual");
    document.documentElement.appendChild(osd);
    osd.showPopover?.(); // top layer: also visible above fullscreen elements
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => osd.remove(), 1200);
  }

  setInterval(() => {
    try {
      update();
    } catch {}
  }, TICK_MS);

  window.__sbAvSync = {
    set(ms, osdText) {
      offset = ms / 1000;
      update();
      if (osdText) showOsd(osdText);
    },
    status: () => status,
  };
}

module.exports = { ENGINE_JS: `(${avSyncEngine.toString()})();` };
