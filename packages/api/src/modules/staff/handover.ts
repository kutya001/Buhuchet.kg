import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  contextOrgName,
  employeeHeld,
  endUserSessions,
  enqueueTelegram,
  getEmployee,
  handOver,
  handoverTargets,
  lockEmployees,
  orgFeatures,
  roleAccess,
  schema,
  telegramChat,
  telegramFeatureOn,
  updateWithHistory,
  withOrgContext,
  writeHistory,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  handoverProblem,
  handoverRecipients,
  handoverRows,
  handoverTotalsText,
  hasPermission,
  RecordChangedError,
  RecordNotFoundError,
  staffActionRefusal,
  withOrganization,
  type HandoverPlan,
  type HandoverRow,
  type HandoverTotals,
} from '@buhuchet/domain';
import { HandoverDone, HandoverPreview, HandoverRequest, Uuid } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { putBell } from '../telegram/bell';
import { botText } from '../telegram/bot';
import { error, refuse, staffActor } from './employees';

/*
 * «Передать дела» (версия 223, П3; прототип modules/handover.js): что числится за сотрудником и вся
 * передача одним действием, при желании — вместе с блокировкой: либо всё, либо ничего. Право — «Сотрудники
 * и роли», область не сужает: получатель станет ответственным.
 */

const params = z.object({ id: Uuid });

export const handoverPreviewRoute = createRoute({
  method: 'get',
  path: '/staff/{id}/handover',
  tags: ['staff'],
  summary: 'Что числится за сотрудником и кому можно передать',
  middleware: [requirePermission('staff')] as const,
  request: { params },
  responses: {
    200: {
      description: 'Контрагенты, отдельные отчёты, задачи, проекты и действующие сотрудники',
      content: { 'application/json': { schema: HandoverPreview } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Сотрудники и роли»', content: error },
    404: { description: 'Нет такого сотрудника', content: error },
  },
});

export const handoverRoute = createRoute({
  method: 'post',
  path: '/staff/{id}/handover',
  tags: ['staff'],
  summary: 'Передать дела сотрудника; `block` — и заблокировать его',
  middleware: [requirePermission('staff')] as const,
  request: {
    params,
    body: { required: true, content: { 'application/json': { schema: HandoverRequest } } },
  },
  responses: {
    200: {
      description: 'Дела переданы: кому сколько',
      content: { 'application/json': { schema: HandoverDone } },
    },
    400: {
      description:
        'Не выбрано, кому передать строку; получатель — тот же сотрудник, заблокирован или не найден',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: {
      description: 'Нет права «Сотрудники и роли» или блокировка запрещена правилами ролей',
      content: error,
    },
    404: { description: 'Нет такого сотрудника', content: error },
    409: {
      description:
        'Список контрагентов изменился (`handover_changed`), передавать нечего (`handover_empty`) или сотрудника изменили (`record_changed`)',
      content: error,
    },
  },
});

/** Дела сотрудника сейчас; задачи — если модуль «Задачи» включён (прототип `heldOf`). */
export async function heldNow(deps: ApiDeps, tx: Tx, employeeId: string) {
  const features = await orgFeatures(tx);
  return employeeHeld(tx, employeeId, bishkekDate(deps.clock.now()), {
    tasks: features.has('tasks'),
  });
}

/** Пока за сотрудником что-то числится, его не заблокировать: сначала «Передать дела». */
export async function checkNothingHeld(deps: ApiDeps, tx: Tx, employeeId: string): Promise<void> {
  if (handoverRows(await heldNow(deps, tx, employeeId)).length > 0) {
    apiFail(409, 'handover_needed', 'Сначала передайте дела сотрудника другим');
  }
}

export function handoverPreviewHandler(
  deps: ApiDeps,
): RouteHandler<typeof handoverPreviewRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { subject } = c.get('access')!;
    const preview = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      if (!(await getEmployee(tx, id))) throw new RecordNotFoundError('employee', id);
      const held = await heldNow(deps, tx, id);
      const features = await orgFeatures(tx);
      const money = features.has('taxpay') && hasPermission(subject, 'finView');
      return {
        ...held,
        with: { ...held.with, money: money ? held.with.money : null },
        to: await handoverTargets(tx, id),
      };
    });
    return c.json(HandoverPreview.parse(preview), 200);
  };
}

const PROBLEM_FIELD: Readonly<Record<HandoverRow, string>> = {
  contractors: 'contractors',
  reports: 'reports',
  tasks: 'tasks',
  projects: 'projects',
};

