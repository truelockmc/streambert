// ── Backup & Restore Utilities ────────────────────────────────────────────────
// Single source of truth for which keys are included in backups.
// Used by manual export/import (SettingsPage) and scheduled backups (App.jsx).

import { storage, STORAGE_KEYS } from "./storage";
import { restorableKeys } from "./profile";

// All localStorage keys (without prefix) that are included in backups
export const BACKUP_KEYS = [
  // Watch data
  STORAGE_KEYS.SAVED,
  STORAGE_KEYS.COMPLETED,
  "savedOrder",
  "history",
  "progress",
  "watched",
  "continueDismissed",
  // UI / layout preferences
  "homeRowOrder",
  "homeRowVisible",
  "homeViewMode",
  "startPage",
  // Player preferences
  "playerSource",
  "playerSources",
  "hianimeDubMode",
  "introSkipMode",
  // Other Stuff
  "ageLimit",
  "ratingCountry",
  "watchedThreshold",
  "autoplayNextEnabled",
  "autoplayNextDuration",
  "autoplayNextLayout",
  // Subtitles
  "subtitleDownload",
  "subtitleLang",
  // Paths & folders
  "downloadPath",
  "downloaderFolder",
  // Misc settings
  "invidiousBase",
  "autoCheckUpdates",
  // Search history and filters
  "searchHistory",
  "searchFilters",
  // Appearance & behaviour
  "accentColor",
  "fontSize",
  "compactMode",
  "reduceAnimations",
  "librarySort",
  "historyEnabled",
  // TMDB metadata language (e.g. "de-DE")
  "tmdbLang",
  // Notification preferences
  "notifyDownloadComplete",
  "notifyNewEpisode",
  // Episode-release cache
  "episodeReleaseCache",
];

/**
 * Reads all backup keys from localStorage and returns a plain data object.
 * Null values are omitted to keep exports clean.
 */
export function collectBackupData() {
  const data = {};
  for (const key of BACKUP_KEYS) {
    const value = storage.get(key);
    if (value !== null) data[key] = value;
  }
  return data;
}

/**
 * Writes a data object back into localStorage.
 * Only keys present in BACKUP_KEYS are written (no arbitrary injection).
 */
export function restoreBackupData(data) {
  if (!data || typeof data !== "object") throw new Error("Invalid backup data");
  const values = { ...data };
  const { SAVED, COMPLETED } = STORAGE_KEYS;
  let moves;
  if (values[SAVED] != null || values[COMPLETED] != null) {
    const preferred = values[COMPLETED] != null ? COMPLETED : SAVED;
    const other = preferred === COMPLETED ? SAVED : COMPLETED;
    const titles = Object.entries(values[preferred]);
    if (titles.length) {
      moves = { [preferred]: values[preferred], [other]: Object.fromEntries(titles.map(([id]) => [id, null])) };
    }
  }
  for (const key of restorableKeys(BACKUP_KEYS)) {
    if (values[key] != null) {
      storage.set(key, values[key]);
    }
  }
  if (moves) storage.mergeEntries(moves);
}
