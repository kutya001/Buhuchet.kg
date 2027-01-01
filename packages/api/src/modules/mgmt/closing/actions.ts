import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  acceptClosingTotals,
  closeClosing,
  createClosing,
  deleteClosing,
  getClosing,
  movableTasks,
  moveClosingTasks,
  notifyTarget,
  productionCalendarEntries,
  reopenMonth,
  setClosingSection,
  type Tx,
} from '@buhuchet/db';
import {
  closingMoveDates,
  formatDateRu,
  formatText,
  nextWorkingDay,
  productionCalendar,
  type YearMonth,
} from '@buhuchet/domain';
import {
  ClosingAccessRequest,
  ClosingCreated,
  ClosingIdParam,
  ClosingMoved,
  ClosingMoveForm,
  ClosingMoveRequest,
  ClosingReopenRequest,
  ClosingVersionRequest,
  OkResponse,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { requireEmployee, requirePermission } from '../../../middleware/access';
import { serverTexts } from '../../l10n/texts';
import { putBell, type BellPut } from '../../telegram/bell';
import {
  badRequest,
  body,
  CLOSE,
  conflict,
  inClosing,
  json,
  notFound,
  OWNER,
  requireOwner,
  unauthorized,
} from './common';
import { moveReason } from './document';

/*
 * Действия документа закрытия (прототип v229 `mcNew`, `mcCloseAsk`, `mcOpenDlg`, `mcAccSet`, `mcAccept`, `mcMoveDlg`;
 * правила Н2–Н4, Н8, О1–О4). Закрыть, создать, удалить черновик и перенести задачи — `maClose`; открыть месяц или
 * раздел, закрыть раздел и принять новые итоги — только владелец.
 */

const ok = { description: 'Сделано; запись — в «Истории документа»', content: json(OkResponse) };

export const createClosingRoute = createRoute({
  method: 'post',
  path: '/mgmt/closings',
  tags: ['mgmt'],
  summary: 'Документ за самый ранний незакрытый месяц',
  middleware: [requirePermission('maClose')] as const,
  responses: {
    200: { description: 'Такой документ уже есть', content: json(ClosingCreated) },
    201: { description: 'Документ создан', content: json(ClosingCreated) },
    401: unauthorized,
    403: CLOSE,
  },
});
export function createClosingHandler(
  deps: ApiDeps,
): RouteHandler<typeof createClosingRoute, AppEnv> {
  return async (c) => {
    const out = await inClosing(deps, c, ({ tx, ctx }) => createClosing(tx, ctx.today));
    return c.json(out, out.created ? 201 : 200);
  };
}

export const closeClosingRoute = createRoute({
  method: 'post',
  path: '/mgmt/closings/{id}/close',
  tags: ['mgmt'],
  summary: '«Закрыть месяц»',
  middleware: [requirePermission('maClose')] as const,
  request: { params: ClosingIdParam, body: body(ClosingVersionRequest) },
  responses: {
    200: ok,
    400: badRequest,
    401: unauthorized,
    403: CLOSE,
    404: notFound,
    409: conflict,
  },
});
export function closeClosingHandler(deps: ApiDeps): RouteHandler<typeof closeClosingRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    await inClosing(deps, c, ({ tx, ctx }) => closeClosing(tx, id, version, ctx));
    return c.json({ ok: true as const }, 200);
  };
}

export const reopenClosingRoute = createRoute({
  method: 'post',
  path: '/mgmt/closings/{id}/reopen',
  tags: ['mgmt'],
  summary: '«Открыть месяц заново»',
  middleware: [requireEmployee] as const,
  request: { params: ClosingIdParam, body: body(ClosingReopenRequest) },
  responses: {
    200: ok,
    400: badRequest,
    401: unauthorized,
    403: OWNER,
    404: notFound,
    409: conflict,
  },
});
export function reopenClosingHandler(
  deps: ApiDeps,
): RouteHandler<typeof reopenClosingRoute, AppEnv> {
  return async (c) => {
    requireOwner(c);
    const { id } = c.req.valid('param');
    const { version, reason } = c.req.valid('json');
    await inClosing(deps, c, ({ tx }) => reopenMonth(tx, id, version, reason));
    return c.json({ ok: true as const }, 200);
  };
}

export const closingAccessRoute = createRoute({
  method: 'put',
  path: '/mgmt/closings/{id}/access',
  tags: ['mgmt'],
  summary: 'Открыть или закрыть доступ к разделу закрытого месяца',
  middleware: [requireEmployee] as const,
  request: { params: ClosingIdParam, body: body(ClosingAccessRequest) },
  responses: {
    200: ok,
    400: badRequest,
    401: unauthorized,
    403: OWNER,
    404: notFound,
    409: conflict,
  },
});
export function closingAccessHandler(
  deps: ApiDeps,
): RouteHandler<typeof closingAccessRoute, AppEnv> {
  return async (c) => {
    requireOwner(c);
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    await inClosing(deps, c, ({ tx, ctx }) => setClosingSection(tx, id, input, ctx));
    return c.json({ ok: true as const }, 200);
  };
}

