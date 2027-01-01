import { accountRef, accountRefOf, lastProjectAccount } from '../mgmt/money/pay-account';
import type { FirmAccountColumns } from '../mgmt/money/accounts';
import {
  auditActorName,
  formatSomWithUnit,
  MONEY_NOTE_MAX,
  opAmountLimit,
  projectLeft,
  projectPaymentProblem,
  projectPayRefusal,
  projectRefundProblem,
  RecordChangedError,
  RecordNotFoundError,
  type IsoDate,
  type ProjectStatus,
  type Tyiyn,
} from '@buhuchet/domain';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { assertMonthOpen } from '../mgmt/closing/month-lock';
import type { Tx } from '../client';
import type { FileListPart } from '../files/files';
import { createdByMe, replayed, requestBody } from '../request-key';
import { writeHistory, type HistoryEntry } from '../history';
import { MoneyRefusedError } from '../money/money-tax';
import { orgMenuSettings } from '../org/org';
import {
  projectOf,
  projectPaid,
  projectVisibility,
  setProjectStatus,
  type LockedProject,
  type ProjectContractor,
  type ProjectViewer,
} from './projects';
import { auditLog, contractors, employees, files, projectPayments, projects } from '../schema';

/*
 * Оплаты по проекту — транши (задача 2.26, часть 2; ТЗ «Оплата по проекту траншами», «Окно оплаты»;
 * прототип modules/projects.js — `projPay` → `tranchDlg`, «Оплаты (транши)» в `openProject`;
 * modules/fin-op.js — `opWin`, `opEditDlg`, `opDelDlg` с `src: 'pt'`). Права, область и видимость
 * проекта проверяет API; здесь — правила записи, блокировки и история. Транш не стирают: «Удалить» —
 * отметка с причиной. История транша — запись `project_payment`; в карточке проекта она видна вместе с
 * записями проекта (прототип: `log('p', p.id, …, {sub})`).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PaymentRecord = typeof projectPayments.$inferSelect;

/** Отказ с полем и суммой для текста (`{amount}`). */
const refuse = (
  code: ConstructorParameters<typeof MoneyRefusedError>[0],
  status: 400 | 409,
  field?: string,
  amount?: Tyiyn,
) =>
  new MoneyRefusedError(
    code,
    status,
    field,
    amount !== undefined ? { amount: formatSomWithUnit(amount) } : {},
  );

/* ───────────── Новый транш ───────────── */

export interface ProjectPaymentInput {
  amount: Tyiyn;
  date: IsoDate;
  note: string;
  /** Ключ повтора от окна (аудит 06.12, Н-82): повтор с ним отвечает первой записью. */
  requestKey?: string | null;
  /** «Куда поступили» — при включённом «Управленческом учёте»; у возврата — счёт последней оплаты. */
  account?: FirmAccountColumns;
}

/**
 * «Записать оплату» (прототип `projPay` → `tranchDlg`): у отменённого проекта — нельзя; при заданной
 * стоимости, полученной целиком, — «Получена вся планируемая стоимость», сумма — не больше остатка; без
 * стоимости — любая. Дата — не позже сегодняшней. История: «Оплата … (комментарий)».
 */
