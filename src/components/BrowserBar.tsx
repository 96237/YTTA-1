import React, { useState } from 'react';
import { 
  ArrowLeft, 
  ArrowRight, 
  RotateCw, 
  Globe, 
  ShieldCheck, 
  Search, 
  ExternalLink, 
  ClipboardPaste, 
  X, 
  SlidersHorizontal, 
  BookOpen, 
  Info,
  Copy,
  Check,
  Video,
  Square,
  Film,
  Mic,
  MicOff,
  ChevronUp,
  Download
} from 'lucide-react';
import { ProxyMode } from '../types';
import { formatDuration } from '../utils/recordingStorage';

interface BrowserBarProps {
  inputUrl: string;
  setInputUrl: (url: string) => void;
  currentUrl: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  activeMode: ProxyMode;
  setActiveMode: (mode: ProxyMode) => void;
  onNavigate: (url: string) => void;
  onReload: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onToggleInfo: () => void;
  onOpenStandaloneModal?: () => void;
  isRecording: boolean;
  recordingElapsedSec: number;
  includeMic: boolean;
  onToggleIncludeMic: () => void;
  onStartRecording: () => void;
  onStopRecording: () => void;
  recordingsCount: number;
  youtubeCount: number;
  onHideTopBar?: () => void;
}

