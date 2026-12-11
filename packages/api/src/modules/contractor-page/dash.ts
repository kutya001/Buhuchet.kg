import { DM_LINK_BOX, secretBox, type SecretBox } from '@buhuchet/adapters/secret-box';
import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  contractorPageHeader,
  contractorPageOrg,
  dmCpLinks,
  dmLinkOrgFacts,
  getContractorPage,
  takeRateLimit,
  withOrgContext,
  writeDmLinkLog,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  dashLinkColumns,
  dmLinkPath,
  formatText,
  isPageAddress,
  pageVisibleSections,
  type Dash,
  type IsoDate,
} from '@buhuchet/domain';
import {
  ApiError,
  DmDashData,
  PageDashDataInput,
  PublicPageFileParams,
  type PageDashLink,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { serverTexts } from '../l10n/texts';
import { dashData, type DashFail } from '../datamart/dash-data';
import {
  DM_LINK_OPEN_LIMIT,
  LINK_REFRESH_AFTER_SECONDS,
  openLinkTemplate,
  visitorMeta,
  withLinkRun,
} from '../datamart/links-public';
import { outputFail } from '../datamart/output';
import { pageAccess } from './org-closed';
import { DM_LINK_NOTICE_KEYS, tellDmLink } from '../telegram/dm-links';
import { pageTokenHash } from './public';

/*
 * Блок «Дашборды» страницы контрагента (доработки 11.12.2026: дашборды в Витрине данных и просмотр по
 * ссылке, блок 7, «Идея 7»; этап 1; прототип v207 `dlCpSec`, `dlCpMount`): действующие ссылки с этим
 * контрагентом — при показанном разделе «Дашборды» и включённых «Дашбордах по ссылке», шаблон открыт так
 * же, как по ссылке (`openLinkTemplate`). Дашборд открывается прямо на странице без второго кода: страница
 * уже открыта по своему коду (cookie страницы). Данные — как по ссылке: от организации без пользователя,
 * на месте запуска ссылок, только строки этого контрагента и поля дашборда, параметры — закреплённые
 * ссылкой или по умолчанию; открытие и «Обновить данные» — в журнал открытий ссылки с отметкой «со
 * страницы контрагента». Браузер зовёт его через маршрут сайта под адресом страницы
 * (`apps/web/app/[slug]/inn/[inn]/dash/[id]/data/route.ts`): только туда уходит cookie страницы (№ 144).
 */

const error = { 'application/json': { schema: ApiError } };

/**
 * Ключ, которым зашифрованы адрес и код ссылки: собирается до транзакции страницы, чтобы внутрь неё
 * уходил не весь `deps` (внутри транзакции к базе — только `tx`, п. О-46, О-48).
 */
export const pageDashBox = (deps: ApiDeps): SecretBox =>
  secretBox(deps.config.CRON_SECRET, DM_LINK_BOX);

/**
 * Ссылки блока «Дашборды» (в контексте организации страницы, вызывает обработчик страницы): адрес и код
 * расшифровываются ключом сайта; не расшифровалось или шаблон не открыт — ссылки в блоке нет.
 */
export async function pageDashLinks(
  box: SecretBox,
  tx: Tx,
  orgId: string,
  contractorId: string,
  today: IsoDate,
): Promise<PageDashLink[]> {
  const org = await dmLinkOrgFacts(tx, null);
  if (!org?.dashLinks) return [];
  const out: PageDashLink[] = [];
  for (const link of await dmCpLinks(tx, contractorId, today)) {
    const open = await openLinkTemplate(tx, orgId, link.templateId);
    const slug = box.open(link.slugEnc);
    const code = box.open(link.codeEnc);
    if (!open || !slug || !code) continue;
    out.push({
      id: link.id,
      templateName: open.tpl.name,
      name: link.name,
      till: link.till,
      path: dmLinkPath(slug),
      code,
    });
  }
  return out;
}

export const publicPageDashRoute = createRoute({
  method: 'post',
  path: '/page/{slug}/{inn}/dash/{id}/data',
  tags: ['contractor-page'],
  summary: 'Дашборд блока «Дашборды» страницы контрагента (без входа): данные',
  request: {
    // Адрес страницы, ИНН и номер ссылки — та же схема, что у файла страницы.
    params: PublicPageFileParams,
    body: { content: { 'application/json': { schema: PageDashDataInput } }, required: true },
  },
  responses: {
    200: {
      description: 'Дашборд (у части 0), столбцы и строки части',
      content: { 'application/json': { schema: DmDashData } },
    },
    400: {
      description:
        'Запрос не по схеме; у обязательного параметра шаблона нет значения по умолчанию (`dm_bad_param`)',
      content: error,
    },
    404: {
      description:
        'Страница не открыта в этом браузере, раздел «Дашборды» скрыт, «Дашборды по ссылке» выключены, ссылки нет у этого контрагента или она не действует',
      content: error,
    },
    409: { description: 'Шаблон не выполнился; часть устарела (`dm_dash_stale`)', content: error },
    429: {
      description: 'Открытий слишком много или заняты места запуска по ссылкам',
      content: error,
    },
    503: { description: 'Запрос выполнялся слишком долго (`dm_timeout`)', content: error },
  },
});

export function publicPageDashHandler(
  deps: ApiDeps,
): RouteHandler<typeof publicPageDashRoute, AppEnv> {
  return async (c) => {
    const { slug, inn, id } = c.req.valid('param');
    const input = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    const t = await serverTexts(deps);
    const unavailable = () =>
      apiFail(404, 'page_unavailable', 'Страница недоступна. Обратитесь к вашему бухгалтеру.');
    if (!isPageAddress(slug, inn)) return unavailable();
    const state = await pageAccess(deps, slug, inn, pageTokenHash(c, deps));
    if (state.state !== 'open') return unavailable();
    const { orgId, contractorId } = state;
    const today = bishkekDate(deps.clock.now());
    const found = await withOrgContext(deps.db, { orgId, userId: null }, async (tx) => {
      const [org, own, header] = await Promise.all([
        contractorPageOrg(tx, orgId),
        getContractorPage(tx, contractorId),
        contractorPageHeader(tx, contractorId),
      ]);
      if (!org || !own || !header) return null;
      const sections = pageVisibleSections(org.pageSections, org.features, own.hiddenSections);
      if (!sections.includes('dash')) return null;
      const facts = await dmLinkOrgFacts(tx, null);
      if (!facts?.dashLinks) return null;
      const [link] = await dmCpLinks(tx, contractorId, today, id);
      if (!link) return null;
      const open = await openLinkTemplate(tx, orgId, link.templateId);
      return open ? { link, cpName: header.name, ...open } : null;
    });
    if (!found) return unavailable();
    const { link, tpl, dash, query, cpName } = found;
    if (input.part === 0) {
      const take = await takeRateLimit(deps.db, DM_LINK_OPEN_LIMIT, link.id);
      if (!take.ok) apiFail(429, 'dm_link_rate', t('err.dm_link_rate'));
    }
    // Шаблон не выполнился — «Ссылка временно не работает»: текст базы наружу не уходит.
    const fail: DashFail = (out) => {
      if (out.outcome === 'error') apiFail(409, 'dm_link_paused', t('err.dm_link_unavailable'));
      return outputFail(tpl, out, t, { admin: false, orgName: null });
    };
    const result = await dashData(
      deps,
      t,
      {
        orgId,
        userId: null,
        tpl,
        query,
        // Закреплённые параметры ссылки или значения по умолчанию шаблона (прототип `dlCpMount`).
        input: link.params ?? {},
        own: [contractorId],
        only: new Set(dashLinkColumns(dash.body as Dash, tpl.columns).map((col) => col.code)),
        today,
      },
      {
        refresh: input.refresh,
        part: input.part,
        at: input.at,
        refreshAfter: LINK_REFRESH_AFTER_SECONDS,
      },
      (run) => withLinkRun(deps, t, link.id, run),
      fail,
      false,
    );
    // Журнал открытий ссылки (прототип: «Открыто» со страницы контрагента и «Обновить данные»).
    if (input.part === 0) {
      const meta = visitorMeta(c);
      await withOrgContext(deps.db, { orgId, userId: null }, (tx) =>
        writeDmLinkLog(tx, {
          linkId: link.id,
          result: input.refresh ? 'refresh' : 'open',
          name: cpName,
          fromPage: true,
          meta,
          note: input.refresh ? null : t('dm.lnk.from_page'),
        }),
      );
      // Блок 5, пункт 12: выдавшему — «Открыт дашборд по ссылке», если просил (прототип `dlCpMount`).
      if (!input.refresh) {
        const at = deps.clock.now();
        await tellDmLink(
          deps,
          orgId,
          link.id,
          {
            event: 'opened',
            name: formatText(t('dm.lnk.notice_page'), { name: cpName }),
            at,
            meta,
          },
          DM_LINK_NOTICE_KEYS.opened(link.id, at),
        );
      }
    }
    return c.json(
      DmDashData.parse({
        ...result,
        dash: input.part === 0 ? { body: dash.body, number: dash.number } : null,
      }),
      200,
    );
  };
}
