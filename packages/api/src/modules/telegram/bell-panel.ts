import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  bellPage,
  bellRead,
  bellReadAll,
  bellSeenAll,
  bellSyncLeads,
  bellSyncNews,
  bellUnseenCounts,
  contractorScope,
  markNewsRead,
  orgMenuSettings,
  type BellSight,
  type Tx,
} from '@buhuchet/db';
import { effectivePermissions, hasPermission, newsModulesOf, scopeOf } from '@buhuchet/domain';
import {
  ApiError,
  BellCount,
  BellDone,
  BellPage,
  BellQuery,
  BellReadParams,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { asSessionUser } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { reportScopeOf } from '../reports/common';
import { cpScopeOf, taskAccessOf } from '../tasks/common';
import { dmBellSync } from '../datamart/check-job';
import { aiAdminBellSync } from '../ai/admin-notify';
import { requestAdminBellSync } from '../requests/common';
import { bellSyncPlatform, subNoticeContext } from './subs';

/*
 * Панель колокольчика — чтение (доработки 16.11.2026, блок 3; поток Т; экран — поток И): строки
 * вошедшего, которые он видит по правам сейчас (`BellSight`), счётчик, «просмотрено», «прочитано».
 * Новости и заявки (режим Админка) кладутся при чтении: так выпущенная новость появляется у каждого, кто
 * её видит, без рассылки по всем пользователям.
 */

const error = { 'application/json': { schema: ApiError } };
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не сотрудник организации и не администратор платформы', content: error },
} as const;

/** Сотрудник организации или администратор платформы (режим Админка); иначе — 403. */
const bellUser = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('access') && !c.get('session')?.isPlatformAdmin) {
    return c.json({ error: { code: 'forbidden', message: 'Нет права' } }, 403);
  }
  return next();
});

/** Что вошедший видит сейчас: права, области, функции учётной политики. */
async function sightOf(c: Context<AppEnv>, tx: Tx): Promise<BellSight> {
  const access = c.get('access');
  const orgId = c.get('session')?.orgId;
  if (!access || !orgId) {
    return {
      permissions: [],
      contractors: undefined,
      reports: undefined,
      tasks: null,
      cpSent: false,
      files: undefined,
      cpFee: false,
      staff: false,
      owner: false,
      // Режим Админка: администратору платформы видны новости всех модулей.
      news: c.get('session')?.isPlatformAdmin ? null : [],
    };
  }
  const s = access.subject;
  const { features } = await orgMenuSettings(tx, orgId);
  // Действующие права (владелец — все, «Видеть плату…» — только вместе с «Просматривать контрагентов»),
  // а не сохранённые в роли; плата за обслуживание — ещё и при её функции.
  const permissions = effectivePermissions(s).filter((p) => p !== 'fee' || features.fee === true);
  return {
    permissions,
    contractors: cpScopeOf(s),
    reports: reportScopeOf(s),
    tasks: features.tasks ? taskAccessOf(s) : null,
    cpSent: features.cppage,
    files: contractorScope(scopeOf(s, 'files') === 'own' ? s.employeeId : null),
    cpFee: features.fee && hasPermission(s, 'fee'),
    staff: hasPermission(s, 'staffView'),
    owner: s.isOwner,
    // Модули новостей — как у ленты «Новостей» (доработки 16.11.2026, блок 4, пункт 3).
    news: newsModulesOf(s, features),
  };
}

/**
 * Тексты строк, которые кладёт чтение: заявка и — администратору платформы — чеки подписок, сверка
 * хранилища (`bellSyncPlatform`) и сломанные шаблоны «Витрины данных» (`dmBellSync`). До транзакции.
 */
async function readTimeTexts(deps: ApiDeps, c: Context<AppEnv>) {
  const t = await serverTexts(deps);
  const platform = c.get('session')?.isPlatformAdmin
    ? await subNoticeContext(deps, deps.config.APP_BASE_URL)
    : null;
  return { t, lead: t('bell.line.lead'), dmBroken: t('bell.line.dm_broken'), platform };
}

/** Новости вошедшего и — администратору платформы — новые заявки, чеки и сверка: до чтения строк. */
async function syncReadTime(
  deps: ApiDeps,
  c: Context<AppEnv>,
  tx: Tx,
  texts: Awaited<ReturnType<typeof readTimeTexts>>,
  s: BellSight,
) {
  const now = deps.clock.now();
  await bellSyncNews(tx, now, s.news);
  const session = c.get('session');
  if (session?.isPlatformAdmin) {
    await bellSyncLeads(tx, texts.lead, now);
    if (texts.platform) await bellSyncPlatform(tx, texts.platform, session.userId);
    // Сломанные шаблоны «Витрины данных» (общий план 20.11, этап 2, П4).
    await dmBellSync(tx, texts.dmBroken, session.userId, now);
    // Запросы пользователей (доработки 28.11.2026, этап 2, П12).
    await requestAdminBellSync(deps, tx, texts.t, session.userId);
    // Подключён ИИ администратора (доработки 25.12.2026, П12).
    if (texts.platform) await aiAdminBellSync(tx, texts.platform.templates, session.userId, now);
  }
}

