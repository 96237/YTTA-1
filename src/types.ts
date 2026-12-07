export type ProxyMode = 'browser' | 'reader' | 'inspect' | 'recordings' | 'youtube';

export interface ProxyInspectionData {
  success: boolean;
  originalUrl: string;
  finalUrl: string;
  status: number;
  statusText: string;
  latencyMs: number;
  contentType: string;
  title: string;
  description: string;
  previewSnippet: string;
  server: string;
  securityHeaders: {
    hsts: boolean;
    xContentTypeOptions: string;
    xFrameOptions: string;
    contentSecurityPolicy: boolean;
  };
  allHeaders: Record<string, string>;
  error?: string;
}

export interface HistoryItem {
  id: string;
  url: string;
  title: string;
  timestamp: number;
  favicon?: string;
}

export interface ScreenRecordingItem {
  id: string;
  title: string;
  sourceUrl: string;
  createdAt: number;
  durationSec: number;
  sizeBytes: number;
  mimeType: string;
  hasScreenAudio: boolean;
  hasMicAudio: boolean;
  blob: Blob;
  thumbnailDataUrl?: string;
}

export type ScreenRecorderErrorKind =
  | 'permissions-policy'
  | 'cancelled'
  | 'unsupported'
  | 'unknown';

export interface ScreenRecorderError {
  kind: ScreenRecorderErrorKind;
  message: string;
}

export interface YouTubeFormatOption {
  token: string;
  itag: number;
  kind: 'video' | 'audio';
  qualityLabel: string;
  ext: 'mp4' | 'webm' | 'm4a';
  mimeType: string;
  sizeBytes?: number;
  hasAudio: boolean;
  needsMux: boolean;
  fps?: number;
  bitrate?: number;
}

export interface YouTubeVideoInfo {
  success: boolean;
  videoId: string;
  sourceUrl: string;
  title: string;
  author: string;
  durationSec: number;
  thumbnailUrl: string;
  formats: YouTubeFormatOption[];
  requiresVerification?: boolean;
  message?: string;
}

export interface YouTubeDownloadItem {
  id: string;
  videoId: string;
  title: string;
  author: string;
  sourceUrl: string;
  createdAt: number;
  durationSec: number;
  sizeBytes: number;
  mimeType: string;
  ext: 'mp4' | 'webm' | 'm4a';
  qualityLabel: string;
  isAudioOnly: boolean;
  blob: Blob;
  thumbnailDataUrl?: string;
}
