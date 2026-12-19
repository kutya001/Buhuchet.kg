import {
  bellOwnerUsers,
  contextOrgName,
  dmLinkNoticeFacts,
  dmLinksExpiring,
  enqueueTelegram,
  markDmLinkSoonSent,
  messageTemplates,
  orgIds,
  requestAuthorActive,
  telegramChatsOf,
  withOrgContext,
  type DmLinkNoticeFacts,
  type DmLinkVisitorMeta,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  botPlainText,
  botTemplate,
  DM_LINK_DAY_MAX,
  DM_LINK_SOON_DAYS,
  fillTemplate,
  formatDateRu,
  type BotMessage,
  type TelegramTemplateKey,
} from '@buhuchet/domain';
import type { ApiDeps, Job } from '../../deps';
import { putBell } from './bell';
import { botSiteUrl } from './staff-view';

/*
 * Сообщения о ссылках на дашборды «Витрины данных» (доработки 11.12.2026: дашборды в Витрине данных и
 * просмотр по ссылке, блок 5, пункт 12; этап 2; прототип v207 `dlTell`, `dlDaily`):
 *   «ссылку закрыли неверные коды» и «до конца срока 7 дней» — выдавшему и владельцам организации;
 *   «дашборд открыли по ссылке» — только выдавшему и только при «Сообщать мне об открытиях».
 *   Telegram (вид `dm_link`, кнопка «Открыть» — окно ссылки на вкладке «Ссылки») и строка колокольчика
 *   («Другое», открывает то же окно; видна владельцу и сотрудникам с правом «Выдавать ссылки на дашборды»).
 *   Без привязанного Telegram — только строка; уволенному и заблокированному — ничего. Как сообщения о
 *   токенах, переключатели уведомлений их не выключают: это защита доступа к данным организации.
 * Шаблоны и время читаются до транзакции (`dmLinkNoticeContext`): внутри неё — только `tx`.
 */

/** Шаблоны, время и адрес сайта — до транзакции. */
export interface DmLinkNoticeContext {
  readonly now: Date;
  readonly templates: Readonly<Record<string, string>>;
  readonly baseUrl: string;
}

export async function dmLinkNoticeContext(
  deps: Pick<ApiDeps, 'db' | 'clock'>,
  baseUrl: string,
): Promise<DmLinkNoticeContext> {
  return { now: deps.clock.now(), templates: await messageTemplates(deps.db), baseUrl };
}

/** Окно ссылки на вкладке «Ссылки» организации (кнопка «Открыть»); не https — кнопки нет. */
export const dmLinkSiteUrl = (baseUrl: string, linkId: string) =>
  botSiteUrl({ config: { APP_BASE_URL: baseUrl } }, `/app/dm/lnk?lnk=${linkId}`);

/** Что случилось со ссылкой. */
export type DmLinkNotice =
  | { event: 'closed' }
  | { event: 'soon'; days: number }
  | {
      event: 'opened';
      name: string;
      at: Date;
      meta: Pick<DmLinkVisitorMeta, 'device' | 'browser' | 'city'>;
    };

const TEMPLATE: Record<DmLinkNotice['event'], TelegramTemplateKey> = {
  closed: 'tgDlClosed',
  soon: 'tgDlSoon',
  opened: 'tgDlOpened',
};

/** Подстановки шаблона (`TPL_VARS` прототипа: организация, название, шаблон, дата и свои у каждого). */
export function dmLinkNoticeValues(
  org: string,
  link: Pick<DmLinkNoticeFacts, 'name' | 'templateName' | 'till'>,
  n: DmLinkNotice,
): Record<string, string | number> {
  const base = {
    организация: org,
    название: link.name,
    шаблон: link.templateName,
    дата: formatDateRu(link.till),
  };
  switch (n.event) {
    case 'closed':
      return { ...base, попыток: DM_LINK_DAY_MAX };
    case 'soon':
      return { ...base, дней: n.days };
    case 'opened': {
      const day = bishkekDate(n.at);
      const time = new Intl.DateTimeFormat('ru-RU', {
        timeZone: 'Asia/Bishkek',
        hour: '2-digit',
        minute: '2-digit',
      }).format(n.at);
      return {
        ...base,
        имя: n.name,
        время: `${formatDateRu(day)} ${time}`,
        // Как в прототипе: «ПК, Chrome».
        устройство: [n.meta.device, n.meta.browser].filter(Boolean).join(', ') || '—',
        город: n.meta.city ?? '—',
      };
    }
  }
}

/** Ключи одного сообщения (очередь — с пользователем, колокольчик — как есть). */
export const DM_LINK_NOTICE_KEYS = {
  closed: (id: string, at: Date) => `dm_lnk_closed:${id}:${at.toISOString()}`,
  soon: (id: string) => `dm_lnk_soon:${id}`,
  // «Открыли» — не чаще одного на ссылку в минуту: перезагрузки страницы контрагента не засыпают выдавшего.
  opened: (id: string, at: Date) => `dm_lnk_open:${id}:${at.toISOString().slice(0, 16)}`,
} as const;

