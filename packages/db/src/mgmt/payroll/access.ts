import { sql } from 'drizzle-orm';
import type { Tx } from '../../client';

/**
 * Зарплата для обезличенного итога и задач по расписанию. Строки `pay_*` база показывает только владельцу, праву
 * payView и самому сотруднику (политики миграции 0223, `app.pay_access()`). Там, где нужен итог БЕЗ имён
 * (прибыль, долги, «Главное» с одним maView) или пишет задача системы, запрос заворачивают сюда: доступ открыт
 * только на время `fn` и снимается сразу после неё. Имён, сумм по людям и строк `pay_*` наружу из `fn` не отдавать.
 * Не запускать параллельно с другими запросами этого же `tx` (`Promise.all`): настройка действует на всю транзакцию.
 */
export async function withPayAccess<T>(tx: Tx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  // Вложенный вызов не закрывает доступ внешнему: возвращаем прежнее значение.
  const [row] = await tx.execute<{ was: string | null }>(
    sql`select current_setting('app.pay_access', true) as was`,
  );
  const was = row?.was ?? '';
  await tx.execute(sql`select set_config('app.pay_access', 'on', true)`);
  let result: T;
  try {
    result = await fn(tx);
  } catch (err) {
    // Транзакция после ошибки базы команд не принимает — настройка снимется вместе с ней; причина важнее.
    await tx.execute(sql`select set_config('app.pay_access', ${was}, true)`).catch(() => undefined);
    throw err;
  }
  await tx.execute(sql`select set_config('app.pay_access', ${was}, true)`);
  return result;
}
