import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  moveBlock,
  moveContractors,
  moveOperation,
  moveSource,
  moveView,
  receiptHasFee,
  type MoveScopes,
  type MoveSource,
  type MoveView,
  type Tx,
} from '@buhuchet/db';
import {
  canSeeContractor,
  hasPermission,
  opRight,
  type AccessSubject,
  type MoveKind,
  type Translate,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  OperationMoved,
  OperationMoveForm,
  OperationMoveParams,
  OperationMoveQuery,
  OperationMoveRequest,
} from '@buhuchet/shared';
import { and } from 'drizzle-orm';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { orgContextOf, requireAnyPermission } from '../../middleware/access';
import { feeVisible, scopeSqlOf, subjectOf, todayOf, translateOf } from '../contractors/common';
import { inFee } from '../fees/common';
import { finScopeOf, inTaxpay, withMoneyErrors } from '../money/common';
import { inProjects, projectWhere } from '../projects/common';
import { error } from '../reports/common';
import { lockFail, viewOnlyLock } from './common';
import { inServices, projScopeOf, writeScopeOf } from './services';

/*
 * «Перенести другому контрагенту» (версия 223, П7; прототип modules/op-move.js): окно с объяснением,
 * почему нельзя, списком контрагентов и «Куда ляжет», и сам перенос. Право — на вид операции (`opRight`),
 * оба контрагента — в области сотрудника; функция учётной политики — та же, что у самой операции.
 * Правила и запись — слой данных (`@buhuchet/db` op-move). Клиентам ничего не отправляется.
 */

const json = <S>(schema: S) => ({ 'application/json': { schema } });

/** Области и функция организации — по виду операции. */
const scopesOf = (kind: MoveKind, subject: AccessSubject): MoveScopes => {
  switch (kind) {
    case 'in':
      return { contractor: finScopeOf(subject) };
    case 'fee':
      return { contractor: and(scopeSqlOf(subject), finScopeOf(subject)) };
    case 'sp':
      return { contractor: writeScopeOf(subject) };
    case 'pt':
      return { contractor: projScopeOf(subject), project: projectWhere(subject) };
  }
};

function inKind<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  kind: MoveKind,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const run = (tx: Tx) => withMoneyErrors(() => fn(tx));
  if (kind === 'in') return inTaxpay(deps, c, run);
  if (kind === 'fee') return inFee(deps, c, run);
  return kind === 'sp' ? inServices(deps, c, run) : inProjects(deps, c, run);
}

/**
 * Право на операцию: своего вида; поступление, из которого оплачено и обслуживание, — ещё «Видеть плату»
 * и «Менять журнал тарифов» в области «Контрагенты», как у его удаления (docs/deviations.md п. В-27).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-27
async function requireRight(
  tx: Tx,
  t: Translate,
  c: Context<AppEnv>,
  subject: AccessSubject,
  s: MoveSource,
): Promise<void> {
  if (s.kind !== 'in' || !(await receiptHasFee(tx, s.id))) return;
  const cps = canSeeContractor(subject, 'cps', s.contractor);
  if (!cps || !(await feeVisible(tx, orgContextOf(c).orgId, subject)))
    lockFail(await viewOnlyLock(tx, t, 'fee'));
  if (!hasPermission(subject, 'tariff')) lockFail(await viewOnlyLock(tx, t, 'tariff'));
}

async function requireKind(tx: Tx, t: Translate, subject: AccessSubject, kind: MoveKind) {
  const right = opRight(kind);
  if (!hasPermission(subject, right)) lockFail(await viewOnlyLock(tx, t, right));
  // Плату меняет тот, кто её видит, — как правка и удаление оплаты.
  if (kind === 'fee' && !hasPermission(subject, 'fee')) lockFail(await viewOnlyLock(tx, t, 'fee'));
}

/** Текст отказа: ключ словаря `err.<код>[.<вариант>]` с подстановками. */
function blockText(t: Translate, code: string, params: Readonly<Record<string, string>>): string {
  const { variant, ...rest } = params;
  return t(`err.${variant ? `${code}.${variant}` : code}` as UiTextKey, rest);
}

const responses = {
  401: { description: 'Нет входа', content: error },
  403: {
    description: 'Функция выключена или нет права на операции этого вида',
    content: error,
  },
  404: { description: 'Нет такой операции или её контрагент вне области', content: error },
};
const anyKind = requireAnyPermission('money', 'tariff', 'projects');

