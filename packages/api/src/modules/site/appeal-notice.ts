import {
  messageTemplates,
  siteAppealStaff,
  siteRecipients,
  telegramChat,
  contextOrgName,
  type SiteAppealPerson,
  type Tx,
} from '@buhuchet/db';
import {
  botPlainText,
  botTemplate,
  fillTemplate,
  loginRecipient,
  siteAppealNoticeName,
  withRecipientView,
  type BotMessage,
  type SiteAppealKind,
  type Translate,
} from '@buhuchet/domain';
import type { JobContext } from '../../deps';
import { serverTexts } from '../l10n/texts';
import { putBell } from '../telegram/bell';
import { queueEvents } from '../telegram/outbox';
import { botSiteUrl } from '../telegram/staff-view';

/*
 * Уведомление об обращении с сайта (доработки 20.12.2026, сайт П8; прототип v212 `siteApNotify`): Telegram и
 * колокольчик тем, кто выбран в «Кому приходят обращения», по умолчанию — владельцам. В сообщении — вид и имя;
 * телефон и текст — только в программе по кнопке «Открыть».
 */

/** Адрес карточки обращения на сайте (кнопка «Открыть»). */
export const appealPath = (id: string) => `/app/cps/appeals?appeal=${id}`;

/** Тексты уведомления — до транзакции (п. О-46). */
export interface AppealNoticeTexts {
  t: Translate;
  fresh: string;
  repeat: string;
  open: string;
}

export async function appealNoticeTexts(
  ctx: Pick<JobContext, 'db'> & Parameters<typeof serverTexts>[0],
): Promise<AppealNoticeTexts> {
  const [t, templates] = await Promise.all([serverTexts(ctx), messageTemplates(ctx.db)]);
  return {
    t,
    fresh: botTemplate('tgSiteNew', templates.tgSiteNew),
    repeat: botTemplate('tgSiteRepeat', templates.tgSiteRepeat),
    open: fillTemplate(botTemplate('tgBtnOpen', templates.tgBtnOpen), {}),
  };
}

/**
 * Кому уведомление (прототип `siteApRecips`): выбранные сотрудники, у кого право ещё есть, иначе владельцы. Из
 * выбранных никого не осталось (уволены, право сняли) — тоже владельцам: обращение не должно остаться незамеченным.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-217
export function appealRecipients(
  staff: readonly SiteAppealPerson[],
  chosen: readonly string[] | null,
): SiteAppealPerson[] {
  const own = chosen ? staff.filter((p) => chosen.includes(p.userId)) : [];
  return own.length ? own : staff.filter((p) => p.isOwner);
}

/**
 * Поставить уведомление в транзакции обращения (контекст организации). Одно на обращение и вид: ключи
 * `site_appeal:<номер>` и `site_appeal_rep:<номер>`. Ответ — номера строк очереди для `flushEvents`.
 */
export async function queueAppealNotice(
  ctx: Pick<JobContext, 'clock' | 'telegram'> & Parameters<typeof botSiteUrl>[0],
  tx: Tx,
  a: { id: string; kind: SiteAppealKind; name: string },
  texts: AppealNoticeTexts,
  repeat = false,
): Promise<string[]> {
  const text = fillTemplate(repeat ? texts.repeat : texts.fresh, {
    вид: texts.t(`site.ap.kind.${a.kind}`).toLowerCase(),
    имя: siteAppealNoticeName(a.name),
  });
  const people = appealRecipients(await siteAppealStaff(tx), await siteRecipients(tx));
  const event = repeat ? 'site_appeal_rep' : 'site_appeal';
  const key = `${event}:${a.id}`;
  const now = ctx.clock.now();
  await putBell(
    tx,
    people.map((p) => ({
      userId: p.userId,
      kind: 'other' as const,
      event,
      target: { kind: 'site_appeal' as const, id: a.id },
      need: 'siteAppeals' as const,
      text,
      eventKey: key,
    })),
    now,
  );
  if (!ctx.telegram) return [];
  const url = botSiteUrl(ctx, appealPath(a.id));
  const orgName = await contextOrgName(tx);
  const ids: string[] = [];
  for (const p of people) {
    const chat = await telegramChat(tx, p.userId);
    if (!chat) continue;
    const plain: BotMessage = { text, ...(url ? { buttons: [[{ text: texts.open, url }]] } : {}) };
    // Один Telegram у нескольких логинов — первой строкой «кому» (доработки 19.12.2026, П8).
    const message = chat.shared ? withRecipientView(plain, loginRecipient(orgName)) : plain;
    ids.push(
      ...(await queueEvents(
        tx,
        [
          {
            userId: p.userId,
            chatId: chat.chatId,
            kind: event,
            text: botPlainText(message),
            message,
            dedupeKey: `${key}:${p.userId}`,
          },
        ],
        now,
      )),
    );
  }
  return ids;
}
