import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  applyBulkFill,
  bulkFillContractors,
  FeeRefusedError,
  orgMenuSettings,
  phoneCodes,
  withOrgContext,
  type BulkFillContractor,
} from '@buhuchet/db';
import {
  cpFillFeeChanges,
  cpFillMissing,
  cpFillMoney,
  cpFillPlan,
  cpFillReasonNeeded,
  cpFeeMoney,
  FEE_MESSAGES,
  feeImpact,
  formatText,
  hasPermission,
  phoneProblem,
  RecordNotFoundError,
  type CpFillChange,
  type CpFillCol,
  type CpFillValues,
  isMineOf,
} from '@buhuchet/domain';
import {
  CpBulkFillCurrent,
  CpBulkFillCurrentRequest,
  CpBulkFillRequest,
  CpBulkFillResult,
  type CpBulkFillLine,
  type CpBulkFillRow,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { ownReportsEmployeeOf } from '../reports/common';
import { CP_PARAMS_ROWS_MAX, FEATURE_OFF, planCheck, withApplySlot } from './bulk-params';
import { notFound } from './card';
import { error, scopeSqlOf, subjectOf, todayOf, translateOf } from './common';
import { serviceFail, serviceTextsOf } from './service';

/*
 * «Заполнить по списку» у выбранных контрагентов (доработки 10.12.2026, параметры оплаты, блок 1, пункт 3;
 * прототип v202 `cpFillDlg`): у каждого контрагента своё значение. Право «Массово изменять параметры
 * контрагентов» и у каждого заполненного столбца — его собственное право, как в карточке; столбцы оплаты — при
 * включённой «Плате за обслуживание». Контрагенты — все в области группы «Контрагенты», иначе отказ целиком.
 * Что изменится, что неверно и кто пропускается — правила `cpFillPlan` домена, общие с окном.
 */

export const bulkFillCurrentRoute = createRoute({
  method: 'post',
  path: '/contractors/bulk-fill/current',
  tags: ['contractors'],
  summary: '«Заполнить по списку»: текущие значения выбранных контрагентов',
  middleware: [requirePermission('cpView'), requirePermission('cpBulk')] as const,
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CpBulkFillCurrentRequest } },
    },
  },
  responses: {
    200: {
      description:
        'Строки таблицы в порядке выбранных: название, ИНН и текущие значения; плата — тому, кто её видит',
      content: { 'application/json': { schema: CpBulkFillCurrent } },
    },
    400: { description: 'Неверные данные: пусто, повторы, больше 500', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Массово изменять параметры контрагентов»', content: error },
    404: {
      description: 'Кого-то из контрагентов нет или он вне области сотрудника',
      content: error,
    },
  },
});

export function bulkFillCurrentHandler(
  deps: ApiDeps,
): RouteHandler<typeof bulkFillCurrentRoute, AppEnv> {
  return async (c) => {
    const { ids } = c.req.valid('json');
    const subject = subjectOf(c);
    const ctx = orgContextOf(c);
    const today = todayOf(deps);
    const body = await withOrgContext(deps.db, ctx, async (tx) => {
      const { features } = await orgMenuSettings(tx, ctx.orgId);
      let cs: BulkFillContractor[];
      try {
        cs = await bulkFillContractors(tx, ids, scopeSqlOf(subject), {
          lock: false,
          fee: features.fee && hasPermission(subject, 'fee'),
          today,
          t: null,
        });
      } catch (err) {
        if (err instanceof RecordNotFoundError) notFound();
        throw err;
      }
      return {
        rows: cs.map((x) => ({
          id: x.id,
          name: x.name,
          inn: x.inn,
          archived: x.archived,
          oneOff: x.oneOff,
          start: x.start,
          phone: x.phone,
          head: x.head,
          contact: x.contact,
          note: x.note,
          contractNo: x.contractNo,
          contractDate: x.contractDate,
          fee: x.fee
            ? {
                tariffs: x.fee.tariffs.map((t) => ({
                  amount: t.amount,
                  period: t.period,
                  from: t.from,
                })),
                feeDay: x.feeDay,
                createdOn: x.fee.createdOn,
                fromStart: !!x.fee.fromStart,
              }
            : null,
        })),
      };
    });
    return c.json(body, 200);
  };
}

