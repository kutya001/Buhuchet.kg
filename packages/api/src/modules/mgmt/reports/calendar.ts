import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  addRecurring,
  deleteRecurring,
  exportPlanFact,
  firmCalendar,
  firmLateCount,
  firmMainPlan,
  firmPlanFact,
  listPlanFact,
  listRecurring,
  planFactValues,
  recurringForm,
  skipRecurring,
  updateRecurring,
} from '@buhuchet/db';
import { monthOf, type YearMonth } from '@buhuchet/domain';
import {
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
  MgmtCalendar,
  MgmtCalendarQuery,
  MgmtMainPlan,
  MgmtPlanFact,
  MgmtPlanFactList,
  MgmtPlanFactQuery,
  MgmtRecurringCreate,
  MgmtRecurringDelete,
  MgmtLateCount,
  MgmtRecurringEdit,
  MgmtRecurringForm,
  MgmtRecurringFormQuery,
  MgmtRecurringList,
  MgmtRecurringParam,
  MgmtRecurringSaved,
  MgmtRecurringSkip,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { listQueryOf, listQueryResponses } from '../../../errors';
import {
  exportRateResponses,
  withExportSlot,
  xlsxContent,
  xlsxResponse,
} from '../../../lists/export';
import { requirePermission } from '../../../middleware/access';
import { body, denied, inMgmt, json, savedResponses } from './common';

/*
 * «Платёжный календарь» (доработки 01.01.2027, И4; прототип v229 modules/mgmt-plan.js): год и месяц, «План и
 * факт», повторяющиеся и разовые плановые платежи, план «Главного». Смотреть — «Видеть деньги и отчёты фирмы»,
 * менять — «Вносить расходы и деньги фирмы».
 */

const tags = ['mgmt'];
const maView = requirePermission('maView');
const maEdit = requirePermission('maEdit');

/** Дальше двух лет вперёд план не считается: там только повторы. */
const nearMonth = (month: YearMonth | undefined, today: string): YearMonth => {
  const last = `${Number(today.slice(0, 4)) + 2}-12`;
  const m = month ?? monthOf(today);
  return m > last ? last : m;
};

export const calendarRoute = createRoute({
  method: 'get',
  path: '/mgmt/calendar',
  tags,
  summary: 'Платёжный календарь: год по месяцам и строки месяца',
  middleware: [maView] as const,
  request: { query: MgmtCalendarQuery },
  responses: {
    200: { description: 'План года и месяца, движения без плана', content: json(MgmtCalendar) },
    400: savedResponses[400],
    ...denied,
  },
});
export const calendarHandler =
  (deps: ApiDeps): RouteHandler<typeof calendarRoute, AppEnv> =>
  async (c) => {
    const { month } = c.req.valid('query');
    const out = await inMgmt(deps, c, async (tx, v) => ({
      ...(await firmCalendar(tx, { ...v, month: nearMonth(month, v.today) })),
      canEdit: v.canEdit,
    }));
    return c.json(out, 200);
  };

export const lateCountRoute = createRoute({
  method: 'get',
  path: '/mgmt/calendar/late',
  tags,
  summary: 'Сколько платежей просрочено: число у вкладки «Платёжный календарь»',
  middleware: [maView] as const,
  responses: {
    200: { description: 'Просроченных платежей', content: json(MgmtLateCount) },
    ...denied,
  },
});
export const lateCountHandler =
  (deps: ApiDeps): RouteHandler<typeof lateCountRoute, AppEnv> =>
  async (c) =>
    c.json({ late: await inMgmt(deps, c, (tx, v) => firmLateCount(tx, v)) }, 200);

export const planFactRoute = createRoute({
  method: 'get',
  path: '/mgmt/plan-fact',
  tags,
  summary: 'План и факт месяца: приход и расход по видам',
  middleware: [maView] as const,
  request: { query: MgmtPlanFactQuery },
  responses: {
    200: { description: 'Итоги прихода и расхода', content: json(MgmtPlanFact) },
    400: savedResponses[400],
    ...denied,
  },
});
export const planFactHandler =
  (deps: ApiDeps): RouteHandler<typeof planFactRoute, AppEnv> =>
  async (c) => {
    const { month } = c.req.valid('query');
    return c.json(
      await inMgmt(deps, c, (tx, v) =>
        firmPlanFact(tx, { ...v, month: nearMonth(month, v.today) }),
      ),
      200,
    );
  };

export const planRowsRoute = createRoute({
  method: 'get',
  path: '/mgmt/plan-fact/rows',
  tags,
  summary: 'План и факт месяца: страница списка платежей',
  middleware: [maView] as const,
  request: { query: ListQueryParams.extend(MgmtPlanFactQuery.shape) },
  responses: {
    200: { description: 'Страница списка', content: json(MgmtPlanFactList) },
    ...listQueryResponses,
    ...denied,
  },
});
export const planRowsHandler =
  (deps: ApiDeps): RouteHandler<typeof planRowsRoute, AppEnv> =>
  async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const { rows, ...page } = await inMgmt(deps, c, (tx, v) =>
      listPlanFact(tx, { ...v, month: nearMonth(params.month, v.today) }, query),
    );
    return c.json(
      {
        ...page,
        // Поля столбцов таблицы уходят в `extra`, внутренние — не уходят.
        items: rows.map(
          ({ late: _late, account: _account, source: _source, cells: _cells, ...row }) => row,
        ),
      },
      200,
    );
  };

