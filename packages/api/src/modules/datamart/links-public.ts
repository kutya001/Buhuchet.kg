import { dmLinkCodeHash, dmLinkSlugHash } from '@buhuchet/adapters/secret-box';
import { hashSessionToken, isSessionTokenShape, newSessionToken } from '@buhuchet/adapters/tokens';
import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  dmDashboardOf,
  dmLinkForget,
  dmLinkOrgFacts,
  dmLinkSeen,
  dmLinkTarget,
  dmLinkTryCode,
  dmOutputTemplateById,
  dmTemplateQuery,
  orgMenuSettings,
  orgSubscriptionClosed,
  releaseRateLimit,
  takeRateLimit,
  withOrgContext,
  writeDmLinkLog,
  type DmDashboard,
  type DmLinkLimits,
  type DmLinkOrgFacts,
  type DmLinkTarget,
  type DmLinkVisitorMeta,
  type DmOutputTemplate,
  type RateLimit,
  type Tx,
} from '@buhuchet/db';
import {
  browserOf,
  dashLinkColumns,
  DM_LINK_COOKIE,
  DM_LINK_COOKIE_SECURE,
  DM_LINK_DAY_MAX,
  DM_LINK_GRANTS_MAX,
  DM_LINK_IP_LOCK_MINUTES,
  DM_LINK_IP_MAX,
  DM_LINK_IP_WINDOW_MINUTES,
  DM_LINK_LOCK_MINUTES,
  DM_LINK_PER_MINUTE,
  DM_LINK_RUNS_PER_MINUTE,
  DM_LINK_REMEMBER_DAYS,
  DM_LINK_RUN_SLOTS,
  DM_LINK_SLUG_RE,
  DM_LINK_TRIES,
  DM_MODULES,
  dmLinkCleanText,
  dmLinkDevice,
  dmLinkVisitorName,
  dmParamDefault,
  dmModuleShared,
  dmTemplateSeen,
  systemOf,
  type Dash,
  type DmModule,
  type Feature,
} from '@buhuchet/domain';
import {
  ApiError,
  DmDashData,
  DmLinkCodeInput,
  DmLinkCodeResult,
  DmLinkDataInput,
  DmLinkPage,
  DmLinkParams,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { clientIpSubject, clientIpText } from '../../client-ip';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { serverTexts } from '../l10n/texts';
import { DM_LINK_NOTICE_KEYS, tellDmLink } from '../telegram/dm-links';
import { dashData, type DashFail } from './dash-data';
import { ORG_AS_OWNER } from './ext';
import { outputFail, todayOf } from './output';

/*
 * Дашборд по ссылке с кодом без входа (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке,
 * блоки 5, 6 и 8; этап 0; прототип v207 `modules/vitrina-links.js`: `dlDraw`, `dlSubmit`; docs/decisions.md
 * п. О-97). Открытые пути `PUBLIC_PATTERNS` (middleware/session.ts) — без сеанса, по образцу страницы
 * контрагента: ссылку находит и код сверяет база (`app.dm_link_*`), данные организации читаются в её
 * контексте только после верного кода, запомненного в этом браузере (cookie своей ссылки на 1 день).
 *   До верного кода неизвестная, отозванная и истёкшая ссылка выглядят одинаково — ввод кода, неверный код
 *   считается только адресу (блок 8, пункт 8); у действующей — пределы ввода в базе (5 подряд → 15 минут,
 *   10 за сутки → закрыта до «Сменить код», 3 неверных за час с адреса по всем ссылкам → час); закрытую
 *   и ввод на перерыве видно (как в прототипе, docs/deviations.md п. О-176).
 *   Открытая ссылка «временно не работает» (блок 5, пункт 11): организация заблокирована или доступ закрыт
 *   по подписке, «Дашборды по ссылке» выключены, шаблон отключён, сломан, убран из доступа организации или
 *   функция его модуля выключена, у шаблона нет дашборда.
 *   Данные: шаблон выполняется от организации без пользователя, на своём месте запуска ссылок (блок 8,
 *   пункт 5), с закреплёнными параметрами и контрагентом ссылки, только столбцы, которые есть на дашборде
 *   (блок 8, пункт 6); не больше 30 открытий в минуту по ссылке; в «Журнал запросов» не пишется — у ссылки
 *   свой журнал открытий: «Смена параметра» и «Обновить данные» сервер узнаёт сам (`app.dm_link_seen`),
 *   а не со слов браузера (блок 6, пункт 2).
 * Ответы не кэшируются; «не индексировать» ставит всем ответам API общий слой.
 */

const error = { 'application/json': { schema: ApiError } };
const json = <T>(schema: T) => ({ 'application/json': { schema } });

/** Пределы ввода кода (ТЗ блок 8, пункты 2–4). */
const LIMITS: DmLinkLimits = {
  tries: DM_LINK_TRIES,
  lockMinutes: DM_LINK_LOCK_MINUTES,
  dayMax: DM_LINK_DAY_MAX,
  ipMax: DM_LINK_IP_MAX,
  ipWindowMinutes: DM_LINK_IP_WINDOW_MINUTES,
  ipLockMinutes: DM_LINK_IP_LOCK_MINUTES,
  rememberDays: DM_LINK_REMEMBER_DAYS,
  maxGrants: DM_LINK_GRANTS_MAX,
};

/** Открытий одной ссылки в минуту (блок 8, пункт 5): каждая первая часть данных. */
export const DM_LINK_OPEN_LIMIT: RateLimit = {
  kind: 'dm_link_open',
  max: DM_LINK_PER_MINUTE,
  windowSeconds: 60,
};

/**
 * Своё место запуска ссылок (ТЗ блок 8, пункт 5), не из пула сотрудников (`dm_run_all`): человек по ссылке
 * не занимает «Показать» сотрудников, а ссылки все вместе держат не больше `DM_LINK_RUN_SLOTS` соединений
 * пула (п. О-96, О-97). Занято — ждать до `LINK_SLOT_WAIT_MS`, потом 429.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-175 — одно место на сайт и отказ после 2 секунд ожидания.
const DM_LINK_RUN_LIMIT: RateLimit = {
  kind: 'dm_run_link',
  max: 1_000_000,
  windowSeconds: 60,
  leaseSeconds: 30,
};

const LINK_SLOT_WAIT_MS = 2_000;
const LINK_SLOT_STEP_MS = 200;

/**
 * «Обновить данные» по ссылке запускает шаблон, только если результату в памяти не меньше 30 секунд:
 * частые нажатия не держат единственное место запуска (защита, docs/deviations.md п. О-177).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-177
export const LINK_REFRESH_AFTER_SECONDS = 30;

/** Адрес ссылки правильного вида (22 знака); другой не попадает ни в путь cookie, ни в заголовки. */
const wellFormed = (slug: string) => DM_LINK_SLUG_RE.test(slug);

/** Cookie ссылки: своя у каждой ссылки (путь `/api/d/<адрес>`), HttpOnly, SameSite=Lax; по https — Secure. */
function linkCookie(deps: ApiDeps) {
  const secure =
    deps.config.APP_ENV === 'staging' ||
    deps.config.APP_ENV === 'production' ||
    deps.config.APP_BASE_URL.startsWith('https:');
  return { name: secure ? DM_LINK_COOKIE_SECURE : DM_LINK_COOKIE, secure };
}

const cookiePath = (slug: string) => `/api/d/${slug}`;

function linkTokenHash(c: Context<AppEnv>, deps: ApiDeps): string | null {
  const value = getCookie(c, linkCookie(deps).name);
  return value && isSessionTokenShape(value) ? hashSessionToken(value) : null;
}

/** Счёт неверных кодов по адресу — свой у ссылок на дашборды (не общий со страницей контрагента). */
const linkIpHash = (c: Context<AppEnv>, deps: ApiDeps) => clientIpSubject(c, deps, 'dm-link');

/** Не кэшировать нигде по дороге: ответ зависит от cookie браузера. */
const privateHeaders = (c: Context<AppEnv>) => c.header('Cache-Control', 'no-store');

const isModule = (m: string | null): m is DmModule =>
  m !== null && (DM_MODULES as readonly string[]).includes(m);

/**
 * Что пишется в журнал открытий об открывшем (блок 6, пункт 1): адрес, страна и город, устройство. Страну
 * и город ставит Vercel (на VPS Caddy такие заголовки от клиента убирает, docker/Caddyfile); текст
 * очищается от управляющих и невидимых знаков и обрезается по длине столбца журнала.
 */
export function visitorMeta(c: Context<AppEnv>): DmLinkVisitorMeta {
  const ua = c.req.header('user-agent') ?? '';
  const header = (name: string, max: number) => {
    const raw = c.req.header(name)?.trim();
    if (!raw) return null;
    let v = raw;
    try {
      v = decodeURIComponent(raw);
    } catch {
      // Не процентная запись — как пришло.
    }
    return dmLinkCleanText(v).slice(0, max) || null;
  };
  return {
    ip: clientIpText(c),
    country: header('x-vercel-ip-country', 64),
    city: header('x-vercel-ip-city', 100),
    device: ua ? dmLinkDevice(ua) : null,
    browser: browserOf(ua),
    os: systemOf(ua),
  };
}

/** Ссылка глазами браузера: состояние базы и, у открытой, — всё, что нужно странице и данным. */
type LinkView =
  | Exclude<DmLinkTarget, { state: 'open' }>
  | { state: 'paused' }
  | {
      state: 'open';
      link: Extract<DmLinkTarget, { state: 'open' }>;
      org: DmLinkOrgFacts;
      tpl: DmOutputTemplate;
      query: string;
      dash: DmDashboard;
    };

/**
 * Шаблон ссылки, который можно показать (в контексте организации ссылки): опубликованный, с доступом
 * организации (RLS шаблонов), функция его модуля включена, есть опубликованный дашборд и текст запроса;
 * иначе null — «Ссылка временно не работает». Общий для страницы по ссылке и блока «Дашборды» страницы
 * контрагента.
 */
export async function openLinkTemplate(
  tx: Tx,
  orgId: string,
  templateId: string,
): Promise<{ tpl: DmOutputTemplate; dash: DmDashboard; query: string } | null> {
  const tpl = await dmOutputTemplateById(tx, templateId, 'org');
  if (!tpl || tpl.state !== 'published' || !dmModuleShared(tpl.module)) return null;
  const { features } = await orgMenuSettings(tx, orgId);
  const visible = dmTemplateSeen(
    {
      audience: tpl.audience,
      state: tpl.state,
      module: isModule(tpl.module) ? tpl.module : null,
      needPermission: tpl.needPermission,
      columns: tpl.columns,
      code: tpl.code,
    },
    ORG_AS_OWNER,
    features as Partial<Record<Feature, boolean>>,
  );
  if (!visible) return null;
  const dash = await dmDashboardOf(tx, tpl.id);
  const query = dash ? await dmTemplateQuery(tx, tpl.id) : null;
  return dash && query !== null ? { tpl, dash, query } : null;
}

async function linkView(deps: ApiDeps, c: Context<AppEnv>, slug: string): Promise<LinkView> {
  const today = todayOf(deps);
  const target = await dmLinkTarget(deps.db, {
    slugHash: dmLinkSlugHash(slug),
    tokenHash: linkTokenHash(c, deps),
    ipHash: linkIpHash(c, deps),
    today,
  });
  if (target.state !== 'open') return target;
  const found = await withOrgContext(deps.db, { orgId: target.orgId, userId: null }, async (tx) => {
    const org = await dmLinkOrgFacts(tx, target.contractorId);
    if (!org || !org.active || !org.dashLinks) return null;
    if (await orgSubscriptionClosed(tx, today)) return null;
    const open = await openLinkTemplate(tx, target.orgId, target.templateId);
    return open ? { org, ...open } : null;
  });
  return found ? { state: 'open', link: target, ...found } : { state: 'paused' };
}

const params = { params: DmLinkParams };

export const LINK_ROUTES = {
  page: createRoute({
    method: 'get',
    path: '/d/{slug}',
    tags: ['datamart'],
    summary: 'Дашборд по ссылке (без входа): что показать браузеру',
    request: params,
    responses: {
      200: {
        description:
          'Ввод кода, перерыв, «Ссылка закрыта», «Ссылка временно не работает» или открытый дашборд',
        content: json(DmLinkPage),
      },
    },
  }),
  code: createRoute({
    method: 'post',
    path: '/d/{slug}/code',
    tags: ['datamart'],
    summary: 'Дашборд по ссылке (без входа): ввести код и имя',
    request: { ...params, body: { content: json(DmLinkCodeInput), required: true } },
    responses: {
      200: {
        description:
          'Итог: `ok` — браузер получает cookie ссылки на 1 день; `wrong` — сколько попыток осталось с адреса; `locked`, `ip_locked` — до какого времени; `closed`; `gone` — ссылка отозвана или истекла',
        content: json(DmLinkCodeResult),
      },
      400: {
        description: 'Нет кода (`dm_link_code_required`) или имени (`dm_link_name_required`)',
        content: error,
      },
    },
  }),
  data: createRoute({
    method: 'post',
    path: '/d/{slug}/data',
    tags: ['datamart'],
    summary: 'Дашборд по ссылке (без входа): данные (часть результата)',
    request: { ...params, body: { content: json(DmLinkDataInput), required: true } },
    responses: {
      200: { description: 'Столбцы дашборда и строки части', content: json(DmDashData) },
      400: { description: 'Неверный параметр (`dm_bad_param`)', content: error },
      403: { description: 'Код в этом браузере не введён (`dm_link_code`)', content: error },
      409: {
        description:
          'Ссылка временно не работает (`dm_link_paused`); часть устарела (`dm_dash_stale`)',
        content: error,
      },
      429: {
        description:
          'Больше 30 открытий или 3 свежих запусков ссылки в минуту (`dm_link_rate`) или заняты места запуска по ссылкам (`dm_link_busy`)',
        content: error,
      },
      503: { description: 'Запрос выполнялся слишком долго (`dm_timeout`)', content: error },
    },
  }),
  leave: createRoute({
    method: 'post',
    path: '/d/{slug}/leave',
    tags: ['datamart'],
    summary: 'Дашборд по ссылке (без входа): «Выйти» — браузер забывает код',
    request: params,
    responses: {
      200: {
        description: 'Код забыт',
        content: json(DmLinkCodeResult.pick({ outcome: true }).partial()),
      },
    },
  }),
} as const;

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Свежие запуски одной ссылки за минуту (п. О-98): берётся до места запуска, ответ из памяти не считается.
 */
export const DM_LINK_RUN_RATE: RateLimit = {
  kind: 'dm_link_run',
  max: DM_LINK_RUNS_PER_MINUTE,
  windowSeconds: 60,
};

/**
 * Свежий запуск шаблона ссылки: сначала предел одной ссылки (больше `DM_LINK_RUNS_PER_MINUTE` в минуту —
 * 429 `dm_link_rate`, как у открытий), потом общее место ссылок (`withLinkSlot`).
 */
export async function withLinkRun<T>(
  deps: ApiDeps,
  t: (key: string) => string,
  linkId: string,
  run: () => Promise<T>,
): Promise<T> {
  const take = await takeRateLimit(deps.db, DM_LINK_RUN_RATE, linkId);
  if (!take.ok) return apiFail(429, 'dm_link_rate', t('err.dm_link_rate'));
  return withLinkSlot(deps, t, run);
}

/**
 * Выполнить на свободном месте запуска ссылок (вне транзакций); все заняты — ждать до 2 секунд (запуск
 * другой ссылки обычно короче), потом 429 `dm_link_busy`.
 */
export async function withLinkSlot<T>(
  deps: ApiDeps,
  t: (key: string) => string,
  run: () => Promise<T>,
): Promise<T> {
  const until = Date.now() + LINK_SLOT_WAIT_MS;
  for (;;) {
    for (let i = 0; i < DM_LINK_RUN_SLOTS; i += 1) {
      const subject = `slot:${i}`;
      const slot = await takeRateLimit(deps.db, DM_LINK_RUN_LIMIT, subject);
      if (!slot.ok) continue;
      try {
        return await run();
      } finally {
        await releaseRateLimit(deps.db, DM_LINK_RUN_LIMIT, subject, slot.ticket).catch(
          (err: unknown) => deps.logger.error({ err }, 'витрина: место запуска ссылки не отпущено'),
        );
      }
    }
    if (Date.now() >= until) return apiFail(429, 'dm_link_busy', t('err.dm_link_busy'));
    await pause(LINK_SLOT_STEP_MS);
  }
}

/**
 * Запись «Смена параметра»: только изменённые параметры, «Название: значение» через запятую (прототип
 * `dlDraw`: `ch`); ничего не изменилось — null. Значение из браузера очищается, запись — до 300 знаков.
 */
function paramChanges(
  tpl: DmOutputTemplate,
  before: Readonly<Record<string, unknown>>,
  values: Readonly<Record<string, string | null>>,
): string | null {
  const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
  const changed = tpl.params.filter((p) => text(values[p.code]) !== text(before[p.code]));
  if (changed.length === 0) return null;
  const note = changed.map((p) => `${p.name}: ${values[p.code] ?? '—'}`).join(', ');
  return dmLinkCleanText(note).slice(0, 300);
}

export function linkHandlers(deps: ApiDeps) {
  const page: RouteHandler<typeof LINK_ROUTES.page, AppEnv> = async (c) => {
    const { slug } = c.req.valid('param');
    privateHeaders(c);
    const view = await linkView(deps, c, slug);
    if (view.state !== 'open') {
      const until = 'until' in view ? view.until.toISOString() : null;
      return c.json(DmLinkPage.parse({ state: view.state, until, page: null }), 200);
    }
    const { link, org, tpl, dash } = view;
    const today = todayOf(deps);
    const pinned = link.params !== null;
    return c.json(
      DmLinkPage.parse({
        state: 'open',
        until: null,
        page: {
          orgName: org.orgName,
          templateName: tpl.name,
          visitor: link.visitor,
          till: link.till,
          contractorName: link.contractorId ? org.contractorName : null,
          pinned,
          params: tpl.params.map((p) => ({
            code: p.code,
            name: p.name,
            type: p.type,
            required: p.required,
            default: p.default,
            value: pinned ? (link.params?.[p.code] ?? null) : dmParamDefault(p.default, today),
          })),
          dash: dash.body,
          number: dash.number,
        },
      }),
      200,
    );
  };

  const code: RouteHandler<typeof LINK_ROUTES.code, AppEnv> = async (c) => {
    const { slug } = c.req.valid('param');
    const input = c.req.valid('json');
    privateHeaders(c);
    const t = await serverTexts(deps);
    const value = input.code.trim();
    if (!value) apiFail(400, 'dm_link_code_required', t('err.dm_link_code_required'));
    const visitor = dmLinkVisitorName(input.name);
    if (!visitor) apiFail(400, 'dm_link_name_required', t('err.dm_link_name_required'));
    const token = newSessionToken();
    const meta = visitorMeta(c);
    const result = await dmLinkTryCode(deps.db, {
      slugHash: dmLinkSlugHash(slug),
      codeHash: dmLinkCodeHash(slug, value),
      ipHash: linkIpHash(c, deps),
      tokenHash: hashSessionToken(token),
      today: todayOf(deps),
      visitor,
      meta,
      limits: LIMITS,
    });
    if (result.outcome === 'ok' && wellFormed(slug)) {
      const { name, secure } = linkCookie(deps);
      setCookie(c, name, token, {
        httpOnly: true,
        secure,
        sameSite: 'Lax',
        path: cookiePath(slug),
        maxAge: LIMITS.rememberDays * 24 * 60 * 60,
      });
    }
    // Блок 5, пункт 12: неверный код закрыл ссылку — выдавшему и владельцам; верный — выдавшему, если он
    // просил сообщать об открытии (прототип `dlSubmit`). После ответа базы, своей транзакцией.
    if (result.linkId && result.orgId) {
      const at = deps.clock.now();
      if (result.closedNow)
        await tellDmLink(
          deps,
          result.orgId,
          result.linkId,
          { event: 'closed' },
          DM_LINK_NOTICE_KEYS.closed(result.linkId, at),
        );
      else if (result.outcome === 'ok')
        await tellDmLink(
          deps,
          result.orgId,
          result.linkId,
          { event: 'opened', name: visitor, at, meta },
          DM_LINK_NOTICE_KEYS.opened(result.linkId, at),
        );
    }
    return c.json(
      DmLinkCodeResult.parse({
        outcome: result.outcome,
        triesLeft: result.outcome === 'wrong' ? result.triesLeft : null,
        until: result.until ? result.until.toISOString() : null,
      }),
      200,
    );
  };

  const data: RouteHandler<typeof LINK_ROUTES.data, AppEnv> = async (c) => {
    const { slug } = c.req.valid('param');
    const input = c.req.valid('json');
    privateHeaders(c);
    const t = await serverTexts(deps);
    const view = await linkView(deps, c, slug);
    if (view.state === 'paused') apiFail(409, 'dm_link_paused', t('err.dm_link_unavailable'));
    if (view.state !== 'open') return apiFail(403, 'dm_link_code', t('err.dm_link_code_required'));
    const { link, tpl, dash, query } = view;
    // Закреплённые параметры ссылки не меняются: что прислал браузер, не читается.
    const values = link.params ?? input.params;
    if (input.part === 0) {
      const take = await takeRateLimit(deps.db, DM_LINK_OPEN_LIMIT, link.linkId);
      if (!take.ok) apiFail(429, 'dm_link_rate', t('err.dm_link_rate'));
    }
    // Шаблон не выполнился — та же «Ссылка временно не работает»: текст базы наружу не уходит.
    const fail: DashFail = (out) => {
      if (out.outcome === 'error') apiFail(409, 'dm_link_paused', t('err.dm_link_unavailable'));
      return outputFail(tpl, out, t, { admin: false, orgName: null });
    };
    const result = await dashData(
      deps,
      t,
      {
        orgId: link.orgId,
        userId: null,
        tpl,
        query,
        input: values,
        own: link.contractorId ? [link.contractorId] : null,
        only: new Set(dashLinkColumns(dash.body as Dash, tpl.columns).map((col) => col.code)),
        today: todayOf(deps),
      },
      {
        refresh: input.refresh,
        part: input.part,
        at: input.at,
        refreshAfter: LINK_REFRESH_AFTER_SECONDS,
      },
      (run) => withLinkRun(deps, t, link.linkId, run),
      fail,
      false,
    );
    if (input.part === 0) await logLinkData(c, slug, link, tpl, values, input.refresh, t);
    return c.json(DmDashData.parse(result), 200);
  };

  /**
   * Журнал открытий после выданных данных (блок 6, пункт 2): «Смена параметра» — только изменённые
   * параметры против того, что этот браузер получал в прошлый раз (`app.dm_link_seen`, слово браузера не
   * читается); «Обновить данные». Отказ (неверный параметр, шаблон не выполнился, занято) в журнал не идёт
   * и прежние параметры браузера не меняет. Запоминаются только параметры шаблона.
   */
  async function logLinkData(
    c: Context<AppEnv>,
    slug: string,
    link: Extract<DmLinkTarget, { state: 'open' }>,
    tpl: DmOutputTemplate,
    values: Readonly<Record<string, string | null>>,
    refresh: boolean,
    t: (key: string) => string,
  ): Promise<void> {
    const own = Object.fromEntries(tpl.params.map((p) => [p.code, values[p.code] ?? null]));
    const tokenHash = linkTokenHash(c, deps);
    const seen = tokenHash
      ? await dmLinkSeen(deps.db, dmLinkSlugHash(slug), tokenHash, own)
      : { known: false, before: null };
    if (!seen.known) apiFail(403, 'dm_link_code', t('err.dm_link_code_required'));
    const changed = seen.before ? paramChanges(tpl, seen.before, values) : null;
    const entries = [
      ...(changed ? [{ result: 'param' as const, note: changed }] : []),
      ...(refresh ? [{ result: 'refresh' as const, note: null }] : []),
    ];
    if (entries.length === 0) return;
    const meta = visitorMeta(c);
    await withOrgContext(deps.db, { orgId: link.orgId, userId: null }, async (tx) => {
      for (const e of entries) {
        await writeDmLinkLog(tx, { linkId: link.linkId, name: link.visitor, meta, ...e });
      }
    });
  }

  const leave: RouteHandler<typeof LINK_ROUTES.leave, AppEnv> = async (c) => {
    const { slug } = c.req.valid('param');
    privateHeaders(c);
    const tokenHash = linkTokenHash(c, deps);
    if (tokenHash) await dmLinkForget(deps.db, dmLinkSlugHash(slug), tokenHash);
    // Адрес не того вида — такой ссылки нет и cookie у неё нет; в путь cookie он не попадает.
    if (wellFormed(slug)) {
      const { name, secure } = linkCookie(deps);
      deleteCookie(c, name, { path: cookiePath(slug), secure, httpOnly: true, sameSite: 'Lax' });
    }
    return c.json({}, 200);
  };

  return { page, code, data, leave };
}
