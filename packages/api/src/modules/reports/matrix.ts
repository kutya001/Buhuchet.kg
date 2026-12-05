import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  activeAssignments,
  assignmentDefaultFrom,
  assignmentEndPreview,
  compatibilitySubject,
  contractorGkedDicts,
  createAssignment,
  lockAssignee,
  massAssignOptions,
  massAssignPlans,
  orgMenuSettings,
  reportMatrix,
  responsibleOptions,
  singleTaxRateRows,
  singleTaxSubject,
  updateAssignment,
  withOrgContext,
} from '@buhuchet/db';
import {
  defaultSingleTaxRates,
  isSingleTaxType,
  periodFull,
  typeIncompatibility,
} from '@buhuchet/domain';
import {
  AssignmentBulkCreate,
  AssignmentBulkResult,
  AssignmentEndPreview,
  AssignmentIdParam,
  AssignmentMassOptions,
  AssignmentMassQuery,
  ReportMatrix,
  ReportMatrixQuery,
  ResponsibleOptions,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { subjectOf, todayOf, translateOf } from '../contractors/common';
import { checkFields, typeFor } from './assignments';
import { assigneeScopeOf, assignmentTexts, error, withReportErrors } from './common';

/*
 * «Кто что сдаёт» и массовое назначение (задача 2.15; ТЗ «Назначение отчётов контрагентам» → «Массово:
 * «НДС сдают вот эти компании»» и «Вкладка «Кто что сдаёт»»; прототип modules/reports.js `renderMatrix`,
 * modules/contractors.js `massAssignDlg`, `unassignDlg`): сетка, окно массового назначения и его
 * «Назначить», число отчётов, которые получат «Не требуется» при снятии, и сотрудники для «сменить»
 * ответственного. Галочка сетки назначает `POST /api/assignments` и снимает
 * `POST /api/assignments/{id}/end` (задача 2.06).
 */

const noAssign = { description: 'Нет права «Назначать отчёты контрагентам»', content: error };

export const reportMatrixRoute = createRoute({
  method: 'get',
  path: '/reports/matrix',
  tags: ['reports'],
  summary: 'Сетка «Кто что сдаёт»',
  middleware: [requirePermission('repView')] as const,
  request: { query: ReportMatrixQuery },
  responses: {
    200: {
      description:
        'Контрагенты в области сотрудника без архивных × подключённые виды: действующие назначения и почему вид не подходит',
      content: { 'application/json': { schema: ReportMatrix } },
    },
    400: { description: 'Неверный поиск', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Просматривать отчёты»', content: error },
  },
});

/** Область — как у назначений («Свои» — свои контрагенты): галочка сетки назначает и снимает. */
export function reportMatrixHandler(deps: ApiDeps): RouteHandler<typeof reportMatrixRoute, AppEnv> {
  return async (c) => {
    const { q } = c.req.valid('query');
    const t = await translateOf(deps);
    const body = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      reportMatrix(tx, {
        scope: assigneeScopeOf(subjectOf(c)),
        ...(q ? { q } : {}),
        today: todayOf(deps),
        t,
      }),
    );
    return c.json(body, 200);
  };
}

export const massAssignOptionsRoute = createRoute({
  method: 'get',
  path: '/assignments/mass',
  tags: ['reports'],
  summary: 'Окно «Назначить отчёт нескольким контрагентам»',
  middleware: [requirePermission('assign')] as const,
  request: { query: AssignmentMassQuery },
  responses: {
    200: {
      description:
        'Подключённые действующие виды, выбранный вид и контрагенты в области: уже сдаёт, не подходит, ставка по ГКЭД',
      content: { 'application/json': { schema: AssignmentMassOptions } },
    },
    400: {
      description: 'Неверный вид или такого прошлого периода в окне нет',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: noAssign,
  },
});

/**
 * Окно массового назначения (прототип v189 massAssignDlg): с `fromMonth` — что сделает «Назначить» с
 * прошлого периода: кому назначить с него или с начала обслуживания, у кого из сдающих период сдвинется
 * назад, сколько отчётов будет создано. Только читает.
 */
export function massAssignOptionsHandler(
  deps: ApiDeps,
): RouteHandler<typeof massAssignOptionsRoute, AppEnv> {
  return async (c) => {
    const { type, fromMonth } = c.req.valid('query');
    const t = await translateOf(deps);
    const body = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      withReportErrors(() =>
        massAssignOptions(tx, type, {
          scope: assigneeScopeOf(subjectOf(c)),
          today: todayOf(deps),
          t,
          from: fromMonth ?? null,
        }),
      ),
    );
    const periods = body.type?.periods;
    // Подписи периодов — как в окне «Кто что сдаёт»: «С текущего периода (декабрь 2026)».
    const option = (start: string) => {
      const period = periods!.period;
      const text = periodFull({ period, start }, t);
      return { periodStart: start, label: period === 'M' ? lowerFirst(text) : text };
    };
    return c.json(
      {
        ...body,
        type: body.type && {
          ...body.type,
          periods: periods
            ? {
                period: periods.period,
                current: option(periods.current),
                past: periods.past.map(option),
              }
            : null,
        },
      },
      200,
    );
  };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export const bulkAssignRoute = createRoute({
  method: 'post',
  path: '/assignments/bulk',
  tags: ['reports'],
  summary: 'Назначить вид нескольким контрагентам',
  middleware: [requirePermission('assign')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: AssignmentBulkCreate } } },
  },
  responses: {
    200: {
      description:
        'Скольким назначено, у скольких изменён период, сколько отчётов создано (из них за прошлые периоды) и скольких пропустили',
      content: { 'application/json': { schema: AssignmentBulkResult } },
    },
    400: {
      description:
        'Неверные данные: вид, ставка, список контрагентов или прошлого периода нет в окне',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: noAssign,
    404: { description: 'Контрагента нет или он вне области сотрудника', content: error },
    409: {
      description:
        'Вид не подключён или отключён в каталоге; назначение тем временем изменил другой пользователь',
      content: error,
    },
  },
});