export async function addProjectPayment(
  tx: Tx,
  { project, contractor }: LockedProject,
  input: ProjectPaymentInput,
  ctx: {
    today: IsoDate;
    /** Перенос от другого контрагента (версия 223, П7): номер прежней операции. */
    movedFromId?: string;
  },
): Promise<{ id: string }> {
  const plan = project.plan === null ? null : Number(project.plan);
  // Повтор по ключу (Н-82) — под блокировкой, которую взял вызывающий.
  if (input.requestKey) {
    const [found] = await tx
      .select({
        id: projectPayments.id,
        mine: createdByMe(projectPayments.createdBy),
        owner: projectPayments.projectId,
        amount: projectPayments.amount,
        date: projectPayments.paidOn,
        note: projectPayments.note,
        account: accountRef(projectPayments),
      })
      .from(projectPayments)
      .where(eq(projectPayments.requestKey, input.requestKey));
    if (found) {
      const body = (x: {
        owner: string;
        amount: number;
        date: string;
        note: string;
        account: string;
      }) =>
        requestBody([x.owner, x.amount, x.date, x.note.trim().slice(0, MONEY_NOTE_MAX), x.account]);
      return replayed(
        { ...found, body: body({ ...found, amount: Number(found.amount) }) },
        body({
          owner: project.id,
          amount: input.amount,
          date: input.date,
          note: input.note,
          account: accountRefOf(input.account),
        }),
      )!;
    }
  }
  await assertMonthOpen(tx, { section: 'fee', dates: [input.date] });
  const paid = await projectPaid(tx, project.id);
  const refusal = projectPayRefusal({ status: project.status as ProjectStatus, plan, paid });
  if (refusal) throw refuse(refusal, 409);
  const problem = projectPaymentProblem(input.amount, plan ? projectLeft(plan, paid) : null);
  if (problem) throw refuse(problem.problem, 400, 'amount', problem.amount);
  if (input.date > ctx.today) throw refuse('money_date_future', 400, 'date');
  const note = input.note.trim().slice(0, MONEY_NOTE_MAX);
  const [row] = await tx
    .insert(projectPayments)
    .values({
      ...input.account,
      projectId: project.id,
      movedFromId: ctx.movedFromId ?? null,
      amount: input.amount,
      paidOn: input.date,
      note,
      requestKey: input.requestKey ?? null,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: projectPayments.id });
  await writeHistory(tx, {
    entity: 'project_payment',
    entityId: row!.id,
    action: 'create',
    changes: [
      { field: 'amount', to: input.amount },
      { field: 'paidOn', to: input.date },
      ...(note ? [{ field: 'note', to: note }] : []),
      ...(input.account?.accountKind
        ? [{ field: 'paymentAccount', to: input.account.accountLabel || input.account.accountKind }]
        : []),
    ],
    contractorId: contractor.id,
  });
  return { id: row!.id };
}

/* ───────────── Возврат по проекту ───────────── */

export interface ProjectRefundInput extends ProjectPaymentInput {
  /** «Оформить возврат» из окна «Отменить проект?»: после возврата — статус «Отменён». */
  cancel?: boolean;
}

/**
 * «Возврат по проекту» (ТЗ «Доработки 06.12.2026: исправления по аудиту», П9; прототип v196 `projBack`,
 * `projCancel`): по проекту что-то получено; сумма больше нуля и не больше полученного; дата не позже
 * сегодняшней. Запись — транш с `back` и положительной суммой: «Получено» уменьшается на неё. История:
 * «Возврат по проекту N сом: комментарий». С `cancel` проект в той же транзакции становится «Отменён».
 */
