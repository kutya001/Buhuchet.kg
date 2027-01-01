import {
  MonthClosedError,
  type IsoDate,
  type MonthAccess,
  type MonthSection,
  type YearMonth,
} from '@buhuchet/domain';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { closedMonths, monthClosings, orgSettings } from '../../schema';

/*
 * Закрытый месяц (доработки 01.01.2027, Н4, Н8, О1–О5; прототип mgmt-close.js `maShut`, `mcWhy`): ОДНА проверка для
 * всех методов записи — экран, Excel, массовые действия, ИИ и задачи получают один отказ.
 */

const lockKey = (month: YearMonth) =>
  sql`hashtextextended('month_close:' || app.current_org_id()::text || ':' || ${month}::text, 0)`;

/** Закрытие и открытие месяца: ждёт начатые записи этого месяца и не пускает новые до конца транзакции. */
export async function lockMonthForClosing(tx: Tx, month: YearMonth): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${lockKey(month)})`);
}

/** Разделы и месяцы, которые правит запись: дата операции, срок отчёта или задачи, месяц показателя. */
export type MonthGuard = { section: MonthSection } & (
  { dates: readonly (IsoDate | null | undefined)[] } | { month: YearMonth }
);

/** Какие из месяцев закрыты для раздела: документом закрытия (пока «Учёт» включён) или отчётом о списаниях. */
export async function closedOf(
  tx: Tx,
  section: MonthSection,
  months: readonly YearMonth[],
): Promise<YearMonth[]> {
  if (!months.length) return [];
  const firsts = months.map((m) => `${m}-01`);
  const shut = new Set<string>();
  const docs = await tx
    .select({ month: monthClosings.month, access: monthClosings.access })
    .from(monthClosings)
    .innerJoin(orgSettings, eq(orgSettings.orgId, monthClosings.orgId))
    .where(
      sql`${inArray(monthClosings.month, firsts)} and ${monthClosings.status} = 'closed' and (${orgSettings.features} ->> 'mgmt') = 'true'`,
    );
  for (const d of docs) {
    if (!(d.access as MonthAccess)[section]) shut.add(d.month.slice(0, 7));
  }
  // Прежнее «Закрыть месяц» («Финансы» → «Списания в бонус») держит деньги клиентов и у фирм с «Учётом».
  if (section === 'fin') {
    const old = await tx
      .select({ month: closedMonths.month })
      .from(closedMonths)
      .where(inArray(closedMonths.month, firsts));
    for (const d of old) shut.add(d.month.slice(0, 7));
  }
  return months.filter((m) => shut.has(m));
}

/**
 * Можно ли писать: все месяцы записи (у правки даты — прежней и новой) открыты для раздела. Зовут в той же
 * транзакции ДО записи: общая блокировка месяца не даёт закрыть его, пока запись не закончена. Закрыт —
 * `MonthClosedError` (409 `mgmt_month_closed`).
 */
export async function assertMonthOpen(tx: Tx, guard: MonthGuard): Promise<void> {
  const list =
    'month' in guard
      ? [guard.month]
      : guard.dates.flatMap((d) => (d ? [d.slice(0, 7) as YearMonth] : []));
  // По порядку: две записи с одними месяцами берут блокировки одинаково.
  const months = [...new Set(list)].sort();
  for (const m of months) {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${lockKey(m)})`);
  }
  const [shut] = await closedOf(tx, guard.section, months);
  if (shut) throw new MonthClosedError(guard.section, shut);
}
