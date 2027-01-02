import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  closePastReports,
  orgMenuSettings,
  pastReports,
  undoPastReports,
  withOrgContext,
  type PastReportsContext,
  type Tx,
} from '@buhuchet/db';
import { formatText, periodLabel, REPORT_MESSAGES, type Translate } from '@buhuchet/domain';
import { PastReports, PastReportsRequest, ReportBulkResult } from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { subjectOf, todayOf } from '../contractors/common';
import { serverTexts } from '../l10n/texts';
import { error, reportScopeOf } from './common';

/*
 * «Закрыть прошлые отчёты» (версия 229, Р1–Р5; прототип modules/report-past.js): только владелец
 * организации — ни право, ни роль доступа не дают; ИИ и боту действие недоступно. Отчёты — только своей
 * организации (RLS), что закрыть и не закрыт ли месяц в «Учёте», решается заново под блокировкой.
 */

const responses = {
  400: { description: 'Нет причины или отчётов', content: error },
  401: { description: 'Нет входа', content: error },
  403: { description: 'Закрыть прошлые отчёты может только владелец', content: error },
};
const result = { 'application/json': { schema: ReportBulkResult } };
const request = {
  body: { required: true, content: { 'application/json': { schema: PastReportsRequest } } },
};

/** До чтения данных: не владелец — 403. */
function requireOwner(c: Context<AppEnv>): void {
  if (!subjectOf(c).isOwner) apiFail(403, 'past_owner_only', REPORT_MESSAGES.past_owner_only);
}

async function run<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  act: (tx: Tx, ctx: PastReportsContext) => Promise<T>,
): Promise<T> {
  requireOwner(c);
  return withOrgContext(deps.db, orgContextOf(c), async (tx) => {
    const { features, inWork } = await orgMenuSettings(tx, orgContextOf(c).orgId, { lock: true });
    return act(tx, {
      today: todayOf(deps),
      taxpay: features.taxpay,
      inWork,
      scope: reportScopeOf(subjectOf(c)),
    });
  });
}

export const pastReportsRoute = createRoute({
  method: 'get',
  path: '/reports/past',
  tags: ['reports'],
  summary: '«Закрыть прошлые отчёты»: что закрыть и что отменить',
  middleware: [requirePermission('repView')] as const,
  responses: {
    ...responses,
    200: {
      description:
        'Просроченные отчёты организации и закрытые владельцем; отчёты месяца, закрытого в «Учёте», — только числом',
      content: { 'application/json': { schema: PastReports } },
    },
  },
});

export function pastReportsHandler(deps: ApiDeps): RouteHandler<typeof pastReportsRoute, AppEnv> {
  return async (c) => {
    requireOwner(c);
    const texts = await serverTexts(deps);
    const t: Translate = (key, params) => formatText(texts(key), params);
    const { close, undo, ...counts } = await run(deps, c, (tx, ctx) => pastReports(tx, ctx));
    const row = ({ periodStart, termDays, eventDate, ...r }: (typeof close)[number]) => ({
      ...r,
      period: periodLabel(
        { period: r.period, start: periodStart, event: eventDate, days: termDays },
        t,
      ),
      closedAt: r.closedAt?.toISOString() ?? null,
    });
    return c.json({ close: close.map(row), undo: undo.map(row), ...counts }, 200);
  };
}

export const closePastReportsRoute = createRoute({
  method: 'post',
  path: '/reports/past/close',
  tags: ['reports'],
  summary: 'Закрыть выбранные прошлые отчёты: «Сдан» и «Оплачено» без суммы и операции',
  middleware: [requirePermission('repView')] as const,
  request,
  responses: {
    ...responses,
    200: {
      description:
        'Сколько закрыто и сколько пропущено (изменены другим пользователем, закрывать нечего, месяц закрыт в «Учёте»)',
      content: result,
    },
  },
});

export function closePastReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof closePastReportsRoute, AppEnv> {
  return async (c) => {
    const { items, reason } = c.req.valid('json');
    return c.json(await run(deps, c, (tx, ctx) => closePastReports(tx, items, reason, ctx)), 200);
  };
}

export const undoPastReportsRoute = createRoute({
  method: 'post',
  path: '/reports/past/undo',
  tags: ['reports'],
  summary: '«Отменить закрытие»: вернуть прежние статусы сдачи и оплаты',
  middleware: [requirePermission('repView')] as const,
  request,
  responses: {
    ...responses,
    200: {
      description:
        'Сколько возвращено и сколько пропущено (изменены другим пользователем, не закрыты, месяц закрыт в «Учёте»)',
      content: result,
    },
  },
});

export function undoPastReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof undoPastReportsRoute, AppEnv> {
  return async (c) => {
    const { items, reason } = c.req.valid('json');
    return c.json(await run(deps, c, (tx, ctx) => undoPastReports(tx, items, reason, ctx)), 200);
  };
}