export async function addProjectRefund(
  tx: Tx,
  locked: LockedProject,
  input: ProjectRefundInput,
  ctx: {
    today: IsoDate;
    /** Проверки, которые повтор по ключу не повторяет (можно ли ещё отменить проект): после поиска повтора. */
    fresh?: () => void;
  },
): Promise<{ id: string }> {
  const { project, contractor } = locked;
  const note = input.note.trim().slice(0, MONEY_NOTE_MAX);
  if (input.requestKey) {
    const [found] = await tx
      .select({
        id: projectPayments.id,
        mine: createdByMe(projectPayments.createdBy),
        owner: projectPayments.projectId,
        back: projectPayments.back,
        amount: projectPayments.amount,
        date: projectPayments.paidOn,
        note: projectPayments.note,
      })
      .from(projectPayments)
      .where(eq(projectPayments.requestKey, input.requestKey));
    if (found) {
      const body = (x: {
        owner: string;
        back: boolean;
        amount: number;
        date: string;
        note: string;
      }) => requestBody([x.owner, x.back, x.amount, x.date, x.note]);
      return replayed(
        { ...found, body: body({ ...found, amount: Number(found.amount) }) },
        body({ owner: project.id, back: true, amount: input.amount, date: input.date, note }),
      )!;
    }
  }
  ctx.fresh?.();
  await assertMonthOpen(tx, { section: 'fee', dates: [input.date] });
  const paid = await projectPaid(tx, project.id);
  const problem = projectRefundProblem(input.amount, paid);
  if (problem)
    throw refuse(
      problem.problem,
      problem.problem === 'project_back_none' ? 409 : 400,
      problem.problem === 'project_back_none' ? undefined : 'amount',
      problem.amount,
    );
  if (input.date > ctx.today) throw refuse('money_date_future', 400, 'date');
  const [row] = await tx
    .insert(projectPayments)
    .values({
      ...(await lastProjectAccount(tx, project.id)),
      projectId: project.id,
      back: true,
      amount: input.amount,
      paidOn: input.date,
      note,
      requestKey: input.requestKey ?? null,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: projectPayments.id });
  await writeHistory(tx, {
    entity: 'project_payment',
    entityId: row!.id,
    action: 'create',
    changes: [
      { field: 'back', to: true },
      { field: 'amount', to: input.amount },
      { field: 'paidOn', to: input.date },
      ...(note ? [{ field: 'note', to: note }] : []),
    ],
    contractorId: contractor.id,
  });
  if (input.cancel && project.status !== 'cancelled')
    await setProjectStatus(tx, locked, 'cancelled', {});
  return { id: row!.id };
}

/* ───────────── Транш ───────────── */

export interface LockedProjectPayment extends LockedProject {
  payment: PaymentRecord;
}

/**
 * Транш проекта, который сотрудник видит (`where` — видимость проекта и область над `contractors`);
 * `lock` — заблокировать проект и транш (изменение и удаление не обгоняют новые транши и смену
 * стоимости). Нет такого или проект не виден — `RecordNotFoundError`.
 */
export async function projectPaymentOf(
  tx: Tx,
  id: string,
  where: SQL | undefined,
  lock: boolean,
): Promise<LockedProjectPayment> {
  if (!UUID.test(id)) throw new RecordNotFoundError('project_payment', id);
  const [row] = await tx
    .select({ projectId: projectPayments.projectId })
    .from(projectPayments)
    .where(eq(projectPayments.id, id));
  if (!row) throw new RecordNotFoundError('project_payment', id);
  let found: LockedProject;
  try {
    found = await projectOf(tx, row.projectId, where, lock);
  } catch (e) {
    if (e instanceof RecordNotFoundError) throw new RecordNotFoundError('project_payment', id);
    throw e;
  }
  const q = tx.select().from(projectPayments).where(eq(projectPayments.id, id));
  const [payment] = lock ? await q.for('no key update') : await q;
  if (!payment) throw new RecordNotFoundError('project_payment', id);
  return { ...found, payment };
}

const ptCreated = alias(employees, 'pt_created');
const ptUpdated = alias(employees, 'pt_updated');
const ptDeleted = alias(employees, 'pt_deleted');
const ptActor = alias(employees, 'pt_hist_actor');

export interface ProjectPaymentHistoryRow {
  id: number;
  at: Date;
  actorName: string | null;
  action: string;
  changes: unknown;
  reason: string | null;
}

/** Окно транша (прототип opWin с `src: 'pt'`). */
export interface ProjectPaymentCard extends LockedProjectPayment {
  /** Получено по проекту (действующие транши). */
  paid: Tyiyn;
  createdName: string | null;
  updatedName: string | null;
  deletedName: string | null;
  /** История транша (прототип `opHistHtml` с `sub`), сначала новые. */
  history: ProjectPaymentHistoryRow[];
}

