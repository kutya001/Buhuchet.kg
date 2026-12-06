import { parseArgs } from 'node:util';
import { loadDatabaseConfig } from '@buhuchet/adapters/config';
import { serializeError } from '@buhuchet/adapters/logger';
import { createDb } from '../client';
import { setMaintenance } from '../maintenance';

// Служебная команда: режим технических работ (ТЗ «Доработки 06.12.2026», П19; аудит Н-69). Пока он
// включён, сайт отвечает на сохранение 503 «Идут технические работы…», читать можно, сверху полоса.
// - `pnpm db:maintenance --on [--minutes 20]` — включить (по умолчанию на 20 минут; срок истекает сам,
//   если выпуск оборвался);
// - `pnpm db:maintenance --off` — выключить.
// Зовёт release-production.yml до и после миграций; нужен DATABASE_ADMIN_URL (владелец схемы).
const { values } = parseArgs({
  options: {
    on: { type: 'boolean' },
    off: { type: 'boolean' },
    minutes: { type: 'string' },
  },
});
const DEFAULT_MINUTES = 20;
const MAX_MINUTES = 120;
const minutes = Number(values.minutes ?? DEFAULT_MINUTES);
if (
  values.on === values.off ||
  !Number.isInteger(minutes) ||
  minutes < 1 ||
  minutes > MAX_MINUTES
) {
  console.error(
    `Укажите --on [--minutes 1…${MAX_MINUTES}] или --off: pnpm db:maintenance --on --minutes 20`,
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
  applicationName: 'buhuchet-maintenance',
  caCert: config.DATABASE_CA_CERT,
});
try {
  const until = await setMaintenance(handle.db, values.on ? minutes : 0);
  console.log(
    until
      ? `Технические работы включены до ${until.toISOString()} (UTC).`
      : 'Технические работы выключены.',
  );
} catch (error) {
  console.error(
    `Не удалось сменить режим технических работ:\n${JSON.stringify(serializeError(error), null, 2)}`,
  );
  process.exitCode = 1;
} finally {
  await handle.close();
}
