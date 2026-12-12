import type { FloorPlanDocument } from '../types/floorplan';

const DOC_STORAGE_KEY = 'roomgrid:doc:v1';
const DB_NAME = 'roomgrid_assets_db';
const DB_VERSION = 1;
const STORE_NAME = 'underlays';

const memoryBlobFallback = new Map<string, string>();

function openAssetDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveUnderlayBlob(id: string, dataUrl: string): Promise<void> {
  memoryBlobFallback.set(id, dataUrl);
  const db = await openAssetDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(dataUrl, id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadUnderlayBlob(id: string): Promise<string | null> {
  const cached = memoryBlobFallback.get(id);
  if (cached) return cached;

  const db = await openAssetDb();
  if (!db) return null;

  return new Promise<string | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : null;
        if (val) memoryBlobFallback.set(id, val);
        db.close();
        resolve(val);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteUnderlayBlob(id: string): Promise<void> {
  memoryBlobFallback.delete(id);
  const db = await openAssetDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('无法读取图片内容'));
      }
    };
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
}

function loadImageDimensions(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片格式不支持或已损坏'));
    img.src = src;
  });
}

export async function compressImageIfNeeded(
  file: File,
  maxDim = 2560,
): Promise<{ dataUrl: string; naturalWidth: number; naturalHeight: number }> {
  const rawUrl = await readFileAsDataUrl(file);
  const img = await loadImageDimensions(rawUrl);
  const { naturalWidth, naturalHeight } = img;

  const maxSide = Math.max(naturalWidth, naturalHeight);
  if (maxSide <= maxDim && file.size <= 2_500_000) {
    return { dataUrl: rawUrl, naturalWidth, naturalHeight };
  }

  const ratio = maxSide > maxDim ? maxDim / maxSide : 1;
  const targetW = Math.max(1, Math.round(naturalWidth * ratio));
  const targetH = Math.max(1, Math.round(naturalHeight * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: rawUrl, naturalWidth, naturalHeight };
  }

  ctx.drawImage(img, 0, 0, targetW, targetH);
  const mime =
    file.type === 'image/png' || file.type === 'image/webp'
      ? 'image/png'
      : 'image/jpeg';
  const dataUrl = canvas.toDataURL(mime, 0.9);
  return { dataUrl, naturalWidth: targetW, naturalHeight: targetH };
}

export function saveDocument(doc: FloorPlanDocument): boolean {
  try {
    localStorage.setItem(DOC_STORAGE_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

export function loadDocument(): FloorPlanDocument | null {
  try {
    const raw = localStorage.getItem(DOC_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FloorPlanDocument>;
    if (
      parsed &&
      parsed.schemaVersion === 1 &&
      Array.isArray(parsed.walls) &&
      Array.isArray(parsed.openings) &&
      Array.isArray(parsed.furniture) &&
      (parsed.unit === 'mm' || parsed.unit === 'cm' || parsed.unit === 'm')
    ) {
      return parsed as FloorPlanDocument;
    }
    return null;
  } catch {
    return null;
  }
}
