import {
  VIDEO_CHAPTER_TEXT_MAX,
  VIDEO_CHAPTER_TITLE_MAX,
  VIDEO_CUE_TEXT_MAX,
  VIDEO_STEP_MAX,
  VIDEO_STEPS_MAX,
} from '@buhuchet/domain';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { platformFileKey, type Storage } from './storage';

/*
 * Готовые ролики для тестового стенда (решение заказчика 23.12.2026; docs/deviations.md п. О-231). Файлы
 * временно лежат приложениями предварительного выпуска в репозитории продукта, шаги «Migrate test»
 * переносят их в хранилище и записи видео, потом выпуск удаляется. На рабочем сайте и в остальных
 * запусках адреса нет (`loadStandVideosUrl`) — ничего не происходит; нет выпуска — тоже.
 */

const FileName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** Тестовый стенд принимает файл до 50 МБ (предел бесплатного хранилища). */
export const STAND_VIDEO_MAX_BYTES = 50 * 1024 * 1024;
/** Всего в хранилище стенда — 1 ГБ; запас — на файлы, которые загрузят люди. */
export const STAND_STORAGE_MAX_BYTES = 950 * 1024 * 1024;

const StandVideoItem = z.object({
  id: z.string().regex(/^vd-[a-z0-9-]{1,60}$/),
  title: z.string(),
  description: z.string(),
  kind: z.enum(['instr', 'pres']),
  module: z.string().nullable(),
  duration: z.number().int().positive(),
  ord: z.number().int().min(0),
  landingOrd: z.number().int().positive().nullable(),
  file: FileName,
  size: z.number().int().positive().max(STAND_VIDEO_MAX_BYTES),
  sha256: Sha256,
  cover: FileName,
  coverSize: z
    .number()
    .int()
    .positive()
    .max(1024 * 1024),
  coverSha256: Sha256,
  chapters: z.array(
    z.object({
      start: z.number().min(0),
      title: z.string().trim().min(1).max(VIDEO_CHAPTER_TITLE_MAX),
      text: z.string().trim().min(1).max(VIDEO_CHAPTER_TEXT_MAX),
      steps: z.array(z.string().trim().min(1).max(VIDEO_STEP_MAX)).max(VIDEO_STEPS_MAX),
    }),
  ),
  cues: z.array(
    z.object({
      start: z.number().min(0),
      end: z.number().min(0),
      text: z.string().trim().min(1).max(VIDEO_CUE_TEXT_MAX),
    }),
  ),
});
export type StandVideoItem = z.infer<typeof StandVideoItem>;

const StandVideosManifest = z.object({
  /** false — только перенести файлы; true — файлы уже в хранилище, можно заводить записи видео. */
  ready: z.boolean(),
  items: z.array(StandVideoItem).min(1).max(30),
});
export type StandVideosManifest = z.infer<typeof StandVideosManifest>;

type Fetch = (url: string) => Promise<Response>;

/** Ключи файла и обложки: из кода видео и содержимого — повтор ничего не дублирует. */
export const standVideoKeys = (item: StandVideoItem) => ({
  file: platformFileKey('videos', `${item.id}-${item.sha256.slice(0, 12)}`),
  cover: platformFileKey('video-covers', `${item.id}-${item.coverSha256.slice(0, 12)}`),
});

/** Список роликов из выпуска; нет выпуска или списка — null. */
export async function readStandVideos(
  url: string,
  get: Fetch = fetch,
): Promise<StandVideosManifest | null> {
  const res = await get(`${url}/manifest.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Список роликов стенда не прочитан: ${res.status}`);
  return StandVideosManifest.parse(await res.json());
}

async function download(url: string, size: number, sha256: string, get: Fetch) {
  const res = await get(url);
  if (!res.ok) throw new Error(`Файл ролика не скачан: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Файл ролика не совпал со списком (размер или контрольная сумма)');
  }
  return bytes;
}

async function usedBytes(storage: Storage): Promise<{ used: number; sizes: Map<string, number> }> {
  const sizes = new Map<string, number>();
  let used = 0;
  let after: string | null = null;
  do {
    const page: Awaited<ReturnType<Storage['list']>> = await storage.list('', after ?? undefined);
    for (const o of page.items) {
      used += o.size;
      sizes.set(o.key, o.size);
    }
    after = page.next;
  } while (after);
  return { used, sizes };
}

/**
 * Перенести файлы роликов в хранилище. Сначала считается занятое место: не помещаются все — не
 * переносится ни один. Файл, который уже лежит целиком, пропускается; чужие файлы не удаляются.
 */
export async function uploadStandVideos(
  storage: Storage,
  url: string,
  manifest: StandVideosManifest,
  get: Fetch = fetch,
): Promise<{ uploaded: number; skipped: number; used: number }> {
  const { used, sizes } = await usedBytes(storage);
  const all = manifest.items.flatMap((item) => {
    const keys = standVideoKeys(item);
    return [
      {
        key: keys.file,
        name: item.file,
        size: item.size,
        sha256: item.sha256,
        contentType: 'video/mp4',
      },
      {
        key: keys.cover,
        name: item.cover,
        size: item.coverSize,
        sha256: item.coverSha256,
        contentType: 'image/jpeg',
      },
    ];
  });
  const todo = all.filter((f) => sizes.get(f.key) !== f.size);
  const need = todo.reduce((sum, f) => sum + f.size, 0);
  if (used + need > STAND_STORAGE_MAX_BYTES) {
    const mb = (n: number) => Math.ceil(n / 1024 / 1024);
    throw new Error(
      `В хранилище стенда нет места для роликов: занято ${mb(used)} МБ, нужно ещё ${mb(need)} МБ, предел ${mb(STAND_STORAGE_MAX_BYTES)} МБ`,
    );
  }
  for (const f of todo) {
    const bytes = await download(`${url}/${f.name}`, f.size, f.sha256, get);
    await storage.put(f.key, bytes, { contentType: f.contentType });
  }
  return { uploaded: todo.length, skipped: all.length - todo.length, used: used + need };
}
