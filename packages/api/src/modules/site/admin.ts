import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  adminSiteComplaintDone,
  adminSiteComplaints,
  adminSites,
  adminSiteSetOff,
  adminSiteTemplateSave,
  bellOwnerUsers,
  enqueueTelegram,
  getOrgProfile,
  messageTemplates,
  siteTemplateList,
  telegramChatsOf,
  withOrgContext,
  withUserContext,
  writeHistory,
} from '@buhuchet/db';
import { botPlainText, botTemplate, fillTemplate, type BotMessage } from '@buhuchet/domain';
import {
  AdminSiteComplaintDoneBody,
  AdminSiteOffBody,
  AdminSites,
  AdminSiteTemplateBody,
  SiteSaved,
  Uuid,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { requirePlatformAdmin } from '../../middleware/access';
import { putBell } from '../telegram/bell';
import { botSiteUrl } from '../telegram/staff-view';
import { error, siteFail, siteToday } from './common';

/*
 * Админка → «Организации» → «Сайты организаций» (доработки 20.12.2026, сайт П5, П7; прототип v212
 * admin/site-admin.js): сайты с состоянием и числами за 30 дней, «Снять с публикации» с причиной и
 * «Разрешить публикацию» (владельцам — Telegram и колокольчик), жалобы посетителей, шаблоны сайтов.
 * Текстов обращений администратор не видит — только число.
 */

const auth = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы', content: error },
};
const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { 'application/json': { schema } },
});
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const adminSitesRoute = createRoute({
  method: 'get',
  path: '/admin/sites',
  tags: ['site'],
  summary: '«Сайты организаций»: сайты, жалобы и шаблоны',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Вкладка целиком',
      content: { 'application/json': { schema: AdminSites } },
    },
    ...auth,
  },
});

export function adminSitesHandler(deps: ApiDeps): RouteHandler<typeof adminSitesRoute, AppEnv> {
  return async (c) => {
    const body = await withUserContext(deps.db, c.get('session')!.userId, async (tx) => {
      const [sites, complaints, templates] = await Promise.all([
        adminSites(tx, siteToday(deps)),
        adminSiteComplaints(tx),
        siteTemplateList(tx, { all: true }),
      ]);
      return {
        sites: sites.map((s) => ({
          ...s,
          publishedAt: iso(s.publishedAt),
          offAt: iso(s.offAt),
          reviewAt: iso(s.reviewAt),
        })),
        complaints: complaints.map((x) => ({
          ...x,
          createdAt: x.createdAt.toISOString(),
          handledAt: iso(x.handledAt),
        })),
        templates,
      };
    });
    return c.json(body, 200);
  };
}

export const adminSiteOffRoute = createRoute({
  method: 'post',
  path: '/admin/sites/{orgId}/off',
  tags: ['site'],
  summary: '«Снять с публикации» с причиной или «Разрешить публикацию» (причина null)',
  middleware: [requirePlatformAdmin] as const,
  request: { params: z.object({ orgId: Uuid }), body: json(AdminSiteOffBody) },
  responses: {
    200: {
      description: 'Новая версия сайта',
      content: { 'application/json': { schema: SiteSaved } },
    },
    ...auth,
    404: { description: 'У организации нет сайта', content: error },
  },
});

/**
 * Снять с публикации и разрешить (прототип `siteOffDlg`, `siteOnAct`): сайт сразу «Страница не найдена» /
 * снова виден; запись в историю организации от имени администратора; владельцам — Telegram (`tgSiteOff`,
 * `tgSiteOn`, кнопка «Открыть» — вкладка «Сайт») и строка колокольчика. Работает в контексте той
 * организации (как «ИНН и форма» в карточке заявки): строки владельцам кладутся по её правилам.
 */