/**
 * «Назначить» (прототип v189 massAssignDlg → assignTypes и maMake каждому отмеченному): одним
 * сохранением. С какого периода — без `fromMonth` первый, за который сегодня должен быть отчёт; с
 * `fromMonth` (только из предложенных окном, иначе 400) — с него, а кого обслуживают позже, — с начала
 * обслуживания, прошлые отчёты — как в окне «Кто что сдаёт», `markPast` отмечает их сданными. Тем, кто
 * вид уже сдаёт, с более ранним периодом меняется только начало назначения и создаются недостающие
 * прошлые отчёты, несданные отчёты назначения не меняются; из окна (`mass`) в истории — «массовое
 * назначение». Ставка — выбранная для отмеченных, у единого налога — строки ЕНС по ГКЭД каждого;
 * ответственный — ответственный контрагента. Контрагент вне области — 404 на всё; неподходящий, уже
 * сдающий без сдвига периода, разовый или ушедший в архив — пропускается.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-135
export function bulkAssignHandler(deps: ApiDeps): RouteHandler<typeof bulkAssignRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const ctx = orgContextOf(c);
    const t = await serverTexts(deps);
    const tt = await translateOf(deps);
    const today = todayOf(deps);
    const scope = assigneeScopeOf(subjectOf(c));
    const single = isSingleTaxType(body.reportTypeCode);
    const result = await withOrgContext(deps.db, ctx, async (tx) => {
      const type = await typeFor(tx, body.reportTypeCode, true);
      const direct = type.oneOff || type.kind === 'internal' || type.periodPerAssignment;
      if (direct && body.fromMonth) {
        apiFail(400, 'validation_failed', 'Вид назначается без выбора периода', {
          field: 'fromMonth',
        });
      }
      const [rates, { reportConfirm }] = await Promise.all([
        singleTaxRateRows(tx),
        orgMenuSettings(tx, ctx.orgId),
      ]);
      // Прошлые периоды отмечаются сданными, только когда выбран прошлый период (прототип: `st.k === 'old'`).
      const markPast = !!body.fromMonth && body.markPast;
      // «· массовое назначение» — только из окна массового назначения, не из сетки «Кто что сдаёт».
      const context = {
        today,
        scope,
        markPast,
        confirm: reportConfirm,
        texts: assignmentTexts(t, { bulk: body.mass }),
        bulk: body.mass,
      };
      const out = { done: 0, changed: 0, created: 0, past: 0, skipped: 0 };
      // По порядку номеров: два одновременных назначения блокируют контрагентов в одном порядке.
      const locked = [];
      for (const contractorId of [...new Set(body.contractorIds)].sort()) {
        locked.push(await lockAssignee(tx, contractorId, scope));
      }
      const open = locked.filter((cp) => cp.serviceStatus !== 'archived' && cp.kind !== 'oneoff');
      out.skipped += locked.length - open.length;
      const plans = direct
        ? null
        : (
            await withReportErrors(() =>
              massAssignPlans(
                tx,
                {
                  reportTypeCode: body.reportTypeCode,
                  from: body.fromMonth,
                  contractors: open.map((cp) => ({ id: cp.id, startDate: cp.startDate })),
                },
                today,
              ),
            )
          ).plans;
      for (const cp of open) {
        const plan = plans?.get(cp.id);
        if ((await activeAssignments(tx, cp.id)).codes.includes(body.reportTypeCode)) {
          // Уже сдаёт: только сдвиг периода назад (прототип v189 `maRow`, `k === 'chg'`).
          if (plan?.kind !== 'chg') {
            out.skipped++;
            continue;
          }
          const saved = await withReportErrors(() =>
            updateAssignment(
              tx,
              plan.assignment!.id,
              { fromMonth: plan.fromMonth! },
              {
                ...context,
                version: plan.assignment!.version,
                matrix: true,
                pastBefore: plan.since!,
                redue: false,
              },
            ),
          );
          out.changed++;
          out.past += saved.effect.past;
          out.created += saved.effect.created + saved.effect.past;
          continue;
        }
        if (typeIncompatibility(type, await compatibilitySubject(tx, cp.id), rates, today, tt)) {
          out.skipped++;
          continue;
        }
        let enRates: { code: string; variant: number | null }[] = [];
        if (single) {
          const subject = await singleTaxSubject(tx, cp.id);
          const dicts = await contractorGkedDicts(
            tx,
            [subject.gked, ...subject.gkedExtra].filter((x): x is string => !!x),
          );
          enRates = defaultSingleTaxRates(subject, dicts.rates, dicts.index);
        }
        const input = {
          contractorId: cp.id,
          reportTypeCode: body.reportTypeCode,
          untilMonth: null,
          responsibleEmployeeId: null,
          rate: single ? null : body.rate,
          enRates,
          rateAdditions: [],
          dueDay: null,
          ownPeriod: null,
          ownDay: null,
          ownMonth: null,
          fixedAmount: null,
          note: '',
        };
        // С прошлого периода — как «Назначить» окна «Кто что сдаёт»: прошлые — все периоды до текущего.
        const matrix = !!plan?.fromMonth;
        const fromMonth = plan?.fromMonth ?? (await assignmentDefaultFrom(tx, input, today));
        await checkFields(tx, { ...input, fromMonth }, type);
        const saved = await withReportErrors(() =>
          createAssignment(
            tx,
            { ...input, fromMonth },
            { ...context, markPast: matrix && markPast, matrix },
          ),
        );
        out.done++;
        if (matrix) out.past += saved.effect.past;
        out.created += saved.effect.created + saved.effect.past + saved.effect.restored;
      }
      return out;
    });
    return c.json(result, 200);
  };
}

export const assignmentEndPreviewRoute = createRoute({
  method: 'get',
  path: '/assignments/{id}/end-preview',
  tags: ['reports'],
  summary: 'Что сделает «Снять назначение»',
  middleware: [requirePermission('assign')] as const,
  request: { params: AssignmentIdParam },
  responses: {
    200: {
      description: 'Уже созданные отчёты вида: сколько можно убрать и сколько останется',
      content: { 'application/json': { schema: AssignmentEndPreview } },
    },
    400: { description: 'Неверный номер назначения', content: error },
    401: { description: 'Нет входа', content: error },
    403: noAssign,
    404: { description: 'Нет такого назначения или оно вне области сотрудника', content: error },
  },
});

/**
 * Окно «Снять назначение: НДС?» (прототип v193 unassignDlg → pkDropBox): блок «Что сделать с уже
 * созданными отчётами»; ничего не меняет.
 */
export function assignmentEndPreviewHandler(
  deps: ApiDeps,
): RouteHandler<typeof assignmentEndPreviewRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const counts = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      assignmentEndPreview(tx, id, {
        scope: assigneeScopeOf(subjectOf(c)),
        today: todayOf(deps),
      }),
    );
    return c.json(counts, 200);
  };
}

export const responsibleOptionsRoute = createRoute({
  method: 'get',
  path: '/assignments/responsible-options',
  tags: ['reports'],
  summary: 'Сотрудники, которых можно сделать ответственными',
  middleware: [requirePermission('assign')] as const,
  responses: {
    200: {
      description: 'Действующие сотрудники организации по имени',
      content: { 'application/json': { schema: ResponsibleOptions } },
    },
    401: { description: 'Нет входа', content: error },
    403: noAssign,
  },
});

/** «сменить» ответственного в карточке отчёта (прототип: меню `EMP.filter(e => e.active)`). */
export function responsibleOptionsHandler(
  deps: ApiDeps,
): RouteHandler<typeof responsibleOptionsRoute, AppEnv> {
  return async (c) => {
    const employees = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      responsibleOptions(tx),
    );
    return c.json({ employees }, 200);
  };
}
