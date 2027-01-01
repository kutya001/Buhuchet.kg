import { RecordNotFoundError } from '@buhuchet/domain';
import { payHowOf, slipsOf, withPayAccess } from '@buhuchet/db';
import { PayHow, PayMonthParam, PaySlips } from '@buhuchet/shared';
import { payMethod, type PayMethod } from './common';

/*
 * «Моя зарплата»: расчётные листки самого сотрудника (П10). Человек берётся только из сеанса — чужой листок
 * попросить нечем; видны только утверждённые документы, сколько стоит фирме и исправление в работе — нет.
 * Полная книга читается под `withPayAccess` (остатку нужны удержания и выплаты), наружу уходит одна строка.
 */
export const slipMethods: readonly PayMethod[] = [
  payMethod({
    method: 'get',
    path: '/my/slips',
    summary: 'Мои расчётные листки',
    right: 'own',
    out: PaySlips,
    run: (tx, req) =>
      withPayAccess(tx, async () => ({
        items: slipsOf(await req.book(), req.subject.employeeId).map((x) => ({
          month: x.month,
          net: x.net,
          left: x.left,
        })),
      })),
  }),
  payMethod({
    method: 'get',
    path: '/my/slips/{month}',
    summary: 'Мой расчётный листок за месяц',
    right: 'own',
    params: PayMonthParam,
    out: PayHow,
    run: (tx, req, { params }) =>
      withPayAccess(tx, async () => {
        const id = req.subject.employeeId;
        const how = await payHowOf(tx, await req.book(), id, params.month, req.t, { own: true });
        if (!how) throw new RecordNotFoundError('pay_sheet', params.month);
        return how;
      }),
  }),
];
