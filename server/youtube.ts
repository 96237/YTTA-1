import crypto from 'crypto';
import dns from 'dns';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { Readable } from 'stream';
import type express from 'express';

export interface YouTubeStreamOption {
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

export interface YouTubeInfoResponse {
  success: boolean;
  videoId: string;
  sourceUrl: string;
  title: string;
  author: string;
  durationSec: number;
  thumbnailUrl: string;
  formats: YouTubeStreamOption[];
  requiresVerification?: boolean;
  message?: string;
}

interface RegisteredStreamEntry {
  id: string;
  videoId: string;
  title: string;
  kind: 'video' | 'audio';
  ext: 'mp4' | 'webm' | 'm4a';
  mimeType: string;
  primaryUrl: string;
  audioUrl?: string;
  userAgent: string;
  needsMux: boolean;
  estimatedSizeBytes?: number;
  muxedFilePath?: string;
  muxPromise?: Promise<string>;
  createdAt: number;
  expiresAt: number;
}

const TOKEN_TTL_MS = 30 * 60 * 1000;
const MAX_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB chunks to stay safely below Cloud Run 32 MiB limit
const MAX_MUX_SOURCE_BYTES = 450 * 1024 * 1024; // 450 MB safety cap for temp muxing

const streamRegistry = new Map<string, RegisteredStreamEntry>();

function isPrivateIpAddress(ip: string): boolean {
  if (ip.startsWith('127.') || ip.startsWith('0.') || ip === '0.0.0.0') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.') || ip.startsWith('100.64.')) {
    return true;
  }
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc00:') || ip.startsWith('fd00:')) {
    return true;
  }
  return false;
}

async function assertSafePublicHttpsUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protokol URL media tidak valid.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.includes('metadata')
  ) {
    throw new Error('Hostname internal diblokir.');
  }
  const lookup = await dns.promises.lookup(host);
  if (isPrivateIpAddress(lookup.address)) {
    throw new Error('Alamat IP privat diblokir.');
  }
  return parsed;
}

function cleanupEntryFiles(entry: RegisteredStreamEntry) {
  if (entry.muxedFilePath) {
    fs.promises.unlink(entry.muxedFilePath).catch(() => {});
  }
}

// Reap expired stream tokens and temp muxed files
setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of streamRegistry.entries()) {
    if (entry.expiresAt <= now) {
      cleanupEntryFiles(entry);
      streamRegistry.delete(token);
    }
  }
}, 60 * 1000).unref();

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

export function extractYouTubeVideoId(rawInput: string): { videoId: string; canonicalUrl: string } | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return {
      videoId: trimmed,
      canonicalUrl: `https://www.youtube.com/watch?v=${trimmed}`,
    };
  }

  let normalized = trimmed;
  if (!normalized.startsWith('http://') && !normalized.startsWith('https://')) {
    normalized = 'https://' + normalized;
  }

  try {
    const u = new URL(normalized);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_YT_HOSTS.has(host)) return null;

    let videoId = '';
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      videoId = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
    } else {
      const vParam = u.searchParams.get('v');
      if (vParam) {
        videoId = vParam;
      } else {
        const segs = u.pathname.split('/').filter(Boolean);
        if (
          segs.length >= 2 &&
          (segs[0] === 'shorts' || segs[0] === 'embed' || segs[0] === 'live' || segs[0] === 'v')
        ) {
          videoId = segs[1];
        }
      }
    }

    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
    return {
      videoId,
      canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    };
  } catch {
    return null;
  }
}

function sanitizeHeaderValue(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.replace(/[\r\n]+/g, ' ').trim().slice(0, 16384);
}

