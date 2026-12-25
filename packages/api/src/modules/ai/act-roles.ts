import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { aiActRoles, withOrgContext } from '@buhuchet/db';
import { AI_ACTION_RULES, AI_ACTIONS, aiActAllowed } from '@buhuchet/domain';
import { AiActRoles } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requireEmployee } from '../../middleware/access';
import { error } from '../org/profile';
import { permissionNames, textsOf } from './run-tool';
import { rightsText } from './tool';

/*
 * «Кому открыть действие» (доработки 25.12.2026, П13; прототип v221 `aiActDlg`): роли организации и каким
 * действиям у роли не хватает обычного права — владелец видит это до «Сохранить». Сохраняет учётная политика.
 */

export const actRolesRoute = createRoute({
  method: 'get',
  path: '/ai/act-roles',
  tags: ['ai'],
  summary: 'Роли для окна «Кому открыть действие»: только владельцу',
  middleware: [requireEmployee] as const,
  responses: {
    200: { description: 'Роли', content: { 'application/json': { schema: AiActRoles } } },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не владелец организации', content: error },
  },
});

export const actRolesHandler =
  (deps: ApiDeps): RouteHandler<typeof actRolesRoute, AppEnv> =>
  async (c) => {
    if (!c.get('access')!.subject.isOwner) {
      apiFail(403, 'forbidden', 'Нет права на это действие');
    }
    const [roles, t, names] = await Promise.all([
      withOrgContext(deps.db, orgContextOf(c), (tx) => aiActRoles(tx)),
      textsOf(deps),
      permissionNames(
        deps.db,
        new Set(AI_ACTIONS.flatMap((act) => [...AI_ACTION_RULES[act].permissions])),
      ),
    ]);
    return c.json(
      {
        items: roles.map((r) => ({
          id: r.id,
          name: r.name,
          noRight: Object.fromEntries(
            AI_ACTIONS.filter(
              (act) => !r.isOwner && !aiActAllowed(act, (p) => r.permissions.includes(p)),
            ).map((act) => [
              act,
              t('ai.acts.no_right', {
                права: rightsText(AI_ACTION_RULES[act].permissions, names, t),
              }),
            ]),
          ),
        })),
      },
      200,
    );
  };
