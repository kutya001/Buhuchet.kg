import type { Db, DbHandle } from '@buhuchet/db';

/** Соединение словаря текстов, которое можно открыть заново (`ApiDeps.textsConnection`). */
export interface RenewableTexts {
  /** Текущее соединение. */
  readonly db: Db;
  /**
   * Сверка по соединению `failed` не дождалась ответа базы. Оно ещё текущее — закрыть его сразу, без
   * ожидания запросов, и открыть новое; уже заменено (его открыл заново другой словарь, например копия
   * зависимостей задачи) — ничего не закрывать. Возвращает текущее соединение.
   */
  renew(failed: Db): Db;
  close(): Promise<void>;
}

/**
 * Своё соединение словаря (`max: 1`), которое открывается заново, когда база на нём не ответила. У
 * postgres.js запрос, оборванный вместе с базой (её перезапуск, обрыв сети), может не получить ответа
 * никогда, а все следующие запросы встают в очередь за ним: словарь переставал отвечать до конца
 * процесса, и каждая задача по расписанию ждала его по 5 с (стенд 05.12.2026, docs/decisions.md
 * п. О-82). Старое соединение закрывается без ожидания — его зависший запрос получает ошибку
 * `CONNECTION_DESTROYED`. Объект один на процесс: копии зависимостей (`{ ...deps }`) делят его, а не
 * держат каждая своё соединение.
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
    renew(failed) {
      if (failed !== current.db) return current.db;
      const stale = current;
      current = open();
      stale.sql.end({ timeout: 0 }).catch(onCloseError);
      return current.db;
    },
    close: () => current.close(),
  };
}
