import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  assignableType,
  assignmentDefaultFrom,
  assignmentPeriods,
  assignmentPreview,
  compatibilitySubject,
  contractorGkedDicts,
  createAssignment,
  endAssignment,
  findAssignment,
  listAssignments,
  lockAssignee,
  orgMenuSettings,
  singleTaxRateRows,
  singleTaxSubject,
  updateAssignment,
  withOrgContext,
  type AssignableType,
  type ListTexts,
  type Tx,
} from '@buhuchet/db';
import {
  ASSIGNMENT_MESSAGES,
  assignmentProblem,
  defaultSingleTaxRates,
  incompatibilityText,
  isSingleTaxType,
  ORG_REPORT_TYPE_MESSAGES,
  periodFull,
  periodLabel,
  RecordNotFoundError,
  REPORT_MESSAGES,
  typeIncompatibility,
  type AssignmentFields,
  type Translate,
} from '@buhuchet/domain';
import {
  AssignmentCreate,
  AssignmentEnd,
  AssignmentEnded,
  AssignmentIdParam,
  AssignmentList,
  AssignmentPeriods,
  AssignmentPeriodsQuery,
  AssignmentPreview,
  AssignmentPreviewRequest,
  AssignmentSaved,
  AssignmentUpdate,
  Uuid,
} from '@buhuchet/shared';
import type { SQL } from 'drizzle-orm';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import {
  checkResponsible,
  scopeSqlOf,
  subjectOf,
  todayOf,
  translateOf,
} from '../contractors/common';
import { assigneeScopeOf, assignmentTexts, error, withReportErrors } from './common';

/*
 * Назначения отчётов контрагентам (ТЗ «Назначение отчётов контрагентам»; прототип
 * modules/contractors.js: assignDlg, asgDlg, unassignDlg): список в карточке контрагента, предпросмотр
 * прошлых периодов, назначить, «Изменить», «Снять назначение». Экраны — карточка контрагента (2.11) и
 * «Кто что сдаёт» (2.15); подбор отчётов — 2.07.
 */

const noAssign = { description: 'Нет права «Назначать отчёты контрагентам»', content: error };
const badInput = { description: 'Неверные данные назначения', content: error };

/**
 * Вид для назначения: есть в каталоге, подключён в организации; новое назначение — только действующего
 * вида (у прежнего назначения вид, отключённый в каталоге, остаётся).
 */
export async function typeFor(tx: Tx, code: string, isNew: boolean): Promise<AssignableType> {
  const type = await assignableType(tx, code);
  if (!type)
    apiFail(400, 'validation_failed', 'Нет такого вида отчёта', { field: 'reportTypeCode' });
  if (!type.enabled) {
    apiFail(409, 'report_type_not_connected', ORG_REPORT_TYPE_MESSAGES.report_type_not_connected, {
      field: 'reportTypeCode',
    });
  }
  if (isNew && !type.active) {
    apiFail(409, 'report_type_inactive', ORG_REPORT_TYPE_MESSAGES.report_type_inactive, {
      field: 'reportTypeCode',
    });
  }
  return type;
}

/** Поля назначения по правилам вида; ошибка — 400 у поля. */
export async function checkFields(
  tx: Tx,
  fields: AssignmentFields,
  type: AssignableType,
): Promise<void> {
  const problem = assignmentProblem(fields, type, await singleTaxRateRows(tx));
  if (problem) {
    apiFail(400, problem.problem, ASSIGNMENT_MESSAGES[problem.problem], { field: problem.field });
  }
}

export const listAssignmentsRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/assignments',
  tags: ['reports'],
  summary: 'Назначения отчётов контрагента',
  middleware: [requirePermission('cpView')] as const,
  request: { params: z.object({ id: Uuid }) },
  responses: {
    200: {
      description: 'Назначения: сначала действующие, со ставкой словами и ответственным',
      content: { 'application/json': { schema: AssignmentList } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Просматривать контрагентов»', content: error },
    404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
  },
});

