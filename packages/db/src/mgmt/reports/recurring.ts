import {
  addDays,
  monthOf,
  RECUR_MAX,
  RECUR_OFTEN_MAX,
  recurByMonth,
  RecordChangedError,
  RecordNotFoundError,
  recurProblems,
  recurTimeOf,
  recurTimes,
  type IsoDate,
  type RecurFreq,
  type RecurMove,
  type Translate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { updateWithHistory, writeHistory } from '../../history';
import { createdByMe, replayed, requestBody } from '../../request-key';
import {
  firmCategories,
  firmExpenses,
  firmMoves,
  firmRecurring,
  firmSuppliers,
} from '../../schema';
import { systemCategory } from './calendar';
import { firmAccountColumns, firmAccounts } from '../money/accounts';
import { FIRM_ENTITIES, lockFirmBooks } from '../money/common';
import { assertMonthOpen } from '../closing';
import { recurringOf } from './book';
import { MgmtPlanRefusedError } from './refused';
import { listTexts } from './texts';

/*
 * «Платёжный календарь»: повторяющиеся и разовые плановые платежи (доработки 01.01.2027, И4; прототип
 * v229 modules/mgmt-plan.js — `maRecurDlg`, «Пропустить этот раз»). Плановый платёж денег не двигает:
 * деньги пишет операция из окна «Оплачено», здесь — правило, его пропуски и удаление.
 */

type RecurringRecord = typeof firmRecurring.$inferSelect;

export interface RecurringInput {
  dir: 'in' | 'out';
  amount: Tyiyn;
  estimated: boolean;
  categoryId: string | null;
  move: RecurMove | null;
  supplierId: string | null;
  /** `cash`, `owner`, id счёта организации или «По факту» — null. */
  account: string | null;
  freq: RecurFreq;
  fromMonth: YearMonth | null;
  day: number | null;
  startDate: IsoDate | null;
  until: IsoDate | null;
  name: string;
  note: string;
}

/** Кто и когда пишет: день по Бишкеку и тексты словаря (прочитанные до транзакции). */
export interface RecurringContext {
  today: IsoDate;
  t: Translate;
}

async function accountOf(
  tx: Tx,
  key: string | null,
  current: RecurringRecord | undefined,
  t: Translate,
) {
  if (!key) return { accountKind: null, accountId: null, accountLabel: '' };
  // Счёт удалили из «Реквизитов организации» — правило, где он уже стоит, сохраняется.
  if (current?.accountId === key)
    return {
      accountKind: 'account' as const,
      accountId: key,
      accountLabel: current.accountLabel,
    };
  return firmAccountColumns(await firmAccounts(tx, listTexts(t)), key);
}

/** Поля записи из окна: лишнее для выбранной частоты и направления не пишется. */
async function fieldsOf(
  tx: Tx,
  f: RecurringInput,
  since: IsoDate,
  { today, t }: RecurringContext,
  current?: RecurringRecord,
) {
  const problem = recurProblems(f, since, today)[0];
  if (problem) throw new MgmtPlanRefusedError(problem.problem, 400, problem.field);
  const categoryId = f.move ? null : f.categoryId;
  if (categoryId) {
    const [c] = await tx
      .select({ code: firmCategories.code, hidden: firmCategories.hidden })
      .from(firmCategories)
      .where(eq(firmCategories.id, categoryId));
    if (!c || systemCategory(c.code) || (c.hidden && current?.categoryId !== categoryId))
      throw new MgmtPlanRefusedError('category', 400, 'what');
  }
  const supplierId = f.move ? null : f.supplierId;
  if (supplierId && supplierId !== current?.supplierId) {
    const [s] = await tx
      .select({ id: firmSuppliers.id })
      .from(firmSuppliers)
      .where(and(eq(firmSuppliers.id, supplierId), isNull(firmSuppliers.deletedAt)));
    if (!s) throw new MgmtPlanRefusedError('supplier', 400, 'supplier');
  }
  const byMonth = recurByMonth(f.freq);
  return {
    direction: f.dir,
    frequency: f.freq,
    fromMonth: byMonth ? `${f.fromMonth!}-01` : null,
    day: byMonth ? f.day : null,
    startDate: byMonth ? null : f.startDate,
    until: f.freq === 'once' ? null : f.until,
    amount: f.amount,
    estimated: f.estimated,
    categoryId,
    moveKind: f.move,
    supplierId,
    ...(await accountOf(tx, f.account, current, t)),
    name: f.name.trim(),
    note: f.note.trim(),
  };
}
type RecurringFields = Awaited<ReturnType<typeof fieldsOf>>;

const HISTORY_FIELDS = [
  'direction',
  'amount',
  'estimated',
  'categoryId',
  'moveKind',
  'supplierId',
  'accountKind',
  'accountId',
  'frequency',
  'fromMonth',
  'day',
  'startDate',
  'until',
  'name',
  'note',
] as const;
const createdChanges = (f: RecurringFields) =>
  HISTORY_FIELDS.filter((k) => f[k] !== null && f[k] !== '').map((k) => ({
    field: k,
    to: f[k],
  }));

const often = (freq: RecurFreq) => freq === 'd' || freq === 'w';
/** Плановых платежей не больше предела: от их числа зависит, как быстро считается календарь. */
async function checkLimits(tx: Tx, freq: RecurFreq, own?: string): Promise<void> {
  const rows = await tx
    .select({ freq: firmRecurring.frequency })
    .from(firmRecurring)
    .where(and(isNull(firmRecurring.deletedAt), own ? ne(firmRecurring.id, own) : undefined));
  if (rows.length >= RECUR_MAX) throw new MgmtPlanRefusedError('limit', 409);
  if (often(freq) && rows.filter((r) => often(r.freq)).length >= RECUR_OFTEN_MAX)
    throw new MgmtPlanRefusedError('often', 409);
}

async function insertRecurring(
  tx: Tx,
  fields: RecurringFields,
  o: { active?: boolean; skipped?: string[]; requestKey?: string | null } = {},
): Promise<string> {
  await checkLimits(tx, fields.frequency);
  const [row] = await tx
    .insert(firmRecurring)
    .values({
      ...fields,
      active: o.active ?? true,
      skipped: o.skipped ?? [],
      requestKey: o.requestKey ?? null,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: firmRecurring.id });
  await writeHistory(tx, {
    entity: 'firm_recurring',
    entityId: row!.id,
    action: 'create',
    changes: createdChanges(fields),
  });
  return row!.id;
}

/** Операция становится первым разом: без неё платёж показался бы в календаре ещё раз. */
async function linkFirst(
  tx: Tx,
  link: { kind: 'expense' | 'move'; id: string },
  recurringId: string,
  f: RecurringFields,
): Promise<void> {
  const planned = {
    recurringId,
    recurringKey: f.fromMonth ? monthOf(f.fromMonth) : f.startDate!,
    recurringAmount: f.amount,
  };
  if (link.kind === 'expense') {
    const [e] = await tx
      .select()
      .from(firmExpenses)
      .where(and(eq(firmExpenses.id, link.id), isNull(firmExpenses.deletedAt)))
      .for('update');
    if (!e || e.recurringId || f.direction !== 'out' || f.moveKind)
      throw new MgmtPlanRefusedError('link', 409);
    await updateWithHistory(tx, {
      table: firmExpenses,
      entity: FIRM_ENTITIES.expense,
      id: e.id,
      version: e.version,
      patch: planned,
    });
    return;
  }
  const [v] = await tx
    .select()
    .from(firmMoves)
    .where(and(eq(firmMoves.id, link.id), isNull(firmMoves.deletedAt)))
    .for('update');
  if (!v || v.recurringId || v.kind !== f.moveKind) throw new MgmtPlanRefusedError('link', 409);
  await updateWithHistory(tx, {
    table: firmMoves,
    entity: FIRM_ENTITIES.move,
    id: v.id,
    version: v.version,
    patch: planned,
  });
}

export async function addRecurring(
  tx: Tx,
  input: RecurringInput & {
    link?: { kind: 'expense' | 'move'; id: string };
    requestKey?: string | null;
  },
  ctx: RecurringContext,
): Promise<{ id: string }> {
  const { startsOn: since } = await lockFirmBooks(tx, ctx.today);
  const fields = await fieldsOf(tx, input, since, ctx);
  if (input.requestKey) {
    const body = (f: RecurringFields) => requestBody(HISTORY_FIELDS.map((k) => f[k]));
    const [found] = await tx
      .select({ row: firmRecurring, mine: createdByMe(firmRecurring.createdBy) })
      .from(firmRecurring)
      .where(eq(firmRecurring.requestKey, input.requestKey));
    const again = replayed(
      found && { id: found.row.id, mine: found.mine, body: body(found.row as RecurringFields) },
      body(fields),
    );
    if (again) return again;
  }
  const id = await insertRecurring(tx, fields, { requestKey: input.requestKey });
  if (input.link) await linkFirst(tx, input.link, id, fields);
  return { id };
}

/** Плановый платёж под правку: версия та, что видел пользователь. */
async function lockRecurring(tx: Tx, id: string, version: number): Promise<RecurringRecord> {
  const [row] = await tx
    .select()
    .from(firmRecurring)
    .where(and(eq(firmRecurring.id, id), isNull(firmRecurring.deletedAt)))
    .for('update');
  if (!row) throw new RecordNotFoundError('firm_recurring', id);
  if (row.version !== version) throw new RecordChangedError('firm_recurring', id, row.version);
  return row;
}

/** Что при смене делит платёж на «до» и «после»: название, примечание и «До какой даты» — нет. */
const SPLIT_FIELDS = [
  'direction',
  'amount',
  'estimated',
  'categoryId',
  'moveKind',
  'supplierId',
  'accountKind',
  'accountId',
  'frequency',
  'day',
] as const;

/** Раз с этим ключом — не раньше дня, с которого действует правка. */
const keyFrom = (key: string, from: IsoDate) => (key.length > 7 ? key : `${key}-01`) >= from;

/**
 * Оплаченные разы после дня правки — уже разы нового платежа. Меняется только связь, не деньги и не дата,
 * поэтому закрытый месяц её не останавливает (docs/deviations.md п. У4-2); смена записана в историю операции.
 */
async function moveLinks(
  tx: Tx,
  old: string,
  patch: { recurringId: string } | { recurringKey: string },
  from: IsoDate,
): Promise<void> {
  const later = (table: typeof firmExpenses | typeof firmMoves) =>
    and(
      eq(table.recurringId, old),
      sql`(case when length(${table.recurringKey}) > 7 then ${table.recurringKey} else ${table.recurringKey} || '-01' end) >= ${from}`,
    );
  for (const e of await tx
    .select({ id: firmExpenses.id, version: firmExpenses.version })
    .from(firmExpenses)
    .where(later(firmExpenses))
    .for('update'))
    await updateWithHistory(tx, {
      table: firmExpenses,
      entity: FIRM_ENTITIES.expense,
      ...e,
      patch,
    });
  for (const v of await tx
    .select({ id: firmMoves.id, version: firmMoves.version })
    .from(firmMoves)
    .where(later(firmMoves))
    .for('update'))
    await updateWithHistory(tx, { table: firmMoves, entity: FIRM_ENTITIES.move, ...v, patch });
}

/**
 * Правка действует с выбранного месяца или дня, прошлые разы остаются как были: прежний платёж
 * заканчивается накануне, дальше идёт новый, и пропуски с оплатами после этого дня переходят к нему.
 */
export async function updateRecurring(
  tx: Tx,
  id: string,
  input: RecurringInput & { active: boolean; version: number },
  ctx: RecurringContext,
): Promise<{ id: string }> {
  const { startsOn: since } = await lockFirmBooks(tx, ctx.today);
  const old = await lockRecurring(tx, id, input.version);
  let fields = await fieldsOf(tx, input, since, ctx, old);
  const changed = SPLIT_FIELDS.some((k) => fields[k] !== old[k]);
  const from = fields.fromMonth ?? fields.startDate!;
  if (!changed && old.frequency !== 'once')
    fields = { ...fields, fromMonth: old.fromMonth, startDate: old.startDate };

  // Редкий платёж стал частым — тот же предел, что у нового.
  if (often(fields.frequency) && !often(old.frequency)) await checkLimits(tx, fields.frequency, id);

  const was = recurringOf(old);
  if (changed && old.frequency !== 'once' && recurTimes(was, since, addDays(from, -1)).length) {
    const next = await insertRecurring(tx, fields, {
      active: input.active,
      skipped: old.skipped.filter((k) => keyFrom(k, from)),
    });
    await updateWithHistory(tx, {
      table: firmRecurring,
      entity: 'firm_recurring',
      id,
      version: old.version,
      patch: {
        until: addDays(from, -1),
        skipped: old.skipped.filter((k) => !keyFrom(k, from)),
      },
    });
    await moveLinks(tx, id, { recurringId: next }, from);
    return { id: next };
  }

  // Разовый перенесли на другой день — его оплата остаётся его оплатой.
  // ОТКЛОНЕНИЕ: docs/deviations.md#У4-1
  if (old.frequency === 'once' && fields.startDate && fields.startDate !== old.startDate)
    await moveLinks(tx, id, { recurringKey: fields.startDate }, since);
  await updateWithHistory(tx, {
    table: firmRecurring,
    entity: 'firm_recurring',
    id,
    version: old.version,
    patch: { ...fields, active: input.active },
  });
  return { id };
}

/** «Пропустить этот раз» и «Вернуть в план». В закрытом месяце план уже не меняется. */
export async function skipRecurring(
  tx: Tx,
  id: string,
  o: { key: string; back: boolean; version: number },
  ctx: RecurringContext,
): Promise<void> {
  const { startsOn: since } = await lockFirmBooks(tx, ctx.today);
  const row = await lockRecurring(tx, id, o.version);
  const time = recurTimeOf(recurringOf(row), o.key, since);
  if (!time) throw new MgmtPlanRefusedError('time', 400, 'key');
  await assertMonthOpen(tx, { section: 'ops', dates: [time.due] });
  if (!o.back && (await recurringPaid(tx, id, o.key))) throw new MgmtPlanRefusedError('paid', 409);
  const skipped = o.back
    ? row.skipped.filter((k) => k !== o.key)
    : [...new Set([...row.skipped, o.key])].sort();
  await updateWithHistory(tx, {
    table: firmRecurring,
    entity: 'firm_recurring',
    id,
    version: row.version,
    patch: { skipped },
  });
}

/** Раз уже закрыт расходом или движением. */
async function recurringPaid(tx: Tx, id: string, key: string): Promise<boolean> {
  for (const table of [firmExpenses, firmMoves]) {
    const [found] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.recurringId, id), eq(table.recurringKey, key), isNull(table.deletedAt)))
      .limit(1);
    if (found) return true;
  }
  return false;
}

/** Удаление — отметка с причиной: оплаченные разы остаются в «Операциях». */
export async function deleteRecurring(
  tx: Tx,
  id: string,
  o: { version: number; reason: string },
  ctx: RecurringContext,
): Promise<void> {
  await lockFirmBooks(tx, ctx.today);
  const row = await lockRecurring(tx, id, o.version);
  await tx
    .update(firmRecurring)
    .set({
      deletedAt: sql`now()`,
      deletedBy: sql`app.current_user_id()`,
      deleteReason: o.reason,
      updatedBy: sql`app.current_user_id()`,
      updatedAt: sql`now()`,
      version: row.version + 1,
    })
    .where(eq(firmRecurring.id, id));
  await writeHistory(tx, {
    entity: 'firm_recurring',
    entityId: id,
    action: 'delete',
    reason: o.reason,
  });
}
