import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  getOrgProfile,
  schema,
  siteHeldSlugs,
  uniqueViolation,
  updateWithHistory,
  withOrgContext,
  type OrgContext,
  type OrgProfileRecord,
} from '@buhuchet/db';
import {
  isValidOrgEmail,
  ORG_PROFILE_MESSAGES,
  RecordNotFoundError,
  SLUG_HELD_MAX,
  SLUG_MESSAGES,
  slugProblem,
} from '@buhuchet/domain';
import { ApiError, OrgProfile, UpdateOrgProfileRequest } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiError, apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requireEmployee, requirePermission } from '../../middleware/access';
import { siteSlugChanged, siteToday } from '../site/common';
import { checkPhone } from '../staff/create';
import { logoLink } from './logo-link';

const { organizations } = schema;

export const error = { 'application/json': { schema: ApiError } };

/** «Основное» для ответа API: ключ хранилища отдельным полем не отдаётся, только внутри временной ссылки. */
export async function orgProfileBody(deps: ApiDeps, p: OrgProfileRecord): Promise<OrgProfile> {
  return {
    id: p.id,
    name: p.name,
    inn: p.inn,
    legalForm: p.legalForm,
    okpo: p.okpo,
    address: p.address,
    phone: p.phone,
    head: p.head,
    email: p.email,
    slug: p.slug,
    logo: await logoLink(deps, p.id, p.logoKey),
    audit: {
      createdAt: p.audit.createdAt.toISOString(),
      createdBy: p.audit.createdBy,
      updatedAt: p.audit.updatedAt.toISOString(),
      updatedBy: p.audit.updatedBy,
    },
    version: p.version,
  };
}

export const getOrgProfileRoute = createRoute({
  method: 'get',
  path: '/org',
  tags: ['org'],
  summary: '«Моя организация» → «Основное»',
  middleware: [requireEmployee] as const,
  responses: {
    200: { description: 'Основное', content: { 'application/json': { schema: OrgProfile } } },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
  },
});

/**
 * «Основное» видят все сотрудники организации; кто без права «Настройки и учётная политика», видит его
 * только для просмотра (прототип: «Редактировать может только владелец организации…»).
 */
export function getOrgProfileHandler(
  deps: ApiDeps,
): RouteHandler<typeof getOrgProfileRoute, AppEnv> {
  return async (c) => {
    const ctx = orgContextOf(c);
    const profile = await withOrgContext(deps.db, ctx, (tx) => getOrgProfile(tx, ctx.orgId));
    if (!profile) throw new RecordNotFoundError('organization', ctx.orgId);
    return c.json(await orgProfileBody(deps, profile), 200);
  };
}

export const updateOrgProfileRoute = createRoute({
  method: 'patch',
  path: '/org',
  tags: ['org'],
  summary: 'Сохранить «Основное»: название, ОКПО, адрес, телефон, руководитель, адрес страницы',
  middleware: [requirePermission('org')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: UpdateOrgProfileRequest } } },
  },
  responses: {
    200: {
      description: '«Основное» после правки',
      content: { 'application/json': { schema: OrgProfile } },
    },
    400: {
      description:
        'Нет названия, ОКПО не из 8 цифр, неверный телефон, адрес страницы не по формату, ' +
        'занят программой или другой организацией; ИНН и форму меняет только администратор платформы',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Настройки и учётная политика»', content: error },
    ...versionedSaveResponses,
  },
});

/** Пустая строка в необязательном поле — очистить его. */
const optional = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() || null;

/** ОКПО — 8 цифр (прототип v114 og-save: «Код ОКПО — 8 цифр»). */
const OKPO_PATTERN = /^[0-9]{8}$/;

/** Адрес страницы, который сейчас стоит у организации. */
async function currentSlug(deps: ApiDeps, ctx: OrgContext): Promise<string | null> {
  const profile = await withOrgContext(deps.db, ctx, (tx) => getOrgProfile(tx, ctx.orgId));
  return profile?.slug ?? null;
}

/**
 * «Основное» (прототип modules/org.js, og-save): проверки и тексты прототипа — «Введите название»,
 * «Код ОКПО — 8 цифр», адрес страницы (формат, занятые слова программы — v58, занят другой
 * организацией). ИНН и форму здесь не меняют: только администратор платформы (доработки 14.11.2026,
 * блок 1, пункт 4; прототип v114 — поля только для чтения с подсказкой), поля `inn` в запросе нет.
 * Смена адреса страницы видна в истории полем `slug` «было → стало»: ссылки, отправленные
 * контрагентам, перестают открываться (интерфейс спрашивает подтверждение до сохранения).
 */
export function updateOrgProfileHandler(
  deps: ApiDeps,
): RouteHandler<typeof updateOrgProfileRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    if (body.name !== undefined && !body.name) {
      return c.json(apiError('name_required', ORG_PROFILE_MESSAGES.name_required), 400);
    }
    const okpo = optional(body.okpo);
    if (okpo && !OKPO_PATTERN.test(okpo)) {
      return c.json(apiError('okpo_invalid', ORG_PROFILE_MESSAGES.okpo_invalid), 400);
    }
    const email = optional(body.email);
    if (email && !isValidOrgEmail(email)) {
      return c.json(apiError('email_invalid', ORG_PROFILE_MESSAGES.email_invalid), 400);
    }
    const ctx = orgContextOf(c);
    let slug = body.slug === undefined ? null : slugProblem(body.slug);
    // Занятое слово, которое уже стоит у организации, сохраняется как было (сайт П1).
    if (slug === 'slug_reserved' && body.slug === (await currentSlug(deps, ctx))) slug = null;
    if (slug) return c.json(apiError(slug, SLUG_MESSAGES[slug]), 400);
    try {
      const profile = await withOrgContext(deps.db, ctx, async (tx) => {
        const phone = body.phone === undefined ? undefined : await checkPhone(tx, body.phone);
        const before = body.slug === undefined ? null : await getOrgProfile(tx, ctx.orgId);
        if (before && body.slug !== undefined && body.slug !== before.slug) {
          // Прежний адрес держится за организацией 90 дней: занять впрок сколько угодно адресов нельзя.
          // ОТКЛОНЕНИЕ: docs/deviations.md#О-223
          const held = await siteHeldSlugs(tx, siteToday(deps));
          if (held.length >= SLUG_HELD_MAX && !held.includes(body.slug)) {
            apiFail(400, 'slug_many', SLUG_MESSAGES.slug_many);
          }
        }
        await updateWithHistory(tx, {
          table: organizations,
          entity: 'organization',
          id: ctx.orgId,
          version: body.version,
          patch: {
            name: body.name,
            okpo,
            address: optional(body.address),
            phone,
            head: optional(body.head),
            email,
            slug: body.slug,
          },
        });
        if (before && body.slug !== undefined) {
          const move = { orgId: ctx.orgId, from: before.slug, to: body.slug };
          await siteSlugChanged(tx, { ...move, today: siteToday(deps) });
        }
        return (await getOrgProfile(tx, ctx.orgId))!;
      });
      return c.json(await orgProfileBody(deps, profile), 200);
    } catch (err) {
      const constraint = uniqueViolation(err);
      if (constraint === 'organizations_slug_unique') {
        return c.json(apiError('slug_taken', SLUG_MESSAGES.slug_taken), 400);
      }
      throw err;
    }
  };
}
