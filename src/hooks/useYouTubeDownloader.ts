import { useState, useRef, useCallback } from 'react';
import {
  YouTubeDownloadItem,
  YouTubeFormatOption,
  YouTubeVideoInfo,
} from '../types';
import {
  fetchYouTubeThumbnailDataUrl,
  triggerBlobFileDownload,
} from '../utils/youtubeStorage';

const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MiB chunks matching server stream cap

export type DownloadPhase =
  | 'idle'
  | 'analyzing'
  | 'muxing'
  | 'downloading'
  | 'saving';

interface UseYouTubeDownloaderOptions {
  onDownloadComplete: (item: YouTubeDownloadItem) => Promise<void>;
}

export function useYouTubeDownloader({
  onDownloadComplete,
}: UseYouTubeDownloaderOptions) {
  const [phase, setPhase] = useState<DownloadPhase>('idle');
  const [videoInfo, setVideoInfo] = useState<YouTubeVideoInfo | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [downloadedBytes, setDownloadedBytes] = useState<number>(0);
  const [totalBytes, setTotalBytes] = useState<number>(0);
  const [activeFormatLabel, setActiveFormatLabel] = useState<string>('');

  const abortControllerRef = useRef<AbortController | null>(null);

  const clearError = useCallback(() => {
    setErrorMsg(null);
  }, []);

  const analyzeUrl = useCallback(async (rawUrl: string) => {
    const target = rawUrl.trim();
    if (!target) {
      setErrorMsg('Masukkan link video YouTube terlebih dahulu.');
      return null;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setPhase('analyzing');
    setErrorMsg(null);
    setVideoInfo(null);

    try {
      const res = await fetch('/api/youtube/info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target }),
        signal: controller.signal,
      });

      const data = (await res.json()) as YouTubeVideoInfo;

      if (!res.ok) {
        setErrorMsg(data?.message || 'Gagal menganalisis link YouTube.');
        return null;
      }

      setVideoInfo(data);
      if (!data.success && data.message) {
        setErrorMsg(data.message);
      }
      return data;
    } catch (err: any) {
      if (err?.name === 'AbortError') return null;
      setErrorMsg(
        err?.message || 'Gagal terhubung ke server untuk membaca link YouTube.'
      );
      return null;
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setPhase((curr) => (curr === 'analyzing' ? 'idle' : curr));
    }
  }, []);

  const startDownload = useCallback(
    async (info: YouTubeVideoInfo, format: YouTubeFormatOption) => {
      if (!info || !format?.token) return;

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setErrorMsg(null);
      setDownloadedBytes(0);
      setTotalBytes(format.sizeBytes || 0);
      setActiveFormatLabel(format.qualityLabel);
      setPhase(format.needsMux ? 'muxing' : 'downloading');

      try {
        const chunks: BlobPart[] = [];
        let offset = 0;
        let knownTotal = format.sizeBytes || 0;

        while (true) {
          const end = offset + CHUNK_SIZE_BYTES - 1;
          const res = await fetch(
            `/api/youtube/stream?token=${encodeURIComponent(format.token)}`,
            {
              headers: {
                Range: `bytes=${offset}-${end}`,
              },
              signal: controller.signal,
            }
          );

          if (!res.ok && res.status !== 206) {
            let serverErr = `Gagal mengunduh media (HTTP ${res.status}).`;
            try {
              const errJson = await res.json();
              if (errJson?.error) serverErr = errJson.error;
            } catch {}
            throw new Error(serverErr);
          }

          setPhase('downloading');

          const xTotalHeader = res.headers.get('X-Total-Bytes');
          const contentRangeHeader = res.headers.get('Content-Range');
          if (xTotalHeader && Number(xTotalHeader) > 0) {
            knownTotal = Number(xTotalHeader);
            setTotalBytes(knownTotal);
          } else if (contentRangeHeader) {
            const m = contentRangeHeader.match(/\/(\d+)/);
            if (m && Number(m[1]) > 0) {
              knownTotal = Number(m[1]);
              setTotalBytes(knownTotal);
            }
          }

          const buf = await res.arrayBuffer();
          if (buf.byteLength === 0) {
            break;
          }

          chunks.push(buf);
          offset += buf.byteLength;
          setDownloadedBytes(offset);

          if (res.status === 200) {
            setTotalBytes(offset);
            break;
          }

          if (knownTotal > 0 && offset >= knownTotal) {
            break;
          }

          if (buf.byteLength < CHUNK_SIZE_BYTES && knownTotal === 0) {
            break;
          }
        }

        if (chunks.length === 0 || offset === 0) {
          throw new Error('File yang diterima kosong. Silakan coba format lain.');
        }

        setPhase('saving');
        const finalBlob = new Blob(chunks, { type: format.mimeType });
        const thumbnailDataUrl = await fetchYouTubeThumbnailDataUrl(info.videoId);

        const item: YouTubeDownloadItem = {
          id: `yt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          videoId: info.videoId,
          title: info.title,
          author: info.author,
          sourceUrl: info.sourceUrl,
          createdAt: Date.now(),
          durationSec: info.durationSec,
          sizeBytes: finalBlob.size,
          mimeType: format.mimeType,
          ext: format.ext,
          qualityLabel: format.qualityLabel,
          isAudioOnly: format.kind === 'audio',
          blob: finalBlob,
          thumbnailDataUrl,
        };

        await onDownloadComplete(item);
        triggerBlobFileDownload(finalBlob, item.title, item.ext);
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          setErrorMsg('Unduhan dibatalkan.');
        } else {
          setErrorMsg(err?.message || 'Terjadi kendala saat mengunduh media YouTube.');
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setPhase('idle');
      }
    },
    [onDownloadComplete]
  );

  const cancelActiveTask = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setPhase('idle');
  }, []);

  const progressPercent =
    totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;

  return {
    phase,
    isBusy: phase !== 'idle',
    videoInfo,
    errorMsg,
    downloadedBytes,
    totalBytes,
    progressPercent,
    activeFormatLabel,
    analyzeUrl,
    startDownload,
    cancelActiveTask,
    clearError,
  };
}
