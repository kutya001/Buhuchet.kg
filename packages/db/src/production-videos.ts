import {
  PRODUCTION_STORAGE_MAX_BYTES,
  readStandVideos,
  uploadStandVideos,
  withRetry,
} from '@buhuchet/adapters/stand-videos';
import type { Storage } from '@buhuchet/adapters/storage';
import { inArray } from 'drizzle-orm';
import type { Db } from './client';
import { videos } from './schema';
import { checkStandVideos, seedStandVideos, standVideoKept, type SeedReport } from './seed';

/**
 * Готовые ролики на рабочий сайт (docs/deviations.md п. О-236): за один запуск — файлы, потом записи.
 * Всё, что может остановить перенос, проверяется до первого файла: список, правила Админки и столбцы
 * `videos` (база старше кода — сначала выпуск). Записи — одной транзакцией и только когда лежат все
 * файлы: оборванный запуск зрителям ничего не показывает, повтор продолжает с того же места. Ролик,
 * который остаётся как есть (`standVideoKept`), файлов не требует.
 */
export async function loadProductionVideos(
  db: Db,
  storage: Storage,
  url: string,
  get: (url: string) => Promise<Response> = withRetry(fetch),
): Promise<{ files: { uploaded: number; skipped: number }; videos: SeedReport }> {
  const list = await readStandVideos(url, get);
  if (!list) throw new Error('В этом коммите нет списка роликов (manifest.json)');
  if (!list.ready) throw new Error('Список роликов не отмечен готовым (ready)');
  checkStandVideos(list.items);
  const ids = list.items.map((item) => item.id);
  const before = new Map(
    (await db.select().from(videos).where(inArray(videos.id, ids))).map((row) => [row.id, row]),
  );
  const items = list.items.filter((item) => {
    const row = before.get(item.id);
    return !row || !standVideoKept(row, item);
  });
  const { uploaded, skipped } = await uploadStandVideos(
    storage,
    url,
    { ...list, items },
    get,
    PRODUCTION_STORAGE_MAX_BYTES,
  );
  return { files: { uploaded, skipped }, videos: await seedStandVideos(db, list.items) };
}
