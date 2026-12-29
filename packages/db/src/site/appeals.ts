import {
  SITE_APPEAL_KINDS,
  SITE_APPEAL_STATUSES,
  type ListQuery,
  type SiteAppealKind,
  type SiteAppealResult,
  type SiteAppealStatus,
  type SiteMessageAuthor,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client';
import {
  selectListExport,
  selectListPage,
  selectListValues,
  type ListColumns,
  type ListFrom,
  type ListPageResult,
  type ListTexts,
} from '../list';
import {
  auditLog,
  contractors,
  employees,
  orgSites,
  rolePermissions,
  roles,
  siteAppealMessages,
  siteAppeals,
  telegramLinks,
  users,
} from '../schema';
import { textLiteral } from '../sql-text';

/*
 * Обращения с сайта и сообщения контрагентов (доработки 20.12.2026, сайт П8, П9; прототип v212
 * modules/site-appeals.js). Посетитель и контрагент пишут функциями базы (миграция 0208), сотрудник читает
 * и отвечает в `withOrgContext` своей организации. Сообщение контрагента (`cp`) видит тот, кто видит этого
 * контрагента, остальные обращения — все с правом «Работать с обращениями с сайта» (право проверяет API).
 */

/* ═════════════ Посетитель сайта и страница контрагента ═════════════ */

export type SiteAppealOutcome = 'new' | 'merged' | 'spam' | 'demo' | 'closed';

/**
 * «Написать нам»: новое обращение или дописано к незакрытому за сутки (`app.site_appeal_add`); прежнее закрыто —
 * новое, с уведомлением (миграция 0221). Звать в контексте организации сайта без пользователя: уведомления ставятся той же транзакцией.
 */
export async function siteAppealAdd(
  tx: Tx,
  o: {
    kind: Exclude<SiteAppealKind, 'cp'>;
    name: string;
    phone: string;
    tg: string | null;
    firm: string | null;
    needs: readonly string[];
    body: string;
    ipHash: string;
    today: string;
  },
): Promise<{ outcome: SiteAppealOutcome; id: string | null }> {
  const needs = o.needs.length
    ? sql`array[${sql.join(
        o.needs.map((n) => sql`${n}`),
        sql`, `,
      )}]::text[]`
    : sql`'{}'::text[]`;
  const [row] = await tx.execute<{ outcome: SiteAppealOutcome; appeal_id: string | null }>(
    sql`select * from app.site_appeal_add(${o.kind}, ${o.name}, ${o.phone}, ${o.tg}, ${o.firm},
      ${needs}, ${o.body}, ${o.ipHash}, ${o.today}::date)`,
  );
  return { outcome: row!.outcome, id: row!.appeal_id };
}

/**
 * «Написать бухгалтеру» со страницы контрагента (`app.contractor_page_message`); страницы нет — null; тот же текст
 * второй раз за минуту (двойная отправка) — `messageId` null, ничего не записано.
 */
export async function contractorPageMessage(
  tx: Tx,
  contractorId: string,
  body: string,
): Promise<{ appealId: string; messageId: string | null } | null> {
  const [row] = await tx.execute<{ appeal_id: string; message_id: string | null }>(
    sql`select * from app.contractor_page_message(${contractorId}::uuid, ${body})`,
  );
  return row ? { appealId: row.appeal_id, messageId: row.message_id } : null;
}

/** Раздел «Сообщения» страницы контрагента: последние `limit` сообщений по порядку и сколько всего. */
export async function contractorPageMessages(
  tx: Tx,
  contractorId: string,
  limit: number,
): Promise<{
  total: number;
  answers: number;
  items: { id: string; mine: boolean; by: string | null; at: Date; text: string }[];
}> {
  const where = and(eq(siteAppeals.contractorId, contractorId), eq(siteAppeals.kind, 'cp'));
  const rows = await tx
    .select({
      id: siteAppealMessages.id,
      author: siteAppealMessages.author,
      by: employees.fullName,
      at: siteAppealMessages.createdAt,
      text: siteAppealMessages.body,
      total: sql<number>`(count(*) over ())::int`,
      answers: sql<number>`(count(*) filter (where ${siteAppealMessages.author} = 'staff') over ())::int`,
    })
    .from(siteAppealMessages)
    .innerJoin(siteAppeals, eq(siteAppeals.id, siteAppealMessages.appealId))
    .leftJoin(employees, eq(employees.userId, siteAppealMessages.userId))
    .where(where)
    .orderBy(sql`${siteAppealMessages.createdAt} desc`, sql`${siteAppealMessages.id} desc`)
    .limit(limit);
  return {
    total: rows[0]?.total ?? 0,
    answers: rows[0]?.answers ?? 0,
    items: rows
      .map((r) => ({
        id: r.id,
        mine: r.author === 'client',
        by: r.author === 'staff' ? r.by : null,
        at: r.at,
        text: r.text,
      }))
      .reverse(),
  };
}

/** Просмотр сайта — в счётчик дня (`app.site_view_add`); сайт не виден — ничего. */
export async function siteViewAdd(db: Db, slug: string, today: string): Promise<void> {
  await db.execute(sql`select app.site_view_add(${slug}, ${today}::date)`);
}

/** Прежний адрес сайта: новый адрес, пока 90 дней не вышли и сайт виден; иначе null. */
export async function siteMoved(db: Db, slug: string, today: string): Promise<string | null> {
  const [row] = await db.execute<{ slug: string | null }>(
    sql`select app.site_moved(${slug}, ${today}::date) as slug`,
  );
  return row?.slug ?? null;
}

/* ═════════════ Сотрудник: «Контрагенты» → «Обращения с сайта» ═════════════ */

/** Чьи сообщения контрагентов видны: условие области группы «Контрагенты», `false` — ничьи. */
export interface SiteAppealViewer {
  cps: SQL | undefined | false;
}

export interface SiteAppealRow {
  id: string;
  kind: SiteAppealKind;
  name: string;
  firm: string | null;
  phone: string | null;
  text: string;
  repeats: number;
  status: SiteAppealStatus;
  result: SiteAppealResult | null;
  responsible: string | null;
  contractorId: string | null;
  createdAt: Date;
  version: number;
}

const a = siteAppeals;

/** Кто написал: у сообщения контрагента — его название сейчас. */
const WHO = sql<string>`coalesce(${contractors.name}, ${a.name})`;
/** Текст списка: у переписки — последнее сообщение (прототип `sapLast`). */
const LAST_TEXT = sql<string>`case when ${a.kind} = 'cp' then coalesce((
    select m.body from ${siteAppealMessages} m where m.appeal_id = ${a.id}
    order by m.created_at desc, m.id desc limit 1), ${a.body}) else ${a.body} end`;
const REPEATS = sql<number>`jsonb_array_length(${a.repeats})`;

const labelCase = (value: SQL, codes: readonly string[], key: string, t: ListTexts) =>
  sql`case ${value} ${sql.join(
    codes.map((c) => sql`when ${textLiteral(c)} then ${t(`${key}.${c}`)}`),
    sql` `,
  )} else '' end`;
const orderCase = (value: SQL, codes: readonly string[]) =>
  sql`case ${value} ${sql.join(
    codes.map((c, i) => sql`when ${textLiteral(c)} then ${sql.raw(String(i))}`),
    sql` `,
  )} end`;

/** Столбцы списка (прототип `renderAppeals`): «Когда», «Вид», «Имя», «Телефон», «Текст», «Статус», «Ответственный». */
function appealColumns(t: ListTexts): ListColumns {
  return {
    at: { type: 'datetime', label: 'site.ap.col.at', value: a.createdAt },
    kind: {
      type: 'enum',
      label: 'site.ap.col.kind',
      value: a.kind,
      display: labelCase(sql`${a.kind}`, SITE_APPEAL_KINDS, 'site.ap.kind', t),
      sort: { value: orderCase(sql`${a.kind}`, SITE_APPEAL_KINDS), text: false },
    },
    name: { type: 'text', label: 'site.ap.col.name', value: WHO },
    phone: { type: 'text', label: 'site.ap.col.phone', value: a.phone, compact: true },
    text: { type: 'text', label: 'site.ap.col.text', value: LAST_TEXT },
    st: {
      type: 'enum',
      label: 'site.ap.col.st',
      value: a.status,
      display: labelCase(sql`${a.status}`, SITE_APPEAL_STATUSES, 'site.ap.st', t),
      sort: { value: orderCase(sql`${a.status}`, SITE_APPEAL_STATUSES), text: false },
    },
    resp: {
      type: 'enum',
      label: 'site.ap.col.resp',
      value: sql`coalesce(${employees.shortName}, '')`,
    },
  };
}

const NATURAL = [a.createdAt, a.id];
const DEFAULT_SORT = { key: 'at', dir: 'desc' } as const;

const seen = (viewer: SiteAppealViewer): SQL | undefined => {
  if (viewer.cps === undefined) return undefined;
  if (viewer.cps === false) return sql`${a.kind} <> 'cp'`;
  return or(sql`${a.kind} <> 'cp'`, viewer.cps);
};

const appealFrom =
  (tx: Tx): ListFrom =>
  (fields) =>
    tx
      .select(fields)
      .from(a)
      .leftJoin(contractors, eq(contractors.id, a.contractorId))
      .leftJoin(employees, eq(employees.userId, a.responsibleId))
      .$dynamic();

export async function listSiteAppeals(
  tx: Tx,
  viewer: SiteAppealViewer,
  query: ListQuery,
  t: ListTexts,
): Promise<ListPageResult<SiteAppealRow>> {
  return selectListPage({
    query,
    columns: appealColumns(t),
    natural: NATURAL,
    defaultSort: DEFAULT_SORT,
    scope: seen(viewer),
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({
          id: a.id,
          kind: a.kind,
          name: WHO,
          firm: a.firm,
          phone: a.phone,
          text: LAST_TEXT,
          repeats: REPEATS,
          status: a.status,
          result: a.result,
          responsible: employees.shortName,
          contractorId: a.contractorId,
          createdAt: a.createdAt,
          version: a.version,
          ...window,
        })
        .from(a)
        .leftJoin(contractors, eq(contractors.id, a.contractorId))
        .leftJoin(employees, eq(employees.userId, a.responsibleId))
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: appealFrom(tx),
  });
}

export function listSiteAppealValues(
  tx: Tx,
  viewer: SiteAppealViewer,
  key: string,
  t: ListTexts,
  q?: string,
) {
  return selectListValues({
    columns: appealColumns(t),
    key,
    scope: seen(viewer),
    from: appealFrom(tx),
    q,
  });
}

export function exportSiteAppeals(
  tx: Tx,
  viewer: SiteAppealViewer,
  query: ListQuery,
  keys: readonly string[],
  t: ListTexts,
) {
  return selectListExport({
    query,
    columns: appealColumns(t),
    keys,
    natural: NATURAL,
    defaultSort: DEFAULT_SORT,
    scope: seen(viewer),
    from: appealFrom(tx),
  });
}

/** Числа плашек «Новые» и «В работе» (и счётчик вкладки). */
export async function siteAppealCounts(
  tx: Tx,
  viewer: SiteAppealViewer,
): Promise<{ new: number; work: number }> {
  const [row] = await tx
    .select({
      new: sql<number>`(count(*) filter (where ${a.status} = 'new'))::int`,
      work: sql<number>`(count(*) filter (where ${a.status} = 'work'))::int`,
    })
    .from(a)
    .leftJoin(contractors, eq(contractors.id, a.contractorId))
    .where(and(inArray(a.status, ['new', 'work']), seen(viewer)));
  return row ?? { new: 0, work: 0 };
}

/** Повтор с того же телефона за сутки, дописанный к обращению. */
export interface SiteAppealRepeat {
  at: string;
  kind: string;
  name: string;
  body: string;
  needs: string[];
  firm: string | null;
  tg: string | null;
}

export interface SiteAppealCard extends SiteAppealRow {
  /** Имя, как его написал посетитель (для приветствия WhatsApp). */
  ownName: string;
  tg: string | null;
  needs: string[];
  note: string;
  responsibleId: string | null;
  more: SiteAppealRepeat[];
  createdContractorId: string | null;
  closedAt: Date | null;
}

/** Обращение; не видно вошедшему или нет такого — null. `lock` — под блокировкой строки до конца транзакции. */
export async function getSiteAppeal(
  tx: Tx,
  viewer: SiteAppealViewer,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<SiteAppealCard | null> {
  const q = tx
    .select({
      id: a.id,
      kind: a.kind,
      name: WHO,
      ownName: a.name,
      firm: a.firm,
      phone: a.phone,
      tg: a.tg,
      needs: a.needs,
      text: a.body,
      note: a.note,
      status: a.status,
      result: a.result,
      responsible: employees.shortName,
      responsibleId: a.responsibleId,
      contractorId: a.contractorId,
      createdContractorId: a.createdContractorId,
      more: a.repeats,
      closedAt: a.closedAt,
      createdAt: a.createdAt,
      version: a.version,
    })
    .from(a)
    .leftJoin(contractors, eq(contractors.id, a.contractorId))
    .leftJoin(employees, eq(employees.userId, a.responsibleId))
    .where(and(eq(a.id, id), seen(viewer)));
  const [row] = lock ? await q.for('update', { of: a }) : await q;
  if (!row) return null;
  const more = row.more as unknown as SiteAppealRepeat[];
  return { ...row, more, repeats: more.length };
}

export interface SiteAppealMessageRow {
  id: string;
  author: SiteMessageAuthor;
  by: string | null;
  text: string;
  at: Date;
}

/** Переписка обращения «От клиента» по порядку (последние 200). */
export async function siteAppealThread(tx: Tx, appealId: string): Promise<SiteAppealMessageRow[]> {
  const rows = await tx
    .select({
      id: siteAppealMessages.id,
      author: siteAppealMessages.author,
      by: employees.shortName,
      text: siteAppealMessages.body,
      at: siteAppealMessages.createdAt,
    })
    .from(siteAppealMessages)
    .leftJoin(employees, eq(employees.userId, siteAppealMessages.userId))
    .where(eq(siteAppealMessages.appealId, appealId))
    .orderBy(sql`${siteAppealMessages.createdAt} desc`, sql`${siteAppealMessages.id} desc`)
    .limit(200);
  return rows.reverse();
}

/** «История» карточки: последние 100 записей, новые сначала. */
export async function siteAppealHistory(
  tx: Tx,
  appealId: string,
): Promise<{ at: Date; action: string; by: string | null; value: string | null }[]> {
  return tx
    .select({
      at: auditLog.at,
      action: auditLog.action,
      by: employees.shortName,
      // Итог закрытия или новый ответственный — первое изменение записи.
      value: sql<string | null>`${auditLog.changes} -> 0 ->> 'to'`,
    })
    .from(auditLog)
    .leftJoin(employees, eq(employees.userId, auditLog.actorUserId))
    .where(and(eq(auditLog.entity, 'site_appeal'), eq(auditLog.entityId, appealId)))
    .orderBy(sql`${auditLog.at} desc`, sql`${auditLog.id} desc`)
    .limit(100);
}

/** Поля, которые меняет сотрудник; версию и «кто изменил» ставит `patchSiteAppeal`. */
export type SiteAppealPatch = Partial<
  Pick<
    typeof siteAppeals.$inferInsert,
    'status' | 'result' | 'responsibleId' | 'note' | 'closedAt' | 'createdContractorId'
  >
>;

/** Записать обращение с новой версией (строка уже под блокировкой `getSiteAppeal({ lock: true })`). */
export async function patchSiteAppeal(tx: Tx, id: string, patch: SiteAppealPatch): Promise<void> {
  await tx
    .update(a)
    .set({
      ...patch,
      updatedBy: sql`app.current_user_id()`,
      updatedAt: sql`now()`,
      version: sql`${a.version} + 1`,
    })
    .where(eq(a.id, id));
}

/** Ответ сотрудника контрагенту — в переписку обращения. */
export async function insertSiteAppealAnswer(
  tx: Tx,
  o: { appealId: string; userId: string; body: string },
): Promise<void> {
  await tx.insert(siteAppealMessages).values({
    appealId: o.appealId,
    author: 'staff',
    userId: o.userId,
    body: o.body,
    // Порядок переписки — по времени записи, а не начала транзакции.
    createdAt: sql`clock_timestamp()`,
  });
}

/** «Спам»: телефону закрыта форма сайта (`true`) или снова открыта (`app.site_spam_phone`). */
export async function siteSpamPhone(tx: Tx, phone: string, on: boolean): Promise<void> {
  await tx.execute(sql`select app.site_spam_phone(${phone}, ${on})`);
}

/** Сотрудник, который может работать с обращениями: действующий владелец или с правом `siteAppeals`. */
export interface SiteAppealPerson {
  employeeId: string;
  userId: string;
  name: string;
  shortName: string;
  isOwner: boolean;
  /** Подключён Telegram: остальным — только колокольчик. */
  telegram: boolean;
}

/**
 * Кого назначить ответственным и кому можно слать уведомления (прототип `sapStaff`): действующие незаблокированные
 * владельцы и сотрудники с правом «Работать с обращениями с сайта», по имени.
 */
export async function siteAppealStaff(tx: Tx): Promise<SiteAppealPerson[]> {
  return tx
    .select({
      employeeId: employees.id,
      userId: employees.userId,
      name: employees.fullName,
      shortName: employees.shortName,
      isOwner: roles.isOwner,
      telegram: sql<boolean>`${telegramLinks.userId} is not null and ${telegramLinks.botStoppedAt} is null`,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .leftJoin(telegramLinks, eq(telegramLinks.userId, employees.userId))
    .where(
      and(
        eq(employees.active, true),
        eq(users.blocked, false),
        or(
          eq(roles.isOwner, true),
          // Право группы действует вместе с её «Просматривать контрагентов» (`hasPermission`).
          sql`(select count(*) from ${rolePermissions} p where p.role_id = ${roles.id}
            and p.permission_id in ('siteAppeals', 'cpView')) = 2`,
        ),
      ),
    )
    .orderBy(asc(employees.fullName), asc(employees.id));
}

/** Имя контрагента обращения и его ответственный: показывать ли ссылку на карточку, решает область права. */
export async function siteAppealContractor(
  tx: Tx,
  id: string,
): Promise<{ name: string; responsibleEmployeeId: string | null } | null> {
  const [row] = await tx
    .select({ name: contractors.name, responsibleEmployeeId: contractors.responsibleEmployeeId })
    .from(contractors)
    .where(eq(contractors.id, id));
  return row ?? null;
}

/** «Кому приходят обращения» из настроек сайта: null — владельцам. */
export async function siteRecipients(tx: Tx): Promise<string[] | null> {
  const [row] = await tx.select({ ids: orgSites.recipients }).from(orgSites);
  return row?.ids ?? null;
}

/* ═════════════ Повторное уведомление и уборка (задачи по расписанию) ═════════════ */

/** Организации с «Новыми» обращениями старше `before` без повторного уведомления. */
export async function siteAppealRepeatOrgs(db: Db, before: Date): Promise<string[]> {
  const rows = await db.execute<{ org: string }>(
    sql`select app.site_appeal_repeat_orgs(${before.toISOString()}::timestamptz) as org`,
  );
  return rows.map((r) => r.org);
}

/** «Новые» обращения с сайта организации контекста, о которых ещё не напоминали, — старые сначала. */
export async function siteAppealsToRepeat(
  tx: Tx,
): Promise<{ id: string; kind: SiteAppealKind; name: string; createdAt: Date }[]> {
  return tx
    .select({ id: a.id, kind: a.kind, name: a.name, createdAt: a.createdAt })
    .from(a)
    .where(and(eq(a.status, 'new'), sql`${a.kind} <> 'cp'`, sql`${a.repeatAt} is null`))
    .orderBy(asc(a.createdAt), asc(a.id))
    .limit(200);
}

/** Отметить повтор; false — его уже отметил другой запуск. */
export async function siteAppealRepeatMark(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx.execute<{ ok: boolean }>(
    sql`select app.site_appeal_repeat_mark(${id}::uuid) as ok`,
  );
  return row?.ok === true;
}

/** Уборка сайтов раз в сутки (`app.site_cleanup`): сколько закрытых обращений удалено. */
export async function siteCleanup(db: Db): Promise<number> {
  const [row] = await db.execute<{ n: number | string }>(sql`select app.site_cleanup() as n`);
  return Number(row?.n ?? 0);
}
