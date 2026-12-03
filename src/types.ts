export type ProxyMode = 'browser' | 'reader' | 'inspect' | 'recordings';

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