export const acceptClosingRoute = createRoute({
  method: 'post',
  path: '/mgmt/closings/{id}/accept',
  tags: ['mgmt'],
  summary: '«Принять новые итоги»',
  middleware: [requireEmployee] as const,
  request: { params: ClosingIdParam, body: body(ClosingVersionRequest) },
  responses: {
    200: ok,
    400: badRequest,
    401: unauthorized,
    403: OWNER,
    404: notFound,
    409: conflict,
  },
});
export function acceptClosingHandler(
  deps: ApiDeps,
): RouteHandler<typeof acceptClosingRoute, AppEnv> {
  return async (c) => {
    requireOwner(c);
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    await inClosing(deps, c, ({ tx, ctx }) => acceptClosingTotals(tx, id, version, ctx));
    return c.json({ ok: true as const }, 200);
  };
}

export const deleteClosingRoute = createRoute({
  method: 'delete',
  path: '/mgmt/closings/{id}',
  tags: ['mgmt'],
  summary: '«Удалить черновик»',
  middleware: [requirePermission('maClose')] as const,
  request: { params: ClosingIdParam, body: body(ClosingVersionRequest) },
  responses: {
    200: { description: 'Черновик удалён', content: json(OkResponse) },
    400: badRequest,
    401: unauthorized,
    403: CLOSE,
    404: notFound,
    409: conflict,
  },
});
export function deleteClosingHandler(
  deps: ApiDeps,
): RouteHandler<typeof deleteClosingRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('json');
    await inClosing(deps, c, ({ tx }) => deleteClosing(tx, id, version));
    return c.json({ ok: true as const }, 200);
  };
}

async function datesOf(tx: Tx, month: YearMonth, today: string) {
  const calendar = productionCalendar(await productionCalendarEntries(tx));
  return closingMoveDates(month, today, (d) => nextWorkingDay(calendar, d));
}

export const closingMoveFormRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/{id}/move',
  tags: ['mgmt'],
  summary: 'Окно «Перенести задачи»',
  middleware: [requirePermission('maClose')] as const,
  request: { params: ClosingIdParam },
  responses: {
    200: {
      description: 'Незаконченные задачи и самый ранний новый срок',
      content: json(ClosingMoveForm),
    },
    401: unauthorized,
    403: CLOSE,
    404: notFound,
  },
});
export function closingMoveFormHandler(
  deps: ApiDeps,
): RouteHandler<typeof closingMoveFormRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const out = await inClosing(deps, c, async ({ tx, ctx, features }) => {
      const { month } = await getClosing(tx, id);
      const list = features.tasks ? await movableTasks(tx, month) : [];
      return {
        month,
        ...(await datesOf(tx, month, ctx.today)),
        tasks: list.map((t) => ({
          id: t.id,
          title: t.title,
          executor: t.executor,
          dueDate: t.dueDate,
          pending: t.status === 'on_confirm',
        })),
      };
    });
    c.header('Cache-Control', 'no-store');
    return c.json(out, 200);
  };
}

export const closingMoveRoute = createRoute({
  method: 'post',
  path: '/mgmt/closings/{id}/move',
  tags: ['mgmt'],
  summary: '«Перенести» отмеченные задачи',
  middleware: [requirePermission('maClose')] as const,
  request: { params: ClosingIdParam, body: body(ClosingMoveRequest) },
  responses: {
    200: {
      description:
        'Новый срок у задач, строка в их истории и в документе, уведомление исполнителям',
      content: json(ClosingMoved),
    },
    400: badRequest,
    401: unauthorized,
    403: CLOSE,
    404: notFound,
    409: conflict,
  },
});
export function closingMoveHandler(deps: ApiDeps): RouteHandler<typeof closingMoveRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { ids, to } = c.req.valid('json');
    const t = await serverTexts(deps);
    const moved = await inClosing(deps, c, async ({ tx, ctx }) => {
      const { month } = await getClosing(tx, id);
      const { min } = await datesOf(tx, month, ctx.today);
      const r = await moveClosingTasks(tx, id, { ids, to, min, reason: moveReason(t, month) });
      const bells: BellPut[] = [];
      const users = new Map<string, string | null>();
      for (const x of r.moved) {
        if (!users.has(x.executorId))
          users.set(x.executorId, (await notifyTarget(tx, x.executorId))?.userId ?? null);
        const userId = users.get(x.executorId);
        if (!userId) continue;
        bells.push({
          userId,
          kind: 'tasks',
          event: 'task_move',
          target: { kind: 'task', id: x.id },
          contractorId: x.contractorId,
          text: formatText(t('mac.move.bell'), {
            title: x.title,
            date: formatDateRu(x.dueDate),
          }),
          eventKey: `task_move:${x.id}:${x.dueDate}`,
        });
      }
      await putBell(tx, bells, deps.clock.now());
      return r.moved.length;
    });
    return c.json({ moved }, 200);
  };
}
