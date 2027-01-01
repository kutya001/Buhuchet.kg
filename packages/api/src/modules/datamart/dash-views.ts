import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  adminGetOrganization,
  dmAdminDashFacts,
  dmAdminTemplate,
  dmDashboardOf,
  dmOutputTemplate,
  dmTemplateCheckError,
  dmTemplateQuery,
  dropDmDashDraft,
  dropDmDashView,
  publishDmDash,
  saveDmDashDraft,
  saveDmDashView,
  withOrgContext,
  withUserContext,
  writeHistory,
  writePlatformHistory,
  type DmAdminTemplate,
  type DmOutputTemplate,
} from '@buhuchet/db';
import {
  dashProblem,
  dashWithOnly,
  formatText,
  RecordChangedError,
  RecordNotFoundError,
  type Dash,
  type DashCol,
} from '@buhuchet/domain';
import {
  ApiError,
  DmAdminDash,
  DmAdminDashDataInput,
  DmAdminDashDraftInput,
  DmAdminDashPublishInput,
  DmDashData,
  DmDashViewInput,
  DmDashViewParams,
  DmDashViewResult,
  Uuid,
} from '@buhuchet/shared';
import { z } from '@hono/zod-openapi';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission, requirePlatformAdmin } from '../../middleware/access';
import { guardCardRead } from '../admin/card-guard';
import { serverTexts } from '../l10n/texts';
import { dashData } from './dash-data';
import { brokenFail, orgRunFacts, outputFail, todayOf, withRunSlot } from './output';
import { withDmPoolSlot } from './run';

/*
 * Дашборды «Витрины данных», этап 2 (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке,
 * блоки 2 и 3; прототип v207 `ddSaveView`, `ddOut`, `ddDesign`):
 * - своё представление сотрудника: «Готово» в режиме «Изменить» сохраняет, «Сбросить к виду по умолчанию»
 *   убирает; вид совпал с видом по умолчанию — своего не создаётся. Видит и меняет только сам сотрудник
 *   (RLS `dm_dash_views_own`), шаблон должен быть виден ему, как в «Выводе»;
 * - Админка → шаблон → «Дашборд»: черновик рядом с опубликованной версией, «Опубликовать» — новая версия,
 *   всё — в историю платформы; данные для конструктора и «Вывода» Админки — шаблон Админки по всем
 *   организациям или «глазами организации» (открытие — в её историю, как у «Вывода»).
 * Дашборд с браузера проверяется схемой `DashBody` и `dashProblem` (поля — только столбцы шаблона).
 */

const error = { 'application/json': { schema: ApiError } };
const json = <T>(schema: T) => ({ 'application/json': { schema } });

const TemplateId = z.object({ id: Uuid });

/** Столбцы шаблона, из которых строится дашборд (без «Контрагента», как в «Выводе»). */
export const dashCols = (tpl: Pick<DmOutputTemplate, 'columns'>): DashCol[] =>
  tpl.columns
    .filter((c) => !c.contractor && c.type !== 'cp')
    .map((c) => ({ code: c.code, name: c.name, type: c.type }));

/** Один и тот же дашборд — независимо от порядка ключей (jsonb в базе ключи переставляет). */
export function dashSame(a: unknown, b: unknown): boolean {
  const canon = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([, x]) => x !== undefined)
          .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
          .map(([k, x]) => [k, canon(x)]),
      );
    }
    return v;
  };
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

export const DASH_VIEW_ROUTES = {
  save: createRoute({
    method: 'put',
    path: '/dm/dash/view',
    tags: ['datamart'],
    summary: 'Своё представление дашборда: сохранить («Готово» в режиме «Изменить»)',
    middleware: [requirePermission('dmView')] as const,
    request: { body: { content: json(DmDashViewInput), required: true } },
    responses: {
      200: {
        description: 'Своё представление; пусто — совпало с видом по умолчанию',
        content: json(DmDashViewResult),
      },
      400: { description: 'Дашборд не по столбцам шаблона (`dm_dash_bad`)', content: error },
      401: { description: 'Нет входа', content: error },
      403: { description: 'Нет права', content: error },
      404: { description: 'Шаблон не виден или без дашборда', content: error },
    },
  }),
  reset: createRoute({
    method: 'delete',
    path: '/dm/dash/view/{code}',
    tags: ['datamart'],
    summary: 'Своё представление дашборда: «Сбросить к виду по умолчанию»',
    middleware: [requirePermission('dmView')] as const,
    request: { params: DmDashViewParams },
    responses: {
      200: { description: 'Своего представления больше нет', content: json(DmDashViewResult) },
      401: { description: 'Нет входа', content: error },
      403: { description: 'Нет права', content: error },
      404: { description: 'Шаблон не виден', content: error },
    },
  }),
} as const;

