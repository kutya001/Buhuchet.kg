import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  aiPlatformSettings,
  closeAiConnection,
  listAiConnections,
  withOrgContext,
  type AiConnectionRow,
} from '@buhuchet/db';
import { AiConnectionIdParam, AiConnections, type AiConnection } from '@buhuchet/shared';
import { z } from 'zod';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requireEmployee } from '../../middleware/access';
import { error } from '../org/profile';
import { isTestStand, mcpResource } from './oauth';

/*
 * Подключения (доработки 25.12.2026, П1 и П3): сотрудник видит и отключает свои, владелец — всей
 * организации. Чужое подключение не владельцу — 404, как несуществующее.
 */

const tags = ['ai'];

export const connectionOf = (r: AiConnectionRow, userId: string): AiConnection => ({
  id: r.id,
  employeeName: r.employeeName,
  mine: r.userId === userId,
  name: r.name,
  createdAt: r.createdAt.toISOString(),
  lastAt: r.lastAt.toISOString(),
  closedAt: r.closedAt?.toISOString() ?? null,
  closedReason: r.closedReason,
});

export const connectionsRoute = createRoute({
  method: 'get',
  path: '/ai/connections',
  tags,
  summary: 'Действующие подключения ИИ: свои, у владельца — всей организации',
  middleware: [requireEmployee] as const,
  request: { query: z.object({ mine: z.literal('1').optional() }) },
  responses: {
    200: {
      description: 'Подключения и адрес для Claude',
      content: { 'application/json': { schema: AiConnections } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
  },
});

export const connectionsHandler =
  (deps: ApiDeps): RouteHandler<typeof connectionsRoute, AppEnv> =>
  async (c) => {
    const { userId } = c.get('session')!;
    const own = c.get('access')!.subject.isOwner && !c.req.valid('query').mine;
    const [platform, rows] = await Promise.all([
      aiPlatformSettings(deps.db),
      withOrgContext(deps.db, orgContextOf(c), (tx) =>
        listAiConnections(tx, { live: true, ...(own ? {} : { userId }) }),
      ),
    ]);
    return c.json(
      {
        url: mcpResource(deps),
        test: isTestStand(deps),
        platformOn: platform.enabled,
        items: rows.map((r) => connectionOf(r, userId)),
      },
      200,
    );
  };

export const closeRoute = createRoute({
  method: 'post',
  path: '/ai/connections/{id}/close',
  tags,
  summary: '«Отключить»: своё подключение или, у владельца, любое в организации',
  middleware: [requireEmployee] as const,
  request: { params: AiConnectionIdParam },
  responses: {
    204: { description: 'Отключено: следующий запрос получит отказ' },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
    404: { description: 'Нет такого подключения или оно уже отключено', content: error },
  },
});

export const closeHandler =
  (deps: ApiDeps): RouteHandler<typeof closeRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const ok = await withOrgContext(deps.db, orgContextOf(c), (tx) => closeAiConnection(tx, id));
    if (!ok) apiFail(404, 'not_found', 'Подключение не найдено или уже отключено');
    return c.body(null, 204);
  };