function sanitizeFilename(name: string): string {
  const clean = (name || 'youtube-video')
    .replace(/[^a-zA-Z0-9-_\s]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  return clean.slice(0, 90) || 'youtube-video';
}

async function fetchOEmbedMetadata(videoId: string): Promise<{
  title?: string;
  author?: string;
  thumbnailUrl?: string;
}> {
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
    const r = await fetch(oembedUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return {};
    const d = (await r.json()) as any;
    return {
      title: typeof d.title === 'string' ? d.title.trim() : undefined,
      author: typeof d.author_name === 'string' ? d.author_name.trim() : undefined,
      thumbnailUrl: typeof d.thumbnail_url === 'string' ? d.thumbnail_url : undefined,
    };
  } catch {
    return {};
  }
}

interface RawExtractedFormat {
  itag: number;
  url: string;
  mimeType: string;
  qualityLabel: string;
  width?: number;
  height?: number;
  fps?: number;
  bitrate?: number;
  contentLength?: number;
  isVideo: boolean;
  isAudio: boolean;
  hasAudio: boolean;
  userAgent: string;
}

interface ExtractionAttemptResult {
  ok: boolean;
  requiresVerification?: boolean;
  reason?: string;
  title?: string;
  author?: string;
  durationSec?: number;
  thumbnailUrl?: string;
  formats: RawExtractedFormat[];
}

const ANDROID_VR_UA =
  'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function probeStreamReachable(streamUrl: string, userAgent: string): Promise<{ ok: boolean; totalBytes?: number }> {
  try {
    await assertSafePublicHttpsUrl(streamUrl);
    const res = await fetch(streamUrl, {
      method: 'GET',
      headers: {
        Range: 'bytes=0-1',
        'User-Agent': userAgent,
      },
      signal: AbortSignal.timeout(5500),
    });
    if (res.status === 206 || res.status === 200) {
      let totalBytes: number | undefined;
      const cr = res.headers.get('content-range');
      if (cr) {
        const m = cr.match(/\/(\d+)/);
        if (m) totalBytes = Number(m[1]);
      } else if (res.headers.get('content-length')) {
        const cl = Number(res.headers.get('content-length'));
        if (Number.isFinite(cl) && cl > 100) totalBytes = cl;
      }
      // Cancel body stream immediately so we don't pull extra bytes
      res.body?.cancel().catch(() => {});
      return { ok: true, totalBytes };
    }
    res.body?.cancel().catch(() => {});
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

function parseRawFormatList(list: any[], userAgent: string): RawExtractedFormat[] {
  const out: RawExtractedFormat[] = [];
  for (const item of list) {
    if (!item || typeof item.url !== 'string' || !item.url.startsWith('http')) continue;
    const mimeType = String(item.mimeType || '');
    const isVideo = mimeType.startsWith('video/') || item.type === 'video';
    const isAudio = mimeType.startsWith('audio/') || item.type === 'audio';
    if (!isVideo && !isAudio) continue;

    // A progressive stream has audio codecs (mp4a/opus/aac/vorbis) inside a video mimeType or explicit audio channels
    const hasAudioCodec = /mp4a|opus|vorbis|aac/i.test(mimeType) || Boolean(item.audioChannels);
    const hasAudio = isAudio || hasAudioCodec;
    const height = typeof item.height === 'number' ? item.height : undefined;
    const qualityLabel =
      item.qualityLabel ||
      (height ? `${height}p` : undefined) ||
      item.quality ||
      (isAudio && item.bitrate ? `${Math.round(Number(item.bitrate) / 1000)}kbps` : 'Standard');
    const clen = item.contentLength ? Number(item.contentLength) : undefined;

    out.push({
      itag: Number(item.itag) || 0,
      url: item.url,
      mimeType,
      qualityLabel: String(qualityLabel),
      width: typeof item.width === 'number' ? item.width : undefined,
      height,
      fps: typeof item.fps === 'number' ? item.fps : undefined,
      bitrate: typeof item.bitrate === 'number' ? item.bitrate : undefined,
      contentLength: Number.isFinite(clen) && (clen as number) > 0 ? clen : undefined,
      isVideo,
      isAudio,
      hasAudio,
      userAgent,
    });
  }
  return out;
}

async function extractViaInnertube(
  videoId: string,
  userCookies: string,
  clientType: 'ANDROID_VR' | 'WEB'
): Promise<ExtractionAttemptResult> {
  const ua = clientType === 'ANDROID_VR' ? ANDROID_VR_UA : DESKTOP_UA;
  const clientContext =
    clientType === 'ANDROID_VR'
      ? {
          clientName: 'ANDROID_VR',
          clientVersion: '1.60.19',
          deviceMake: 'Oculus',
          deviceModel: 'Quest 3',
          androidSdkVersion: 32,
          osName: 'Android',
          osVersion: '12L',
          hl: 'en',
          gl: 'US',
        }
      : {
          clientName: 'WEB',
          clientVersion: '2.20250312.01.00',
          hl: 'en',
          gl: 'US',
        };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': ua,
    Origin: 'https://www.youtube.com',
    Referer: `https://www.youtube.com/watch?v=${videoId}`,
  };
  if (userCookies) {
    headers['Cookie'] = userCookies;
  }

  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        videoId,
        context: { client: clientContext },
        contentCheckOk: true,
        racyCheckOk: true,
      }),
      signal: AbortSignal.timeout(9000),
    });

    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status}`, formats: [] };
    }

    const data = (await res.json()) as any;
    const status = data?.playabilityStatus?.status;
    const reason = data?.playabilityStatus?.reason;

    if (status !== 'OK') {
      return {
        ok: false,
        requiresVerification: status === 'LOGIN_REQUIRED' || /bot|sign in/i.test(String(reason || '')),
        reason: reason || status || 'Video tidak tersedia',
        formats: [],
      };
    }

    const combined = [
      ...(Array.isArray(data?.streamingData?.formats) ? data.streamingData.formats : []),
      ...(Array.isArray(data?.streamingData?.adaptiveFormats) ? data.streamingData.adaptiveFormats : []),
    ];
    const parsed = parseRawFormatList(combined, ua);
    if (parsed.length === 0) {
      return { ok: false, reason: 'Stream langsung tidak ditemukan.', formats: [] };
    }

    const details = data?.videoDetails || {};
    const thumbs = details?.thumbnail?.thumbnails;
    const bestThumb = Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined;

    return {
      ok: true,
      title: typeof details.title === 'string' ? details.title : undefined,
      author: typeof details.author === 'string' ? details.author : undefined,
      durationSec: details.lengthSeconds ? Number(details.lengthSeconds) : undefined,
      thumbnailUrl: bestThumb,
      formats: parsed,
    };
  } catch (err: any) {
    return { ok: false, reason: err?.message || 'Innertube gagal dihubungi', formats: [] };
  }
}

async function extractViaRelayFallback(canonicalUrl: string): Promise<ExtractionAttemptResult> {
  try {
    const res = await fetch('https://www.clipto.com/api/youtube', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://www.clipto.com',
        Referer: 'https://www.clipto.com/media-downloader/youtube-downloader',
        'User-Agent': DESKTOP_UA,
      },
      body: JSON.stringify({ url: canonicalUrl }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { ok: false, formats: [] };
    const data = (await res.json()) as any;
    if (!data?.success || !Array.isArray(data.medias) || data.medias.length === 0) {
      return { ok: false, formats: [] };
    }

    const parsed = parseRawFormatList(data.medias, DESKTOP_UA);
    if (parsed.length === 0) return { ok: false, formats: [] };

    // Verify at least one candidate URL is actually fetchable (200/206) from this server
    const candidate = parsed.find((f) => f.itag === 18) || parsed.find((f) => f.isVideo) || parsed[0];
    const probe = await probeStreamReachable(candidate.url, candidate.userAgent);
    if (!probe.ok) {
      return {
        ok: false,
        requiresVerification: true,
        reason: 'Link CDN terikat IP pihak ketiga.',
        formats: [],
      };
    }

    return {
      ok: true,
      title: typeof data.title === 'string' ? data.title : undefined,
      author: typeof data.author === 'string' ? data.author : undefined,
      durationSec: typeof data.duration === 'number' ? data.duration : undefined,
      thumbnailUrl: typeof data.thumbnail === 'string' ? data.thumbnail : undefined,
      formats: parsed,
    };
  } catch {
    return { ok: false, formats: [] };
  }
}

function buildCuratedOptions(
  videoId: string,
  title: string,
  formats: RawExtractedFormat[]
): YouTubeStreamOption[] {
  const options: YouTubeStreamOption[] = [];
  const now = Date.now();
  const expiresAt = now + TOKEN_TTL_MS;

  // Best M4A (AAC) audio stream for audio-only & MP4 HD muxing
  const m4aAudios = formats
    .filter((f) => f.isAudio && f.mimeType.includes('audio/mp4'))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  const bestM4a = m4aAudios[0];

  // Best Opus/WebM audio stream
  const webmAudios = formats
    .filter((f) => f.isAudio && f.mimeType.includes('audio/webm'))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  const bestWebmAudio = webmAudios[0];

  // 1. Progressive MP4 (Video + Audio muxed natively by YouTube - fastest chunked streaming)
  const progressiveMp4s = formats
    .filter((f) => f.isVideo && f.hasAudio && f.mimeType.includes('video/mp4'))
    .sort((a, b) => (b.height || 0) - (a.height || 0));

  const seenVideoQualities = new Set<string>();

  for (const prog of progressiveMp4s) {
    const label = prog.qualityLabel || `${prog.height || 360}p`;
    if (seenVideoQualities.has(label)) continue;
    seenVideoQualities.add(label);

    const token = crypto.randomBytes(16).toString('hex');
    streamRegistry.set(token, {
      id: token,
      videoId,
      title,
      kind: 'video',
      ext: 'mp4',
      mimeType: 'video/mp4',
      primaryUrl: prog.url,
      userAgent: prog.userAgent,
      needsMux: false,
      estimatedSizeBytes: prog.contentLength,
      createdAt: now,
      expiresAt,
    });

    options.push({
      token,
      itag: prog.itag,
      kind: 'video',
      qualityLabel: `${label} MP4 (Siap Putar)`,
      ext: 'mp4',
      mimeType: 'video/mp4',
      sizeBytes: prog.contentLength,
      hasAudio: true,
      needsMux: false,
      fps: prog.fps,
      bitrate: prog.bitrate,
    });
  }

  // 2. Adaptive H.264 MP4 video-only streams + M4A audio (server fast-muxes with ffmpeg -c copy)
  if (bestM4a) {
    const adaptiveMp4s = formats
      .filter(
        (f) =>
          f.isVideo &&
          !f.hasAudio &&
          f.mimeType.includes('video/mp4') &&
          /avc1/i.test(f.mimeType) &&
          (f.height || 0) >= 480 &&
          (f.height || 0) <= 1080
      )
      .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.fps || 0) - (a.fps || 0));

    for (const vid of adaptiveMp4s) {
      const baseLabel = vid.height ? `${vid.height}p` : vid.qualityLabel;
      const qualityKey = `${baseLabel}${vid.fps && vid.fps > 30 ? `${vid.fps}` : ''}`;
      if (seenVideoQualities.has(qualityKey)) continue;
      seenVideoQualities.add(qualityKey);

      const estSize =
        vid.contentLength && bestM4a.contentLength
          ? vid.contentLength + bestM4a.contentLength
          : vid.contentLength;

      const token = crypto.randomBytes(16).toString('hex');
      streamRegistry.set(token, {
        id: token,
        videoId,
        title,
        kind: 'video',
        ext: 'mp4',
        mimeType: 'video/mp4',
        primaryUrl: vid.url,
        audioUrl: bestM4a.url,
        userAgent: vid.userAgent,
        needsMux: true,
        estimatedSizeBytes: estSize,
        createdAt: now,
        expiresAt,
      });

      options.push({
        token,
        itag: vid.itag,
        kind: 'video',
        qualityLabel: `${baseLabel}${vid.fps && vid.fps > 30 ? ` ${vid.fps}fps` : ''} MP4 (HD + Audio)`,
        ext: 'mp4',
        mimeType: 'video/mp4',
        sizeBytes: estSize,
        hasAudio: true,
        needsMux: true,
        fps: vid.fps,
        bitrate: vid.bitrate,
      });
    }
  }

  // Sort video options from highest resolution/quality first
  options.sort((a, b) => {
    const resA = parseInt(a.qualityLabel, 10) || 0;
    const resB = parseInt(b.qualityLabel, 10) || 0;
    if (resB !== resA) return resB - resA;
    return Number(a.needsMux) - Number(b.needsMux);
  });

  // 3. Audio-only options
  if (bestM4a) {
    const token = crypto.randomBytes(16).toString('hex');
    const kbps = bestM4a.bitrate ? `${Math.round(bestM4a.bitrate / 1000)}kbps` : '128kbps';
    streamRegistry.set(token, {
      id: token,
      videoId,
      title,
      kind: 'audio',
      ext: 'm4a',
      mimeType: 'audio/mp4',
      primaryUrl: bestM4a.url,
      userAgent: bestM4a.userAgent,
      needsMux: false,
      estimatedSizeBytes: bestM4a.contentLength,
      createdAt: now,
      expiresAt,
    });
    options.push({
      token,
      itag: bestM4a.itag,
      kind: 'audio',
      qualityLabel: `Audio M4A (${kbps})`,
      ext: 'm4a',
      mimeType: 'audio/mp4',
      sizeBytes: bestM4a.contentLength,
      hasAudio: true,
      needsMux: false,
      bitrate: bestM4a.bitrate,
    });
  }

  if (bestWebmAudio) {
    const token = crypto.randomBytes(16).toString('hex');
    const kbps = bestWebmAudio.bitrate ? `${Math.round(bestWebmAudio.bitrate / 1000)}kbps` : '128kbps';
    streamRegistry.set(token, {
      id: token,
      videoId,
      title,
      kind: 'audio',
      ext: 'webm',
      mimeType: 'audio/webm',
      primaryUrl: bestWebmAudio.url,
      userAgent: bestWebmAudio.userAgent,
      needsMux: false,
      estimatedSizeBytes: bestWebmAudio.contentLength,
      createdAt: now,
      expiresAt,
    });
    options.push({
      token,
      itag: bestWebmAudio.itag,
      kind: 'audio',
      qualityLabel: `Audio Opus WebM (${kbps})`,
      ext: 'webm',
      mimeType: 'audio/webm',
      sizeBytes: bestWebmAudio.contentLength,
      hasAudio: true,
      needsMux: false,
      bitrate: bestWebmAudio.bitrate,
    });
  }

  return options;
}

async function downloadUrlToFile(urlStr: string, destPath: string, userAgent: string): Promise<number> {
  await assertSafePublicHttpsUrl(urlStr);

  let offset = 0;
  let totalBytes = 0;
  const fileStream = fs.createWriteStream(destPath);

  const writeChunk = (chunk: Buffer) =>
    new Promise<void>((resolve, reject) => {
      if (fileStream.write(chunk)) {
        resolve();
      } else {
        fileStream.once('drain', resolve);
        fileStream.once('error', reject);
      }
    });

  try {
    while (true) {
      const end = offset + MAX_CHUNK_BYTES - 1;
      const res = await fetch(urlStr, {
        headers: {
          Range: `bytes=${offset}-${end}`,
          'User-Agent': userAgent,
        },
        signal: AbortSignal.timeout(45000),
      });

      if (!res.ok && res.status !== 206) {
        res.body?.cancel().catch(() => {});
        throw new Error(`Gagal mengunduh stream sumber (HTTP ${res.status}).`);
      }

      const contentRange = res.headers.get('content-range');
      if (contentRange) {
        const m = contentRange.match(/\/(\d+)/);
        if (m && Number(m[1]) > 0) totalBytes = Number(m[1]);
      } else if (res.status === 200 && res.headers.get('content-length')) {
        totalBytes = Number(res.headers.get('content-length') || 0);
      }

      if (totalBytes > MAX_MUX_SOURCE_BYTES) {
        res.body?.cancel().catch(() => {});
        throw new Error('Ukuran video HD melebihi batas penggabungan sementara server (450 MB). Pilih resolusi 360p MP4.');
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0) break;

      if (offset + buf.byteLength > MAX_MUX_SOURCE_BYTES) {
        throw new Error('Ukuran stream melebihi batas maksimum penggabungan server.');
      }

      await writeChunk(buf);
      offset += buf.byteLength;

      if (res.status === 200) break;
      if (totalBytes > 0 && offset >= totalBytes) break;
      if (buf.byteLength < MAX_CHUNK_BYTES && totalBytes === 0) break;
    }

    await new Promise<void>((resolve, reject) => {
      fileStream.end(() => resolve());
      fileStream.on('error', reject);
    });
    return offset;
  } catch (err) {
    fileStream.destroy();
    fs.promises.unlink(destPath).catch(() => {});
    throw err;
  }
}

async function ensureMuxedFile(entry: RegisteredStreamEntry): Promise<string> {
  if (entry.muxedFilePath && fs.existsSync(entry.muxedFilePath)) {
    return entry.muxedFilePath;
  }
  if (entry.muxPromise) {
    return entry.muxPromise;
  }

  entry.muxPromise = (async () => {
    const safeToken = path.basename(entry.id).replace(/[^a-f0-9]/g, '');
    const tmpDir = os.tmpdir();
    const videoTmp = path.join(tmpDir, `ytta_yt_${safeToken}.v.mp4`);
    const audioTmp = path.join(tmpDir, `ytta_yt_${safeToken}.a.m4a`);
    const outTmp = path.join(tmpDir, `ytta_yt_${safeToken}.out.mp4`);

    try {
      if (!entry.audioUrl) {
        throw new Error('Track audio untuk penggabungan HD tidak tersedia.');
      }
      await Promise.all([
        downloadUrlToFile(entry.primaryUrl, videoTmp, entry.userAgent),
        downloadUrlToFile(entry.audioUrl, audioTmp, entry.userAgent),
      ]);

      await new Promise<void>((resolve, reject) => {
        const ff = spawn('ffmpeg', [
          '-y',
          '-loglevel',
          'error',
          '-i',
          videoTmp,
          '-i',
          audioTmp,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          outTmp,
        ]);
        let stderr = '';
        ff.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });
        ff.on('error', (err) => reject(err));
        ff.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(stderr.trim() || `FFmpeg keluar dengan kode ${code}`));
        });
      });

      const stat = await fs.promises.stat(outTmp);
      entry.muxedFilePath = outTmp;
      entry.estimatedSizeBytes = stat.size;
      return outTmp;
    } finally {
      fs.promises.unlink(videoTmp).catch(() => {});
      fs.promises.unlink(audioTmp).catch(() => {});
      entry.muxPromise = undefined;
    }
  })();

  return entry.muxPromise;
}

export function registerYouTubeRoutes(app: express.Application) {
  // POST /api/youtube/info - Analyze YouTube URL & register safe chunked download tokens
  app.post('/api/youtube/info', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const serverCookies = sanitizeHeaderValue(process.env.YOUTUBE_COOKIES || '');

    const parsed = extractYouTubeVideoId(rawUrl);
    if (!parsed) {
      return res.status(400).json({
        success: false,
        message: 'Link YouTube tidak valid. Gunakan link youtube.com, youtu.be, atau YouTube Shorts.',
      });
    }

    const { videoId, canonicalUrl } = parsed;
    const oembedPromise = fetchOEmbedMetadata(videoId);

    // Strategy 1: Direct Innertube ANDROID_VR
    let extracted = await extractViaInnertube(videoId, serverCookies, 'ANDROID_VR');

    // Strategy 2: WEB Innertube
    if (!extracted.ok) {
      const webAttempt = await extractViaInnertube(videoId, serverCookies, 'WEB');
      if (webAttempt.ok) {
        extracted = webAttempt;
      }
    }

    // Strategy 3: Relay fallback (verified with 2-byte Range probe)
    if (!extracted.ok) {
      const relayAttempt = await extractViaRelayFallback(canonicalUrl);
      if (relayAttempt.ok) {
        extracted = relayAttempt;
      }
    }

    const oembed = await oembedPromise;
    const finalTitle = extracted.title || oembed.title || `YouTube Video (${videoId})`;
    const finalAuthor = extracted.author || oembed.author || 'YouTube Channel';
    const finalThumb =
      extracted.thumbnailUrl ||
      oembed.thumbnailUrl ||
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    if (!extracted.ok || extracted.formats.length === 0) {
      const isUnavailable = /unavailable|tidak tersedia|private|deleted/i.test(
        String(extracted.reason || '')
      );
      return res.status(200).json({
        success: false,
        videoId,
        sourceUrl: canonicalUrl,
        title: finalTitle,
        author: finalAuthor,
        durationSec: extracted.durationSec || 0,
        thumbnailUrl: finalThumb,
        formats: [],
        requiresVerification: !isUnavailable,
        message: isUnavailable
          ? 'Video ini sedang tidak tersedia atau dibatasi wilayah pada server. Coba putar langsung di pemutar di bawah lalu rekam ke video jika bisa diputar di browser Anda.'
          : 'Unduhan file langsung dibatasi YouTube pada server cloud untuk video ini. Putar langsung di pemutar di bawah lalu klik Rekam & Simpan Video untuk menyimpannya sebagai Blob siap unduh.',
      } satisfies YouTubeInfoResponse);
    }

    // Verify progressive/audio candidate actually responds before exposing formats
    const curated = buildCuratedOptions(videoId, finalTitle, extracted.formats);
    if (curated.length === 0) {
      return res.status(200).json({
        success: false,
        videoId,
        sourceUrl: canonicalUrl,
        title: finalTitle,
        author: finalAuthor,
        durationSec: extracted.durationSec || 0,
        thumbnailUrl: finalThumb,
        formats: [],
        requiresVerification: true,
        message: 'Tidak ada format MP4/Audio yang kompatibel untuk diunduh langsung. Gunakan pemutar & rekam langsung di bawah.',
      } satisfies YouTubeInfoResponse);
    }

    // Probe first non-muxed entry to fill exact byte size if missing and confirm live reachability
    const firstDirect = curated.find((f) => !f.needsMux);
    if (firstDirect) {
      const entry = streamRegistry.get(firstDirect.token);
      if (entry) {
        const probe = await probeStreamReachable(entry.primaryUrl, entry.userAgent);
        if (!probe.ok) {
          for (const opt of curated) streamRegistry.delete(opt.token);
          return res.status(200).json({
            success: false,
            videoId,
            sourceUrl: canonicalUrl,
            title: finalTitle,
            author: finalAuthor,
            durationSec: extracted.durationSec || 0,
            thumbnailUrl: finalThumb,
            formats: [],
            requiresVerification: true,
            message:
              'Unduhan file langsung dibatasi YouTube pada server cloud untuk video ini. Putar langsung di pemutar di bawah lalu klik Rekam & Simpan Video untuk menyimpannya sebagai Blob siap unduh.',
          } satisfies YouTubeInfoResponse);
        }
        if (probe.totalBytes && !firstDirect.sizeBytes) {
          firstDirect.sizeBytes = probe.totalBytes;
          entry.estimatedSizeBytes = probe.totalBytes;
        }
      }
    }

    return res.json({
      success: true,
      videoId,
      sourceUrl: canonicalUrl,
      title: finalTitle,
      author: finalAuthor,
      durationSec: extracted.durationSec || 0,
      thumbnailUrl: finalThumb,
      formats: curated,
    } satisfies YouTubeInfoResponse);
  });

  // GET /api/youtube/thumbnail?id=VIDEO_ID - Fetch YouTube thumbnail cleanly for local IndexedDB storage
  app.get('/api/youtube/thumbnail', async (req, res) => {
    const videoId = String(req.query.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return res.status(400).json({ error: 'ID video YouTube tidak valid.' });
    }

    const candidates = [
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    ];

    for (const thumbUrl of candidates) {
      try {
        const r = await fetch(thumbUrl, { signal: AbortSignal.timeout(5000) });
        if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        res.setHeader('Content-Type', r.headers.get('content-type') || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.send(buf);
      } catch {
        // Try next resolution
      }
    }

    return res.status(404).end();
  });

  // GET /api/youtube/stream?token=... - Chunked 4 MiB Range streaming into client Blob
  app.get('/api/youtube/stream', async (req, res) => {
    const token = String(req.query.token || '').trim();
    if (!/^[a-f0-9]{32}$/.test(token)) {
      return res.status(400).json({ error: 'Token unduhan tidak valid.' });
    }

    const entry = streamRegistry.get(token);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) {
        cleanupEntryFiles(entry);
        streamRegistry.delete(token);
      }
      return res.status(410).json({ error: 'Sesi unduhan kedaluwarsa. Silakan analisis ulang tautan YouTube.' });
    }

    // Parse Range header and clamp to <= 4 MiB so responses stay fast and under Cloud Run limits
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
    let reqStart = 0;
    let reqEnd: number | undefined;
    const rangeMatch = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
    if (rangeMatch) {
      reqStart = Number(rangeMatch[1]);
      if (rangeMatch[2]) {
        reqEnd = Number(rangeMatch[2]);
      }
    }

    try {
      const safeDownloadName = `${sanitizeFilename(entry.title)}.${entry.ext}`;
      res.setHeader('Content-Type', entry.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Vary', 'Range');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, X-Total-Bytes');

      // Case A: Muxed HD file stored temporarily on server disk
      if (entry.needsMux) {
        const muxPath = await ensureMuxedFile(entry);
        const stat = await fs.promises.stat(muxPath);
        const total = stat.size;
        if (reqStart >= total) {
          res.setHeader('Content-Range', `bytes */${total}`);
          return res.status(416).end();
        }
        const clampedEnd = Math.min(
          total - 1,
          reqEnd !== undefined && reqEnd >= reqStart
            ? Math.min(reqEnd, reqStart + MAX_CHUNK_BYTES - 1)
            : reqStart + MAX_CHUNK_BYTES - 1
        );
        const chunkLen = clampedEnd - reqStart + 1;

        res.setHeader('X-Total-Bytes', String(total));
        res.setHeader('Content-Range', `bytes ${reqStart}-${clampedEnd}/${total}`);
        res.setHeader('Content-Length', String(chunkLen));
        res.status(206);

        const rs = fs.createReadStream(muxPath, { start: reqStart, end: clampedEnd });
        rs.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else if (!res.writableEnded) res.end();
        });
        res.on('close', () => {
          rs.destroy();
        });
        return rs.pipe(res);
      }

      // Case B: Direct YouTube CDN stream via 4 MiB Range chunks
      await assertSafePublicHttpsUrl(entry.primaryUrl);
      const clampedEnd =
        reqEnd !== undefined && reqEnd >= reqStart
          ? Math.min(reqEnd, reqStart + MAX_CHUNK_BYTES - 1)
          : reqStart + MAX_CHUNK_BYTES - 1;

      const upstream = await fetch(entry.primaryUrl, {
        headers: {
          Range: `bytes=${reqStart}-${clampedEnd}`,
          'User-Agent': entry.userAgent,
        },
        signal: AbortSignal.timeout(30000),
      });

      if (!upstream.ok && upstream.status !== 206) {
        upstream.body?.cancel().catch(() => {});
        return res.status(502).json({
          error: `Sumber media menolak permintaan (HTTP ${upstream.status}). Coba analisis ulang link atau pilih format lain.`,
        });
      }

      const contentRange = upstream.headers.get('content-range');
      const contentLength = upstream.headers.get('content-length');
      let totalBytes = entry.estimatedSizeBytes;
      if (contentRange) {
        const m = contentRange.match(/\/(\d+)/);
        if (m) totalBytes = Number(m[1]);
        res.setHeader('Content-Range', contentRange);
      }
      if (totalBytes) {
        res.setHeader('X-Total-Bytes', String(totalBytes));
      }
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }

      res.status(upstream.status);
      if (upstream.body) {
        const nodeStream = Readable.fromWeb(upstream.body as any);
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else if (!res.writableEnded) res.end();
        });
        res.on('close', () => {
          nodeStream.destroy();
        });
        return nodeStream.pipe(res);
      }
      return res.end();
    } catch (err: any) {
      if (!res.headersSent) {
        return res.status(500).json({ error: err?.message || 'Gagal mengalirkan media YouTube.' });
      }
      return res.end();
    }
  });
}