export const DASH_ADMIN_ROUTES = {
  get: createRoute({
    method: 'get',
    path: '/admin/dm/templates/{id}/dash',
    tags: ['admin'],
    summary: 'Дашборд шаблона: опубликованная версия, черновик, число своих представлений',
    middleware: [requirePlatformAdmin] as const,
    request: { params: TemplateId },
    responses: {
      200: { description: 'Дашборд шаблона', content: json(DmAdminDash) },
      401: { description: 'Нет входа', content: error },
      403: { description: 'Не администратор платформы', content: error },
      404: { description: 'Шаблона нет', content: error },
    },
  }),
  draft: createRoute({
    method: 'put',
    path: '/admin/dm/templates/{id}/dash/draft',
    tags: ['admin'],
    summary: 'Дашборд шаблона: «Сохранить черновик»',
    middleware: [requirePlatformAdmin] as const,
    request: { params: TemplateId, body: { content: json(DmAdminDashDraftInput), required: true } },
    responses: {
      200: { description: 'Дашборд шаблона после сохранения', content: json(DmAdminDash) },
      400: { description: 'Дашборд не по столбцам шаблона (`dm_dash_bad`)', content: error },
      401: { description: 'Нет входа', content: error },
      403: { description: 'Не администратор платформы', content: error },
      404: { description: 'Шаблона нет', content: error },
      409: { description: 'Черновик изменил другой администратор', content: error },
    },
  }),
  drop: createRoute({
    method: 'delete',
    path: '/admin/dm/templates/{id}/dash/draft',
    tags: ['admin'],
    summary: 'Дашборд шаблона: «Отменить черновик»',
    middleware: [requirePlatformAdmin] as const,
    request: { params: TemplateId },
    responses: {
      200: { description: 'Дашборд шаблона без черновика', content: json(DmAdminDash) },
      401: { description: 'Нет входа', content: error },
      403: { description: 'Не администратор платформы', content: error },
      404: { description: 'Шаблона нет', content: error },
    },
  }),
  publish: createRoute({
    method: 'post',
    path: '/admin/dm/templates/{id}/dash/publish',
    tags: ['admin'],
    summary: 'Дашборд шаблона: «Опубликовать» (новая версия, черновик удаляется)',
    middleware: [requirePlatformAdmin] as const,
    request: {
      params: TemplateId,
      body: { content: json(DmAdminDashPublishInput), required: true },
    },
    responses: {
      200: { description: 'Дашборд шаблона после публикации', content: json(DmAdminDash) },
      400: {
        description: 'Пустой дашборд (`dm_dash_empty`) или не по столбцам шаблона (`dm_dash_bad`)',
        content: error,
      },
      401: { description: 'Нет входа', content: error },
      403: { description: 'Не администратор платформы', content: error },
      404: { description: 'Шаблона нет', content: error },
      409: { description: 'Другой администратор опубликовал раньше', content: error },
    },
  }),
  data: createRoute({
    method: 'post',
    path: '/admin/dm/dash/data',
    tags: ['admin'],
    summary: 'Данные для дашборда в Админке (по всем организациям или «глазами организации»)',
    middleware: [requirePlatformAdmin] as const,
    request: { body: { content: json(DmAdminDashDataInput), required: true } },
    responses: {
      200: { description: 'Столбцы и строки части', content: json(DmDashData) },
      400: {
        description: 'Нет организации у шаблона организаций (`dm_org_required`)',
        content: error,
      },
      401: { description: 'Нет входа', content: error },
      403: { description: 'Не администратор платформы', content: error },
      404: { description: 'Шаблона или организации нет', content: error },
      409: { description: 'Шаблон временно не работает; часть устарела', content: error },
      429: { description: 'Предыдущий запрос ещё идёт или запросов слишком много', content: error },
      503: { description: 'Запрос выполнялся слишком долго', content: error },
    },
  }),
} as const;

type V = typeof DASH_VIEW_ROUTES;
type A = typeof DASH_ADMIN_ROUTES;

