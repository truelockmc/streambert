import { hasCapability, isWebBuild } from "../utils/capabilities";
import { useState, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { useTranslation, Trans } from "react-i18next";
import { UI_LANGUAGES, resolveLanguage } from "../i18n";
import { getGamepadFocus, setGamepadFocus } from "../utils/gamepadSpatialNav";
import { SETTINGS_TABS, tabForSection } from "../utils/settingsTabs";
import { useSettingsAutosave } from "../utils/useSettingsAutosave";
import { AGE_LIMIT_OPTIONS, canManageHousehold, isKidsProfile } from "../utils/profile";
import SourcesSection from "../components/settings/SourcesSection";
import AndroidAppSection from "../components/settings/AndroidAppSection";
import { isAndroidApp } from "../web/androidApp";
import Toggle from "../components/Toggle";
import UpdateModal from "../components/UpdateModal";
import {
  storage,
  STORAGE_KEYS,
  secureStorage,
  isElectron,
  clearAppCaches,
} from "../utils/storage";
import { clearTmdbCache } from "../utils/api";
import {
  ACCENT_PRESETS,
  applyAccentColor,
  THEME_PRESETS,
  applyTheme,
  DEFAULT_CUSTOM_VARS,
} from "../utils/appearance";
import { SUBTITLE_LANGUAGES } from "../utils/subtitles";
import { DEFAULT_INVIDIOUS_BASE } from "../components/TrailerModal";
import { RATING_COUNTRIES } from "../utils/ageRating";
import { WarningIcon } from "../components/Icons";
import {
  checkForUpdatesWithFallback,
  UPDATE_SOURCES,
  DEFAULT_UPDATE_SOURCE,
} from "../utils/updates";
import {
  HOME_ROWS,
  loadHomeLayout,
  loadHomeViewMode,
  saveHomeLayout,
  saveHomeViewMode,
} from "../utils/homeLayout";
import { collectBackupData, restoreBackupData } from "../utils/backup";
import { formatBytes } from "../utils/storage";
import {
  setTvRemoteModeEnabled,
  useTvRemoteMode,
} from "../utils/tvRemoteMode";

// ── Custom Select ─────────────────────────────────────────────────────────────
async function flushSettings() {
  try {
    return (await storage.flush()) !== false;
  } catch {
    return false;
  }
}

async function reportSettingsSave(setStatus, result) {
  if (result === undefined) setStatus(null);
  const ok = result ?? await flushSettings();
  setStatus(ok ? "saved" : "failed");
  if (ok) setTimeout(() => setStatus((status) => status === "saved" ? null : status), 2000);
  return ok;
}

function SettingsSaveStatus({ status, labelKey = "settings.common.savedCheck" }) {
  const { t } = useTranslation();
  if (status === "failed") return <span role="alert">{t("profiles.errors.requestFailed")}</span>;
  return status === "saved" && <span role="status" style={{ fontSize: 13, color: "#48c774" }}>{t(labelKey)}</span>;
}

function SettingsSelect({ value, onChange, options, style, label, invalid }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const triggerRef = useRef(null);
  const selectedLabel =
    options.find((o) => String(o.value) === String(value))?.label ?? value;

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  function close() {
    setOpen(false);
    const trigger = triggerRef.current;
    if (ref.current?.contains(getGamepadFocus())) setGamepadFocus(trigger, { scroll: false });
    else trigger?.focus({ preventScroll: true });
  }

  return (
    <div
      ref={ref}
      data-gamepad-popover={open ? "" : undefined}
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      style={{ position: "relative", display: "inline-block", ...style }}
    >
      {/* Trigger button */}
      <button
        ref={triggerRef}
        type="button"
        aria-label={label ? label + ", " + selectedLabel : undefined}
        aria-expanded={open}
        aria-invalid={invalid}
        data-gamepad-close={open ? "" : undefined}
        onClick={() => open ? close() : setOpen(true)}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 28,
          padding: "9px 14px",
          background: open ? "var(--surface3)" : "var(--surface2)",
          border: `1px solid ${open ? "var(--red)" : "var(--border)"}`,
          boxShadow: open ? "0 0 0 3px rgba(229,9,20,0.12)" : "none",
          borderRadius: 8,
          color: "var(--text)",
          fontFamily: "var(--font-body)",
          fontSize: 14,
          cursor: "pointer",
          whiteSpace: "nowrap",
          minWidth: 0,
          transition: "border-color 0.15s, background 0.15s, box-shadow 0.15s",
        }}
        onMouseEnter={(e) => {
          if (!open) e.currentTarget.style.background = "var(--surface3)";
        }}
        onMouseLeave={(e) => {
          if (!open) e.currentTarget.style.background = "var(--surface2)";
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
          {selectedLabel}
        </span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--text3)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            flexShrink: 0,
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 0.2s",
          }}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {/* Dropdown panel */}
      {open && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            left: 0,
            zIndex: 999,
            background: "var(--surface3)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            boxShadow: "0 12px 40px rgba(0,0,0,0.55)",
            minWidth: "100%",
            maxHeight: 280,
            overflowY: "auto",
            padding: "4px",
          }}
        >
          {options.map((o) => {
            const active = String(o.value) === String(value);
            return (
              <button
                type="button"
                key={o.value}
                onClick={() => {
                  if (active) return;
                  onChange(o.value);
                  close();
                }}
                style={{
                  width: "100%",
                  border: 0,
                  textAlign: "left",
                  padding: "8px 12px",
                  fontSize: 14,
                  borderRadius: 7,
                  cursor: "pointer",
                  color: active ? "var(--red)" : "var(--text)",
                  background: active ? "rgba(229,9,20,0.10)" : "transparent",
                  fontWeight: active ? 600 : 400,
                  transition: "background 0.1s, color 0.1s",
                  whiteSpace: "nowrap",
                }}
                onMouseEnter={(e) => {
                  if (!active)
                    e.currentTarget.style.background = "rgba(255,255,255,0.06)";
                }}
                onMouseLeave={(e) => {
                  if (!active) e.currentTarget.style.background = "transparent";
                }}
              >
                {o.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Start page config ─────────────────────────────────────────────────────────

// Age limit options: null = none, or specific ages
// ── Confirmation Dialog ───────────────────────────────────────────────────────
function ResetConfirmDialog({ onConfirm, onCancel }) {
  const { t } = useTranslation();
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0,0,0,0.75)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          padding: "36px 40px",
          maxWidth: 460,
          width: "90%",
          boxShadow: "0 24px 64px rgba(0,0,0,0.6)",
        }}
      >
        {/* Warning icon */}
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: "50%",
            background: "rgba(229,9,20,0.12)",
            border: "1px solid rgba(229,9,20,0.3)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 20,
          }}
        >
          <WarningIcon size={24} />
        </div>

        <div
          style={{
            fontFamily: "var(--font-display)",
            fontSize: 26,
            letterSpacing: 1,
            marginBottom: 10,
          }}
        >
          {t("settings.reset.title")}
        </div>
        <div
          style={{
            fontSize: 13,
            color: "var(--text2)",
            lineHeight: 1.7,
            marginBottom: 28,
          }}
        >
          <Trans
            i18nKey="settings.reset.description"
            components={{
              hl: <span style={{ color: "var(--text)", fontWeight: 600 }} />,
            }}
          />
          <br />
          <br />
          <span style={{ color: "var(--red)" }}>
            {t("settings.common.cannotBeUndone")}
          </span>
        </div>

        <div style={{ display: "flex", gap: 12 }}>
          <button
            className="btn btn-ghost"
            style={{ flex: 1 }}
            onClick={onCancel}
          >
            {t("settings.common.cancel")}
          </button>
          <button
            className="btn"
            style={{
              flex: 1,
              background: "var(--red)",
              color: "#fff",
              border: "none",
              fontWeight: 600,
            }}
            onClick={onConfirm}
          >
            {t("settings.reset.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Generic Confirm Dialog ───────────────────────────────────────────────────
function ConfirmDialog({
  title,
  description,
  confirmLabel,
  onConfirm,
  onCancel,
  irreversible = true,
}) {
  const { t } = useTranslation();
  return (
    <div className="settings-confirm-overlay" role="alertdialog" aria-modal="true" aria-label={title}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0,0,0,0.75)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          padding: "36px 40px",
          maxWidth: 460,
          width: "90%",
          boxShadow: "0 24px 64px rgba(0,0,0,0.6)",
        }}
      >
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: "50%",
            background: "rgba(229,9,20,0.12)",
            border: "1px solid rgba(229,9,20,0.3)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 20,
          }}
        >
          <WarningIcon size={24} />
        </div>
        <div
          style={{
            fontFamily: "var(--font-display)",
            fontSize: 22,
            letterSpacing: 1,
            marginBottom: 10,
          }}
        >
          {title}
        </div>
        <div
          style={{
            fontSize: 13,
            color: "var(--text2)",
            lineHeight: 1.7,
            marginBottom: 28,
          }}
        >
          {description}
          {irreversible && <><br /><br /><span style={{ color: "var(--red)" }}>
            {t("settings.common.cannotBeUndone")}
          </span></>}
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          <button
            className="btn btn-ghost"
            style={{ flex: 1 }}
            data-gamepad-close
            onClick={onCancel}
          >
            {t("settings.common.cancel")}
          </button>
          <button
            className="btn"
            style={{
              flex: 1,
              background: "var(--red)",
              color: "#fff",
              border: "none",
              fontWeight: 600,
            }}
            onClick={onConfirm}
          >
            {confirmLabel ?? t("settings.common.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Toggle Switch ─────────────────────────────────────────────────────────────
// ── Status Badge ──────────────────────────────────────────────────────────────
function StatusBadge({ status }) {
  if (!status) return null;
  const isError = status.startsWith("✕");
  return (
    <div
      style={{
        marginTop: 10,
        fontSize: 13,
        fontWeight: 500,
        color: isError ? "var(--red)" : "#48c774",
      }}
    >
      {status}
    </div>
  );
}

// ── Clean Row ─────────────────────────────────────────────────────────────────
function CleanRow({
  title,
  description,
  buttonLabel,
  onAction,
  danger,
  sizeLabel,
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [hovered, setHovered] = useState(false);

  const handle = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const result = await onAction();
      if (result?.cancelled) {
        // User dismissed the confirm dialog
        return;
      }
      setStatus(result?.msg || t("settings.common.doneStatus"));
      setTimeout(() => setStatus(null), 4000);
    } catch (e) {
      setStatus("✕ " + (e.message || t("settings.common.somethingWrong")));
      setTimeout(() => setStatus(null), 4000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: 24,
      }}
    >
      <div style={{ flex: 1 }}>
        <div
          style={{
            fontSize: 15,
            fontWeight: 600,
            color: "var(--text)",
            marginBottom: 4,
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          {title}
          {sizeLabel && (
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: "var(--text2)",
                background: "var(--surface2)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                padding: "3px 10px",
                letterSpacing: 0.2,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {sizeLabel}
            </span>
          )}
        </div>
        <div style={{ fontSize: 13, color: "var(--text3)", lineHeight: 1.6 }}>
          {description}
        </div>
        <StatusBadge status={status} />
      </div>
      <div style={{ flexShrink: 0, paddingTop: 2 }}>
        <button
          className="btn btn-ghost"
          disabled={busy}
          onClick={handle}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          style={
            danger
              ? {
                  color: hovered ? "#fff" : "var(--red)",
                  background: hovered ? "rgba(229,9,20,0.85)" : "transparent",
                  borderColor: hovered ? "transparent" : "rgba(229,9,20,0.35)",
                  opacity: busy ? 0.5 : 1,
                  transition: "all 0.2s",
                }
              : { opacity: busy ? 0.5 : 1 }
          }
        >
          {busy ? t("settings.common.working") : buttonLabel}
        </button>
      </div>
    </div>
  );
}

// ── Version & Update Section ──────────────────────────────────────────────────
function VersionSection() {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState(null); // { latest, current, url, hasUpdate } | { error }
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [autoCheck, setAutoCheck] = useState(() => {
    const stored = storage.get(STORAGE_KEYS.AUTO_CHECK_UPDATES);
    return stored === null || stored === undefined ? true : !!stored;
  });
  const [autoSaved, setAutoSaved] = useState(false);
  const [currentVersion, setCurrentVersion] = useState("0.0.0");
  const [updateSource, setUpdateSource] = useState(
    () => UPDATE_SOURCES[storage.get(STORAGE_KEYS.UPDATE_SOURCE)] ? storage.get(STORAGE_KEYS.UPDATE_SOURCE) : DEFAULT_UPDATE_SOURCE,
  );

  useEffect(() => {
    if (window.electron?.getAppVersion) {
      window.electron.getAppVersion().then((v) => {
        setCurrentVersion(v);
      });
    }
  }, []);

  const runCheck = async () => {
    setChecking(true);
    setResult(null);
    try {
      const r = await checkForUpdatesWithFallback(updateSource);
      setResult(r);
    } catch (e) {
      setResult({
        error:
          e.message ||
          t("settings.version.couldNotReach", {
            name:
              UPDATE_SOURCES[updateSource]?.label ||
              t("settings.version.theUpdateServer"),
          }),
      });
    } finally {
      setChecking(false);
    }
  };

  const changeSource = (src) => {
    if (src === updateSource) return;
    setUpdateSource(src);
    storage.set(STORAGE_KEYS.UPDATE_SOURCE, src);
    setResult(null);
  };

  const toggleAuto = (val) => {
    setAutoCheck(val);
    storage.set(STORAGE_KEYS.AUTO_CHECK_UPDATES, val ? 1 : 0);
    setAutoSaved(true);
    setTimeout(() => setAutoSaved(false), 1800);
  };

  return (
    <div style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.version.title")}
      </div>

      {/* Version row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          flexWrap: "wrap",
          marginBottom: 20,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 13, color: "var(--text3)" }}>
            {t("settings.version.current")}
          </span>
          <code
            style={{
              fontSize: 14,
              fontWeight: 700,
              color: "var(--text)",
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: "4px 12px",
            }}
          >
            v{currentVersion}
          </code>
        </div>

        <button
          className="btn btn-ghost"
          disabled={checking}
          onClick={runCheck}
          style={{ opacity: checking ? 0.6 : 1 }}
        >
          {checking ? t("settings.version.checking") : t("settings.version.check")}
        </button>

        {/* Update source toggle (only when there's more than one source) */}
        {Object.keys(UPDATE_SOURCES).length > 1 && <div
          style={{
            display: "inline-flex",
            border: "1px solid var(--border)",
            borderRadius: 8,
            overflow: "hidden",
          }}
        >
          {Object.values(UPDATE_SOURCES).map((src) => (
            <button
              key={src.id}
              onClick={() => changeSource(src.id)}
              disabled={checking}
              title={t("settings.version.checkVia", { source: src.label })}
              style={{
                border: "none",
                padding: "6px 12px",
                fontSize: 12,
                fontWeight: 600,
                cursor: checking ? "not-allowed" : "pointer",
                background:
                  updateSource === src.id ? "var(--red)" : "var(--surface2)",
                color: updateSource === src.id ? "#fff" : "var(--text3)",
              }}
            >
              {src.label}
            </button>
          ))}
        </div>}

        {result && !result.error && result.hasUpdate && (
          <button
            onClick={() => setShowUpdateModal(true)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              background: "rgba(229,9,20,0.12)",
              border: "1px solid rgba(229,9,20,0.4)",
              color: "var(--red)",
              borderRadius: 8,
              padding: "6px 14px",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              transition: "background 0.2s",
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.background = "rgba(229,9,20,0.22)")
            }
            onMouseLeave={(e) =>
              (e.currentTarget.style.background = "rgba(229,9,20,0.12)")
            }
          >
            {t("settings.version.available", { version: result.latest })}
          </button>
        )}

        {result?.usedFallback && (
          <span style={{ fontSize: 12, color: "var(--text3)" }}>
            {t("settings.version.fallback", {
              from:
                UPDATE_SOURCES[result.fallbackFrom]?.label ||
                result.fallbackFrom,
              used: result.sourceLabel,
            })}
          </span>
        )}

        {result && !result.error && !result.hasUpdate && (
          <span style={{ fontSize: 13, color: "#48c774", fontWeight: 500 }}>
            {t("settings.version.upToDate")}
          </span>
        )}

        {result?.error && (
          <span style={{ fontSize: 13, color: "var(--red)" }}>
            ✕ {result.error}
          </span>
        )}
      </div>

      {showUpdateModal && result?.hasUpdate && (
        <UpdateModal
          updateInfo={result}
          onClose={() => setShowUpdateModal(false)}
        />
      )}

      {/* Auto-check toggle */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <Toggle
          value={autoCheck}
          onChange={toggleAuto}
          title={
            autoCheck
              ? t("settings.version.disableAutoCheck")
              : t("settings.version.enableAutoCheck")
          }
        />
        <div>
          <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}>
            {t("settings.version.autoCheckTitle")}
          </div>
          <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
            {t("settings.version.autoCheckDesc")}
          </div>
        </div>
        {autoSaved && (
          <span style={{ fontSize: 12, color: "#48c774" }}>
            {t("settings.common.savedCheck")}
          </span>
        )}
      </div>
    </div>
  );
}

// ── Home Layout Section ───────────────────────────────────────────────────────
function HomeLayoutSection() {
  const { t } = useTranslation();
  const canDrag = !isAndroidApp();
  const [order, setOrder] = useState(() => {
    const { order: o } = loadHomeLayout();
    return o;
  });
  const [visible, setVisible] = useState(() => {
    const { visible: v } = loadHomeLayout();
    return v;
  });
  const [viewMode, setViewMode] = useState(() => loadHomeViewMode());
  const [saved, setSaved] = useState(false);
  const dragItem = useRef(null);
  const moveFocus = useRef(null);

  useLayoutEffect(() => {
    const pending = moveFocus.current;
    moveFocus.current = null;
    if (!pending) return;
    const { button, gamepad } = pending;
    const target = button.disabled ? button.parentElement?.querySelector("button:not(:disabled)") : button;
    if (gamepad) setGamepadFocus(target);
    else target?.focus();
  }, [order]);

  const moveRow = (from, to) => {
    if (from === null || from === to || to < 0 || to >= order.length) return;
    setOrder((prev) => {
      const next = [...prev];
      const [row] = next.splice(from, 1);
      next.splice(to, 0, row);
      return next;
    });
    setSaved(false);
  };

  const toggleVisible = (id) => {
    setVisible((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const autosave = useSettingsAutosave({ order, visible, viewMode }, (changed) => {
    saveHomeLayout(changed.has("order") ? order : undefined, changed.has("visible") ? visible : undefined);
    if (changed.has("viewMode")) saveHomeViewMode(viewMode);
    return reportSettingsSave(setSaved);
  });

  const rowLabels = Object.fromEntries(
    HOME_ROWS.map((r) => [r.id, r.labelKey ? t(r.labelKey) : r.label]),
  );

  return (
    <div {...autosave} style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.homeLayout.title")}
      </div>
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 16,
          lineHeight: 1.6,
        }}
      >
        {t("settings.homeLayout.description")}
      </div>

      {/* ── View mode selector ── */}
      <div style={{ marginBottom: 20 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text2)",
            marginBottom: 8,
            textTransform: "uppercase",
            letterSpacing: "0.05em",
          }}
        >
          {t("settings.homeLayout.rowStyle")}
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          {[
            {
              value: "carousel",
              label: t("settings.homeLayout.carousel"),
              desc: t("settings.homeLayout.carouselDesc"),
            },
            {
              value: "list",
              label: t("settings.homeLayout.grid"),
              desc: t("settings.homeLayout.gridDesc"),
            },
          ].map(({ value, label, desc }) => (
            <button
              key={value}
              onClick={() => setViewMode(value)}
              style={{
                flex: 1,
                maxWidth: 220,
                padding: "10px 14px",
                borderRadius: 8,
                border: `2px solid ${viewMode === value ? "var(--red)" : "var(--border)"}`,
                background:
                  viewMode === value
                    ? "color-mix(in srgb, var(--red) 12%, var(--surface))"
                    : "var(--surface)",
                color: viewMode === value ? "var(--text)" : "var(--text2)",
                cursor: "pointer",
                textAlign: "left",
                transition: "border-color 0.15s, background 0.15s",
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 14 }}>{label}</div>
              <div
                style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}
              >
                {desc}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          maxWidth: 480,
        }}
      >
        {order.map((id, idx) => (
          <div
            key={id}
            draggable={canDrag}
            onDragStart={() => { dragItem.current = idx; }}
            onDragEnd={() => { dragItem.current = null; }}
            onDragOver={(e) => {
              if (dragItem.current !== null) e.preventDefault();
            }}
            onDrop={(e) => {
              if (dragItem.current === null) return;
              e.preventDefault();
              moveRow(dragItem.current, idx);
              dragItem.current = null;
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "6px 10px",
              cursor: canDrag ? "grab" : undefined,
              userSelect: "none",
            }}
          >
            {canDrag && <span aria-hidden="true" style={{ color: "var(--text3)" }}>⠿</span>}

            <span
              style={{
                flex: 1,
                fontSize: 14,
                fontWeight: 500,
                color: visible[id] ? "var(--text)" : "var(--text3)",
              }}
            >
              {rowLabels[id] || id}
            </span>

            <div className="home-layout-move">
              {[-1, 1].map((step) => (
                <button
                  key={step}
                  type="button"
                  className="btn btn-ghost"
                  aria-label={t(step < 0 ? "settings.homeLayout.moveUp" : "settings.homeLayout.moveDown", {
                    row: rowLabels[id] || id,
                  })}
                  disabled={idx + step < 0 || idx + step >= order.length}
                  onClick={({ currentTarget: button }) => {
                    const gamepad = getGamepadFocus() === button;
                    if (gamepad || document.activeElement === button) {
                      moveFocus.current = { button, gamepad };
                    }
                    moveRow(idx, idx + step);
                  }}
                >
                  {step < 0 ? "↑" : "↓"}
                </button>
              ))}
            </div>

            <Toggle
              value={visible[id]}
              onChange={() => toggleVisible(id)}
              title={
                visible[id]
                  ? t("settings.homeLayout.hideRow")
                  : t("settings.homeLayout.showRow")
              }
            />
          </div>
        ))}
      </div>

      <div
        style={{
          marginTop: 16,
          display: "flex",
          alignItems: "center",
          gap: 12,
        }}
      >
        <SettingsSaveStatus status={saved} />
      </div>
    </div>
  );
}

// ── Scheduled Backup Section ──────────────────────────────────────────────────
const FREQUENCY_OPTIONS = [
  { value: "startup", labelKey: "settings.backup.onStart" },
  { value: "daily", labelKey: "settings.backup.daily" },
  { value: "weekly", labelKey: "settings.backup.weekly" },
  { value: "monthly", labelKey: "settings.backup.monthly" },
];

function ScheduledBackupSection() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [backupPath, setBackupPath] = useState("");
  const [keepCount, setKeepCount] = useState(5);
  const [frequency, setFrequency] = useState("startup");
  const [feedback, setFeedback] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isElectron) {
      setLoading(false);
      return;
    }
    window.electron.getScheduledBackupSettings().then((s) => {
      if (s) {
        setEnabled(!!s.enabled);
        setBackupPath(s.path || "");
        setKeepCount(s.keepCount ?? 5);
        setFrequency(s.frequency || "startup");
      }
      setLoading(false);
    });
  }, []);

  const pickFolder = async () => {
    if (!isElectron) return;
    const folder = await window.electron.pickFolder();
    if (folder) setBackupPath(folder);
  };

  const autosave = useSettingsAutosave({ enabled, backupPath, keepCount, frequency }, async () => {
    const settings = {
      enabled,
      path: backupPath,
      keepCount: Math.max(1, Math.min(99, Number(keepCount) || 5)),
      frequency,
      lastRun: null,
    };
    try {
      const existing = await window.electron.getScheduledBackupSettings();
      if (existing?.lastRun) settings.lastRun = existing.lastRun;
      const result = await window.electron.setScheduledBackupSettings(settings);
      if (result?.ok !== true) throw new Error("Could not save backup settings");
      setFeedback("settings.common.savedCheck");
    } catch {
      setFeedback("profiles.errors.requestFailed");
      return false;
    }
  }, isElectron && !loading);

  if (!isElectron || loading) return null;

  return (
    <div
      {...autosave}
      style={{
        marginTop: 28,
        padding: "20px 22px",
        background: "var(--surface2)",
        border: "1px solid var(--border)",
        borderRadius: 10,
      }}
    >
      {/* Header row with toggle */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginBottom: enabled ? 20 : 0,
        }}
      >
        <Toggle value={enabled} onChange={setEnabled} />
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>
            {t("settings.backup.scheduled")}
          </div>
          <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
            {t("settings.backup.scheduledDesc")}
          </div>
        </div>
      </div>

      {enabled && (
        <>
          {/* Backup path */}
          <div style={{ marginBottom: 14 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: "var(--text2)",
                marginBottom: 6,
              }}
            >
              {t("settings.backup.folder")}
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                className="apikey-input"
                style={{ flex: 1, marginBottom: 0 }}
                placeholder="/home/you/Backups"
                value={backupPath}
                onChange={(e) => setBackupPath(e.target.value)}
              />
              <button
                className="btn btn-ghost"
                style={{ padding: "7px 14px", fontSize: 13 }}
                onClick={pickFolder}
              >
                {t("settings.backup.browse")}
              </button>
            </div>
          </div>

          {/* Frequency + Keep count row */}
          <div
            style={{
              display: "flex",
              gap: 16,
              flexWrap: "wrap",
              marginBottom: 16,
            }}
          >
            <div style={{ flex: 1, minWidth: 160 }}>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--text2)",
                  marginBottom: 6,
                }}
              >
                {t("settings.backup.frequency")}
              </div>
              <SettingsSelect
                value={frequency}
                onChange={(v) => setFrequency(v)}
                options={FREQUENCY_OPTIONS.map((o) => ({
                  value: o.value,
                  label: t(o.labelKey),
                }))}
                style={{ width: "100%" }}
              />
            </div>

            <div style={{ flex: 1, minWidth: 120 }}>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--text2)",
                  marginBottom: 6,
                }}
              >
                {t("settings.backup.keepLast")}
              </div>
              <input
                type="number"
                min={1}
                max={99}
                className="apikey-input"
                style={{ width: "100%", marginBottom: 0 }}
                value={keepCount}
                onChange={(e) => setKeepCount(e.target.value)}
              />
            </div>
          </div>

        </>
      )}

      {feedback && <span role="status">{t(feedback)}</span>}
    </div>
  );
}

