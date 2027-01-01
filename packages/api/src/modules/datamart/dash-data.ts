import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  DM_ROWS_MAX,
  dashCacheRead,
  dashCacheWrite,
  dmDashboardOf,
  dmDashView,
  dmParamDefsOf,
  withOrgContext,
  withUserContext,
  type DmOutputTemplate,
  type MgmtDmView,
  type Tx,
} from '@buhuchet/db';
import {
  DASH_CACHE_SECONDS,
  dashParts,
  dashWithOnly,
  dmBind,
  type Dash,
  type IsoDate,
} from '@buhuchet/domain';
import { ApiError, DmDashData, DmDashDataInput } from '@buhuchet/shared';
import { createHash } from 'node:crypto';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { brokenFail, orgRunFacts, outputFail, todayOf, withRunSlot } from './output';
import { runDmTemplate, withDmPoolSlot, type DmRunOutcome } from './run';

/*
 * Данные для дашборда «Витрины данных» (доработки 11.12.2026: дашборды в Витрине данных и просмотр по
 * ссылке, блок 1, пункты 3 и 7; этап 0; прототип v207 `modules/vitrina-dash.js` `ddRunAll`). Шаблон
 * выполняется один раз на набор параметров, срезы, фильтры и элементы считает браузер. Результат лежит
 * в общей памяти 5 минут (таблица `dm_dash_cache`, а не память процесса: на Vercel у каждого вызова свой
 * процесс) — второй открывший тот же дашборд с теми же параметрами и той же областью шаблон не запускает;
 * «Обновить данные» запускает заново. Большой результат идёт частями до 3 МБ (предел ответа Vercel — 4,5 МБ):
 * часть 0 запускает шаблон и говорит, сколько частей, остальные берутся из памяти того же запуска.
 * Сотрудник организации — `POST /api/dm/dash/data` (право «Смотреть витрину данных», шаблон виден ему, как в
 * «Выводе»); по ссылке с кодом — `links-public.ts`.
 */

const error = { 'application/json': { schema: ApiError } };
const json = <T>(schema: T) => ({ 'application/json': { schema } });

