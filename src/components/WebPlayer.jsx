import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { bufferedAhead, bufferedRanges } from "../web/bufferedRanges";
import { dashLevels } from "../web/dashLevels";
import { pickPreferredLevel, preferredQualityHeight } from "../web/preferredQuality";
import { mapPlayerKey } from "../web/playerKeys";
import { isAndroidApp } from "../web/androidApp";
import { pickInDirection } from "../utils/gamepadSpatialNav";
import { trackLanguage } from "../web/subtitleLabel";
import { activeSkipSegment, fetchSkipSegments, hasReachedCredits } from "../web/skipSegments";
import { storage, STORAGE_KEYS } from "../utils/storage";
import { usePictureInPicture } from "../web/usePictureInPicture";
import { usePictureBox, useSubtitles } from "../web/usePlayerSubtitles";
import {
  PlayIcon, PauseIcon, SeekBackIcon, SeekForwardIcon, VolumeIcon, MutedIcon,
  FullscreenIcon, ExitFullscreenIcon, NextEpisodeIcon, SettingsIcon, CloseIcon,
  CheckIcon, ChevronLeftIcon, ChevronRightIcon, PictureInPictureIcon, SubtitlesIcon,
} from "./Icons";
import "../styles/webPlayer.css";

// The "Next episode" prompt shows this many seconds before the end (at most a
// tenth of the episode, so short episodes aren't mostly prompt), and from the
// credits when their start is known. In TV remote mode it takes the focus in
// the final window only, not at the start of the credits.
const NEXT_PROMPT_SECONDS = 60;
const NEXT_PROMPT_SHARE = 0.1;
export function nextPromptWindow(duration) {
  return Math.min(NEXT_PROMPT_SECONDS, duration * NEXT_PROMPT_SHARE);
}

const FOCUSABLE = 'button:not(:disabled), a[href], input:not([tabindex="-1"])';
const DIRECTIONS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
const BACK_KEYS = ["Escape", "Backspace", "GoBack", "BrowserBack"];
const EMPTY_TRACKS = [];
const EMPTY_SEGMENTS = [];
const EMPTY_RANGES = [];

// Left/Right stay within the focused control's row; Up/Down move between rows.
function nextControl(from, candidates, direction) {
  if (direction === "up" || direction === "down") return pickInDirection(from, candidates, direction);
  const rect = from.getBoundingClientRect();
  const middle = (rect.top + rect.bottom) / 2;
  const row = candidates.filter((element) => {
    const other = element.getBoundingClientRect();
    return other.top <= middle && other.bottom >= middle;
  });
  return pickInDirection(from, row, direction);
}

