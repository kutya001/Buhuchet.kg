import type { BotMessage, IsoDate, YearMonth } from '@buhuchet/domain';
import { and, asc, eq, isNotNull, lt, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import {
  enableContractorPage,
  getContractorPage,
  writeContractorPageHistory,
} from '../contractor-page/contractor-page';
import {
  contractorContacts,
  contractorPages,
  contractors,
  contractorTariffs,
  contractorTelegramLinks,
  contractorTelegramMessages,
} from '../schema';
import { contractorLists } from './contractor-lists';
import { writeContractorNotes } from './contractors';
import { dateOfMonth } from './service-periods';

/*
 * «Перерегистрация (новый ИНН)» (доработки 26.12.2026, П6; прототип modules/rereg.js): новая карточка вместо
 * старой. `previous_contractor_id` новой ведёт на старую, `closing_month` старой — последний месяц обслуживания,
 * пока она ждёт архива: в это время пара занимает одно место (`app.org_usage`, миграция 0217). Права и область
 * проверяет вызывающий; старую карточку он уже заблокировал (`lockContractor`).
 */

/** Старая карточка после перерегистрации: у неё есть новая. Запрос — из `contractors`. */
export const REREGISTERED = sql<boolean>`exists (select 1 from contractors rn where rn.previous_contractor_id = "contractors"."id")`;

export interface ReregLink {
  id: string;
  name: string;
  archived: boolean;
}

/** Вторая карточка пары — только в области сотрудника (`scope`), иначе null. */
export async function reregLinks(
  tx: Tx,
  id: string,
  scope: SQL | undefined,
): Promise<{ previous: ReregLink | null; next: ReregLink | null; closingMonth: YearMonth | null }> {
  const [self] = await tx
    .select({ previous: contractors.previousContractorId, closing: contractors.closingMonth })
    .from(contractors)
    .where(eq(contractors.id, id));
  const link = async (where: SQL): Promise<ReregLink | null> => {
    const [row] = await tx
      .select({
        id: contractors.id,
        name: contractors.name,
        archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
      })
      .from(contractors)
      .where(and(where, scope));
    return row ?? null;
  };
  return {
    previous: self?.previous ? await link(eq(contractors.id, self.previous)) : null,
    next: await link(eq(contractors.previousContractorId, id)),
    closingMonth: self?.closing ? self.closing.slice(0, 7) : null,
  };
}

/** Новая карточка этой старой — без области: «Уже перерегистрирован» и удаление связанной. */
export async function reregNextOf(
  tx: Tx,
  id: string,
): Promise<{ id: string; name: string; archived: boolean } | null> {
  return (await reregLinks(tx, id, undefined)).next;
}

/** Карточка сама создана перерегистрацией, и её прежняя ещё ждёт архива (второго места не занимает). */
export async function reregPreviousWaits(tx: Tx, id: string): Promise<boolean> {
  const old = alias(contractors, 'old');
  const rows = await tx
    .select({ id: old.id })
    .from(contractors)
    .innerJoin(old, eq(old.id, contractors.previousContractorId))
    .where(
      and(eq(contractors.id, id), isNotNull(old.closingMonth), ne(old.serviceStatus, 'archived')),
    );
  return rows.length > 0;
}

/** Ставка старой карточки — действующая, а без неё ближайшая будущая. */
export async function reregTariff(tx: Tx, id: string, today: IsoDate) {
  const rows = await tx
    .select({
      amount: contractorTariffs.amount,
      period: contractorTariffs.period,
      validFrom: contractorTariffs.validFrom,
    })
    .from(contractorTariffs)
    .where(eq(contractorTariffs.contractorId, id))
    .orderBy(asc(contractorTariffs.validFrom), asc(contractorTariffs.createdAt));
  return rows.filter((r) => r.validFrom <= today).at(-1) ?? rows[0] ?? null;
}

/** Подключённые чаты Telegram карточки — их переносит галочка окна. */
export async function reregChats(
  tx: Tx,
  id: string,
  lock = false,
): Promise<(typeof contractorTelegramLinks.$inferSelect)[]> {
  const q = tx
    .select()
    .from(contractorTelegramLinks)
    .where(
      and(eq(contractorTelegramLinks.contractorId, id), eq(contractorTelegramLinks.status, 'on')),
    )
    .orderBy(asc(contractorTelegramLinks.requestedAt), asc(contractorTelegramLinks.id));
  return lock ? q.for('update') : q;
}

/** Связать карточки и перенести список контактов: у основного — имя и телефон новой формы. */
export async function linkRereg(
  tx: Tx,
  o: { orgId: string; oldId: string; newId: string; closing: YearMonth | null; oneSum: boolean },
): Promise<void> {
  await tx
    .update(contractors)
    .set({ previousContractorId: o.oldId, oneSum: o.oneSum })
    .where(eq(contractors.id, o.newId));
  if (o.closing) {
    await tx
      .update(contractors)
      .set({
        closingMonth: dateOfMonth(o.closing),
        version: sql`${contractors.version} + 1`,
        updatedAt: sql`now()`,
        updatedBy: sql`app.current_user_id()`,
      })
      .where(eq(contractors.id, o.oldId));
  }
  const { contacts } = await contractorLists(tx, o.oldId);
  const main = contacts.find((x) => x.isMain);
  if (main && (main.title || main.email)) {
    await tx
      .update(contractorContacts)
      .set({ title: main.title, email: main.email })
      .where(and(eq(contractorContacts.contractorId, o.newId), contractorContacts.isMain));
  }
  const rest = contacts.filter((x) => !x.isMain);
  if (rest.length) {
    await tx.insert(contractorContacts).values(
      rest.map((x) => ({
        orgId: o.orgId,
        contractorId: o.newId,
        name: x.name,
        title: x.title,
        phone: x.phone,
        email: x.email,
        isMain: false,
        createdAt: x.createdAt,
        createdBy: sql`app.current_user_id()`,
        updatedBy: sql`app.current_user_id()`,
      })),
    );
  }
}

/** Чат новой карточки, которому уйдёт сообщение. */
export interface MovedChat {
  linkId: string;
  chatId: number;
  name: string;
}

/**
 * Чаты Telegram переходят к новой карточке сразу (прототип `reregMoveTg`): у старой подключение закрывается, у
 * новой появляется своё. Страница старой была включена — у новой включается своя с новым кодом `code` и теми же
 * скрытыми разделами; уже включённая страница новой не меняется.
 */
export async function moveReregChats(
  tx: Tx,
  o: {
    orgId: string;
    oldId: string;
    newId: string;
    code: string;
    texts: { moved: (names: string) => string; got: (names: string) => string };
  },
): Promise<MovedChat[]> {
  // Страница — первой: решения по чатам одного контрагента идут по одному (`decideContractorTelegram`).
  const [page] = await tx
    .select()
    .from(contractorPages)
    .where(eq(contractorPages.contractorId, o.oldId))
    .for('update');
  const chats = await reregChats(tx, o.oldId, true);
  if (!chats.length) return [];
  if (page?.enabled && !(await getContractorPage(tx, o.newId))) {
    await enableContractorPage(tx, o.newId, o.code);
    await tx
      .update(contractorPages)
      .set({
        hiddenSections: page.hiddenSections,
        filesUpload: page.filesUpload,
        tgDebtOff: page.tgDebtOff,
      })
      .where(eq(contractorPages.contractorId, o.newId));
  }
  // Подключения создаёт только база (миграции 0124 и 0218): роль приложения строк не вставляет.
  const fresh = await tx.execute<{ link_id: string; chat_id: string; name: string }>(
    sql`select * from app.contractor_telegram_move(${o.oldId}, ${o.newId})`,
  );
  const names = chats.map((x) => x.name).join(', ');
  for (const x of chats) {
    await writeContractorPageHistory(tx, o.oldId, 'page_tg_off', {
      changes: [{ field: 'telegram', from: x.name, to: null }],
    });
    await writeContractorPageHistory(tx, o.newId, 'page_tg_on', {
      changes: [{ field: 'telegram', from: null, to: x.name }],
    });
  }
  await writeContractorNotes(tx, o.oldId, [o.texts.moved(names)]);
  await writeContractorNotes(tx, o.newId, [o.texts.got(names)]);
  return fresh.map((x) => ({ linkId: x.link_id, chatId: Number(x.chat_id), name: x.name }));
}

/** «Оставить в работе»: старая карточка больше не ждёт архива и занимает своё место. */
export async function keepReregOld(tx: Tx, id: string): Promise<void> {
  await tx
    .update(contractors)
    .set({
      closingMonth: null,
      version: sql`${contractors.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(contractors.id, id));
}

/** Старые карточки, у которых последний месяц обслуживания прошёл: пора в архив. */
export async function dueReregs(
  tx: Tx,
  month: YearMonth,
): Promise<{ id: string; closing: YearMonth; next: string | null }[]> {
  const next = alias(contractors, 'rereg_next');
  const rows = await tx
    .select({ id: contractors.id, closing: contractors.closingMonth, next: next.name })
    .from(contractors)
    .leftJoin(next, eq(next.previousContractorId, contractors.id))
    .where(
      and(
        isNotNull(contractors.closingMonth),
        lt(contractors.closingMonth, dateOfMonth(month)),
        ne(contractors.serviceStatus, 'archived'),
      ),
    )
    .orderBy(contractors.id);
  return rows.map((r) => ({ id: r.id, closing: r.closing!.slice(0, 7), next: r.next }));
}

/** Сообщения о переходе чата, которые не ушли из-за Telegram: задача повторит (до `maxAttempts` попыток). */
export async function unsentMovedMessages(
  tx: Tx,
  maxAttempts: number,
): Promise<{ id: string; chatId: number; message: BotMessage; contractor: string }[]> {
  const m = contractorTelegramMessages;
  return tx
    .select({ id: m.id, chatId: m.chatId, message: m.payload, contractor: contractors.name })
    .from(m)
    .innerJoin(contractors, eq(contractors.id, m.contractorId))
    .innerJoin(contractorTelegramLinks, eq(contractorTelegramLinks.id, m.linkId))
    .where(
      and(
        eq(m.kind, 'moved'),
        sql`${m.messageId} is null`,
        lt(m.attempts, maxAttempts),
        // Только что записанное сейчас отправляет сам метод.
        sql`${m.createdAt} between now() - interval '3 days' and now() - interval '10 minutes'`,
        eq(contractorTelegramLinks.status, 'on'),
      ),
    )
    .orderBy(m.createdAt);
}