export const operationMoveFormRoute = createRoute({
  method: 'get',
  path: '/operation-moves/{kind}/{id}',
  tags: ['finance'],
  summary: 'Окно «Перенести другому контрагенту»',
  middleware: [anyKind] as const,
  request: { params: OperationMoveParams, query: OperationMoveQuery },
  responses: {
    200: {
      description: 'Почему нельзя или кому можно; у выбранного контрагента — «Куда ляжет»',
      content: json(OperationMoveForm),
    },
    400: { description: 'Контрагент не подходит или вне области', content: error },
    ...responses,
    409: { description: 'Операцию этого вида не переносят', content: error },
  },
});

export function operationMoveFormHandler(
  deps: ApiDeps,
): RouteHandler<typeof operationMoveFormRoute, AppEnv> {
  return async (c) => {
    const { kind, id } = c.req.valid('param');
    const { contractor, account, target } = c.req.valid('query');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const today = todayOf(deps);
    const scopes = scopesOf(kind, subject);
    const res = await inKind(deps, c, kind, async (tx): Promise<OperationMoveForm> => {
      await requireKind(tx, t, subject, kind);
      const s = await moveSource(tx, kind, id, scopes);
      await requireRight(tx, t, c, subject, s);
      const block = await moveBlock(tx, s, {
        today,
        t,
        bonusNames: hasPermission(subject, 'bonus'),
      });
      const base = {
        kind,
        contractor: { id: s.contractor.id, name: s.contractor.name },
        amount: s.amount,
        date: s.date,
      };
      if (block)
        return {
          ...base,
          block: {
            code: block.code,
            text: blockText(t, block.code, block.params),
            ops: block.ops as NonNullable<OperationMoveForm['block']>['ops'],
          },
          contractors: null,
          plan: null,
        };
      if (!contractor)
        return {
          ...base,
          block: null,
          contractors: await moveContractors(tx, s, scopes, today),
          plan: null,
        };
      const view = await moveView(tx, s, { contractorId: contractor, account, target }, scopes, {
        today,
        t,
        fee: await feeOf(tx, c, subject),
      });
      return { ...base, block: null, contractors: null, plan: planOf(t, view) };
    });
    c.header('Cache-Control', 'no-store');
    return c.json(res, 200);
  };
}

/** Обслуживание в поступлении: плата видна, новый контрагент — в области «Контрагентов». */
async function feeOf(tx: Tx, c: Context<AppEnv>, subject: AccessSubject) {
  const seen = await feeVisible(tx, orgContextOf(c).orgId, subject);
  return (contractor: { responsibleEmployeeId: string | null }) =>
    seen && canSeeContractor(subject, 'cps', contractor);
}

function planOf(t: Translate, view: MoveView): OperationMoveForm['plan'] {
  const { contractor: c, problem } = view;
  return {
    contractor: { id: c.id, name: c.name, archived: c.archived },
    account: view.account,
    targets: view.targets?.map(({ id, name, left }) => ({ id, name, left })) ?? null,
    target: view.target,
    lines: view.lines.map((l) => ({
      kind: l.kind,
      label: l.kind === 'month' ? l.month : l.kind === 'advance' ? '' : l.label,
      amount: l.amount,
    })),
    problem: problem && {
      code: problem.code,
      field: problem.field,
      text: blockText(t, problem.code, problem.params),
    },
  };
}

export const operationMoveRoute = createRoute({
  method: 'post',
  path: '/operation-moves/{kind}/{id}',
  tags: ['finance'],
  summary: '«Перенести другому контрагенту»',
  middleware: [anyKind] as const,
  request: {
    params: OperationMoveParams,
    body: { required: true, content: json(OperationMoveRequest) },
  },
  responses: {
    200: { description: 'Перенесено: новая операция', content: json(OperationMoved) },
    400: {
      description:
        'Нет причины, контрагент, счёт, услуга или проект не подходят, больше долга архивного',
      content: error,
    },
    ...responses,
    409: {
      description:
        'Операция удалена, месяц закрыт, деньги потрачены или возвращены, часть общего поступления',
      content: error,
    },
  },
});

export function operationMoveHandler(
  deps: ApiDeps,
): RouteHandler<typeof operationMoveRoute, AppEnv> {
  return async (c) => {
    const { kind, id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const res = await inKind(deps, c, kind, async (tx) => {
      await requireKind(tx, t, subject, kind);
      return moveOperation(tx, kind, id, input, scopesOf(kind, subject), {
        today: todayOf(deps),
        t,
        fee: await feeOf(tx, c, subject),
        bonusNames: hasPermission(subject, 'bonus'),
        check: (s) => requireRight(tx, t, c, subject, s),
      });
    });
    return c.json(res, 200);
  };
}
