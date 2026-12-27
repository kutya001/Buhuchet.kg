import { createRoute, type OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import {
  aiAdminSummary,
  aiPlatformSettings,
  closeAiConnection,
  exportAiAdminConnections,
  listAiAdminConnections,
  listAiAdminConnectionValues,
  updateAiPlatform,
  waitingAiProposals,
  withUserContext,
} from '@buhuchet/db';
import {
  AI_ADMIN_SECTIONS,
  AI_ADMIN_WRITE,
  AI_ADMIN_WRITE_ONLY,
  aiAdminAccessOf,
  aiAdminAccessRow,
  bishkekDate,
  type AiAdminAccess,
  type AiAdminSection,
} from '@buhuchet/domain';
import {
  AiAdminConnectionList,
  AiAdminSettingsRequest,
  AiAdminSummary,
  AiConnectionIdParam,
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { requirePlatformAdmin } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { error } from '../org/profile';
import { aiAdminLogHandlers, aiAdminLogRoutes } from './log-routes';
import { isTestStand, mcpResource } from './oauth';

/*
 * Админка → «ИИ» (доработки 25.12.2026, П12; прототип v221 `admin/ai-admin.js`): подключения всей
 * платформы, главный выключатель, доступы и режим ИИ администратора. Только администратору платформы.
 */

const tags = ['ai'];
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы', content: error },
} as const;

export const summaryRoute = createRoute({
  method: 'get',
  path: '/admin/ai/summary',
  tags,
  summary: 'Плашки, выключатель, доступы и свои подключения администратора',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: { description: 'Итоги', content: { 'application/json': { schema: AiAdminSummary } } },
    ...denied,
  },
});

async function summaryOf(deps: ApiDeps, userId: string): Promise<AiAdminSummary> {
  const today = new Date(`${bishkekDate(deps.clock.now())}T00:00:00+06:00`);
  const { platform, sum, waiting } = await withUserContext(deps.db, userId, async (tx) => ({
    platform: await aiPlatformSettings(tx),
    sum: await aiAdminSummary(tx, userId, today),
    waiting: await waitingAiProposals(tx, deps.clock.now()),
  }));
  const access = Object.fromEntries(
    AI_ADMIN_SECTIONS.map((s) => {
      const open = aiAdminAccessOf(platform.access, s);
      return [s, { r: open.read, w: open.write }];
    }),
  ) as AiAdminSummary['access'];
  return {
    url: mcpResource(deps),
    test: isTestStand(deps),
    enabled: platform.enabled,
    fast: platform.fast,
    chat: platform.chat,
    access,
    version: platform.version,
    ...sum,
    mine: sum.mine.map((m) => ({
      ...m,
      createdAt: m.createdAt.toISOString(),
      lastAt: m.lastAt.toISOString(),
    })),
    waiting: waiting.map((p) => ({
      id: p.id,
      kind: p.kind,
      title: p.title,
      till: bishkekDate(p.expiresAt),
    })),
  };
}

const summaryHandler =
  (deps: ApiDeps): RouteHandler<typeof summaryRoute, AppEnv> =>
  async (c) =>
    c.json(await summaryOf(deps, c.get('session')!.userId), 200);

export const settingsRoute = createRoute({
  method: 'patch',
  path: '/admin/ai/settings',
  tags,
  summary: 'Выключатель входа для ИИ, режим, одобрение в чате или доступ одного раздела',
  middleware: [requirePlatformAdmin] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: AiAdminSettingsRequest } } },
  },
  responses: {
    200: { description: 'Сохранено', content: { 'application/json': { schema: AiAdminSummary } } },
    400: { description: 'Такого доступа в этом разделе нет', content: error },
    409: { description: 'Запись изменена другим пользователем', content: error },
    ...denied,
  },
});

/** Новая таблица доступов: «Читать» снято — «Предлагать изменения» помнится, но не действует. */
function withAccess(
  access: AiAdminAccess,
  section: AiAdminSection,
  what: 'r' | 'w',
  v: boolean,
): AiAdminAccess {
  return { ...access, [section]: { ...aiAdminAccessRow(access, section), [what]: v } };
}

const settingsHandler =
  (deps: ApiDeps): RouteHandler<typeof settingsRoute, AppEnv> =>
  async (c) => {
    const { version, set } = c.req.valid('json');
    const { userId } = c.get('session')!;
    if (set.k === 'access') {
      const has =
        set.what === 'w' ? AI_ADMIN_WRITE.has(set.section) : !AI_ADMIN_WRITE_ONLY.has(set.section);
      if (!has) apiFail(400, 'validation_failed', 'Такого доступа в этом разделе нет');
    }
    await withUserContext(deps.db, userId, (tx) =>
      updateAiPlatform(tx, version, (now) => {
        if (set.k === 'access') {
          const from = aiAdminAccessRow(now.access, set.section)[set.what];
          return {
            patch: { access: withAccess(now.access, set.section, set.what, set.v) },
            changes:
              from === set.v
                ? []
                : [{ field: `access.${set.section}.${set.what}`, from, to: set.v }],
          };
        }
        const from = now[set.k];
        return {
          patch: { [set.k]: set.v },
          changes: from === set.v ? [] : [{ field: set.k, from, to: set.v }],
        };
      }),
    );
    return c.json(await summaryOf(deps, userId), 200);
  };