export const planValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/plan-fact/values',
  tags,
  summary: 'План и факт месяца: значения столбца для фильтра',
  middleware: [maView] as const,
  request: { query: ListValuesQuery.extend(MgmtPlanFactQuery.shape) },
  responses: {
    200: { description: 'Значения столбца', content: json(ListValues) },
    ...listQueryResponses,
    ...denied,
  },
});
export const planValuesHandler =
  (deps: ApiDeps): RouteHandler<typeof planValuesRoute, AppEnv> =>
  async (c) => {
    const { col, q, month } = c.req.valid('query');
    return c.json(
      await inMgmt(deps, c, (tx, v) =>
        planFactValues(tx, { ...v, month: nearMonth(month, v.today) }, col, q),
      ),
      200,
    );
  };

export const planExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/plan-fact/export',
  tags,
  summary: 'План и факт месяца в Excel',
  middleware: [requirePermission('maView'), requirePermission('export')] as const,
  request: { query: ListExportParams.extend(MgmtPlanFactQuery.shape) },
  responses: {
    200: { description: 'Файл Excel', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...denied,
  },
});
export const planExportHandler =
  (deps: ApiDeps): RouteHandler<typeof planExportRoute, AppEnv> =>
  async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const out = await inMgmt(
        deps,
        c,
        async (tx, v) => ({
          ...(await exportPlanFact(
            tx,
            { ...v, month: nearMonth(params.month, v.today) },
            query,
            keys,
          )),
          t: v.raw,
        }),
        'export',
      );
      return xlsxResponse(c, { ...out, title: out.t('mar.cal.view.pf'), today: deps.clock.now() });
    });
  };

export const mainPlanRoute = createRoute({
  method: 'get',
  path: '/mgmt/main-plan',
  tags,
  summary: '«Главное»: план на полгода и ближайшие платежи',
  middleware: [maView] as const,
  responses: {
    200: { description: 'Ближайшие платежи и план месяцев', content: json(MgmtMainPlan) },
    ...denied,
  },
});
export const mainPlanHandler =
  (deps: ApiDeps): RouteHandler<typeof mainPlanRoute, AppEnv> =>
  async (c) =>
    c.json(
      await inMgmt(deps, c, async (tx, v) => ({
        ...(await firmMainPlan(tx, v)),
        canEdit: v.canEdit,
      })),
      200,
    );

/* ───────────── Повторяющиеся ───────────── */