export const DASH_DATA_ROUTE = createRoute({
  method: 'post',
  path: '/dm/dash/data',
  tags: ['datamart'],
  summary: 'Данные для дашборда шаблона (часть результата; общая память 5 минут)',
  middleware: [requirePermission('dmView')] as const,
  request: { body: { content: json(DmDashDataInput), required: true } },
  responses: {
    200: { description: 'Столбцы и строки части', content: json(DmDashData) },
    400: { description: 'Неверный параметр (`dm_bad_param`)', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права', content: error },
    404: {
      description: 'Шаблон не найден или недоступен; у шаблона нет дашборда (`dm_dash_none`)',
      content: error,
    },
    409: {
      description:
        'Шаблон временно не работает (`dm_template_broken`); часть устарела — результат в памяти заменился или истёк (`dm_dash_stale`)',
      content: error,
    },
    429: { description: 'Предыдущий запрос ещё идёт или запросов слишком много', content: error },
    503: { description: 'Запрос выполнялся слишком долго (`dm_timeout`)', content: error },
  },
});

/**
 * Что запустить для дашборда: организация и кто просит, шаблон, текст, параметры, область. Без организации —
 * шаблон Админки по всем организациям (`userId` — администратор платформы; этап 2, блок 2).
 */
export interface DashSpec {
  orgId: string | null;
  userId: string | null;
  tpl: DmOutputTemplate;
  query: string;
  input: Readonly<Record<string, string | null>>;
  /** Контрагенты области «Свои» или закреплённый ссылкой; null — все строки организации. */
  own: readonly string[] | null;
  /** Шаблон «Учёта»: права сотрудника на деньги фирмы; у ссылок и Админки не задаётся. */
  mgmt?: MgmtDmView | null;
  /** Только эти столбцы (по ссылке — поля дашборда, блок 8, пункт 6); null — все, кроме «Контрагента». */
  only: ReadonlySet<string> | null;
  today: IsoDate;
}

/** Что просит браузер: «Обновить данные», номер части и `at` первой части. */
export interface DashAsk {
  refresh: boolean;
  part: number;
  at: string | null;
  /**
   * «Обновить данные» не запускает шаблон, если результат в памяти моложе стольких секунд (у ссылок —
   * защита единственного места запуска от частых нажатий); 0 — запускает всегда.
   */
  refreshAfter: number;
}

/** Отказ запуска (неверный параметр, долго, не выполнился) — ответ метода (бросает). */
export type DashFail = (out: Exclude<DmRunOutcome, { ok: true }>) => never;

/** Запустить шаблон на своём месте (у сотрудника — пул сайта и очередь человека, у ссылок — своё). */
export type DashSlot = <T>(run: () => Promise<T>) => Promise<T>;

/** Часть результата из общей памяти. */
type DashHit = NonNullable<Awaited<ReturnType<typeof dashCacheRead>>>;

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** Столбец «Контрагент» не показывается (как в «Выводе»). */
const shown = (c: DmOutputTemplate['columns'][number]) => !c.contractor && c.type !== 'cp';

/**
 * Ключ общей памяти: организация, шаблон и его текст, параметры после проверки (значения по умолчанию уже
 * подставлены на «сегодня»), столбцы ответа и область (список контрагентов «Своих» или «все»). Кто
 * видит одно и то же, получает один и тот же результат; разная область — разные ключи.
 */
export function dashCacheKey(
  spec: Pick<DashSpec, 'orgId' | 'tpl' | 'query' | 'own' | 'mgmt'>,
  params: readonly unknown[],
  columns: readonly string[],
): string {
  const scope = spec.own === null ? 'all' : [...spec.own].sort();
  // «Учёт»: с зарплатой людей и без неё — разные результаты; пустой образец — третий.
  const money = spec.mgmt ? [`ma${+spec.mgmt.maView}${+spec.mgmt.payView}`] : [];
  return sha256(
    JSON.stringify([
      'dash:v1',
      spec.orgId,
      spec.tpl.id,
      sha256(spec.query),
      params,
      columns,
      scope,
      ...money,
    ]),
  );
}

/**
 * Часть результата для дашборда: из общей памяти или свежим запуском (часть 0). Часть после первой без
 * того же результата в памяти — 409 `dm_dash_stale` (браузер начинает с части 0). Получив место запуска,
 * память читается ещё раз: кто ждал места, пока тот же шаблон с теми же параметрами выполнял другой,
 * берёт его результат, а не запускает второй раз.
 */
export async function dashData(
  deps: ApiDeps,
  t: (key: string) => string,
  spec: DashSpec,
  ask: DashAsk,
  slot: DashSlot,
  fail: DashFail,
  journal: boolean,
): Promise<DmDashData> {
  const cols = spec.tpl.columns.filter((c) => shown(c) && (!spec.only || spec.only.has(c.code)));
  const columns = cols.map((c) => ({ code: c.code, name: c.name, type: c.type, total: c.total }));
  const bound = dmBind(spec.query, dmParamDefsOf(spec.tpl.params), spec.input, spec.today);
  const key = bound.ok
    ? dashCacheKey(
        spec,
        bound.params,
        cols.map((c) => c.code),
      )
    : null;
  // Общая память — в контексте того, кто запускает: организации или администратора вне организации.
  const orgId = spec.orgId;
  const inCtx = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
    orgId !== null
      ? withOrgContext(deps.db, { orgId, userId: spec.userId }, fn)
      : withUserContext(deps.db, spec.userId!, fn);
  const stale = () => apiFail(409, 'dm_dash_stale', t('err.dm_dash_stale'));
  const read = (part: number) => (key ? inCtx((tx) => dashCacheRead(tx, key, part)) : null);
  const answer = (hit: DashHit, part: number): DmDashData => ({
    columns,
    rows: JSON.parse(hit.data) as unknown[][],
    part,
    parts: hit.head.parts,
    rowCount: hit.head.rowCount,
    more: hit.head.more,
    max: DM_ROWS_MAX,
    ms: hit.head.ms,
    at: hit.head.at.toISOString(),
    cached: true,
    dash: null,
  });

  if (ask.part > 0) {
    const hit = await read(ask.part);
    if (!hit || (ask.at !== null && hit.head.at.toISOString() !== ask.at)) return stale();
    return answer(hit, ask.part);
  }
  const first = await read(0);
  if (first && (!ask.refresh || first.head.ageSeconds < ask.refreshAfter)) return answer(first, 0);

  // Результат кладётся в память, пока место ещё занято: ждущий того же получит его, а не второй запуск.
  type Ran =
    { hit: DashHit } | { failed: Exclude<DmRunOutcome, { ok: true }> } | { data: DmDashData };
  const ran = await slot<Ran>(async () => {
    // Тот же запрос мог выполниться, пока ждали места («Обновить данные» — с тем же правилом возраста).
    const hit = await read(0);
    if (hit && (!ask.refresh || hit.head.ageSeconds < ask.refreshAfter)) return { hit };
    const out = await runDmTemplate(deps, {
      template: spec.tpl,
      query: spec.query,
      input: spec.input,
      who:
        orgId !== null
          ? { kind: 'org', orgId, userId: spec.userId }
          : { kind: 'admin', adminId: spec.userId! },
      ownContractorIds: spec.own,
      mgmt: spec.mgmt,
      via: 'screen',
      tokenId: null,
      ip: null,
      maxRows: DM_ROWS_MAX,
      poolHeld: true,
      journal,
      today: spec.today,
    });
    if (!out.ok) return { failed: out };
    const at = out.columns.map((c) => c.code);
    const pick = cols.map((c) => at.indexOf(c.code));
    const rows = spec.only ? out.rows.map((row) => pick.map((i) => row[i])) : out.rows;
    const parts = dashParts(rows);
    const when = key
      ? await inCtx((tx) =>
          dashCacheWrite(tx, {
            key,
            orgId: spec.orgId,
            templateId: spec.tpl.id,
            columns,
            rowCount: rows.length,
            more: out.more,
            ms: out.ms,
            parts,
            seconds: DASH_CACHE_SECONDS,
          }),
        )
      : deps.clock.now();
    return {
      data: {
        columns,
        rows: JSON.parse(parts[0]!) as unknown[][],
        part: 0,
        parts: parts.length,
        rowCount: rows.length,
        more: out.more,
        max: DM_ROWS_MAX,
        ms: out.ms,
        at: when.toISOString(),
        cached: false,
        dash: null,
      },
    };
  });
  if ('hit' in ran) return answer(ran.hit, 0);
  if ('failed' in ran) return fail(ran.failed);
  return ran.data;
}

/**
 * Данные для дашборда сотруднику организации: шаблон виден ему, как в «Выводе» (иначе 404
 * `dm_template_not_found`), у шаблона есть опубликованный дашборд (иначе 404 `dm_dash_none`), область
 * «Свои» — по группе прав модуля шаблона. Свежий запуск — как «Показать»: место пула сайта, очередь
 * человека, строка «Журнала запросов»; ответ из общей памяти запуском не считается.
 */
export function dashDataHandler(deps: ApiDeps): RouteHandler<typeof DASH_DATA_ROUTE, AppEnv> {
  return async (c) => {
    const input = c.req.valid('json');
    const ctx = orgContextOf(c);
    const userId = c.get('session')!.userId;
    const subject = c.get('access')!.subject;
    const t = await serverTexts(deps);
    const found = await withOrgContext(deps.db, ctx, async (tx) => {
      const facts = await orgRunFacts(tx, ctx.orgId, input.code, subject);
      if (!facts) return null;
      const [dash, own] = await Promise.all([
        dmDashboardOf(tx, facts.tpl.id),
        input.part === 0 ? dmDashView(tx, facts.tpl.id) : null,
      ]);
      return { facts, dash, own };
    });
    if (!found) apiFail(404, 'dm_template_not_found', t('err.dm_template_not_found'));
    const { facts } = found;
    if (!found.dash) apiFail(404, 'dm_dash_none', t('err.dm_dash_none'));
    if (facts.query === null) {
      return brokenFail(deps, { kind: 'org', orgId: ctx.orgId, userId }, facts.tpl, t, null);
    }
    const data = await dashData(
      deps,
      t,
      {
        orgId: ctx.orgId,
        userId,
        tpl: facts.tpl,
        query: facts.query,
        input: input.params,
        own: facts.own,
        mgmt: facts.mgmt,
        only: null,
        today: todayOf(deps),
      },
      { refresh: input.refresh, part: input.part, at: input.at, refreshAfter: 0 },
      // Сначала место пула сайта: занятый пул не тратит запуски человека (п. О-96).
      (run) => withDmPoolSlot(deps, t, () => withRunSlot(deps, userId, t, run)),
      (out) => outputFail(facts.tpl, out, t, { admin: false, orgName: null }),
      true,
    );
    // Дашборд — с первой частью: браузер рисует его по этим столбцам; своё представление сотрудника — рядом
    // (блок 3): «Версия N», на которой оно сделано, говорит браузеру, показать ли «Администратор обновил».
    // Поля, которых сотруднику не видно («Учёт» без «Видеть зарплату всех»), — и в дашборде.
    const codes = new Set(facts.tpl.columns.map((c) => c.code));
    const shownBody = (body: unknown) => dashWithOnly(body as Dash, codes);
    const own = found.own
      ? {
          body: shownBody(found.own.body),
          number: Math.min(found.own.baseNumber, found.dash.number),
          changedAt: found.own.changedAt.toISOString(),
        }
      : null;
    const dash =
      input.part === 0
        ? { body: shownBody(found.dash.body), number: found.dash.number, own, draft: false }
        : null;
    return c.json(DmDashData.parse({ ...data, dash }), 200);
  };
}
