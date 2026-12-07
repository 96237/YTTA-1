import { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Globe, 
  Zap,
  ExternalLink,
  X,
  Share2,
  ChevronDown
} from 'lucide-react';
import { BrowserBar } from './components/BrowserBar';
import { BookmarksBar } from './components/BookmarksBar';
import { InspectorPanel } from './components/InspectorPanel';
import { ProxyInfoModal } from './components/ProxyInfoModal';
import { StandaloneShareModal } from './components/StandaloneShareModal';
import { RecordingBar } from './components/RecordingBar';
import { RecordingsPanel } from './components/RecordingsPanel';
import { YouTubeDownloaderPanel } from './components/YouTubeDownloaderPanel';
import { useScreenRecorder } from './hooks/useScreenRecorder';
import { useYouTubeDownloader } from './hooks/useYouTubeDownloader';
import {
  getAllRecordings,
  saveRecording,
  updateRecordingTitle,
  deleteRecording,
} from './utils/recordingStorage';
import {
  getAllYouTubeDownloads,
  saveYouTubeDownload,
  updateYouTubeDownloadTitle,
  deleteYouTubeDownload,
} from './utils/youtubeStorage';
import {
  ProxyMode,
  ProxyInspectionData,
  HistoryItem,
  ScreenRecordingItem,
  YouTubeDownloadItem,
} from './types';

const INITIAL_FAVORITES: HistoryItem[] = [
  { id: '1', url: 'https://www.bing.com', title: 'Bing Search', timestamp: Date.now() },
  { id: '2', url: 'https://id.wikipedia.org', title: 'Wikipedia Indonesia', timestamp: Date.now() },
  { id: '3', url: 'https://news.ycombinator.com', title: 'Hacker News', timestamp: Date.now() },
];