// ── Backup & Restore ─────────────────────────────────────────────────────────
function BackupRestoreSection({ onRestored }) {
  const { t } = useTranslation();
  const [restoreStatus, setRestoreStatus] = useState(null);

  const handleExport = () => {
    const backup = {
      version: 1,
      exportedAt: new Date().toISOString(),
      data: collectBackupData(),
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `streambert-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const backup = JSON.parse(ev.target.result);
        if (!backup?.data)
          throw new Error(t("settings.backup.invalidFile"));
        restoreBackupData(backup.data);
        await storage.flush();
        setRestoreStatus(t("settings.backup.restored"));
        setTimeout(() => window.location.reload(), 1200);
        onRestored?.();
      } catch (err) {
        setRestoreStatus(
          "✕ " + (err.message || t("settings.backup.couldNotRead")),
        );
        setTimeout(() => setRestoreStatus(null), 4000);
      }
    };
    reader.readAsText(file);
    // Reset input so same file can be re-selected
    e.target.value = "";
  };

  return (
    <div style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.backup.title")}
      </div>
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 20,
          lineHeight: 1.6,
        }}
      >
        {t("settings.backup.description")}
      </div>
      <div
        style={{
          display: "flex",
          gap: 12,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <button className="btn btn-primary" onClick={handleExport}>
          {t("settings.backup.export")}
        </button>
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "9px 18px",
            background: "var(--surface2)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            fontSize: 14,
            fontWeight: 600,
            color: "var(--text)",
            cursor: "pointer",
            transition: "background 0.15s",
          }}
          onMouseEnter={(e) =>
            (e.currentTarget.style.background = "var(--surface)")
          }
          onMouseLeave={(e) =>
            (e.currentTarget.style.background = "var(--surface2)")
          }
        >
          {t("settings.backup.import")}
          <input
            type="file"
            accept=".json,application/json"
            onChange={handleImport}
            style={{ display: "none" }}
          />
        </label>
        {restoreStatus && (
          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: restoreStatus.startsWith("✕") ? "var(--red)" : "#48c774",
            }}
          >
            {restoreStatus}
          </span>
        )}
      </div>
      {hasCapability("scheduledBackup") && <ScheduledBackupSection />}
    </div>
  );
}

// ── Start Page Section ────────────────────────────────────────────────────────
// ── Appearance Section ────────────────────────────────────────────────────────
function AppearanceSection() {
  const { t } = useTranslation();
  const [accent, setAccent] = useState(
    () => storage.get(STORAGE_KEYS.ACCENT_COLOR) || "red",
  );
  const [fontSize, setFontSize] = useState(
    () => storage.get(STORAGE_KEYS.FONT_SIZE) || "normal",
  );
  const [compact, setCompact] = useState(
    () => !!storage.get(STORAGE_KEYS.COMPACT_MODE),
  );
  const [noAnim, setNoAnim] = useState(
    () => !!storage.get(STORAGE_KEYS.REDUCE_ANIMATIONS),
  );
  const [gamepadEnabled, setGamepadEnabled] = useState(
    () => storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false,
  );
  const tvRemoteEnabled = useTvRemoteMode();
  const [tvRemote, setTvRemote] = useState(null);
  const [tvRemoteSave, setTvRemoteSave] = useState("idle");
  const [accentInPlayer, setAccentInPlayer] = useState(
    () => storage.get(STORAGE_KEYS.ACCENT_IN_PLAYER) !== false,
  );
  const [theme, setTheme] = useState(
    () => storage.get(STORAGE_KEYS.THEME) || "dark",
  );
  const [customVars, setCustomVars] = useState(
    () =>
      storage.get(STORAGE_KEYS.CUSTOM_THEME_VARS) || { ...DEFAULT_CUSTOM_VARS },
  );
  const [showCustomEditor, setShowCustomEditor] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleThemeSelect = (id) => {
    if (id === theme) return;
    setTheme(id);
    if (id !== "custom") {
      applyTheme(id);
    } else {
      applyTheme("custom", customVars);
      setShowCustomEditor(true);
    }
  };

  const handleCustomVarChange = (prop, value) => {
    if (customVars[prop] === value) return;
    const next = { ...customVars, [prop]: value };
    setCustomVars(next);
    applyTheme("custom", next);
  };

  const autosave = useSettingsAutosave({ accent, accentInPlayer, fontSize, compact, noAnim,
    gamepadEnabled, theme, customVars, tvRemote }, async (changed, confirm) => {
    setSaved(null);
    if (changed.has("accent")) storage.set(STORAGE_KEYS.ACCENT_COLOR, accent);
    if (changed.has("accentInPlayer")) storage.set(STORAGE_KEYS.ACCENT_IN_PLAYER, accentInPlayer);
    if (changed.has("fontSize")) {
      storage.set(STORAGE_KEYS.FONT_SIZE, fontSize);
      const zoom = { sm: 0.85, normal: 1, lg: 1.15 };
      window.electron?.setZoomFactor?.(zoom[fontSize] ?? 1);
    }
    if (changed.has("compact")) {
      storage.set(STORAGE_KEYS.COMPACT_MODE, compact ? 1 : 0);
      document.body.classList.toggle("compact-mode", compact);
    }
    if (changed.has("noAnim")) {
      storage.set(STORAGE_KEYS.REDUCE_ANIMATIONS, noAnim ? 1 : 0);
      document.body.classList.toggle("no-anim", noAnim);
    }
    if (changed.has("gamepadEnabled")) {
      storage.set(STORAGE_KEYS.GAMEPAD_ENABLED, gamepadEnabled);
      window.dispatchEvent(new CustomEvent("streambert:gamepad-settings-changed"));
    }
    if (changed.has("theme")) storage.set(STORAGE_KEYS.THEME, theme);
    if (changed.has("customVars")) storage.set(STORAGE_KEYS.CUSTOM_THEME_VARS, customVars);
    if (changed.has("accent") || changed.has("accentInPlayer")) {
      window.dispatchEvent(new CustomEvent("streambert:player-settings-changed"));
    }
    const storedKeys = [...changed].filter((key) => key !== "tvRemote");
    const stored = !storedKeys.length || await flushSettings();
    if (stored) storedKeys.forEach(confirm);
    if (changed.has("tvRemote") && tvRemote !== null) {
      setTvRemoteSave("saving");
      if (!(await setTvRemoteModeEnabled(tvRemote))) {
        setTvRemoteSave("failed");
        if (!stored) void reportSettingsSave(setSaved, false);
        return false;
      }
      setTvRemoteSave("idle");
      confirm("tvRemote");
    }
    return reportSettingsSave(setSaved, stored);
  });

  const CUSTOM_VAR_LABELS = {
    "--bg": t("settings.appearance.varBg"),
    "--surface": t("settings.appearance.varSurface"),
    "--surface2": t("settings.appearance.varSurface2"),
    "--surface3": t("settings.appearance.varSurface3"),
    "--border": t("settings.appearance.varBorder"),
    "--text": t("settings.appearance.varText"),
    "--text2": t("settings.appearance.varText2"),
    "--text3": t("settings.appearance.varText3"),
  };

  return (
    <div {...autosave} style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.appearance.title")}
      </div>

      {/* Theme */}
      <div style={{ marginBottom: 24 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text2)",
            marginBottom: 10,
          }}
        >
          {t("settings.appearance.theme")}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {THEME_PRESETS.map((tp) => (
            <button
              key={tp.id}
              onClick={() => handleThemeSelect(tp.id)}
              title={t(`settings.appearance.themes.${tp.id}.description`)}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                padding: "10px 14px",
                borderRadius: "var(--radius)",
                background:
                  theme === tp.id
                    ? "color-mix(in srgb, var(--red) 15%, var(--surface2))"
                    : "var(--surface2)",
                border:
                  theme === tp.id
                    ? "1.5px solid var(--red)"
                    : "1.5px solid var(--border)",
                cursor: "pointer",
                transition: "border-color 0.15s, background 0.15s",
                minWidth: 70,
              }}
            >
              {/* Mini preview swatch */}
              <div
                style={{
                  width: 40,
                  height: 28,
                  borderRadius: 4,
                  background:
                    tp.id === "custom"
                      ? `linear-gradient(135deg, ${customVars["--bg"]} 50%, ${customVars["--surface2"]} 50%)`
                      : tp.vars
                        ? `linear-gradient(135deg, ${tp.vars["--bg"]} 50%, ${tp.vars["--surface2"]} 50%)`
                        : "var(--surface3)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontSize: 12,
                  fontWeight: theme === tp.id ? 600 : 400,
                  color: theme === tp.id ? "var(--text)" : "var(--text2)",
                  whiteSpace: "nowrap",
                }}
              >
                {t(`settings.appearance.themes.${tp.id}.label`)}
              </span>
            </button>
          ))}
        </div>
        <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 8 }}>
          {theme && t(`settings.appearance.themes.${theme}.description`)}
        </div>
      </div>

      {/* Custom theme editor */}
      {theme === "custom" && (
        <div style={{ marginBottom: 24 }}>
          <button
            onClick={() => setShowCustomEditor((v) => !v)}
            className="btn btn-ghost"
            style={{ fontSize: 12, padding: "5px 12px", marginBottom: 12 }}
          >
            {showCustomEditor
              ? t("settings.appearance.hideCustom")
              : t("settings.appearance.editCustom")}
          </button>
          {showCustomEditor && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
                gap: 12,
                padding: 16,
                background: "var(--surface2)",
                borderRadius: "var(--radius)",
                border: "1px solid var(--border)",
              }}
            >
              {Object.entries(CUSTOM_VAR_LABELS).map(([prop, label]) => (
                <div
                  key={prop}
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    type="color"
                    value={customVars[prop] || "#000000"}
                    onChange={(e) =>
                      handleCustomVarChange(prop, e.target.value)
                    }
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 4,
                      border: "1px solid var(--border)",
                      cursor: "pointer",
                      background: "none",
                      padding: 2,
                      flexShrink: 0,
                    }}
                  />
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text)",
                        fontWeight: 500,
                      }}
                    >
                      {label}
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        color: "var(--text3)",
                        fontFamily: "monospace",
                      }}
                    >
                      {customVars[prop]}
                    </div>
                  </div>
                </div>
              ))}
              <div
                style={{
                  gridColumn: "1 / -1",
                  display: "flex",
                  gap: 8,
                  marginTop: 4,
                }}
              >
                <button
                  className="btn btn-ghost"
                  style={{ fontSize: 12, padding: "5px 12px" }}
                  onClick={() => {
                    setCustomVars({ ...DEFAULT_CUSTOM_VARS });
                    applyTheme("custom", DEFAULT_CUSTOM_VARS);
                  }}
                >
                  {t("settings.appearance.resetDefaults")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Accent Colour */}
      <div style={{ marginBottom: 24 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text2)",
            marginBottom: 10,
          }}
        >
          {t("settings.appearance.accentColour")}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {ACCENT_PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                if (p.id === accent) return;
                setAccent(p.id);
                applyAccentColor(p.id);
              }}
              title={t(`settings.appearance.accents.${p.id}`)}
              style={{
                width: 32,
                height: 32,
                borderRadius: "50%",
                background: p.color,
                border:
                  accent === p.id
                    ? `3px solid var(--text)`
                    : "3px solid transparent",
                outline: accent === p.id ? `2px solid ${p.color}` : "none",
                outlineOffset: 2,
                cursor: "pointer",
                transition: "transform 0.15s",
                transform: accent === p.id ? "scale(1.15)" : "scale(1)",
                flexShrink: 0,
              }}
            />
          ))}
        </div>
        <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 8 }}>
          {t("settings.appearance.accentApplied", {
            colour: t(`settings.appearance.accents.${accent}`),
          })}
        </div>
        {/* Accent in streaming player */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            marginTop: 14,
          }}
        >
          <Toggle value={accentInPlayer} onChange={setAccentInPlayer} />
          <div>
            <div
              style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}
            >
              {t("settings.appearance.accentInPlayer")}
            </div>
            <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
              {t("settings.appearance.accentInPlayerDesc")}
            </div>
          </div>
        </div>
      </div>

      {/* Font Size */}
      <div style={{ marginBottom: 24 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text2)",
            marginBottom: 10,
          }}
        >
          {t("settings.appearance.fontSize")}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {[
            { id: "sm", label: t("settings.appearance.fontSmall") },
            { id: "normal", label: t("settings.appearance.fontNormal") },
            { id: "lg", label: t("settings.appearance.fontLarge") },
          ].map((o) => (
            <button
              key={o.id}
              onClick={() => setFontSize(o.id)}
              className={
                fontSize === o.id ? "btn btn-primary" : "btn btn-ghost"
              }
              style={{
                padding: "7px 18px",
                fontSize: o.id === "sm" ? 12 : o.id === "lg" ? 16 : 14,
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      {/* Toggles */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 16,
          marginBottom: 24,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Toggle value={compact} onChange={setCompact} />
          <div>
            <div
              style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}
            >
              {t("settings.appearance.compact")}
            </div>
            <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
              {t("settings.appearance.compactDesc")}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Toggle value={noAnim} onChange={setNoAnim} />
          <div>
            <div
              style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}
            >
              {t("settings.appearance.reduceAnim")}
            </div>
            <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
              {t("settings.appearance.reduceAnimDesc")}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Toggle value={gamepadEnabled} onChange={setGamepadEnabled} />
          <div>
            <div
              style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}
            >
              {t("settings.appearance.controller")}
            </div>
            <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
              {t("settings.appearance.controllerDesc")}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Toggle value={tvRemote ?? tvRemoteEnabled} disabled={tvRemoteSave === "saving"}
            onChange={setTvRemote} />
          <div>
            <div
              style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}
            >
              TV remote / keyboard navigation
            </div>
            <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
              Use arrow keys and Enter (TV remotes) to move around and control
              playback: Enter play/pause, ←/→ seek, {isAndroidApp() ? "Back to exit." : "↓ twice or Back to exit."}
            </div>
          </div>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {tvRemoteSave === "failed" && (
          <span role="alert">{t("settings.appearance.tvRemoteSaveFailed")}</span>
        )}
        <SettingsSaveStatus status={saved} />
      </div>
    </div>
  );
}

// ── Library & Privacy Section ─────────────────────────────────────────────────
function LibraryPrivacySection() {
  const { t } = useTranslation();
  const [sort, setSort] = useState(
    () => storage.get(STORAGE_KEYS.LIBRARY_SORT) || "manual",
  );
  const [historyEnabled, setHistoryEnabled] = useState(() => {
    const v = storage.get(STORAGE_KEYS.HISTORY_ENABLED);
    return v === 0 || v === false ? false : true;
  });
  const [saved, setSaved] = useState(false);

  const autosave = useSettingsAutosave({ sort, historyEnabled }, (changed) => {
    if (changed.has("sort")) storage.set(STORAGE_KEYS.LIBRARY_SORT, sort);
    if (changed.has("historyEnabled")) storage.set(STORAGE_KEYS.HISTORY_ENABLED, historyEnabled ? 1 : 0);
    if (changed.has("sort")) window.dispatchEvent(
      new CustomEvent("streambert:library-sort-changed", { detail: sort }),
    );
    return reportSettingsSave(setSaved);
  });

  const SORT_OPTIONS = [
    { value: "manual", label: t("settings.library.sortManual") },
    { value: "title", label: t("settings.library.sortTitle") },
    { value: "rating", label: t("settings.library.sortRating") },
    { value: "year", label: t("settings.library.sortYear") },
  ];

  return (
    <div {...autosave} style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.library.title")}
      </div>

      {/* Watchlist Sort */}
      <div style={{ marginBottom: 24 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text2)",
            marginBottom: 8,
          }}
        >
          {t("settings.library.sortOrder")}
        </div>
        <div
          style={{
            fontSize: 13,
            color: "var(--text3)",
            marginBottom: 12,
            lineHeight: 1.6,
          }}
        >
          {t("settings.library.sortOrderDesc")}
        </div>
        <SettingsSelect
          value={sort}
          onChange={(v) => setSort(v)}
          options={SORT_OPTIONS}
        />
      </div>

      {/* Watch History Toggle */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Toggle value={historyEnabled} onChange={setHistoryEnabled} />
          <div>
            <div
              style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}
            >
              {t("settings.library.recordHistory")}
            </div>
            <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
              {t("settings.library.recordHistoryDesc")}
            </div>
          </div>
        </div>
        {!historyEnabled && (
          <div
            style={{
              marginTop: 12,
              fontSize: 13,
              color: "var(--red)",
              background: "rgba(229,9,20,0.08)",
              border: "1px solid rgba(229,9,20,0.2)",
              borderRadius: 8,
              padding: "10px 14px",
            }}
          >
            {t("settings.library.historyDisabled")}
          </div>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <SettingsSaveStatus status={saved} />
      </div>
    </div>
  );
}

function StartPageSection() {
  const { t } = useTranslation();
  const [startPage, setStartPage] = useState(
    () => storage.get(STORAGE_KEYS.START_PAGE) || "home",
  );
  const [saved, setSaved] = useState(false);

  const autosave = useSettingsAutosave({ startPage }, () => {
    storage.set(STORAGE_KEYS.START_PAGE, startPage);
    return reportSettingsSave(setSaved);
  });

  return (
    <div {...autosave} style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.startPage.title")}
      </div>
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 16,
          lineHeight: 1.6,
        }}
      >
        {t("settings.startPage.description")}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <SettingsSelect
          value={startPage}
          onChange={(v) => setStartPage(v)}
          options={[
            { value: "home", label: t("settings.startPage.home") },
            { value: "history", label: t("settings.startPage.history") },
            { value: "downloads", label: t("settings.startPage.downloads") },
          ]}
        />
        <SettingsSaveStatus status={saved} />
      </div>
    </div>
  );
}

// ── UI Language ───────────────────────────────────────────────────────────────
function UiLanguageSection() {
  const { t, i18n } = useTranslation();
  const [pref, setPref] = useState(
    () => storage.get(STORAGE_KEYS.UI_LANG) || "system",
  );

  const handleChange = (value) => {
    setPref(value);
    storage.set(STORAGE_KEYS.UI_LANG, value);
    i18n.changeLanguage(resolveLanguage(value));
  };

  return (
    <div style={{ marginBottom: 40 }}>
      <div className="settings-section-title">{t("settings.uiLanguage.title")}</div>
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 16,
          lineHeight: 1.6,
        }}
      >
        {t("settings.uiLanguage.description")}
      </div>
      <SettingsSelect
        value={pref}
        onChange={handleChange}
        options={[
          { value: "system", label: t("settings.uiLanguage.system") },
          ...UI_LANGUAGES,
        ]}
      />
    </div>
  );
}

// ── TMDB Metadata Language ────────────────────────────────────────────────────
const TMDB_LANGUAGES = [
  { value: "en-US", label: "English (en-US)" },
  { value: "de-DE", label: "Deutsch (de-DE)" },
  { value: "fr-FR", label: "Français (fr-FR)" },
  { value: "es-ES", label: "Español (es-ES)" },
  { value: "it-IT", label: "Italiano (it-IT)" },
  { value: "pt-BR", label: "Português (Brasil) (pt-BR)" },
  { value: "nl-NL", label: "Nederlands (nl-NL)" },
  { value: "pl-PL", label: "Polski (pl-PL)" },
  { value: "sv-SE", label: "Svenska (sv-SE)" },
  { value: "nb-NO", label: "Norsk (nb-NO)" },
  { value: "da-DK", label: "Dansk (da-DK)" },
  { value: "fi-FI", label: "Suomi (fi-FI)" },
  { value: "tr-TR", label: "Türkçe (tr-TR)" },
  { value: "ru-RU", label: "Русский (ru-RU)" },
  { value: "ja-JP", label: "日本語 (ja-JP)" },
  { value: "ko-KR", label: "한국어 (ko-KR)" },
  { value: "zh-CN", label: "中文 (简体) (zh-CN)" },
  { value: "ar-SA", label: "العربية (ar-SA)" },
];

function TmdbLanguageSection() {
  const { t } = useTranslation();
  const [lang, setLang] = useState(
    () => storage.get(STORAGE_KEYS.TMDB_LANG) || "en-US",
  );
  const [saved, setSaved] = useState(false);

  const autosave = useSettingsAutosave({ lang }, () => {
    storage.set(STORAGE_KEYS.TMDB_LANG, lang);
    // Clear in-memory cache
    clearTmdbCache();
    // Notify App.jsx to re-fetch trending data immediately.
    window.dispatchEvent(new CustomEvent("streambert:tmdb-lang-changed"));
    return reportSettingsSave(setSaved);
  });

  return (
    <div {...autosave} style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.tmdbLanguage.title")}
      </div>
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 16,
          lineHeight: 1.6,
        }}
      >
        {t("settings.tmdbLanguage.description")}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <SettingsSelect
          value={lang}
          onChange={(v) => setLang(v)}
          options={TMDB_LANGUAGES}
        />
        <SettingsSaveStatus status={saved} labelKey="settings.tmdbLanguage.savedCleared" />
      </div>
    </div>
  );
}

// ── Subtitle Settings ─────────────────────────────────────────────────────────
function SubtitleSettingsSection() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(
    () =>
      storage.get(STORAGE_KEYS.SUBTITLE_ENABLED) !== 0 &&
      storage.get(STORAGE_KEYS.SUBTITLE_ENABLED) !== "0",
  );
  const [lang, setLang] = useState(
    () => storage.get(STORAGE_KEYS.SUBTITLE_LANG) || "en",
  );
  const [subdlApiKey, setSubdlApiKey] = useState("");
  const [showSubdlKey, setShowSubdlKey] = useState(false);
  const [wyzieApiKey, setWyzieApiKey] = useState("");
  const [showWyzieKey, setShowWyzieKey] = useState(false);
  const [wyzieCopied, setWyzieCopied] = useState(false);
  const [keysLoaded, setKeysLoaded] = useState(false);
  const [keysError, setKeysError] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!canManageHousehold()) return;
    let active = true;
    Promise.all([secureStorage.get(STORAGE_KEYS.SUBDL_API_KEY), secureStorage.get(STORAGE_KEYS.WYZIE_API_KEY)])
      .then(([subdl, wyzie]) => {
        if (!active) return;
        setSubdlApiKey(subdl || "");
        setWyzieApiKey(wyzie || "");
        setKeysLoaded(true);
      })
      .catch(() => { if (active) setKeysError(true); });
    return () => { active = false; };
  }, []);

  const hasSubdlKey = subdlApiKey.trim().length > 0;
  const hasWyzieKey = wyzieApiKey.trim().length > 0;

  const handleWyzieCopy = () => {
    navigator.clipboard.writeText(wyzieApiKey.trim()).then(() => {
      setWyzieCopied(true);
      setTimeout(() => setWyzieCopied(false), 1500);
    });
  };

  const autosave = useSettingsAutosave({ enabled, lang }, (changed) => {
    if (changed.has("enabled")) storage.set(STORAGE_KEYS.SUBTITLE_ENABLED, enabled ? 1 : 0);
    if (changed.has("lang")) storage.set(STORAGE_KEYS.SUBTITLE_LANG, lang);
    window.dispatchEvent(new CustomEvent("streambert:player-settings-changed"));
    return reportSettingsSave(setSaved);
  });
  const saveKeys = useSettingsAutosave({ subdlApiKey, wyzieApiKey }, async (changed, confirm) => {
    setSaved(null);
    const fields = {
      subdlApiKey: [STORAGE_KEYS.SUBDL_API_KEY, subdlApiKey],
      wyzieApiKey: [STORAGE_KEYS.WYZIE_API_KEY, wyzieApiKey],
    };
    const results = await Promise.allSettled([...changed].map(async (field) => {
      const [key, value] = fields[field];
      const result = await secureStorage.set(key, value.trim());
      if (result?.ok !== true) throw new Error("Could not save subtitle key");
      confirm(field);
    }));
    const failed = results.some((result) => result.status === "rejected");
    setKeysError(failed);
    if (failed) return false;
    return reportSettingsSave(setSaved, true);
  }, keysLoaded && canManageHousehold());

  return (
    <div {...autosave} style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.subtitles.title")}
      </div>

      {/* Source info */}
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 20,
          lineHeight: 1.7,
        }}
      >
        <Trans
          i18nKey="settings.subtitles.sourceInfo"
          components={{
            hl: <span style={{ color: "var(--text)", fontWeight: 600 }} />,
            link: (
              <span
                style={{
                  color: "var(--red)",
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
                onClick={() =>
                  window.electron?.openExternal("https://subdl.com/settings")
                }
              />
            ),
          }}
        />
        {hasSubdlKey && (
          <span
            style={{
              display: "inline-block",
              marginLeft: 8,
              fontSize: 11,
              fontWeight: 700,
              padding: "1px 7px",
              borderRadius: 3,
              background: "rgba(99,149,255,0.15)",
              color: "#6395ff",
              border: "1px solid rgba(99,149,255,0.3)",
            }}
          >
            {t("settings.subtitles.subdlActive")}
          </span>
        )}
      </div>

      {/* Enable toggle */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginBottom: 20,
        }}
      >
        <Toggle value={enabled} onChange={setEnabled} />
        <span
          style={{
            fontSize: 14,
            color: enabled ? "var(--text)" : "var(--text3)",
          }}
        >
          {enabled
            ? t("settings.subtitles.autoDownload")
            : t("settings.subtitles.downloadDisabled")}
        </span>
      </div>

      {enabled && (
        <>
          {/* Default language */}
          <div style={{ marginBottom: 16 }}>
            <div
              style={{ fontSize: 12, color: "var(--text3)", marginBottom: 6 }}
            >
              {t("settings.subtitles.defaultLanguage")}
            </div>
            <SettingsSelect
              value={lang}
              onChange={(v) => setLang(v)}
              options={SUBTITLE_LANGUAGES.map((l) => ({
                value: l.code,
                label: l.label,
              }))}
            />
          </div>

          {canManageHousehold() ? <fieldset {...saveKeys} disabled={!keysLoaded} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          {/* Wyzie API key */}
          <div style={{ marginBottom: 20 }}>
            <div
              style={{ fontSize: 12, color: "var(--text3)", marginBottom: 6 }}
            >
              {t("settings.subtitles.wyzieKey")}{" "}
              <span
                style={{
                  marginLeft: 8,
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "1px 5px",
                  borderRadius: 3,
                  background: hasWyzieKey
                    ? "rgba(99,202,183,0.12)"
                    : "rgba(255,180,80,0.12)",
                  color: hasWyzieKey ? "#63cab7" : "#ffb450",
                  border: `1px solid ${hasWyzieKey ? "rgba(99,202,183,0.25)" : "rgba(255,180,80,0.25)"}`,
                }}
              >
                {hasWyzieKey
                  ? t("settings.subtitles.keySet")
                  : t("settings.subtitles.keyRequired")}
              </span>
            </div>
            <div
              style={{
                fontSize: 12,
                color: "var(--text3)",
                marginBottom: 8,
                lineHeight: 1.5,
              }}
            >
              {t("settings.subtitles.wyzieKeyDesc")}{" "}
              <button
                className="btn btn-ghost"
                style={{
                  display: "inline",
                  padding: 0,
                  fontSize: 12,
                  color: "var(--red)",
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                }}
                onClick={() =>
                  window.electron?.openExternal(
                    "https://codeberg.org/truelockmc/streambert/src/branch/main/wyzie-tutorial.md",
                  )
                }
              >
                {t("settings.subtitles.howToGetKey")}
              </button>
            </div>
            <div
              style={{
                display: "flex",
                gap: 8,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <input
                className="apikey-input"
                style={{ flex: 1, maxWidth: 340, marginBottom: 0 }}
                type={showWyzieKey ? "text" : "password"}
                placeholder="wyzie-..."
                value={wyzieApiKey}
                onChange={(e) => setWyzieApiKey(e.target.value)}
              />
              <button
                className="btn btn-ghost"
                style={{ padding: "6px 12px", fontSize: 12 }}
                onClick={() => setShowWyzieKey((v) => !v)}
              >
                {showWyzieKey
                  ? t("settings.subtitles.hide")
                  : t("settings.subtitles.show")}
              </button>
              {hasWyzieKey && (
                <button
                  className="btn btn-ghost"
                  style={{ padding: "6px 12px", fontSize: 12 }}
                  onClick={handleWyzieCopy}
                  title={t("settings.subtitles.copyKey")}
                >
                  {wyzieCopied
                    ? t("settings.subtitles.copied")
                    : t("settings.subtitles.copy")}
                </button>
              )}
              {hasWyzieKey && (
                <button
                  className="btn btn-ghost"
                  style={{ padding: "6px 12px", fontSize: 12 }}
                  onClick={() =>
                    window.electron?.openExternal(
                      `https://store.wyzie.io/dashboard?key=${wyzieApiKey.trim()}`,
                    )
                  }
                  title={t("settings.subtitles.openDashboard")}
                >
                  {t("settings.subtitles.dashboard")}
                </button>
              )}
            </div>
          </div>

          {/* SubDL API key */}
          <div style={{ marginBottom: 8 }}>
            <div
              style={{ fontSize: 12, color: "var(--text3)", marginBottom: 6 }}
            >
              {t("settings.subtitles.subdlKey")}{" "}
              <span
                style={{
                  color: "var(--text3)",
                  cursor: "pointer",
                  fontSize: 11,
                }}
                onClick={() =>
                  window.electron?.openExternal("https://subdl.com/settings")
                }
              >
                {t("settings.subtitles.subdlRegister")}
              </span>
              <span
                style={{
                  marginLeft: 8,
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "1px 5px",
                  borderRadius: 3,
                  background: "rgba(99,202,183,0.12)",
                  color: "#63cab7",
                  border: "1px solid rgba(99,202,183,0.25)",
                }}
              >
                {t("settings.subtitles.keyOptional")}
              </span>
            </div>
            <div
              style={{
                fontSize: 12,
                color: "var(--text3)",
                marginBottom: 8,
                lineHeight: 1.5,
              }}
            >
              <Trans
                i18nKey="settings.subtitles.subdlKeyDesc"
                components={{
                  strong: <strong style={{ color: "var(--text)" }} />,
                }}
              />
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                className="apikey-input"
                style={{ flex: 1, maxWidth: 400, marginBottom: 0 }}
                type={showSubdlKey ? "text" : "password"}
                placeholder={t("settings.subtitles.subdlPlaceholder")}
                value={subdlApiKey}
                onChange={(e) => setSubdlApiKey(e.target.value)}
              />
              <button
                className="btn btn-ghost"
                style={{ padding: "6px 12px", fontSize: 12 }}
                onClick={() => setShowSubdlKey((v) => !v)}
              >
                {showSubdlKey
                  ? t("settings.subtitles.hide")
                  : t("settings.subtitles.show")}
              </button>
              {subdlApiKey.trim() && (
                <button
                  className="btn btn-ghost"
                  style={{
                    padding: "6px 12px",
                    fontSize: 12,
                    color: "var(--text3)",
                  }}
                  onClick={() => setSubdlApiKey("")}
                  title={t("settings.subtitles.clearKey")}
                >
                  {t("settings.subtitles.clear")}
                </button>
              )}
            </div>
          </div>
          </fieldset> : <p>{t("profiles.managed")}</p>}
        </>
      )}

      <div
        style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 8 }}
      >
        {keysError && <span role="alert">{t("profiles.errors.requestFailed")}</span>}
        <SettingsSaveStatus status={saved} />
      </div>
    </div>
  );
}

