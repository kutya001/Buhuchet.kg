import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { dmLiveLinkCount, orgIsDemo, withOrgContext } from '@buhuchet/db';
import { bishkekDate } from '@buhuchet/domain';
import { OrgDashLinks } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { orgContextOf, requireEmployee } from '../../middleware/access';
import { error } from './profile';

export const orgDashLinksRoute = createRoute({
  method: 'get',
  path: '/org/dash-links',
  tags: ['org'],
  summary: '«Дашборды по ссылке» на вкладке «Настройки»: демо-организация и действующие ссылки',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description: 'Демо-организация и сколько её ссылок «Действует»',
      content: { 'application/json': { schema: OrgDashLinks } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
  },
});

/**
 * Блок «Дашборды по ссылке» (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блок 5,
 * пункт 11; этап 1; прототип v207 `dlBox`, `dlMount`): виден всем сотрудникам, как вкладка «Настройки»;
 * подпись «· действующих ссылок: N» и вопрос «Выключить дашборды по ссылке?» — по ссылкам организации в
 * состоянии «Действует». Сам выключатель — поле `dashLinks` учётной политики (`PATCH /api/org/policy`).
 * Только число: ни названий, ни адресов ссылок — их видит право «Выдавать ссылки на дашборды».
 */
export function orgDashLinksHandler(
  deps: ApiDeps,
): RouteHandler<typeof orgDashLinksRoute, AppEnv> {
  return async (c) => {
    const ctx = orgContextOf(c);
    const today = bishkekDate(deps.clock.now());
    const body = await withOrgContext(deps.db, ctx, async (tx) => ({
      demo: await orgIsDemo(tx, ctx.orgId),
      live: await dmLiveLinkCount(tx, today),
    }));
    return c.json(body, 200);
  };
}