export default function App() {
  const [currentUrl, setCurrentUrl] = useState<string>('https://www.bing.com');
  const [inputUrl, setInputUrl] = useState<string>('https://www.bing.com');
  const [activeMode, setActiveMode] = useState<ProxyMode>('browser');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [showInfoModal, setShowInfoModal] = useState<boolean>(false);
  const [showStandaloneModal, setShowStandaloneModal] = useState<boolean>(false);
  const [isInIframe, setIsInIframe] = useState<boolean>(false);
  const [showIframeBanner, setShowIframeBanner] = useState<boolean>(true);
  const [isTopBarHidden, setIsTopBarHidden] = useState<boolean>(false);

  // Detect whether running in iframe (like Google AI Studio preview) and purge stale non-proxy cookies
  useEffect(() => {
    try {
      setIsInIframe(window.self !== window.top);
    } catch {
      setIsInIframe(true);
    }
    try {
      if (document.cookie && document.cookie.length > 2048) {
        const cookies = document.cookie.split(';');
        for (const c of cookies) {
          const eqIdx = c.indexOf('=');
          const name = (eqIdx > -1 ? c.slice(0, eqIdx) : c).trim();
          if (
            !name ||
            name === '__proxy_last_origin' ||
            /^(__secure-|__host-|__proxy_)/i.test(name) ||
            /(aistudio|oauth|auth|iap|csrf)/i.test(name)
          ) {
            continue;
          }
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=None; Secure`;
        }
      }
    } catch {}
  }, []);

  // History stack for back/forward
  const [historyStack, setHistoryStack] = useState<string[]>(['https://www.bing.com']);
  const [historyIndex, setHistoryIndex] = useState<number>(0);

  // Favorites in localStorage
  const [favorites, setFavorites] = useState<HistoryItem[]>(() => {
    try {
      const saved = localStorage.getItem('proxy_favorites');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((f): f is HistoryItem => Boolean(f && typeof f.url === 'string' && f.url.trim()));
        }
      }
      return INITIAL_FAVORITES;
    } catch {
      return INITIAL_FAVORITES;
    }
  });

  // Inspection data cache
  const [inspectionData, setInspectionData] = useState<ProxyInspectionData | null>(null);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);

  // Screen recordings state (persisted in IndexedDB)
  const [recordings, setRecordings] = useState<ScreenRecordingItem[]>([]);
  const [isLoadingRecordings, setIsLoadingRecordings] = useState<boolean>(true);
  const [selectedRecordingId, setSelectedRecordingId] = useState<string | null>(null);

  // YouTube downloads state (persisted in IndexedDB)
  const [youtubeDownloads, setYoutubeDownloads] = useState<YouTubeDownloadItem[]>([]);
  const [isLoadingYouTube, setIsLoadingYouTube] = useState<boolean>(true);
  const [selectedYouTubeId, setSelectedYouTubeId] = useState<string | null>(null);

  // Frame ref
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Hydrate saved recordings from IndexedDB
  useEffect(() => {
    let mounted = true;
    getAllRecordings()
      .then((items) => {
        if (!mounted) return;
        setRecordings(items);
        if (items.length > 0) {
          setSelectedRecordingId(items[0].id);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setIsLoadingRecordings(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Hydrate saved YouTube downloads from IndexedDB
  useEffect(() => {
    let mounted = true;
    getAllYouTubeDownloads()
      .then((items) => {
        if (!mounted) return;
        setYoutubeDownloads(items);
        if (items.length > 0) {
          setSelectedYouTubeId(items[0].id);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setIsLoadingYouTube(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleRecordingComplete = useCallback(async (item: ScreenRecordingItem) => {
    await saveRecording(item);
    setRecordings((prev) => [item, ...prev]);
    setSelectedRecordingId(item.id);
    setActiveMode('recordings');
  }, []);

  const recorder = useScreenRecorder({
    onRecordingComplete: handleRecordingComplete,
    getSourceInfo: () => ({
      url: currentUrl,
      title: inspectionData?.title,
    }),
  });

  const handleYouTubeDownloadComplete = useCallback(async (item: YouTubeDownloadItem) => {
    await saveYouTubeDownload(item);
    setYoutubeDownloads((prev) => [item, ...prev]);
    setSelectedYouTubeId(item.id);
  }, []);

  const youtubeDownloader = useYouTubeDownloader({
    onDownloadComplete: handleYouTubeDownloadComplete,
  });

  const handleRenameRecording = useCallback(async (id: string, newTitle: string) => {
    await updateRecordingTitle(id, newTitle);
    setRecordings((prev) =>
      prev.map((r) => (r.id === id ? { ...r, title: newTitle } : r))
    );
  }, []);

  const handleDeleteRecording = useCallback(async (id: string) => {
    await deleteRecording(id);
    setRecordings((prev) => {
      const next = prev.filter((r) => r.id !== id);
      setSelectedRecordingId((curr) =>
        curr === id ? (next[0]?.id ?? null) : curr
      );
      return next;
    });
  }, []);

  const handleRenameYouTubeDownload = useCallback(async (id: string, newTitle: string) => {
    await updateYouTubeDownloadTitle(id, newTitle);
    setYoutubeDownloads((prev) =>
      prev.map((item) => (item.id === id ? { ...item, title: newTitle } : item))
    );
  }, []);

  const handleDeleteYouTubeDownload = useCallback(async (id: string) => {
    await deleteYouTubeDownload(id);
    setYoutubeDownloads((prev) => {
      const next = prev.filter((item) => item.id !== id);
      setSelectedYouTubeId((curr) =>
        curr === id ? (next[0]?.id ?? null) : curr
      );
      return next;
    });
  }, []);

  // Sync favorites with localStorage
  useEffect(() => {
    try {
      localStorage.setItem('proxy_favorites', JSON.stringify(favorites));
    } catch {}
  }, [favorites]);

  // Auto-clear loading state timeout after 8 seconds
  useEffect(() => {
    if (isLoading) {
      const timer = setTimeout(() => {
        setIsLoading(false);
      }, 8000);
      return () => clearTimeout(timer);
    }
  }, [isLoading]);

  // Navigate to a URL
  const navigateTo = useCallback((rawUrl: string, pushHistory = true) => {
    let cleanUrl = rawUrl.trim();
    if (!cleanUrl) return;

    // Check for self-referential / leaked relative URLs to avoid recursion loop
    try {
      if (
        cleanUrl.startsWith('/') ||
        cleanUrl.includes(window.location.host) ||
        (window.location.origin && cleanUrl.startsWith(window.location.origin))
      ) {
        const parsed = new URL(cleanUrl, window.location.origin);
        if (parsed.pathname === '/api/proxy' && parsed.searchParams.has('url')) {
          cleanUrl = parsed.searchParams.get('url')!;
        } else if (parsed.searchParams.has('q')) {
          cleanUrl = 'https://www.bing.com/search?q=' + encodeURIComponent(parsed.searchParams.get('q') || '');
        } else {
          console.warn('Prevented self-embedding proxy loop:', cleanUrl);
          setIsLoading(false);
          return;
        }
      }
    } catch {}

    // Smart URL formatting
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
      const trimmed = cleanUrl.trim();
      const commonSites: Record<string, string> = {
        duckduckgo: 'https://duckduckgo.com',
        'duckduck.go': 'https://duckduckgo.com',
        'duck.go': 'https://duckduckgo.com',
        'duck.com': 'https://duckduckgo.com',
        duckduck: 'https://duckduckgo.com',
        ddg: 'https://duckduckgo.com',
        tiktok: 'https://www.tiktok.com',
        youtube: 'https://www.youtube.com',
        google: 'https://www.google.com',
        bing: 'https://www.bing.com',
        wikipedia: 'https://id.wikipedia.org',
        'wikipedia.org': 'https://id.wikipedia.org',
        github: 'https://github.com',
        reddit: 'https://www.reddit.com',
        twitter: 'https://x.com',
        x: 'https://x.com',
        instagram: 'https://www.instagram.com',
        facebook: 'https://www.facebook.com',
        detik: 'https://www.detik.com',
        kompas: 'https://www.kompas.com',
      };

      const lower = trimmed.toLowerCase();
      if (commonSites[lower]) {
        cleanUrl = commonSites[lower];
      } else if (lower.startsWith('duckduck.go') || lower.startsWith('duckduckgo')) {
        cleanUrl = 'https://duckduckgo.com';
      } else if (
        trimmed.includes('.') &&
        !trimmed.includes(' ') &&
        !trimmed.endsWith('.') &&
        /\.[a-z]{2,}$/i.test(trimmed)
      ) {
        cleanUrl = 'https://' + trimmed;
      } else {
        // Search terms: route to Bing search (fast results without datacenter CAPTCHA)
        cleanUrl = 'https://www.bing.com/search?q=' + encodeURIComponent(trimmed);
      }
    } else {
      // Auto-correct typed protocol URLs like https://duckduck.go
      cleanUrl = cleanUrl.replace(/^https?:\/\/duckduck\.go(\/|$)/i, 'https://duckduckgo.com$1');
      cleanUrl = cleanUrl.replace(/^https?:\/\/duck\.go(\/|$)/i, 'https://duckduckgo.com$1');
    }

    setIsLoading(true);
    setCurrentUrl(cleanUrl);
    setInputUrl(cleanUrl);

    if (pushHistory) {
      setHistoryStack((prev) => {
        const next = prev.slice(0, historyIndex + 1);
        next.push(cleanUrl);
        return next;
      });
      setHistoryIndex((prev) => prev + 1);
    }

    // Auto-fetch inspection data in background
    fetchInspection(cleanUrl);
  }, [historyIndex]);

  // Fetch inspection data for current URL
  const fetchInspection = async (targetUrl: string) => {
    setIsInspecting(true);
    try {
      const res = await fetch(`/api/inspect?url=${encodeURIComponent(targetUrl)}`);
      const data = await res.json();
      if (data.success) {
        setInspectionData(data);
      } else {
        setInspectionData(null);
      }
    } catch {
      setInspectionData(null);
    } finally {
      setIsInspecting(false);
    }
  };

  // Initial load
  useEffect(() => {
    fetchInspection(currentUrl);
  }, []);

  // Listen to postMessage events from the proxied iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Only accept navigation/sync messages from our direct proxied iframe
      if (iframeRef.current?.contentWindow && event.source !== iframeRef.current.contentWindow) {
        return;
      }

      const data = event.data;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'PROXY_NAVIGATE' && data.url) {
        if (typeof data.url === 'string' && data.url !== currentUrl) {
          navigateTo(data.url, true);
        }
      } else if (data.type === 'PROXY_URL_SYNC' && data.url) {
        if (typeof data.url === 'string' && !data.url.includes(window.location.host)) {
          setInputUrl(data.url);
        }
      } else if (data.type === 'PROXY_PAGE_READY') {
        setIsLoading(false);
        if (data.url && typeof data.url === 'string') {
          // If the page announced its real URL and it's not our own host
          if (!data.url.includes(window.location.host)) {
            setInputUrl(data.url);
          }
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [navigateTo, currentUrl]);

  // Handle iframe load event
  const handleIframeLoad = () => {
    setIsLoading(false);
  };

  // Navigation controls
  const handleGoBack = () => {
    if (historyIndex > 0) {
      const newIndex = historyIndex - 1;
      setHistoryIndex(newIndex);
      const target = historyStack[newIndex];
      setCurrentUrl(target);
      setInputUrl(target);
      setIsLoading(true);
      fetchInspection(target);
    }
  };

  const handleGoForward = () => {
    if (historyIndex < historyStack.length - 1) {
      const newIndex = historyIndex + 1;
      setHistoryIndex(newIndex);
      const target = historyStack[newIndex];
      setCurrentUrl(target);
      setInputUrl(target);
      setIsLoading(true);
      fetchInspection(target);
    }
  };

  const handleReload = () => {
    setIsLoading(true);
    if (iframeRef.current) {
      iframeRef.current.src = getProxySrc();
    }
    fetchInspection(currentUrl);
  };

  // Add / remove favorites
  const isFavorited = Boolean(
    currentUrl && favorites?.some((f) => f && typeof f.url === 'string' && f.url.toLowerCase() === currentUrl.toLowerCase())
  );

  const handleAddFavorite = () => {
    if (!currentUrl || isFavorited) return;
    const newFav: HistoryItem = {
      id: Date.now().toString(),
      url: currentUrl,
      title: inspectionData?.title || currentUrl.replace(/^https?:\/\//, ''),
      timestamp: Date.now(),
    };
    setFavorites([newFav, ...favorites]);
  };

  const handleRemoveFavorite = (id: string) => {
    setFavorites(favorites.filter((f) => f.id !== id));
  };

  // Build the proxied URL for the iframe
  const getProxySrc = () => {
    if (!currentUrl) return 'about:blank';
    const proxyMode = activeMode === 'reader' ? 'reader' : 'browser';
    return `/api/proxy?url=${encodeURIComponent(currentUrl)}&mode=${proxyMode}`;
  };

  return (
    <div id="web-proxy-app" className="flex flex-col h-screen w-screen bg-slate-950 text-slate-100 overflow-hidden font-sans select-none">
      {/* Standalone Banner when opened inside Google AI Studio Frame */}
      {!isTopBarHidden && isInIframe && showIframeBanner && (
        <div className="bg-linear-to-r from-emerald-950 via-slate-900 to-teal-950 border-b border-emerald-800/80 px-3 py-1.5 flex items-center justify-between text-xs text-slate-200 shrink-0">
          <div className="flex items-center gap-2 truncate">
            <span className="flex h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            <span className="font-semibold text-emerald-300 shrink-0">Buka Mandiri:</span>
            <span className="text-slate-300 truncate text-2xs sm:text-xs">
              Aplikasi ini sedang dibuka di dalam Google AI Studio. Klik untuk membukanya terpisah di tab browser sendiri.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.open(window.location.origin, '_blank')}
              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white font-medium rounded-md text-xs flex items-center gap-1 transition-colors cursor-pointer shadow-xs"
            >
              <span>Buka Web Sendiri</span>
              <ExternalLink className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setShowStandaloneModal(true)}
              className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md text-xs transition-colors cursor-pointer hidden md:inline-flex"
            >
              Info Link
            </button>
            <button
              type="button"
              onClick={() => setShowIframeBanner(false)}
              className="text-slate-400 hover:text-white p-1 rounded"
              title="Tutup banner"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Top Browser Navigation Bar */}
      {!isTopBarHidden && (
        <BrowserBar
          inputUrl={inputUrl}
          setInputUrl={setInputUrl}
          currentUrl={currentUrl}
          isLoading={isLoading}
          canGoBack={historyIndex > 0}
          canGoForward={historyIndex < historyStack.length - 1}
          activeMode={activeMode}
          setActiveMode={(mode) => {
            setActiveMode(mode);
            if (mode === 'inspect') {
              fetchInspection(currentUrl);
            }
          }}
          onNavigate={(url) => navigateTo(url, true)}
          onReload={handleReload}
          onGoBack={handleGoBack}
          onGoForward={handleGoForward}
          onToggleInfo={() => setShowInfoModal(true)}
          onOpenStandaloneModal={() => setShowStandaloneModal(true)}
          isRecording={recorder.isRecording}
          recordingElapsedSec={recorder.elapsedSec}
          includeMic={recorder.includeMic}
          onToggleIncludeMic={() => recorder.setIncludeMic((prev) => !prev)}
          onStartRecording={() => recorder.startRecording()}
          onStopRecording={recorder.stopRecording}
          recordingsCount={recordings.length}
          youtubeCount={youtubeDownloads.length}
          onHideTopBar={() => setIsTopBarHidden(true)}
        />
      )}

      {/* Live Screen Recording Status / Error Bar */}
      <RecordingBar
        isRecording={recorder.isRecording}
        isPaused={recorder.isPaused}
        isSaving={recorder.isSaving}
        elapsedSec={recorder.elapsedSec}
        hasScreenAudio={recorder.hasScreenAudio}
        hasMicAudio={recorder.hasMicAudio}
        audioLevel={recorder.audioLevel}
        error={recorder.error}
        standaloneUrl={typeof window !== 'undefined' ? window.location.origin : ''}
        onPause={recorder.pauseRecording}
        onResume={recorder.resumeRecording}
        onStop={recorder.stopRecording}
        onCancel={recorder.cancelRecording}
        onDismissError={recorder.clearError}
      />

      {/* Bookmarks & Shortcuts Bar */}
      {!isTopBarHidden && (
        <BookmarksBar
          onSelectUrl={(url) => {
            if (activeMode === 'recordings' || activeMode === 'inspect' || activeMode === 'youtube') {
              setActiveMode('browser');
            }
            navigateTo(url, true);
          }}
          favorites={favorites}
          onAddFavorite={handleAddFavorite}
          onRemoveFavorite={handleRemoveFavorite}
          currentUrl={currentUrl}
          isFavorited={isFavorited}
        />
      )}

      {/* Loading Progress Bar */}
      {(!isTopBarHidden || isLoading) && (
        <div className="h-0.5 w-full bg-slate-900 overflow-hidden relative shrink-0">
          {isLoading && (
            <div className="h-full bg-linear-to-r from-emerald-500 via-teal-400 to-cyan-400 w-1/3 animate-[loading_1.2s_ease-in-out_infinite]" />
          )}
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 relative flex flex-col overflow-hidden bg-slate-900/40">
        {isTopBarHidden && (
          <button
            id="show-topbar-btn"
            type="button"
            onClick={() => setIsTopBarHidden(false)}
            className="absolute top-0 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1 rounded-b-xl bg-slate-900/85 hover:bg-slate-900 border border-t-0 border-slate-700/90 text-slate-100 text-xs font-medium flex items-center gap-1.5 shadow-lg backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            title="Munculkan kembali bar alamat dan menu atas"
            aria-label="Munculkan kembali bar atas"
          >
            <ChevronDown className="w-3.5 h-3.5 text-emerald-400" />
            <span>Munculkan Bar</span>
          </button>
        )}
        {activeMode === 'inspect' ? (
          <InspectorPanel
            inspectionData={inspectionData}
            isLoading={isInspecting}
            onOpenInBrowser={() => setActiveMode('browser')}
          />
        ) : activeMode === 'recordings' ? (
          <RecordingsPanel
            recordings={recordings}
            isLoading={isLoadingRecordings}
            selectedId={selectedRecordingId}
            onSelect={setSelectedRecordingId}
            onRename={handleRenameRecording}
            onDelete={handleDeleteRecording}
            onStartNewRecording={() => recorder.startRecording()}
            isRecording={recorder.isRecording}
            onBackToBrowser={() => setActiveMode('browser')}
            onOpenSourceUrl={(url) => {
              setActiveMode('browser');
              navigateTo(url, true);
            }}
          />
        ) : activeMode === 'youtube' ? (
          <YouTubeDownloaderPanel
            downloads={youtubeDownloads}
            isLoadingLibrary={isLoadingYouTube}
            selectedId={selectedYouTubeId}
            onSelect={setSelectedYouTubeId}
            onRename={handleRenameYouTubeDownload}
            onDelete={handleDeleteYouTubeDownload}
            onBackToBrowser={() => setActiveMode('browser')}
            onOpenInProxy={(url) => {
              setActiveMode('browser');
              navigateTo(url, true);
            }}
            onCaptureVideo={(info) =>
              recorder.startRecording(undefined, {
                title: info.title ? `${info.title} (${info.author})` : undefined,
                sourceUrl: info.sourceUrl,
              })
            }
            onStopRecording={recorder.stopRecording}
            isRecording={recorder.isRecording}
            currentBrowserUrl={currentUrl}
            phase={youtubeDownloader.phase}
            isBusy={youtubeDownloader.isBusy}
            videoInfo={youtubeDownloader.videoInfo}
            errorMsg={youtubeDownloader.errorMsg}
            downloadedBytes={youtubeDownloader.downloadedBytes}
            totalBytes={youtubeDownloader.totalBytes}
            progressPercent={youtubeDownloader.progressPercent}
            activeFormatLabel={youtubeDownloader.activeFormatLabel}
            onAnalyzeUrl={youtubeDownloader.analyzeUrl}
            onStartDownload={youtubeDownloader.startDownload}
            onCancelTask={youtubeDownloader.cancelActiveTask}
            onClearError={youtubeDownloader.clearError}
          />
        ) : (
          <div className="relative flex-1 w-full h-full flex flex-col">
            {/* Proxied Target Web Frame - Clean Full View */}
            {currentUrl ? (
              <iframe
                id="proxied-web-frame"
                ref={iframeRef}
                key={activeMode === 'reader' ? 'reader' : 'browser'}
                src={getProxySrc()}
                onLoad={handleIframeLoad}
                title="Proxied Content"
                className="w-full h-full flex-1 border-0 bg-white"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen; gamepad; xr-spatial-tracking; microphone; camera; midi; cross-origin-isolated"
              />
            ) : (
              /* Empty state / Welcome screen */
              <div id="proxy-welcome" className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-300">
                <div className="w-16 h-16 rounded-2xl bg-emerald-950/60 border border-emerald-800/60 flex items-center justify-center text-emerald-400 mb-4 shadow-lg">
                  <Globe className="w-8 h-8" />
                </div>
                <h1 className="text-2xl font-bold text-white tracking-tight mb-2">
                  Web Proxy & VPN Browser
                </h1>
                <p className="text-sm text-slate-400 max-w-md mb-6">
                  Tempelkan (copas) tautan website apa pun di kolom atas untuk membukanya secara instan melalui server proxy berkecepatan tinggi.
                </p>

                {/* Standalone Button in Welcome Area */}
                <div className="flex flex-col sm:flex-row items-center gap-2.5 mb-6">
                  <button
                    type="button"
                    onClick={() => window.open(window.location.origin, '_blank')}
                    className="px-4 py-2.5 rounded-xl bg-linear-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-medium text-xs sm:text-sm flex items-center gap-2 shadow-lg shadow-emerald-950/40 transition-all cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Buka Web Sendiri di Tab Baru (Terpisah dari AI Studio)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowStandaloneModal(true)}
                    className="px-3.5 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-slate-200 text-xs sm:text-sm flex items-center gap-2 transition-all cursor-pointer"
                  >
                    <Share2 className="w-4 h-4 text-emerald-400" />
                    <span>Salin & Bagikan Link Web</span>
                  </button>
                </div>

                <div className="flex flex-wrap justify-center gap-2 max-w-lg">
                  {['https://duckduckgo.com', 'https://id.wikipedia.org', 'https://news.ycombinator.com', 'https://dev.to'].map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => navigateTo(u)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>{u.replace(/^https?:\/\//, '')}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Info & Help Guide Modal */}
      <ProxyInfoModal
        isOpen={showInfoModal}
        onClose={() => setShowInfoModal(false)}
      />

      {/* Standalone Share & Separate Tab Modal */}
      <StandaloneShareModal
        isOpen={showStandaloneModal}
        onClose={() => setShowStandaloneModal(false)}
        directUrl={typeof window !== 'undefined' ? window.location.origin : ''}
      />
    </div>
  );
}
