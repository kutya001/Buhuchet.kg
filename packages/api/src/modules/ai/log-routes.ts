import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  aiLogRecord,
  exportAiLog,
  listAiLog,
  listAiLogValues,
  withOrgContext,
  withUserContext,
  type AiLogScope,
  type ListTexts,
  type Tx,
} from '@buhuchet/db';
import {
  AI_LOG_ANSWER_CUT,
  AiLogExportQuery,
  AiLogIdParam,
  AiLogList,
  AiLogListQuery,
  AiLogRecord,
  AiLogValuesQuery,
  ListValues,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import {
  orgContextOf,
  requireEmployee,
  requirePermission,
  requirePlatformAdmin,
} from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { error } from '../org/profile';

/*
 * Журнал обращений через ИИ (доработки 25.12.2026, П7; прототип v221 `aiLogGrid`): `/ai/log` — сотруднику
 * только свои обращения, владельцу — всей организации (`mine=1` — и ему только свои); `/admin/ai/log` —
 * администратору платформы обращения всех. Менять и удалять строки нечем: методов на это нет.
 */

const tags = ['ai'];

/** Одни и те же четыре метода у организации и у Админки. */
function routesOf<const P extends string>(
  base: P,
  guard: typeof requireEmployee,
  exportGuard: ReturnType<typeof requirePermission>,
) {
  const denied = {
    401: { description: 'Нет входа', content: error },
    403: { description: 'Журнал этому пользователю недоступен', content: error },
  } as const;
  return {
    list: createRoute({
      method: 'get',
      path: base,
      tags,
      summary: 'Журнал обращений через ИИ: страница списка',
      middleware: [guard] as const,
      request: { query: AiLogListQuery },
      responses: {
        200: {
          description: 'Обращения: новые сверху, начало ответа',
          content: { 'application/json': { schema: AiLogList } },
        },
        ...listQueryResponses,
        ...denied,
      },
    }),
    values: createRoute({
      method: 'get',
      path: `${base}/values` as const,
      tags,
      summary: 'Значения столбца журнала для фильтра',
      middleware: [guard] as const,
      request: { query: AiLogValuesQuery },
      responses: {
        200: {
          description: 'Значения с подписью и числом',
          content: { 'application/json': { schema: ListValues } },
        },
        ...listQueryResponses,
        ...denied,
      },
    }),
    export: createRoute({
      method: 'get',
      path: `${base}/export` as const,
      tags,
      summary: 'Журнал обращений через ИИ в Excel',
      middleware: [guard, exportGuard] as const,
      request: { query: AiLogExportQuery },
      responses: {
        200: { description: 'Файл Excel', content: xlsxContent },
        ...listQueryResponses,
        ...exportRateResponses,
        ...denied,
      },
    }),
    record: createRoute({
      method: 'get',
      path: `${base}/{id}` as const,
      tags,
      summary: 'Обращение целиком: запрос и ответ платформы',
      middleware: [guard] as const,
      request: { params: AiLogIdParam },
      responses: {
        200: { description: 'Обращение', content: { 'application/json': { schema: AiLogRecord } } },
        404: { description: 'Нет такой записи или она чужая', content: error },
        ...denied,
      },
    }),
  };
}

const org = routesOf('/ai/log', requireEmployee, requirePermission('export'));
const platform = routesOf('/admin/ai/log', requirePlatformAdmin, requirePlatformAdmin);

/** Чьи строки видит вошедший и в каком контексте их читать. */
interface Reader {
  scope: (t: ListTexts, mine: boolean) => AiLogScope;
  read<T>(
    deps: ApiDeps,
    c: Context<AppEnv>,
    fn: (tx: Tx) => Promise<T>,
    kind?: 'export',
  ): Promise<T>;
  title: string;
}

const readerOf = (c: Context<AppEnv>): Reader => {
  const { userId } = c.get('session')!;
  return {
    scope: (t, mine) => ({
      t,
      admin: false,
      userId: c.get('access')!.subject.isOwner && !mine ? 'all' : userId,
    }),
    read: (deps, ctx, fn, kind) =>
      withOrgContext(deps.db, { ...orgContextOf(ctx), ...(kind && { kind }) }, fn),
    title: 'tab.org.ailog',
  };
};
const adminReaderOf = (c: Context<AppEnv>): Reader => ({
  scope: (t, mine) => ({ t, admin: true, userId: mine ? c.get('session')!.userId : 'all' }),
  read: (deps, ctx, fn, kind) => withUserContext(deps.db, ctx.get('session')!.userId, fn, kind),
  title: 'ai.adm.log',
});

type Routes = typeof org;
type ReaderOf = typeof readerOf;

const listHandler =
  (deps: ApiDeps, readerOf: ReaderOf): RouteHandler<Routes['list'], AppEnv> =>
  async (c) => {
    const { mine, ...params } = c.req.valid('query');
    const query = listQueryOf(params);
    const reader = readerOf(c);
    const scope = reader.scope(await serverTexts(deps), mine === '1');
    const page = await reader.read(deps, c, (tx) => listAiLog(tx, query, scope, AI_LOG_ANSWER_CUT));
    return c.json(
      {
        items: page.rows.map((r) => ({ ...r, at: r.at.toISOString() })),
        total: page.total,
        page: page.page,
        size: page.size,
        totals: page.totals,
        ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
      },
      200,
    );
  };

const valuesHandler =
  (deps: ApiDeps, readerOf: ReaderOf): RouteHandler<Routes['values'], AppEnv> =>
  async (c) => {
    const { col, q, mine } = c.req.valid('query');
    const reader = readerOf(c);
    const scope = reader.scope(await serverTexts(deps), mine === '1');
    return c.json(await reader.read(deps, c, (tx) => listAiLogValues(tx, col, scope, q)), 200);
  };

const exportHandler =
  (deps: ApiDeps, readerOf: ReaderOf): RouteHandler<Routes['export'], AppEnv> =>
  async (c) => {
    const { mine, ...params } = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const t = await serverTexts(deps);
      const reader = readerOf(c);
      const scope = reader.scope(t, mine === '1');
      const result = await reader.read(
        deps,
        c,
        (tx) => exportAiLog(tx, query, keys, scope),
        'export',
      );
      return xlsxResponse(c, {
        title: t(reader.title),
        today: deps.clock.now(),
        columns: result.columns,
        rows: result.rows,
        more: result.more,
        total: result.total,
        t,
      });
    });
  };

