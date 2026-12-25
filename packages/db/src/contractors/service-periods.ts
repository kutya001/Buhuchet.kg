import { periodsWithoutOff, type ServicePeriod, type YearMonth } from '@buhuchet/domain';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { contractorFeeMonths, contractors, contractorServicePeriods } from '../schema';

/** Период обслуживания из базы: с причиной приостановки, которая начинается после него. */
export interface ServicePeriodRow extends ServicePeriod {
  pauseReason: string;
}

/** «2026-10-01» → «2026-10». */
const monthOfDate = (d: string): YearMonth => d.slice(0, 7);
/** «2026-10» → «2026-10-01». */
export const dateOfMonth = (m: YearMonth) => `${m}-01`;

/**
 * Контрагент обслуживается или обслуживался: постоянный либо разовый, переведённый из постоянных, — у него остались
 * периоды, а с ними начисления, долг, отчёты и показатели прежних месяцев (доработки 25.12.2026, часть 2, П2;
 * правило `neverServed` домена). Запрос — из `contractors`.
 */
export const everServed = (): SQL<boolean> =>
  sql<boolean>`("contractors"."kind" <> 'oneoff' or exists (select 1 from ${contractorServicePeriods} sp where sp.contractor_id = "contractors"."id" and sp.to_month is not null))`;

/** Периоды обслуживания контрагентов по порядку (нет периодов — пустой список). */
export async function servicePeriodsOf(
  tx: Tx,
  contractorIds: readonly string[],
): Promise<Map<string, ServicePeriodRow[]>> {
  const out = new Map<string, ServicePeriodRow[]>(contractorIds.map((id) => [id, []]));
  if (contractorIds.length === 0) return out;
  const rows: {
    contractorId: string;
    fromMonth: string;
    toMonth: string | null;
    pauseReason: string;
  }[] = [];
  // Пачками: у postgres.js не больше 65 535 параметров в запросе.
  const ids = [...new Set(contractorIds)];
  for (let i = 0; i < ids.length; i += 10_000) {
    rows.push(
      ...(await tx
        .select({
          contractorId: contractorServicePeriods.contractorId,
          fromMonth: contractorServicePeriods.fromMonth,
          toMonth: contractorServicePeriods.toMonth,
          pauseReason: contractorServicePeriods.pauseReason,
        })
        .from(contractorServicePeriods)
        .where(inArray(contractorServicePeriods.contractorId, ids.slice(i, i + 10_000)))
        .orderBy(
          asc(contractorServicePeriods.contractorId),
          asc(contractorServicePeriods.fromMonth),
        )),
    );
  }
  for (const r of rows) {
    out.get(r.contractorId)!.push({
      from: monthOfDate(r.fromMonth),
      to: r.toMonth ? monthOfDate(r.toMonth) : null,
      pauseReason: r.pauseReason,
    });
  }
  return out;
}

/**
 * Месяцы «Без обслуживания» контрагентов по порядку (доработки 10.12.2026, блок 3). `forReports` — только те, за
 * которые отчёты не создаются: у отметки снята галочка «Не создавать отчёты за этот месяц» — месяц для отчётов
 * обычный (доработки 11.12.2026, отчёты месяца без обслуживания, П2, П5; прототип v209 `feeOffNoRep`).
 */
export async function feeOffMonthsOf(
  tx: Tx,
  contractorIds: readonly string[],
  options: { forReports?: boolean } = {},
): Promise<Map<string, YearMonth[]>> {
  const out = new Map<string, YearMonth[]>(contractorIds.map((id) => [id, []]));
  const ids = [...new Set(contractorIds)];
  for (let i = 0; i < ids.length; i += 10_000) {
    const rows = await tx
      .select({ contractorId: contractorFeeMonths.contractorId, month: contractorFeeMonths.month })
      .from(contractorFeeMonths)
      .where(
        and(
          inArray(contractorFeeMonths.contractorId, ids.slice(i, i + 10_000)),
          eq(contractorFeeMonths.kind, 'off'),
          options.forReports ? eq(contractorFeeMonths.withReports, false) : undefined,
        ),
      )
      .orderBy(asc(contractorFeeMonths.contractorId), asc(contractorFeeMonths.month));
    for (const r of rows) out.get(r.contractorId)!.push(monthOfDate(r.month));
  }
  return out;
}

/**
 * Периоды для отчётов: периоды обслуживания без месяцев «Без обслуживания» (доработки 10.12.2026, блок 3,
 * пункт 1; прототип v202 `pInService`). По ним отчёты создаются, остаются открытыми и возвращаются «К сдаче»;
 * статус контрагента и начисления считаются по настоящим периодам (`servicePeriodsOf`).
 */
export async function reportPeriodsOf(
  tx: Tx,
  contractorIds: readonly string[],
): Promise<Map<string, ServicePeriodRow[]>> {
  const [periods, off] = await Promise.all([
    servicePeriodsOf(tx, contractorIds),
    feeOffMonthsOf(tx, contractorIds, { forReports: true }),
  ]);
  return new Map(
    [...periods].map(([id, list]) => [id, periodsWithoutOff(list, off.get(id) ?? [])]),
  );
}

/**
 * Записать периоды контрагента целым набором (их собирают правила `@buhuchet/domain`). Причина
 * приостановки остаётся у закончившегося периода, пока он не продолжен.
 */
export async function writeServicePeriods(
  tx: Tx,
  orgId: string,
  contractorId: string,
  periods: readonly ServicePeriodRow[],
): Promise<void> {
  await tx
    .delete(contractorServicePeriods)
    .where(eq(contractorServicePeriods.contractorId, contractorId));
  if (periods.length === 0) return;
  await tx.insert(contractorServicePeriods).values(
    periods.map((p) => ({
      orgId,
      contractorId,
      fromMonth: dateOfMonth(p.from),
      toMonth: p.to ? dateOfMonth(p.to) : null,
      pauseReason: p.to ? p.pauseReason : '',
      createdBy: sql`app.current_user_id()`,
    })),
  );
}
