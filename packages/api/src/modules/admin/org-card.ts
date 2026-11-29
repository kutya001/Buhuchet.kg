import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  ADMIN_CARD_ROWS,
  adminGetOrganization,
  adminOrgCard,
  adminOrgIdBySlug,
  getOrgProfile,
  logOrgCardView,
  withOrgContext,
  withUserContext,
} from '@buhuchet/db';
import { RecordNotFoundError } from '@buhuchet/domain';
import { AdminOrgCard, AdminOrgLookup, ApiError, OrgLogoLink, Uuid } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiError } from '../../errors';
import { requirePlatformAdmin } from '../../middleware/access';
import { translateOf } from '../contractors/common';
import { logoLink } from '../org/logo-link';
import { guardCardRead } from './card-guard';
import { adminOrganizationBody } from './organizations';

// Карточка организации в Админке (ТЗ «Админка» → «Карточка организации», решение заказчика
// 09.11.2026; прототип admin/admin-cards.js, orgCard). Только администратор платформы и только
// просмотр: данные организации читаются в её контексте от имени администратора.

const error = { 'application/json': { schema: ApiError } };
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы', content: error },
} as const;
const notFound = { 404: { description: 'Такой организации нет', content: error } } as const;

const iso = (d: Date) => d.toISOString();

type CardHistory = AdminOrgCard['history'];

/**
 * «Организация создана вместе с владельцем» есть в истории всегда (прототип ocHist: запись из
 * «Создано»): у организаций без неё строка собирается из «Кто и когда создал». Если история обрезана
 * пределом карточки (открытия карточки считаются отдельно), старейшая запись в ответ не попала —
 * строку не добавляем.
 */
function withCreation(history: CardHistory, audit: AdminOrgCard['org']['audit']): CardHistory {
  if (history.filter((h) => h.action !== 'card_view').length >= ADMIN_CARD_ROWS) return history;
  if (history.some((h) => h.entity === 'organization' && h.action === 'create')) return history;
  return [
    ...history,
    {
      id: 'organization-created',
      at: audit.createdAt,
      actor: audit.createdBy,
      actorAdmin: false,
      entity: 'organization',
      action: 'create',
      subject: null,
      changes: [],
      reason: null,
    },
  ];
}

export const orgCardRoute = createRoute({
  method: 'get',
  path: '/admin/organizations/{id}/card',
  tags: ['admin'],
  summary: 'Карточка организации: вся информация по одной организации-клиенту',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: z.object({ id: Uuid }),
    // Перечитывание открытой карточки (после действия, при возврате на вкладку) — не новое открытие.
    query: z.object({ refresh: z.enum(['1']).optional() }),
  },
  responses: {
    200: {
      description:
        'Карточка: основное, сводка, отчёты по месяцам и числа плиток, деньги, настройки, файлы, история (списки сотрудников, контрагентов и отчётов — своими методами). Открытие пишется в историю организации',
      content: { 'application/json': { schema: AdminOrgCard } },
    },
    400: { description: 'Неверный параметр', content: error },
    ...denied,
    ...notFound,
    429: { description: 'Слишком много открытий карточек за час', content: error },
  },
});

/**
 * Карточка организации (прототип orgCard): только просмотр. Каждое открытие пишется в историю этой
 * организации и видно на вкладке «История».
 */