export const recurringListRoute = createRoute({
  method: 'get',
  path: '/mgmt/recurring',
  tags,
  summary: 'Повторяющиеся и разовые плановые платежи',
  middleware: [maView] as const,
  responses: {
    200: { description: 'Все правила', content: json(MgmtRecurringList) },
    ...denied,
  },
});
export const recurringListHandler =
  (deps: ApiDeps): RouteHandler<typeof recurringListRoute, AppEnv> =>
  async (c) =>
    c.json(
      await inMgmt(deps, c, async (tx, v) => ({
        items: await listRecurring(tx, v),
        canEdit: v.canEdit,
      })),
      200,
    );

export const recurringFormRoute = createRoute({
  method: 'get',
  path: '/mgmt/recurring/form',
  tags,
  summary: 'Окно планового платежа: списки и сама запись',
  middleware: [maView, maEdit] as const,
  request: { query: MgmtRecurringFormQuery },
  responses: {
    200: { description: 'Счета, статьи, поставщики, запись', content: json(MgmtRecurringForm) },
    400: savedResponses[400],
    404: savedResponses[404],
    ...denied,
  },
});
export const recurringFormHandler =
  (deps: ApiDeps): RouteHandler<typeof recurringFormRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('query');
    return c.json(await inMgmt(deps, c, (tx, v) => recurringForm(tx, { ...v, id })), 200);
  };

export const recurringCreateRoute = createRoute({
  method: 'post',
  path: '/mgmt/recurring',
  tags,
  summary: 'Добавить плановый платёж',
  middleware: [maView, maEdit] as const,
  request: { body: body(MgmtRecurringCreate) },
  responses: {
    201: { description: 'Платёж записан', content: json(MgmtRecurringSaved) },
    ...savedResponses,
  },
});
export const recurringCreateHandler =
  (deps: ApiDeps): RouteHandler<typeof recurringCreateRoute, AppEnv> =>
  async (c) => {
    const input = c.req.valid('json');
    return c.json(await inMgmt(deps, c, (tx, v) => addRecurring(tx, input, v)), 201);
  };

export const recurringEditRoute = createRoute({
  method: 'put',
  path: '/mgmt/recurring/{id}',
  tags,
  summary: 'Изменить плановый платёж: прошлые разы остаются как были',
  middleware: [maView, maEdit] as const,
  request: { params: MgmtRecurringParam, body: body(MgmtRecurringEdit) },
  responses: {
    200: { description: 'Платёж записан', content: json(MgmtRecurringSaved) },
    ...savedResponses,
  },
});
export const recurringEditHandler =
  (deps: ApiDeps): RouteHandler<typeof recurringEditRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    return c.json(await inMgmt(deps, c, (tx, v) => updateRecurring(tx, id, input, v)), 200);
  };

export const recurringSkipRoute = createRoute({
  method: 'post',
  path: '/mgmt/recurring/{id}/skip',
  tags,
  summary: '«Пропустить этот раз» или «Вернуть в план»',
  middleware: [maView, maEdit] as const,
  request: { params: MgmtRecurringParam, body: body(MgmtRecurringSkip) },
  responses: {
    200: { description: 'Раз отмечен', content: json(MgmtRecurringSaved) },
    ...savedResponses,
  },
});
export const recurringSkipHandler =
  (deps: ApiDeps): RouteHandler<typeof recurringSkipRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    await inMgmt(deps, c, (tx, v) => skipRecurring(tx, id, input, v));
    return c.json({ id }, 200);
  };

export const recurringDeleteRoute = createRoute({
  method: 'post',
  path: '/mgmt/recurring/{id}/delete',
  tags,
  summary: 'Удалить плановый платёж с причиной',
  middleware: [maView, maEdit] as const,
  request: { params: MgmtRecurringParam, body: body(MgmtRecurringDelete) },
  responses: {
    200: { description: 'Удалён', content: json(MgmtRecurringSaved) },
    ...savedResponses,
  },
});
export const recurringDeleteHandler =
  (deps: ApiDeps): RouteHandler<typeof recurringDeleteRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    await inMgmt(deps, c, (tx, v) => deleteRecurring(tx, id, input, v));
    return c.json({ id }, 200);
  };