function SettingsToggleRow({ label, description, value, onChange, disabled }) {
  return (
    <div style={{
      display: "flex", alignItems: "flex-start", gap: 14, padding: "16px 0",
      borderBottom: "1px solid var(--border)", opacity: disabled ? 0.45 : 1,
    }}>
      <Toggle value={value} onChange={onChange} disabled={disabled} title={label} />
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text)" }}>{label}</div>
        <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 3, lineHeight: 1.5 }}>
          {description}
        </div>
      </div>
    </div>
  );
}

// ── Notifications Section ─────────────────────────────────────────────────────
function NotificationsSection() {
  const { t } = useTranslation();
  const [notifyDownload, setNotifyDownload] = useState(
    () => storage.get(STORAGE_KEYS.NOTIFY_DOWNLOAD_COMPLETE) !== false,
  );
  const [notifyEpisode, setNotifyEpisode] = useState(() => {
    const stored = storage.get(STORAGE_KEYS.NOTIFY_NEW_EPISODE);
    return stored === null || stored === undefined ? true : !!stored;
  });
  const [saved, setSaved] = useState(false);

  const autosave = useSettingsAutosave({ notifyDownload, notifyEpisode }, (changed) => {
    if (changed.has("notifyDownload")) storage.set(STORAGE_KEYS.NOTIFY_DOWNLOAD_COMPLETE, notifyDownload);
    if (changed.has("notifyEpisode")) storage.set(STORAGE_KEYS.NOTIFY_NEW_EPISODE, notifyEpisode);
    return reportSettingsSave(setSaved);
  });

  return (
    <div {...autosave} style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.notifications.title")}
      </div>
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 16,
          lineHeight: 1.6,
        }}
      >
        {t("settings.notifications.description")}
      </div>

      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: "0 16px",
          marginBottom: 20,
        }}
      >
        <SettingsToggleRow
          label={t("settings.notifications.downloadLabel")}
          description={t("settings.notifications.downloadDesc")}
          value={notifyDownload}
          onChange={setNotifyDownload}
        />
        <SettingsToggleRow
          label={t("settings.notifications.episodeLabel")}
          description={t("settings.notifications.episodeDesc")}
          value={notifyEpisode}
          onChange={setNotifyEpisode}
        />
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <SettingsSaveStatus status={saved} />
      </div>
    </div>
  );
}