/** Блок «Сдаёт отчёты» карточки контрагента: область — как у карточки («Контрагенты»). */
export function listAssignmentsHandler(
  deps: ApiDeps,
): RouteHandler<typeof listAssignmentsRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const t = await translateOf(deps);
    const items = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      listAssignments(tx, id, { scope: scopeSqlOf(subjectOf(c)), today: todayOf(deps), t }),
    );
    return c.json({ items }, 200);
  };
}

export const assignmentPreviewRoute = createRoute({
  method: 'post',
  path: '/assignments/preview',
  tags: ['reports'],
  summary: 'Что сделает назначение с прошлыми периодами',
  middleware: [requirePermission('assign')] as const,
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: AssignmentPreviewRequest } },
    },
  },
  responses: {
    200: {
      description: '«С какого периода» по умолчанию и закончившиеся периоды без отчётов',
      content: { 'application/json': { schema: AssignmentPreview } },
    },
    400: badInput,
    401: { description: 'Нет входа', content: error },
    403: noAssign,
    404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
    409: { description: 'Вид не подключён или отключён в каталоге', content: error },
  },
});

/**
 * Предупреждение формы назначения (прототип asgDlg): «Назначение начинается в прошлом: нет отчётов за
 * N прошлых периодов (…). Они будут созданы» и галочка «Сразу отметить прошлые периоды сданными».
 */
export function assignmentPreviewHandler(
  deps: ApiDeps,
): RouteHandler<typeof assignmentPreviewRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const t = await translateOf(deps);
    const result = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      await typeFor(tx, body.reportTypeCode, false);
      return assignmentPreview(tx, body, {
        today: todayOf(deps),
        scope: assigneeScopeOf(subjectOf(c)),
      });
    });
    return c.json(
      {
        defaultFrom: result.defaultFrom,
        fromMonth: result.fromMonth,
        missing: result.missing.map((m) => ({
          periodStart: m.start,
          label: periodLabel({ period: m.period, start: m.start }, t),
        })),
      },
      200,
    );
  };
}

/**
 * Вид, который галочка «Кто что сдаёт» назначает сразу, без окна «С какого периода создавать отчёты?»
 * (прототип v184: разовый, внутренняя отчётность, период у каждого назначения): окну — 400.
 */
function refuseDirect(type: AssignableType): void {
  if (type.oneOff || type.kind === 'internal' || type.periodPerAssignment) {
    apiFail(400, 'validation_failed', 'Вид назначается без выбора периода', {
      field: 'reportTypeCode',
    });
  }
}

/** Контрагент, которому можно назначить вид: не в архиве и не разовый (409). */
function refuseContractor(cp: { serviceStatus: string; kind: string }): void {
  if (cp.serviceStatus === 'archived') {
    apiFail(409, 'contractor_archived', REPORT_MESSAGES.contractor_archived);
  }
  if (cp.kind === 'oneoff') apiFail(409, 'contractor_oneoff', REPORT_MESSAGES.contractor_oneoff);
}

