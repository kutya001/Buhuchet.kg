import {
  PRODUCTION_STORAGE_MAX_BYTES,
  readStandVideos,
  uploadStandVideos,
} from '@buhuchet/adapters/stand-videos';
import type { Storage } from '@buhuchet/adapters/storage';
import type { Db } from './client';
import { videos } from './schema';
import { checkStandVideos, seedStandVideos, type SeedReport } from './seed';

/**
 * Готовые ролики на рабочий сайт (docs/deviations.md п. О-236): за один запуск — файлы, потом записи.
 * Всё, что может остановить перенос, проверяется до первого файла: список, правила Админки и столбцы
 * `videos` (база старше кода — сначала выпуск). Записи — одной транзакцией и только когда лежат все
 * файлы: оборванный запуск зрителям ничего не показывает, повтор продолжает с того же места.
 */
export async function loadProductionVideos(
  db: Db,
  storage: Storage,
  url: string,
  get?: (url: string) => Promise<Response>,
): Promise<{ files: { uploaded: number; skipped: number }; videos: SeedReport }> {
  const list = await readStandVideos(url, get);
  if (!list) throw new Error('В этом коммите нет списка роликов (manifest.json)');
  if (!list.ready) throw new Error('Список роликов не отмечен готовым (ready)');
  checkStandVideos(list.items);
  await db.select().from(videos).limit(1);
  const { uploaded, skipped } = await uploadStandVideos(
    storage,
    url,
    list,
    get,
    PRODUCTION_STORAGE_MAX_BYTES,
  );
  return { files: { uploaded, skipped }, videos: await seedStandVideos(db, list.items) };
}
