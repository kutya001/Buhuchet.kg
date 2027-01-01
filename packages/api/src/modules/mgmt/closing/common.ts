import {
  accountingSince,
  closingCheck,
  ClosingRefusedError,
  monthStats,
  openSections,
  orgMenuSettings,
  reportConfirmPolicy,
  withOrgContext,
  type ClosingContext,
  type ClosingRecord,
  type MonthStats,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  closingDiff,
  closingLater,
  closingProgress,
  closingState,
  hasPermission,
  type AccessSubject,
  type Feature,
} from '@buhuchet/domain';
import { ApiError, type ClosingFigures, type ClosingRow } from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { apiFail } from '../../../errors';
import { orgContextOf } from '../../../middleware/access';
import { serverTexts } from '../../l10n/texts';

/*
 * Общее закрытия месяца («Учёт», поток 3; правила v229 Н1–Н10, О1–О5): функция «Управленческий учёт», кто что может,
 * строка документа. Смотреть — `maView`, закрывать и переносить задачи — `maClose`, открывать — только владелец.
 */

export const error = { 'application/json': { schema: ApiError } };
export const json = <S>(schema: S) => ({ 'application/json': { schema } });
export const body = <S>(schema: S) => ({ required: true, content: json(schema) });
export const unauthorized = { description: 'Нет входа', content: error };
export const off = (right: string) => ({
  description: `«Управленческий учёт» выключен в учётной политике или нет права ${right}`,
  content: error,
});
export const VIEW = off('«Видеть деньги и отчёты фирмы»');
export const CLOSE = off('«Закрывать период»');
export const OWNER = {
  description: '«Управленческий учёт» выключен или это не владелец организации',
  content: error,
};
export const conflict = {
  description:
    'Документ изменён другим пользователем, условия не выполнены, месяц уже закрыт или открыт, идут другие записи',
  content: error,
};
export const notFound = { description: 'Нет такого документа', content: error };
export const badRequest = { description: 'Неверные данные', content: error };

export function subjectOf(c: Context<AppEnv>): AccessSubject {
  return c.get('access')!.subject;
}

/** Открыть закрытое может только владелец (Н8, О1): права `maClose` мало. */
export function requireOwner(c: Context<AppEnv>): void {
  if (!subjectOf(c).isOwner)
    apiFail(
      403,
      'closing_owner_only',
      'Открыть закрытый месяц или его раздел может только владелец',
    );
}

export type Features = Record<Feature, boolean>;
export interface ClosingScope {
  tx: Tx;
  orgId: string;
  features: Features;
  ctx: ClosingContext;
}

/** Транзакция модуля: «Учёт» выключен — 403 `mgmt_off`; отказы правил закрытия — ответом API. */
export async function inClosing<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  fn: (s: ClosingScope) => Promise<T>,
  kind?: 'export',
): Promise<T> {
  const org = orgContextOf(c);
  const t = await serverTexts(deps);
  return withOrgContext(deps.db, kind ? { ...org, kind } : org, async (tx) => {
    const { features } = await orgMenuSettings(tx, org.orgId);
    if (!features.mgmt) apiFail(403, 'mgmt_off', 'Функция «Управленческий учёт» выключена');
    const { confirm } = await reportConfirmPolicy(tx, org.orgId);
    try {
      return await fn({
        tx,
        orgId: org.orgId,
        features,
        ctx: {
          today: bishkekDate(deps.clock.now()),
          features: {
            tasks: features.tasks,
            indicators: features.indicators,
            reportConfirm: confirm,
          },
          t,
        },
      });
    } catch (e) {
      if (e instanceof ClosingRefusedError) apiFail(e.status, e.code, e.message, e.details);
      throw e;
    }
  });
}

/** Деньги клиентов в итогах: «Учёт оплаты налогов» и «Просматривать финансовые операции». */
export const clientMoneySeen = (subject: AccessSubject, features: Features): boolean =>
  features.taxpay && hasPermission(subject, 'finView');

export function figuresOf(s: MonthStats, clients: boolean): ClosingFigures {
  const { totals: t, work: w } = s;
  return {
    inc: t.inc,
    exp: t.exp,
    net: t.net,
    in: t.in,
    out: t.out,
    b0: t.b0,
    b1: t.b1,
    clIn: clients ? t.clIn : null,
    clPay: clients ? t.clPay : null,
    reportsDone: w.reportsDone,
    reportsOpen: w.reportsOpen,
    reportsWaiting: w.reportsWaiting,
    reportsNotRequired: w.reportsNotRequired,
    tasksDone: w.tasksDone,
    tasksLeft: w.tasksLeft,
    kpiFilled: s.kpi.filled.size,
    kpiNeed: s.kpi.need.length,
    contractors: w.contractors,
    contractorsNew: w.contractorsNew,
  };
}

/** Изменения итогов, которые сотруднику видны: деньги клиентов — по своему праву. */
export const diffOf = (c: ClosingRecord, stats: MonthStats, clients: boolean) =>
  c.status === 'closed'
    ? closingDiff(c.totals, stats.totals).filter(
        (d) => clients || (d.key !== 'clIn' && d.key !== 'clPay'),
      )
    : [];

/** Строка документа: цифры месяца и состояние. */
export async function rowOf(
  { tx, ctx, features }: ClosingScope,
  c: ClosingRecord,
  all: readonly ClosingRecord[],
  stats: MonthStats,
  subject: AccessSubject,
): Promise<ClosingRow & Awaited<ReturnType<typeof closingCheck>>> {
  const clients = clientMoneySeen(subject, features);
  const since = await accountingSince(tx, ctx.today);
  const check = await closingCheck(tx, c.month, stats, { ...ctx, since });
  const progress = closingProgress(check.conditions);
  const open = openSections(c);
  return {
    id: c.id,
    number: c.number,
    month: c.month,
    state: closingState(c.status, { ready: progress.ready, open: open.length }),
    status: c.status,
    version: c.version,
    drift: diffOf(c, stats, clients).length > 0,
    progress,
    figures: figuresOf(stats, clients),
    open,
    closedOn: c.status === 'closed' && c.closedAt ? bishkekDate(c.closedAt) : null,
    closedBy: c.status === 'closed' ? c.closedBy : null,
    moved: c.movedTaskIds.length,
    reason: c.lastReason,
    events: c.events,
    later: closingLater(
      c.month,
      all.filter((x) => x.status === 'closed').map((x) => x.month),
    ),
    ...check,
  };
}

export async function statsOf(
  { tx, ctx }: ClosingScope,
  list: readonly ClosingRecord[],
): Promise<Map<string, MonthStats>> {
  return monthStats(
    tx,
    list.map((c) => c.month),
    ctx,
  );
}
