import {
  isJpeg,
  VIDEO_AUDIENCES,
  VIDEO_CHAPTER_TEXT_MAX,
  VIDEO_CHAPTER_TITLE_MAX,
  VIDEO_CUE_TEXT_MAX,
  VIDEO_DURATION_MAX,
  VIDEO_FIRST_ROLES,
  VIDEO_STEP_IDS_MAX,
  VIDEO_STEP_MAX,
  VIDEO_STEPS_MAX,
} from '@buhuchet/domain';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { platformFileKey, type Storage } from './storage';

/*
 * Готовые ролики для тестового стенда (решение заказчика 23.12.2026; docs/deviations.md п. О-231). Файлы
 * временно лежат в отдельной ветке репозитория продукта, шаги «Migrate test» переносят их в хранилище
 * и записи видео, потом ветка удаляется. В остальных запусках адреса нет (`loadStandVideosUrl`) — ничего
 * не происходит; нет ветки — тоже. На рабочий сайт те же ролики переносит отдельный запуск «Videos
 * production» — из названного коммита этой ветки (`loadProductionVideosUrl`, п. О-236).
 */

const FileName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** Тестовый стенд принимает файл до 50 МБ (предел файла в настройках его хранилища). */
export const STAND_VIDEO_MAX_BYTES = 50 * 1024 * 1024;
/**
 * Сколько хранилище стенда может занять вместе с роликами. С 24.12.2026 стенд — в платной организации
 * Supabase (в тарифе 100 ГБ на все проекты), свой предел нужен от ошибки в списке роликов.
 */
export const STAND_STORAGE_MAX_BYTES = 3 * 1024 * 1024 * 1024;
/**
 * То же для рабочего сайта: рядом с роликами лежат файлы организаций, их место растёт само. Предел —
 * пятая часть тарифа (100 ГБ на все проекты): ролики не займут место, нужное файлам организаций.
 */
export const PRODUCTION_STORAGE_MAX_BYTES = 20 * 1024 * 1024 * 1024;

const StandVideoItem = z.object({
  id: z.string().regex(/^vd-[a-z0-9-]{1,60}$/),
  title: z.string(),
  description: z.string(),
  kind: z.enum(['instr', 'pres']),
  module: z.string().nullable(),
  /** Вкладка модуля (прототип v229); нет — берётся по коду ролика (`STAND_VIDEO_TABS`). */
  tab: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,39}$/i)
    .nullable()
    .optional(),
  duration: z.number().int().positive().max(VIDEO_DURATION_MAX),
  // Пределы — как у столбцов `videos`: негодный список виден до первого файла.
  ord: z.number().int().min(0).max(100_000),
  landingOrd: z.number().int().positive().max(100_000).nullable(),
  /** «Для кого» и «Предлагать при первом входе» (прототип v220); нет — для всех, не предлагать. */
  audience: z.enum(VIDEO_AUDIENCES).optional(),
  first: z.enum(VIDEO_FIRST_ROLES).nullable().optional(),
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
      /** Шаги уроков, которые объясняет раздел; незнакомые коды отбросит запись видео. */
      stepIds: z.array(z.string().max(64)).max(VIDEO_STEP_IDS_MAX).optional(),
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

/**
 * Файл лежит под ключом переноса (`standVideoKeys`), а не под своим именем Админки: значит, в Админке
 * его не заменяли, и новый файл того же ролика можно ставить на его место.
 */
export const isStandVideoKey = (id: string, key: string | null): boolean =>
  key?.startsWith(platformFileKey('videos', `${id}-`)) ?? false;

/**
 * Скачивание с повтором: обрыв сети (и посреди файла — тело читается здесь же), 429 или 5xx у GitHub —
 * ещё попытки после пауз. Нужен рабочему сайту: упавший запуск заказчик одобрял бы заново.
 */
export function withRetry(get: Fetch, pausesMs: readonly number[] = [2_000, 10_000]): Fetch {
  const whole: Fetch = async (url) => {
    const res = await get(url);
    return new Response(await res.arrayBuffer(), { status: res.status });
  };
  return async (url) => {
    for (const pause of pausesMs) {
      const res = await whole(url).catch(() => null);
      if (res && res.status !== 429 && res.status < 500) return res;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
    return whole(url);
  };
}

/** Список роликов из ветки; нет ветки или списка — null. */
export async function readStandVideos(
  url: string,
  get: Fetch = fetch,
): Promise<StandVideosManifest | null> {
  const res = await get(`${url}/manifest.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Список роликов не прочитан: ${res.status}`);
  return StandVideosManifest.parse(await res.json());
}

/** Начало файла — как у проверок Админки: MP4 (`ftyp`) или JPEG. */
const isMp4 = (bytes: Uint8Array): boolean =>
  String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp';

async function download(
  url: string,
  { size, sha256, contentType }: { size: number; sha256: string; contentType: string },
  get: Fetch,
) {
  const res = await get(url);
  if (!res.ok) throw new Error(`Файл ролика не скачан: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Файл ролика не совпал со списком (размер или контрольная сумма)');
  }
  if (!(contentType === 'image/jpeg' ? isJpeg(bytes) : isMp4(bytes))) {
    throw new Error('Файл ролика — не MP4, или обложка — не JPEG');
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
  maxBytes: number = STAND_STORAGE_MAX_BYTES,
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
  if (used + need > maxBytes) {
    const mb = (n: number) => Math.ceil(n / 1024 / 1024);
    throw new Error(
      `В хранилище нет места для роликов: занято ${mb(used)} МБ, нужно ещё ${mb(need)} МБ, предел ${mb(maxBytes)} МБ`,
    );
  }
  for (const f of todo) {
    const bytes = await download(`${url}/${f.name}`, f, get);
    await storage.put(f.key, bytes, { contentType: f.contentType });
  }
  return { uploaded: todo.length, skipped: all.length - todo.length, used: used + need };
}
