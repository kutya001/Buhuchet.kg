import {
  DM_LINK_BOX,
  dmLinkCodeHash,
  dmLinkSlugHash,
  newDmLinkSlug,
  secretBox,
} from '@buhuchet/adapters/secret-box';
import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  dmLinkContractors,
  dmLinkList,
  dmLiveLinkCount,
  dmLinkOrgFacts,
  dmOutputTemplates,
  dmParamDefsOf,
  dmTemplateQuery,
  exportDmLinks,
  insertDmLink,
  listDmLinksPage,
  listDmLinkValues,
  lockDmLinks,
  orgIsDemo,
  orgMenuSettings,
  revokeDmLink,
  takeRateLimit,
  withOrgContext,
  writeHistory,
  type DmLinkGridRow,
  type DmLinkListRow,
  type DmOutputTemplate,
  type RateLimit,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  DM_LINK_CODE_RE,
  DM_LINK_DEFAULT_TERM,
  DM_LINK_NAME_MAX,
  DM_LINK_TERMS,
  DM_LINKS_LIVE_MAX,
  DM_MODULES,
  dmBind,
  dmHasContractorColumn,
  dmLinkCleanText,
  dmLinkIssueRefusal,
  dmLinkNameProblem,
  dmLinkPath,
  dmLinkState,
  dmLinkTill,
  dmLinkUrl,
  dmParamDefault,
  dmTemplateTokenable,
  formatText,
  type AccessSubject,
  type DmLinkRefusal,
  type DmLinkState,
  type DmModule,
  type Feature,
  type IsoDate,
} from '@buhuchet/domain';
import {
  ApiError,
  DmLinkCreate,
  DmLinkForm,
  DmLinkIdParam,
  DmLinkList,
  DmLinkReady,
  DmLinkRow,
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';

/*
 * «Витрина данных» → «Ссылки» организации (доработки 11.12.2026: дашборды в Витрине данных и просмотр по
 * ссылке, блок 5, пункты 1–4 и 10; этап 1; прототип v207 `modules/vitrina-links.js`: `renderDmLinks`,
 * `dlNewDlg`, `dlReady`, `dlRevoke`; решение О-97). Право «Выдавать ссылки на дашборды» (`dmLinks`, оно
 * действует только вместе с «Смотреть витрину данных»).
 *   Выдача — по порядку прототипа: не в демо-организации, при включённых «Дашбордах по ссылке», к шаблону
 *   с опубликованным дашбордом, который сотрудник видит с областью «Все контрагенты» (`dmTemplateTokenable`:
 *   ссылка показывает строки всей организации, как токен), не больше 20 действующих (под блокировкой
 *   организации). Адрес — 22 случайных знака, код — 2 цифры и 2 латинские буквы (свой или из окна); в
 *   базе — хеши для проверки и зашифрованные адрес и код (ключ — HKDF от CRON_SECRET, п. О-97), чтобы
 *   показать их снова в окне ссылки (этап 2) и на странице закреплённого контрагента.
 *   «Отозвать» — любую действующую или закрытую ссылку организации. Окно ссылки с журналом, «Сменить код»,
 *   сообщения и вкладка Админки — этап 2.
 * История — `audit_log` организации (`dm_link`).
 */

type Tr = (key: string, params?: Record<string, string | number>) => string;

const error = { 'application/json': { schema: ApiError } };
const json = <T>(schema: T) => ({ 'application/json': { schema } });
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Нет права «Выдавать ссылки на дашборды»', content: error },
} as const;
const notFound = { 404: { description: 'Ссылка не найдена', content: error } } as const;
const guard = [requirePermission('dmLinks')];

const DAY_MS = 86_400_000;

/** Порядок состояний в списке (сортировка столбца «Состояние»). */
const STATE_RANK: Record<DmLinkState, number> = { active: 0, closed: 1, expired: 2, revoked: 3 };

/**
 * Выдач ссылок одним человеком — не больше стольких за час (защита строже прототипа, как у токенов: ссылки
 * не удаляются, «выдать и отозвать» по кругу растило бы список и историю без конца).
 */
export const DM_LINK_ISSUE_RATE_LIMIT: RateLimit = {
  kind: 'dm_link_issue',
  max: 60,
  windowSeconds: 3600,
};

