import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Video,
  Download,
  Trash2,
  Volume2,
  VolumeX,
  Search,
  Play,
  Edit2,
  Check,
  X,
  Globe,
  Mic,
  ArrowLeft,
  Film,
} from 'lucide-react';
import { ScreenRecordingItem } from '../types';
import {
  formatDuration,
  formatFileSize,
  getFileExtensionFromMime,
} from '../utils/recordingStorage';

interface RecordingsPanelProps {
  recordings: ScreenRecordingItem[];
  isLoading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRename: (id: string, newTitle: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onStartNewRecording: () => void;
  isRecording: boolean;
  onBackToBrowser: () => void;
  onOpenSourceUrl: (url: string) => void;
}

type AudioFilter = 'all' | 'with-audio' | 'no-audio';

export const RecordingsPanel: React.FC<RecordingsPanelProps> = ({
  recordings,
  isLoading,
  selectedId,
  onSelect,
  onRename,
  onDelete,
  onStartNewRecording,
  isRecording,
  onBackToBrowser,
  onOpenSourceUrl,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [audioFilter, setAudioFilter] = useState<AudioFilter>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  const filteredRecordings = useMemo(() => {
    return recordings.filter((rec) => {
      const hasAnyAudio = rec.hasScreenAudio || rec.hasMicAudio;
      if (audioFilter === 'with-audio' && !hasAnyAudio) return false;
      if (audioFilter === 'no-audio' && hasAnyAudio) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = rec.title.toLowerCase().includes(q);
        const matchUrl = rec.sourceUrl.toLowerCase().includes(q);
        if (!matchTitle && !matchUrl) return false;
      }
      return true;
    });
  }, [recordings, searchQuery, audioFilter]);

  const selectedRecording = useMemo(() => {
    if (recordings.length === 0) return null;
    const found = recordings.find((r) => r.id === selectedId);
    return found || filteredRecordings[0] || recordings[0];
  }, [recordings, filteredRecordings, selectedId]);

  const totalSizeBytes = useMemo(
    () => recordings.reduce((acc, r) => acc + (r.sizeBytes || 0), 0),
    [recordings]
  );

  // Create and revoke object URL for the selected recording's Blob
  useEffect(() => {
    if (!selectedRecording?.blob) {
      setActiveVideoUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(selectedRecording.blob);
    setActiveVideoUrl(objectUrl);
    setConfirmDeleteId(null);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedRecording?.id, selectedRecording?.blob]);

  // Fix Chromium WebM Infinity duration so the seek bar works properly
  const handleLoadedMetadata = () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.duration === Infinity) {
      videoEl.currentTime = 1e101;
      const resetTime = () => {
        videoEl.removeEventListener('timeupdate', resetTime);
        videoEl.currentTime = 0;
      };
      videoEl.addEventListener('timeupdate', resetTime);
    }
  };

  const handleDownload = (rec: ScreenRecordingItem) => {
    const url = URL.createObjectURL(rec.blob);
    const ext = getFileExtensionFromMime(rec.mimeType);
    const safeName = (rec.title || 'rekaman-layar')
      .replace(/[^a-zA-Z0-9-_ ]/g, '')
      .trim()
      .replace(/\s+/g, '-');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName || 'rekaman-layar'}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleStartRename = (rec: ScreenRecordingItem) => {
    setEditingId(rec.id);
    setEditTitle(rec.title);
  };

  const handleSaveRename = async () => {
    if (!editingId) return;
    const trimmed = editTitle.trim();
    if (trimmed) {
      await onRename(editingId, trimmed);
    }
    setEditingId(null);
  };

