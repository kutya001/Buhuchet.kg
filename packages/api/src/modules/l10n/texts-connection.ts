import type { Db, DbHandle } from '@buhuchet/db';

/** Соединение словаря текстов, которое можно открыть заново (`ApiDeps.renewTextsDb`). */
export interface RenewableTexts {
  /** Текущее соединение. */
  readonly db: Db;
  /** Закрыть текущее соединение сразу, без ожидания его запросов, и открыть новое. */
  renew(): Db;
  close(): Promise<void>;
}

/**
 * Своё соединение словаря (`max: 1`), которое после неудачной сверки открывается заново. У postgres.js
 * запрос, оборванный вместе с базой (её перезапуск, обрыв сети), может не получить ответа никогда, а
 * все следующие запросы встают в очередь за ним: словарь переставал отвечать до конца процесса, и
 * каждая задача по расписанию ждала его по 5 с (стенд 05.12.2026, docs/decisions.md п. О-82). Старое
 * соединение закрывается без ожидания — его зависший запрос получает ошибку `CONNECTION_DESTROYED`.
 */
export function renewableTexts(
  open: () => DbHandle,
  onCloseError: (err: unknown) => void,
): RenewableTexts {
  let current = open();
  return {
    get db() {
      return current.db;
    },
    renew() {
      const stale = current;
      current = open();
      stale.sql.end({ timeout: 0 }).catch(onCloseError);
      return current.db;
    },
    close: () => current.close(),
  };
}
