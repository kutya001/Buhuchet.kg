import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { assignContractors, withOrgContext } from '@buhuchet/db';
import { RecordNotFoundError } from '@buhuchet/domain';
import { AssignContractorsRequest, AssignContractorsResult } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requireAnyPermission, requirePermission } from '../../middleware/access';
import { notFound } from './card';
import { checkResponsible, error, scopeSqlOf, subjectOf } from './common';

export const assignContractorsRoute = createRoute({
  method: 'post',
  path: '/contractors/assign',
  tags: ['contractors'],
  summary: 'Назначить ответственного одному или нескольким контрагентам',
  middleware: [requirePermission('cpView'), requireAnyPermission('assign', 'createCp')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: AssignContractorsRequest } } },
  },
  responses: {
    200: {
      description: 'Ответственный назначен; у каждого контрагента — запись истории',
      content: { 'application/json': { schema: AssignContractorsResult } },
    },
    400: { description: 'Нет такого сотрудника или он заблокирован', content: error },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Назначать отчёты контрагентам» или «Создавать и изменять контрагентов»',
      content: error,
    },
    404: {
      description: 'Кого-то из контрагентов нет или он вне области сотрудника',
      content: error,
    },
    409: { description: 'Среди контрагентов есть архивные', content: error },
  },
});

/**
 * «Сменить ответственного» в карточке и «Назначить ответственного» выбранным в списке (ТЗ
 * «Массовое закрепление»; прототип respDlg): все или никто — контрагент вне области или в архиве
 * отменяет назначение целиком.
 */
export function assignContractorsHandler(
  deps: ApiDeps,
): RouteHandler<typeof assignContractorsRoute, AppEnv> {
  return async (c) => {
    const { ids, responsibleEmployeeId } = c.req.valid('json');
    const subject = subjectOf(c);
    const changed = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      await checkResponsible(tx, responsibleEmployeeId);
      try {
        const result = await assignContractors(tx, ids, responsibleEmployeeId, scopeSqlOf(subject));
        if (result.archived.length) {
          apiFail(
            409,
            'contractor_archived',
            'Контрагент в архиве — сначала верните его из архива',
            {
              ids: result.archived,
            },
          );
        }
        return result.changed;
      } catch (err) {
        if (err instanceof RecordNotFoundError) notFound();
        throw err;
      }
    });
    return c.json({ changed }, 200);
  };
}
