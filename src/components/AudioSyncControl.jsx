import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { storage, STORAGE_KEYS } from "../utils/storage";
import { AudioSyncIcon } from "./Icons";

const MAX_MS = 1000;
const STEP_MS = 50;
const PANEL_WIDTH = 290;

const clamp = (ms) => Math.max(-MAX_MS, Math.min(MAX_MS, ms));
const format = (ms) => `${ms > 0 ? "+" : ""}${ms} ms`;

const loadOffset = (key) =>
  clamp(Number(storage.get(STORAGE_KEYS.AUDIO_SYNC_OFFSETS)?.[key]) || 0);

function storeOffset(key, ms) {
  const all = { ...storage.get(STORAGE_KEYS.AUDIO_SYNC_OFFSETS) };
  if (ms) all[key] = ms;
  else delete all[key];
  storage.set(STORAGE_KEYS.AUDIO_SYNC_OFFSETS, all);
}

/**
 * Player overlay button + panel to shift the audio against the video.
 * The offset is remembered per `syncKey` (title + source), since the delay
 * usually comes from the specific stream.
 */
export default function AudioSyncControl({ syncKey, onOpen }) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(() => loadOffset(syncKey));
  const [panelPos, setPanelPos] = useState(null);
  const [status, setStatus] = useState(null);
  const btnRef = useRef(null);
  const panelRef = useRef(null);
  const open = !!panelPos;

  // Load + apply the remembered offset for this title / source
  useEffect(() => {
    const ms = loadOffset(syncKey);
    setOffset(ms);
    window.electron?.setAvSync?.(ms);
  }, [syncKey]);

  const change = useCallback(
    (value) => {
      const ms = clamp(value);
      setOffset(ms);
      storeOffset(syncKey, ms);
      window.electron?.setAvSync?.(ms);
    },
    [syncKey],
  );

  // Changed via keyboard shortcut inside the player
  useEffect(
    () =>
      window.electron?.onAvSyncChanged?.((ms) => {
        setOffset(ms);
        storeOffset(syncKey, ms);
      }),
    [syncKey],
  );

  // Warn if the current player can't be adjusted
  useEffect(() => {
    if (!open || offset === 0) {
      setStatus(null);
      return;
    }
    let cancelled = false;
    const check = async () => {
      const s = await window.electron?.getAvSyncStatus?.();
      if (!cancelled) setStatus(s);
    };
    const id = setInterval(check, 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [open, offset]);

  // Close on click outside (blur = click into the webview), scroll or Esc
  useEffect(() => {
    if (!open) return;
    const close = () => setPanelPos(null);
    const onMouseDown = (e) => {
      if (
        !btnRef.current?.contains(e.target) &&
        !panelRef.current?.contains(e.target)
      )
        close();
    };
    const onKeyDown = (e) => e.key === "Escape" && close();
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", close);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", close);
      window.removeEventListener("scroll", close, { capture: true });
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setPanelPos(null);
      return;
    }
    onOpen?.();
    const rect = btnRef.current.getBoundingClientRect();
    setPanelPos({
      top: rect.bottom + 6,
      left: Math.min(rect.left, window.innerWidth - PANEL_WIDTH - 12),
    });
  };

  const hint =
    offset === 0
      ? t("audioSync.inSync")
      : t(offset > 0 ? "audioSync.later" : "audioSync.earlier", {
          ms: Math.abs(offset),
        });

  return (
    <>
      <button
        ref={btnRef}
        className="player-overlay-btn"
        onClick={toggle}
        title={t("audioSync.title")}
      >
        <AudioSyncIcon />
        {offset !== 0 && format(offset)}
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            className="source-dropdown source-dropdown--fixed audio-sync"
            style={{ ...panelPos, width: PANEL_WIDTH }}
          >
            <div className="audio-sync__row">
              <strong>{t("audioSync.title")}</strong>
              <span className="audio-sync__value">{format(offset)}</span>
            </div>
            <input
              type="range"
              min={-MAX_MS}
              max={MAX_MS}
              step={10}
              value={offset}
              aria-label={t("audioSync.title")}
              onChange={(e) => change(Number(e.target.value))}
            />
            <div className="audio-sync__row">
              <button
                className="btn btn-ghost"
                disabled={offset <= -MAX_MS}
                onClick={() => change(offset - STEP_MS)}
              >
                −{STEP_MS}
              </button>
              <button
                className="btn btn-ghost"
                disabled={offset === 0}
                onClick={() => change(0)}
              >
                {t("audioSync.reset")}
              </button>
              <button
                className="btn btn-ghost"
                disabled={offset >= MAX_MS}
                onClick={() => change(offset + STEP_MS)}
              >
                +{STEP_MS}
              </button>
            </div>
            <div className="audio-sync__hint">{hint}</div>
            {status === "unsupported" && (
              <div className="audio-sync__hint audio-sync__hint--warn">
                {t("audioSync.unsupported")}
              </div>
            )}
            <div className="audio-sync__hint">{t("audioSync.shortcut")}</div>
          </div>,
          document.body,
        )}
    </>
  );
}
