import { ScreenRecordingItem } from '../types';

const DB_NAME = 'ytta_screen_recordings_db';
const DB_VERSION = 1;
const STORE_NAME = 'recordings';

function openRecordingsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak didukung di browser ini.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Gagal membuka database rekaman.'));
  });
}

export async function getAllRecordings(): Promise<ScreenRecordingItem[]> {
  const db = await openRecordingsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();

    req.onsuccess = () => {
      const items = (req.result as ScreenRecordingItem[]) || [];
      items.sort((a, b) => b.createdAt - a.createdAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error || new Error('Gagal memuat daftar rekaman.'));
    tx.oncomplete = () => db.close();
  });
}

export async function saveRecording(item: ScreenRecordingItem): Promise<void> {
  const db = await openRecordingsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(item);

    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('Gagal menyimpan hasil rekaman.'));
    tx.oncomplete = () => db.close();
  });
}

export async function updateRecordingTitle(id: string, title: string): Promise<void> {
  const db = await openRecordingsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);

    getReq.onsuccess = () => {
      const existing = getReq.result as ScreenRecordingItem | undefined;
      if (!existing) {
        resolve();
        return;
      }
      const putReq = store.put({ ...existing, title });
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error || new Error('Gagal memperbarui judul rekaman.'));
    };
    getReq.onerror = () => reject(getReq.error || new Error('Gagal membaca rekaman.'));
    tx.oncomplete = () => db.close();
  });
}

export async function deleteRecording(id: string): Promise<void> {
  const db = await openRecordingsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);

    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('Gagal menghapus rekaman.'));
    tx.oncomplete = () => db.close();
  });
}

export async function generateVideoThumbnail(blob: Blob): Promise<string | undefined> {
  if (typeof document === 'undefined' || !blob || blob.size === 0) return undefined;

  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Thumbnail timeout')), 3500);

      video.onloadeddata = () => {
        if (Number.isFinite(video.duration) && video.duration > 0.4) {
          video.currentTime = 0.35;
        } else {
          clearTimeout(timeout);
          resolve();
        }
      };

      video.onseeked = () => {
        clearTimeout(timeout);
        resolve();
      };

      video.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('Video load failed'));
      };

      video.src = url;
    });

    if (video.videoWidth === 0 || video.videoHeight === 0) {
      return undefined;
    }

    const canvas = document.createElement('canvas');
    const targetWidth = 400;
    const aspectRatio = video.videoHeight / video.videoWidth;
    canvas.width = targetWidth;
    canvas.height = Math.max(180, Math.round(targetWidth * aspectRatio));

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return undefined;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function getFileExtensionFromMime(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('mkv') || lower.includes('matroska')) return 'mkv';
  return 'webm';
}
