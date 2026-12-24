import { parseArgs } from 'node:util';
import {
  loadDatabaseConfig,
  loadProductionVideosUrl,
  loadStorageConfig,
} from '@buhuchet/adapters/config';
import { safeErrorMessage } from '@buhuchet/adapters/logger';
import { createS3Storage } from '@buhuchet/adapters/storage';
import { createDb } from '../client';
import { loadProductionVideos } from '../production-videos';

// Готовые ролики на рабочий сайт (docs/deviations.md п. О-236): `pnpm db:production-videos --commit <SHA>`.
// Работает только в запуске GitHub «Videos production» с одобрения заказчика; локально — отказ.
const { values } = parseArgs({ options: { commit: { type: 'string' } } });
const url = loadProductionVideosUrl(values.commit ?? '');
if (!url) {
  console.error(
    'Ролики на рабочий сайт переносит только запуск GitHub «Videos production» с полным SHA коммита.',
  );
  process.exit(1);
}
const config = loadDatabaseConfig();
if (!config.DATABASE_ADMIN_URL) {
  console.error('Нужен DATABASE_ADMIN_URL (владелец схемы).');
  process.exit(1);
}
const handle = createDb(config.DATABASE_ADMIN_URL, {
  max: 1,
  applicationName: 'buhuchet-videos',
  caCert: config.DATABASE_CA_CERT,
});
try {
  const storage = createS3Storage(loadStorageConfig());
  console.log(JSON.stringify(await loadProductionVideos(handle.db, storage, url), null, 2));
} catch (error) {
  // Журнал запуска открыт всем: только текст ошибки — без параметров запроса и полей хранилища.
  console.error(`Ролики не перенесены: ${safeErrorMessage(error)}`);
  process.exitCode = 1;
} finally {
  await handle.close();
}
