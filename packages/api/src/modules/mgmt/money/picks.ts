import {
  firmAccounts,
  pickBills,
  pickBonuses,
  pickFee,
  pickServices,
  projectContractorScope,
  type FirmPickRow,
} from '@buhuchet/db';
import { hasPermission, scopeOf } from '@buhuchet/domain';
import { FirmPayAccounts, FirmPickList, FirmPickQuery } from '@buhuchet/shared';
import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { apiFail } from '../../../errors';
import { requireAnyPermission } from '../../../middleware/access';
import { error, scopeSqlOf } from '../../contractors/common';
import { projectWhere } from '../../projects/common';
import { canView, inFirm, json, readResponses } from './common';

/*
 * Выбор в «Приход: что это?» и «Расход: что это?» и счета поля «Куда поступили» (прототип v229
 * modules/mgmt-main.js — `maOpDlg`, `maPick`; modules/mgmt-money.js — `maAccFld`).
 */

const tags = ['mgmt'];
const forbid = (): never => apiFail(403, 'forbidden', 'Нет права на это действие');

export const pickRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/pick',
  tags,
  summary: 'Кто заплатил, за что, какой счёт оплатили, кому выдали бонус',
  middleware: [canView] as const,
  request: { query: FirmPickQuery },
  responses: {
    200: {
      description:
        'Строки выбора: право — как у самой записи (обслуживание — «Менять стоимость…», услуги — «Вести проекты…», счёт — «Учёт фирмы: вести», бонус — «Списывать бонусы»)',
      content: json(FirmPickList),
    },
    400: { description: 'Неверный вид выбора', content: error },
    ...readResponses,
  },
});

export function pickHandler(deps: ApiDeps): RouteHandler<typeof pickRoute, AppEnv> {
  return async (c) => {
    const { what } = c.req.valid('query');
    const items = await inFirm(deps, c, async (tx, ctx): Promise<FirmPickRow[]> => {
      const { subject, features, today } = ctx;
      const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(subject, p);
      if (what === 'fee') {
        if (!features.fee || !can('fee') || !can('tariff')) forbid();
        return pickFee(tx, { today, scope: scopeSqlOf(subject) });
      }
      if (what === 'svc') {
        if (!can('projects')) forbid();
        return pickServices(tx, {
          scope: projectContractorScope(
            scopeOf(subject, 'projects') === 'own' ? subject.employeeId : null,
          ),
          services: features.finops,
          projects: features.projects ? { where: projectWhere(subject) } : null,
        });
      }
      if (what === 'bill') {
        if (!can('maEdit')) forbid();
        return pickBills(tx);
      }
      // Имена и остатки бонусов — те же права, что у раздела «Бонусы» сотрудников.
      if (!can('bonus') || !can('staffView')) forbid();
      return pickBonuses(tx);
    });
    return c.json({ items }, 200);
  };
}

export const payAccountsRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/pay-accounts',
  tags,
  summary: 'Счета поля «Куда поступили» в окнах оплаты услуги, проекта и бонуса',
  middleware: [requireAnyPermission('projects', 'bonus', 'maEdit')] as const,
  responses: {
    200: { description: 'Счета без остатков', content: json(FirmPayAccounts) },
    ...readResponses,
  },
});

export function payAccountsHandler(deps: ApiDeps): RouteHandler<typeof payAccountsRoute, AppEnv> {
  return async (c) => {
    const accounts = await inFirm(deps, c, (tx, ctx) => firmAccounts(tx, ctx.t));
    return c.json(
      {
        items: accounts.map(({ key, name }) => ({ key, name })),
        main: (accounts.find((a) => a.mainFee) ?? accounts[0]!).key,
      },
      200,
    );
  };
}
