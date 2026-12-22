import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  contractorPageHeader,
  contractorPageMessage,
  contractorPageMessages,
  contractorPageOrg,
  getContractorPage,
  loadEmployeeAccess,
  messageTemplates,
  siteAppealContractor,
  takeRateLimit,
  withOrgContext,
  writeContractorPageHistory,
  type RateLimit,
  type Tx,
} from '@buhuchet/db';
import {
  botTemplate,
  canSeeContractor,
  fillTemplate,
  hasPermission,
  pageVisibleSections,
  SITE_CP_MESSAGES_PER_HOUR,
  SITE_CP_MESSAGES_SHOWN,
  SITE_MESSAGES,
} from '@buhuchet/domain';
import { ApiError, PageMessageBody, PublicPageParams, type PageMessages } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { subscriptionToday } from '../../subscription-access';
import { openPage } from '../files/sent-page';
import { bellContext, bellContractor } from '../telegram/bell';
import { queueStaffNotice } from '../telegram/client/pay';
import { flushEvents } from '../telegram/outbox';
import { botSiteUrl } from '../telegram/staff-view';
import { orgAccessClosed } from './org-closed';

/*
 * «Сообщения» и «Написать бухгалтеру» на странице контрагента по ссылке (доработки 20.12.2026, сайт П9;
 * прототип v212 `pubMsgSec`, `siteCpMsgDlg`, `siteCpMsg`): без входа, только в браузере, где страница
 * открыта по коду. Сообщение попадает в открытое обращение «От клиента» или заводит новое; отвечает
 * сотрудник во вкладке «Обращения с сайта».
 */

/** Сообщений со страницы контрагента за час (субъект — контрагент). */
export const PAGE_MESSAGE_RATE_LIMIT: RateLimit = {
  kind: 'cp_message',
  max: SITE_CP_MESSAGES_PER_HOUR,
  windowSeconds: 3600,
};

const error = { 'application/json': { schema: ApiError } };
const unavailable = (): never =>
  apiFail(404, 'page_unavailable', 'Страница недоступна. Обратитесь к вашему бухгалтеру.');

/** Раздел «Сообщения»: последние 20; ответивший — имя и фамилия, как в прототипе. */
export async function pageMessages(tx: Tx, contractorId: string): Promise<PageMessages> {
  const m = await contractorPageMessages(tx, contractorId, SITE_CP_MESSAGES_SHOWN);
  return {
    total: m.total,
    answers: m.answers,
    items: m.items.map((x) => ({
      ...x,
      by: x.by?.split(/\s+/).slice(0, 2).join(' ') ?? null,
      at: x.at.toISOString(),
    })),
  };
}

export const pageMessageRoute = createRoute({
  method: 'post',
  path: '/page/{slug}/{inn}/message',
  tags: ['contractor-page'],
  summary: '«Написать бухгалтеру» со страницы контрагента (без входа)',
  request: {
    params: PublicPageParams,
    body: { required: true, content: { 'application/json': { schema: PageMessageBody } } },
  },
  responses: {
    200: {
      description: 'Сообщение у бухгалтера',
      content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
    },
    400: { description: 'Пустое сообщение или длиннее 1 000 знаков', content: error },
    404: {
      description:
        'Страница недоступна, не открыта в этом браузере или раздел «Сообщения» не показан',
      content: error,
    },
    429: { description: 'Больше 10 сообщений в час (`cp_message_rate`)', content: error },
  },
});

/** Показан ли на этой странице раздел «Сообщения» (политика и карточка контрагента). */
async function messagesShown(tx: Tx, orgId: string, contractorId: string): Promise<boolean> {
  const [org, own, header] = await Promise.all([
    contractorPageOrg(tx, orgId),
    getContractorPage(tx, contractorId),
    contractorPageHeader(tx, contractorId),
  ]);
  if (!org || !own || !header) return false;
  return pageVisibleSections(org.pageSections, org.features, own.hiddenSections).includes('msg');
}

/**
 * Принять сообщение: переписка, история контрагента, строка колокольчика и Telegram ответственному (без него —
 * первому владельцу) — одной транзакцией. Уведомление видит только тот, у кого есть право на обращения и этот
 * контрагент; текста сообщения в Telegram нет.
 */
export function pageMessageHandler(deps: ApiDeps): RouteHandler<typeof pageMessageRoute, AppEnv> {
  return async (c) => {
    const { slug, inn } = c.req.valid('param');
    const { text } = c.req.valid('json');
    const { orgId, contractorId } = await openPage(deps, c, slug, inn);
    const inOrg = <T>(fn: (tx: Tx) => Promise<T>) =>
      withOrgContext(deps.db, { orgId, userId: null }, fn);
    if (!(await inOrg((tx) => messagesShown(tx, orgId, contractorId)))) unavailable();
    const slot = await takeRateLimit(deps.db, PAGE_MESSAGE_RATE_LIMIT, contractorId);
    if (!slot.ok) apiFail(429, 'cp_message_rate', SITE_MESSAGES.cp_message_rate);
    const [bell, templates] = await Promise.all([bellContext(deps), messageTemplates(deps.db)]);
    const today = subscriptionToday(deps);
    const line = (contractor: string) =>
      fillTemplate(botTemplate('tgCpMsg', templates.tgCpMsg), { контрагент: contractor });
    const queued = await inOrg(async (tx) => {
      // Доступ организации могли закрыть после проверки страницы: ничего не записано (п. К-24).
      if (await orgAccessClosed(tx, today)) return null;
      const cp = await siteAppealContractor(tx, contractorId);
      const added = cp && (await contractorPageMessage(tx, contractorId, text));
      if (!added) return null;
      // Двойная отправка того же текста: сообщение уже у бухгалтера, второго уведомления нет.
      if (!added.messageId) return [];
      await writeContractorPageHistory(tx, contractorId, 'page_msg');
      await bellContractor(bell, tx, contractorId, {
        event: 'cp_msg',
        appealId: added.appealId,
        messageId: added.messageId,
        text: line(cp.name),
      });
      if (!deps.telegram) return [];
      return queueStaffNotice(tx, deps, contractorId, '', async (name) => line(name), {
        kind: 'cp_msg',
        dedupeKey: `cp_msg:${added.messageId}`,
        open: {
          text: fillTemplate(botTemplate('tgBtnOpen', templates.tgBtnOpen), {}),
          url: botSiteUrl(deps, `/app/cps/appeals?appeal=${added.appealId}`),
        },
        allowed: async (employeeId) => {
          const access = await loadEmployeeAccess(tx, employeeId);
          return (
            !!access &&
            hasPermission(access.subject, 'siteAppeals') &&
            canSeeContractor(access.subject, 'cps', cp)
          );
        },
      });
    });
    if (!queued) return unavailable();
    await flushEvents(deps, orgId, queued);
    return c.json({ ok: true as const }, 200);
  };
}
