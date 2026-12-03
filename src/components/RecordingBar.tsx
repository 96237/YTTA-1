import React from 'react';
import {
  Pause,
  Play,
  Square,
  Volume2,
  VolumeX,
  X,
  AlertCircle,
  ExternalLink,
  Loader2,
  Trash2,
} from 'lucide-react';
import { ScreenRecorderError } from '../types';
import { formatDuration } from '../utils/recordingStorage';

interface RecordingBarProps {
  isRecording: boolean;
  isPaused: boolean;
  isSaving: boolean;
  elapsedSec: number;
  hasScreenAudio: boolean;
  hasMicAudio: boolean;
  audioLevel: number;
  error: ScreenRecorderError | null;
  standaloneUrl: string;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onCancel: () => void;
  onDismissError: () => void;
}

export const RecordingBar: React.FC<RecordingBarProps> = ({
  isRecording,
  isPaused,
  isSaving,
  elapsedSec,
  hasScreenAudio,
  hasMicAudio,
  audioLevel,
  error,
  standaloneUrl,
  onPause,
  onResume,
  onStop,
  onCancel,
  onDismissError,
}) => {
  if (!isRecording && !isSaving && !error) {
    return null;
  }

  if (isSaving) {
    return (
      <div
        id="recording-saving-bar"
        className="w-full bg-slate-900 border-b border-emerald-700/60 px-4 py-2 flex items-center justify-between gap-3 text-xs text-slate-200 shrink-0"
      >
        <div className="flex items-center gap-2.5">
          <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
          <span className="font-medium text-emerald-300">
            Menyimpan hasil rekam layar ke bagian Hasil Rekam Layar...
          </span>
        </div>
      </div>
    );
  }

  if (error && !isRecording) {
    const isCancel = error.kind === 'cancelled';
    const isPolicy = error.kind === 'permissions-policy';

    return (
      <div
        id="recording-error-bar"
        className={`w-full border-b px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 ${
          isCancel
            ? 'bg-slate-900 border-slate-800 text-slate-300'
            : 'bg-amber-950/50 border-amber-800/70 text-amber-200'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <AlertCircle
            className={`w-4 h-4 shrink-0 ${
              isCancel ? 'text-slate-400' : 'text-amber-400'
            }`}
          />
          <span className="truncate sm:whitespace-normal">{error.message}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isPolicy && standaloneUrl && (
            <a
              href={standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Buka di Tab Sendiri</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={onDismissError}
            className="p-1 text-slate-400 hover:text-white rounded transition-colors cursor-pointer"
            title="Tutup pesan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  const anyAudio = hasScreenAudio || hasMicAudio;
  const audioLabel = hasScreenAudio && hasMicAudio
    ? 'Suara Layar + Mic Aktif'
    : hasScreenAudio
    ? 'Suara Layar Aktif'
    : hasMicAudio
    ? 'Hanya Mikrofon (Tanpa Suara Layar)'
    : 'Tanpa Suara Layar (centang "Bagikan audio" saat pilih layar)';

  return (
    <div
      id="recording-live-bar"
      className="w-full bg-slate-900 border-b border-rose-500/50 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-100 shrink-0"
    >
      {/* Left: Live status, timer, and screen audio confirmation */}
      <div className="flex flex-wrap items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isPaused ? 'bg-amber-400' : 'bg-rose-500 animate-pulse'
            }`}
          />
          <span className="font-semibold text-white whitespace-nowrap">
            {isPaused ? 'Rekaman Dijeda' : 'Sedang Merekam'}
          </span>
        </div>

        <span className="text-slate-600" aria-hidden="true">
          ·
        </span>

        <span className="font-mono tabular-nums text-sm font-semibold text-rose-300 shrink-0">
          {formatDuration(elapsedSec)}
        </span>

        <span className="text-slate-600 hidden sm:inline" aria-hidden="true">
          ·
        </span>

        <div
          className={`flex items-center gap-2 min-w-0 ${
            anyAudio ? 'text-emerald-300' : 'text-amber-300'
          }`}
        >
          {anyAudio ? (
            <Volume2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <VolumeX className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="truncate">{audioLabel}</span>

          {anyAudio && !isPaused && (
            <div
              className="hidden md:flex items-center gap-0.5 h-3 w-12 bg-slate-800 rounded-sm overflow-hidden p-0.5 shrink-0"
              title="Level audio terekam"
            >
              <div
                className="h-full bg-emerald-400 rounded-xs transition-all duration-100"
                style={{ width: `${Math.max(8, audioLevel)}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Right: Pause/Resume, Cancel, Stop & Save */}
      <div className="flex items-center gap-2 shrink-0 ml-auto">
        {isPaused ? (
          <button
            id="recording-resume-btn"
            type="button"
            onClick={onResume}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 text-emerald-400" />
            <span>Lanjutkan</span>
          </button>
        ) : (
          <button
            id="recording-pause-btn"
            type="button"
            onClick={onPause}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Pause className="w-3.5 h-3.5 text-amber-400" />
            <span>Jeda</span>
          </button>
        )}

        <button
          id="recording-cancel-btn"
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="Batalkan tanpa menyimpan"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Batal</span>
        </button>

        <button
          id="recording-stop-btn"
          type="button"
          onClick={onStop}
          className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
        >
          <Square className="w-3.5 h-3.5 fill-current" />
          <span>Stop & Simpan</span>
        </button>
      </div>
    </div>
  );
};