export const bulkFillRoute = createRoute({
  method: 'post',
  path: '/contractors/bulk-fill',
  tags: ['contractors'],
  summary: '«Заполнить по списку»: что изменится и запись',
  middleware: [requirePermission('cpView'), requirePermission('cpBulk')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: CpBulkFillRequest } } },
  },
  responses: {
    200: {
      description:
        'Скольким изменится (у `apply` — изменилось), «было → станет» и долг по контрагентам, «Деньги», пропущенные с причиной, неверные ячейки (с ними ничего не записывается)',
      content: { 'application/json': { schema: CpBulkFillResult } },
    },
    400: {
      description:
        'Неверные данные: пусто, повторы, больше 500, строка не выбранного контрагента, неверный телефон, нет обязательной причины',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Массово изменять параметры контрагентов» или права заполненного столбца; «Плата за обслуживание» выключена',
      content: error,
    },
    404: {
      description:
        'Кого-то из контрагентов нет или он вне области сотрудника — не меняется ни один',
      content: error,
    },
    409: { description: 'Контрагент изменён одновременно с записью', content: error },
    429: {
      description: '«Применить»: идёт прежнее изменение пользователя или за час их уже 60',
      content: error,
    },
  },
});

/** Заполненные столбцы строки (права и функция проверяются по ним). */
function rowCols(r: CpBulkFillRow): CpFillCol[] {
  const out: CpFillCol[] = [];
  if (r.fee) out.push('fee');
  if (r.fday !== undefined) out.push('fday');
  if (r.start !== undefined) out.push('start');
  if (r.phone !== undefined) out.push('phone');
  if (r.head !== undefined) out.push('head');
  if (r.contact !== undefined) out.push('contact');
  if (r.contractNo !== undefined) out.push('cno');
  if (r.contractDate !== undefined) out.push('cdate');
  if (r.note !== undefined) out.push('note');
  return out;
}

/**
 * «Далее» (без `apply`) — шаг «Проверьте, что изменится»; «Применить» (`apply`) — всё одной транзакцией:
 * контрагенты заблокированы, план считается заново по свежим данным и записывается. Неверные ячейки — ничего
 * не пишется, окно возвращается к таблице; данные изменились после шага проверки — шаг заново.
 */
export function bulkFillHandler(deps: ApiDeps): RouteHandler<typeof bulkFillRoute, AppEnv> {
  return async (c) => {
    const { ids, rows, fromStart, reason, cols: shown, apply, check } = c.req.valid('json');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const cols = new Set(rows.flatMap(rowCols));
    for (const col of cols) {
      const missing = cpFillMissing(col, (p) => hasPermission(subject, p));
      if (missing.length)
        apiFail(403, 'forbidden', 'Нет права на это действие', { param: col, missing });
    }
    const values = new Map<string, CpFillValues>(rows.map(({ id, ...v }) => [id, v]));
    const starts = new Map(rows.flatMap((r) => (r.start ? [[r.id, r.start] as const] : [])));
    const t = apply || starts.size ? await translateOf(deps) : null;
    const scope = scopeSqlOf(subject);
    const ctx = orgContextOf(c);
    const feeSeen = hasPermission(subject, 'fee');
    const own = ownReportsEmployeeOf(subject);
    const run = () =>
      withOrgContext(deps.db, ctx, async (tx) => {
        const { features } = await orgMenuSettings(tx, ctx.orgId);
        if (!features.fee && (cols.has('fee') || cols.has('fday'))) {
          apiFail(403, FEATURE_OFF.fee.code, FEATURE_OFF.fee.text, {
            param: cols.has('fee') ? 'fee' : 'fday',
          });
        }
        if (cols.has('phone')) {
          const codes = await phoneCodes(tx);
          for (const r of rows) {
            const bad = r.phone !== undefined ? phoneProblem(r.phone, codes) : null;
            if (bad) apiFail(400, 'invalid_phone', bad, { field: 'phone', id: r.id });
          }
        }
        let cs: BulkFillContractor[];
        try {
          cs = await bulkFillContractors(tx, ids, scope, {
            lock: apply,
            fee: features.fee && feeSeen,
            starts,
            today,
            t,
          });
        } catch (err) {
          if (err instanceof RecordNotFoundError) notFound();
          throw err;
        }
        const plan = cpFillPlan(cs, values, {
          pre: fromStart,
          today,
          ...(shown ? { cols: shown } : {}),
        });
        const byId = new Map(cs.map((x) => [x.id, x]));
        // Месяц оплаты и сданный отчёт называем только тому, кто их видит (как «Изменить контрагента»).
        // ОТКЛОНЕНИЕ: docs/deviations.md#О-73 — прототип называет месяц оплаты и отчёт любому.
        // Тому, кто их не видит, — только до какого месяца или даты можно.
        const errors = plan.errors.map((e) => {
          // Плату видит тот, у кого право и включена функция (`feeVisible` в save.ts, п. О-73).
          if (e.code === 'start_paid' && !(features.fee && feeSeen))
            return { id: e.id, col: e.col, code: 'start_limit' as const, month: e.month };
          if (e.code === 'start_report') {
            const x = byId.get(e.id)!;
            const seen =
              hasPermission(subject, 'repView') &&
              (own === null ||
                isMineOf(subject, x.responsibleId) ||
                isMineOf(subject, x.startReportResponsible));
            if (!seen) return { id: e.id, col: e.col, code: 'start_limit' as const, date: e.date };
          }
          return e;
        });
        if (!errors.length && cpFillReasonNeeded(plan.change, today) && !reason) {
          apiFail(400, 'cp_params_reason', 'Укажите причину', { field: 'reason' });
        }
        const preview = {
          selected: cs.length,
          changed: plan.change.size,
          ...fillRows(cs, plan.change, today, feeSeen),
          skipped: plan.skipped.map((s) => ({ ...s, name: byId.get(s.id)!.name })),
          errors,
        };
        const seen = planCheck(preview);
        // Неверные ячейки — ничего не пишем: окно показывает их в таблице.
        if (errors.length) return { ...preview, applied: false, check: seen };
        // Данные изменились после шага проверки — ничего не пишем, шаг заново (ТЗ 10.12.2026, блок 4, п. 3).
        if (apply && check !== undefined && check !== seen) {
          return { ...preview, applied: false, check: seen, stale: true };
        }
        if (!apply) return { ...preview, applied: false, check: seen };
        if (plan.change.size) {
          try {
            await applyBulkFill(tx, {
              orgId: ctx.orgId,
              contractors: cs,
              change: plan.change,
              reason,
              note: t!('cp.fill.fee_note'),
              today,
              scope,
              serviceTexts: serviceTextsOf(t!),
            });
          } catch (err) {
            if (err instanceof FeeRefusedError) {
              const details = { ...(err.field ? { field: err.field } : {}), ...(err.params ?? {}) };
              apiFail(err.status, err.code, formatText(FEE_MESSAGES[err.code], details), details);
            }
            serviceFail(err);
          }
        }
        return { ...preview, rows: [], rowsTotal: 0, money: null, applied: true, check: seen };
      });
    const body = apply ? await withApplySlot(deps, c.get('session')!.userId, run) : await run();
    return c.json(body, 200);
  };
}