export async function projectPaymentCard(
  tx: Tx,
  id: string,
  where: SQL | undefined,
): Promise<ProjectPaymentCard | null> {
  let found: LockedProjectPayment;
  try {
    found = await projectPaymentOf(tx, id, where, false);
  } catch (e) {
    if (e instanceof RecordNotFoundError) return null;
    throw e;
  }
  const [names, paid, history] = await Promise.all([
    tx
      .select({
        created: ptCreated.shortName,
        updated: ptUpdated.shortName,
        deleted: ptDeleted.shortName,
      })
      .from(projectPayments)
      .leftJoin(ptCreated, eq(ptCreated.userId, projectPayments.createdBy))
      .leftJoin(ptUpdated, eq(ptUpdated.userId, projectPayments.updatedBy))
      .leftJoin(ptDeleted, eq(ptDeleted.userId, projectPayments.deletedBy))
      .where(eq(projectPayments.id, id)),
    projectPaid(tx, found.project.id),
    tx
      .select({
        id: auditLog.id,
        at: auditLog.at,
        actorUserId: auditLog.actorUserId,
        actorName: ptActor.shortName,
        action: auditLog.action,
        changes: auditLog.changes,
        reason: auditLog.reason,
      })
      .from(auditLog)
      .leftJoin(ptActor, eq(ptActor.userId, auditLog.actorUserId))
      .where(and(eq(auditLog.entity, 'project_payment'), eq(auditLog.entityId, id)))
      .orderBy(desc(auditLog.at), desc(auditLog.id)),
  ]);
  const n = names[0];
  return {
    ...found,
    paid,
    createdName: n?.created ?? null,
    updatedName: n?.updated ?? null,
    deletedName: n?.deleted ?? null,
    history: history.map(({ actorUserId, actorName, ...h }) => ({
      ...h,
      actorName: auditActorName(actorUserId, actorName),
    })),
  };
}

/** Транш в карточке проекта (прототип: таблица «Оплаты (транши)»). */
export interface ProjectPaymentLine {
  id: string;
  /** Возврат по проекту (П9 аудита 06.12): метка «возврат», сумма с минусом. */
  back: boolean;
  date: IsoDate;
  amount: Tyiyn;
  note: string;
  edited: boolean;
  /** Кто записал (прототип «Записал»: `whoName(x.by)`). */
  by: string | null;
  /** Названия файлов транша (прототип: столбец «Файлы»). */
  files: string[];
}

const ptBy = alias(employees, 'pt_by');

/** Действующие транши проекта по дате, сначала ранние (прототип: `p.pays.filter(x => !x.del)`). */
export async function projectPaymentLines(
  tx: Tx,
  projectId: string,
): Promise<ProjectPaymentLine[]> {
  const rows = await tx
    .select({
      id: projectPayments.id,
      back: projectPayments.back,
      date: projectPayments.paidOn,
      amount: projectPayments.amount,
      note: projectPayments.note,
      edited: projectPayments.edited,
      by: ptBy.shortName,
      files: sql<
        string[]
      >`array(select pf.name from ${files} pf where pf.source_kind = 'project_payment' and pf.source_id = ${projectPayments.id} and pf.state = 'ready' order by pf.created_at, pf.id)`,
    })
    .from(projectPayments)
    .leftJoin(ptBy, eq(ptBy.userId, projectPayments.createdBy))
    .where(and(eq(projectPayments.projectId, projectId), sql`${projectPayments.deletedAt} is null`))
    .orderBy(asc(projectPayments.paidOn), asc(projectPayments.createdAt));
  return rows.map((r) => ({ ...r, amount: Number(r.amount), files: r.files ?? [] }));
}

/* ───────────── Изменить и удалить ───────────── */

export interface ProjectPaymentEditInput {
  version: number;
  amount: Tyiyn;
  date: IsoDate;
  note: string;
  reason: string;
}

