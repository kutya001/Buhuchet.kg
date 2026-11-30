import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  activeSeriesCount,
  calendarTaskListWhere,
  exportTasks,
  listTasksPage,
  listTaskValues,
  seriesTexts,
  taskBoardExecutors,
  taskPendingStats,
  taskTabCounts,
  tasksOrgEmpty,
  withOrgContext,
  type TaskListOptions,
  type TaskTab,
  type Tx,
} from '@buhuchet/db';
import {
  CAL_PLACE_ON,
  CAL_RANGE_MAX_DAYS,
  calSliceRead,
  diffDays,
  hasPermission,
  monthStart,
} from '@buhuchet/domain';
import {
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
  TaskBoardOptions,
  TaskList,
  TaskSummary,
  TaskTabParam,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { orgContextOf, requireEmployee, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import {
  error,
  listRowBody,
  requireTasks,
  subjectOf,
  taskAccessOf,
  todayOf,
  viewerOf,
} from './common';
import { seriesSeeAll } from './series';

const off = { description: 'Задачи выключены в учётной политике', content: error };

type TabQuery = z.infer<typeof TaskTabParam>;

/**
 * Условия списка того, кто смотрит: его права, вкладка и сегодня по Бишкеку. Задачи выключены — 403.
 * Вкладка «Календарь» (доработки 29.11) — таблица среза: задачи периода по «Фильтрам» календаря, теми же
 * правилами, что события в клетках (`calendarTaskListWhere`), и с той же видимостью.
 */
async function listOptions(
  deps: ApiDeps,
  c: Context<AppEnv>,
  tx: Tx,
  q: TabQuery,
): Promise<TaskListOptions> {
  const subject = subjectOf(c);
  const today = todayOf(deps);
  if (q.tab === 'cal' && (!q.from || !q.to)) {
    apiFail(400, 'validation_failed', 'Укажите период календаря', { field: 'from' });
  }
  if (
    q.tab === 'cal' &&
    q.from &&
    q.to &&
    (q.from > q.to || diffDays(q.to, q.from) >= CAL_RANGE_MAX_DAYS)
  ) {
    apiFail(400, 'calendar_range', 'Период календаря — не длиннее 6 недель', { field: 'to' });
  }
  await requireTasks(tx, orgContextOf(c).orgId);
  const t = await serverTexts(deps);
  const tab: TaskTab = q.tab;
  return {
    t,
    today,
    viewer: viewerOf(subject),
    tab,
    series: await seriesTexts(tx, t),
    ...(q.tab === 'cal' && q.from && q.to
      ? {
          where: calendarTaskListWhere({
            access: taskAccessOf(subject),
            today,
            slice: calSliceRead('task', {
              ...q,
              from: q.from,
              to: q.to,
              ck: q.ck ?? CAL_PLACE_ON.task.join(','),
            }),
            me: subject.employeeId,
          }),
        }
      : {}),
  };
}

export const listTasksRoute = createRoute({
  method: 'get',
  path: '/tasks',
  tags: ['tasks'],
  summary: 'Задачи: страница списка',
  middleware: [requireEmployee] as const,
  request: { query: ListQueryParams.extend(TaskTabParam.shape) },
  responses: {
    200: {
      description:
        'Страница списка задач вкладки: с текущего месяца, вперёд и всё просроченное; сортировка, фильтры, поиск и группы — на сервере',
      content: { 'application/json': { schema: TaskList } },
    },
    ...listQueryResponses,
    401: { description: 'Нет входа', content: error },
    403: off,
  },
});

/**
 * Список задач (прототип modules/tasks.js, `renderTasks`): «Мои», «Поставленные мной», «Все» (право
 * «Видеть задачи всех»), «Просроченные». Свои задачи видят все сотрудники (ТЗ «Права»), поэтому
 * отдельного права у метода нет; чужие вкладки ничего лишнего не покажут — условие видимости в запросе.
 */
export function listTasksHandler(deps: ApiDeps): RouteHandler<typeof listTasksRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const today = todayOf(deps);
    const page = await withOrgContext(deps.db, orgContextOf(c), async (tx) =>
      listTasksPage(tx, query, await listOptions(deps, c, tx, params)),
    );
    return c.json(
      {
        items: page.rows.map((r) => listRowBody(r, today)),
        total: page.total,
        page: page.page,
        size: page.size,
        totals: page.totals,
        ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
      },
      200,
    );
  };
}

export const taskSummaryRoute = createRoute({
  method: 'get',
  path: '/tasks/summary',
  tags: ['tasks'],
  summary: 'Счётчики вкладок и плашка «На подтверждении»',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description:
        'Мои открытые, поставленные мной открытые, просроченные; ждущие подтверждения и сколько из них можно подтвердить; есть ли в организации задачи',
      content: { 'application/json': { schema: TaskSummary } },
    },
    401: { description: 'Нет входа', content: error },
    403: off,
  },
});

