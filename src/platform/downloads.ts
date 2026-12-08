import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type { MobileDownloadEntry } from './types';
import { isCapacitorNative } from './env';
import { showPlatformNotification } from './bridge';

const DOWNLOADS_KEY = 'streambert_mobile_downloads';
const DOWNLOAD_DIR = 'Streambert';

function readRegistry(): MobileDownloadEntry[] {
  try {
    const raw = localStorage.getItem(DOWNLOADS_KEY);
    return raw ? (JSON.parse(raw) as MobileDownloadEntry[]) : [];
  } catch {
    return [];
  }
}

function writeRegistry(entries: MobileDownloadEntry[]): void {
  try {
    localStorage.setItem(DOWNLOADS_KEY, JSON.stringify(entries));
  } catch {
    // ignore
  }
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function sanitizeFileName(name: string, ext = 'mp4'): string {
  const base = (name || 'video')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${base || 'video'}.${ext}`;
}

export function isDirectDownloadableMediaUrl(url: string): boolean {
  if (!url) return false;
  return /\.(mp4|m4v|mov|webm)(\?|$)/i.test(url);
}

/** Lists persisted mobile offline downloads and prunes missing native files. */
export async function listMobileDownloads(): Promise<MobileDownloadEntry[]> {
  const items = readRegistry();
  if (!isCapacitorNative()) return items;

  const valid: MobileDownloadEntry[] = [];
  for (const item of items) {
    if (item.status !== 'completed' || !item.filePath) {
      valid.push(item);
      continue;
    }
    try {
      await Filesystem.stat({ path: item.filePath, directory: Directory.Documents });
      valid.push(item);
    } catch {
      // File was deleted externally from the Files app; prune it.
    }
  }
  if (valid.length !== items.length) {
    writeRegistry(valid);
  }
  return valid;
}

/** Ensures the Documents/Streambert directory exists on iOS. */
async function ensureDownloadDir(): Promise<void> {
  if (!isCapacitorNative()) return;
  try {
    await Filesystem.mkdir({
      path: DOWNLOAD_DIR,
      directory: Directory.Documents,
      recursive: true,
    });
  } catch {
    // Already exists.
  }
}

/**
 * Downloads an authorized direct video file (.mp4/.m4v/.mov) into Documents/Streambert
 * using Capacitor Filesystem so it can be played offline inside the app.
 */
export async function startMobileMediaDownload(params: {
  url: string;
  name: string;
  mediaId?: number | string | null;
  mediaType?: 'movie' | 'tv';
  season?: number | null;
  episode?: number | null;
  posterPath?: string | null;
  tmdbId?: number | string | null;
  subtitleVtt?: string | null;
  subtitleLang?: string | null;
  onProgress?: (entry: MobileDownloadEntry) => void;
}): Promise<MobileDownloadEntry> {
  const extMatch = params.url.match(/\.(mp4|m4v|mov|webm)(?:\?|$)/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
  const id = `mob_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const fileName = sanitizeFileName(`${params.name}_${Date.now()}`, ext);
  const relPath = `${DOWNLOAD_DIR}/${fileName}`;

  const entry: MobileDownloadEntry = {
    id,
    name: params.name,
    url: params.url,
    fileName,
    filePath: relPath,
    fileUri: '',
    status: 'downloading',
    progress: 0,
    startedAt: Date.now(),
    mediaId: params.mediaId ?? null,
    mediaType: params.mediaType ?? 'movie',
    season: params.season ?? null,
    episode: params.episode ?? null,
    posterPath: params.posterPath ?? null,
    tmdbId: params.tmdbId ?? null,
    subtitleVtt: params.subtitleVtt ?? null,
    subtitleLang: params.subtitleLang ?? null,
  };

  if (!isCapacitorNative()) {
    throw new Error('Offline file saving requires the native iOS build.');
  }

  await ensureDownloadDir();
  writeRegistry([entry, ...readRegistry()]);
  params.onProgress?.(entry);

  let progressListener: { remove: () => Promise<void> } | null = null;
  try {
    progressListener = await Filesystem.addListener('progress', (ev) => {
      if (ev.url !== params.url) return;
      const pct = ev.contentLength > 0 ? Math.min(99, Math.round((ev.bytes / ev.contentLength) * 100)) : 0;
      const updated: MobileDownloadEntry = {
        ...entry,
        progress: pct,
        sizeBytes: ev.contentLength || ev.bytes,
        size: formatSize(ev.contentLength || ev.bytes),
      };
      params.onProgress?.(updated);
    });

    const result = await Filesystem.downloadFile({
      url: params.url,
      path: relPath,
      directory: Directory.Documents,
      progress: true,
    });

    const stat = await Filesystem.stat({ path: relPath, directory: Directory.Documents }).catch(() => null);
    const completed: MobileDownloadEntry = {
      ...entry,
      fileUri: result.path || '',
      status: 'completed',
      progress: 100,
      completedAt: Date.now(),
      sizeBytes: stat?.size || 0,
      size: stat?.size ? formatSize(stat.size) : '',
    };

    const next = readRegistry().map((d) => (d.id === id ? completed : d));
    writeRegistry(next);
    params.onProgress?.(completed);

    void showPlatformNotification({
      title: 'Download complete',
      body: `${params.name} is ready for offline playback.`,
    });

    return completed;
  } catch (err) {
    const failed: MobileDownloadEntry = {
      ...entry,
      status: 'error',
      error: err instanceof Error ? err.message : 'Download failed',
    };
    const next = readRegistry().map((d) => (d.id === id ? failed : d));
    writeRegistry(next);
    params.onProgress?.(failed);
    throw err;
  } finally {
    if (progressListener) {
      await progressListener.remove().catch(() => {});
    }
  }
}

/** Deletes a mobile downloaded file and removes it from the registry. */
export async function deleteMobileDownload(id: string): Promise<void> {
  const items = readRegistry();
  const target = items.find((d) => d.id === id);
  if (target?.filePath && isCapacitorNative()) {
    try {
      await Filesystem.deleteFile({ path: target.filePath, directory: Directory.Documents });
    } catch {
      // ignore missing file
    }
  }
  writeRegistry(items.filter((d) => d.id !== id));
}

/** Returns a WKWebView-playable URL for a saved Capacitor Filesystem entry. */
export async function getPlayableMobileFileUrl(entry: MobileDownloadEntry): Promise<string> {
  if (!isCapacitorNative()) return entry.url;
  try {
    const uriRes = await Filesystem.getUri({
      path: entry.filePath,
      directory: Directory.Documents,
    });
    return Capacitor.convertFileSrc(uriRes.uri);
  } catch {
    return entry.fileUri ? Capacitor.convertFileSrc(entry.fileUri) : entry.url;
  }
}

/** Saves an optional VTT subtitle string alongside a mobile download entry. */
export function attachSubtitleToMobileDownload(id: string, vttText: string, lang: string): void {
  const next = readRegistry().map((d) =>
    d.id === id ? { ...d, subtitleVtt: vttText, subtitleLang: lang } : d,
  );
  writeRegistry(next);
}

/** Computes total bytes used by mobile offline media in Documents/Streambert. */
export async function getMobileDownloadsSizeBytes(): Promise<number> {
  if (!isCapacitorNative()) return 0;
  try {
    const { files } = await Filesystem.readdir({
      path: DOWNLOAD_DIR,
      directory: Directory.Documents,
    });
    return files.reduce((sum, f) => sum + (f.size || 0), 0);
  } catch {
    return 0;
  }
}

/** Deletes all files inside Documents/Streambert and clears the mobile registry. */
export async function clearAllMobileDownloads(): Promise<number> {
  const items = readRegistry();
  let deleted = 0;
  if (isCapacitorNative()) {
    for (const item of items) {
      if (!item.filePath) continue;
      try {
        await Filesystem.deleteFile({ path: item.filePath, directory: Directory.Documents });
        deleted++;
      } catch {
        // ignore
      }
    }
  }
  writeRegistry([]);
  return deleted;
}

/** Saves a user-imported local video File into Documents/Streambert for offline playback on iOS. */
export async function importLocalVideoFile(file: File): Promise<MobileDownloadEntry> {
  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase();
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const id = `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const fileName = sanitizeFileName(`${baseName}_${Date.now()}`, ext);
  const relPath = `${DOWNLOAD_DIR}/${fileName}`;

  if (isCapacitorNative()) {
    await ensureDownloadDir();
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        resolve(res.includes(',') ? res.split(',')[1] : res);
      };
      reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
    const writeRes = await Filesystem.writeFile({
      path: relPath,
      data: base64,
      directory: Directory.Documents,
    });
    const entry: MobileDownloadEntry = {
      id,
      name: baseName,
      url: '',
      fileName,
      filePath: relPath,
      fileUri: writeRes.uri,
      sizeBytes: file.size,
      size: formatSize(file.size),
      status: 'completed',
      progress: 100,
      completedAt: Date.now(),
      mediaType: 'local',
    };
    writeRegistry([entry, ...readRegistry()]);
    return entry;
  }

  // Browser fallback: ephemeral object URL
  const objUrl = URL.createObjectURL(file);
  const entry: MobileDownloadEntry = {
    id,
    name: baseName,
    url: objUrl,
    fileName: file.name,
    filePath: '',
    fileUri: objUrl,
    sizeBytes: file.size,
    size: formatSize(file.size),
    status: 'completed',
    progress: 100,
    completedAt: Date.now(),
    mediaType: 'local',
  };
  writeRegistry([entry, ...readRegistry()]);
  return entry;
}

/** Writes a JSON string to a temporary UTF-8 file if needed. */
export async function writeTempUtf8(path: string, data: string): Promise<string> {
  const res = await Filesystem.writeFile({
    path,
    data,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
  return res.uri;
}