export const connectionsRoute = createRoute({
  method: 'get',
  path: '/admin/ai/connections',
  tags,
  summary: 'Подключения ИИ всей платформы: страница списка',
  middleware: [requirePlatformAdmin] as const,
  request: { query: ListQueryParams },
  responses: {
    200: {
      description: 'Страница списка: сортировка, фильтры, поиск и группы — на сервере',
      content: { 'application/json': { schema: AiAdminConnectionList } },
    },
    ...listQueryResponses,
    ...denied,
  },
});

const connectionsHandler =
  (deps: ApiDeps): RouteHandler<typeof connectionsRoute, AppEnv> =>
  async (c) => {
    const query = listQueryOf(c.req.valid('query'));
    const t = await serverTexts(deps);
    const page = await withUserContext(deps.db, c.get('session')!.userId, async (tx) =>
      listAiAdminConnections(tx, query, {
        t,
        platformOn: (await aiPlatformSettings(tx)).enabled,
      }),
    );
    return c.json(
      {
        items: page.rows.map((r) => ({
          id: r.id,
          orgName: r.orgName,
          person: r.person,
          name: r.name,
          createdAt: r.createdAt.toISOString(),
          lastAt: r.lastAt.toISOString(),
          calls: r.calls,
          state: r.state,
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

export const connectionValuesRoute = createRoute({
  method: 'get',
  path: '/admin/ai/connections/values',
  tags,
  summary: 'Значения столбца списка подключений для фильтра',
  middleware: [requirePlatformAdmin] as const,
  request: { query: ListValuesQuery },
  responses: {
    200: {
      description: 'Значения с подписью и числом',
      content: { 'application/json': { schema: ListValues } },
    },
    ...listQueryResponses,
    ...denied,
  },
});

const connectionValuesHandler =
  (deps: ApiDeps): RouteHandler<typeof connectionValuesRoute, AppEnv> =>
  async (c) => {
    const { col, q } = c.req.valid('query');
    const t = await serverTexts(deps);
    const values = await withUserContext(deps.db, c.get('session')!.userId, async (tx) =>
      listAiAdminConnectionValues(
        tx,
        col,
        { t, platformOn: (await aiPlatformSettings(tx)).enabled },
        q,
      ),
    );
    return c.json(values, 200);
  };

export const connectionExportRoute = createRoute({
  method: 'get',
  path: '/admin/ai/connections/export',
  tags,
  summary: 'Подключения ИИ в Excel',
  middleware: [requirePlatformAdmin] as const,
  request: { query: ListExportParams },
  responses: {
    200: { description: 'Файл Excel', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...denied,
  },
});

const connectionExportHandler =
  (deps: ApiDeps): RouteHandler<typeof connectionExportRoute, AppEnv> =>
  async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    const { userId } = c.get('session')!;
    return withExportSlot(deps, userId, async () => {
      const t = await serverTexts(deps);
      const result = await withUserContext(
        deps.db,
        userId,
        async (tx) =>
          exportAiAdminConnections(tx, query, keys, {
            t,
            platformOn: (await aiPlatformSettings(tx)).enabled,
          }),
        'export',
      );
      return xlsxResponse(c, {
        title: `${t('nav.ai')}. ${t('tab.ai.conn')}`,
        today: deps.clock.now(),
        columns: result.columns,
        rows: result.rows,
        more: result.more,
        total: result.total,
        t,
      });
    });
  };

export const closeAnyRoute = createRoute({
  method: 'post',
  path: '/admin/ai/connections/{id}/close',
  tags,
  summary: '«Отключить» любое подключение платформы',
  middleware: [requirePlatformAdmin] as const,
  request: { params: AiConnectionIdParam },
  responses: {
    204: { description: 'Отключено: следующий запрос получит отказ' },
    404: { description: 'Нет такого подключения или оно уже отключено', content: error },
    ...denied,
  },
});

const closeAnyHandler =
  (deps: ApiDeps): RouteHandler<typeof closeAnyRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const ok = await withUserContext(deps.db, c.get('session')!.userId, (tx) =>
      closeAiConnection(tx, id),
    );
    if (!ok) apiFail(404, 'not_found', 'Подключение не найдено или уже отключено');
    return c.body(null, 204);
  };

/** Методы модуля «ИИ» Админки. */
export function aiAdminModule(deps: ApiDeps, app: OpenAPIHono<AppEnv>) {
  const log = aiAdminLogHandlers(deps);
  return app
    .openapi(summaryRoute, summaryHandler(deps))
    .openapi(settingsRoute, settingsHandler(deps))
    .openapi(connectionsRoute, connectionsHandler(deps))
    .openapi(connectionValuesRoute, connectionValuesHandler(deps))
    .openapi(connectionExportRoute, connectionExportHandler(deps))
    .openapi(closeAnyRoute, closeAnyHandler(deps))
    .openapi(aiAdminLogRoutes.list, log.list)
    .openapi(aiAdminLogRoutes.values, log.values)
    .openapi(aiAdminLogRoutes.export, log.export)
    .openapi(aiAdminLogRoutes.record, log.record);
}
