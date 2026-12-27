import {
  addDays,
  CONTRACTOR_INFO_FIELDS,
  infoKindsOf,
  monthOf,
  pickInfo,
  RecordNotFoundError,
  type BizSize,
  type ContractorGkedConfirmation,
  type ContractorInfo,
  type ContractorInfoValues,
  type HistoryChange,
  type InfoKind,
  type InfoNames,
  type InfoRow,
  type IsoDate,
  type PlannedReports,
  type ReportPeriod,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { writeHistory } from '../history';
import { titleWithPlace } from '../reports/place-title';
import {
  assignments,
  contractorInfoMonths,
  contractorPlannedChanges,
  contractors,
  employees,
  ownershipForms,
  reports,
  reportTypes,
  taxBenefits,
  taxOffices,
  taxRegimes,
} from '../schema';

/*
 * «Действует с» (доработки 26.12.2026, П5; прототип modules/cp-plan.js): журнал «Сведения по месяцам» пишут
 * триггеры базы, здесь — чтение и запланированные перемены. Перемена меняется только под блокировкой строки
 * контрагента (`lockContractor`), поэтому сохранение карточки и задача по расписанию идут по очереди.
 */

export type PlannedChangeRow = Omit<typeof contractorPlannedChanges.$inferSelect, 'reports'> & {
  reports: PlannedReports | null;
};

const planOf = (r: typeof contractorPlannedChanges.$inferSelect): PlannedChangeRow => ({
  ...r,
  reports: r.reports as unknown as PlannedReports | null,
});

/** Журнал сведений контрагентов, по порядку записи. */
export async function contractorInfoRows(
  tx: Tx,
  contractorIds: readonly string[],
): Promise<Map<string, InfoRow[]>> {
  const out = new Map<string, InfoRow[]>();
  if (contractorIds.length === 0) return out;
  const rows = await tx
    .select()
    .from(contractorInfoMonths)
    .where(inArray(contractorInfoMonths.contractorId, [...contractorIds]))
    .orderBy(asc(contractorInfoMonths.id));
  for (const r of rows) {
    const list = out.get(r.contractorId) ?? [];
    list.push({
      id: r.id,
      month: r.fromMonth,
      fields: r.fields,
      by: r.createdBy,
      at: r.createdAt,
    });
    out.set(r.contractorId, list);
  }
  return out;
}

/** Сведения из полей карточки. */
export const infoOf = (f: {
  regimeCode: string | null;
  regime2Code: string | null;
  formCode: string;
  taxOfficeCode: string | null;
  bizSize: BizSize;
  benefits: readonly { code: string; validFrom: string | null; validTo: string | null }[];
}): ContractorInfo => ({
  regimeCode: f.regimeCode,
  regime2Code: f.regime2Code,
  formCode: f.formCode,
  taxOfficeCode: f.taxOfficeCode,
  bizSize: f.bizSize,
  benefits: f.benefits.map((b) => ({ code: b.code, from: b.validFrom, to: b.validTo })),
});

/** Поля карточки из сведений: только переданные. */
export function infoPatch(v: ContractorInfoValues) {
  const { benefits, ...rest } = v;
  return {
    ...rest,
    ...(benefits
      ? { benefits: benefits.map((b) => ({ code: b.code, validFrom: b.from, validTo: b.to })) }
      : {}),
  };
}

/**
 * Перемены контрагента, которые видны в карточке: ждущие (и не вышедшие — с причиной) по месяцам, затем
 * применённые, после которых отчёты не выбраны.
 */
export async function plannedChanges(tx: Tx, contractorId: string): Promise<PlannedChangeRow[]> {
  const rows = await tx
    .select()
    .from(contractorPlannedChanges)
    .where(
      and(
        eq(contractorPlannedChanges.contractorId, contractorId),
        or(
          eq(contractorPlannedChanges.status, 'waiting'),
          and(
            eq(contractorPlannedChanges.status, 'applied'),
            isNull(contractorPlannedChanges.reports),
          ),
        ),
      ),
    )
    .orderBy(asc(contractorPlannedChanges.month), asc(contractorPlannedChanges.createdAt));
  return rows.map(planOf);
}

const waiting = (contractorId: string) =>
  and(
    eq(contractorPlannedChanges.contractorId, contractorId),
    eq(contractorPlannedChanges.status, 'waiting'),
  );

const touch = {
  version: sql`${contractorPlannedChanges.version} + 1`,
  updatedAt: sql`now()`,
  updatedBy: sql`app.current_user_id()`,
};

/** Закрыть перемены: применена или отменена. */
export async function decidePlanned(
  tx: Tx,
  ids: readonly string[],
  status: 'applied' | 'cancelled',
  at?: Date,
): Promise<void> {
  if (!ids.length) return;
  await tx
    .update(contractorPlannedChanges)
    .set({
      ...touch,
      status,
      reason: '',
      decidedAt: at ?? sql`now()`,
      decidedBy: sql`app.current_user_id()`,
    })
    .where(inArray(contractorPlannedChanges.id, [...ids]));
}

/**
 * Записать перемену с будущего месяца (прототип `cpSinceDo`, `mode === 'plan'`): на одну строку сведений —
 * одна перемена, поэтому из остальных ждущих эти поля уходят, а перемена того же месяца дополняется.
 * `edit` — изменяемая перемена: заменяется целиком; выбор отчётов остаётся, если сведения те же.
 */
export async function savePlanned(
  tx: Tx,
  contractorId: string,
  input: {
    fields: ContractorInfoValues;
    month: YearMonth;
    edit: string | null;
    gkedConfirmation: ContractorGkedConfirmation | null;
  },
): Promise<PlannedChangeRow> {
  const month: IsoDate = `${input.month}-01`;
  const kinds = infoKindsOf(input.fields);
  const all = (await tx.select().from(contractorPlannedChanges).where(waiting(contractorId))).map(
    planOf,
  );
  const edited = input.edit ? all.find((p) => p.id === input.edit) : undefined;
  if (input.edit && !edited) throw new RecordNotFoundError('planned_change', input.edit);
  const drop: string[] = edited ? [edited.id] : [];
  const kept: PlannedChangeRow[] = [];
  for (const p of all) {
    if (p === edited) continue;
    const left = infoKindsOf(p.fields).filter((k) => !kinds.includes(k));
    if (!left.length) {
      drop.push(p.id);
      continue;
    }
    const fields = pickInfo(p.fields, left);
    if (left.length < infoKindsOf(p.fields).length) {
      await tx
        .update(contractorPlannedChanges)
        .set({ ...touch, fields })
        .where(eq(contractorPlannedChanges.id, p.id));
    }
    kept.push({ ...p, fields });
  }
  await decidePlanned(tx, drop, 'cancelled');
  const same = kept.find((p) => p.month === month);
  if (same) {
    const [row] = await tx
      .update(contractorPlannedChanges)
      .set({
        ...touch,
        fields: { ...same.fields, ...input.fields },
        reports: null,
        reason: '',
        // Вторая перемена того же месяца права на режим не касалась — подтверждение остаётся; устаревшее
        // не пройдёт: перед переносом в карточку сверяется подпись сведений.
        gkedConfirmation:
          input.gkedConfirmation ?? (same.gkedConfirmation as ContractorGkedConfirmation | null),
      })
      .where(eq(contractorPlannedChanges.id, same.id))
      .returning();
    return planOf(row!);
  }
  const reports =
    edited && sameFields(edited.fields, input.fields)
      ? (edited.reports as unknown as Record<string, unknown> | null)
      : null;
  const [row] = await tx
    .insert(contractorPlannedChanges)
    .values({
      contractorId,
      month,
      fields: input.fields,
      reports,
      gkedConfirmation: input.gkedConfirmation,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning();
  return planOf(row!);
}

const sameFields = (a: ContractorInfoValues, b: ContractorInfoValues) =>
  CONTRACTOR_INFO_FIELDS.every(
    (f) => JSON.stringify(a[f] ?? null) === JSON.stringify(b[f] ?? null),
  );

/**
 * «Отчёты не выбраны» после массовой смены сведений сейчас или с прошлого месяца (прототип `c.pkWait`):
 * применённая перемена без выбора отчётов. База принимает новую строку только ждущей, а на поле ждать может
 * одна, — на время записи ждущие с теми же полями закрываются и возвращаются как были.
 */
export async function markReportsWait(
  tx: Tx,
  contractorId: string,
  fields: ContractorInfoValues,
  month: YearMonth,
): Promise<void> {
  const t = contractorPlannedChanges;
  const held = await tx
    .update(t)
    .set({ status: 'cancelled', decidedAt: sql`now()` })
    .where(waiting(contractorId))
    .returning({ id: t.id });
  const [row] = await tx
    .insert(t)
    .values({
      contractorId,
      month: `${month}-01`,
      fields,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: t.id });
  await decidePlanned(tx, [row!.id], 'applied');
  if (held.length) {
    await tx
      .update(t)
      .set({ status: 'waiting', decidedAt: null })
      .where(
        inArray(
          t.id,
          held.map((h) => h.id),
        ),
      );
  }
}

/** Одна перемена контрагента, заблокированная до конца транзакции. */
export async function lockPlanned(
  tx: Tx,
  contractorId: string,
  id: string,
): Promise<PlannedChangeRow | null> {
  const [row] = await tx
    .select()
    .from(contractorPlannedChanges)
    .where(
      and(
        eq(contractorPlannedChanges.id, id),
        eq(contractorPlannedChanges.contractorId, contractorId),
      ),
    )
    .for('update');
  return row ? planOf(row) : null;
}

/** Выбор отчётов перемены; у применённых без выбора «Менять не нужно» закрывает все сразу. */
export async function setPlannedReports(
  tx: Tx,
  where: { id: string } | { appliedOf: string },
  reports: PlannedReports,
): Promise<void> {
  const t = contractorPlannedChanges;
  await tx
    .update(t)
    .set({ ...touch, reports: reports as unknown as Record<string, unknown> })
    .where(
      'id' in where
        ? eq(t.id, where.id)
        : and(eq(t.contractorId, where.appliedOf), eq(t.status, 'applied'), isNull(t.reports)),
    );
}

/** Причина, по которой перемена не применилась: остаётся ждущей, следующий запуск попробует снова. */
export async function setPlannedProblem(tx: Tx, id: string, reason: string): Promise<void> {
  await tx
    .update(contractorPlannedChanges)
    .set({ ...touch, reason })
    .where(eq(contractorPlannedChanges.id, id));
}

/** Ждущие перемены организации с месяцем не позже `until` — для задачи по расписанию. */
export async function duePlanned(tx: Tx, until: IsoDate) {
  return tx
    .select({
      id: contractorPlannedChanges.id,
      contractorId: contractorPlannedChanges.contractorId,
      month: contractorPlannedChanges.month,
    })
    .from(contractorPlannedChanges)
    .innerJoin(contractors, eq(contractors.id, contractorPlannedChanges.contractorId))
    .where(
      and(
        eq(contractorPlannedChanges.status, 'waiting'),
        lte(contractorPlannedChanges.month, until),
        ne(contractors.serviceStatus, 'archived'),
      ),
    )
    .orderBy(asc(contractorPlannedChanges.month), asc(contractorPlannedChanges.createdAt));
}

/** Самый ранний день напоминания: три рабочих дня с праздниками укладываются в две недели. */
const TELL_AHEAD_DAYS = 14;

/** Перемены, о которых сегодня сообщают ответственному: ближайшие, не вышедшие и применённые системой. */
export async function plansToTell(tx: Tx, today: IsoDate, appliedDays: number) {
  const t = contractorPlannedChanges;
  const rows = await tx
    .select({
      id: t.id,
      contractorId: t.contractorId,
      contractor: contractors.name,
      responsibleId: contractors.responsibleEmployeeId,
      oneOff: sql<boolean>`${contractors.kind} = 'oneoff'`,
      month: t.month,
      fields: t.fields,
      reports: t.reports,
      status: t.status,
      reason: t.reason,
    })
    .from(t)
    .innerJoin(contractors, eq(contractors.id, t.contractorId))
    .where(
      and(
        ne(contractors.serviceStatus, 'archived'),
        or(
          and(eq(t.status, 'waiting'), lte(t.month, addDays(today, TELL_AHEAD_DAYS))),
          and(
            eq(t.status, 'applied'),
            isNull(t.decidedBy),
            sql`(${t.decidedAt} at time zone 'Asia/Bishkek')::date >= ${addDays(today, -appliedDays)}::date`,
          ),
        ),
      ),
    )
    .orderBy(asc(t.month), asc(contractors.name));
  return rows.map((r) => ({ ...r, fields: r.fields as ContractorInfoValues }));
}

/** Месяц, с которого действует правка сведений этой транзакции: им журнал подпишет триггер базы. */
export async function setInfoMonth(tx: Tx, month: YearMonth | null): Promise<void> {
  await tx.execute(sql`select set_config('app.info_from', ${month ? `${month}-01` : ''}, true)`);
}

/** Журнал льгот пишется в конце транзакции; у правки с месяцем — сразу, пока месяц ещё задан. */
export async function flushInfoLog(tx: Tx): Promise<void> {
  await tx.execute(sql`set constraints contractor_benefits_info immediate`);
  await tx.execute(sql`set constraints contractor_benefits_info deferred`);
}

/** Названия справочных значений сведений. */
export async function infoNames(
  tx: Tx,
  values: readonly ContractorInfoValues[],
): Promise<InfoNames> {
  const codes = (pick: (v: ContractorInfoValues) => (string | null | undefined)[]) => [
    ...new Set(values.flatMap(pick).filter((x): x is string => !!x)),
  ];
  const named = async (
    table: typeof taxRegimes | typeof ownershipForms | typeof taxOffices | typeof taxBenefits,
    name: SQL<string>,
    list: string[],
  ) =>
    list.length
      ? Object.fromEntries(
          (
            await tx.select({ code: table.code, name }).from(table).where(inArray(table.code, list))
          ).map((x) => [x.code, x.name]),
        )
      : {};
  return {
    regimes: await named(
      taxRegimes,
      sql<string>`coalesce(nullif(${taxRegimes.fullName}, ''), ${taxRegimes.name})`,
      codes((v) => [v.regimeCode, v.regime2Code]),
    ),
    forms: await named(
      ownershipForms,
      sql<string>`${ownershipForms.name}`,
      codes((v) => [v.formCode]),
    ),
    offices: await named(
      taxOffices,
      sql<string>`coalesce(${taxOffices.gnsCode} || ' · ', '') || ${taxOffices.shortName}`,
      codes((v) => [v.taxOfficeCode]),
    ),
    benefits: await named(
      taxBenefits,
      sql<string>`${taxBenefits.name}`,
      codes((v) => (v.benefits ?? []).map((b) => b.code)),
    ),
  };
}

/** Какие значения сведений отключены в справочниках: вид значения и код. */
export async function inactiveInfo(
  tx: Tx,
  v: ContractorInfoValues,
): Promise<{ kind: InfoKind; code: string }[]> {
  const off = async (
    kind: InfoKind,
    table: typeof taxRegimes | typeof ownershipForms | typeof taxOffices | typeof taxBenefits,
    codes: (string | null | undefined)[],
  ) => {
    const list = codes.filter((c): c is string => !!c);
    if (!list.length) return [];
    const rows = await tx
      .select({ code: table.code })
      .from(table)
      .where(and(inArray(table.code, list), eq(table.active, true)));
    const on = new Set(rows.map((r) => r.code));
    return list.filter((c) => !on.has(c)).map((code) => ({ kind, code }));
  };
  return [
    ...(await off('regime', taxRegimes, [v.regimeCode, v.regime2Code])),
    ...(await off('form', ownershipForms, [v.formCode])),
    ...(await off('office', taxOffices, [v.taxOfficeCode])),
    ...(await off(
      'benefits',
      taxBenefits,
      (v.benefits ?? []).map((b) => b.code),
    )),
  ];
}

/** Краткие имена сотрудников по логинам — «Кто изменил» журнала. */
export async function employeeNamesByUser(
  tx: Tx,
  userIds: readonly (string | null)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const rows = await tx
    .select({ userId: employees.userId, name: employees.shortName })
    .from(employees)
    .where(inArray(employees.userId, ids));
  return new Map(rows.map((r) => [r.userId!, r.name]));
}

/** Сотрудник логина в этой организации. */
export async function employeeIdOf(tx: Tx, userId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.userId, userId));
  return row?.id ?? null;
}

/**
 * Виды, назначенные сейчас, с их периодом и отчёты контрагента с месяца — для «Что изменится» и «Проверьте
 * отчёты». `scope` — какие отчёты видит сотрудник (false — никаких).
 */
export async function contractorPlanFacts(
  tx: Tx,
  contractorId: string,
  from: IsoDate,
  o: { reports: boolean; scope: SQL | undefined | false },
) {
  const types = await tx
    .select({
      code: reportTypes.code,
      name: reportTypes.shortName,
      period: sql<ReportPeriod>`coalesce(${assignments.ownPeriod}, ${reportTypes.period})`,
    })
    .from(assignments)
    .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
    .where(
      and(
        eq(assignments.contractorId, contractorId),
        isNull(assignments.endedOn),
        eq(reportTypes.oneOff, false),
      ),
    )
    .orderBy(asc(reportTypes.sortOrder));
  const list = o.reports
    ? await tx
        .select({
          id: reports.id,
          title: titleWithPlace(reportTypes.shortName),
          period: reports.period,
          periodStart: reports.periodStart,
          eventDate: reports.eventDate,
          dueDate: reports.dueDate,
          status: reports.status,
          visible: o.scope === false ? sql<boolean>`false` : sql<boolean>`${o.scope ?? sql`true`}`,
        })
        .from(reports)
        .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
        .innerJoin(contractors, eq(contractors.id, reports.contractorId))
        .where(
          and(
            eq(reports.contractorId, contractorId),
            eq(reports.superseded, false),
            ne(reports.status, 'not_required'),
            gte(reports.periodStart, from),
          ),
        )
        .orderBy(asc(reports.dueDate), asc(reportTypes.sortOrder))
    : [];
  return { types, reports: list };
}

/** Строка истории контрагента готовым текстом: «Запланировано с января 2027: …». */
export async function writeInfoNote(tx: Tx, contractorId: string, text: string): Promise<void> {
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    contractorId,
    changes: [infoNote(text)],
  });
}
export const infoNote = (text: string): HistoryChange => ({ field: 'infoNote', to: { text } });

export const plannedMonth = (p: Pick<PlannedChangeRow, 'month'>): YearMonth => monthOf(p.month);