// ОТКЛОНЕНИЕ: docs/deviations.md#О-129
export const assignmentPeriodsRoute = createRoute({
  method: 'get',
  path: '/assignments/periods',
  tags: ['reports'],
  summary: 'Окно «С какого периода создавать отчёты?» сетки «Кто что сдаёт»',
  middleware: [requirePermission('assign')] as const,
  request: { query: AssignmentPeriodsQuery },
  responses: {
    200: {
      description:
        'Текущий период, прошлые на выбор, срок отчёта за ближайший прошлый и какие отчёты будут созданы',
      content: { 'application/json': { schema: AssignmentPeriods } },
    },
    400: {
      description:
        'Неверные данные, вид назначается без окна или такого прошлого периода нет в окне',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: noAssign,
    404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
    409: {
      description: 'Вид не подключён или отключён в каталоге; контрагент в архиве или разовый',
      content: error,
    },
  },
});

/**
 * Окно «С какого периода создавать отчёты?» (доработки 03.12.2026; прототип v184 `mxAsgDlg`): с текущего
 * или с одного из прошлых периодов вида (у ежемесячного 12, квартального 4, полугодового и годового 2, не
 * раньше начала обслуживания) и «Будут созданы отчёты: … — срок …». Только читает.
 */
export function assignmentPeriodsHandler(
  deps: ApiDeps,
): RouteHandler<typeof assignmentPeriodsRoute, AppEnv> {
  return async (c) => {
    const query = c.req.valid('query');
    const t = await translateOf(deps);
    const result = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const type = await typeFor(tx, query.reportTypeCode, true);
      refuseDirect(type);
      const scope = assigneeScopeOf(subjectOf(c));
      refuseContractor(await lockAssignee(tx, query.contractorId, scope, 'share'));
      const today = todayOf(deps);
      const input = { contractorId: query.contractorId, reportTypeCode: query.reportTypeCode };
      const offered = await assignmentPeriods(tx, { ...input, from: null }, { today, scope });
      if (!query.fromMonth) return offered;
      if (!offered.past.includes(query.fromMonth)) {
        apiFail(400, 'validation_failed', 'Такого прошлого периода в окне нет', {
          field: 'fromMonth',
        });
      }
      return assignmentPeriods(tx, { ...input, from: query.fromMonth }, { today, scope });
    });
    const { period } = result;
    // Месяц внутри фразы окна — строчными, как `phuman` прототипа: «С текущего периода (октябрь 2026)».
    const label = (start: string) => {
      const text = periodFull({ period, start }, t);
      return period === 'M' ? text.charAt(0).toLowerCase() + text.slice(1) : text;
    };
    const option = (start: string) => ({ periodStart: start, label: label(start) });
    return c.json(
      {
        current: option(result.current),
        past: result.past.map(option),
        nearDue: result.nearDue,
        since: result.since,
        created: result.created.map((r) => ({ ...option(r.start), due: r.due, late: r.late })),
      },
      200,
    );
  };
}

export const createAssignmentRoute = createRoute({
  method: 'post',
  path: '/assignments',
  tags: ['reports'],
  summary: 'Назначить вид отчёта контрагенту',
  middleware: [requirePermission('assign')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: AssignmentCreate } } },
  },
  responses: {
    201: {
      description: 'Назначение и что оно сделало с отчётами',
      content: { 'application/json': { schema: AssignmentSaved } },
    },
    400: {
      description: 'Неверные данные назначения или вид не подходит контрагенту (форма, режим, ЕНД)',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: noAssign,
    404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
    409: {
      description:
        'Вид уже назначен, не подключён или отключён в каталоге; контрагент в архиве или разовый',
      content: error,
    },
  },
});

/**
 * Назначить (ТЗ: один вид — одно действующее назначение; отчёты на сегодня создаются сразу; прошлые
 * периоды — если «с какого периода» в прошлом, с галочкой — сразу «Сдан» и, если сдача требует
 * подтверждения, «Подтверждено»; ответственный по умолчанию — ответственный контрагента).
 */
export function createAssignmentHandler(
  deps: ApiDeps,
): RouteHandler<typeof createAssignmentRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const ctx = orgContextOf(c);
    const who = await assignmentWriter(deps, ctx.orgId, assigneeScopeOf(subjectOf(c)));
    const saved = await withOrgContext(deps.db, ctx, (tx) => createAssignmentIn(tx, who, body));
    return c.json(
      { id: saved.assignment.id, version: saved.assignment.version, ...saved.effect },
      201,
    );
  };
}

/** Кто и когда назначает: `scope` — контрагенты, у которых сотрудник меняет отчёты. */
export interface AssignmentWriter {
  orgId: string;
  scope: SQL | undefined;
  today: string;
  t: ListTexts;
  tt: Translate;
}