const recordHandler =
  (deps: ApiDeps, readerOf: ReaderOf): RouteHandler<Routes['record'], AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const { userId } = c.get('session')!;
    const reader = readerOf(c);
    const scope = reader.scope(await serverTexts(deps), false);
    const row = await reader.read(deps, c, (tx) => aiLogRecord(tx, id, scope));
    if (!row) apiFail(404, 'not_found', 'Запись журнала не найдена');
    const { orgId, userId: author, open, ...rest } = row;
    // Предложение видит только его автор; записи чужой организации администратор платформы не открывает.
    const canOpen = open && (!scope.admin || !orgId) && (open.k !== 'prop' || author === userId);
    return c.json({ ...rest, at: row.at.toISOString(), open: canOpen ? open : null }, 200);
  };

/** Методы журнала сотрудника и владельца; цепочку `.openapi` собирает `index.ts` — типы клиента идут из неё. */
export const aiLogRoutes = org;
export const aiLogHandlers = (deps: ApiDeps) => ({
  list: listHandler(deps, readerOf),
  values: valuesHandler(deps, readerOf),
  export: exportHandler(deps, readerOf),
  record: recordHandler(deps, readerOf),
});

/** Методы журнала Админки — их подключает `admin.ts`. */
export const aiAdminLogRoutes = platform;
/*
 * Обработчики общие, а путь входит в тип обработчика и из него — в тип клиента: без замены типа методы
 * Админки попали бы в клиент под адресом журнала организации.
 */
type Platform<K extends keyof typeof platform> = RouteHandler<(typeof platform)[K], AppEnv>;
export const aiAdminLogHandlers = (deps: ApiDeps) => ({
  list: listHandler(deps, adminReaderOf) as unknown as Platform<'list'>,
  values: valuesHandler(deps, adminReaderOf) as unknown as Platform<'values'>,
  export: exportHandler(deps, adminReaderOf) as unknown as Platform<'export'>,
  record: recordHandler(deps, adminReaderOf) as unknown as Platform<'record'>,
});
