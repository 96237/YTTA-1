import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Check,
  ClipboardPaste,
  Download,
  Edit2,
  Film,
  Globe,
  Music,
  Play,
  Search,
  Trash2,
  Video,
  X,
  Info,
  Loader2,
  Square,
} from 'lucide-react';
import {
  YouTubeDownloadItem,
  YouTubeFormatOption,
  YouTubeVideoInfo,
} from '../types';
import { DownloadPhase } from '../hooks/useYouTubeDownloader';
import { formatDuration, formatFileSize } from '../utils/recordingStorage';
import {
  isYouTubeUrl,
  triggerBlobFileDownload,
} from '../utils/youtubeStorage';

interface YouTubeDownloaderPanelProps {
  downloads: YouTubeDownloadItem[];
  isLoadingLibrary: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRename: (id: string, newTitle: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onBackToBrowser: () => void;
  onOpenInProxy: (url: string) => void;
  onCaptureVideo: (info: YouTubeVideoInfo) => void;
  onStopRecording: () => void;
  isRecording: boolean;
  currentBrowserUrl: string;
  // Downloader controller state
  phase: DownloadPhase;
  isBusy: boolean;
  videoInfo: YouTubeVideoInfo | null;
  errorMsg: string | null;
  downloadedBytes: number;
  totalBytes: number;
  progressPercent: number;
  activeFormatLabel: string;
  onAnalyzeUrl: (url: string) => Promise<YouTubeVideoInfo | null>;
  onStartDownload: (info: YouTubeVideoInfo, format: YouTubeFormatOption) => Promise<void>;
  onCancelTask: () => void;
  onClearError: () => void;
}

type MediaFilter = 'all' | 'video' | 'audio';

export const YouTubeDownloaderPanel: React.FC<YouTubeDownloaderPanelProps> = ({
  downloads,
  isLoadingLibrary,
  selectedId,
  onSelect,
  onRename,
  onDelete,
  onBackToBrowser,
  onOpenInProxy,
  onCaptureVideo,
  onStopRecording,
  isRecording,
  currentBrowserUrl,
  phase,
  isBusy,
  videoInfo,
  errorMsg,
  downloadedBytes,
  totalBytes,
  progressPercent,
  activeFormatLabel,
  onAnalyzeUrl,
  onStartDownload,
  onCancelTask,
  onClearError,
}) => {
  const [urlInput, setUrlInput] = useState<string>(() =>
    isYouTubeUrl(currentBrowserUrl) ? currentBrowserUrl : ''
  );
  const [selectedToken, setSelectedToken] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [activeBlobUrl, setActiveBlobUrl] = useState<string | null>(null);

  // Sync default selected format whenever videoInfo updates
  useEffect(() => {
    if (videoInfo?.formats && videoInfo.formats.length > 0) {
      const preferred =
        videoInfo.formats.find((f) => f.kind === 'video' && !f.needsMux) ||
        videoInfo.formats.find((f) => f.kind === 'video') ||
        videoInfo.formats[0];
      setSelectedToken(preferred.token);
    } else {
      setSelectedToken('');
    }
  }, [videoInfo]);

  const filteredDownloads = useMemo(() => {
    return downloads.filter((item) => {
      if (mediaFilter === 'video' && item.isAudioOnly) return false;
      if (mediaFilter === 'audio' && !item.isAudioOnly) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = item.title.toLowerCase().includes(q);
        const matchAuthor = item.author.toLowerCase().includes(q);
        const matchUrl = item.sourceUrl.toLowerCase().includes(q);
        if (!matchTitle && !matchAuthor && !matchUrl) return false;
      }
      return true;
    });
  }, [downloads, mediaFilter, searchQuery]);

  const selectedItem = useMemo(() => {
    if (downloads.length === 0) return null;
    const found = downloads.find((d) => d.id === selectedId);
    return found || filteredDownloads[0] || downloads[0];
  }, [downloads, filteredDownloads, selectedId]);