const REFUSAL_STATUS: Record<DmLinkRefusal, 403 | 409> = {
  dm_link_demo: 403,
  dm_link_off: 403,
  dm_link_no_right: 403,
  dm_link_no_template: 409,
  dm_link_limit: 409,
};

const isModule = (m: string | null): m is DmModule =>
  m !== null && (DM_MODULES as readonly string[]).includes(m);

const trOf =
  (t: (key: string) => string): Tr =>
  (key, params) =>
    formatText(t(key), params);

/** Строка списка из строки базы: состояние «сейчас», подписи — из словаря. */
function rowOf(r: DmLinkListRow, now: Date, tr: Tr): { row: DmLinkRow; grid: DmLinkGridRow } {
  const state = dmLinkState({ till: r.till, revokedAt: r.revokedAt, closedAt: r.closedAt }, now);
  const tplName = r.templateName ?? tr('dm.lnk.tpl_gone');
  const cpName = r.contractorId ? (r.contractorName ?? tr('dm.lnk.cp_pinned')) : null;
  const byName = r.createdByName
    ? r.createdByFired
      ? tr('dm.lnk.by_fired', { name: r.createdByName })
      : r.createdByName
    : '—';
  const row: DmLinkRow = {
    id: r.id,
    name: r.name,
    notify: r.notify,
    tplName,
    cpName,
    state,
    till: r.till,
    lastAt: r.lastAt?.toISOString() ?? null,
    lastName: r.lastName,
    n30: r.opens30,
    byName,
    createdAt: r.createdAt.toISOString(),
    canRevoke: state === 'active' || state === 'closed',
  };
  return {
    row,
    grid: {
      id: r.id,
      name: r.name,
      notify: r.notify,
      tplName,
      cpText: cpName ?? tr('dm.lnk.cp_all'),
      pinned: !!r.contractorId,
      state,
      stateText: tr(`dm.lnk.state.${state}`),
      stateRank: STATE_RANK[state],
      till: r.till,
      lastAt: row.lastAt,
      lastName: r.lastName,
      n30: r.opens30,
      byName,
      createdAt: row.createdAt,
    },
  };
}

/** Строки организации: «за 30 дней» — от «сейчас» приложения, состояние — по нему же. */
async function linkRows(tx: Tx, now: Date, tr: Tr, id?: string) {
  const rows = await dmLinkList(tx, new Date(now.getTime() - 30 * DAY_MS), id);
  return rows.map((r) => rowOf(r, now, tr));
}

/** Сотрудник, который выдаёт: права, функции и номер организации. */
interface Sight {
  subject: AccessSubject;
  orgId: string;
}

const sightOf = (c: Context<AppEnv>): Sight => ({
  subject: c.get('access')!.subject,
  orgId: c.get('session')!.orgId!,
});

/** Что знает организация о выдаче: шаблоны, которые можно выбрать, и что мешает. */
interface IssueFacts {
  refusal: DmLinkRefusal | null;
  demo: boolean;
  on: boolean;
  live: number;
  templates: DmOutputTemplate[];
}

/**
 * Шаблоны для ссылки (прототип `dlTpls`): опубликованный, с дашбордом, виден сотруднику с областью «Все
 * контрагенты» по группе прав модуля шаблона (`dmTemplateTokenable`).
 */
async function issueFacts(tx: Tx, sight: Sight, today: IsoDate): Promise<IssueFacts> {
  const [demo, org, settings, all, live] = await Promise.all([
    orgIsDemo(tx, sight.orgId),
    dmLinkOrgFacts(tx, null),
    orgMenuSettings(tx, sight.orgId),
    dmOutputTemplates(tx, 'org'),
    // Действующие: не отозвана, не закрыта неверными кодами, срок не вышел (прототип `dlLive`).
    dmLiveLinkCount(tx, today),
  ]);
  const features: Partial<Record<Feature, boolean>> = settings.features;
  const templates = all.filter(
    (t) =>
      t.state === 'published' &&
      t.dash &&
      dmTemplateTokenable(
        {
          audience: 'org',
          state: t.state,
          module: isModule(t.module) ? t.module : null,
          needPermission: t.needPermission,
          columns: t.columns,
          code: t.code,
        },
        sight.subject,
        features,
      ),
  );
  const on = org?.dashLinks ?? false;
  return {
    refusal: dmLinkIssueRefusal({
      demo,
      dashLinks: on,
      canLinks: true,
      templates: templates.length,
      liveCount: live,
    }),
    demo,
    on,
    live,
    templates,
  };
}