export function adminSiteOffHandler(deps: ApiDeps): RouteHandler<typeof adminSiteOffRoute, AppEnv> {
  return async (c) => {
    const { orgId } = c.req.valid('param');
    const { reason } = c.req.valid('json');
    const templates = await messageTemplates(deps.db);
    const now = deps.clock.now();
    const ctx = { orgId, userId: c.get('session')!.userId };
    const version = await withOrgContext(deps.db, ctx, async (tx) => {
      const version = await adminSiteSetOff(tx, orgId, reason);
      if (version === null) siteFail(404, 'site_none');
      await writeHistory(tx, {
        entity: 'organization',
        entityId: orgId,
        action: reason ? 'site_off' : 'site_on',
        reason,
      });
      const profile = await getOrgProfile(tx, orgId);
      const text = reason
        ? fillTemplate(botTemplate('tgSiteOff', templates.tgSiteOff), { причина: reason })
        : fillTemplate(botTemplate('tgSiteOn', templates.tgSiteOn), {
            адрес: `www.buhuchet.kg/${profile?.slug ?? ''}`,
          });
      const owners = await bellOwnerUsers(tx, orgId, null);
      const url = botSiteUrl(deps, '/app/org/site');
      const message: BotMessage = {
        text,
        ...(url
          ? {
              buttons: [
                [{ text: fillTemplate(botTemplate('tgBtnOpen', templates.tgBtnOpen), {}), url }],
              ],
            }
          : {}),
      };
      const key = `site_${reason ? 'off' : 'on'}:${orgId}:${version}`;
      if (deps.telegram) {
        const chats = await telegramChatsOf(tx, owners);
        await enqueueTelegram(
          tx,
          owners
            .filter((u) => chats.has(u))
            .map((u) => ({
              userId: u,
              chatId: chats.get(u)!,
              kind: 'site' as const,
              text: botPlainText(message),
              dedupeKey: `${key}:${u}`,
              message,
            })),
          now,
        );
      }
      await putBell(
        tx,
        owners.map((u) => ({
          userId: u,
          kind: 'other' as const,
          event: reason ? 'site_off' : 'site_on',
          target: { kind: 'site' as const, id: orgId },
          text,
          eventKey: key,
        })),
        now,
      );
      return version;
    });
    return c.json({ version }, 200);
  };
}

export const adminSiteComplaintRoute = createRoute({
  method: 'post',
  path: '/admin/site-complaints/{id}/done',
  tags: ['site'],
  summary: 'Жалоба разобрана: что сделано',
  middleware: [requirePlatformAdmin] as const,
  request: { params: z.object({ id: Uuid }), body: json(AdminSiteComplaintDoneBody) },
  responses: {
    204: { description: 'Жалоба разобрана' },
    ...auth,
    404: { description: 'Нет такой новой жалобы', content: error },
  },
});

export function adminSiteComplaintHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminSiteComplaintRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { resolution } = c.req.valid('json');
    const org = await withUserContext(deps.db, c.get('session')!.userId, (tx) =>
      adminSiteComplaintDone(tx, id, resolution),
    );
    if (!org) apiFail(404, 'not_found', 'Жалоба уже разобрана или её нет');
    return c.body(null, 204);
  };
}

export const adminSiteTemplateRoute = createRoute({
  method: 'put',
  path: '/admin/site-templates',
  tags: ['site'],
  summary: 'Шаблон сайта: новый (версия null) или правка по версии',
  middleware: [requirePlatformAdmin] as const,
  request: { body: json(AdminSiteTemplateBody) },
  responses: {
    200: {
      description: 'Новая версия шаблона',
      content: { 'application/json': { schema: SiteSaved } },
    },
    ...auth,
    409: { description: 'Код занят или шаблон изменён другим пользователем', content: error },
  },
});

/** Шаблоны сайтов (П5: «новый шаблон добавляется без правки программы»): состав и тема — по схеме снимка. */
export function adminSiteTemplateHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminSiteTemplateRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const blocks = body.blocks.map((b) => (typeof b === 'string' ? b : b.k));
    if (blocks[0] !== 'head' || blocks[blocks.length - 1] !== 'foot') {
      apiFail(400, 'template_blocks', 'Шаблон начинается «Шапкой» и кончается «Подвалом»');
    }
    const version = await withUserContext(deps.db, c.get('session')!.userId, (tx) =>
      adminSiteTemplateSave(tx, { ...body, theme: { ...body.theme, style: body.style } }),
    );
    if (version === null) siteFail(409, 'template_code');
    return c.json({ version }, 200);
  };
}