export function dashViewHandlers(deps: ApiDeps) {
  const texts = () => serverTexts(deps);

  const save: RouteHandler<V['save'], AppEnv> = async (c) => {
    const input = c.req.valid('json');
    const ctx = orgContextOf(c);
    const subject = c.get('access')!.subject;
    const t = await texts();
    const own = await withOrgContext(deps.db, ctx, async (tx) => {
      const facts = await orgRunFacts(tx, ctx.orgId, input.code, subject);
      const dash = facts ? await dmDashboardOf(tx, facts.tpl.id) : null;
      if (!facts || !dash) return apiFail(404, 'dm_dash_none', t('err.dm_dash_none'));
      if (dashProblem(input.body as Dash, dashCols(facts.tpl))) {
        apiFail(400, 'dm_dash_bad', t('err.dm_dash_bad'));
      }
      // Вид совпал с видом по умолчанию — своего представления нет (прототип `ddSaveView`).
      const shown = dashWithOnly(dash.body as Dash, new Set(facts.tpl.columns.map((x) => x.code)));
      if (dashSame(input.body, shown)) {
        await dropDmDashView(tx, facts.tpl.id);
        return null;
      }
      const row = await saveDmDashView(
        tx,
        facts.tpl.id,
        input.body,
        Math.min(input.number, dash.number),
      );
      return { body: row.body, number: row.baseNumber, changedAt: row.changedAt.toISOString() };
    });
    return c.json(DmDashViewResult.parse({ own }), 200);
  };

  const reset: RouteHandler<V['reset'], AppEnv> = async (c) => {
    const { code } = c.req.valid('param');
    const ctx = orgContextOf(c);
    const subject = c.get('access')!.subject;
    const t = await texts();
    await withOrgContext(deps.db, ctx, async (tx) => {
      const facts = await orgRunFacts(tx, ctx.orgId, code, subject);
      if (!facts) return apiFail(404, 'dm_template_not_found', t('err.dm_template_not_found'));
      await dropDmDashView(tx, facts.tpl.id);
    });
    return c.json(DmDashViewResult.parse({ own: null }), 200);
  };

  return { save, reset };
}

