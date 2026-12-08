import { CapacitorHttp } from '@capacitor/core';
import { isCapacitorNative, isElectronEnv } from '../platform/env';
import type { HiAnimeResolution } from '../platform/types';

const BASE_URL = 'https://hianime.at';
const USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const OBFUSCATION_KEY = new TextEncoder().encode('otaku-embed-v1');
const SERVER_NAME = 'ZokoAnime';

async function mobileGetText(
  url: string,
  opts: { referer?: string; accept?: string } = {},
): Promise<string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: opts.accept || '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (opts.referer) headers.Referer = opts.referer;

  if (isCapacitorNative()) {
    const res = await CapacitorHttp.get({
      url,
      headers,
      responseType: 'text',
      connectTimeout: 12000,
      readTimeout: 12000,
    });
    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
    if (/<title>\s*Just a moment/i.test(body)) {
      throw new Error('Blocked by Cloudflare (HiAnime)');
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    return body;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    const body = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function decodeEntities(s: string): string {
  return String(s)
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function unwrapApiHtml(body: string): string {
  let text = body;
  try {
    const json = JSON.parse(body);
    const parts: string[] = [];
    const walk = (v: unknown) => {
      if (typeof v === 'string') parts.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(json);
    if (parts.length) text = parts.join('\n');
  } catch {
    // raw text
  }
  return text.replace(/\\"/g, '"').replace(/\\\//g, '/').replace(/\\/g, '');
}

function getAttr(tagText: string, name: string): string | null {
  const m = tagText.match(new RegExp(`${name}="([^"]*)"`));
  return m ? m[1] : null;
}

function deobfuscateBlob(blob: string): string {
  const bin = atob(blob);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i) ^ OBFUSCATION_KEY[i % OBFUSCATION_KEY.length];
  }
  return new TextDecoder('utf-8').decode(out);
}

function sanitizeTitle(t: string): string {
  return t
    .replace(/[''`´]/g, '')
    .replace(/[:!.]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitle(t: string): string {
  return String(t || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function anilistSeasonTitle(baseTitle: string, seasonNumber: number) {
  const fallback = {
    title: baseTitle,
    romaji: null as string | null,
    episodes: null as number | null,
    nextTitle: null as string | null,
    nextRomaji: null as string | null,
  };
  try {
    const query = `query($search:String){Media(search:$search,type:ANIME,sort:SEARCH_MATCH){title{english romaji}episodes relations{edges{relationType node{type format title{english romaji}episodes startDate{year}seasonYear}}}}}`;
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables: { search: baseTitle } }),
    });
    const json = await res.json();
    const media = json?.data?.Media;
    if (!media) return fallback;

    const s1Romaji = media?.title?.romaji || null;
    const sequels = (media.relations?.edges || [])
      .filter(
        (e: any) =>
          e.relationType === 'SEQUEL' &&
          e.node.type === 'ANIME' &&
          (e.node.format === 'TV' || e.node.format === 'TV_SHORT'),
      )
      .sort((a: any, b: any) => {
        const ya = a.node.startDate?.year || a.node.seasonYear || 9999;
        const yb = b.node.startDate?.year || b.node.seasonYear || 9999;
        return ya - yb;
      });

    if (seasonNumber <= 1) {
      const next = sequels[0]?.node ?? null;
      return {
        title: media.title?.english || baseTitle,
        romaji: s1Romaji,
        episodes: media?.episodes || null,
        nextTitle: next ? next.title?.english || next.title?.romaji || null : null,
        nextRomaji: next ? next.title?.romaji || null : null,
      };
    }

    const target = sequels[seasonNumber - 2];
    if (!target) return { ...fallback, romaji: s1Romaji };
    const nextNode = sequels[seasonNumber - 1]?.node ?? null;
    return {
      title: target.node.title?.english || target.node.title?.romaji || baseTitle,
      romaji: target.node.title?.romaji || s1Romaji,
      episodes: target.node.episodes || null,
      nextTitle: nextNode ? nextNode.title?.english || nextNode.title?.romaji || null : null,
      nextRomaji: nextNode ? nextNode.title?.romaji || null : null,
    };
  } catch {
    return fallback;
  }
}

async function hianimeSearch(query: string) {
  const q = encodeURIComponent(query).replace(/%20/g, '+');
  const html = await mobileGetText(`${BASE_URL}/search?keyword=${q}`, { accept: 'text/html' });
  const main = html.split('id="main-sidebar"')[0];
  const results: Array<{ id: string; title: string; jname: string | null }> = [];
  const re = /<h3 class="film-name">([\s\S]*?)<\/h3>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(main))) {
    const anchor = m[1].match(/<a\s+([^>]*)>/);
    if (!anchor) continue;
    const href = getAttr(anchor[1], 'href');
    const title = getAttr(anchor[1], 'title');
    if (!href || !title) continue;
    const id = href.split('?')[0].replace(/\/+$/, '').split('/').pop();
    if (!id) continue;
    const jname = getAttr(anchor[1], 'data-jname');
    results.push({
      id,
      title: decodeEntities(title),
      jname: jname ? decodeEntities(jname) : null,
    });
  }
  return results;
}

async function hianimeEpisodes(showId: string) {
  const numericId = showId.slice(showId.lastIndexOf('-') + 1);
  if (!/^\d+$/.test(numericId)) throw new Error('Invalid show id');
  const body = await mobileGetText(`${BASE_URL}/api/theme/episode/list/${numericId}`, {
    referer: `${BASE_URL}/`,
  });
  const html = unwrapApiHtml(body);
  const episodes: Array<{ epId: string; number: string }> = [];
  for (const chunk of html.split('ep-item').slice(1)) {
    const number = getAttr(chunk, 'data-number');
    const epId = getAttr(chunk, 'data-id');
    if (!number || !epId || !/^\d+$/.test(epId)) continue;
    if (!chunk.includes(`/watch/${showId}?ep=`)) continue;
    episodes.push({ epId, number });
  }
  return episodes;
}

async function hianimeStream(epId: string, mode: 'sub' | 'dub') {
  const body = await mobileGetText(`${BASE_URL}/api/theme/episode/servers?episodeId=${epId}`, {
    referer: `${BASE_URL}/`,
  });
  const html = unwrapApiHtml(body);
  let hash: string | null = null;
  for (const chunk of html.split('server-item').slice(1)) {
    if (getAttr(chunk, 'data-type') === mode && getAttr(chunk, 'data-server-name') === SERVER_NAME) {
      hash = getAttr(chunk, 'data-hash');
      if (hash) break;
    }
  }
  if (!hash) throw new Error(`No ${SERVER_NAME} server for ${mode}`);

  const embedUrl = atob(hash).trim();
  if (!/^https?:\/\//i.test(embedUrl)) throw new Error('Invalid embed url');

  const referer = embedUrl.replace(/^(https?:\/\/[^/]*).*$/, '$1/');
  const embedHtml = await mobileGetText(embedUrl);
  const blobMatch = embedHtml.match(/window\.__P="([^"]*)"/);
  if (!blobMatch) throw new Error('Embed config not found');

  const jsonText = deobfuscateBlob(blobMatch[1]);
  let masterUrl: string | null = null;
  let subtitle: string | null = null;

  try {
    const cfg = JSON.parse(jsonText);
    const findM3u8 = (v: unknown): string | null => {
      if (typeof v === 'string') return /\.m3u8/i.test(v) ? v : null;
      if (Array.isArray(v)) {
        for (const x of v) {
          const r = findM3u8(x);
          if (r) return r;
        }
      } else if (v && typeof v === 'object') {
        const obj = v as Record<string, unknown>;
        if (typeof obj.src === 'string' && /\.m3u8/i.test(obj.src)) return obj.src;
        for (const x of Object.values(obj)) {
          const r = findM3u8(x);
          if (r) return r;
        }
      }
      return null;
    };
    masterUrl = findM3u8(cfg);
    const subs = Array.isArray(cfg.subtitles) ? cfg.subtitles : [];
    const def = subs.find((s: any) => s && s.default) || subs[0] || null;
    subtitle = def?.src || null;
  } catch {
    const m = jsonText.match(/"src":"([^"]*\.m3u8[^"]*)"/);
    masterUrl = m ? m[1] : null;
  }

  if (!masterUrl) throw new Error('No m3u8 source in embed config');
  return {
    masterUrl: masterUrl.replace(/\\\//g, '/'),
    referer,
    subtitle: subtitle ? subtitle.replace(/\\\//g, '/') : null,
  };
}

/**
 * Resolves a HiAnime stream URL across Electron IPC or CapacitorHttp on iOS.
 */
export async function resolveHiAnimeCrossPlatform(args: {
  title: string;
  seasonNumber?: number;
  episodeNumber?: number;
  isMovie?: boolean;
  translationType?: 'sub' | 'dub';
  onStage?: (stage: 'search' | 'episodes' | 'stream') => void;
}): Promise<HiAnimeResolution> {
  if (isElectronEnv() && window.electron?.resolveHiAnime) {
    return window.electron.resolveHiAnime(args);
  }

  try {
    const title = String(args.title || '').slice(0, 300);
    if (!title) return { ok: false, error: 'Missing title' };
    const isMovie = args.isMovie === true;
    const season = Math.max(1, Number(args.seasonNumber) || 1);
    const episodeNumber = Math.max(1, Number(args.episodeNumber) || 1);
    const mode = args.translationType === 'dub' ? 'dub' : 'sub';

    args.onStage?.('search');
    const anilistResult = isMovie
      ? { title, romaji: null, episodes: null, nextTitle: null, nextRomaji: null }
      : await anilistSeasonTitle(title, season);

    let searchTitle = anilistResult.title;
    let adjustedEp = episodeNumber;
    if (!isMovie && anilistResult.episodes && episodeNumber > anilistResult.episodes && anilistResult.nextTitle) {
      adjustedEp = episodeNumber - anilistResult.episodes;
      searchTitle = anilistResult.nextTitle;
    }

    const candidates = [
      ...new Set(
        [
          searchTitle,
          sanitizeTitle(searchTitle),
          anilistResult.romaji && searchTitle === anilistResult.title ? anilistResult.romaji : null,
          anilistResult.nextRomaji && searchTitle === anilistResult.nextTitle
            ? anilistResult.nextRomaji
            : null,
          title,
          sanitizeTitle(title),
        ].filter((x): x is string => Boolean(x)),
      ),
    ];

    const seen = new Set<string>();
    const unique = candidates.filter((c) => {
      const n = normalizeTitle(c);
      if (!n || seen.has(n)) return false;
      seen.add(n);
      return true;
    });

    let show: { id: string; title: string; jname: string | null } | null = null;
    let fallback: { id: string; title: string; jname: string | null } | null = null;
    for (const c of unique) {
      const results = await hianimeSearch(c).catch(() => []);
      if (!results.length) continue;
      const exact = results.find(
        (r) => seen.has(normalizeTitle(r.title)) || (r.jname && seen.has(normalizeTitle(r.jname))),
      );
      if (exact) {
        show = exact;
        break;
      }
      if (!fallback) fallback = results[0];
    }
    show = show || fallback;
    if (!show) return { ok: false, error: `No results for: ${searchTitle}` };

    args.onStage?.('episodes');
    const episodes = await hianimeEpisodes(show.id);
    if (!episodes.length) return { ok: false, error: `No episodes found for: ${show.title}` };

    const wanted = isMovie ? '1' : String(adjustedEp);
    const ep =
      episodes.find((e) => e.number === wanted) ||
      episodes.find((e) => parseFloat(e.number) === Number(wanted)) ||
      (isMovie ? episodes[0] : null);
    if (!ep) return { ok: false, error: `Episode ${wanted} not found` };

    args.onStage?.('stream');
    const stream = await hianimeStream(ep.epId, mode);
    return {
      ok: true,
      url: stream.masterUrl,
      referer: stream.referer,
      subtitle: stream.subtitle,
      isDirectMp4: false,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'HiAnime resolution failed' };
  }
}
