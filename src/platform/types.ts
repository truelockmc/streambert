export type RuntimePlatform = 'electron' | 'ios' | 'android' | 'web';

export interface MobileSubtitleTrack {
  url: string;
  lang: string;
  label?: string;
}

export interface MobileDownloadEntry {
  id: string;
  name: string;
  url: string;
  fileName: string;
  filePath: string;
  fileUri: string;
  sizeBytes?: number;
  size?: string;
  status: 'downloading' | 'completed' | 'error' | 'local';
  progress?: number;
  startedAt?: number;
  completedAt?: number;
  mediaId?: number | string | null;
  mediaType?: 'movie' | 'tv' | 'local';
  season?: number | null;
  episode?: number | null;
  posterPath?: string | null;
  tmdbId?: number | string | null;
  subtitleVtt?: string | null;
  subtitleLang?: string | null;
  error?: string | null;
}

export interface SubtitleSearchResult {
  file_id: string;
  file_name: string;
  language: string;
  release: string;
  uploader: string;
  download_count: number;
  hearing_impaired: boolean;
  ai_translated: boolean;
  machine_translated: boolean;
  ratings: number;
  fps: number | null;
  from_trusted: boolean;
  via_subdl?: boolean;
  direct_url?: string;
}

export interface SubtitleSearchResponse {
  ok: boolean;
  results?: SubtitleSearchResult[];
  via_subdl?: boolean;
  error?: string;
}

export interface HiAnimeResolution {
  ok: boolean;
  url?: string;
  referer?: string;
  subtitle?: string | null;
  subtitles?: Array<{ url: string; lang: string; label?: string }>;
  isDirectMp4?: boolean;
  error?: string;
}
