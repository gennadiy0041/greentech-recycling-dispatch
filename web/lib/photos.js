// Фото бака в браузере: сжатие снимка с камеры телефона, хранение в IndexedDB и журнал фото по площадкам.
// Снимки не покидают устройство: и водитель, и диспетчер открывают одно и то же хранилище этого браузера.

import { photoPointKey, summarizePhotos } from '../../src/core/photos.js';

const DB_NAME = 'greentech-photos';
const STORE = 'photos';
const JOURNAL_KEY = 'greentech-dispatch/photo-journal';
const JOURNAL_LIMIT = 500;
const urls = new Map(); // `${id}:${kind}` → object URL: одно фото декодируется один раз

export const newPhotoId = () => `ph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/* --------------------------------------------------------------- примеры для демо */

// Настоящие дворовые контейнеры в городах Казахстана (Wikimedia Commons, CC BY-SA 4.0, см. web/assets/photos/CREDITS.md).
// Нужны, когда демо открыто на ноутбуке без камеры: снимок проходит тот же путь, что и фото с телефона.
export const SAMPLE_PHOTOS = [
  { src: 'web/assets/photos/bin-balkhash-overflowing.jpg', place: 'Балхаш', author: 'Nikolai Bulykin' },
  { src: 'web/assets/photos/bin-karaganda-yard.jpg', place: 'Караганда', author: 'Ilya Varlamov' },
  { src: 'web/assets/photos/bin-almaty-yard.jpg', place: 'Алматы', author: 'Nikolai Bulykin' },
];

/** Пример фото для точки с номером index: у разных точек смены — разные снимки. */
export async function samplePhotoFile(index) {
  const sample = SAMPLE_PHOTOS[((index % SAMPLE_PHOTOS.length) + SAMPLE_PHOTOS.length) % SAMPLE_PHOTOS.length];
  const res = await fetch(sample.src);
  if (!res.ok) throw new Error(`Пример фото не найден: ${sample.src}`);
  const blob = await res.blob();
  return {
    // Тип задаём сами: простой локальный сервер может отдать .jpg как application/octet-stream.
    file: new File([blob], sample.src.split('/').pop(), { type: 'image/jpeg' }),
    credit: `Пример для демо: ${sample.place}, фото ${sample.author} · Wikimedia Commons, CC BY-SA 4.0`,
  };
}

/* --------------------------------------------------------------- сжатие */

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* старый браузер или формат — пробуем через <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toJpeg(source, maxSide, quality) {
  const w = source.width;
  const h = source.height;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Снимок не удалось сжать'))), 'image/jpeg', quality),
  );
}

/** Снимок камеры (3–8 МБ) → полноразмерное фото до 1280 px (~150 КБ) и миниатюра до 240 px. */
export async function compressPhoto(file) {
  const source = await decode(file);
  const [full, thumb] = await Promise.all([toJpeg(source, 1280, 0.72), toJpeg(source, 240, 0.7)]);
  source.close?.();
  return { full, thumb };
}

/* --------------------------------------------------------------- IndexedDB */

let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(mode, run) {
  const conn = await db();
  return new Promise((resolve, reject) => {
    const t = conn.transaction(STORE, mode);
    const req = run(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const savePhoto = (rec) => tx('readwrite', (s) => s.put(rec));
export const getPhoto = (id) => tx('readonly', (s) => s.get(id));
export const deletePhoto = (id) => {
  for (const kind of ['thumb', 'full']) {
    const url = urls.get(`${id}:${kind}`);
    if (url) URL.revokeObjectURL(url);
    urls.delete(`${id}:${kind}`);
  }
  return tx('readwrite', (s) => s.delete(id));
};

/* --------------------------------------------------------------- показ */

export async function photoUrl(id, kind = 'thumb') {
  const key = `${id}:${kind}`;
  if (urls.has(key)) return urls.get(key);
  const rec = await getPhoto(id);
  const blob = rec?.[kind] ?? rec?.full;
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urls.set(key, url);
  return url;
}

/** Подставляет снимки в <img data-photo="id" data-kind="thumb|full"> после отрисовки строкой. */
export function hydratePhotos(root = document) {
  root.querySelectorAll('img[data-photo]:not([src])').forEach((img) => {
    photoUrl(img.dataset.photo, img.dataset.kind || 'thumb')
      .then((url) => {
        if (url) img.src = url;
        else img.classList.add('is-missing');
      })
      .catch(() => img.classList.add('is-missing'));
  });
}

/* --------------------------------------------------------------- журнал площадок */

export function readJournal() {
  try {
    const list = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeJournal(list) {
  try {
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(list.slice(-JOURNAL_LIMIT)));
  } catch {
    /* хранилище недоступно — журнал не ведём */
  }
}

/** Запись о вывозе с фото: площадка, отметка заполнения, машина, время. */
export function addToJournal({ point, photo, truckId, shift }) {
  const list = readJournal().filter((e) => e.photoId !== photo.id);
  list.push({
    photoId: photo.id,
    key: photoPointKey(point),
    pointId: point.id,
    name: point.name ?? '',
    level: photo.level,
    at: photo.at,
    truckId,
    shift: shift ?? '',
  });
  writeJournal(list);
}

export function removeFromJournal(photoId) {
  const list = readJournal();
  const next = list.filter((e) => e.photoId !== photoId);
  if (next.length !== list.length) writeJournal(next);
}

/** Сводка по фото для каждой точки смены: Map(ключ площадки → summarizePhotos). */
export function photoHints(points) {
  const byKey = new Map();
  for (const e of readJournal()) (byKey.get(e.key) ?? byKey.set(e.key, []).get(e.key)).push(e);
  const out = new Map();
  for (const p of points ?? []) {
    const key = photoPointKey(p);
    const summary = summarizePhotos(byKey.get(key));
    if (summary) out.set(key, summary);
  }
  return out;
}