/** Строки «было → станет» одного контрагента (прототип `txt`). */
function changeLines(ch: CpFillChange): CpBulkFillLine[] {
  const out: CpBulkFillLine[] = [];
  if (ch.tariff) {
    const { amount, period, from, was } = ch.tariff;
    out.push({
      k: 'tariff',
      amount,
      period,
      from,
      was: was ? { amount: was.amount, period: was.period } : null,
    });
  }
  if (ch.fday) out.push({ k: 'fday', ...ch.fday });
  if (ch.start) out.push({ k: 'start', ...ch.start });
  for (const k of ['phone', 'head', 'contact', 'note', 'contractNo'] as const) {
    const x = ch[k];
    if (x) out.push({ k, ...x });
  }
  if (ch.contractDate) out.push({ k: 'contractDate', ...ch.contractDate });
  return out;
}

/**
 * «Что изменится» по контрагентам в порядке выбранных (первые 200) с долгом до и после и «Деньги» (прототип v202
 * `cpFillDlg`, шаг 2): у каждого — его правки платы общим `feeImpact`. Суммы — только с правом «Видеть плату».
 */
function fillRows(
  cs: readonly BulkFillContractor[],
  change: ReadonlyMap<string, CpFillChange>,
  today: string,
  feeSeen: boolean,
) {
  const impacts = new Map<string, ReturnType<typeof feeImpact>>();
  if (feeSeen) {
    for (const x of cs) {
      const ch = change.get(x.id);
      if (!ch || !x.fee || !cpFillMoney(ch)) continue;
      impacts.set(x.id, feeImpact(x.fee, cpFillFeeChanges(ch), x.feePayments ?? [], today));
    }
  }
  const listed = cs.filter((x) => change.has(x.id));
  const rows = listed.slice(0, CP_PARAMS_ROWS_MAX).map((x) => {
    const imp = impacts.get(x.id);
    return {
      id: x.id,
      name: x.name,
      lines: changeLines(change.get(x.id)!),
      ...(imp ? { debt: { before: imp.debtBefore, after: imp.debtAfter } } : {}),
    };
  });
  return {
    rows,
    rowsTotal: listed.length,
    money: impacts.size ? cpFeeMoney([...impacts.values()]) : null,
  };
}
