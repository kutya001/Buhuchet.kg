'use client';

import { Note } from '@buhuchet/ui';
import { useSyncExternalStore } from 'react';
import { maintenanceNow, subscribeMaintenance } from '../api-client';
import { useT } from '../l10n/provider';

/*
 * Полоса «Идут технические работы» (ТЗ «Доработки 06.12.2026», П19; аудит Н-69): на время выпуска с
 * миграциями сохранение отвечает 503, читать можно. Режим сайт узнаёт по заголовку `x-maintenance`
 * ответов API (`api-client.ts`): появился — полоса сверху, пропал — полоса уходит.
 */

const serverNone = () => null;

/** Полоса над экраном модуля, пока идут технические работы. */
export function MaintenanceBar() {
  const t = useT();
  const until = useSyncExternalStore(subscribeMaintenance, maintenanceNow, serverNone);
  if (!until) return null;
  return (
    <div data-maintenance="" role="status">
      <Note tone="warn" icon="clock" center>
        {t('shell.maintenance')}
      </Note>
    </div>
  );
}