/**
 * Сообщить о ссылке (в контексте её организации, в транзакции события): кому — по виду события, Telegram
 * с кнопкой «Открыть» и строка колокольчика. Повтор с тем же `key` ничего не добавляет.
 */
export async function notifyDmLink(
  tx: Tx,
  ctx: DmLinkNoticeContext,
  orgId: string,
  link: DmLinkNoticeFacts,
  notice: DmLinkNotice,
  key: string,
): Promise<{ queued: string[]; added: number }> {
  const by = (await requestAuthorActive(tx, link.createdBy)) ? [link.createdBy] : [];
  const to =
    notice.event === 'opened'
      ? by
      : [...new Set([...by, ...(await bellOwnerUsers(tx, orgId, null))])];
  if (!to.length) return { queued: [], added: 0 };
  const org = (await contextOrgName(tx)) ?? '';
  const tpl = (k: TelegramTemplateKey, values: Record<string, string | number>) =>
    fillTemplate(botTemplate(k, ctx.templates[k]), values);
  const text = tpl(TEMPLATE[notice.event], dmLinkNoticeValues(org, link, notice));
  const url = dmLinkSiteUrl(ctx.baseUrl, link.id);
  const message: BotMessage = {
    text,
    ...(url ? { buttons: [[{ text: tpl('tgBtnOpen', {}), url }]] } : {}),
  };
  const chats = await telegramChatsOf(tx, to);
  const queued = await enqueueTelegram(
    tx,
    to
      .filter((u) => chats.has(u))
      .map((u) => ({
        userId: u,
        chatId: chats.get(u)!,
        kind: 'dm_link' as const,
        text: botPlainText(message),
        dedupeKey: `${key}:${u}`,
        message,
      })),
    ctx.now,
  );
  const added = await putBell(
    tx,
    to.map((u) => ({
      userId: u,
      kind: 'other' as const,
      event: 'dm_link',
      target: { kind: 'dm_link' as const, id: link.id },
      need: 'dmLinks',
      text,
      eventKey: key,
    })),
    ctx.now,
  );
  return { queued, added };
}

/**
 * Ссылку только что закрыли неверные коды (`closedNow` функции ввода кода) или её открыли с «Сообщать мне
 * об открытиях»: сообщение в контексте организации ссылки отдельной транзакцией после ответа базы. Сбой
 * сообщения ответ человеку по ссылке не портит — он пишется в журнал сервера.
 */
export async function tellDmLink(
  deps: ApiDeps,
  orgId: string,
  linkId: string,
  notice: DmLinkNotice,
  key: string,
): Promise<void> {
  try {
    const ctx = await dmLinkNoticeContext(deps, deps.config.APP_BASE_URL);
    await withOrgContext(deps.db, { orgId, kind: 'job' }, async (tx) => {
      const link = await dmLinkNoticeFacts(tx, linkId);
      if (!link) return;
      if (notice.event === 'opened' && !link.notify) return;
      await notifyDmLink(tx, ctx, orgId, link, notice, key);
    });
  } catch (err) {
    deps.logger.error({ orgId, linkId, event: notice.event, err }, 'сообщение о ссылке не ушло');
  }
}

/**
 * «Витрина: срок ссылок на дашборды» — каждый день в 09:00 по Бишкеку (блок 5, пункт 12): ссылкам больше
 * чем на 7 дней, у которых до конца срока от 1 до 7 дней, — выдавшему и владельцам, один раз на ссылку
 * (`soon_sent_at`). Каждая организация — своей транзакцией в её контексте; одна упала — остальные идут
 * дальше, запуск отмечается сбоем. Отвечает, о скольких ссылках напомнили.
 */
export function dmLinkExpiryJob(baseUrl: string): Job {
  return {
    name: 'dm.link-expiry',
    cron: '0 9 * * *',
    lookbackMinutes: 24 * 60,
    async run(ctx, slot) {
      const nc = await dmLinkNoticeContext(ctx, baseUrl);
      const today = bishkekDate(slot);
      const failed: string[] = [];
      // Первая причина — в `cause` итоговой ошибки: по ней запуск отличает сбой базы (П3, 19.12.2026).
      let firstError: unknown;
      let done = 0;
      for (const orgId of await orgIds(ctx.db)) {
        try {
          done += await withOrgContext(ctx.db, { orgId, kind: 'job' }, async (tx) => {
            let n = 0;
            for (const link of await dmLinksExpiring(tx, today, DM_LINK_SOON_DAYS)) {
              if (!(await markDmLinkSoonSent(tx, link.id))) continue;
              const days = Math.round(
                (Date.parse(`${link.till}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
                  86_400_000,
              );
              await notifyDmLink(
                tx,
                nc,
                orgId,
                link,
                { event: 'soon', days },
                DM_LINK_NOTICE_KEYS.soon(link.id),
              );
              n++;
            }
            return n;
          });
        } catch (err) {
          failed.push(orgId);
          firstError ??= err;
          ctx.logger.error({ job: 'dm.link-expiry', orgId, err }, 'организация не обработана');
        }
      }
      if (failed.length) {
        throw new Error(`dm.link-expiry: не обработаны организации: ${failed.length}`, {
          cause: firstError,
        });
      }
      return done;
    },
  };
}
