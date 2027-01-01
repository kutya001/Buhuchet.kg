import {
  bishkekDate,
  FIRM_BANK_CATEGORY,
  FIRM_CATEGORIES,
  FIRM_PAY_METHODS_DEFAULT,
  FIRM_SETUP_STEPS,
  firmAccountKey,
  firmDateProblem,
  firmStartProblem,
  formatDateRu,
  monthOf,
  PAY_METHODS,
  RecordChangedError,
  type FirmPayMethods,
  type FirmSetupStep,
  type HistoryChange,
  type HistoryEntity,
  type IsoDate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { writeHistory } from '../../history';
import type { ListTexts } from '../../list';
import { monthLock } from '../closing/month-lock';
import {
  closedMonths,
  employees,
  firmAccountOpenings,
  firmCategories,
  firmSettings,
  monthClosings,
  paySheets,
  payTerms,
  payWorkers,
  reports,
  reportTypes,
} from '../../schema';
import { socfundDict } from '../../money/socfund';
import { withPayAccess } from '../payroll/access';
import { firmAccountColumns, type FirmAccountInfo } from './accounts';
import { FirmRefusedError } from './errors';

/*
 * Настройка учёта фирмы (ТЗ «Доработки 01.01.2027», П1, П3, П15; прототип modules/mgmt-core.js — `maStart`,
 * `MA_CATS`; modules/mgmt-setup.js — `maSetDlg`, `maWiz`). Строка настройки и 14 статей расходов появляются
 * сами при первом обращении к «Учёту»: включение функции ничего не записывает.
 */

export interface FirmBooks {
  orgId: string;
  version: number;
  startsOn: IsoDate;
  tariff: string;
  payDay: number;
  methods: FirmPayMethods;
  steps: FirmSetupStep[];
}

const booksOf = (r: typeof firmSettings.$inferSelect, today: IsoDate): FirmBooks => ({
  orgId: r.orgId,
  version: r.version,
  startsOn: r.since ?? `${monthOf(today)}-01`,
  tariff: r.tariff,
  payDay: r.payDay,
  methods: r.methods ?? FIRM_PAY_METHODS_DEFAULT,
  steps: FIRM_SETUP_STEPS.filter((s) => r.steps[s]),
});

/** Настройка учёта; её ещё нет — заводит вместе со статьями расходов. */
export async function ensureFirmBooks(
  tx: Tx,
  today: IsoDate = bishkekDate(new Date()),
): Promise<FirmBooks> {
  const [found] = await tx.select().from(firmSettings);
  if (found) return booksOf(found, today);
  const [created] = await tx
    .insert(firmSettings)
    .values({ since: `${monthOf(today)}-01`, methods: FIRM_PAY_METHODS_DEFAULT })
    .onConflictDoNothing()
    .returning();
  if (created)
    await tx
      .insert(firmCategories)
      .values(
        FIRM_CATEGORIES.map((c, sortOrder) => ({
          name: c.name,
          code: c.system || c.code === FIRM_BANK_CATEGORY ? c.code : null,
          sortOrder,
        })) as (typeof firmCategories.$inferInsert)[],
      )
      .onConflictDoNothing();
  const row = created ?? (await tx.select().from(firmSettings))[0];
  if (!row) throw new Error('firm_settings: строка не создана');
  return booksOf(row, today);
}

/** Дата записи: не позже сегодняшней и не раньше начала учёта. */
export function checkFirmDate(
  date: IsoDate,
  o: { today: IsoDate; startsOn: IsoDate },
  field = 'date',
): void {
  const problem = firmDateProblem(date, o);
  if (problem === 'future') throw new FirmRefusedError('firm_future', 400, field);
  if (problem)
    throw new FirmRefusedError('firm_before_start', 400, field, { date: formatDateRu(o.startsOn) });
}

/** Остатки счетов на дату начала: ключ счёта → сумма. */
export async function firmOpenings(tx: Tx): Promise<Map<string, Tyiyn>> {
  const rows = await tx
    .select({
      kind: firmAccountOpenings.accountKind,
      id: firmAccountOpenings.accountId,
      balance: firmAccountOpenings.balance,
    })
    .from(firmAccountOpenings);
  return new Map(rows.map((r) => [firmAccountKey(r), Number(r.balance)]));
}

/**
 * Закрытые месяцы: `own` — документом «Учёта», `any` — ещё и прежним закрытием «Финансов» не раньше начала
 * учёта. Остатки на начало держит только `own`: прежнее закрытие «Финансов» итогов «Учёта» не хранит.
 */
async function closedState(tx: Tx, startsOn: IsoDate): Promise<{ own: boolean; any: boolean }> {
  const [own, old] = await Promise.all([
    tx
      .select({ id: monthClosings.id })
      .from(monthClosings)
      .where(eq(monthClosings.status, 'closed'))
      .limit(1),
    tx
      .select({ id: closedMonths.id })
      .from(closedMonths)
      .where(sql`${closedMonths.month} >= ${startsOn}`)
      .limit(1),
  ]);
  return { own: own.length > 0, any: own.length + old.length > 0 };
}

export interface FirmSettingsState extends FirmBooks {
  /** Метод → кому назначен: пока назначен, выключить нельзя. */
  methodUse: Record<string, string[]>;
  tariffs: { id: string; title: string }[];
  /** Виды отчётов, которые сдаёт организация: «Своя сумма для вида отчёта». */
  reportTypes: { code: string; title: string }[];
  hasClosed: boolean;
  /** Месяц закрыт документом «Учёта»: остатки на начало не меняются. */
  booksClosed: boolean;
  /** Первый месяц с утверждённым документом начисления. */
  firstApproved: YearMonth | null;
}

/** Всё для окна настройки: имена людей видит только владелец (проверяет API). */
export async function firmSettingsState(tx: Tx, today: IsoDate): Promise<FirmSettingsState> {
  const books = await ensureFirmBooks(tx, today);
  const [dict, closed, types, pay] = await Promise.all([
    socfundDict(tx, []),
    closedState(tx, books.startsOn),
    tx
      .selectDistinct({ code: reportTypes.code, title: reportTypes.shortName })
      .from(reports)
      .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
      .orderBy(asc(reportTypes.shortName)),
    withPayAccess(tx, async () => {
      const [approved] = await tx
        .select({ month: sql<string | null>`min(${paySheets.month})::text` })
        .from(paySheets)
        .where(and(eq(paySheets.status, 'ok'), isNull(paySheets.deletedAt)));
      const terms = await tx
        .selectDistinctOn([payTerms.personId], {
          methods: payTerms.methods,
          active: sql<boolean>`coalesce(${employees.active}, ${payWorkers.active})`,
          name: sql<string>`coalesce(${employees.shortName}, ${payWorkers.name})`,
        })
        .from(payTerms)
        .leftJoin(employees, eq(employees.id, payTerms.employeeId))
        .leftJoin(payWorkers, eq(payWorkers.id, payTerms.workerId))
        .where(isNull(payTerms.deletedAt))
        .orderBy(asc(payTerms.personId), sql`${payTerms.fromDate} desc`);
      return { approved: approved?.month ?? null, terms };
    }),
  ]);
  const methodUse: Record<string, string[]> = {};
  for (const m of PAY_METHODS)
    if (m !== 'prem')
      methodUse[m] = pay.terms
        .filter((x) => x.active && x.methods[m])
        .map((x) => x.name)
        .sort((a, b) => a.localeCompare(b, 'ru'));
  return {
    ...books,
    tariffs: dict.dict.tariffs.map((x) => ({
      id: x.id,
      title: [x.name, x.total].filter(Boolean).join(' · '),
    })),
    hasClosed: closed.any,
    booksClosed: closed.own,
    reportTypes: types,
    methodUse,
    firstApproved: pay.approved ? monthOf(pay.approved) : null,
  };
}

export interface FirmSettingsInput {
  version: number;
  month?: YearMonth;
  tariff?: string;
  payDay?: number;
  methods?: FirmPayMethods;
  openings?: { account: string; opening: Tyiyn }[];
  step?: FirmSetupStep;
}

/** Сохранить настройку: только переданное; история — одной записью. */
export async function saveFirmSettings(
  tx: Tx,
  input: FirmSettingsInput,
  ctx: { today: IsoDate; accounts: readonly FirmAccountInfo[]; t: ListTexts },
): Promise<FirmBooks> {
  // Месяц не закроется, пока проверяется, можно ли сдвинуть дату начала (п. У3-1).
  await monthLock(tx);
  await ensureFirmBooks(tx, ctx.today);
  const [row] = await tx.select().from(firmSettings).for('update');
  if (!row) throw new Error('firm_settings: строки нет');
  if (row.version !== input.version)
    throw new RecordChangedError('firm_settings', row.orgId, row.version);
  const state = await firmSettingsState(tx, ctx.today);
  const changes: HistoryChange[] = [];
  const set: Partial<typeof firmSettings.$inferInsert> = {};

  const current = monthOf(state.startsOn);
  if (input.month && input.month !== current) {
    const problem = firmStartProblem(input.month, {
      current,
      today: monthOf(ctx.today),
      hasClosed: state.hasClosed,
      firstApproved: state.firstApproved,
    });
    if (problem?.code === 'has_closed')
      throw new FirmRefusedError('firm_start_closed', 409, 'month');
    if (problem?.code === 'not_started')
      throw new FirmRefusedError('firm_start_not_started', 400, 'month');
    if (problem?.code === 'after_sheet')
      throw new FirmRefusedError('firm_start_after_sheet', 409, 'month', {
        date: formatDateRu(`${problem.month}-01`),
      });
    set.since = `${input.month}-01`;
    changes.push({ field: 'since', from: state.startsOn, to: set.since });
  }
  if (input.tariff && input.tariff !== state.tariff) {
    if (!state.tariffs.some((x) => x.id === input.tariff))
      throw new FirmRefusedError('firm_tariff_invalid', 400, 'tariff');
    set.tariff = input.tariff;
    changes.push({ field: 'tariff', from: state.tariff, to: input.tariff });
  }
  if (input.payDay && input.payDay !== state.payDay) {
    set.payDay = input.payDay;
    changes.push({ field: 'payDay', from: state.payDay, to: input.payDay });
  }
  if (input.methods && JSON.stringify(input.methods) !== JSON.stringify(state.methods)) {
    const next = input.methods;
    for (const m of PAY_METHODS)
      if (!next[m].on && state.methodUse[m]?.length)
        throw new FirmRefusedError('firm_method_used', 409, 'methods', {
          names: state.methodUse[m].join(', '),
        });
    if (!PAY_METHODS.some((m) => next[m].on))
      throw new FirmRefusedError('firm_method_need', 400, 'methods');
    set.methods = next;
    for (const m of PAY_METHODS)
      if (JSON.stringify(next[m]) !== JSON.stringify(state.methods[m]))
        changes.push({ field: `method.${m}`, from: state.methods[m], to: next[m] });
  }
  if (input.openings) {
    const was = await firmOpenings(tx);
    for (const o of input.openings) {
      if ((was.get(o.account) ?? 0) === o.opening) continue;
      // Остаток на начало сдвигает остатки и закрытых месяцев — как и дата начала учёта.
      if (state.booksClosed) throw new FirmRefusedError('firm_start_closed', 409, 'openings');
      const columns = firmAccountColumns(ctx.accounts, o.account, 'openings');
      await tx
        .insert(firmAccountOpenings)
        .values({
          ...columns,
          balance: o.opening,
          createdBy: sql`app.current_user_id()`,
          updatedBy: sql`app.current_user_id()`,
        })
        .onConflictDoUpdate({
          target: [
            firmAccountOpenings.orgId,
            firmAccountOpenings.accountKind,
            firmAccountOpenings.accountId,
          ],
          set: {
            balance: o.opening,
            accountLabel: columns.accountLabel,
            version: sql`${firmAccountOpenings.version} + 1`,
            updatedAt: sql`now()`,
            updatedBy: sql`app.current_user_id()`,
          },
        });
      changes.push({
        // Название счёта — в самом поле: счёт из реквизитов могут потом удалить.
        field: `opening: ${ctx.accounts.find((a) => a.key === o.account)?.name ?? ''}`,
        from: was.get(o.account) ?? 0,
        to: o.opening,
      });
    }
  }
  if (input.step && !state.steps.includes(input.step))
    set.steps = { ...row.steps, [input.step]: ctx.today };
  if (!changes.length && !set.steps) return booksOf(row, ctx.today);
  const [saved] = await tx
    .update(firmSettings)
    .set({
      ...set,
      version: sql`${firmSettings.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(firmSettings.orgId, row.orgId))
    .returning();
  if (changes.length)
    await writeHistory(tx, {
      entity: 'firm_settings' as HistoryEntity,
      entityId: row.orgId,
      action: 'update',
      changes,
    });
  return booksOf(saved!, ctx.today);
}
