import { useEffect } from 'react';
import MobilePlayer from './MobilePlayer';
import { openExternalUrl } from '../platform/bridge';
import type { MobileSubtitleTrack } from '../platform/types';

export interface MobileEmbedPlayerProps {
  src: string;
  title?: string;
  isDirectStream?: boolean;
  startTime?: number;
  subtitles?: MobileSubtitleTrack[];
  poster?: string;
  onLoadComplete?: () => void;
  onProgress?: (pct: number, currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onStreamError?: (reason: string) => void;
}

/**
 * iOS / Capacitor replacement for Electron's `<webview>` player.
 * Uses native AVFoundation HLS / hls.js `<video>` for direct `.m3u8`/`.mp4` streams,
 * and a sandboxed responsive `<iframe>` (with an In-App Browser fallback) for embed providers.
 */
export default function MobileEmbedPlayer({
  src,
  title = 'Streambert Player',
  isDirectStream = false,
  startTime = 0,
  subtitles = [],
  poster,
  onLoadComplete,
  onProgress,
  onEnded,
  onStreamError,
}: MobileEmbedPlayerProps) {
  useEffect(() => {
    if (isDirectStream && src) {
      onLoadComplete?.();
    }
  }, [isDirectStream, src, onLoadComplete]);

  if (!src || src === 'about:blank') {
    return <div style={{ position: 'absolute', inset: 0, background: '#000' }} />;
  }

  if (isDirectStream || /\.(m3u8|mp4|m4v|mov)(\?|$)/i.test(src)) {
    return (
      <div style={{ position: 'absolute', inset: 0, background: '#000' }}>
        <MobilePlayer
          src={src}
          startTime={startTime}
          subtitles={subtitles}
          poster={poster}
          onProgress={onProgress}
          onEnded={onEnded}
          onError={onStreamError}
        />
      </div>
    );
  }

  return (
    <div style={{ position: 'absolute', inset: 0, background: '#000' }}>
      <iframe
        key={src}
        src={src}
        title={title}
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        allowFullScreen
        referrerPolicy="origin"
        onLoad={() => onLoadComplete?.()}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          border: 'none',
          background: '#000',
        }}
      />
      <button
        type="button"
        className="player-overlay-btn mobile-open-browser-btn"
        onClick={() => void openExternalUrl(src)}
        title="Open stream in In-App Browser"
        style={{
          position: 'absolute',
          right: 12,
          bottom: 12,
          zIndex: 15,
          fontSize: 12,
          padding: '6px 10px',
          background: 'rgba(15, 15, 15, 0.85)',
        }}
      >
        Open in Safari ↗
      </button>
    </div>
  );
}
