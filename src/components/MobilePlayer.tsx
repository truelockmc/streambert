import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import type { MobileSubtitleTrack } from '../platform/types';

export interface MobilePlayerProps {
  src: string;
  startTime?: number;
  subtitles?: MobileSubtitleTrack[];
  autoPlay?: boolean;
  poster?: string;
  onProgress?: (pct: number, currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onError?: (reason: string) => void;
}

/**
 * Cross-platform HTML5 + HLS.js video player tuned for iOS WKWebView (AVFoundation native HLS)
 * and modern mobile/desktop browsers. Supports WebVTT subtitle tracks, resume time, and AirPlay.
 */
export default function MobilePlayer({
  src,
  startTime = 0,
  subtitles = [],
  autoPlay = true,
  poster,
  onProgress,
  onEnded,
  onError,
}: MobilePlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [blobSubUrls, setBlobSubUrls] = useState<Array<{ url: string; lang: string; label: string }>>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Convert remote/text subtitles into safe Blob VTT URLs when needed so cross-origin tracks render.
  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];

    async function prepareTracks() {
      const next: Array<{ url: string; lang: string; label: string }> = [];
      for (const sub of subtitles) {
        if (!sub?.url) continue;
        if (sub.url.startsWith('data:') || sub.url.startsWith('blob:')) {
          next.push({
            url: sub.url,
            lang: sub.lang || 'en',
            label: sub.label || sub.lang || 'Subtitles',
          });
          continue;
        }
        try {
          const res = await fetch(sub.url);
          if (res.ok) {
            const text = await res.text();
            const vtt = /^WEBVTT\b/i.test(text.trimStart())
              ? text
              : `WEBVTT\n\n${text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
            const blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
            created.push(blobUrl);
            next.push({
              url: blobUrl,
              lang: sub.lang || 'en',
              label: sub.label || sub.lang || 'Subtitles',
            });
            continue;
          }
        } catch {
          // Fall back to direct track URL below.
        }
        next.push({
          url: sub.url,
          lang: sub.lang || 'en',
          label: sub.label || sub.lang || 'Subtitles',
        });
      }
      if (!cancelled) setBlobSubUrls(next);
    }

    void prepareTracks();
    return () => {
      cancelled = true;
      created.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [subtitles]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;
    setErrorMsg(null);

    let hls: Hls | null = null;
    const isHls = /\.m3u8(\?|$)/i.test(src);

    const seekOnReady = () => {
      if (startTime > 0 && Number.isFinite(startTime)) {
        try {
          video.currentTime = startTime;
        } catch {
          // ignore
        }
      }
      if (autoPlay) {
        video.play().catch(() => {});
      }
    };

    // On iOS Safari / WKWebView, native AVFoundation HLS handles .m3u8 cleanly with AirPlay/PiP.
    if (isHls && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      video.addEventListener('loadedmetadata', seekOnReady, { once: true });
    } else if (isHls && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        autoStartLoad: true,
      });
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        seekOnReady();
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal) {
          const msg = `Stream playback error (${data.details || data.type})`;
          setErrorMsg(msg);
          onError?.(msg);
          hls?.destroy();
        }
      });
    } else {
      video.src = src;
      video.addEventListener('loadedmetadata', seekOnReady, { once: true });
    }

    return () => {
      video.removeEventListener('loadedmetadata', seekOnReady);
      if (hls) {
        hls.destroy();
      } else {
        video.removeAttribute('src');
        video.load();
      }
    };
  }, [src, startTime, autoPlay]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#000' }}>
      <video
        ref={videoRef}
        controls
        playsInline
        poster={poster}
        crossOrigin="anonymous"
        style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', background: '#000' }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (!v.duration || !Number.isFinite(v.duration)) return;
          const pct = (v.currentTime / v.duration) * 100;
          onProgress?.(pct, v.currentTime, v.duration);
        }}
        onEnded={() => onEnded?.()}
        onError={() => {
          const msg = 'Unable to play this media stream in iOS WebView.';
          setErrorMsg(msg);
          onError?.(msg);
        }}
      >
        {blobSubUrls.map((t, idx) => (
          <track
            key={`${t.url}_${idx}`}
            kind="subtitles"
            src={t.url}
            srcLang={t.lang}
            label={t.label}
            default={idx === 0}
          />
        ))}
      </video>

      {errorMsg && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(0,0,0,0.84)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
            textAlign: 'center',
            gap: 8,
            color: 'var(--text2)',
            fontSize: 13,
          }}
        >
          <span style={{ fontSize: 22 }}>⚠️</span>
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