export async function assignmentWriter(
  deps: ApiDeps,
  orgId: string,
  scope: SQL | undefined,
): Promise<AssignmentWriter> {
  return {
    orgId,
    scope,
    today: todayOf(deps),
    t: await serverTexts(deps),
    tt: await translateOf(deps),
  };
}

/** Назначить внутри открытой транзакции: код «Назначить» экрана и предложения ИИ (доработки 25.12.2026, П14). */
export async function createAssignmentIn(
  tx: Tx,
  { orgId, scope, today, t, tt }: AssignmentWriter,
  { markPast, matrix, termStart, ...input }: AssignmentCreate,
) {
  const type = await typeFor(tx, input.reportTypeCode, true);
  const cp = await lockAssignee(tx, input.contractorId, scope);
  refuseContractor(cp);
  // Окно «Кто что сдаёт»: «с какого периода» — только один из прошлых периодов, предложенных окном.
  if (matrix) {
    refuseDirect(type);
    const { past } = await assignmentPeriods(
      tx,
      { contractorId: input.contractorId, reportTypeCode: input.reportTypeCode, from: null },
      { today, scope },
    );
    if (!input.fromMonth || !past.includes(input.fromMonth)) {
      apiFail(400, 'validation_failed', 'Такого прошлого периода в окне нет', {
        field: 'fromMonth',
      });
    }
  }
  // Неподходящий вид не назначается (прототип compatible: в подборе и массовом назначении он недоступен).
  const why = typeIncompatibility(
    type,
    await compatibilitySubject(tx, input.contractorId),
    await singleTaxRateRows(tx),
    today,
    tt,
  );
  if (why) {
    apiFail(400, 'report_type_incompatible', incompatibilityText(why, tt), {
      field: 'reportTypeCode',
    });
  }
  // Строки единого налога не заданы — по основному и дополнительным ГКЭД, статусам и месту
  // деятельности (ТЗ «ставка … подставляется по основному ГКЭД»; прототип enAuto). Ставку других
  // видов выбирает экран назначения (п. А-2 docs/decisions.md).
  if (isSingleTaxType(input.reportTypeCode) && input.enRates.length === 0) {
    const subject = await singleTaxSubject(tx, input.contractorId);
    const dicts = await contractorGkedDicts(
      tx,
      [subject.gked, ...subject.gkedExtra].filter((c): c is string => !!c),
    );
    input.enRates = defaultSingleTaxRates(subject, dicts.rates, dicts.index);
  }
  const fromMonth = input.fromMonth ?? (await assignmentDefaultFrom(tx, input, today));
  await checkFields(tx, { ...input, fromMonth }, type);
  if (input.responsibleEmployeeId) await checkResponsible(tx, input.responsibleEmployeeId);
  const { reportConfirm } = await orgMenuSettings(tx, orgId);
  return withReportErrors(() =>
    createAssignment(
      tx,
      { ...input, fromMonth },
      {
        today,
        scope,
        markPast,
        confirm: reportConfirm,
        texts: assignmentTexts(t),
        matrix,
        termStart,
      },
    ),
  );
}

export const updateAssignmentRoute = createRoute({
  method: 'patch',
  path: '/assignments/{id}',
  tags: ['reports'],
  summary: '«Изменить» назначение',
  middleware: [requirePermission('assign')] as const,
  request: {
    params: AssignmentIdParam,
    body: { required: true, content: { 'application/json': { schema: AssignmentUpdate } } },
  },
  responses: {
    200: {
      description: 'Назначение и что сохранение сделало с отчётами',
      content: { 'application/json': { schema: AssignmentSaved } },
    },
    400: badInput,
    401: { description: 'Нет входа', content: error },
    403: noAssign,
    ...versionedSaveResponses,
    409: {
      description:
        'Назначение изменено другим пользователем или снято; контрагент в архиве; на «Действует с» уже есть отчёт',
      content: error,
    },
  },
});