export function orgCardHandler(deps: ApiDeps): RouteHandler<typeof orgCardRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const refresh = c.req.valid('query').refresh === '1';
    // Чтение карточки пишет в историю: только запрос своего сайта и предел частоты открытий.
    await guardCardRead(deps, c, refresh);
    const adminId = c.get('session')!.userId;
    // «Сегодня» — по часам сайта, как у списков карточки: число плитки = строк в списке под ней.
    const now = deps.clock.now();
    const found = await withUserContext(deps.db, adminId, (tx) => adminGetOrganization(tx, id));
    if (!found) throw new RecordNotFoundError('organization', id);
    const t = await translateOf(deps);
    const card = await withOrgContext(deps.db, { orgId: id, userId: adminId }, async (tx) => {
      await logOrgCardView(tx, id, refresh);
      const read = await adminOrgCard(tx, { orgId: id, now, t });
      // Организации уже нет — запись об открытии откатывается вместе с транзакцией.
      if (!read) throw new RecordNotFoundError('organization', id);
      return read;
    });
    const org = adminOrganizationBody(card.org);
    const body: AdminOrgCard = {
      org,
      profile: card.profile,
      owner: card.owner,
      lead: card.lead ? { ...card.lead, at: iso(card.lead.at) } : null,
      leadFiles: card.leadFiles.map((f) => ({ ...f, at: iso(f.at) })),
      summary: card.summary,
      reports: card.reports,
      money: card.money,
      settings: card.settings,
      files: {
        byKind: card.files.byKind,
        recent: card.files.recent.map((f) => ({ ...f, at: iso(f.at) })),
      },
      history: withCreation(
        card.history.map((h) => ({ ...h, at: iso(h.at) })),
        org.audit,
      ),
      blocks: card.blocks.map((h) => ({ ...h, at: iso(h.at) })),
    };
    return c.json(body, 200);
  };
}

export const orgLogoRoute = createRoute({
  method: 'get',
  path: '/admin/organizations/{id}/logo',
  tags: ['admin'],
  summary: 'Ссылка на логотип организации на 15 минут — для карточки организации',
  middleware: [requirePlatformAdmin] as const,
  request: { params: z.object({ id: Uuid }) },
  responses: {
    200: {
      description: 'Подписанная ссылка на картинку в хранилище',
      content: { 'application/json': { schema: OrgLogoLink } },
    },
    400: { description: 'Неверный номер организации', content: error },
    ...denied,
    404: { description: 'Такой организации нет или у неё нет логотипа', content: error },
  },
});

/**
 * Логотип в карточке организации Админки (доработки 29.11.2026, «Основное», п. 4; прототип v176): только
 * администратору платформы, ссылка — на 15 минут и только на файл из папки логотипов этой организации
 * (`logoLink` → `ownLogoKey`). Сама карточка ссылок на файлы не отдаёт (docs/deviations.md п. О-66),
 * поэтому ссылка — отдельным методом; чтение не пишется в историю.
 */
export function orgLogoHandler(deps: ApiDeps): RouteHandler<typeof orgLogoRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const adminId = c.get('session')!.userId;
    const found = await withUserContext(deps.db, adminId, (tx) => adminGetOrganization(tx, id));
    if (!found) throw new RecordNotFoundError('organization', id);
    const profile = await withOrgContext(deps.db, { orgId: id, userId: adminId }, (tx) =>
      getOrgProfile(tx, id),
    );
    // Ссылка подписывается после транзакции: внешний вызов хранилища — вне неё (п. О-48).
    const link = profile && (await logoLink(deps, id, profile.logoKey));
    if (!link) return c.json(apiError('not_found', 'Логотипа нет'), 404);
    return c.json(link, 200);
  };
}

export const orgLookupRoute = createRoute({
  method: 'get',
  path: '/admin/organizations/lookup',
  tags: ['admin'],
  summary: 'Организация по адресу страницы — для ссылки на карточку #orgs/<адрес>',
  middleware: [requirePlatformAdmin] as const,
  request: { query: z.object({ slug: z.string().trim().toLowerCase().min(1).max(64) }) },
  responses: {
    200: {
      description: 'Номер организации',
      content: { 'application/json': { schema: AdminOrgLookup } },
    },
    400: { description: 'Адрес не задан или слишком длинный', content: error },
    ...denied,
    ...notFound,
  },
});

export function orgLookupHandler(deps: ApiDeps): RouteHandler<typeof orgLookupRoute, AppEnv> {
  return async (c) => {
    const { slug } = c.req.valid('query');
    const adminId = c.get('session')!.userId;
    const id = await withUserContext(deps.db, adminId, (tx) => adminOrgIdBySlug(tx, slug));
    if (!id) throw new RecordNotFoundError('organization', slug);
    return c.json({ id }, 200);
  };
}
