import {
  MonthClosedError,
  closedFromText,
  closedReportMoveAllowed,
  closedValueLocked,
  firstOpenMonth,
  monthsOf,
  sectionClosed,
  type ClosedMonth,
  type ClosingSection,
  type IsoDate,
  type ReportStatus,
  type YearMonth,
} from '@buhuchet/domain';
import { notInArray, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';

/*
 * Закрытый месяц «Учёта» — ЕДИНСТВЕННАЯ проверка для всех методов записи платформы (правила v229 Н6, Н7, Н7а;
 * docs/mgmt-closed-month.md — список мест). Экран, массовые действия, бот, ИИ, импорт и расписание пишут через
 * функции @buhuchet/db, поэтому отказ у всех один: `MonthClosedError` → 409 `mgmt_month_closed`.
 *
 * Гонка «закрывают и пишут сразу»: запись держит до конца транзакции общую блокировку организации, закрытие —
 * исключительную (`lockClosing`). Пока блокировка взята, набор закрытых месяцев не меняется, поэтому он читается
 * один раз за транзакцию.
 */

const LOCK_KEY = sql`hashtextextended('mgmt-closing:' || app.current_org_id()::text, 0)`;

/** Закрытые месяцы транзакции: что и где уже нельзя менять. */
export class MonthLock {
  constructor(private readonly months: ReadonlyMap<YearMonth, ClosedMonth>) {}

  /** Ни одного закрытого месяца (или «Учёт» выключен): проверять нечего. */
  get none(): boolean {
    return this.months.size === 0;
  }

  get(month: YearMonth): ClosedMonth | undefined {
    return this.months.get(month);
  }

  /** Раздел закрыт в месяце этой даты. */
  shut(section: ClosingSection, date: IsoDate | YearMonth | null | undefined): boolean {
    return !!date && sectionClosed(this.months.get(date.slice(0, 7)), section);
  }

  /** Закрытые в разделе месяцы, по порядку. */
  shutMonths(section: ClosingSection): YearMonth[] {
    return [...this.months.keys()].filter((m) => this.shut(section, m)).sort();
  }

  /** Условие запроса «дата не в закрытом месяце»: системная правка закрытое пропускает. */
  openSql(section: ClosingSection, date: AnyColumn): SQL | undefined {
    const months = this.shutMonths(section);
    return months.length ? notInArray(sql`to_char(${date}, 'YYYY-MM')`, months) : undefined;
  }

  /** Отказ, если хоть одна дата — в закрытом месяце. */
  assert(
    section: ClosingSection,
    ...dates: readonly (IsoDate | YearMonth | null | undefined)[]
  ): void {
    if (this.none) return;
    for (const m of monthsOf(dates))
      if (this.shut(section, m)) throw new MonthClosedError(section, m);
  }

  /** Отказ, если закрытый месяц лежит между двумя датами (сдвиг даты начала обслуживания). */
  assertBetween(section: ClosingSection, a: IsoDate, b: IsoDate): void {
    const [from, to] = [a.slice(0, 7), b.slice(0, 7)].sort() as [YearMonth, YearMonth];
    const m = this.shutMonths(section).find((x) => x >= from && x <= to);
    if (m) throw new MonthClosedError(section, m);
  }

  /** Отчёт: прежние версии не проверяются — уточнённый отчёт заменяет их и после закрытия (Н7). */
  reportShut(r: { dueDate: IsoDate; superseded: boolean }): boolean {
    return !r.superseded && this.shut('rep', r.dueDate);
  }

  assertReport(r: { dueDate: IsoDate; superseded: boolean }): void {
    if (this.reportShut(r)) throw new MonthClosedError('rep', r.dueDate.slice(0, 7));
  }

  /** Смена статуса отчёта: в закрытом месяце — только отказ органа и повторная сдача (Н7а). */
  assertReportMove(
    r: { dueDate: IsoDate; superseded: boolean; status: ReportStatus },
    to: ReportStatus,
  ): void {
    if (!closedReportMoveAllowed(r.status, to)) this.assertReport(r);
  }

  /** Внесённый до закрытия показатель; пустой внести можно. */
  valueShut(month: YearMonth, row: { value: number | null; updatedAt: Date } | undefined): boolean {
    const c = this.months.get(month);
    if (!c || !sectionClosed(c, 'kpi') || !row) return false;
    return closedValueLocked(row.value === null ? null : row.updatedAt, c.closedAt);
  }

  /** Первый месяц, с которого раздел ещё можно менять; закрытых нет — null. */
  from(section: ClosingSection): YearMonth | null {
    return firstOpenMonth(this.shutMonths(section));
  }

  /** Отказ для правок «с месяца …», которые меняют и все месяцы после него. */
  assertFrom(section: ClosingSection, month: YearMonth | null | undefined): void {
    const min = this.from(section);
    if (!min || !month || month.slice(0, 7) >= min) return;
    throw new MonthClosedError(section, this.shutMonths(section).pop()!, closedFromText(min));
  }
}

const cache = new WeakMap<object, Promise<MonthLock>>();

async function read(tx: Tx): Promise<MonthLock> {
  const [on] = await tx.execute<{ on: boolean }>(
    sql`select coalesce((select (features ->> 'mgmt')::boolean from org_settings where org_id = app.current_org_id()), false) as on`,
  );
  if (!on?.on) return new MonthLock(new Map());
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${LOCK_KEY})`);
  return new MonthLock(await readClosedMonths(tx));
}

/** Закрытые месяцы с разделами, открытыми владельцем; без блокировки — для показа. */
export async function readClosedMonths(tx: Tx): Promise<Map<YearMonth, ClosedMonth>> {
  const rows = await tx.execute<{
    month: string;
    closed_at: Date | string;
    access: Record<string, unknown> | null;
  }>(
    sql`select to_char(month, 'YYYY-MM') as month, closed_at, access from month_closings where org_id = app.current_org_id() and status = 'closed'`,
  );
  return new Map(
    rows.map((r) => [
      r.month,
      {
        month: r.month,
        closedAt: new Date(r.closed_at),
        open: new Set(Object.keys(r.access ?? {}) as ClosingSection[]),
      },
    ]),
  );
}

/** Закрытые месяцы для записи: берётся один раз за транзакцию, вместе с общей блокировкой. */
export function monthLock(tx: Tx): Promise<MonthLock> {
  let p = cache.get(tx);
  if (!p) {
    p = read(tx);
    cache.set(tx, p);
  }
  return p;
}

/** Запись с датами `dates` в разделе `section`: месяц закрыт — `MonthClosedError`, транзакция откатывается. */
export async function assertMonthOpen(
  tx: Tx,
  o: { section: ClosingSection } & (
    { dates: readonly (IsoDate | YearMonth | null | undefined)[] } | { month: YearMonth }
  ),
): Promise<void> {
  (await monthLock(tx)).assert(o.section, ...('month' in o ? [o.month] : o.dates));
}

/** Закрытие не дождалось начатых записей: повторить. */
export class ClosingBusyError extends Error {
  readonly code = 'month_closing_busy';

  constructor() {
    super('month_closing_busy');
    this.name = 'ClosingBusyError';
  }
}

/**
 * Исключительная блокировка закрытия, открытия и доступа по разделам. Берётся попытками, без очереди: записи,
 * которые уже идут, не встают за ней и не ждут её по кругу.
 */
export async function lockClosing(tx: Tx, tries = 50): Promise<void> {
  for (let i = 0; i < tries; i++) {
    const [row] = await tx.execute<{ ok: boolean }>(
      sql`select pg_try_advisory_xact_lock(${LOCK_KEY}) as ok`,
    );
    if (row?.ok) {
      cache.delete(tx);
      return;
    }
    await tx.execute(sql`select pg_sleep(0.1)`);
  }
  throw new ClosingBusyError();
}