/**
 * «Изменить» (прототип asgDlg): несданные отчёты получают нового ответственного и сроки по новому
 * правилу (кроме изменённых вручную и разовых); позже «до какого периода» — «Не требуется»; прошлые
 * периоды — если «с какого периода» сдвинуто в прошлое.
 */
export function updateAssignmentHandler(
  deps: ApiDeps,
): RouteHandler<typeof updateAssignmentRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { markPast, version, termStart, ...patch } = c.req.valid('json');
    const ctx = orgContextOf(c);
    const t = await serverTexts(deps);
    const today = todayOf(deps);
    const scope = assigneeScopeOf(subjectOf(c));
    const saved = await withOrgContext(deps.db, ctx, async (tx) => {
      const before = await findAssignment(tx, id, scope);
      if (!before) throw new RecordNotFoundError('assignment', id);
      const type = await typeFor(tx, before.reportTypeCode, false);
      const next = { ...before, ...patch };
      await checkFields(tx, next, type);
      if (
        patch.responsibleEmployeeId &&
        patch.responsibleEmployeeId !== before.responsibleEmployeeId
      ) {
        await checkResponsible(tx, patch.responsibleEmployeeId);
      }
      const { reportConfirm } = await orgMenuSettings(tx, ctx.orgId);
      return withReportErrors(() =>
        updateAssignment(tx, id, patch, {
          version,
          today,
          scope,
          markPast,
          confirm: reportConfirm,
          texts: assignmentTexts(t),
          termStart: termStart ?? null,
        }),
      );
    });
    return c.json(
      { id: saved.assignment.id, version: saved.assignment.version, ...saved.effect },
      200,
    );
  };
}

export const endAssignmentRoute = createRoute({
  method: 'post',
  path: '/assignments/{id}/end',
  tags: ['reports'],
  summary: '«Снять назначение» с сегодняшнего дня',
  middleware: [requirePermission('assign')] as const,
  request: {
    params: AssignmentIdParam,
    body: { required: true, content: { 'application/json': { schema: AssignmentEnd } } },
  },
  responses: {
    200: {
      description: 'Снято; сколько уже созданных отчётов удалено, из них за прошлые периоды',
      content: { 'application/json': { schema: AssignmentEnded } },
    },
    400: badInput,
    401: { description: 'Нет входа', content: error },
    403: noAssign,
    ...versionedSaveResponses,
    409: { description: 'Назначение изменено другим пользователем или уже снято', content: error },
  },
});

/**
 * «Снять назначение» (прототип v193 unassignDlg; ТЗ «Доработки 05.12.2026», П4, П6, П8): сданные остаются,
 * уже созданные отчёты «К сдаче» без движения удаляются по галочкам окна (`drop`), правило — на момент
 * сохранения; в ответе — сколько удалено на самом деле, из них за прошлые периоды.
 */
export function endAssignmentHandler(
  deps: ApiDeps,
): RouteHandler<typeof endAssignmentRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = orgContextOf(c);
    const who = await assignmentWriter(deps, ctx.orgId, assigneeScopeOf(subjectOf(c)));
    const result = await withOrgContext(deps.db, ctx, (tx) => endAssignmentIn(tx, who, id, body));
    return c.json(
      {
        id: result.assignment.id,
        version: result.assignment.version,
        deleted: result.deleted,
        past: result.past,
      },
      200,
    );
  };
}

/** «Снять назначение» внутри открытой транзакции: код экрана и предложения ИИ. */
export async function endAssignmentIn(
  tx: Tx,
  { scope, today, tt: t }: AssignmentWriter,
  id: string,
  { version, drop }: z.output<typeof AssignmentEnd>,
) {
  return withReportErrors(() =>
    endAssignment(tx, id, {
      version,
      today,
      scope,
      drop,
      reason: (n, m) =>
        n
          ? t('report.unassign.history') +
            t('cp.pick.history.deleted_n', { n }) +
            (m ? t('cp.pick.history.past_n', { m }) : '')
          : undefined,
      deleteReason: t('report.unassign.report_deleted'),
    }),
  );
}