export function handoverHandler(deps: ApiDeps): RouteHandler<typeof handoverRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const actor = staffActor(c);
    const { userId } = orgContextOf(c);
    const plan: HandoverPlan = {
      contractors: new Map(body.contractors.map((x) => [x.id, x.to])),
      reports: body.reports,
      tasks: body.tasks,
      projects: body.projects,
    };
    const done = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const people = await lockEmployees(tx, [
        id,
        ...plan.contractors.values(),
        ...[plan.reports, plan.tasks, plan.projects].filter((x) => x !== null),
      ]);
      const from = await getEmployee(tx, id);
      if (!from) throw new RecordNotFoundError('employee', id);
      if (from.version !== body.version) {
        throw new RecordChangedError('employee', id, from.version);
      }
      if (body.block) {
        const role = (await roleAccess(tx, from.role.id))!;
        const refusal = staffActionRefusal(actor, { employeeId: id, role }, 'block');
        if (refusal) refuse(refusal, 'block');
      }
      const held = await heldNow(deps, tx, id);
      if (handoverRows(held).length === 0) {
        apiFail(409, 'handover_empty', 'За сотрудником ничего не числится');
      }
      const problem = handoverProblem(id, held, plan);
      if (problem?.code === 'changed') {
        apiFail(409, 'handover_changed', 'Список контрагентов изменился: откройте окно ещё раз');
      }
      if (problem) {
        apiFail(
          400,
          problem.code === 'self' ? 'transfer_same' : 'handover_to',
          problem.code === 'self' ? 'Выберите другого сотрудника' : 'Выберите, кому',
          { field: PROBLEM_FIELD[problem.row] },
        );
      }
      for (const to of handoverRecipients(held, plan)) {
        if (!people.has(to)) apiFail(400, 'employee_not_found', 'Сотрудник не найден');
        if (!people.get(to)!.active) {
          apiFail(400, 'handover_blocked', 'Получатель заблокирован: выберите другого');
        }
      }
      const totals = await handOver(tx, id, held, plan, bishkekDate(deps.clock.now()));
      const name = (e: string) => people.get(e)!.shortName;
      const summary = [...totals]
        .map(([to, t]) => `${name(to)} — ${handoverTotalsText(t)}`)
        .join('; ');
      await writeHistory(
        tx,
        {
          entity: 'employee',
          entityId: id,
          action: 'update',
          changes: [],
          reason: `Переданы дела: ${summary}`,
        },
        ...[...totals].map(([to, t]) => ({
          entity: 'employee' as const,
          entityId: to,
          action: 'update' as const,
          changes: [],
          reason: `Получены дела от ${name(id)}: ${handoverTotalsText(t)}`,
        })),
      );
      if (body.block) {
        await updateWithHistory(tx, {
          table: schema.employees,
          entity: 'employee',
          id,
          version: body.version,
          patch: { active: false },
        });
        await endUserSessions(tx, from.userId);
      }
      await tellRecipients(deps, tx, {
        from: name(id),
        fromId: id,
        to: [...totals]
          .map(([to, t]) => ({ userId: people.get(to)!.userId, totals: t }))
          .filter((r) => r.userId !== userId),
      });
      return [...totals].map(([to, t]) => ({ id: to, name: name(to), ...t }));
    });
    return c.json({ to: done }, 200);
  };
}

/**
 * Каждому получателю — одно сообщение с итогом: колокольчик всегда, Telegram — у кого привязан (шаблон
 * `tgHandover`). Тому, кто передал сам себе, — ничего. Строки кладутся в той же транзакции.
 */
async function tellRecipients(
  deps: ApiDeps,
  tx: Tx,
  o: { from: string; fromId: string; to: readonly { userId: string; totals: HandoverTotals }[] },
): Promise<void> {
  const now = deps.clock.now();
  const telegram = !!deps.telegram && (await telegramFeatureOn(tx));
  const orgName = await contextOrgName(tx);
  for (const { userId, totals } of o.to) {
    const text = await botText(
      deps,
      'tgHandover',
      { сотрудник: o.from, дела: handoverTotalsText(totals) },
      tx,
    );
    const eventKey = `handover:${o.fromId}:${now.getTime()}`;
    await putBell(tx, [{ userId, kind: 'other', event: 'handover', text, eventKey }], now);
    const chat = telegram ? await telegramChat(tx, userId) : null;
    if (!chat) continue;
    await enqueueTelegram(
      tx,
      [
        {
          userId,
          chatId: chat.chatId,
          kind: 'handover',
          text: withOrganization(text, orgName, chat.shared),
          dedupeKey: `${eventKey}:${userId}`,
        },
      ],
      now,
    );
  }
}