  if (isLoading) {
    return (
      <div
        id="recordings-loading"
        className="flex-1 overflow-y-auto p-6 bg-slate-950 text-slate-200"
      >
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="h-8 w-56 bg-slate-900 rounded-lg animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 aspect-video bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
            <div className="lg:col-span-4 space-y-3">
              <div className="h-20 bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
              <div className="h-20 bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
              <div className="h-20 bg-slate-900 rounded-xl border border-slate-800 animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      id="proxy-recordings-panel"
      className="flex-1 overflow-y-auto p-4 md:p-6 bg-slate-950 text-slate-200 select-text"
    >
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Workspace Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              Hasil Rekam Layar
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1 font-mono tabular-nums">
              <span>{recordings.length} rekaman tersimpan</span>
              <span aria-hidden="true">·</span>
              <span>Total {formatFileSize(totalSizeBytes)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">Tersimpan lokal di browser</span>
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

            <button
              id="recordings-new-btn"
              type="button"
              onClick={onStartNewRecording}
              disabled={isRecording}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Video className="w-3.5 h-3.5" />
              <span>{isRecording ? 'Sedang Merekam' : 'Rekam Layar Baru'}</span>
            </button>
          </div>
        </div>

        {/* Empty State */}
        {recordings.length === 0 ? (
          <div
            id="recordings-empty"
            className="bg-slate-900 border border-slate-800 rounded-xl p-8 md:p-12 text-center max-w-2xl mx-auto my-8"
          >
            <div className="w-14 h-14 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center text-emerald-400 mx-auto mb-4">
              <Film className="w-7 h-7" />
            </div>
            <h3 className="text-lg font-semibold text-white mb-2">
              Belum ada hasil rekam layar
            </h3>
            <p className="text-sm text-slate-400 max-w-md mx-auto mb-6 leading-relaxed">
              Rekam aktivitas layar beserta suara dari layarnya. Semua hasil rekaman akan otomatis muncul di sini untuk diputar ulang atau diunduh kapan saja.
            </p>

            <div className="text-left bg-slate-950 border border-slate-800 rounded-lg p-4 mb-6 text-xs text-slate-300 space-y-2">
              <p className="font-medium text-white">
                Cara agar suara layar ikut terekam:
              </p>
              <p className="text-slate-400">
                1. Klik tombol <strong className="text-slate-200">Mulai Rekam Layar</strong> di bawah atau di bilah atas.
              </p>
              <p className="text-slate-400">
                2. Saat jendela browser muncul, pilih <strong className="text-slate-200">Tab Chrome</strong> atau <strong className="text-slate-200">Seluruh Layar</strong>, lalu pastikan opsi <strong className="text-emerald-300">Bagikan audio sistem / tab</strong> aktif.
              </p>
            </div>

            <button
              type="button"
              onClick={onStartNewRecording}
              disabled={isRecording}
              className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Video className="w-4 h-4" />
              <span>Mulai Rekam Layar</span>
            </button>
          </div>
        ) : (
          /* Populated State: Player Stage + Recordings Library */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Main Video Player Stage */}
            <div className="lg:col-span-7 xl:col-span-8 bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
              {selectedRecording && activeVideoUrl ? (
                <div>
                  <div className="bg-black aspect-video w-full flex items-center justify-center border-b border-slate-800">
                    <video
                      key={selectedRecording.id}
                      ref={videoRef}
                      src={activeVideoUrl}
                      controls
                      playsInline
                      onLoadedMetadata={handleLoadedMetadata}
                      className="w-full h-full max-h-[62vh] object-contain"
                    />
                  </div>

                  <div className="p-4 md:p-5 space-y-4">
                    {/* Title + Inline Rename */}
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        {editingId === selectedRecording.id ? (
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
                              placeholder="Judul rekaman..."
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
                              {selectedRecording.title}
                            </h3>
                            <button
                              type="button"
                              onClick={() => handleStartRename(selectedRecording)}
                              className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-md transition-colors cursor-pointer shrink-0"
                              title="Ubah judul rekaman"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {/* Clean unboxed metadata row */}
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1.5">
                          <span className="font-mono tabular-nums text-slate-300">
                            {formatDuration(selectedRecording.durationSec)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatFileSize(selectedRecording.sizeBytes)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 ${
                              selectedRecording.hasScreenAudio
                                ? 'text-emerald-400'
                                : selectedRecording.hasMicAudio
                                ? 'text-sky-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {selectedRecording.hasScreenAudio ||
                            selectedRecording.hasMicAudio ? (
                              <Volume2 className="w-3.5 h-3.5" />
                            ) : (
                              <VolumeX className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {selectedRecording.hasScreenAudio &&
                              selectedRecording.hasMicAudio
                                ? 'Suara Layar + Mic'
                                : selectedRecording.hasScreenAudio
                                ? 'Suara Layar Aktif'
                                : selectedRecording.hasMicAudio
                                ? 'Suara Mikrofon'
                                : 'Tanpa Audio'}
                            </span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {new Date(selectedRecording.createdAt).toLocaleString(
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
                    </div>

                    {/* Player Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          id="download-recording-btn"
                          type="button"
                          onClick={() => handleDownload(selectedRecording)}
                          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            Unduh (.
                            {getFileExtensionFromMime(selectedRecording.mimeType)})
                          </span>
                        </button>

                        {selectedRecording.sourceUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenSourceUrl(selectedRecording.sourceUrl)
                            }
                            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            title={selectedRecording.sourceUrl}
                          >
                            <Globe className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Buka Situs Asal</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {confirmDeleteId === selectedRecording.id ? (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await onDelete(selectedRecording.id);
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
                            id="delete-recording-btn"
                            type="button"
                            onClick={() =>
                              setConfirmDeleteId(selectedRecording.id)
                            }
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
                  Pilih salah satu video rekaman di sebelah kanan untuk diputar.
                </div>
              )}
            </div>

            {/* Right Column: Filter + Saved Recordings List */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-3">
              {/* Search + Segmented Filter */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari judul atau URL..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800/80">
                  {(
                    [
                      { id: 'all', label: 'Semua' },
                      { id: 'with-audio', label: 'Ada Suara' },
                      { id: 'no-audio', label: 'Tanpa Suara' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setAudioFilter(tab.id)}
                      className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        audioFilter === tab.id
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Recordings Items List */}
              <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-0.5">
                {filteredRecordings.length === 0 ? (
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 text-center text-xs text-slate-400">
                    Tidak ada rekaman yang cocok dengan filter pencarian.
                  </div>
                ) : (
                  filteredRecordings.map((rec) => {
                    const isSelected = selectedRecording?.id === rec.id;
                    return (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => onSelect(rec.id)}
                        className={`w-full text-left p-2.5 rounded-xl border transition-colors flex items-center gap-3 cursor-pointer ${
                          isSelected
                            ? 'bg-slate-900 border-emerald-500/80'
                            : 'bg-slate-900/60 border-slate-800 hover:bg-slate-900 hover:border-slate-700'
                        }`}
                      >
                        {/* Thumbnail */}
                        <div className="w-28 aspect-video rounded-lg bg-slate-950 border border-slate-800 overflow-hidden relative shrink-0 flex items-center justify-center">
                          {rec.thumbnailDataUrl ? (
                            <img
                              src={rec.thumbnailDataUrl}
                              alt={rec.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Film className="w-5 h-5 text-slate-600" />
                          )}
                          <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 hover:opacity-100 transition-opacity">
                            <Play className="w-5 h-5 text-white fill-white" />
                          </div>
                        </div>

                        {/* Metadata */}
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {rec.title}
                          </div>
                          <div className="flex items-center gap-1.5 text-2xs text-slate-400 mt-1 font-mono tabular-nums">
                            <span>{formatDuration(rec.durationSec)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatFileSize(rec.sizeBytes)}</span>
                          </div>
                          <div className="flex items-center gap-1.5 text-2xs mt-1">
                            {rec.hasScreenAudio ? (
                              <span className="text-emerald-400 inline-flex items-center gap-1">
                                <Volume2 className="w-3 h-3" />
                                <span>Suara Layar</span>
                              </span>
                            ) : rec.hasMicAudio ? (
                              <span className="text-sky-400 inline-flex items-center gap-1">
                                <Mic className="w-3 h-3" />
                                <span>Mikrofon</span>
                              </span>
                            ) : (
                              <span className="text-slate-500 inline-flex items-center gap-1">
                                <VolumeX className="w-3 h-3" />
                                <span>Tanpa Suara</span>
                              </span>
                            )}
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