/** Числа вкладок и плашки (прототип `taskTabs`, `renderTasks`). */
export function taskSummaryHandler(deps: ApiDeps): RouteHandler<typeof taskSummaryRoute, AppEnv> {
  return async (c) => {
    const viewer = viewerOf(subjectOf(c));
    const today = todayOf(deps);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      await requireTasks(tx, orgContextOf(c).orgId);
      const source = { t: await serverTexts(deps), today };
      const [counts, pending, empty] = await Promise.all([
        taskTabCounts(tx, viewer, source),
        taskPendingStats(tx, viewer),
        tasksOrgEmpty(tx, source),
      ]);
      // Вкладка «Повторы» — тем, кто ставит задачи: действующие серии в видимости (прототип `taskTabs`).
      const subject = subjectOf(c);
      const series = hasPermission(subject, 'tasksCreate')
        ? await activeSeriesCount(tx, seriesSeeAll(subject) ? null : subject.employeeId)
        : null;
      return { ...counts, ...pending, monthStart: monthStart(today), empty, series };
    });
    return c.json(body, 200);
  };
}

export const taskBoardOptionsRoute = createRoute({
  method: 'get',
  path: '/tasks/board-options',
  tags: ['tasks'],
  summary: 'Столбцы доски задач, которые видны и без задач',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description:
        'Действующие сотрудники — столбцы доски по исполнителю; без права «Видеть задачи всех» — пусто',
      content: { 'application/json': { schema: TaskBoardOptions } },
    },
    401: { description: 'Нет входа', content: error },
    403: off,
  },
});

/**
 * Доска задач (прототип `taskKanban`, `show.exec`): сотрудники без задач видны столбцами только тому,
 * кто видит задачи всех; остальным — столбцы только их задач, список сотрудников им не отдаётся.
 */
export function taskBoardOptionsHandler(
  deps: ApiDeps,
): RouteHandler<typeof taskBoardOptionsRoute, AppEnv> {
  return async (c) => {
    const viewer = viewerOf(subjectOf(c));
    const executors = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      await requireTasks(tx, orgContextOf(c).orgId);
      return viewer.all ? taskBoardExecutors(tx) : [];
    });
    return c.json({ executors }, 200);
  };
}

export const taskValuesRoute = createRoute({
  method: 'get',
  path: '/tasks/values',
  tags: ['tasks'],
  summary: 'Значения столбца списка задач для фильтра',
  middleware: [requireEmployee] as const,
  request: { query: ListValuesQuery.extend(TaskTabParam.shape) },
  responses: {
    200: {
      description: 'Значения столбца с подписью и числом задач вкладки',
      content: { 'application/json': { schema: ListValues } },
    },
    ...listQueryResponses,
    401: { description: 'Нет входа', content: error },
    403: off,
  },
});

/** Значения для фильтра-галочек: «Общие задачи» — первым в «Контрагенте» (ТЗ). */
export function taskValuesHandler(deps: ApiDeps): RouteHandler<typeof taskValuesRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const values = await withOrgContext(deps.db, orgContextOf(c), async (tx) =>
      listTaskValues(
        tx,
        params.col,
        await listOptions(deps, c, tx, params),
        { filters: {} },
        params.q,
      ),
    );
    return c.json(values, 200);
  };
}

export const exportTasksRoute = createRoute({
  method: 'get',
  path: '/tasks/export',
  tags: ['tasks'],
  summary: 'Задачи в Excel',
  middleware: [requirePermission('export')] as const,
  request: { query: ListExportParams.extend(TaskTabParam.shape) },
  responses: {
    200: {
      description:
        'Файл Excel со всеми задачами вкладки под поиском и фильтрами; столбец «Вид задачи» — всегда (ТЗ)',
      content: xlsxContent,
    },
    ...listQueryResponses,
    ...exportRateResponses,
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Выгружать в Excel» или задачи выключены', content: error },
  },
});

/**
 * Выгрузка в Excel: видимые столбцы по порядку экрана и отдельные колонки «Вид задачи» и «Повтор», даже
 * если их нет на экране (ТЗ «В выгрузке в Excel — отдельная колонка «Вид задачи»»; прототип `taskCols`:
 * у `scope` и `rep` — `xls: true`).
 */
export function exportTasksHandler(deps: ApiDeps): RouteHandler<typeof exportTasksRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const cols = [...new Set(params.cols.split(','))];
    const keys = [...cols, ...['scope', 'rep'].filter((k) => !cols.includes(k))];
    const t = await serverTexts(deps);
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const result = await withOrgContext(
        deps.db,
        { ...orgContextOf(c), kind: 'export' },
        async (tx) => exportTasks(tx, query, keys, await listOptions(deps, c, tx, params)),
      );
      return xlsxResponse(c, {
        title: t('nav.tasks'),
        today: deps.clock.now(),
        columns: result.columns,
        rows: result.rows,
        more: result.more,
        total: result.total,
        t,
      });
    });
  };
}
