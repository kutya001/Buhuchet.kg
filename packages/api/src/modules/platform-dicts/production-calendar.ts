import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  calendarDayEdits,
  calendarStamp,
  exportCalendarDays,
  listCalendarDaysPage,
  listCalendarDayValues,
  storedCalendar,
} from '@buhuchet/db';
import { bishkekDate } from '@buhuchet/domain';
import {
  ApiError,
  CalendarDaysExportQuery,
  CalendarDaysList,
  CalendarDaysQuery,
  CalendarDayValuesQuery,
  ListValues,
  ProductionCalendarState,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { asSessionUser } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';

/*
 * «Производственный календарь» для просмотра (доработки 23.12.2026, П2; прототип v215 modules/prod-cal.js):
 * одно окно у организации («Справочники») и у администратора платформы. Данные платформы, без сведений
 * организаций; «Изменил» и «Изменено» — только администратору платформы.
 */

const error = { 'application/json': { schema: ApiError } };
const denied = { 401: { description: 'Нет входа', content: error } } as const;
const json = <T>(schema: T) => ({ 'application/json': { schema } });

const P = '/production-calendar';

export const productionCalendarStateRoute = createRoute({
  method: 'get',
  path: `${P}/state`,
  tags: ['platform-dicts'],
  summary: 'Производственный календарь целиком: записи и сведения о годах',
  responses: {
    200: {
      description: 'Записи календаря, годы из приказов и «сегодня» по Бишкеку',
      content: json(ProductionCalendarState),
    },
    ...denied,
  },
});

export function productionCalendarStateHandler(
  deps: ApiDeps,
): RouteHandler<typeof productionCalendarStateRoute, AppEnv> {
  return async (c) => {
    const session = c.get('session')!;
    const { state, edits } = await asSessionUser(deps, session, async (tx) => ({
      state: (await storedCalendar(tx)).state,
      edits: session.isPlatformAdmin ? await calendarDayEdits(tx) : null,
    }));
    return c.json(
      {
        today: bishkekDate(deps.clock.now()),
        entries: [...state.entries],
        years: [...state.years],
        admin: edits && {
          edits: edits.map((e) => ({ ...e, at: e.at.toISOString() })),
          stamp: calendarStamp(state),
        },
      },
      200,
    );
  };
}

export const listCalendarDaysRoute = createRoute({
  method: 'get',
  path: `${P}/days`,
  tags: ['platform-dicts'],
  summary: 'Особые дни года: страница списка',
  request: { query: CalendarDaysQuery },
  responses: {
    200: {
      description: 'Всё, что отличается от обычной недели; поиск, фильтры и группы — на сервере',
      content: json(CalendarDaysList),
    },
    ...listQueryResponses,
    ...denied,
  },
});

export function listCalendarDaysHandler(
  deps: ApiDeps,
): RouteHandler<typeof listCalendarDaysRoute, AppEnv> {
  return async (c) => {
    const { year, ...params } = c.req.valid('query');
    const session = c.get('session')!;
    const t = await serverTexts(deps);
    const page = await asSessionUser(deps, session, (tx) =>
      listCalendarDaysPage(tx, listQueryOf(params), {
        year,
        t,
        audit: session.isPlatformAdmin,
      }),
    );
    return c.json(
      {
        items: page.rows.map(({ edit, ...x }) => ({
          ...x,
          updatedBy: edit?.by ?? null,
          updatedAt: edit?.at.toISOString() ?? null,
        })),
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

export const calendarDayValuesRoute = createRoute({
  method: 'get',
  path: `${P}/days/values`,
  tags: ['platform-dicts'],
  summary: 'Значения столбца особых дней для фильтра',
  request: { query: CalendarDayValuesQuery },
  responses: {
    200: { description: 'Значения столбца с подписью и числом', content: json(ListValues) },
    ...listQueryResponses,
    ...denied,
  },
});

export function calendarDayValuesHandler(
  deps: ApiDeps,
): RouteHandler<typeof calendarDayValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q, year } = c.req.valid('query');
    const session = c.get('session')!;
    const t = await serverTexts(deps);
    const values = await asSessionUser(deps, session, (tx) =>
      listCalendarDayValues(tx, col, { year, t, audit: session.isPlatformAdmin }, q),
    );
    return c.json(values, 200);
  };
}

export const exportCalendarDaysRoute = createRoute({
  method: 'get',
  path: `${P}/days/export`,
  tags: ['platform-dicts'],
  summary: 'Особые дни года в Excel',
  request: { query: CalendarDaysExportQuery },
  responses: {
    200: { description: 'Файл Excel с днями под поиском и фильтрами', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...denied,
  },
});

export function exportCalendarDaysHandler(
  deps: ApiDeps,
): RouteHandler<typeof exportCalendarDaysRoute, AppEnv> {
  return async (c) => {
    const { year, ...params } = c.req.valid('query');
    const session = c.get('session')!;
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    return withExportSlot(deps, session.userId, async () => {
      const t = await serverTexts(deps);
      const result = await asSessionUser(deps, session, (tx) =>
        exportCalendarDays(tx, query, keys, { year, t, audit: session.isPlatformAdmin }),
      );
      return xlsxResponse(c, {
        title: t('dicts.platform.dict.calendar'),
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