export const bellPageRoute = createRoute({
  method: 'get',
  path: '/bell',
  tags: ['telegram'],
  middleware: [bellUser] as const,
  summary: 'Колокольчик: строки вошедшего, по 30, от новых к старым',
  request: { query: BellQuery },
  responses: {
    200: {
      description:
        'Только строки, которые вошедший видит по правам сейчас; контрагент — с нынешним именем; open — что открыть по нажатию',
      content: { 'application/json': { schema: BellPage } },
    },
    400: { description: 'Неверная вкладка или номер строки', content: error },
    ...denied,
  },
});

export function bellPageHandler(deps: ApiDeps): RouteHandler<typeof bellPageRoute, AppEnv> {
  return async (c) => {
    const q = c.req.valid('query');
    const texts = await readTimeTexts(deps, c);
    const page = await asSessionUser(deps, c.get('session')!, async (tx) => {
      const s = await sightOf(c, tx);
      await syncReadTime(deps, c, tx, texts, s);
      return bellPage(tx, s, { tab: q.tab, before: q.before ?? null });
    });
    return c.json(
      {
        items: page.items.map((x) => ({
          id: x.id,
          kind: x.kind,
          event: x.event,
          contractor:
            x.contractorId && x.contractorName !== null
              ? { id: x.contractorId, name: x.contractorName }
              : null,
          text: x.text,
          at: x.at.toISOString(),
          read: x.read,
          open: x.targetKind && x.targetId ? { kind: x.targetKind, id: x.targetId } : null,
        })),
        more: page.more,
      },
      200,
    );
  };
}

export const bellCountRoute = createRoute({
  method: 'get',
  path: '/bell/count',
  tags: ['telegram'],
  middleware: [bellUser] as const,
  summary: 'Колокольчик: сколько рабочих уведомлений и новостей вошедший ещё не видел (значок)',
  responses: {
    200: {
      description: 'Непросмотренные: рабочие уведомления (unseen) и новости версий (news)',
      content: { 'application/json': { schema: BellCount } },
    },
    ...denied,
  },
});

export function bellCountHandler(deps: ApiDeps): RouteHandler<typeof bellCountRoute, AppEnv> {
  return async (c) => {
    const texts = await readTimeTexts(deps, c);
    const counts = await asSessionUser(deps, c.get('session')!, async (tx) => {
      const s = await sightOf(c, tx);
      await syncReadTime(deps, c, tx, texts, s);
      return bellUnseenCounts(tx, s);
    });
    return c.json(counts, 200);
  };
}

export const bellSeenRoute = createRoute({
  method: 'post',
  path: '/bell/seen',
  tags: ['telegram'],
  middleware: [bellUser] as const,
  summary:
    'Колокольчик открыт: все строки вошедшего просмотрены (счётчик гаснет на всех устройствах)',
  responses: {
    200: { description: 'Готово', content: { 'application/json': { schema: BellDone } } },
    ...denied,
  },
});

export function bellSeenHandler(deps: ApiDeps): RouteHandler<typeof bellSeenRoute, AppEnv> {
  return async (c) => {
    await asSessionUser(deps, c.get('session')!, (tx) => bellSeenAll(tx, deps.clock.now()));
    return c.json({ ok: true as const }, 200);
  };
}

export const bellReadRoute = createRoute({
  method: 'post',
  path: '/bell/{id}/read',
  tags: ['telegram'],
  middleware: [bellUser] as const,
  summary: 'Строка колокольчика прочитана (новость — и в «Новостях»)',
  request: { params: BellReadParams },
  responses: {
    200: { description: 'Готово', content: { 'application/json': { schema: BellDone } } },
    400: { description: 'Неверный номер строки', content: error },
    404: { description: 'Строки нет или она не вошедшего', content: error },
    ...denied,
  },
});

export function bellReadHandler(deps: ApiDeps): RouteHandler<typeof bellReadRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const found = await asSessionUser(deps, c.get('session')!, async (tx) => {
      const row = await bellRead(tx, id, deps.clock.now());
      if (row?.newsId) await markNewsRead(tx, [row.newsId], (await sightOf(c, tx)).news);
      return row !== null;
    });
    if (!found) apiFail(404, 'not_found', 'Запись не найдена');
    return c.json({ ok: true as const }, 200);
  };
}

export const bellReadAllRoute = createRoute({
  method: 'post',
  path: '/bell/read-all',
  tags: ['telegram'],
  middleware: [bellUser] as const,
  summary: '«Прочитать все»: все строки вошедшего, без вкладки (новости — и в «Новостях»)',
  responses: {
    200: { description: 'Готово', content: { 'application/json': { schema: BellDone } } },
    ...denied,
  },
});

export function bellReadAllHandler(deps: ApiDeps): RouteHandler<typeof bellReadAllRoute, AppEnv> {
  return async (c) => {
    await asSessionUser(deps, c.get('session')!, async (tx) => {
      const ids = await bellReadAll(tx, deps.clock.now());
      if (ids.length) await markNewsRead(tx, ids, (await sightOf(c, tx)).news);
    });
    return c.json({ ok: true as const }, 200);
  };
}