export const BrowserBar: React.FC<BrowserBarProps> = ({
  inputUrl,
  setInputUrl,
  currentUrl,
  isLoading,
  canGoBack,
  canGoForward,
  activeMode,
  setActiveMode,
  onNavigate,
  onReload,
  onGoBack,
  onGoForward,
  onToggleInfo,
  onOpenStandaloneModal,
  isRecording,
  recordingElapsedSec,
  includeMic,
  onToggleIncludeMic,
  onStartRecording,
  onStopRecording,
  recordingsCount,
  youtubeCount,
  onHideTopBar,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputUrl.trim()) return;
    onNavigate(inputUrl.trim());
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setInputUrl(text);
        onNavigate(text);
        return;
      }
    } catch {}
    // Safe focus fallback: never use prompt() which blocks/freezes Google AI Studio
    const inputEl = document.getElementById('proxy-url-input') as HTMLInputElement;
    if (inputEl) {
      inputEl.focus();
      inputEl.select();
    }
  };

  const openInNewTab = () => {
    if (!currentUrl) return;
    const proxyUrl = `/api/proxy?url=${encodeURIComponent(currentUrl)}&mode=${activeMode}&standalone=1`;
    const link = document.createElement('a');
    link.href = proxyUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
  };

  return (
    <div id="proxy-browser-bar" className="w-full bg-slate-900 border-b border-slate-800 px-3 py-2 flex flex-wrap items-center gap-2">
      {/* Navigation Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <div className="flex items-center gap-1">
          <button
            id="nav-back-btn"
            type="button"
            onClick={onGoBack}
            disabled={!canGoBack}
            className={`p-2 rounded-lg text-slate-300 transition-colors ${
              canGoBack ? 'hover:bg-slate-800 hover:text-white cursor-pointer' : 'opacity-40 cursor-not-allowed'
            }`}
            title="Kembali"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            id="nav-forward-btn"
            type="button"
            onClick={onGoForward}
            disabled={!canGoForward}
            className={`p-2 rounded-lg text-slate-300 transition-colors ${
              canGoForward ? 'hover:bg-slate-800 hover:text-white cursor-pointer' : 'opacity-40 cursor-not-allowed'
            }`}
            title="Maju"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            id="nav-reload-btn"
            type="button"
            onClick={onReload}
            className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
            title="Muat Ulang (Refresh)"
          >
            <RotateCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-emerald-400' : ''}`} />
          </button>
        </div>

        {/* Brand / Proxy Badge */}
        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-950/60 border border-emerald-800/60 text-emerald-400 rounded-md text-xs font-medium whitespace-nowrap shrink-0">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Proxy Aktif</span>
        </div>
      </div>

      {/* URL Address Bar Form */}
      <form onSubmit={handleSubmit} className="flex-1 min-w-full sm:min-w-[540px] flex items-center gap-1.5">
        <div className="relative flex-1 flex items-center bg-slate-950/80 border border-slate-700/80 hover:border-slate-600 focus-within:border-emerald-500 rounded-lg transition-colors px-3 py-1.5 min-w-0">
          <Globe className="w-4 h-4 text-slate-400 mr-2 shrink-0" />
          <input
            id="proxy-url-input"
            type="text"
            value={inputUrl}
            onChange={(e) => setInputUrl(e.target.value)}
            placeholder="Ketik atau copas link web (misal: wikipedia.org, detik.com, bbc.com)..."
            className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none min-w-0"
          />
          {inputUrl && (
            <button
              type="button"
              onClick={() => setInputUrl('')}
              className="p-1 text-slate-400 hover:text-slate-200 shrink-0"
              title="Hapus"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            id="paste-link-btn"
            type="button"
            onClick={handlePaste}
            className="ml-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-2 py-1 rounded flex items-center gap-1 transition-colors shrink-0 cursor-pointer whitespace-nowrap"
            title="Tempel link dari clipboard"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Copas Link</span>
          </button>
        </div>

        <button
          id="proxy-go-btn"
          type="submit"
          disabled={isLoading || !inputUrl.trim()}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-600 text-white font-medium text-xs sm:text-sm px-4 py-2 rounded-lg flex items-center gap-1.5 transition-all shadow-sm shrink-0 cursor-pointer whitespace-nowrap"
        >
          <Search className="w-3.5 h-3.5" />
          <span>Buka</span>
        </button>
      </form>

      {/* Mode, Screen Recording & Tools */}
      <div className="flex items-center gap-1.5 self-end xl:self-auto shrink-0 flex-wrap justify-end">
        {/* Mode Switcher */}
        <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => setActiveMode('browser')}
            className={`px-2.5 py-1 text-xs rounded-md font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'browser'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Tampilan Web Lengkap"
          >
            Web
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('reader')}
            className={`px-2.5 py-1 text-xs rounded-md font-medium flex items-center gap-1 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'reader'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Tampilan Bersih Bebas Iklan"
          >
            <BookOpen className="w-3 h-3" />
            <span className="hidden lg:inline">Reader</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('inspect')}
            className={`px-2.5 py-1 text-xs rounded-md font-medium flex items-center gap-1 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'inspect'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Inspeksi Header & Latensi"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span className="hidden lg:inline">Inspeksi</span>
          </button>
          <button
            id="mode-recordings-btn"
            type="button"
            onClick={() => setActiveMode('recordings')}
            className={`px-2.5 py-1 text-xs rounded-md font-medium flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'recordings'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Lihat Hasil Rekam Layar"
          >
            <Film className="w-3 h-3 text-emerald-400" />
            <span>Hasil Rekam</span>
            {recordingsCount > 0 && (
              <span className="font-mono tabular-nums text-emerald-400">
                ({recordingsCount})
              </span>
            )}
          </button>
          <button
            id="mode-youtube-btn"
            type="button"
            onClick={() => setActiveMode('youtube')}
            className={`px-2.5 py-1 text-xs rounded-md font-medium flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'youtube'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="YouTube Downloader"
          >
            <Download className="w-3 h-3 text-rose-400" />
            <span>YouTube</span>
            {youtubeCount > 0 && (
              <span className="font-mono tabular-nums text-emerald-400">
                ({youtubeCount})
              </span>
            )}
          </button>
        </div>

        {/* Screen Recorder Controls */}
        <div className="flex items-center gap-1 shrink-0">
          {!isRecording && (
            <button
              id="toggle-mic-btn"
              type="button"
              onClick={onToggleIncludeMic}
              className={`p-1.5 rounded-lg border text-xs transition-colors cursor-pointer shrink-0 ${
                includeMic
                  ? 'bg-sky-950/70 border-sky-600/70 text-sky-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
              title={
                includeMic
                  ? 'Mikrofon aktif (Suara Layar + Mic akan direkam)'
                  : 'Hanya rekam suara layar (klik untuk tambah mikrofon)'
              }
            >
              {includeMic ? (
                <Mic className="w-3.5 h-3.5" />
              ) : (
                <MicOff className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          {isRecording ? (
            <button
              id="stop-record-btn"
              type="button"
              onClick={onStopRecording}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
              title="Hentikan & Simpan Rekam Layar"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop</span>
              <span className="font-mono tabular-nums">
                {formatDuration(recordingElapsedSec)}
              </span>
            </button>
          ) : (
            <button
              id="start-record-btn"
              type="button"
              onClick={onStartRecording}
              className="px-3 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-600 border border-rose-700/70 hover:border-rose-500 text-rose-200 hover:text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Rekam Layar beserta Suara Layar"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Rekam Layar</span>
            </button>
          )}
        </div>

        {/* Copy Link & Standalone Web Buttons */}
        <div className="h-4 w-px bg-slate-800 mx-0.5 hidden sm:block" />

        <button
          id="copy-direct-link-btn"
          type="button"
          onClick={() => {
            try {
              navigator.clipboard.writeText(window.location.origin);
              setCopiedLink(true);
              setTimeout(() => setCopiedLink(false), 2000);
            } catch {}
          }}
          className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
            copiedLink
              ? 'border-emerald-500 bg-emerald-950/80 text-emerald-300'
              : 'border-emerald-600/60 bg-emerald-950/30 hover:bg-emerald-900/50 hover:border-emerald-400 text-emerald-300'
          }`}
          title="Salin tautan web mandiri ini"
        >
          {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-emerald-400" />}
          <span>{copiedLink ? 'Tersalin' : 'Copy Link'}</span>
        </button>

        <button
          id="open-standalone-app-btn"
          type="button"
          onClick={onOpenStandaloneModal || (() => window.open(window.location.origin, '_blank'))}
          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5 transition-all shadow-xs cursor-pointer whitespace-nowrap shrink-0"
          title="Buka sebagai website sendiri di tab browser terpisah dari Google AI Studio"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Web Sendiri</span>
        </button>

        {currentUrl && (
          <button
            id="proxy-popout-btn"
            type="button"
            onClick={openInNewTab}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
            title="Buka Halaman Web di Tab Baru"
          >
            <ExternalLink className="w-4 h-4" />
          </button>
        )}

        <button
          id="proxy-info-btn"
          type="button"
          onClick={onToggleInfo}
          className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
          title="Info Proxy & Bantuan"
        >
          <Info className="w-4 h-4" />
        </button>

        {onHideTopBar && (
          <button
            id="hide-topbar-btn"
            type="button"
            onClick={onHideTopBar}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            title="Sembunyikan bar atas agar tampilan web lebih luas"
            aria-label="Sembunyikan bar atas"
          >
            <ChevronUp className="w-3.5 h-3.5" />
            <span>Sembunyikan</span>
          </button>
        )}
      </div>
    </div>
  );
};