const momentOf = (deps: ApiDeps) => {
  const now = deps.clock.now();
  return { now, today: bishkekDate(now) };
};

// ───── Маршруты ─────

const base = '/dm/links' as const;

export const LINK_ORG_ROUTES = {
  list: createRoute({
    method: 'get',
    path: base,
    tags: ['datamart'],
    summary: 'Ссылки на дашборды организации: страница списка',
    middleware: guard,
    request: { query: ListQueryParams },
    responses: {
      200: { description: 'Ссылки с состоянием', content: json(DmLinkList) },
      ...listQueryResponses,
      ...denied,
    },
  }),
  values: createRoute({
    method: 'get',
    path: `${base}/values`,
    tags: ['datamart'],
    summary: 'Ссылки на дашборды: значения столбца для фильтра',
    middleware: guard,
    request: { query: ListValuesQuery },
    responses: {
      200: { description: 'Значения столбца', content: json(ListValues) },
      ...listQueryResponses,
      ...denied,
    },
  }),
  export: createRoute({
    method: 'get',
    path: `${base}/export`,
    tags: ['datamart'],
    summary: 'Ссылки на дашборды в Excel',
    middleware: [requirePermission('dmLinks'), requirePermission('export')],
    request: { query: ListExportParams },
    responses: {
      200: { description: 'Файл Excel со ссылками под поиском и фильтрами', content: xlsxContent },
      ...listQueryResponses,
      ...exportRateResponses,
      ...denied,
    },
  }),
  form: createRoute({
    method: 'get',
    path: `${base}/form`,
    tags: ['datamart'],
    summary: '«Новая ссылка на дашборд»: шаблоны, контрагенты, сроки и что мешает выдаче',
    middleware: guard,
    responses: {
      200: { description: 'Данные окна', content: json(DmLinkForm) },
      ...denied,
    },
  }),
  create: createRoute({
    method: 'post',
    path: base,
    tags: ['datamart'],
    summary: 'Выдать ссылку на дашборд',
    middleware: guard,
    request: { body: { content: json(DmLinkCreate), required: true } },
    responses: {
      201: { description: 'Ссылка и код — один раз', content: json(DmLinkReady) },
      400: {
        description: 'Неверное название, срок, код, контрагент или параметр',
        content: error,
      },
      ...denied,
      409: {
        description: 'Нет подходящего шаблона, действующих уже 20 или шаблон сломан',
        content: error,
      },
      429: { description: 'Слишком много новых ссылок за час', content: error },
    },
  }),
  revoke: createRoute({
    method: 'post',
    path: `${base}/{id}/revoke`,
    tags: ['datamart'],
    summary: 'Отозвать ссылку на дашборд: перестаёт открываться сразу и навсегда',
    middleware: guard,
    request: { params: DmLinkIdParam },
    responses: {
      200: { description: 'Ссылка отозвана', content: json(DmLinkRow) },
      ...denied,
      ...notFound,
      409: { description: 'Уже отозвана или истекла', content: error },
    },
  }),
} as const;

type R = typeof LINK_ORG_ROUTES;