export function dashAdminHandlers(deps: ApiDeps) {
  const texts = () => serverTexts(deps);
  const adminOf = (c: { get: (k: 'session') => { userId: string } | undefined }) =>
    c.get('session')!.userId;

  /** Шаблон и его дашборд в контексте администратора (вне организации). */
  const load = (adminId: string, id: string) =>
    withUserContext(deps.db, adminId, async (tx) => {
      const tpl = await dmAdminTemplate(tx, id);
      if (!tpl) throw new RecordNotFoundError('dm_template', id);
      return { tpl, facts: await dmAdminDashFacts(tx, id) };
    });

  const answer = (
    tpl: DmAdminTemplate,
    facts: Awaited<ReturnType<typeof dmAdminDashFacts>>,
  ): DmAdminDash =>
    DmAdminDash.parse({
      templateId: tpl.id,
      name: tpl.name,
      code: tpl.code,
      audience: tpl.audience,
      published: facts.published
        ? {
            body: facts.published.body,
            number: facts.published.number,
            at: facts.published.at.toISOString(),
            by: facts.published.by,
          }
        : null,
      draft: facts.draft
        ? { body: facts.draft.body, at: facts.draft.at.toISOString(), version: facts.draft.version }
        : null,
      views: facts.views,
    });

  const get: RouteHandler<A['get'], AppEnv> = async (c) => {
    const { id } = c.req.valid('param');
    const { tpl, facts } = await load(adminOf(c), id);
    return c.json(answer(tpl, facts), 200);
  };

  const draft: RouteHandler<A['draft'], AppEnv> = async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const t = await texts();
    const out = await withUserContext(deps.db, adminOf(c), async (tx) => {
      const tpl = await dmAdminTemplate(tx, id);
      if (!tpl) throw new RecordNotFoundError('dm_template', id);
      if (dashProblem(input.body as Dash, dashCols(tpl))) {
        apiFail(400, 'dm_dash_bad', t('err.dm_dash_bad'));
      }
      const saved = await saveDmDashDraft(tx, id, input.body, input.version);
      if (!saved) {
        const now = await dmAdminDashFacts(tx, id);
        throw new RecordChangedError('dm_dashboard_draft', id, now.draft?.version ?? 0);
      }
      await writePlatformHistory(tx, {
        entity: 'dm_template',
        entityId: id,
        action: 'dm_dash_draft',
      });
      return answer(tpl, await dmAdminDashFacts(tx, id));
    });
    return c.json(out, 200);
  };

  const drop: RouteHandler<A['drop'], AppEnv> = async (c) => {
    const { id } = c.req.valid('param');
    const out = await withUserContext(deps.db, adminOf(c), async (tx) => {
      const tpl = await dmAdminTemplate(tx, id);
      if (!tpl) throw new RecordNotFoundError('dm_template', id);
      if (await dropDmDashDraft(tx, id)) {
        await writePlatformHistory(tx, {
          entity: 'dm_template',
          entityId: id,
          action: 'dm_dash_drop',
        });
      }
      return answer(tpl, await dmAdminDashFacts(tx, id));
    });
    return c.json(out, 200);
  };

  const publish: RouteHandler<A['publish'], AppEnv> = async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const t = await texts();
    const out = await withUserContext(deps.db, adminOf(c), async (tx) => {
      const tpl = await dmAdminTemplate(tx, id);
      if (!tpl) throw new RecordNotFoundError('dm_template', id);
      const problem = dashProblem(input.body as Dash, dashCols(tpl), true);
      if (problem === 'empty') apiFail(400, 'dm_dash_empty', t('err.dm_dash_empty'));
      if (problem) apiFail(400, 'dm_dash_bad', t('err.dm_dash_bad'));
      const number = await publishDmDash(tx, id, input.body, input.number);
      if (number === null) {
        const now = await dmAdminDashFacts(tx, id);
        throw new RecordChangedError('dm_dashboard', id, now.published?.number ?? 0);
      }
      // «Дашборд опубликован: версия N» — в историю шаблона (прототип `dmHist`).
      await writePlatformHistory(tx, {
        entity: 'dm_template',
        entityId: id,
        action: 'dm_dash_publish',
        changes: [{ field: 'dashNumber', from: input.number || null, to: number }],
      });
      return answer(tpl, await dmAdminDashFacts(tx, id));
    });
    return c.json(out, 200);
  };

  /**
   * Данные для дашборда в Админке: шаблон Админки — по всем организациям (общая память без организации),
   * шаблон организаций — «глазами организации» `orgId` (её история — при первой части, как открытие во
   * «Выводе»). Место пула сайта и очередь администратора — как у «Показать».
   */
  const data: RouteHandler<A['data'], AppEnv> = async (c) => {
    const input = c.req.valid('json');
    const adminId = adminOf(c);
    const t = await texts();
    const found = await withUserContext(deps.db, adminId, async (tx) => {
      const tpl = await dmOutputTemplate(tx, input.code);
      if (!tpl) return null;
      const [query, checkError, dash, facts, org] = await Promise.all([
        tpl.state === 'published' ? dmTemplateQuery(tx, tpl.id) : null,
        tpl.state === 'broken' ? dmTemplateCheckError(tx, tpl.id) : null,
        dmDashboardOf(tx, tpl.id),
        dmAdminDashFacts(tx, tpl.id),
        tpl.audience === 'org' && input.orgId ? adminGetOrganization(tx, input.orgId) : null,
      ]);
      return {
        tpl,
        query,
        checkError,
        dash,
        draft: facts.draft !== null,
        orgName: org?.name ?? null,
        orgDemo: org?.isDemo ?? false,
      };
    });
    if (!found) apiFail(404, 'dm_template_not_found', t('err.dm_template_not_found'));
    const { tpl } = found;
    let orgId: string | null = null;
    if (tpl.audience === 'org') {
      if (!input.orgId) apiFail(400, 'dm_org_required', t('err.dm_org_required'));
      if (found.orgName === null) throw new RecordNotFoundError('organization', input.orgId);
      orgId = input.orgId;
      // Предпросмотр на демо-организации в историю не пишется (блок 2, пункт 5; прототип v207 `ddDesign`).
      if (input.part === 0 && !found.orgDemo) {
        await guardCardRead(deps, c, false);
        const forOrg = orgId;
        await withOrgContext(deps.db, { orgId: forOrg, userId: adminId }, (tx) =>
          writeHistory(tx, {
            entity: 'organization',
            entityId: forOrg,
            action: 'card_view',
            reason: formatText(t('dm.out.history_porg_dash'), { name: tpl.name }),
          }),
        );
      }
    }
    const who =
      orgId !== null
        ? ({ kind: 'org', orgId, userId: adminId } as const)
        : ({ kind: 'admin', adminId } as const);
    if (found.query === null) return brokenFail(deps, who, tpl, t, found.checkError);
    const side = { admin: true, orgName: found.orgName };
    const out = await dashData(
      deps,
      t,
      {
        orgId,
        userId: adminId,
        tpl,
        query: found.query,
        input: input.params,
        own: null,
        only: null,
        today: todayOf(deps),
      },
      { refresh: input.refresh, part: input.part, at: input.at, refreshAfter: 0 },
      (run) => withDmPoolSlot(deps, t, () => withRunSlot(deps, adminId, t, run)),
      (fail) => outputFail(tpl, fail, t, side),
      true,
    );
    const dash =
      input.part === 0 && found.dash
        ? { body: found.dash.body, number: found.dash.number, own: null, draft: found.draft }
        : null;
    return c.json(DmDashData.parse({ ...out, dash }), 200);
  };

  return { get, draft, drop, publish, data };
}
