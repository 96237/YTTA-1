import { YouTubeDownloadItem } from '../types';

const DB_NAME = 'ytta_youtube_downloads_db';
const DB_VERSION = 1;
const STORE_NAME = 'youtube_downloads';

function openYouTubeDB(): Promise<IDBDatabase> {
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
    request.onerror = () =>
      reject(request.error || new Error('Gagal membuka database unduhan YouTube.'));
  });
}

export async function getAllYouTubeDownloads(): Promise<YouTubeDownloadItem[]> {
  const db = await openYouTubeDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();

    req.onsuccess = () => {
      const items = (req.result as YouTubeDownloadItem[]) || [];
      items.sort((a, b) => b.createdAt - a.createdAt);
      resolve(items);
    };
    req.onerror = () =>
      reject(req.error || new Error('Gagal memuat daftar unduhan YouTube.'));
    tx.oncomplete = () => db.close();
  });
}

export async function saveYouTubeDownload(item: YouTubeDownloadItem): Promise<void> {
  const db = await openYouTubeDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(item);

    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error('Gagal menyimpan unduhan YouTube ke browser.'));
    tx.oncomplete = () => db.close();
  });
}

export async function updateYouTubeDownloadTitle(id: string, title: string): Promise<void> {
  const db = await openYouTubeDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);

    getReq.onsuccess = () => {
      const existing = getReq.result as YouTubeDownloadItem | undefined;
      if (!existing) {
        resolve();
        return;
      }
      const putReq = store.put({ ...existing, title });
      putReq.onsuccess = () => resolve();
      putReq.onerror = () =>
        reject(putReq.error || new Error('Gagal memperbarui judul unduhan.'));
    };
    getReq.onerror = () =>
      reject(getReq.error || new Error('Gagal membaca data unduhan.'));
    tx.oncomplete = () => db.close();
  });
}

export async function deleteYouTubeDownload(id: string): Promise<void> {
  const db = await openYouTubeDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);

    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error('Gagal menghapus unduhan YouTube.'));
    tx.oncomplete = () => db.close();
  });
}

// Identical export mechanism to RecordingsPanel.tsx: Object URL + <a download>
export function triggerBlobFileDownload(blob: Blob, title: string, ext: string): void {
  const url = URL.createObjectURL(blob);
  const safeName = (title || 'youtube-media')
    .replace(/[^a-zA-Z0-9-_ ]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName || 'youtube-media'}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function fetchYouTubeThumbnailDataUrl(videoId: string): Promise<string | undefined> {
  if (!videoId) return undefined;
  try {
    const res = await fetch(`/api/youtube/thumbnail?id=${encodeURIComponent(videoId)}`);
    if (!res.ok) return undefined;
    const blob = await res.blob();
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

export function isYouTubeUrl(url: string): boolean {
  if (!url) return false;
  return /^(https?:\/\/)?(www\.|m\.|music\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(
    url.trim()
  );
}
