import { sql } from 'drizzle-orm';
import type { Db, Tx } from './client';

/**
 * Вид работы — свой предел времени каждого запроса к базе в транзакции (`statement_timeout`):
 * `request` — обычные методы и списки (поиск, фильтры, группы), `export` — выгрузка «В Excel»,
 * `job` — задачи по расписанию и worker. Запрос дольше предела база прерывает (`queryTimedOut`),
 * а пользователь видит «Запрос выполнялся слишком долго» (docs/decisions.md, п. 38).
 */
export type QueryKind = 'request' | 'export' | 'job';

/**
 * Пределы в миллисекундах. Задачи — 4 минуты: функция Vercel, которая их запускает, живёт не дольше
 * 300 с, и задача должна упасть с записью в журнал раньше, чем платформа её оборвёт.
 */
export const QUERY_TIMEOUT_MS: Readonly<Record<QueryKind, number>> = {
  request: 15_000,
  export: 60_000,
  job: 240_000,
};

/**
 * Предел простоя открытой транзакции (`idle_in_transaction_session_timeout`), миллисекунды. Транзакция,
 * которая держит соединение и дольше этого ничего не выполняет, зависла: ждёт то, чего не дождётся
 * (например, свободное соединение пула, занятого такими же транзакциями, docs/decisions.md п. О-46).
 * База закрывает её соединение — транзакция откатывается, метод отвечает ошибкой, пул освобождается
 * сам, а не стоит до перезапуска сайта (п. О-48). Обычная транзакция между запросами простаивает
 * миллисекунды; предел берётся с большим запасом. Хранилище, Telegram и другие внешние вызовы внутри
 * транзакции не ждём: данные для них готовим до неё или после.
 */
export const IDLE_IN_TRANSACTION_TIMEOUT_MS: Readonly<Record<QueryKind, number>> = {
  request: 30_000,
  export: 60_000,
  job: 240_000,
};

export interface OrgContext {
  orgId: string;
  userId?: string | null;
  /** Вид работы — предел времени запросов; по умолчанию `request`. */
  kind?: QueryKind;
  /** Действие сделано через ИИ сотрудника: история и статусы получают пометку «через ИИ» (`app.via`). */
  via?: 'ai' | 'ai_undo';
}

/**
 * Транзакция от имени организации: задаёт `app.org_id` и `app.user_id` (как SET LOCAL),
 * по которым работают политики RLS, пределы времени по виду работы — запроса и простоя транзакции — и
 * выключает JIT-компиляцию запросов (`timeoutSetting`).
 * Все запросы к данным организаций идут только так.
 */
export async function withOrgContext<T>(
  db: Db,
  ctx: OrgContext,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.org_id', ${ctx.orgId}, true), set_config('app.user_id', ${ctx.userId ?? ''}, true), ${timeoutSetting(ctx.kind)}`,
    );
    if (ctx.via) await markVia(tx, ctx.via);
    return fn(tx);
  });
}

/**
 * Пометить транзакцию «через Telegram» или «через ИИ»: записи истории (`audit_log`, `status_history`),
 * сделанные в ней, получают `via` значением столбца по умолчанию.
 */
export async function markVia(tx: Tx, via: ChangeVia): Promise<void> {
  await tx.execute(sql`select set_config('app.via', ${via}, true)`);
}

/**
 * `set_config` до конца транзакции: пределы времени (запроса и простоя между запросами) и выключенная
 * JIT-компиляция запросов PostgreSQL (`jit`).
 *
 * JIT выключен, потому что запрос списка с подзапросами в каждой строке (отчёты: ставка, оплата, история
 * статусов) — это сотни выражений, и база компилирует их при каждом запросе: при оценке стоимости выше
 * `jit_above_cost` (100 000) — около 0,5 с сверх 0,1 с работы, а выше `jit_optimize_above_cost` (500 000,
 * поиск по всем столбцам в организации от ≈660 отчётов) — около 10 с, и запрос упирается в предел 15 с
 * (503 `query_timeout`; ночной прогон 21.12.2026, docs/decisions.md п. О-107, docs/typical-mistakes.md
 * № 158). Наши запросы короткие, выигрыша от компиляции у них нет. Действует и на запросы пользователя
 * в «Витрине данных» и консоли запросов: их транзакции (`datamart-run.ts`) открывают те же обёртки, а
 * включить JIT обратно запрос не может (`set_config` в «Витрине» запрещён правилами SQL).
 */
export function timeoutSetting(kind: QueryKind = 'request') {
  return sql`set_config('statement_timeout', ${String(QUERY_TIMEOUT_MS[kind])}, true), set_config('idle_in_transaction_session_timeout', ${String(IDLE_IN_TRANSACTION_TIMEOUT_MS[kind])}, true), set_config('jit', 'off', true)`;
}

/** Откуда сделано изменение, если не с экрана (`app.via`): «через Telegram», «через ИИ», отмена изменения ИИ. */
export type ChangeVia = 'telegram' | 'ai' | 'ai_undo';
export const changeVia = (via: string | null): ChangeVia | null =>
  via === 'telegram' || via === 'ai' || via === 'ai_undo' ? via : null;