// ── Section Group Header ──────────────────────────────────────────────────────
function DiscordRpcSection() {
  const { t } = useTranslation();
  const [enabled, setEnabledState] = useState(
    () => !!storage.get(STORAGE_KEYS.DISCORD_RPC_ENABLED),
  );
  const [showCover, setShowCover] = useState(
    () => storage.get(STORAGE_KEYS.DISCORD_RPC_SHOW_COVER) !== false,
  );
  const [showTimestamp, setShowTimestamp] = useState(
    () => storage.get(STORAGE_KEYS.DISCORD_RPC_SHOW_TIMESTAMP) !== false,
  );
  const [showButton, setShowButton] = useState(
    () => storage.get(STORAGE_KEYS.DISCORD_RPC_SHOW_BUTTON) !== false,
  );
  const [saved, setSaved] = useState(false);

  const autosave = useSettingsAutosave({ enabled, showCover, showTimestamp, showButton }, (changed) => {
    if (changed.has("enabled")) storage.set(STORAGE_KEYS.DISCORD_RPC_ENABLED, enabled);
    if (changed.has("showCover")) storage.set(STORAGE_KEYS.DISCORD_RPC_SHOW_COVER, showCover);
    if (changed.has("showTimestamp")) storage.set(STORAGE_KEYS.DISCORD_RPC_SHOW_TIMESTAMP, showTimestamp);
    if (changed.has("showButton")) storage.set(STORAGE_KEYS.DISCORD_RPC_SHOW_BUTTON, showButton);
    window.dispatchEvent(
      new CustomEvent("streambert:discord-rpc-settings-changed"),
    );
    return reportSettingsSave(setSaved);
  });

  return (
    <div {...autosave} style={{ marginBottom: 40 }}>
      <div className="settings-section-title">
        {t("settings.discord.title")}
      </div>
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 16,
          lineHeight: 1.6,
        }}
      >
        {t("settings.discord.description")}
      </div>

      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: "0 16px",
          marginBottom: 20,
        }}
      >
        <SettingsToggleRow
          label={t("settings.discord.enableLabel")}
          description={t("settings.discord.enableDesc")}
          value={enabled}
          onChange={setEnabledState}
        />
        <SettingsToggleRow
          label={t("settings.discord.coverLabel")}
          description={t("settings.discord.coverDesc")}
          value={showCover}
          onChange={setShowCover}
          disabled={!enabled}
        />
        <SettingsToggleRow
          label={t("settings.discord.timeLabel")}
          description={t("settings.discord.timeDesc")}
          value={showTimestamp}
          onChange={setShowTimestamp}
          disabled={!enabled}
        />
        <SettingsToggleRow
          label={t("settings.discord.buttonLabel")}
          description={t("settings.discord.buttonDesc")}
          value={showButton}
          onChange={setShowButton}
          disabled={!enabled}
        />
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <SettingsSaveStatus status={saved} />
      </div>
    </div>
  );
}