/**
 * «Сохранить» в окне «Изменить: оплата по проекту» (прототип opEditDlg с `pt`): сумма больше нуля и при
 * заданной стоимости — не больше неё без остальных траншей (`opMax`), у возврата — не больше полученного
 * вместе с ним и не меньше излишка над стоимостью (О-125); дата не позже сегодняшней, причина — если меняются сумма или дата. Уменьшить оплату так,
 * что «Получено» станет меньше нуля, нельзя (docs/deviations.md п. Ф-4). Любое изменение ставит
 * «изменён».
 */
export async function editProjectPayment(
  tx: Tx,
  { payment, project, contractor }: LockedProjectPayment,
  input: ProjectPaymentEditInput,
  ctx: { today: IsoDate },
): Promise<{ changed: boolean }> {
  if (payment.deletedAt) throw refuse('op_deleted', 409);
  if (payment.version !== input.version)
    throw new RecordChangedError('project_payment', payment.id, payment.version);
  await assertMonthOpen(tx, { section: 'fee', dates: [payment.paidOn, input.date] });
  const amount0 = Number(payment.amount);
  if (!(Number.isInteger(input.amount) && input.amount > 0))
    throw refuse('op_amount_required', 400, 'amount');
  const paid = await projectPaid(tx, project.id);
  const limit = opAmountLimit('pt', amount0, {
    available: 0,
    free: 0,
    orgHeld: 0,
    project: {
      plan: project.plan === null ? null : Number(project.plan),
      paid,
      back: payment.back,
    },
  });
  if (limit && input.amount > limit.max)
    throw new MoneyRefusedError(limit.code, 400, 'amount', limit.params);
  // Прежняя сумма проходит: примечание и дату правят и там, где «Получено» уже больше стоимости.
  if (limit?.min && input.amount < Math.min(limit.min, amount0))
    throw new MoneyRefusedError('op_project_back_min', 400, 'amount', {
      min: formatSomWithUnit(Math.min(limit.min, amount0)),
    });
  // ОТКЛОНЕНИЕ: docs/deviations.md#Ф-4 — «Получено» не уходит ниже нуля.
  if (!payment.back && paid - amount0 + input.amount < 0)
    throw refuse('project_paid_negative', 409, 'amount');
  if (input.date > ctx.today) throw refuse('money_date_future', 400, 'date');
  const note = input.note.trim().slice(0, MONEY_NOTE_MAX);
  const changes: NonNullable<HistoryEntry['changes']> = [];
  if (input.amount !== amount0) changes.push({ field: 'amount', from: amount0, to: input.amount });
  if (input.date !== payment.paidOn)
    changes.push({ field: 'paidOn', from: payment.paidOn, to: input.date });
  if (note !== payment.note) changes.push({ field: 'note', from: payment.note, to: note });
  const reason = input.reason.trim();
  if (changes.some((x) => x.field !== 'note') && !reason)
    throw refuse('op_reason_required', 400, 'reason');
  if (!changes.length) return { changed: false };
  await tx
    .update(projectPayments)
    .set({
      amount: input.amount,
      paidOn: input.date,
      note,
      edited: true,
      version: sql`${projectPayments.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(projectPayments.id, payment.id));
  await writeHistory(tx, {
    entity: 'project_payment',
    entityId: payment.id,
    action: 'update',
    changes,
    reason: reason || null,
    contractorId: contractor.id,
  });
  return { changed: true };
}

/**
 * «Удалить» транш (прототип opDelDlg с `pt`): отметка с причиной, «получено» по проекту уменьшится (у
 * возврата — увеличится). Оплату, без которой «Получено» станет меньше нуля, не удаляют, пока есть
 * возврат (docs/deviations.md п. Ф-4), а возврат — если «Получено» станет больше стоимости (О-125).
 */
export async function deleteProjectPayment(
  tx: Tx,
  { payment, project, contractor }: LockedProjectPayment,
  reason: string,
  /** Имя нового контрагента: транш не удаляют, а переносят (версия 223, П7). */
  movedTo?: string,
): Promise<void> {
  if (payment.deletedAt) throw refuse('op_deleted', 409);
  const why = reason.trim();
  if (!why) throw refuse('op_reason_required', 400, 'reason');
  await assertMonthOpen(tx, { section: 'fee', dates: [payment.paidOn] });
  const paid = await projectPaid(tx, project.id);
  const amount = Number(payment.amount);
  // ОТКЛОНЕНИЕ: docs/deviations.md#Ф-4
  if (!payment.back && paid - amount < 0) throw refuse('project_paid_negative', 409);
  // После возврата клиент заплатил снова: без возврата «Получено» стало бы больше стоимости (прототип v228 `opDelDlg`).
  if (payment.back && project.plan !== null && paid + amount > Number(project.plan))
    throw new MoneyRefusedError('project_back_delete_over', 409, undefined, {
      paid: formatSomWithUnit(paid + amount),
      amount: formatSomWithUnit(Number(project.plan)),
    });
  await tx
    .update(projectPayments)
    .set({
      deletedAt: sql`now()`,
      deletedBy: sql`app.current_user_id()`,
      deleteReason: why,
      version: sql`${projectPayments.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(projectPayments.id, payment.id));
  await writeHistory(tx, {
    entity: 'project_payment',
    entityId: payment.id,
    action: 'delete',
    changes: [
      ...(payment.back ? [{ field: 'back', from: true }] : []),
      { field: 'amount', from: Number(payment.amount) },
      { field: 'paidOn', from: payment.paidOn },
      ...(movedTo ? [{ field: 'movedTo', to: movedTo }] : []),
    ],
    reason: why,
    contractorId: contractor.id,
  });
}

/* ───────────── Файлы ───────────── */

/**
 * Транш — источник файлов («Файлы: платёжка, чек»): виден ли его проект сотруднику (`where`), удалён ли
 * транш, контрагент и ответственные проекта, включены ли «Проекты контрагентов» и «Плата за
 * обслуживание» (от неё зависит, видны ли деньги проектов).
 */
export async function projectPaymentFileSource(
  tx: Tx,
  id: string,
  where: SQL | undefined,
): Promise<{
  contractor: ProjectContractor;
  members: string[];
  projectId: string;
  deleted: boolean;
  projectsOn: boolean;
  feeOn: boolean;
  finopsOn: boolean;
} | null> {
  try {
    const p = await projectPaymentOf(tx, id, where, false);
    const { features } = await orgMenuSettings(tx, p.payment.orgId);
    return {
      contractor: p.contractor,
      members: p.members,
      projectId: p.project.id,
      deleted: !!p.payment.deletedAt,
      projectsOn: features.projects,
      feeOn: features.fee,
      finopsOn: features.finops,
    };
  } catch (e) {
    if (e instanceof RecordNotFoundError) return null;
    throw e;
  }
}

/**
 * Файлы траншей в Файловом менеджере (прототип `allFiles`: вместе с файлами проекта — вид «Проект»,
 * источник — название проекта, «Перейти к источнику» — карточка проекта): проект, который сотрудник
 * видит (`projectVisibility`), и — если задано — условие над контрагентом (`contractors`); `ref` —
 * номер проекта.
 */
export function projectPaymentFilesPart(
  viewer: ProjectViewer,
  contractorWhere?: SQL,
): FileListPart {
  const projectId = sql`(select ${projectPayments.projectId} from ${projectPayments} where ${projectPayments.id} = ${files.sourceId})`;
  return {
    visible: sql`exists (select 1 from ${projects} join ${contractors} on ${contractors.id} = ${projects.contractorId} where ${projects.id} = ${projectId} and ${projectVisibility(viewer) ?? sql`true`} and ${contractorWhere ?? sql`true`})`,
    source: sql`(select ${projects.name} from ${projects} where ${projects.id} = ${projectId})`,
    ref: sql`(${projectId})::text`,
  };
}