export function linkOrgHandlers(deps: ApiDeps) {
  const texts = async () => trOf(await serverTexts(deps));

  const list: RouteHandler<R['list'], AppEnv> = async (c) => {
    const { now } = momentOf(deps);
    const query = listQueryOf(c.req.valid('query'));
    const tr = await texts();
    const { page, rows } = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const rows = await linkRows(tx, now, tr);
      return {
        rows,
        page: await listDmLinksPage(
          tx,
          rows.map((r) => r.grid),
          query,
        ),
      };
    });
    const byId = new Map(rows.map((r) => [r.row.id, r.row]));
    return c.json(
      {
        items: page.rows.map((r) => byId.get(r.id)!),
        total: page.total,
        page: page.page,
        size: page.size,
        totals: page.totals,
        ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
      },
      200,
    );
  };

  const values: RouteHandler<R['values'], AppEnv> = async (c) => {
    const { now } = momentOf(deps);
    const { col, q } = c.req.valid('query');
    const tr = await texts();
    const res = await withOrgContext(deps.db, orgContextOf(c), async (tx) =>
      listDmLinkValues(
        tx,
        (await linkRows(tx, now, tr)).map((r) => r.grid),
        col,
        q,
      ),
    );
    return c.json(res, 200);
  };

  const exportList: RouteHandler<R['export'], AppEnv> = async (c) => {
    const { now } = momentOf(deps);
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    const userId = c.get('session')!.userId;
    return withExportSlot(deps, userId, async () => {
      const t = await serverTexts(deps);
      const tr = trOf(t);
      const result = await withOrgContext(
        deps.db,
        { ...orgContextOf(c), kind: 'export' },
        async (tx) =>
          exportDmLinks(
            tx,
            (await linkRows(tx, now, tr)).map((r) => r.grid),
            query,
            keys,
          ),
      );
      return xlsxResponse(c, {
        title: `${t('nav.dm')} — ${t('tab.dm.lnk')}`,
        today: now,
        columns: result.columns,
        rows: result.rows,
        more: result.more,
        total: result.total,
        t,
      });
    });
  };

  const form: RouteHandler<R['form'], AppEnv> = async (c) => {
    const { today } = momentOf(deps);
    const sight = sightOf(c);
    const { facts, contractors } = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const facts = await issueFacts(tx, sight, today);
      // Контрагенты нужны окну, только когда выдать можно.
      return { facts, contractors: facts.refusal ? [] : await dmLinkContractors(tx) };
    });
    return c.json(
      DmLinkForm.parse({
        refusal: facts.refusal,
        demo: facts.demo,
        on: facts.on,
        owner: sight.subject.isOwner,
        live: facts.live,
        max: DM_LINKS_LIVE_MAX,
        templates: facts.templates.map((t) => ({
          id: t.id,
          code: t.code,
          name: t.name,
          module: isModule(t.module) ? t.module : null,
          cp: dmHasContractorColumn(t.columns),
          params: t.params.map((p) => ({
            code: p.code,
            name: p.name,
            type: p.type,
            required: p.required,
            default: p.default,
            value: dmParamDefault(p.default, today),
          })),
        })),
        contractors,
        terms: [...DM_LINK_TERMS],
        defaultTerm: DM_LINK_DEFAULT_TERM,
      }),
      200,
    );
  };

  const create: RouteHandler<R['create'], AppEnv> = async (c) => {
    const body = c.req.valid('json');
    const { now, today } = momentOf(deps);
    const tr = await texts();
    const sight = sightOf(c);
    // Название видно на открытой странице контрагента: невидимые и управляющие знаки убираются, как у
    // имени посетителя (подделать строку рядом с ним нельзя).
    const name = dmLinkCleanText(body.name);
    const nameProblem = dmLinkNameProblem(name);
    if (nameProblem) {
      apiFail(400, `dm_link_title_${nameProblem}`, tr(`err.dm_link_title_${nameProblem}`), {
        field: 'name',
        max: DM_LINK_NAME_MAX,
      });
    }
    if (!(DM_LINK_TERMS as readonly number[]).includes(body.term)) {
      apiFail(400, 'dm_link_term', tr('err.dm_link_term'), { field: 'term' });
    }
    const code = body.code.trim();
    if (!DM_LINK_CODE_RE.test(code)) {
      apiFail(400, 'dm_link_code_format', tr('err.dm_link_code_format'), { field: 'code' });
    }
    const slot = await takeRateLimit(deps.db, DM_LINK_ISSUE_RATE_LIMIT, c.get('session')!.userId);
    if (!slot.ok) apiFail(429, 'dm_link_issue_rate', tr('err.dm_link_issue_rate'));
    const slug = newDmLinkSlug();
    const box = secretBox(deps.config.CRON_SECRET, DM_LINK_BOX);
    const made = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      await lockDmLinks(tx, sight.orgId);
      const facts = await issueFacts(tx, sight, today);
      if (facts.refusal) {
        apiFail(REFUSAL_STATUS[facts.refusal], facts.refusal, tr(`err.${facts.refusal}`), {
          max: DM_LINKS_LIVE_MAX,
        });
      }
      const tpl = facts.templates.find((t) => t.id === body.templateId);
      if (!tpl) {
        apiFail(400, 'dm_link_template', tr('err.dm_link_template'), { field: 'templateId' });
      }
      let contractorName: string | null = null;
      if (body.contractorId) {
        // Закрепить можно только у шаблона со столбцом «Контрагент» и только своего, не архивного.
        if (!dmHasContractorColumn(tpl.columns)) {
          apiFail(400, 'dm_link_cp_column', tr('err.dm_link_cp_column'), { field: 'contractorId' });
        }
        const cp = (await dmLinkContractors(tx)).find((x) => x.id === body.contractorId);
        if (!cp) apiFail(400, 'dm_link_cp', tr('err.dm_link_cp'), { field: 'contractorId' });
        contractorName = cp.name;
      }
      // Закреплённые параметры: только параметры шаблона, проверенные так же, как при запуске.
      let params: Record<string, string | null> | null = null;
      if (body.params && tpl.params.length) {
        const own = Object.fromEntries(
          tpl.params.map((p) => [p.code, body.params?.[p.code] ?? null]),
        );
        const query = await dmTemplateQuery(tx, tpl.id);
        if (query === null) apiFail(409, 'dm_template_broken', tr('err.dm_template_broken'));
        const bound = dmBind(query, dmParamDefsOf(tpl.params), own, today);
        if (!bound.ok) {
          if (bound.error === 'sql') {
            apiFail(409, 'dm_template_broken', tr('err.dm_template_broken'));
          }
          const p = tpl.params.find((x) => x.code === bound.param);
          apiFail(400, 'dm_bad_param', tr('err.dm_bad_param', { param: p?.name ?? bound.param }), {
            field: bound.param,
          });
        }
        params = own;
      }
      const till = dmLinkTill(now, body.term);
      const row = await insertDmLink(tx, {
        templateId: tpl.id,
        name,
        term: body.term,
        till,
        contractorId: body.contractorId,
        params,
        notify: body.notify,
        slugHash: dmLinkSlugHash(slug),
        slugEnc: box.seal(slug),
        codeHash: dmLinkCodeHash(slug, code),
        codeEnc: box.seal(code),
      });
      await writeHistory(tx, {
        entity: 'dm_link',
        entityId: row.id,
        action: 'create',
        changes: [
          { field: 'name', to: name },
          { field: 'template', to: tpl.name },
          { field: 'term', to: body.term },
          { field: 'contractor', to: contractorName ?? tr('dm.lnk.cp_all') },
          ...(params ? [{ field: 'params', to: params }] : []),
        ],
      });
      return { id: row.id, till, tplName: tpl.name };
    });
    const path = dmLinkPath(slug);
    return c.json(
      DmLinkReady.parse({
        id: made.id,
        name,
        tplName: made.tplName,
        till: made.till,
        url: dmLinkUrl(deps.config.APP_BASE_URL, slug),
        path,
        code,
        pinned: !!body.contractorId,
      }),
      201,
    );
  };

  const revoke: RouteHandler<R['revoke'], AppEnv> = async (c) => {
    const { id } = c.req.valid('param');
    const { now } = momentOf(deps);
    const tr = await texts();
    const sight = sightOf(c);
    const item = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      await lockDmLinks(tx, sight.orgId);
      const [before] = await linkRows(tx, now, tr, id);
      if (!before) return apiFail(404, 'dm_link_not_found', tr('err.dm_link_not_found'));
      if (!before.row.canRevoke || !(await revokeDmLink(tx, id))) {
        apiFail(409, 'dm_link_dead', tr('err.dm_link_dead'));
      }
      await writeHistory(tx, {
        entity: 'dm_link',
        entityId: id,
        action: 'dm_revoke',
        changes: [{ field: 'name', to: before.row.name }],
      });
      const [after] = await linkRows(tx, now, tr, id);
      return after!.row;
    });
    return c.json(item, 200);
  };

  return { list, values, exportList, form, create, revoke };
}