// ── Section divider ───────────────────────────────────────────────────────────
function Divider() {
  return (
    <div style={{ height: 1, background: "var(--border)", marginBottom: 40 }} />
  );
}

// ── Search & Nav Bar ──────────────────────────────────────────────────────────
const SUPPORTS_HIGHLIGHT =
  typeof CSS !== "undefined" && typeof CSS.highlights !== "undefined";
const SECTION_NAV = [
  {
    id: "updates",
    labelKey: "settings.nav.updates",
    icon: "↑",
    keywords: [
      "update",
      "version",
      "android",
      "server",
      "tmdb",
      "api",
      "token",
      "key",
      "check",
      "startup",
      "auto",
      "app",
      "language",
      "metadata",
      "locale",
      "german",
      "french",
      "spanish",
    ],
  },
  {
    id: "content",
    labelKey: "settings.nav.content",
    icon: "🔞",
    keywords: [
      "age",
      "rating",
      "parental",
      "content",
      "country",
      "restriction",
      "pg",
      "fsk",
      "adults",
    ],
  },
  {
    id: "playback",
    labelKey: "settings.nav.playback",
    icon: "▶",
    keywords: [
      "invidious",
      "trailer",
      "youtube",
      "threshold",
      "watched",
      "playback",
      "seconds",
      "mark",
      "auto-watched",
      "intro",
      "skip",
      "aniskip",
      "anime",
      "outro",
    ],
  },
  { id: "sources", labelKey: "settings.nav.sources", icon: "⇄", keywords: ["source", "provider", "embed", "stream"] },
  {
    id: "subtitles",
    labelKey: "settings.nav.subtitles",
    icon: "CC",
    keywords: [
      "subtitle",
      "subdl",
      "wyzie",
      "language",
      "caption",
      "srt",
      "download",
      "cc",
    ],
  },
  {
    id: "downloads",
    labelKey: "settings.nav.downloads",
    icon: "⬇",
    keywords: [
      "download",
      "folder",
      "path",
      "save",
      "video",
      "movies",
      "files",
    ],
  },
  {
    id: "notifications",
    labelKey: "settings.nav.notifications",
    icon: "🔔",
    keywords: [
      "notification",
      "notify",
      "alert",
      "desktop",
      "episode",
      "download",
      "watchlist",
      "new episode",
      "release",
    ],
  },
  {
    id: "discordRpc",
    labelKey: "settings.nav.discordRpc",
    icon: "🎮",
    keywords: [
      "discord",
      "rich presence",
      "rpc",
      "status",
      "activity",
      "watching",
      "idling",
      "presence",
    ],
  },
  {
    id: "interface",
    labelKey: "settings.nav.interface",
    icon: "✦",
    keywords: [
      "home",
      "layout",
      "start page",
      "appearance",
      "accent",
      "colour",
      "color",
      "font",
      "compact",
      "animation",
      "theme",
      "rows",
      "hero",
    ],
  },
  {
    id: "library",
    labelKey: "settings.nav.library",
    icon: "📚",
    keywords: [
      "library",
      "watchlist",
      "sort",
      "history",
      "privacy",
      "watch history",
      "continue",
    ],
  },
  {
    id: "backup",
    labelKey: "settings.nav.backup",
    icon: "💾",
    keywords: [
      "backup",
      "restore",
      "export",
      "import",
      "scheduled",
      "json",
      "backup file",
    ],
  },
  {
    id: "storage",
    labelKey: "settings.nav.storage",
    icon: "🗄",
    keywords: [
      "storage",
      "cache",
      "clear",
      "reset",
      "delete",
      "data",
      "wipe",
      "progress",
      "factory",
    ],
  },
];