  const totalSizeBytes = useMemo(
    () => downloads.reduce((acc, item) => acc + (item.sizeBytes || 0), 0),
    [downloads]
  );

  // Create and revoke Object URL for the active Blob playback (identical to RecordingsPanel)
  useEffect(() => {
    if (!selectedItem?.blob) {
      setActiveBlobUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedItem.blob);
    setActiveBlobUrl(url);
    setConfirmDeleteId(null);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedItem?.id, selectedItem?.blob]);

  const selectedFormat = useMemo(() => {
    if (!videoInfo?.formats?.length) return null;
    return (
      videoInfo.formats.find((f) => f.token === selectedToken) ||
      videoInfo.formats[0]
    );
  }, [videoInfo, selectedToken]);

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim() || isBusy) return;
    await onAnalyzeUrl(urlInput.trim());
  };

  const handlePasteUrl = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setUrlInput(clip.trim());
        onClearError();
        if (isYouTubeUrl(clip)) {
          await onAnalyzeUrl(clip.trim());
        }
        return;
      }
    } catch {}
    const el = document.getElementById('yt-url-input') as HTMLInputElement | null;
    if (el) {
      el.focus();
      el.select();
    }
  };

  const handleStartRename = (item: YouTubeDownloadItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
  };

  const handleSaveRename = async () => {
    if (!editingId) return;
    const trimmed = editTitle.trim();
    if (trimmed) {
      await onRename(editingId, trimmed);
    }
    setEditingId(null);
  };

  const browserHasYouTube = isYouTubeUrl(currentBrowserUrl);

  return (
    <div
      id="proxy-youtube-panel"
      className="flex-1 overflow-y-auto p-4 md:p-6 bg-slate-950 text-slate-200 select-text"
    >
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Workspace Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              YouTube Downloader
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1 font-mono tabular-nums">
              <span>{downloads.length} file tersimpan</span>
              <span aria-hidden="true">·</span>
              <span>Total {formatFileSize(totalSizeBytes)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">
                Unduh langsung ke Blob tanpa cookie, tersimpan lokal di browser
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onBackToBrowser}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Kembali ke Web</span>
            </button>
          </div>
        </div>

        {/* URL Analyzer & Direct Download Card */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5 space-y-4">
          <form
            onSubmit={handleAnalyzeSubmit}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <div className="relative flex-1 flex items-center bg-slate-950 border border-slate-800 hover:border-slate-700 focus-within:border-emerald-500 rounded-lg px-3 py-2 transition-colors min-w-0">
              <Search className="w-4 h-4 text-slate-400 mr-2 shrink-0" />
              <input
                id="yt-url-input"
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                disabled={isBusy}
                placeholder="Tempel link video YouTube (watch, youtu.be, atau Shorts)..."
                className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none min-w-0"
              />
              {urlInput && !isBusy && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    onClearError();
                  }}
                  className="p-1 text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
                  title="Hapus"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={handlePasteUrl}
                disabled={isBusy}
                className="ml-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1 rounded flex items-center gap-1 transition-colors shrink-0 cursor-pointer whitespace-nowrap"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>Tempel</span>
              </button>
            </div>

            {browserHasYouTube && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setUrlInput(currentBrowserUrl);
                  onAnalyzeUrl(currentBrowserUrl);
                }}
                className="px-3.5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Globe className="w-3.5 h-3.5 text-emerald-400" />
                <span>Ambil Link Tab</span>
              </button>
            )}

            {phase === 'analyzing' ? (
              <button
                type="button"
                onClick={onCancelTask}
                className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                <span>Batal</span>
              </button>
            ) : (
              <button
                id="yt-analyze-btn"
                type="submit"
                disabled={!urlInput.trim() || isBusy}
                className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Analisis Video</span>
              </button>
            )}
          </form>

          {/* Active Download / Muxing Progress Bar */}
          {(phase === 'muxing' || phase === 'downloading' || phase === 'saving') && (
            <div
              id="yt-progress-panel"
              className="bg-slate-950 border border-emerald-800/60 rounded-xl p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-200 font-medium">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
                  <span>
                    {phase === 'muxing'
                      ? `Menyiapkan & menggabungkan ${activeFormatLabel} di server...`
                      : phase === 'saving'
                      ? 'Menyimpan file ke penyimpanan lokal browser...'
                      : `Mengunduh ${activeFormatLabel} ke Blob...`}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums text-xs text-slate-300">
                  <span>
                    {formatFileSize(downloadedBytes)}
                    {totalBytes > 0 ? ` / ${formatFileSize(totalBytes)}` : ''}
                  </span>
                  {totalBytes > 0 && (
                    <span className="text-emerald-400 font-semibold">
                      {progressPercent}%
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={onCancelTask}
                    className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-rose-950/70 hover:text-rose-300 text-slate-300 font-sans cursor-pointer"
                  >
                    Batalkan
                  </button>
                </div>
              </div>
              <div className="h-2 w-full bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                <div
                  className={`h-full bg-emerald-500 transition-all duration-200 ${
                    phase === 'muxing' && downloadedBytes === 0 ? 'w-1/3 animate-pulse' : ''
                  }`}
                  style={
                    totalBytes > 0
                      ? { width: `${progressPercent}%` }
                      : phase === 'downloading'
                      ? { width: '55%' }
                      : undefined
                  }
                />
              </div>
            </div>
          )}

          {/* Error Notice when input failed before obtaining video metadata */}
          {errorMsg && !videoInfo && (
            <div
              id="yt-error-banner"
              className="bg-rose-950/30 border border-rose-800/70 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-rose-200 leading-relaxed"
            >
              <Info className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Analyzed Video Info: Direct Download OR Direct Browser Embed + Instant Blob Capture */}
          {videoInfo && (
            <div
              id="yt-analyzed-card"
              className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-4"
            >
              {videoInfo.success && videoInfo.formats.length > 0 ? (
                <div className="flex flex-col md:flex-row gap-4 items-start">
                  <div className="w-full md:w-56 aspect-video rounded-lg bg-slate-900 border border-slate-800 overflow-hidden shrink-0">
                    <img
                      src={`/api/youtube/thumbnail?id=${encodeURIComponent(videoInfo.videoId)}`}
                      alt={videoInfo.title}
                      className="w-full h-full object-cover"
                    />
                  </div>

                  <div className="flex-1 min-w-0 w-full space-y-3">
                    <div>
                      <h3 className="text-base font-semibold text-white leading-snug">
                        {videoInfo.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1">
                        <span>{videoInfo.author}</span>
                        {videoInfo.durationSec > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-slate-300">
                              {formatDuration(videoInfo.durationSec)}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-500">
                          ID: {videoInfo.videoId}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1">
                      <select
                        id="yt-format-select"
                        aria-label="Pilih kualitas dan format YouTube"
                        value={selectedFormat?.token || ''}
                        onChange={(e) => setSelectedToken(e.target.value)}
                        disabled={isBusy}
                        className="flex-1 bg-slate-900 border border-slate-700 hover:border-slate-600 rounded-lg px-3 py-2 text-xs sm:text-sm text-slate-100 focus:outline-none focus:border-emerald-500 min-w-0"
                      >
                        {videoInfo.formats.map((fmt) => (
                          <option key={fmt.token} value={fmt.token}>
                            {fmt.qualityLabel}
                            {fmt.sizeBytes
                              ? ` — ${formatFileSize(fmt.sizeBytes)}`
                              : ''}
                          </option>
                        ))}
                      </select>

                      <button
                        id="yt-start-download-btn"
                        type="button"
                        disabled={isBusy || !selectedFormat}
                        onClick={() =>
                          selectedFormat && onStartDownload(videoInfo, selectedFormat)
                        }
                        className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Download className="w-4 h-4" />
                        <span>Unduh &amp; Simpan</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* Built-in Browser Player + Direct Blob Capture Fallback (Zero Cookies Required) */
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-7 bg-black aspect-video rounded-lg overflow-hidden border border-slate-800">
                    <iframe
                      title={videoInfo.title}
                      src={`https://www.youtube.com/embed/${encodeURIComponent(
                        videoInfo.videoId
                      )}?rel=0&playsinline=1`}
                      className="w-full h-full border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                      allowFullScreen
                    />
                  </div>

                  <div className="lg:col-span-5 flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <h3 className="text-base font-semibold text-white leading-snug">
                        {videoInfo.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span>{videoInfo.author}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-500">
                          ID: {videoInfo.videoId}
                        </span>
                      </div>

                      {errorMsg && (
                        <div className="bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs text-slate-300 leading-relaxed flex items-start gap-2 mt-2">
                          <Info className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{errorMsg}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-800/80">
                      {isRecording ? (
                        <button
                          type="button"
                          onClick={onStopRecording}
                          className="px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Square className="w-4 h-4 fill-current" />
                          <span>Selesai &amp; Simpan ke Blob</span>
                        </button>
                      ) : (
                        <button
                          id="yt-capture-blob-btn"
                          type="button"
                          onClick={() => onCaptureVideo(videoInfo)}
                          className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Video className="w-4 h-4" />
                          <span>Rekam &amp; Simpan ke Blob</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onOpenInProxy(videoInfo.sourceUrl)}
                        className="px-3.5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Globe className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Buka di Web Proxy</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Saved Downloads Library & Built-in Player (Identical architecture to RecordingsPanel) */}
        {isLoadingLibrary ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 aspect-video bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
            <div className="lg:col-span-4 space-y-3">
              <div className="h-20 bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
              <div className="h-20 bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
            </div>
          </div>
        ) : downloads.length === 0 ? (
          <div
            id="yt-library-empty"
            className="bg-slate-900 border border-slate-800 rounded-xl p-8 md:p-10 text-center max-w-2xl mx-auto"
          >
            <div className="w-12 h-12 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center text-emerald-400 mx-auto mb-3.5">
              <Film className="w-6 h-6" />
            </div>
            <h3 className="text-base font-semibold text-white mb-1.5">
              Belum ada unduhan YouTube tersimpan
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto leading-relaxed">
              Tempel link YouTube di atas lalu klik <strong className="text-slate-200">Analisis Video</strong>. File dapat langsung diunduh ke perangkat dan diputar ulang dari daftar ini tanpa cookie.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Main Player Stage */}
            <div className="lg:col-span-7 xl:col-span-8 bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
              {selectedItem && activeBlobUrl ? (
                <div>
                  {selectedItem.isAudioOnly ? (
                    <div className="bg-slate-950 p-6 md:p-8 border-b border-slate-800 flex flex-col items-center gap-5">
                      <div className="w-48 aspect-video rounded-xl overflow-hidden border border-slate-800 bg-slate-900 relative flex items-center justify-center">
                        {selectedItem.thumbnailDataUrl ? (
                          <img
                            src={selectedItem.thumbnailDataUrl}
                            alt={selectedItem.title}
                            className="w-full h-full object-cover opacity-85"
                          />
                        ) : (
                          <Music className="w-8 h-8 text-emerald-400" />
                        )}
                      </div>
                      <audio
                        key={selectedItem.id}
                        src={activeBlobUrl}
                        controls
                        className="w-full max-w-lg"
                      />
                    </div>
                  ) : (
                    <div className="bg-black aspect-video w-full flex items-center justify-center border-b border-slate-800">
                      <video
                        key={selectedItem.id}
                        src={activeBlobUrl}
                        controls
                        playsInline
                        poster={selectedItem.thumbnailDataUrl}
                        className="w-full h-full max-h-[62vh] object-contain"
                      />
                    </div>
                  )}

                  <div className="p-4 md:p-5 space-y-4">
                    {/* Title + Inline Rename */}
                    <div className="flex-1 min-w-0">
                      {editingId === selectedItem.id ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveRename();
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            autoFocus
                            className="flex-1 bg-slate-950 border border-emerald-500 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none"
                            placeholder="Judul file..."
                          />
                          <button
                            type="button"
                            onClick={handleSaveRename}
                            className="p-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                            title="Simpan judul"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                            title="Batal"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <h3 className="text-base sm:text-lg font-semibold text-white truncate">
                            {selectedItem.title}
                          </h3>
                          <button
                            type="button"
                            onClick={() => handleStartRename(selectedItem)}
                            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-md transition-colors cursor-pointer shrink-0"
                            title="Ubah judul"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1.5">
                        <span className="text-slate-300">{selectedItem.author}</span>
                        <span aria-hidden="true">·</span>
                        <span>{selectedItem.qualityLabel}</span>
                        {selectedItem.durationSec > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-slate-300">
                              {formatDuration(selectedItem.durationSec)}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatFileSize(selectedItem.sizeBytes)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(selectedItem.createdAt).toLocaleString(
                            'id-ID',
                            {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            }
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Player Actions - Identical Object URL Blob Download */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          id="yt-save-blob-btn"
                          type="button"
                          onClick={() =>
                            triggerBlobFileDownload(
                              selectedItem.blob,
                              selectedItem.title,
                              selectedItem.ext
                            )
                          }
                          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Unduh (.{selectedItem.ext})</span>
                        </button>

                        {selectedItem.sourceUrl && (
                          <button
                            type="button"
                            onClick={() => onOpenInProxy(selectedItem.sourceUrl)}
                            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Globe className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Buka di YouTube</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {confirmDeleteId === selectedItem.id ? (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await onDelete(selectedItem.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Yakin Hapus
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Batal
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(selectedItem.id)}
                            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-rose-950/70 hover:text-rose-300 text-slate-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-10 text-center text-sm text-slate-400">
                  Pilih salah satu video atau audio di sebelah kanan untuk diputar.
                </div>
              )}
            </div>

            {/* Right Column: Filter + Saved Library */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-3">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari judul atau channel..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800/80">
                  {(
                    [
                      { id: 'all', label: 'Semua' },
                      { id: 'video', label: 'Video' },
                      { id: 'audio', label: 'Audio' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setMediaFilter(tab.id)}
                      className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        mediaFilter === tab.id
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-0.5">
                {filteredDownloads.length === 0 ? (
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 text-center text-xs text-slate-400">
                    Tidak ada file yang cocok dengan filter pencarian.
                  </div>
                ) : (
                  filteredDownloads.map((item) => {
                    const isSelected = selectedItem?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelect(item.id)}
                        className={`w-full text-left p-2.5 rounded-xl border transition-colors flex items-center gap-3 cursor-pointer ${
                          isSelected
                            ? 'bg-slate-900 border-emerald-500/80'
                            : 'bg-slate-900/60 border-slate-800 hover:bg-slate-900 hover:border-slate-700'
                        }`}
                      >
                        <div className="w-28 aspect-video rounded-lg bg-slate-950 border border-slate-800 overflow-hidden relative shrink-0 flex items-center justify-center">
                          {item.thumbnailDataUrl ? (
                            <img
                              src={item.thumbnailDataUrl}
                              alt={item.title}
                              className="w-full h-full object-cover"
                            />
                          ) : item.isAudioOnly ? (
                            <Music className="w-5 h-5 text-emerald-400" />
                          ) : (
                            <Film className="w-5 h-5 text-slate-600" />
                          )}
                          <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 hover:opacity-100 transition-opacity">
                            <Play className="w-5 h-5 text-white fill-white" />
                          </div>
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {item.title}
                          </div>
                          <div className="text-2xs text-slate-400 truncate mt-0.5">
                            {item.author}
                          </div>
                          <div className="flex items-center gap-1.5 text-2xs text-slate-400 mt-1 font-mono tabular-nums">
                            {item.isAudioOnly ? (
                              <Music className="w-3 h-3 text-emerald-400 shrink-0" />
                            ) : (
                              <Video className="w-3 h-3 text-sky-400 shrink-0" />
                            )}
                            <span className="font-sans truncate">
                              {item.ext.toUpperCase()}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatFileSize(item.sizeBytes)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