function formatTime(value) {
  if (!Number.isFinite(value)) return "0:00";
  const total = Math.floor(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

const hasSubmenu = (menu) => !!(menu.items || menu.note || menu.extra);

function OptionsPanel({ panelRef, menus, open, onRow, onItem, onBack }) {
  const menu = menus.find((entry) => entry.id === open);
  if (!menu) {
    return (
      <div ref={panelRef} className="web-player-panel" role="menu" aria-label="Options">
        {menus.map((entry) => entry.info ? (
          <p key={entry.id} className="web-player-note">{entry.label}</p>
        ) : (
          <button key={entry.id} className="web-player-row" data-menu={entry.id} role="menuitem" onClick={() => onRow(entry)}>
            <span>{entry.label}</span>
            {entry.value && <span className="web-player-row-value">{entry.value}</span>}
            {hasSubmenu(entry) && <ChevronRightIcon size={18} />}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div ref={panelRef} className="web-player-panel" role="menu" aria-label={menu.label}>
      <button className="web-player-row web-player-row--back" onClick={onBack}>
        <ChevronLeftIcon size={18} /><span>{menu.label}</span>
      </button>
      {menu.status && <p className="web-player-note" role="status">{menu.status}</p>}
      {menu.items?.map((item) => {
        const content = <>
          <span className="web-player-check">{item.selected && <CheckIcon />}</span>
          <span className="web-player-row-label">{item.label}{item.detail && <small>{item.detail}</small>}</span>
        </>;
        return item.href
          ? <a key={item.key} className="web-player-row" href={item.href} role="menuitem" onClick={() => onItem(item)}>{content}</a>
          : <button key={item.key} className="web-player-row" role="menuitemradio" aria-checked={!!item.selected}
            disabled={item.disabled} onClick={() => onItem(item)}>{content}</button>;
      })}
      {menu.extra}
      {menu.note && <p className="web-player-note">{menu.note}</p>}
    </div>
  );
}

/**
 * Full-screen player for the browser build.
 * `menus` adds rows to the Options panel: { id, label, value?, items?, onSelect?,
 * onOpen?, status?, note?, extra? }; an item is { key, label, detail?, selected?,
 * disabled?, href?, keepOpen?, onSelect? }.
 * Subtitles: { src, lang, label, default? }. A new pickedSubtitle selects that track.
 */
export default function WebPlayer(props) {
  const home = useRef(null);
  const [host] = useState(() => document.createElement("div"));
  useLayoutEffect(() => {
    home.current.append(host);
    return () => host.remove();
  }, [host]);

  return <><div ref={home} />{createPortal(<Player {...props} host={host} home={home} />, host)}</>;
}

function Player({
  src, kind, streamId, startAt, subtitles = EMPTY_TRACKS, pickedSubtitle, title, accent, onProgress, onEnded,
  onClose, onError, onNext, overlay, menus = [], skipMedia,
  host, home,
}) {
  const { t } = useTranslation();
  const container = useRef(null);
  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const panelRef = useRef(null);
  const playButton = useRef(null);
  const skipButton = useRef(null);
  const optionsButton = useRef(null);
  const hls = useRef(null);
  const dash = useRef(null);
  const callbacks = useRef({});
  callbacks.current = { onProgress, onEnded, onError, t };
  const resume = useRef(startAt);
  // The latest startAt, for when a new stream replaces the current one in the
  // same <video> (next episode: the video, and picture-in-picture, stay up)
  const startAtRef = useRef(startAt);
  startAtRef.current = startAt;
  const reportedCredits = useRef(false);
  const hideTimer = useRef(null);
  const hintTimer = useRef(null);
  const lastDown = useRef(null);
  const pointerType = useRef("mouse");
  const returnTo = useRef(null);
  const [controls, setControls] = useState(true);
  const [paused, setPaused] = useState(true);
  const [started, setStarted] = useState(false);
  const [at, setAt] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(EMPTY_RANGES);
  const [skipMode, setSkipMode] = useState(() => storage.get(STORAGE_KEYS.INTRO_SKIP_MODE) || "manual");
  const [skipSegments, setSkipSegments] = useState(EMPTY_SEGMENTS);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [autoMuted, setAutoMuted] = useState(false);
  const [isFullscreen, setFullscreen] = useState(false);
  const [levels, setLevels] = useState([]);
  const [quality, setQuality] = useState(-1);
  const [dashTracks, setDashTracks] = useState(EMPTY_TRACKS);
  const [hint, setHint] = useState("");
  const [panel, setPanel] = useState(null);
  const pictureInPicture = usePictureInPicture(videoRef, host, home);
  const { tracks, selected, selectTrack, toggleSubtitles, caption } = useSubtitles(
    videoRef, subtitles, pickedSubtitle, pictureInPicture.native, dash, dashTracks,
  );
  const picture = usePictureBox(videoRef);
  const { tmdbId, mediaType, season, episode, malId, animeEpisode, creditsWatched = true } = skipMedia || {};
  const hasSkipMedia = Boolean(tmdbId || malId);
  const lookupDuration = Math.round(duration);
  const skipSegment = activeSkipSegment(skipSegments, at, duration);
  // "Next episode" on screen near the end (credits, or the last minute), so a
  // TV remote can go on without pausing to reach the control bar
  const remaining = duration - at;
  // In the final window (and the remote may take focus there), or during credits
  const inNextWindow = duration > 0 && remaining <= nextPromptWindow(duration);
  // Shown until the autoplay countdown takes over (or the user acts), also at
  // the very end: with autoplay off, a stream ending just short of its length
  // must not drop focus to the video, where OK would replay from the start
  const nextPrompt = !!onNext && started && duration > 0 && !overlay && !panel &&
    (inNextWindow || hasReachedCredits(skipSegments, at, duration));
  const nextButton = useRef(null);
  const attachNextButton = useCallback((button) => {
    const previous = nextButton.current;
    if (!button && previous && previous.ownerDocument.activeElement === previous) {
      container.current?.focus();
      // Replaced by the autoplay countdown: its first button gets the focus
      // (after this commit, once the countdown is in the page)
      setTimeout(() => {
        const countdown = container.current?.querySelector(".web-player-next:not(.web-player-loading-next) button");
        if (countdown && container.current.ownerDocument.activeElement === container.current) countdown.focus();
      }, 0);
    }
    nextButton.current = button;
  }, []);
  const attachSkipButton = useCallback((button) => {
    const previous = skipButton.current;
    if (!button && previous && previous.ownerDocument.activeElement === previous) container.current?.focus();
    skipButton.current = button;
  }, []);

  useEffect(() => {
    setSkipSegments(EMPTY_SEGMENTS);
    if (!hasSkipMedia || lookupDuration <= 0) return;
    const controller = new AbortController();
    fetchSkipSegments({ tmdbId, mediaType, season, episode, malId, animeEpisode,
      duration: lookupDuration, signal: controller.signal }).then((segments) => {
      if (!controller.signal.aborted) setSkipSegments(segments);
    });
    return () => controller.abort();
  }, [src, tmdbId, mediaType, season, episode, malId, animeEpisode, lookupDuration, hasSkipMedia]);

  useEffect(() => {
    const video = videoRef.current;
    if (creditsWatched && started && !video.seeking && !reportedCredits.current &&
      hasReachedCredits(skipSegments, video.currentTime, video.duration)) {
      reportedCredits.current = true;
      callbacks.current.onProgress?.({ currentTime: video.currentTime, duration: video.duration, reachedCredits: true });
    }
    if (skipMode !== "auto" || paused || video.paused || video.seeking) return;
    const segment = activeSkipSegment(skipSegments, video.currentTime, video.duration, { automatic: true });
    if (segment) video.currentTime = segment.endTime;
  }, [skipMode, started, paused, at, duration, skipSegments, creditsWatched]);

  function showControls() {
    setControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControls(false), 3000);
  }

  function showHint(message, duration) {
    setHint(message);
    clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint(""), duration);
  }

  useEffect(() => { container.current?.focus(); }, []);
  useEffect(() => {
    const update = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    let cancelled = false;
    let native = kind !== "hls" && kind !== "dash";
    // Read once per stream: a changed preference applies to the next playback.
    const preferredHeight = preferredQualityHeight(storage.get(STORAGE_KEYS.PREFERRED_QUALITY));
    // Per-stream state starts over (the first run is the initial state anyway)
    resume.current = startAtRef.current;
    reportedCredits.current = false;
    setStarted(false);
    setAt(0);
    setDuration(0);
    setBuffered(EMPTY_RANGES);
    setLevels([]);
    setQuality(-1);
    setDashTracks(EMPTY_TRACKS);
    const report = () => callbacks.current.onProgress?.({ currentTime: video.currentTime, duration: video.duration });
    // The parent's onProgress belongs to one episode. When the next stream
    // replaces this one, the parent has already moved on, so this stream's
    // last report goes through the callback it started with.
    const reportOwn = callbacks.current.onProgress;
    const interval = setInterval(() => { if (!video.paused) report(); }, 5000);
    // Autoplay with sound can be refused (iOS needs a fresh tap): then start muted.
    const tryPlay = () => {
      void video.play().catch((error) => {
        if (cancelled || error?.name !== "NotAllowedError" || video.muted) return;
        video.muted = true;
        setMuted(true);
        setAutoMuted(true);
        void video.play().catch(() => {});
      });
    };
    const playNatively = () => {
      native = true;
      video.src = src;
      tryPlay();
    };
    if (kind === "dash") {
      const reportError = (detail) => callbacks.current.onError?.(callbacks.current.t("player.streamError"), detail);
      if (!window.MediaSource && !window.ManagedMediaSource) {
        callbacks.current.onError?.(callbacks.current.t("player.dashUnsupported"));
      } else {
        import("dashjs").then(({ MediaPlayer }) => {
          if (cancelled) return;
          const player = MediaPlayer().create();
          dash.current = player;
          player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } });
          // Pick the first representation before dash.js buffers its first
          // segment; initialBitrate is read when that selection is made. The
          // event fires before the video stream processor exists, so use the
          // MediaInfo it carries rather than the player's representation list.
          player.on(MediaPlayer.events.STREAM_INITIALIZING, ({ mediaInfo }) => {
            if (cancelled || !preferredHeight || mediaInfo?.type !== "video") return;
            try {
              const representations = mediaInfo.bitrateList || [];
              const index = pickPreferredLevel(representations, preferredHeight);
              if (index === -1) return;
              const bitrate = Math.round(Number(representations[index].bandwidth) / 1000);
              if (bitrate > 0) {
                player.updateSettings({ streaming: { abr: { initialBitrate: { video: bitrate } } } });
              }
            } catch {}
          });
          player.on(MediaPlayer.events.TEXT_TRACKS_ADDED, ({ tracks }) => {
            if (cancelled) return;
            const native = Array.from(video.textTracks);
            setDashTracks(tracks.map(({ id, lang, kind }) => native.find((track) =>
              track.label === String(id ?? lang ?? "") && track.language === (lang ?? "") && track.kind === kind,
            )));
          });
          player.on(MediaPlayer.events.STREAM_INITIALIZED, () => {
            if (cancelled) return;
            setLevels(dashLevels(player.getRepresentationsByType("video")));
            setQuality(-1);
            tryPlay();
          });
          player.on(MediaPlayer.events.ERROR, ({ error }) => {
            if (!cancelled) reportError("dash.js: " + (error?.message || error?.code || error || "unknown error"));
          });
          video.disableRemotePlayback = true;
          player.initialize(video, src, false, resume.current > 0 ? resume.current : undefined);
        }).catch((error) => {
          if (!cancelled) reportError("dash.js: " + error.message);
        });
      }
    } else if (native) playNatively();
    else {
      import("hls.js").then(({ default: Hls }) => {
        if (cancelled) return;
        if (!Hls.isSupported()) {
          if (video.canPlayType("application/vnd.apple.mpegurl")) return playNatively();
          throw new Error("HLS is unavailable in this browser");
        }
        const instance = new Hls({ startPosition: resume.current || -1, enableInterstitialPlayback: false });
        hls.current = instance;
        instance.on(Hls.Events.MANIFEST_PARSED, () => {
          setLevels(instance.levels);
          // startLevel only affects the first fragment; ABR stays in charge
          // afterwards, so playback can still drop when the connection needs it.
          const start = pickPreferredLevel(instance.levels, preferredHeight);
          if (start !== -1) instance.startLevel = start;
          tryPlay();
        });
        instance.on(Hls.Events.ERROR, (_event, error) => {
          if (!error.fatal) return;
          const status = error.response?.code ? ` (HTTP ${error.response.code})` : "";
          callbacks.current.onError?.("The stream could not play. Try another source.", `hls.js: ${error.details}${status}`);
        });
        // Some streams start after 0: jump to the first buffered frame.
        function alignFirstBuffer() {
          if (!video.buffered.length) return;
          instance.off(Hls.Events.FRAG_BUFFERED, alignFirstBuffer);
          const start = video.buffered.start(0);
          if (!resume.current && video.currentTime === 0 && start > 0) {
            video.currentTime = Math.min(start + 0.1, (start + video.buffered.end(0)) / 2);
          }
        }
        instance.on(Hls.Events.FRAG_BUFFERED, alignFirstBuffer);
        instance.loadSource(src);
        instance.attachMedia(video);
      }).catch((error) => { if (!cancelled) callbacks.current.onError?.(error.message); });
    }
    const onMetadata = () => {
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
      if (native && resume.current > 0 && Number.isFinite(video.duration)) {
        video.currentTime = Math.min(resume.current, Math.max(0, video.duration - 0.25));
      }
    };
    const ended = () => { report(); callbacks.current.onEnded?.(); };
    // Keep the seek bar's buffered ranges current as data arrives (and as the
    // engine drops old data behind the playhead). The interval also catches
    // buffers that grow while paused, which timeupdate alone would miss.
    const bufferEvents = ["progress", "timeupdate", "loadedmetadata", "durationchange", "emptied"];
    let lastBuffered = "";
    const updateBuffered = () => {
      const ranges = bufferedRanges(video.buffered, video.duration);
      const key = ranges.map(({ start, end }) => `${start}:${end}`).join(",");
      if (key === lastBuffered) return;
      lastBuffered = key;
      setBuffered(ranges);
    };
    for (const name of bufferEvents) video.addEventListener(name, updateBuffered);
    const bufferTimer = setInterval(updateBuffered, 1000);
    video.addEventListener("loadedmetadata", onMetadata);
    video.addEventListener("pause", report);
    video.addEventListener("ended", ended);
    return () => {
      cancelled = true;
      clearInterval(interval);
      clearInterval(bufferTimer);
      clearTimeout(hideTimer.current);
      clearTimeout(hintTimer.current);
      for (const name of bufferEvents) video.removeEventListener(name, updateBuffered);
      video.removeEventListener("loadedmetadata", onMetadata);
      video.removeEventListener("pause", report);
      video.removeEventListener("ended", ended);
      reportOwn?.({ currentTime: video.currentTime, duration: video.duration });
      hls.current?.destroy();
      hls.current = null;
      dash.current?.reset();
      dash.current = null;
      if (kind === "dash") video.disableRemotePlayback = false;
      video.removeAttribute("src");
      video.load();
    };
  }, [src, kind, streamId]);

  // TV remote mode: when the next-episode prompt appears while the video has
  // focus, move focus to it so OK plays the next episode (Back returns to the
  // video, where OK pauses and Left/Right seek). Not with a mouse/keyboard:
  // Space should keep pausing.
  // Once per appearance: after Back to the video it stays there, even when a
  // hint hides and re-shows the prompt.
  const promptFocused = useRef(false);
  const takeFocus = nextPrompt && inNextWindow && !hint;
  useEffect(() => {
    if (!nextPrompt) promptFocused.current = false;
  }, [nextPrompt]);
  useEffect(() => {
    if (!takeFocus || promptFocused.current || !document.body.classList.contains("tv-remote")) return;
    const doc = container.current?.ownerDocument;
    if (doc?.activeElement !== container.current) return;
    promptFocused.current = true;
    nextButton.current?.focus();
  }, [takeFocus]);

  // Opening the panel or a submenu moves focus into it.
  useEffect(() => {
    if (!panel) return;
    const target = returnTo.current && panelRef.current?.querySelector(`[data-menu="${returnTo.current}"]`);
    returnTo.current = null;
    (target || panelRef.current?.querySelector(FOCUSABLE))?.focus();
  }, [panel]);

  function togglePlay() {
    const video = videoRef.current;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }
  function seek(delta) {
    const video = videoRef.current;
    if (Number.isFinite(video.duration)) {
      video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + delta));
    }
  }
  function skipCurrentSegment() {
    const video = videoRef.current;
    const segment = activeSkipSegment(skipSegments, video.currentTime, video.duration);
    if (segment) {
      video.currentTime = segment.endTime;
      container.current.focus();
    }
  }
  function changeVolume(value) {
    const video = videoRef.current;
    // Choosing a volume is the user's own choice: no longer "auto-muted"
    setAutoMuted(false);
    video.volume = Math.max(0, Math.min(1, value));
    video.muted = video.volume === 0;
    setVolume(video.volume);
    setMuted(video.muted);
  }
  function toggleMute() {
    const video = videoRef.current;
    setAutoMuted(false);
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) changeVolume(0.5);
    setMuted(video.muted);
  }
  // The browser refused autoplay with sound (e.g. the next episode started in
  // picture-in-picture, where nothing had been clicked yet), so it plays
  // muted. Any real click on the player is a user gesture: use it to unmute.
  // It only unmutes; playing and pausing stay with whatever was clicked:
  // - controls do their own job (the mute buttons and volume slider, marked
  //   data-mute-toggle, handle sound themselves);
  // - a click on a playing picture doesn't also pause it; on a paused one,
  //   or with the Options panel open, the picture click works as usual.
  function unmuteOnClick(event) {
    const video = videoRef.current;
    if (!autoMuted || !video?.muted) return;
    // Programmatic clicks (gamepad A/B) aren't a gesture: unmuting then would
    // make the browser pause the video instead
    if (!event.nativeEvent?.isTrusted) return;
    if (event.target.closest?.("[data-mute-toggle]")) return;
    toggleMute();
    if (event.target === video && !video.paused && !panel) {
      event.preventDefault();
      event.stopPropagation();
      showControls();
    }
  }
  function setLevel(level) {
    const player = dash.current;
    if (player) {
      player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: level === -1 } } } });
      if (level !== -1) player.setRepresentationForTypeByIndex("video", levels[level].index);
    } else if (hls.current) {
      hls.current.currentLevel = level;
    }
    setQuality(level);
  }
  function fullscreen() {
    if (pictureInPicture.floating) return;
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else if (container.current.requestFullscreen) void container.current.requestFullscreen().catch(() => {});
    else videoRef.current.webkitEnterFullscreen?.();
  }
  async function togglePictureInPicture() {
    if (!await pictureInPicture.toggle() && videoRef.current) {
      showHint(t("player.pictureInPictureError"), 4000);
    }
  }
  function closePanel() {
    setPanel(null);
    optionsButton.current?.focus();
  }
  function panelBack() {
    if (panel === "main") return closePanel();
    returnTo.current = panel;
    setPanel("main");
  }
  function chooseRow(menu) {
    if (hasSubmenu(menu)) {
      menu.onOpen?.();
      setPanel(menu.id);
    } else {
      menu.onSelect?.();
      closePanel();
    }
  }
  function chooseItem(item) {
    if (item.selected) return;
    item.onSelect?.();
    if (!item.keepOpen && !item.href) closePanel();
  }

  const playerMenus = [];
  if (hasSkipMedia) {
    const items = [
      ["off", "settings.playback.introOff"],
      ["manual", "settings.playback.introManual"],
      ["auto", "settings.playback.introAuto"],
    ].map(([mode, labelKey]) => ({
      key: mode,
      label: t(labelKey),
      selected: skipMode === mode,
      onSelect: () => {
        setSkipMode(mode);
        storage.set(STORAGE_KEYS.INTRO_SKIP_MODE, mode);
      },
    }));
    playerMenus.push({
      id: "intro-skip",
      label: t("settings.playback.introWebTitle"),
      value: items.find((item) => item.selected)?.label,
      items,
    });
  }
  if (tracks.length) {
    playerMenus.push({
      id: "subtitles", label: "Subtitles",
      value: selected?.label || "Off",
      items: [
        { key: "off", label: "Off", selected: !selected, onSelect: () => selectTrack(null) },
        ...tracks.map((track) => ({
          key: track.key, label: track.label,
          selected: selected === track, onSelect: () => selectTrack(track.id),
        })),
      ],
    });
  }
  if (levels.length > 1) {
    const levelLabel = (level, index) => (level.height ? `${level.height}p` : `Level ${index + 1}`);
    playerMenus.push({
      id: "quality", label: "Quality",
      value: quality === -1 || !levels[quality] ? "Auto" : levelLabel(levels[quality], quality),
      items: [
        { key: "auto", label: "Auto", selected: quality === -1, onSelect: () => setLevel(-1) },
        ...levels.map((level, index) => ({
          key: String(index), label: levelLabel(level, index), selected: quality === index, onSelect: () => setLevel(index),
        })),
      ],
    });
  }
  const allMenus = [...playerMenus, ...menus];

  function handleKey(event) {
    showControls();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { key, target } = event;
    if (key.toLowerCase() === "f" && target.tagName !== "INPUT") {
      event.preventDefault();
      fullscreen();
      return;
    }
    // Focus on the video itself: remote shortcuts.
    if (target === container.current) {
      const mapped = mapPlayerKey(event, { lastDownAt: lastDown.current, now: Date.now() }, { downExits: !isAndroidApp() });
      lastDown.current = mapped.lastDownAt;
      if (!mapped.action) return;
      event.preventDefault();
      event.stopPropagation();
      if (mapped.action === "playPause") togglePlay();
      if (mapped.action === "seekBack") seek(-10);
      if (mapped.action === "seekForward") seek(10);
      if (mapped.action === "showControls") (skipButton.current || playButton.current)?.focus();
      if (mapped.action === "exit") onClose();
      if (mapped.action === "hintExit") showHint("Press ↓ again to exit", 1900);
      return;
    }
    // Focus on a control or in the Options panel: arrows move, Back steps out.
    const inPanel = !!panelRef.current?.contains(target);
    if (BACK_KEYS.includes(key) && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      if (inPanel) panelBack();
      // The prompt took focus by itself: Back means "keep watching", never close
      else if (target === nextButton.current) container.current.focus();
      else if (isAndroidApp()) onClose();
      else container.current.focus();
      return;
    }
    const direction = DIRECTIONS[key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    if (target.dataset.seek !== undefined && (direction === "left" || direction === "right")) {
      seek(direction === "left" ? -10 : 10);
      return;
    }
    const scope = inPanel ? panelRef.current : container.current;
    // Show the control bar now, not on the next render: focus() does nothing
    // on a control that is still hidden (e.g. coming from the "Next episode"
    // prompt, which shows while the bar is hidden)
    flushSync(() => setControls(true));
    const candidates = [...scope.querySelectorAll(FOCUSABLE)]
      .filter((element) => inPanel || !panelRef.current?.contains(element));
    const next = nextControl(target, candidates, direction);
    if (next) next.focus();
    else if (inPanel && direction === "left") panelBack();
    else if (!inPanel && direction === "down") container.current.focus();
  }

  function handleVideoClick() {
    if (panel) return closePanel();
    const revealOnly = pointerType.current === "touch" && !controls && !paused;
    showControls();
    if (!revealOnly) togglePlay();
  }

  // "Skip ending" stays unless the ending runs to the end of the episode
  // (then "Next episode" does the same). If it ends earlier, e.g. before a
  // preview, both show, stacked.
  const endingRunsOut = skipSegment && skipSegment.kind !== "intro" && duration - skipSegment.endTime <= 1;
  const showSkip = skipMode === "manual" && !!skipSegment && !overlay && !hint && !panel &&
    !(nextPrompt && endingRunsOut);
  const visible = controls || paused || !!panel;
  // Subtitles sit near the bottom of the picture, above the controls while they show.
  const captionBottom = Math.max(picture.gap + picture.height * 0.06,
    visible ? (controlsRef.current?.offsetHeight || 0) + 12 : 16);
  const captionSize = Math.min(44, Math.max(15, (picture.height || 400) * 0.055));
  const playLabel = paused ? "Play" : "Pause";
  const muteLabel = muted ? "Unmute" : "Mute";
  const playedPercent = duration > 0 ? Math.min(100, Math.max(0, at / duration * 100)) : 0;
  const bufferedAmount = bufferedAhead(buffered, at);
  const fullscreenLabel = isFullscreen ? "Exit full screen" : "Full screen";
  const pictureInPictureLabel = pictureInPicture.active ? "Exit picture-in-picture" : "Picture-in-picture";

  return (
    <section ref={container} className="web-player" tabIndex={0} data-web-player
      data-floating={pictureInPicture.floating}
      data-idle={!visible} aria-label={title} style={accent ? { "--wp-accent": accent } : undefined}
      onKeyDown={handleKey} onPointerMove={showControls} onClickCapture={unmuteOnClick}
      onPointerDown={(event) => { pointerType.current = event.pointerType; }}>
      <video ref={videoRef} playsInline preload="metadata" onClick={handleVideoClick}
        onTimeUpdate={() => setAt(videoRef.current.currentTime)} onDurationChange={() => {
          const next = videoRef.current.duration;
          if (Number.isFinite(next)) setDuration(next);
        }} onPlay={() => { setPaused(false); setStarted(true); showControls(); }} onPause={() => setPaused(true)}
        onError={() => {
          const error = videoRef.current.error;
          if (error) onError?.(error.code === 4
            ? "This video format cannot play in this browser." : "The video could not play.",
          `${hls.current ? "hls.js" : "built-in player"}: error ${error.code}${error.message ? ` (${error.message})` : ""}`);
        }}>
        {subtitles.map((track, index) => (
          <track key={`${track.src}-${index}`} data-player-subtitle kind="subtitles" src={track.src}
            default={track.src === selected?.id}
            srcLang={trackLanguage(track.lang)} label={track.label || track.lang || "Subtitles"} />
        ))}
      </video>
      {selected && !pictureInPicture.native && caption && <div className="web-player-caption" aria-live="polite"
        style={{ bottom: captionBottom, fontSize: captionSize }}><span>{caption}</span></div>}
      {overlay}
      {hint && <div className="web-player-hint" role="status">{hint}</div>}
      {showSkip && (
        <button ref={attachSkipButton} className="btn btn-secondary web-player-skip" onClick={skipCurrentSegment}>
          {t(skipSegment.kind === "intro" ? "player.skipIntro" : "player.skipEnding")}
        </button>
      )}
      {nextPrompt && !hint && (
        <button ref={attachNextButton} onClick={onNext}
          className={`btn btn-primary web-player-skip web-player-next-prompt${showSkip ? " web-player-next-prompt--below" : ""}`}>
          <NextEpisodeIcon /><span>{t("player.nextEpisode")}</span>
        </button>
      )}
      {autoMuted && muted && <button className="web-player-unmute" data-mute-toggle onClick={toggleMute}>
        <MutedIcon /><span>Tap to unmute</span>
      </button>}
      {!started && paused && !panel && <button className="web-player-bigplay" onClick={togglePlay} aria-label="Play">
        <PlayIcon />
      </button>}
      <div className="web-player-top" data-visible={visible}>
        <h2 className="web-player-title">{title}</h2>
        <button className="web-player-icon" onClick={onClose} aria-label="Close player" title="Close" data-gamepad-close>
          <CloseIcon />
        </button>
      </div>
      <div ref={controlsRef} className="web-player-controls" data-visible={visible}>
        <div className="web-player-timeline">
          <span>{formatTime(at)}</span>
          <div className="web-player-seek">
            <div className="web-player-seek-track" aria-hidden="true">
              {buffered.map((range, index) => (
                <span key={index} className="web-player-seek-buffered" style={{
                  left: `${range.start / duration * 100}%`,
                  width: `${(range.end - range.start) / duration * 100}%`,
                }} />
              ))}
              <div className="web-player-seek-played" style={{ width: `${playedPercent}%` }} />
            </div>
            <input type="range" aria-label="Seek" data-seek min="0" max={duration || 1} step="0.1"
              value={Math.min(at, duration)} disabled={!duration}
              onChange={(event) => {
                const next = Number(event.target.value);
                videoRef.current.currentTime = next;
                setAt(next);
              }} />
          </div>
          <span>{formatTime(duration)}</span>
          {bufferedAmount >= 1 && <span className="web-player-buffered-amount"
            title={t("player.bufferedAhead", { time: formatTime(bufferedAmount) })}>
            {t("player.buffered", { time: formatTime(bufferedAmount) })}
          </span>}
        </div>
        <div className="web-player-bar">
          <div className="web-player-actions">
            <button ref={playButton} className="web-player-icon web-player-icon--main" onClick={togglePlay}
              aria-label={playLabel} title={playLabel}>
              {paused ? <PlayIcon /> : <PauseIcon />}
            </button>
            <button className="web-player-icon" onClick={() => seek(-10)} aria-label="Back 10 seconds" title="Back 10 seconds"><SeekBackIcon /></button>
            <button className="web-player-icon" onClick={() => seek(10)} aria-label="Forward 10 seconds" title="Forward 10 seconds"><SeekForwardIcon /></button>
            <div className="web-player-volume">
              <button className="web-player-icon" data-mute-toggle onClick={toggleMute} aria-label={muteLabel} title={muteLabel}>
                {muted ? <MutedIcon /> : <VolumeIcon />}
              </button>
              <input type="range" aria-label="Volume" data-mute-toggle tabIndex={-1} min="0" max="1" step="0.05"
                value={muted ? 0 : volume} onChange={(event) => changeVolume(Number(event.target.value))} />
            </div>
          </div>
          <div className="web-player-actions">
            {onNext && <button className="web-player-pill" onClick={onNext}
              aria-label={t("player.nextEpisode")} title={t("player.nextEpisode")}>
              <NextEpisodeIcon /><span>{t("player.nextEpisode")}</span>
            </button>}
            {tracks.length > 0 && <button className="web-player-icon" onClick={toggleSubtitles}
              aria-label="Closed captions" aria-pressed={!!selected} title="Closed captions">
              <SubtitlesIcon aria-hidden="true" />
            </button>}
            {!!allMenus.length && <button ref={optionsButton} className="web-player-icon" aria-label="Options" title="Options"
              aria-expanded={!!panel} onClick={() => (panel ? closePanel() : setPanel("main"))}>
              <SettingsIcon />
            </button>}
            {pictureInPicture.available && <button className="web-player-icon" onClick={togglePictureInPicture}
              aria-label="Picture-in-picture" aria-pressed={pictureInPicture.active} title={pictureInPictureLabel}>
              <PictureInPictureIcon />
            </button>}
            {!pictureInPicture.floating && <button className="web-player-icon" onClick={fullscreen} aria-label={fullscreenLabel} title={fullscreenLabel}>
              {isFullscreen ? <ExitFullscreenIcon /> : <FullscreenIcon />}
            </button>}
          </div>
        </div>
      </div>
      {panel && <OptionsPanel panelRef={panelRef} menus={allMenus} open={panel}
        onRow={chooseRow} onItem={chooseItem} onBack={panelBack} />}
    </section>
  );
}