function SettingsTopBar({ sectionRefs, contentRef, selectTab }) {
  const { t } = useTranslation();
  const [searchOpen, setSearchOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matchCount, setMatchCount] = useState(0);
  const [currentMatch, setCurrentMatch] = useState(0);
  const matchRanges = useRef([]);
  const currentMatchRef = useRef(0);
  const matchCountRef = useRef(0);
  const inputRef = useRef(null);
  const navRef = useRef(null);
  const searchBarRef = useRef(null);
  const debounceTimer = useRef(null);
  const rafHandle = useRef(null);

  const clearHighlights = () => {
    if (SUPPORTS_HIGHLIGHT) {
      CSS.highlights.delete("settings-search");
      CSS.highlights.delete("settings-search-active");
    }
    matchRanges.current = [];
    matchCountRef.current = 0;
    currentMatchRef.current = 0;
    setMatchCount(0);
    setCurrentMatch(0);
  };

  const scrollToRange = (range) => {
    if (!range) return;
    const panel = range.startContainer.parentElement?.closest("[data-settings-tab]");
    if (panel) selectTab(panel.dataset.settingsTab);
    if (rafHandle.current) cancelAnimationFrame(rafHandle.current);
    rafHandle.current = requestAnimationFrame(() => {
      rafHandle.current = null;
      try {
        const el = range.startContainer.parentElement;
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch (_) {}
    });
  };

  const setActiveMatch = (idx) => {
    const range = matchRanges.current[idx];
    if (!range) return;
    if (SUPPORTS_HIGHLIGHT) {
      CSS.highlights.set("settings-search-active", new Highlight(range));
    }
    scrollToRange(range);
    currentMatchRef.current = idx + 1;
    setCurrentMatch(idx + 1);
  };

  const runSearch = (searchQuery) => {
    clearHighlights();
    if (!contentRef?.current || !searchQuery.trim()) return;

    const str = searchQuery.toLowerCase();
    const ranges = [];
    const walker = document.createTreeWalker(
      contentRef.current,
      NodeFilter.SHOW_TEXT,
    );

    let node;
    while ((node = walker.nextNode())) {
      const text = node.textContent.toLowerCase();
      let idx = 0;
      while ((idx = text.indexOf(str, idx)) !== -1) {
        const range = new Range();
        range.setStart(node, idx);
        range.setEnd(node, idx + searchQuery.length);
        ranges.push(range);
        idx += str.length;
      }
    }

    matchRanges.current = ranges;
    matchCountRef.current = ranges.length;
    setMatchCount(ranges.length);

    if (ranges.length > 0) {
      if (SUPPORTS_HIGHLIGHT) {
        const hl = new Highlight();
        for (const r of ranges) hl.add(r);
        CSS.highlights.set("settings-search", hl);
      }
      setActiveMatch(0);
    }
  };

  const findMatches = (searchQuery) => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      runSearch(searchQuery);
    }, 80);
  };

  const goNext = () => {
    const total = matchCountRef.current;
    if (total === 0) return;
    const next = currentMatchRef.current < total ? currentMatchRef.current : 0;
    setActiveMatch(next);
  };

  const goPrev = () => {
    const total = matchCountRef.current;
    if (total === 0) return;
    const prev =
      currentMatchRef.current > 1 ? currentMatchRef.current - 2 : total - 1;
    setActiveMatch(prev);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
    clearHighlights();
  };

  // Focus on open
  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 30);
    }
  }, [searchOpen]);

  // Clean up on unmount
  useEffect(
    () => () => {
      clearHighlights();
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      if (rafHandle.current) cancelAnimationFrame(rafHandle.current);
    },
    [],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") {
        closeSearch();
        setNavOpen(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "f")) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (e.key === "F3") {
        e.preventDefault();
        if (e.shiftKey) goPrev();
        else goNext();
        return;
      }
      if (searchOpen && e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) goPrev();
        else goNext();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [searchOpen]);

  // Close nav on outside click
  useEffect(() => {
    if (!navOpen) return;
    const handler = (e) => {
      if (navRef.current && !navRef.current.contains(e.target))
        setNavOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [navOpen]);

  // Clear highlights + close search when clicking outside the search bar
  useEffect(() => {
    if (!searchOpen) return;
    const handler = (e) => {
      if (searchBarRef.current && !searchBarRef.current.contains(e.target)) {
        clearHighlights();
        setSearchOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [searchOpen]);

  const scrollTo = (id) => {
    const el = sectionRefs[id]?.current;
    if (el) {
      selectTab(tabForSection(id));
      requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
    setNavOpen(false);
  };

  const handleQueryChange = (e) => {
    const val = e.target.value;
    setQuery(val);
    findMatches(val);
  };

  const noMatch = query.trim().length > 0 && matchCount === 0;
  const hasQuery = query.trim().length > 0;

  const navBtnStyle = {
    background: "none",
    border: "none",
    cursor: "pointer",
    color: "var(--text2)",
    display: "flex",
    alignItems: "center",
    padding: "4px 5px",
    borderRadius: 5,
    transition: "background 0.1s",
    flexShrink: 0,
  };

  return (
    <div
      className="settings-topbar"
      style={{
        position: "sticky",
        top: 0,
        zIndex: 100,
        background: "var(--bg, #141414)",
        borderBottom: "1px solid var(--border)",
        padding: "0 48px",
        backdropFilter: "blur(12px)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "10px 0",
        }}
      >
        {/* ── Search area ── */}
        <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 8 }}>
          {searchOpen ? (
            <div
              ref={searchBarRef}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                flex: 1,
                maxWidth: 540,
                background: "var(--surface2)",
                border: `1px solid ${noMatch ? "#ff3860" : "var(--red)"}`,
                borderRadius: 8,
                padding: "5px 8px 5px 12px",
                boxShadow: `0 0 0 3px ${noMatch ? "rgba(255,56,96,0.1)" : "rgba(229,9,20,0.1)"}`,
                transition: "border-color 0.15s, box-shadow 0.15s",
              }}
            >
              {/* Search icon */}
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--text3)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ flexShrink: 0 }}
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>

              {/* Input */}
              <input
                ref={inputRef}
                value={query}
                onChange={handleQueryChange}
                placeholder={t("settings.topBar.searchPlaceholder")}
                style={{
                  flex: 1,
                  background: "transparent",
                  border: "none",
                  outline: "none",
                  fontSize: 14,
                  color: noMatch ? "#ff3860" : "var(--text)",
                  fontFamily: "var(--font-body)",
                  minWidth: 0,
                }}
              />

              {/* Match counter */}
              {hasQuery && (
                <span
                  style={{
                    fontSize: 12,
                    color: noMatch ? "#ff3860" : "var(--text3)",
                    fontVariantNumeric: "tabular-nums",
                    whiteSpace: "nowrap",
                    padding: "0 8px",
                    borderLeft: "1px solid var(--border)",
                    borderRight: "1px solid var(--border)",
                    margin: "0 2px",
                    flexShrink: 0,
                  }}
                >
                  {noMatch
                    ? t("settings.topBar.noResults")
                    : `${currentMatch} / ${matchCount}`}
                </span>
              )}

              {/* Prev button */}
              {matchCount > 0 && (
                <button
                  onClick={goPrev}
                  title={t("settings.topBar.previousMatch")}
                  style={navBtnStyle}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      "rgba(255,255,255,0.08)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = "none")
                  }
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="18 15 12 9 6 15" />
                  </svg>
                </button>
              )}

              {/* Next button */}
              {matchCount > 0 && (
                <button
                  onClick={goNext}
                  title={t("settings.topBar.nextMatch")}
                  style={navBtnStyle}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      "rgba(255,255,255,0.08)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = "none")
                  }
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
              )}

              {/* Divider + Clear */}
              {query && (
                <button
                  onClick={() => {
                    setQuery("");
                    clearHighlights();
                    inputRef.current?.focus();
                  }}
                  title={t("settings.topBar.clearSearch")}
                  style={{ ...navBtnStyle, color: "var(--text3)" }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      "rgba(255,255,255,0.08)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = "none")
                  }
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              )}

              {/* Esc button */}
              <button
                onClick={closeSearch}
                title={t("settings.topBar.close")}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "var(--text3)",
                  fontSize: 11,
                  padding: "3px 7px",
                  borderRadius: 4,
                  fontFamily: "var(--font-body)",
                  flexShrink: 0,
                  letterSpacing: 0.3,
                }}
              >
                Esc
              </button>
            </div>
          ) : (
            <button
              onClick={() => setSearchOpen(true)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                background: "var(--surface2)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: "6px 14px",
                fontSize: 13,
                color: "var(--text3)",
                cursor: "pointer",
                transition: "all 0.15s",
                fontFamily: "var(--font-body)",
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = "var(--surface3)")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = "var(--surface2)")
              }
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              {t("settings.topBar.searchSettings")}
              <span
                style={{
                  fontSize: 10,
                  color: "var(--text3)",
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 4,
                  padding: "1px 6px",
                  fontFamily: "monospace",
                  letterSpacing: 0.5,
                }}
              >
                ⌘K
              </span>
            </button>
          )}
        </div>

        {/* ── Jump to section dropdown ── */}
        <div ref={navRef} style={{ position: "relative", flexShrink: 0 }}>
          <button
            onClick={() => setNavOpen((o) => !o)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              background: navOpen ? "var(--surface3)" : "var(--surface2)",
              border: `1px solid ${navOpen ? "var(--red)" : "var(--border)"}`,
              boxShadow: navOpen ? "0 0 0 3px rgba(229,9,20,0.1)" : "none",
              borderRadius: 8,
              padding: "6px 14px",
              fontSize: 13,
              color: "var(--text)",
              cursor: "pointer",
              transition: "all 0.15s",
              fontFamily: "var(--font-body)",
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="8" y1="6" x2="21" y2="6" />
              <line x1="8" y1="12" x2="21" y2="12" />
              <line x1="8" y1="18" x2="21" y2="18" />
              <circle cx="3" cy="6" r="1" fill="currentColor" />
              <circle cx="3" cy="12" r="1" fill="currentColor" />
              <circle cx="3" cy="18" r="1" fill="currentColor" />
            </svg>
            {t("settings.topBar.jumpToSection")}
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--text3)"
              strokeWidth="2.5"
              strokeLinecap="round"
              style={{
                transform: navOpen ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.2s",
                flexShrink: 0,
              }}
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          {navOpen && (
            <div
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                right: 0,
                zIndex: 200,
                background: "var(--surface3)",
                border: "1px solid var(--border)",
                borderRadius: 12,
                boxShadow: "0 20px 60px rgba(0,0,0,0.55)",
                minWidth: 230,
                padding: 6,
              }}
            >
              {SECTION_NAV.filter(({ id }) => sectionRefs[id]?.current &&
                (hasCapability("discord") || id !== "discordRpc")).map((s) => (
                <button
                  key={s.id}
                  onClick={() => scrollTo(s.id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    width: "100%",
                    textAlign: "left",
                    background: "transparent",
                    border: "none",
                    borderRadius: 8,
                    padding: "9px 12px",
                    fontSize: 13,
                    color: "var(--text)",
                    cursor: "pointer",
                    transition: "background 0.1s",
                    fontFamily: "var(--font-body)",
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      "rgba(255,255,255,0.07)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = "transparent")
                  }
                >
                  <span
                    style={{
                      width: 22,
                      textAlign: "center",
                      fontSize: 13,
                      flexShrink: 0,
                    }}
                  >
                    {s.icon}
                  </span>
                  <span style={{ flex: 1 }}>{t(s.labelKey)}</span>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="var(--text3)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────
function DownloadCleanupSettings({ readOnly }) {
  const { t } = useTranslation();
  const storedDays = storage.get("downloadCleanupDays") ?? 7;
  const storedLimit = storage.get("downloadSpaceLimitGb") ?? 0;
  const [daysOn, setDaysOn] = useState(storedDays > 0);
  const [limitOn, setLimitOn] = useState(storedLimit > 0);
  const [days, setDays] = useState(storedDays || 7);
  const [limit, setLimit] = useState(storedLimit || 100);
  const [feedback, setFeedback] = useState(null);

  const cleanupDays = daysOn ? Number(days) : 0;
  const spaceLimit = limitOn ? Number(limit) : 0;
  const daysInvalid = daysOn && (!Number.isInteger(cleanupDays) || cleanupDays < 1 || cleanupDays > 90);
  const limitInvalid = limitOn && (!Number.isInteger(spaceLimit) || spaceLimit < 1 || spaceLimit > 100000);
  async function saveLimit(key, value) {
    storage.set(key, value);
    try {
      const saved = await window.electron.flushStorage();
      setFeedback(saved ? "settings.common.savedCheck" : "profiles.errors.requestFailed");
      return saved;
    } catch {
      setFeedback("profiles.errors.requestFailed");
      return false;
    }
  }
  const daysAutosave = useSettingsAutosave({ cleanupDays },
    () => daysInvalid ? false : saveLimit("downloadCleanupDays", cleanupDays), !readOnly);
  const spaceAutosave = useSettingsAutosave({ spaceLimit },
    () => limitInvalid ? false : saveLimit("downloadSpaceLimitGb", spaceLimit), !readOnly);

  return <div className="profile-cleanup">
    <h2 className="settings-section-title">{t("profiles.downloads.cleanup")}</h2>
    <p>{t("profiles.downloads.help")}</p>
    {readOnly && <p>{t("profiles.managed")}</p>}
    <div {...daysAutosave}>
      <div className="profile-toggle"><span>{t("profiles.downloads.days", { count: Number(days) })}</span>
        <Toggle value={daysOn} disabled={readOnly} title={t("profiles.downloads.days", { count: Number(days) })} onChange={setDaysOn} /></div>
      <input className="apikey-input" type="number" min="1" max="90" value={days} required
        aria-label={t("profiles.downloads.dayUnits")} aria-invalid={daysInvalid}
        disabled={readOnly || !daysOn} onChange={(event) => setDays(event.target.value)} />
    </div>
    <div {...spaceAutosave}>
      <div className="profile-toggle"><span>{t("profiles.downloads.limit")}</span>
        <Toggle value={limitOn} disabled={readOnly} title={t("profiles.downloads.limit")} onChange={setLimitOn} /></div>
      <input className="apikey-input" type="number" min="1" max="100000" value={limit} required
        aria-label={t("profiles.downloads.gbUnits")} aria-invalid={limitInvalid}
        disabled={readOnly || !limitOn} onChange={(event) => setLimit(event.target.value)} />
    </div>
    {!readOnly && (daysInvalid || limitInvalid
      ? <span role="alert">{t("profiles.downloads.invalidLimit")}</span>
      : feedback && <span role="status">{t(feedback)}</span>)}
  </div>;
}

export default function SettingsPage({
  apiKey,
  onChangeApiKey,
  initialSection,
  openGeneralRef,
  onClearSection,
}) {
  const { t } = useTranslation();
  const kids = isKidsProfile();
  const household = canManageHousehold();
  const tabs = kids ? SETTINGS_TABS.filter(({ id }) => !["sources", "downloads", "data"].includes(id)) : SETTINGS_TABS;
  const [downloadPath, setDownloadPath] = useState(
    () => storage.get(STORAGE_KEYS.DOWNLOAD_PATH) || "",
  );
  const [pathSaved, setPathSaved] = useState(false);
  const [watchedThreshold, setWatchedThreshold] = useState(
    () => storage.get(STORAGE_KEYS.WATCHED_THRESHOLD) ?? 20,
  );
  const [preferredQuality, setPreferredQuality] = useState(
    () => storage.get(STORAGE_KEYS.PREFERRED_QUALITY) ?? "auto",
  );
  const [qualitySaved, setQualitySaved] = useState(false);
  const [introSkipMode, setIntroSkipMode] = useState(
    () => storage.get(STORAGE_KEYS.INTRO_SKIP_MODE) || (isWebBuild() ? "manual" : "off"),
  );
  const [autoplayNextEnabled, setAutoplayNextEnabled] = useState(
    () => storage.get(STORAGE_KEYS.AUTOPLAY_NEXT_ENABLED) ?? true,
  );
  const [autoplayNextDuration, setAutoplayNextDuration] = useState(
    () => storage.get(STORAGE_KEYS.AUTOPLAY_NEXT_DURATION) ?? 5,
  );
  const [autoplayNextLayout, setAutoplayNextLayout] = useState(
    () => storage.get(STORAGE_KEYS.AUTOPLAY_NEXT_LAYOUT) || "right",
  );
  const [saved, setSaved] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetHovered, setResetHovered] = useState(false);
  const [showProgressConfirm, setShowProgressConfirm] = useState(false);
  const [showDeleteDlConfirm, setShowDeleteDlConfirm] = useState(false);

  // ── Section refs for navigation ────────────────────────────────────────────
  const [tab, setTab] = useState(() => {
    const requested = tabForSection(initialSection);
    return tabs.some(({ id }) => id === requested) ? requested : "general";
  });
  const selectTab = (id) => {
    if (id === tab || !tabs.some((tab) => tab.id === id)) return;
    const active = document.activeElement;
    if (active?.closest("[data-settings-tab]")) active.blur();
    setTab(id);
  };
  const selectTabFromBar = (id) => {
    selectTab(id);
    if (id === "general") onClearSection();
  };
  const [sourceRevision, setSourceRevision] = useState(0);
  const secSources = useRef(null);
  const secUpdates = useRef(null);
  const secContent = useRef(null);
  const secPlayback = useRef(null);
  const secSubtitles = useRef(null);
  const secDownloads = useRef(null);
  const secNotifications = useRef(null);
  const secDiscordRpc = useRef(null);
  const secInterface = useRef(null);
  const secLibrary = useRef(null);
  const secBackup = useRef(null);
  const secStorage = useRef(null);

  const sectionRefs = {
    updates: secUpdates,
    sources: secSources,
    content: secContent,
    playback: secPlayback,
    subtitles: secSubtitles,
    downloads: secDownloads,
    notifications: secNotifications,
    discordRpc: secDiscordRpc,
    interface: secInterface,
    library: secLibrary,
    backup: secBackup,
    storage: secStorage,
  };

  // Ref for find-in-page search scope
  const contentRef = useRef(null);
  const scrollToTop = () => contentRef.current?.closest(".main")?.scrollTo(0, 0);

  useImperativeHandle(openGeneralRef, () => () => {
    if (tab === "general") return;
    selectTab("general");
    scrollToTop();
  });

  useLayoutEffect(() => {
    if (!initialSection) scrollToTop();
  }, []);

  useEffect(() => {
    if (!initialSection) return;
    const el = sectionRefs[initialSection]?.current;
    if (!el) {
      selectTab("general");
      scrollToTop();
      return;
    }
    selectTab(tabForSection(initialSection));
    // Small delay so layout is complete before scrolling
    const timer = setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
    return () => clearTimeout(timer);
  }, [initialSection]);

  // Age Rating
  const [ratingCountry, setRatingCountry] = useState(
    () => storage.get(STORAGE_KEYS.RATING_COUNTRY) || "US",
  );
  const [ageLimit, setAgeLimit] = useState(() => {
    const v = storage.get(STORAGE_KEYS.AGE_LIMIT);
    return v === null || v === undefined ? "" : String(v);
  });
  const [ageSaved, setAgeSaved] = useState(false);

  const ageAutosave = useSettingsAutosave({ ratingCountry, ageLimit }, (changed) => {
    if (changed.has("ratingCountry")) storage.set(STORAGE_KEYS.RATING_COUNTRY, ratingCountry);
    if (changed.has("ageLimit")) {
      if (ageLimit === "" || ageLimit === null) storage.remove(STORAGE_KEYS.AGE_LIMIT);
      else storage.set(STORAGE_KEYS.AGE_LIMIT, Number(ageLimit));
    }
    return reportSettingsSave(setAgeSaved);
  }, household);

  // Invidious
  const [invidiousBase, setInvidiousBase] = useState(
    () => storage.get(STORAGE_KEYS.INVIDIOUS_BASE) || DEFAULT_INVIDIOUS_BASE,
  );
  const [invidiousStatus, setInvidiousStatus] = useState(null); // null | { ok: bool, msg: string }
  const [invidiousChecking, setInvidiousChecking] = useState(false);
  const [invidiousSaved, setInvidiousSaved] = useState(false);

  const checkInvidious = async (baseUrl) => {
    const clean = (baseUrl || "").trim().replace(/\/$/, "");
    if (!clean) {
      setInvidiousStatus({
        ok: false,
        msg: t("settings.playback.enterUrl"),
      });
      return;
    }
    setInvidiousChecking(true);
    setInvidiousStatus(null);
    try {
      const url = `${clean}/api/v1/stats`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        setInvidiousStatus({
          ok: true,
          msg: t("settings.playback.reachable"),
        });
      } else {
        setInvidiousStatus({
          ok: false,
          msg: t("settings.playback.serverStatus", { status: res.status }),
        });
      }
    } catch (e) {
      setInvidiousStatus({
        ok: false,
        msg: t("settings.playback.unreachable"),
      });
    } finally {
      setInvidiousChecking(false);
    }
  };

  const normalizedInvidiousBase = invidiousBase.trim().replace(/\/$/, "") || DEFAULT_INVIDIOUS_BASE;
  const invidiousAutosave = useSettingsAutosave({ normalizedInvidiousBase }, () => {
    storage.set(STORAGE_KEYS.INVIDIOUS_BASE, normalizedInvidiousBase);
    return reportSettingsSave(setInvidiousSaved);
  }, household);

  // Storage sizes - null = loading, -1 = unavailable, ≥0 = real value
  const [sizes, setSizes] = useState({ cache: null, downloads: null });

  useEffect(() => {
    if (!household) return;
    if (typeof window === "undefined" || !window.electron) {
      setSizes({ cache: -1, downloads: -1 });
      return;
    }
    (async () => {
      try {
        const [cacheRes, downloadsRes] = await Promise.all([
          window.electron.getCacheSize?.() ?? null,
          window.electron.getDownloadsSize?.() ?? null,
        ]);
        setSizes({
          cache: cacheRes?.bytes ?? -1,
          downloads: downloadsRes?.bytes ?? -1,
        });
      } catch {
        setSizes({ cache: -1, downloads: -1 });
      }
    })();
  }, [household]);

  const pickFolder = async () => {
    if (!isElectron) return;
    const folder = await window.electron.pickFolder();
    if (folder) setDownloadPath(folder);
  };

  const pathAutosave = useSettingsAutosave({ downloadPath }, () => {
    storage.set(STORAGE_KEYS.DOWNLOAD_PATH, downloadPath);
    return reportSettingsSave(setPathSaved);
  }, !isWebBuild());

  const threshold = Math.max(1, Math.min(300, Number(watchedThreshold) || 20));
  const thresholdAutosave = useSettingsAutosave({ threshold }, () => {
    storage.set(STORAGE_KEYS.WATCHED_THRESHOLD, threshold);
    return reportSettingsSave(setSaved);
  });

  const qualityAutosave = useSettingsAutosave({ preferredQuality }, () => {
    storage.set(STORAGE_KEYS.PREFERRED_QUALITY, preferredQuality);
    return reportSettingsSave(setQualitySaved);
  }, isWebBuild());

  // ── Clean handlers ─────────────────────────────────────────────────────────

  const handleClearCache = async () => {
    await clearAppCaches();
    setSizes((prev) => ({ ...prev, cache: 0 }));
    return { msg: t("settings.storage.cacheCleared") };
  };

  const handleClearWatchProgress = async () => {
    storage.remove(STORAGE_KEYS.WATCH_PROGRESS);
    storage.remove(STORAGE_KEYS.HISTORY);
    storage.remove(STORAGE_KEYS.WATCHED);
    if (isElectron) await window.electron.clearWatchData();
    setTimeout(() => window.location.reload(), 800);
    return { msg: t("settings.storage.watchDataCleared") };
  };

  const handleDeleteAllDownloads = async () => {
    let msg = t("settings.storage.allRemoved");
    setSizes((prev) => ({ ...prev, downloads: 0 }));
    if (isElectron) {
      const res = await window.electron.deleteAllDownloads();
      if (res?.deleted != null) {
        msg = t("settings.storage.removedFiles", { count: res.deleted });
        if (res.errors > 0)
          msg += " " + t("settings.storage.couldNotDelete", { errors: res.errors });
      }
    } else {
      storage.remove(STORAGE_KEYS.LOCAL_FILES);
    }
    return { msg };
  };

  const handleResetApp = async () => {
    setShowResetConfirm(false);
    if (isElectron) await window.electron.resetApp();
    storage.clearAll();
    // Clear non-prefixed localStorage caches
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("dlDur_")) localStorage.removeItem(key);
    }
    window.location.reload();
  };

  return (
    <>
      {showProgressConfirm && (
        <ConfirmDialog
          title={t("settings.storage.progressConfirmTitle")}
          description={t("settings.storage.progressConfirmDesc")}
          confirmLabel={t("settings.storage.progressConfirmBtn")}
          onConfirm={async () => {
            setShowProgressConfirm(false);
            await handleClearWatchProgress();
            window.__progressConfirmResolve?.({
              msg: t("settings.storage.watchDataCleared"),
            });
            window.__progressConfirmResolve = null;
          }}
          onCancel={() => {
            setShowProgressConfirm(false);
            window.__progressConfirmResolve?.({ cancelled: true });
            window.__progressConfirmResolve = null;
          }}
        />
      )}
      {showDeleteDlConfirm && (
        <ConfirmDialog
          title={t("settings.storage.deleteConfirmTitle")}
          description={t("settings.storage.deleteConfirmDesc")}
          confirmLabel={t("settings.storage.deleteConfirmBtn")}
          onConfirm={async () => {
            setShowDeleteDlConfirm(false);
            const result = await handleDeleteAllDownloads();
            window.__deleteDlConfirmResolve?.(result);
            window.__deleteDlConfirmResolve = null;
          }}
          onCancel={() => {
            setShowDeleteDlConfirm(false);
            window.__deleteDlConfirmResolve?.({ cancelled: true });
            window.__deleteDlConfirmResolve = null;
          }}
        />
      )}
      {showResetConfirm && (
        <ResetConfirmDialog
          onConfirm={handleResetApp}
          onCancel={() => setShowResetConfirm(false)}
        />
      )}

      {/* ── Sticky search & navigation bar ── */}
      <SettingsTopBar sectionRefs={sectionRefs} contentRef={contentRef} selectTab={selectTab} />

      <div
        ref={contentRef}
        className="fade-in settings-content"
        style={{ padding: "40px 48px 80px" }}
      >
        {/* Page title */}
        <div
          style={{
            fontFamily: "var(--font-display)",
            fontSize: 48,
            letterSpacing: 1,
            marginBottom: 6,
          }}
        >
          {t("settings.page.title")}
        </div>
        <div style={{ color: "var(--text3)", fontSize: 14, marginBottom: 20 }}>
          {t("settings.page.subtitle")}
        </div>

        <div className="settings-tabs" role="tablist" aria-label={t("settings.tabs.label")}>
          {tabs.map(({ id }, index) => (
            <button key={id} id={"settings-tab-" + id} type="button" role="tab"
              className="settings-tab" aria-selected={tab === id} aria-controls={"settings-panel-" + id}
              onClick={() => selectTabFromBar(id)}
              onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                const step = event.key === "ArrowLeft" ? -1 : 1;
                const next = tabs[(index + step + tabs.length) % tabs.length].id;
                selectTabFromBar(next);
                setGamepadFocus(document.getElementById("settings-tab-" + next));
              }}>
              {t("settings.tabs." + id)}
            </button>
          ))}
        </div>

        <div role="tabpanel" id="settings-panel-general" aria-labelledby="settings-tab-general" data-settings-tab="general" hidden={tab !== "general"}>
          <div ref={secUpdates} style={{ scrollMarginTop: 80 }}>

            {/* Version & Updates */}
            {!kids && hasCapability("updater") && <><VersionSection /><Divider /></>}
            {!hasCapability("updater") && window.electron?.appVersion && <p className="app-version app-version--settings">
              {t("settings.version.running", { version: window.electron.appVersion })}
            </p>}
            {isAndroidApp() && <><AndroidAppSection /><Divider /></>}

            {/* TMDB API Token */}
            {!kids && <><div style={{ marginBottom: 40 }}>
              <div className="settings-section-title">
                {t("settings.general.tmdbTitle")}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text3)",
                  marginBottom: 16,
                  lineHeight: 1.6,
                }}
              >
                {t("settings.general.tmdbDesc")}
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <code
                  style={{
                    fontSize: 13,
                    color: "var(--text2)",
                    background: "var(--surface2)",
                    padding: "6px 14px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                  }}
                >
                  {apiKey
                    ? apiKey.slice(0, 8) + "••••••••••••••••"
                    : t("settings.general.notSet")}
                </code>
                {household ? <button className="btn btn-ghost" onClick={onChangeApiKey}>
                  {t("settings.general.changeToken")}
                </button> : <span>{t("profiles.managed")}</span>}
              </div>
            </div>

            <Divider /></>}

            <UiLanguageSection />

            <Divider />

            <TmdbLanguageSection />
            {!kids && <><Divider /><StartPageSection /></>}
          </div>
          {!kids && <><Divider />
          <div ref={secNotifications} style={{ scrollMarginTop: 80 }}>
            <NotificationsSection />
          </div></>}
          {!kids && hasCapability("discord") && <>
            <Divider />
            <div ref={secDiscordRpc} style={{ scrollMarginTop: 80 }}>
              <DiscordRpcSection />
            </div>
          </>}
        </div>

        <div role="tabpanel" id="settings-panel-playback" aria-labelledby="settings-tab-playback" data-settings-tab="playback" hidden={tab !== "playback"}>
          <div ref={secPlayback} style={{ scrollMarginTop: 80 }}>

            {/* Invidious */}
            <div {...invidiousAutosave} style={{ marginBottom: 40 }}>
              <div className="settings-section-title">
                {t("settings.playback.invidiousTitle")}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text3)",
                  marginBottom: 16,
                  lineHeight: 1.6,
                }}
              >
                <Trans
                  i18nKey="settings.playback.invidiousDesc"
                  values={{ defaultBase: DEFAULT_INVIDIOUS_BASE }}
                  components={{
                    hl: <span style={{ color: "var(--text)", fontWeight: 600 }} />,
                    code: <code style={{ fontSize: 12 }} />,
                  }}
                />
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <input
                  className="apikey-input"
                  style={{ flex: 1, minWidth: 260, marginBottom: 0 }}
                  placeholder={DEFAULT_INVIDIOUS_BASE}
                  value={invidiousBase}
                  readOnly={!household}
                  onBlur={() => setInvidiousBase(normalizedInvidiousBase)}
                  onChange={(e) => {
                    setInvidiousBase(e.target.value);
                    setInvidiousStatus(null);
                  }}
                />
                <button
                  className="btn btn-ghost"
                  disabled={!household || invidiousChecking}
                  onClick={() => checkInvidious(invidiousBase)}
                  style={{ opacity: invidiousChecking ? 0.5 : 1 }}
                >
                  {invidiousChecking
                    ? t("settings.playback.checking")
                    : t("settings.playback.check")}
                </button>
              </div>
              {!household && <p>{t("profiles.managed")}</p>}

              {invidiousStatus && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginTop: 12,
                  }}
                >
                  <div
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      flexShrink: 0,
                      background: invidiousStatus.ok ? "#48c774" : "#ff3860",
                      boxShadow: invidiousStatus.ok
                        ? "0 0 6px rgba(72,199,116,0.6)"
                        : "0 0 6px rgba(255,56,96,0.6)",
                    }}
                  />
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 500,
                      color: invidiousStatus.ok ? "#48c774" : "#ff3860",
                    }}
                  >
                    {invidiousStatus.msg}
                  </span>
                </div>
              )}

              <SettingsSaveStatus status={invidiousSaved} />
            </div>

            <Divider />

            {/* Auto-Watched Threshold */}
            <div {...thresholdAutosave} style={{ marginBottom: 40 }}>
              <div className="settings-section-title">
                {t("settings.playback.thresholdTitle")}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text3)",
                  marginBottom: 16,
                  lineHeight: 1.6,
                }}
              >
                <Trans
                  i18nKey="settings.playback.thresholdDesc"
                  components={{
                    ok: <span style={{ color: "#48c774", fontWeight: 600 }} />,
                  }}
                />
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    type="number"
                    min={1}
                    max={300}
                    className="apikey-input"
                    style={{ width: 90, marginBottom: 0 }}
                    value={watchedThreshold}
                    onChange={(e) => setWatchedThreshold(e.target.value)}
                    onBlur={() => setWatchedThreshold(threshold)}
                  />
                  <span style={{ fontSize: 14, color: "var(--text2)" }}>
                    {t("settings.playback.seconds")}
                  </span>
                </div>
              </div>
              <SettingsSaveStatus status={saved} />
            </div>

            {isWebBuild() && <>
              <Divider />

              {/* Preferred Quality */}
              <div {...qualityAutosave} style={{ marginBottom: 40 }}>
                <div className="settings-section-title">
                  {t("settings.playback.qualityTitle")}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: "var(--text3)",
                    marginBottom: 16,
                    lineHeight: 1.6,
                  }}
                >
                  {t("settings.playback.qualityDesc")}
                </div>
                <SettingsSelect
                  value={preferredQuality}
                  onChange={setPreferredQuality}
                  label={t("settings.playback.qualityTitle")}
                  options={[
                    { value: "auto", label: t("settings.playback.qualityAuto") },
                    { value: 1080, label: t("settings.playback.quality1080") },
                    { value: 720, label: t("settings.playback.quality720") },
                    { value: 480, label: t("settings.playback.quality480") },
                  ]}
                />
                <SettingsSaveStatus status={qualitySaved} />
              </div>
            </>}

            <Divider />

            {/* Autoplay Next Episode */}
            <div style={{ marginBottom: 40 }}>
              <div className="settings-section-title">
                {t("settings.playback.autoplayTitle")}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text3)",
                  marginBottom: 16,
                  lineHeight: 1.6,
                }}
              >
                {t("settings.playback.autoplayDesc")}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {/* Enable/Disable Toggle */}
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <Toggle
                    value={autoplayNextEnabled}
                    onChange={(val) => {
                      setAutoplayNextEnabled(val);
                      storage.set(STORAGE_KEYS.AUTOPLAY_NEXT_ENABLED, val);
                      flash();
                    }}
                  />
                  <div>
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 500,
                        color: "var(--text)",
                      }}
                    >
                      {t("settings.playback.enableAutoplay")}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text3)",
                        marginTop: 2,
                      }}
                    >
                      {t("settings.playback.enableAutoplayDesc")}
                    </div>
                  </div>
                </div>

                {autoplayNextEnabled && (
                  <>
                    {/* Duration input */}
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                        marginTop: 8,
                      }}
                    >
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: "var(--text2)",
                        }}
                      >
                        {t("settings.playback.countdown")}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text3)",
                          marginBottom: 4,
                        }}
                      >
                        {t("settings.playback.countdownDesc")}
                      </div>
                      <div
                        style={{ display: "flex", alignItems: "center", gap: 12 }}
                      >
                        <input
                          type="number"
                          min={0}
                          max={60}
                          className="apikey-input"
                          style={{ width: 90, marginBottom: 0 }}
                          value={autoplayNextDuration}
                          onChange={(e) =>
                            setAutoplayNextDuration(e.target.value)
                          }
                          onBlur={() => {
                            const num = Math.max(
                              0,
                              Math.min(
                                60,
                                parseInt(autoplayNextDuration, 10) || 0,
                              ),
                            );
                            setAutoplayNextDuration(num);
                            storage.set(STORAGE_KEYS.AUTOPLAY_NEXT_DURATION, num);
                            flash();
                          }}
                        />
                        <span style={{ fontSize: 14, color: "var(--text2)" }}>
                          {t("settings.playback.seconds")}
                        </span>
                      </div>
                    </div>

                    {/* Overlay Layout selection */}
                    <div style={{ marginTop: 16 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: "var(--text2)",
                          marginBottom: 8,
                        }}
                      >
                        {t("settings.playback.overlayPosition")}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text3)",
                          marginBottom: 12,
                        }}
                      >
                        {t("settings.playback.overlayDesc")}
                      </div>
                      <SettingsSelect
                        value={autoplayNextLayout}
                        onChange={(val) => {
                          setAutoplayNextLayout(val);
                          storage.set(STORAGE_KEYS.AUTOPLAY_NEXT_LAYOUT, val);
                          flash();
                        }}
                        options={[
                          { value: "left", label: t("settings.playback.left") },
                          { value: "right", label: t("settings.playback.right") },
                        ]}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>

            <Divider />

            {/* Intro Skip */}
            <div style={{ marginBottom: 40 }}>
              <div className="settings-section-title">
                {t(isWebBuild() ? "settings.playback.introWebTitle" : "settings.playback.introTitle")}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text3)",
                  marginBottom: 16,
                  lineHeight: 1.6,
                }}
              >
                <Trans
                  i18nKey={isWebBuild() ? "settings.playback.introWebDesc" : "settings.playback.introDesc"}
                  components={{
                    hl: <span style={{ color: "var(--text)", fontWeight: 600 }} />,
                  }}
                />
              </div>
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: "0 16px",
                }}
              >
                {[
                  {
                    value: "off",
                    label: t("settings.playback.introOff"),
                    desc: t("settings.playback.introOffDesc"),
                  },
                  {
                    value: "auto",
                    label: t("settings.playback.introAuto"),
                    desc: t("settings.playback.introAutoDesc"),
                  },
                  {
                    value: "manual",
                    label: t("settings.playback.introManual"),
                    desc: t("settings.playback.introManualDesc"),
                  },
                ].map(({ value, label, desc }, i, arr) => (
                  <div
                    key={value}
                    onClick={() => {
                      if (value === introSkipMode) return;
                      setIntroSkipMode(value);
                      storage.set(STORAGE_KEYS.INTRO_SKIP_MODE, value);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 14,
                      padding: "16px 0",
                      borderBottom:
                        i < arr.length - 1 ? "1px solid var(--border)" : "none",
                      cursor: "pointer",
                    }}
                  >
                    {/* Radio dot */}
                    <div
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: "50%",
                        border: `2px solid ${introSkipMode === value ? "var(--red)" : "var(--border)"}`,
                        background:
                          introSkipMode === value ? "var(--red)" : "transparent",
                        flexShrink: 0,
                        marginTop: 1,
                        boxShadow:
                          introSkipMode === value
                            ? "0 0 0 3px rgba(229,9,20,0.18)"
                            : "none",
                        transition: "all 0.15s",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {introSkipMode === value && (
                        <div
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: "50%",
                            background: "#fff",
                          }}
                        />
                      )}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 500,
                          color: "var(--text)",
                        }}
                      >
                        {label}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text3)",
                          marginTop: 3,
                          lineHeight: 1.5,
                        }}
                      >
                        {desc}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <Divider />
          <div ref={secSubtitles} style={{ scrollMarginTop: 80 }}>
            <SubtitleSettingsSection />
          </div>
        </div>

        {!kids && <div role="tabpanel" id="settings-panel-sources" aria-labelledby="settings-tab-sources" data-settings-tab="sources" hidden={tab !== "sources"}>
          <div ref={secSources} style={{ scrollMarginTop: 80 }}>
            <SourcesSection Toggle={Toggle} Select={SettingsSelect} ConfirmDialog={ConfirmDialog}
              revision={sourceRevision} readOnly={!household} />
          </div>
        </div>}

        <div role="tabpanel" id="settings-panel-appearance" aria-labelledby="settings-tab-appearance" data-settings-tab="appearance" hidden={tab !== "appearance"}>
          <div ref={secInterface} style={{ scrollMarginTop: 80 }}>
            <HomeLayoutSection />
            <Divider />
            <AppearanceSection />
          </div>
        </div>

        <div role="tabpanel" id="settings-panel-library" aria-labelledby="settings-tab-library" data-settings-tab="library" hidden={tab !== "library"}>
          {!kids && <><div ref={secContent} style={{ scrollMarginTop: 80 }}>

            <div {...ageAutosave} style={{ marginBottom: 40 }}>
              <div className="settings-section-title">
                {t("settings.content.ageTitle")}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text3)",
                  marginBottom: 20,
                  lineHeight: 1.6,
                }}
              >
                <Trans
                  i18nKey="settings.content.ageDescription"
                  components={{
                    strong: <strong style={{ color: "var(--text)" }} />,
                    em: <em />,
                  }}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--text2)",
                      marginBottom: 8,
                    }}
                  >
                    {t("settings.content.ratingCountry")}
                  </div>
                  <SettingsSelect
                    value={ratingCountry}
                    onChange={(v) => setRatingCountry(v)}
                    options={RATING_COUNTRIES.map((c) => ({
                      value: c.code,
                      label: c.label,
                    }))}
                  />
                </div>

                <div>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--text2)",
                      marginBottom: 8,
                    }}
                  >
                    {t("settings.content.maxAge")}
                  </div>
                  <SettingsSelect
                    value={ageLimit}
                    onChange={(v) => setAgeLimit(v)}
                    options={AGE_LIMIT_OPTIONS.map((o) => ({
                      value: o.value,
                      label: t(o.labelKey),
                    }))}
                  />
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <SettingsSaveStatus status={ageSaved} />
                </div>
              </div>
            </div>
          </div>
          <Divider /></>}
          <div ref={secLibrary} style={{ scrollMarginTop: 80 }}>
            <LibraryPrivacySection />
          </div>
        </div>

        {!kids && <div role="tabpanel" id="settings-panel-downloads" aria-labelledby="settings-tab-downloads" data-settings-tab="downloads" hidden={tab !== "downloads"}>
          <div ref={secDownloads} style={{ scrollMarginTop: 80 }}>

            <div {...pathAutosave} style={{ marginBottom: 40 }}>
              <div className="settings-section-title">
                {t("settings.downloads.folderTitle")}
              </div>
              {isWebBuild() ? <p><code>{downloadPath}</code> is set by the server.</p> : <>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text3)",
                  marginBottom: 16,
                  lineHeight: 1.6,
                }}
              >
                {t("settings.downloads.folderDesc")}
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <input
                  className="apikey-input"
                  style={{ flex: 1, minWidth: 260, marginBottom: 0 }}
                  placeholder="/home/you/Movies"
                  value={downloadPath}
                  onChange={(e) => setDownloadPath(e.target.value)}
                />
                {isElectron && (
                  <button className="btn btn-secondary" onClick={pickFolder}>
                    {t("settings.downloads.browse")}
                  </button>
                )}
              </div>
              <SettingsSaveStatus status={pathSaved} />
              {!downloadPath && (
                <div style={{ marginTop: 10, fontSize: 13, color: "var(--red)" }}>
                  {t("settings.downloads.noFolder")}
                </div>
              )}
              </>}
            </div>
            {isWebBuild() && <DownloadCleanupSettings readOnly={!household} />}
          </div>
        </div>}

        {!kids && <div role="tabpanel" id="settings-panel-data" aria-labelledby="settings-tab-data" data-settings-tab="data" hidden={tab !== "data"}>
          <div ref={secBackup} style={{ scrollMarginTop: 80 }}>
            <BackupRestoreSection onRestored={() => setSourceRevision((value) => value + 1)} />
          </div>
          {household && <><Divider />
          <div ref={secStorage} style={{ scrollMarginTop: 80 }}>

            <div
              style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 10,
                overflow: "hidden",
              }}
            >
              {hasCapability("desktop") && <>
              {/* Install location */}
              <div style={{ padding: "22px 24px" }}>
                <CleanRow
                  title={t("settings.storage.installTitle")}
                  description={t("settings.storage.installDesc")}
                  buttonLabel={t("settings.storage.openFolder")}
                  onAction={async () => {
                    const p = await window.electron?.getInstallPath?.();
                    if (p) window.electron.openPath(p);
                  }}
                />
              </div>

              <div style={{ height: 1, background: "var(--border)" }} />

              </>}
              {/* Cache */}
              <div style={{ padding: "22px 24px" }}>
                <CleanRow
                  title={t("settings.storage.clearCacheTitle")}
                  description={t("settings.storage.clearCacheDesc")}
                  buttonLabel={t("settings.storage.clearCacheBtn")}
                  onAction={handleClearCache}
                  sizeLabel={formatBytes(sizes.cache)}
                />
              </div>

              <div style={{ height: 1, background: "var(--border)" }} />

              {/* Watch Progress */}
              <div style={{ padding: "22px 24px" }}>
                <CleanRow
                  title={t("settings.storage.progressTitle")}
                  description={t("settings.storage.progressDesc")}
                  buttonLabel={t("settings.storage.clearProgress")}
                  onAction={() =>
                    new Promise((resolve) => {
                      setShowProgressConfirm(true);
                      window.__progressConfirmResolve = resolve;
                    })
                  }
                  danger
                />
              </div>

              <div style={{ height: 1, background: "var(--border)" }} />

              {/* Delete Downloads */}
              <div style={{ padding: "22px 24px" }}>
                <CleanRow
                  title={t("settings.storage.deleteTitle")}
                  description={t("settings.storage.deleteDesc")}
                  buttonLabel={t("settings.storage.deleteAll")}
                  onAction={() =>
                    new Promise((resolve) => {
                      setShowDeleteDlConfirm(true);
                      window.__deleteDlConfirmResolve = resolve;
                    })
                  }
                  sizeLabel={formatBytes(sizes.downloads)}
                  danger
                />
              </div>

              <div style={{ height: 1, background: "var(--border)" }} />

              {hasCapability("desktop") && <div
                style={{
                  padding: "22px 24px",
                  background: "rgba(229,9,20,0.03)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 24,
                  }}
                >
                  <div style={{ flex: 1 }}>
                    <div
                      style={{
                        fontSize: 15,
                        fontWeight: 600,
                        color: "var(--text)",
                        marginBottom: 4,
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      {t("settings.storage.resetApp")}
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          letterSpacing: 1,
                          color: "var(--red)",
                          background: "rgba(229,9,20,0.12)",
                          border: "1px solid rgba(229,9,20,0.25)",
                          padding: "2px 7px",
                          borderRadius: 4,
                          textTransform: "uppercase",
                        }}
                      >
                        {t("settings.storage.irreversible")}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text3)",
                        lineHeight: 1.6,
                      }}
                    >
                      {t("settings.storage.resetDesc")}
                    </div>
                  </div>
                  <div style={{ flexShrink: 0, paddingTop: 2 }}>
                    <button
                      className="btn"
                      onClick={() => setShowResetConfirm(true)}
                      onMouseEnter={() => setResetHovered(true)}
                      onMouseLeave={() => setResetHovered(false)}
                      style={{
                        color: resetHovered ? "#fff" : "var(--red)",
                        background: resetHovered
                          ? "rgba(229,9,20,0.85)"
                          : "rgba(229,9,20,0.08)",
                        border: resetHovered
                          ? "1px solid transparent"
                          : "1px solid rgba(229,9,20,0.3)",
                        transition: "all 0.2s",
                      }}
                    >
                      {t("settings.storage.resetApp")}
                    </button>
                  </div>
                </div>
              </div>}
            </div>
          </div></>}
        </div>}
      </div>
    </>
  );
}
