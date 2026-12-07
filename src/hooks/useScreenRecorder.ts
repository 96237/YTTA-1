import { useState, useRef, useCallback, useEffect } from 'react';
import { ScreenRecorderError, ScreenRecordingItem } from '../types';
import { generateVideoThumbnail } from '../utils/recordingStorage';

interface UseScreenRecorderOptions {
  onRecordingComplete: (item: ScreenRecordingItem) => Promise<void> | void;
  getSourceInfo: () => { url: string; title?: string };
}

function selectSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=h264,opus',
    'video/webm',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function buildDefaultTitle(sourceUrl: string): string {
  let host = 'Layar';
  try {
    if (sourceUrl) {
      host = new URL(sourceUrl).hostname.replace(/^www\./, '');
    }
  } catch {
    host = 'Layar';
  }
  const now = new Date();
  const timeStr = now.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `Rekaman ${host} (${timeStr})`;
}

export function useScreenRecorder({
  onRecordingComplete,
  getSourceInfo,
}: UseScreenRecorderOptions) {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [hasScreenAudio, setHasScreenAudio] = useState(false);
  const [hasMicAudio, setHasMicAudio] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [includeMic, setIncludeMic] = useState(false);
  const [error, setError] = useState<ScreenRecorderError | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserIntervalRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const activeStartMsRef = useRef<number>(0);
  const accumulatedSecRef = useRef<number>(0);
  const cancelledRef = useRef<boolean>(false);
  const mimeTypeRef = useRef<string>('video/webm');
  const captureMetaRef = useRef<{
    hasScreenAudio: boolean;
    hasMicAudio: boolean;
    sourceUrl: string;
    customTitle?: string;
  }>({
    hasScreenAudio: false,
    hasMicAudio: false,
    sourceUrl: '',
  });

  const cleanupStreamsAndTimers = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (analyserIntervalRef.current !== null) {
      window.clearInterval(analyserIntervalRef.current);
      analyserIntervalRef.current = null;
    }
    if (displayStreamRef.current) {
      displayStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      displayStreamRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      micStreamRef.current = null;
    }
    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupStreamsAndTimers();
    };
  }, [cleanupStreamsAndTimers]);

  const startTimer = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
    }
    activeStartMsRef.current = Date.now();
    timerIntervalRef.current = window.setInterval(() => {
      const runningSec = (Date.now() - activeStartMsRef.current) / 1000;
      setElapsedSec(Math.floor(accumulatedSecRef.current + runningSec));
    }, 250);
  }, []);

  const pauseTimer = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    accumulatedSecRef.current += (Date.now() - activeStartMsRef.current) / 1000;
    setElapsedSec(Math.floor(accumulatedSecRef.current));
  }, []);

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;

    if (recorder.state === 'recording') {
      pauseTimer();
    }
    cancelledRef.current = false;
    try {
      recorder.stop();
    } catch {
      cleanupStreamsAndTimers();
      setIsRecording(false);
      setIsPaused(false);
    }
  }, [pauseTimer, cleanupStreamsAndTimers]);

  const cancelRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    cancelledRef.current = true;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {}
    }
    cleanupStreamsAndTimers();
    chunksRef.current = [];
    setIsRecording(false);
    setIsPaused(false);
    setElapsedSec(0);
  }, [cleanupStreamsAndTimers]);

  const pauseRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== 'recording') return;
    try {
      recorder.pause();
      pauseTimer();
      setIsPaused(true);
    } catch {}
  }, [pauseTimer]);

  const resumeRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== 'paused') return;
    try {
      recorder.resume();
      startTimer();
      setIsPaused(false);
    } catch {}
  }, [startTimer]);

  const startRecording = useCallback(
    async (
      overrideMic?: boolean,
      customMeta?: { title?: string; sourceUrl?: string }
    ) => {
      setError(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getDisplayMedia !== 'function' ||
        typeof MediaRecorder === 'undefined'
      ) {
        setError({
          kind: 'unsupported',
          message:
            'Browser Anda belum mendukung fitur rekam layar (getDisplayMedia / MediaRecorder). Gunakan Chrome, Edge, atau Firefox versi terbaru di desktop.',
        });
        return;
      }

      const wantMic = overrideMic ?? includeMic;

      let displayStream: MediaStream;
      try {
        // Request screen + system/tab audio explicitly with raw audio fidelity
        const richConstraints = {
          video: {
            frameRate: { ideal: 30, max: 60 },
          },
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            suppressLocalAudioPlayback: false,
          },
          systemAudio: 'include',
          selfBrowserSurface: 'include',
          surfaceSwitching: 'include',
        } as DisplayMediaStreamOptions;

        try {
          displayStream = await navigator.mediaDevices.getDisplayMedia(richConstraints);
        } catch (firstErr: unknown) {
          const errName = firstErr instanceof Error ? firstErr.name : '';
          // Only fallback on constraint-shape issues, not permission denial
          if (errName === 'TypeError' || errName === 'OverconstrainedError') {
            displayStream = await navigator.mediaDevices.getDisplayMedia({
              video: true,
              audio: true,
            });
          } else {
            throw firstErr;
          }
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const name = err instanceof Error ? err.name : '';
        const lower = msg.toLowerCase();

        if (
          lower.includes('permissions policy') ||
          lower.includes('disallowed') ||
          lower.includes('display-capture')
        ) {
          setError({
            kind: 'permissions-policy',
            message:
              'Rekam layar diblokir oleh frame preview AI Studio. Buka aplikasi ini di tab browser sendiri untuk merekam layar beserta suaranya.',
          });
        } else if (
          name === 'NotAllowedError' ||
          name === 'AbortError' ||
          lower.includes('permission denied') ||
          lower.includes('cancelled') ||
          lower.includes('canceled')
        ) {
          setError({
            kind: 'cancelled',
            message: 'Pemilihan layar dibatalkan sebelum rekaman dimulai.',
          });
        } else {
          setError({
            kind: 'unknown',
            message: `Gagal memulai rekam layar: ${msg || 'Terjadi kesalahan tidak terduga.'}`,
          });
        }
        return;
      }

      displayStreamRef.current = displayStream;

      const videoTracks = displayStream.getVideoTracks();
      const screenAudioTracks = displayStream.getAudioTracks();
      const screenHasAudio = screenAudioTracks.length > 0;

      // Optional microphone capture
      let micStream: MediaStream | null = null;
      let micHasAudio = false;
      if (wantMic && typeof navigator.mediaDevices.getUserMedia === 'function') {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: false,
          });
          micStreamRef.current = micStream;
          micHasAudio = micStream.getAudioTracks().length > 0;
        } catch {
          // Proceed even if mic access was denied, screen + screen audio still work
          micStream = null;
          micHasAudio = false;
        }
      }

      // Build unified recording MediaStream + passive audio meter
      const tracksForRecorder: MediaStreamTrack[] = [...videoTracks];
      let audioCtx: AudioContext | null = null;

      try {
        const AudioCtxClass =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

        if (AudioCtxClass && (screenHasAudio || micHasAudio)) {
          audioCtx = new AudioCtxClass();
          audioContextRef.current = audioCtx;
          if (audioCtx.state === 'suspended') {
            await audioCtx.resume();
          }

          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;

          if (screenHasAudio && micHasAudio && micStream) {
            // Mix screen audio + mic audio into a single clean audio track for MediaRecorder
            const dest = audioCtx.createMediaStreamDestination();
            const screenSource = audioCtx.createMediaStreamSource(
              new MediaStream(screenAudioTracks)
            );
            const micSource = audioCtx.createMediaStreamSource(micStream);

            screenSource.connect(dest);
            screenSource.connect(analyser);
            micSource.connect(dest);
            micSource.connect(analyser);

            const mixedTracks = dest.stream.getAudioTracks();
            if (mixedTracks.length > 0) {
              tracksForRecorder.push(mixedTracks[0]);
            }
          } else {
            // Pass the raw audio track directly to MediaRecorder for zero resampling loss,
            // and attach passive analyser for visual level meter
            const rawAudioTrack = screenHasAudio
              ? screenAudioTracks[0]
              : micStream!.getAudioTracks()[0];
            tracksForRecorder.push(rawAudioTrack);

            const meterSource = audioCtx.createMediaStreamSource(
              new MediaStream([rawAudioTrack])
            );
            meterSource.connect(analyser);
          }

          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          analyserIntervalRef.current = window.setInterval(() => {
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) {
              sum += dataArray[i];
            }
            const avg = sum / dataArray.length;
            const normalized = Math.min(100, Math.round((avg / 128) * 100));
            setAudioLevel(normalized);
          }, 120);
        } else if (screenHasAudio) {
          tracksForRecorder.push(screenAudioTracks[0]);
        } else if (micHasAudio && micStream) {
          tracksForRecorder.push(micStream.getAudioTracks()[0]);
        }
      } catch {
        // Safe fallback if AudioContext fails
        if (screenHasAudio) {
          tracksForRecorder.push(screenAudioTracks[0]);
        } else if (micHasAudio && micStream) {
          tracksForRecorder.push(micStream.getAudioTracks()[0]);
        }
      }

      const combinedStream = new MediaStream(tracksForRecorder);
      const chosenMimeType = selectSupportedMimeType();
      mimeTypeRef.current = chosenMimeType || 'video/webm';

      let recorder: MediaRecorder;
      try {
        const options: MediaRecorderOptions = {
          videoBitsPerSecond: 3_000_000,
          audioBitsPerSecond: 128_000,
        };
        if (chosenMimeType) {
          options.mimeType = chosenMimeType;
        }
        recorder = new MediaRecorder(combinedStream, options);
      } catch {
        recorder = new MediaRecorder(combinedStream);
        mimeTypeRef.current = recorder.mimeType || 'video/webm';
      }

      const sourceInfo = getSourceInfo();
      captureMetaRef.current = {
        hasScreenAudio: screenHasAudio,
        hasMicAudio: micHasAudio,
        sourceUrl: customMeta?.sourceUrl || sourceInfo.url,
        customTitle: customMeta?.title,
      };

      chunksRef.current = [];
      cancelledRef.current = false;
      accumulatedSecRef.current = 0;
      setElapsedSec(0);
      setHasScreenAudio(screenHasAudio);
      setHasMicAudio(micHasAudio);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelledRef.current;
        const finalDuration = Math.max(1, Math.round(accumulatedSecRef.current));
        const recordedChunks = chunksRef.current;
        const meta = captureMetaRef.current;
        const finalMime = recorder.mimeType || mimeTypeRef.current || 'video/webm';

        cleanupStreamsAndTimers();
        mediaRecorderRef.current = null;
        setIsRecording(false);
        setIsPaused(false);

        if (wasCancelled || recordedChunks.length === 0) {
          chunksRef.current = [];
          return;
        }

        setIsSaving(true);
        try {
          const blob = new Blob(recordedChunks, { type: finalMime });
          chunksRef.current = [];
          const thumbnailDataUrl = await generateVideoThumbnail(blob);

          const item: ScreenRecordingItem = {
            id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            title: meta.customTitle || buildDefaultTitle(meta.sourceUrl),
            sourceUrl: meta.sourceUrl,
            createdAt: Date.now(),
            durationSec: finalDuration,
            sizeBytes: blob.size,
            mimeType: finalMime,
            hasScreenAudio: meta.hasScreenAudio,
            hasMicAudio: meta.hasMicAudio,
            blob,
            thumbnailDataUrl,
          };

          await onRecordingComplete(item);
        } catch (saveErr) {
          setError({
            kind: 'unknown',
            message:
              saveErr instanceof Error
                ? `Gagal menyimpan hasil rekaman: ${saveErr.message}`
                : 'Gagal menyimpan hasil rekaman.',
          });
        } finally {
          setIsSaving(false);
        }
      };

      // Stop gracefully when the user clicks Chrome's native "Stop sharing" button
      videoTracks.forEach((track) => {
        track.onended = () => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            stopRecording();
          }
        };
      });

      mediaRecorderRef.current = recorder;
      recorder.start(1000);
      setIsRecording(true);
      setIsPaused(false);
      startTimer();
    },
    [
      includeMic,
      getSourceInfo,
      onRecordingComplete,
      startTimer,
      stopRecording,
      cleanupStreamsAndTimers,
    ]
  );

  const clearError = useCallback(() => setError(null), []);

  return {
    isRecording,
    isPaused,
    isSaving,
    elapsedSec,
    hasScreenAudio,
    hasMicAudio,
    audioLevel,
    includeMic,
    setIncludeMic,
    error,
    clearError,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    cancelRecording,
  };
}
