import { CapacitorHttp } from '@capacitor/core';
import { unzipSync, strFromU8 } from 'fflate';
import { isCapacitorNative, isElectronEnv } from '../platform/env';
import type { SubtitleSearchResponse, SubtitleSearchResult } from '../platform/types';

const SUBTITLE_EXTS = new Set(['srt', 'vtt', 'ass', 'ssa']);

interface HttpJsonResult<T = unknown> {
  status: number;
  data: T;
  text?: string;
}

async function nativeAwareGet<T = unknown>(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 12000,
): Promise<HttpJsonResult<T>> {
  if (isCapacitorNative()) {
    const res = await CapacitorHttp.get({
      url,
      headers,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    return {
      status: res.status,
      data: res.data as T,
      text: typeof res.data === 'string' ? res.data : JSON.stringify(res.data),
    };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    const text = await res.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      // leave as text
    }
    return { status: res.status, data: data as T, text };
  } finally {
    clearTimeout(timer);
  }
}

async function nativeAwareGetBytes(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 25000,
): Promise<Uint8Array> {
  if (isCapacitorNative()) {
    const res = await CapacitorHttp.get({
      url,
      headers,
      responseType: 'arraybuffer',
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    const b64 = String(res.data || '');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

/** Converts SRT or ASS/SSA subtitle text into WebVTT format for HTML5 `<track>` playback. */
export function convertToWebVtt(rawText: string, ext = 'srt'): string {
  const clean = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (ext === 'vtt' || /^WEBVTT\b/i.test(clean.trimStart())) {
    return clean;
  }
  if (ext === 'srt') {
    // Convert comma millisecond separator (00:01:23,456) to WebVTT dot (00:01:23.456).
    const body = clean.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    return `WEBVTT\n\n${body}`;
  }
  // Basic ASS/SSA Dialogue line extraction -> VTT
  const cues: string[] = [];
  for (const line of clean.split('\n')) {
    if (!line.startsWith('Dialogue:')) continue;
    const parts = line.slice('Dialogue:'.length).split(',');
    if (parts.length < 10) continue;
    const start = parts[1].trim().replace(/^(\d):/, '0$1:') + '0';
    const end = parts[2].trim().replace(/^(\d):/, '0$1:') + '0';
    const text = parts
      .slice(9)
      .join(',')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/gi, '\n')
      .trim();
    if (text) cues.push(`${start} --> ${end}\n${text}`);
  }
  return `WEBVTT\n\n${cues.join('\n\n')}`;
}

/** Searches SubDL and Wyzie subtitles via CapacitorHttp on iOS (or Electron IPC on desktop). */
export async function searchSubtitlesCrossPlatform(params: {
  tmdbId: number | string;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
  languages?: string;
  subdlApiKey?: string;
  wyzieApiKey?: string;
}): Promise<SubtitleSearchResponse> {
  if (isElectronEnv() && window.electron?.searchSubtitles) {
    return window.electron.searchSubtitles(params);
  }

  const errors: string[] = [];

  if (params.subdlApiKey) {
    try {
      const qs = new URLSearchParams({
        api_key: params.subdlApiKey,
        tmdb_id: String(params.tmdbId),
        type: params.mediaType === 'tv' ? 'tv' : 'movie',
        subs_per_page: '30',
      });
      if (params.mediaType === 'tv' && params.season != null) {
        qs.set('season_number', String(params.season));
      }
      if (params.mediaType === 'tv' && params.episode != null) {
        qs.set('episode_number', String(params.episode));
      }
      if (params.languages) {
        qs.set('languages', params.languages.split('-')[0].toUpperCase());
      }

      const res = await nativeAwareGet<{ status?: boolean; subtitles?: Array<Record<string, any>> }>(
        `https://api.subdl.com/api/v1/subtitles?${qs.toString()}`,
        { 'User-Agent': 'Streambert' },
      );
      if (res.status >= 200 && res.status < 300 && res.data?.status) {
        const results: SubtitleSearchResult[] = (res.data.subtitles || []).map((s) => ({
          file_id: `subdl_${s.sd_id}_${encodeURIComponent(s.url)}`,
          file_name: s.name || s.release_name || '',
          language: String(s.lang || '').toLowerCase(),
          release: s.release_name || s.name || '',
          uploader: s.author || 'SubDL',
          download_count: s.downloads || 0,
          hearing_impaired: !!s.hi,
          ai_translated: false,
          machine_translated: false,
          ratings: 0,
          fps: null,
          from_trusted: false,
          via_subdl: true,
        }));
        if (results.length > 0) return { ok: true, results, via_subdl: true };
        errors.push('SubDL: no results');
      } else {
        errors.push(`SubDL error ${res.status}`);
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'SubDL failed');
    }
  }

  try {
    const qs = new URLSearchParams({
      id: String(params.tmdbId),
      format: 'srt',
    });
    if (params.languages) qs.set('language', params.languages);
    if (params.mediaType === 'tv' && params.season != null) qs.set('season', String(params.season));
    if (params.mediaType === 'tv' && params.episode != null) qs.set('episode', String(params.episode));
    if (params.wyzieApiKey) qs.set('key', params.wyzieApiKey);

    const baseUrl = params.wyzieApiKey
      ? 'https://sub.wyzie.io/search'
      : 'https://subs.wyzie.ru/search';

    const res = await nativeAwareGet<Array<Record<string, any>>>(`${baseUrl}?${qs.toString()}`);
    if (res.status === 401 || res.status === 403) {
      errors.push(`Wyzie API key invalid or expired (${res.status})`);
    } else if (res.status >= 200 && res.status < 300 && Array.isArray(res.data)) {
      const results: SubtitleSearchResult[] = res.data
        .filter((r) => Boolean(r.url))
        .map((r, i) => {
          const rawUrl = String(r.url || '');
          const fullUrl = rawUrl.startsWith('http')
            ? rawUrl
            : `https://subs.wyzie.ru${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
          const displayName =
            r.display_name ||
            r.name ||
            r.release_name ||
            r.title ||
            r.SubFileName ||
            r.fileName ||
            '';
          const lang = String(r.language || '').toUpperCase();
          const fallback = `${lang} subtitle${r.isHearingImpaired ? ' [HI]' : ''}${r.isAiTranslated ? ' [AI]' : ''} #${i + 1}`;
          return {
            file_id: `wyzie_${i}_${encodeURIComponent(fullUrl)}`,
            direct_url: fullUrl,
            file_name: displayName || fallback,
            language: String(r.language || ''),
            release: displayName || fallback,
            uploader: 'Wyzie',
            download_count: 0,
            hearing_impaired: !!r.isHearingImpaired,
            ai_translated: !!r.isAiTranslated,
            machine_translated: false,
            ratings: 0,
            fps: null,
            from_trusted: false,
          };
        });
      if (results.length > 0) return { ok: true, results };
      errors.push('Wyzie: no results');
    } else {
      errors.push(`Wyzie error ${res.status}`);
    }
  } catch (e) {
    errors.push(e instanceof Error ? e.message : 'Wyzie failed');
  }

  return {
    ok: false,
    error: errors.join(' · ') || 'No subtitles found.',
  };
}

/** Validates a Wyzie API key via CapacitorHttp on iOS (or Electron IPC on desktop). */
export async function validateWyzieKeyCrossPlatform(
  key: string,
): Promise<{ ok: boolean; error?: string }> {
  if (isElectronEnv() && window.electron?.wyzieValidateKey) {
    return window.electron.wyzieValidateKey(key);
  }
  try {
    const res = await nativeAwareGet(
      `https://sub.wyzie.io/search?id=550&language=en&format=srt&key=${encodeURIComponent(key)}`,
      {},
      10000,
    );
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: `Invalid Wyzie key (HTTP ${res.status})` };
    }
    if (res.status >= 200 && res.status < 300) {
      return { ok: true };
    }
    return { ok: false, error: `Wyzie returned HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Validation failed' };
  }
}

/** Downloads a SubDL ZIP or Wyzie subtitle URL and returns WebVTT text for `<track>` injection. */
export async function fetchSubtitleAsVtt(sub: SubtitleSearchResult): Promise<{
  ok: boolean;
  vtt?: string;
  fileName?: string;
  error?: string;
}> {
  try {
    if (String(sub.file_id).startsWith('subdl_')) {
      const parts = String(sub.file_id).split('_');
      const subdlPath = decodeURIComponent(parts.slice(2).join('_'));
      const zipBytes = await nativeAwareGetBytes(`https://dl.subdl.com${subdlPath}`, {
        'User-Agent': 'Streambert',
      });
      const files = unzipSync(zipBytes);
      for (const [entryName, content] of Object.entries(files)) {
        const ext = entryName.toLowerCase().split('.').pop() || '';
        if (!SUBTITLE_EXTS.has(ext)) continue;
        const text = strFromU8(content);
        return { ok: true, vtt: convertToWebVtt(text, ext), fileName: entryName };
      }
      return { ok: false, error: 'No subtitle file found in ZIP' };
    }

    const url =
      sub.direct_url ||
      (String(sub.file_id).startsWith('wyzie_')
        ? decodeURIComponent(String(sub.file_id).split('_').slice(2).join('_'))
        : '');
    if (!url) return { ok: false, error: 'Missing subtitle URL' };

    const bytes = await nativeAwareGetBytes(url);
    const text = new TextDecoder('utf-8').decode(bytes);
    const ext = url.toLowerCase().includes('.vtt') ? 'vtt' : 'srt';
    return { ok: true, vtt: convertToWebVtt(text, ext), fileName: sub.file_name || 'subtitle.vtt' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Failed to fetch subtitle' };
  }
}
