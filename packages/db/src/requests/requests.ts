import {
  auditActorName,
  REQUEST_DICT_FORMS,
  REQUEST_KINDS,
  REQUEST_SHOWN_STATUS_CODES,
  type AdminRequestTabCode,
  type MyRequestPlateCode,
  type ListQuery,
  type RequestDictForm,
  type RequestKind,
  type RequestStatus,
  type RequestWhere,
} from '@buhuchet/domain';
import { and, asc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import { writeHistory } from '../history';
import {
  auditActorValue,
  selectListExport,
  selectListPage,
  selectListValues,
  type ListColumns,
  type ListFrom,
  type ListPageResult,
  type ListTexts,
} from '../list';
import {
  listAuthorities,
  listBanks,
  listDueChangeReasons,
  listReportBases,
  listReportTypes,
  listTaskCategories,
  listTaxBenefits,
  listTaxOffices,
} from '../platform-dicts/platform-dicts';
import {
  dictChangeRequests,
  dmTemplates,
  employees,
  gkedItems,
  requestMessages,
  requestNotes,
  requestShots,
  users,
} from '../schema';
import { listTaxes } from '../money/taxes';
import { textLiteral } from '../sql-text';

/*
 * Запросы пользователей администратору платформы (доработки 28.11.2026: запросы пользователей
 * администратору, этап 2; прототип v169 modules/requests.js). Правила — `@buhuchet/domain`
 * (requests/rules.ts); здесь — запись и чтение.
 *   Организация — в `withOrgContext` вошедшего: отправить, «Мои запросы», карточка, сообщение,
 *   «Отозвать», «Прочитано». Кто видит запрос (блок 4, пункт 4): «Добавить в справочник» — все сотрудники,
 *   вопрос, ошибку и опечатку — автор и владелец; невидимый запрос — как чужой организации («не найден»).
 *   «Заметок» организация не получает ни одной функцией этого файла.
 *   Админка → «Запросы» — список всех организаций (`app.admin_requests`, `withUserContext`
 *   администратора), карточка и действия — в `withOrgContext` организации запроса от имени
 *   администратора платформы (политики и триггер пропускают только его).
 */

/**
 * Кто смотрит (организация): вошедший, владелец ли он и есть ли право «Смотреть витрину данных» —
 * запросы «Попросить шаблон» (форма `dm`) видны только с ним, как и само «Попросить шаблон» (этап 2, П7
 * пакета 20.11). «Справочники» в организации видят все.
 */
export interface RequestViewer {
  userId: string;
  owner: boolean;
  dm: boolean;
}

const r = dictChangeRequests;

/** Видит ли вошедший запрос (`requestVisible` домена): условие на `dict_change_requests`. */
export function requestSeen(viewer: Pick<RequestViewer, 'owner' | 'dm'>): SQL {
  const dm = viewer.dm ? sql`true` : sql`${r.formId} is distinct from 'dm'`;
  return viewer.owner
    ? dm
    : sql`(${r.kind} = 'dict' and ${dm} or ${r.createdBy} = app.current_user_id())`;
}

/**
 * Столбец запроса внутри подзапроса: в `select … from dict_change_requests` без соединений drizzle пишет
 * столбец без имени таблицы, и в подзапросе `"created_by"` или `"id"` достались бы его же таблице
 * (`employees.created_by`, `request_messages.id`).
 */
const outer = (column: string): SQL => sql.raw(`"dict_change_requests"."${column}"`);

/** Последнее сообщение ленты: от администратора ли и кто написал (краткое ФИО). */
const LAST_BY_ADMIN = sql<boolean | null>`(select m.by_admin from ${requestMessages} m
  where m.request_id = ${outer('id')} order by m.n desc limit 1)`;
const LAST_BY_NAME = sql<string | null>`(select e.short_name from ${requestMessages} m
  left join ${employees} e on e.user_id = m.author_user_id
  where m.request_id = ${outer('id')} order by m.n desc limit 1)`;
const AUTHOR_NAME = sql<
  string | null
>`(select e.short_name from ${employees} e where e.user_id = ${outer('created_by')})`;
const MAX_N = sql<number>`(select coalesce(max(m.n), 0) from ${requestMessages} m where m.request_id = ${outer('id')})`;

/**
 * Непрочитанный ответ у автора (`requestUnread`, сторона автора): сообщение или решение администратора
 * после последнего прочитанного, кроме «Взят в работу»; только своему запросу.
 */
const UNREAD_AUTHOR = sql<boolean>`(${outer('created_by')} = app.current_user_id() and exists (
  select 1 from ${requestMessages} m where m.request_id = ${outer('id')} and m.n > ${outer('read_author')}
    and m.by_admin and not (m.kind = 'st' and m.to_status = 'in_work')))`;

/** Статус на экране организации: «Ждёт вашего ответа» — автору, «Ждёт ответа автора» — остальным. */
const STATUS_SHOWN = sql<string>`case when ${r.status} = 'in_work' and ${r.wait}
  then case when ${r.createdBy} = app.current_user_id() then 'wait_you' else 'wait_author' end
  else ${r.status} end`;

/** Плашки «Моих запросов» (прототип `REQ_F`). */
export type MyRequestPlate = MyRequestPlateCode;

const PLATE_SQL: Record<MyRequestPlate, SQL> = {
  open: sql`${r.status} in ('new', 'in_work')`,
  wait: sql`(${r.status} = 'in_work' and ${r.wait} and ${r.createdBy} = app.current_user_id())`,
  closed: sql`${r.status} not in ('new', 'in_work')`,
};

/** Статусы экрана: коды словаря `rq.st.<код>` (прототип `REQ_ST`). */
const REQUEST_SHOWN_STATUSES = REQUEST_SHOWN_STATUS_CODES;

const labelCase = (
  value: SQL,
  codes: readonly string[],
  key: (c: string) => string,
  t: ListTexts,
) =>
  sql`case ${value} ${sql.join(
    codes.map((c) => sql`when ${textLiteral(c)} then ${t(key(c))}`),
    sql` `,
  )} else ${value} end`;

const orderCase = (value: SQL, codes: readonly string[]) =>
  sql`case ${value} ${sql.join(
    codes.map((c, i) => sql`when ${textLiteral(c)} then ${sql.raw(String(i))}`),
    sql` `,
  )} end`;

/** Справочник запроса «Добавить в справочник»: у «Другое» — из поля формы, иначе — по форме. */
const dictValue = (form: SQL, formId: SQL) =>
  sql<string>`case when ${formId} = 'other' then coalesce(${form} ->> 'dict', '') else coalesce(${formId}, '') end`;
const dictDisplay = (form: SQL, formId: SQL, t: ListTexts) =>
  sql<string>`case when ${formId} = 'other' then coalesce(${form} ->> 'dict', '') else ${labelCase(
    sql`${formId}`,
    REQUEST_DICT_FORMS.filter((f) => f !== 'other'),
    (f) => `rq.form.${f}.dict`,
    t,
  )} end`;

/** «Последнее сообщение»: кто и когда (по Бишкеку). */
const lastDisplay = (byAdmin: SQL, byName: SQL, authorName: SQL, at: SQL, t: ListTexts) =>
  sql<string>`concat_ws(', ', case when ${byAdmin} then ${t('rq.admin')} else coalesce(${byName}, ${authorName}) end,
    to_char(${at} at time zone 'Asia/Bishkek', 'DD.MM.YYYY HH24:MI'))`;

/**
 * Столбцы «Моих запросов» (прототип `reqCols(false)`): «№», «Дата», «Вид», «Тема», «Статус»,
 * «Последнее сообщение» (сначала с непрочитанным ответом, потом по времени), скрытые «Отправил», «Справочник» и «Где».
 */
export function myRequestColumns(t: ListTexts): ListColumns {
  return {
    no: { type: 'int', label: 'rq.col.no', value: r.no },
    at: { type: 'date', label: 'rq.col.at', value: r.createdAt },
    kind: {
      type: 'enum',
      label: 'rq.col.kind',
      value: r.kind,
      display: labelCase(sql`${r.kind}`, REQUEST_KINDS, (k) => `rq.kind.${k}`, t),
      sort: { value: orderCase(sql`${r.kind}`, REQUEST_KINDS), text: false },
    },
    topic: { type: 'text', label: 'rq.col.topic', value: r.topic },
    by: { type: 'enum', label: 'rq.col.by', value: sql`coalesce(${AUTHOR_NAME}, '')` },
    st: {
      type: 'enum',
      label: 'rq.col.st',
      value: STATUS_SHOWN,
      display: labelCase(STATUS_SHOWN, REQUEST_SHOWN_STATUSES, (s) => `rq.st.${s}`, t),
      sort: { value: orderCase(STATUS_SHOWN, REQUEST_SHOWN_STATUSES), text: false },
    },
    last: {
      type: 'datetime',
      label: 'rq.col.last',
      value: r.lastAt,
      display: lastDisplay(LAST_BY_ADMIN, LAST_BY_NAME, AUTHOR_NAME, sql`${r.lastAt}`, t),
      // Сначала — с непрочитанным ответом (прототип `sortVal`), внутри — по времени.
      sort: {
        value: sql`(extract(epoch from ${r.lastAt}) + case when ${UNREAD_AUTHOR} then 1e10 else 0 end)`,
        text: false,
      },
    },
    dict: {
      type: 'enum',
      label: 'rq.col.dict',
      value: dictValue(sql`${r.form}`, sql`${r.formId}`),
      display: dictDisplay(sql`${r.form}`, sql`${r.formId}`, t),
    },
    where: {
      type: 'text',
      label: 'rq.col.where',
      value: sql`coalesce(${r.whereInfo} ->> 'path', '')`,
    },
  };
}

/** Строка «Моих запросов». */
export interface MyRequestRow {
  id: string;
  no: number;
  kind: RequestKind;
  topic: string;
  status: RequestStatus;
  wait: boolean;
  mine: boolean;
  unread: boolean;
  formId: RequestDictForm | null;
  dict: string;
  wherePath: string;
  createdAt: Date;
  lastAt: Date;
  lastByAdmin: boolean;
  lastBy: string | null;
  /** «Отправил» (прототип `reqCols` → `by`): краткое ФИО автора. */
  createdBy: string | null;
}

const myFields = {
  id: r.id,
  no: r.no,
  kind: sql<RequestKind>`${r.kind}`,
  topic: r.topic,
  status: sql<RequestStatus>`${r.status}`,
  wait: r.wait,
  mine: sql<boolean>`(${r.createdBy} = app.current_user_id())`,
  unread: UNREAD_AUTHOR,
  formId: sql<RequestDictForm | null>`${r.formId}`,
  dict: sql<string>`case when ${r.formId} = 'other' then coalesce(${r.form} ->> 'dict', '') else '' end`,
  wherePath: sql<string>`coalesce(${r.whereInfo} ->> 'path', '')`,
  createdAt: r.createdAt,
  lastAt: r.lastAt,
  lastByAdmin: sql<boolean>`coalesce(${LAST_BY_ADMIN}, false)`,
  lastBy: sql<string | null>`coalesce(${LAST_BY_NAME}, ${AUTHOR_NAME})`,
  createdBy: AUTHOR_NAME,
};

const MY_NATURAL = [r.lastAt, r.id];

function myScope(viewer: RequestViewer, plate: MyRequestPlate | null): SQL {
  return plate ? sql`${requestSeen(viewer)} and ${PLATE_SQL[plate]}` : requestSeen(viewer);
}

const myFrom =
  (tx: Tx): ListFrom =>
  (f) =>
    tx.select(f).from(r).$dynamic();

/** Страница «Моих запросов»: сортировка, фильтры, поиск — на сервере; по умолчанию — «Последнее сообщение» ↓. */
export async function listMyRequestsPage(
  tx: Tx,
  viewer: RequestViewer,
  query: ListQuery,
  plate: MyRequestPlate | null,
  t: ListTexts,
): Promise<ListPageResult<MyRequestRow>> {
  return selectListPage({
    query,
    columns: myRequestColumns(t),
    natural: MY_NATURAL,
    defaultSort: { key: 'last', dir: 'desc' },
    scope: myScope(viewer, plate),
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({ ...myFields, ...window })
        .from(r)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: myFrom(tx),
  });
}

export function listMyRequestValues(
  tx: Tx,
  viewer: RequestViewer,
  key: string,
  plate: MyRequestPlate | null,
  t: ListTexts,
  q?: string,
) {
  return selectListValues({
    columns: myRequestColumns(t),
    key,
    scope: myScope(viewer, plate),
    from: myFrom(tx),
    q,
  });
}

export function exportMyRequests(
  tx: Tx,
  viewer: RequestViewer,
  query: ListQuery,
  keys: readonly string[],
  plate: MyRequestPlate | null,
  t: ListTexts,
) {
  return selectListExport({
    query,
    columns: myRequestColumns(t),
    keys,
    natural: MY_NATURAL,
    defaultSort: { key: 'last', dir: 'desc' },
    scope: myScope(viewer, plate),
    from: myFrom(tx),
  });
}

/** Числа плашек «Моих запросов» и непрочитанные ответы (кнопка «Написать администратору»). */
export async function myRequestCounts(
  tx: Tx,
  viewer: RequestViewer,
): Promise<Record<MyRequestPlate, number> & { unread: number }> {
  const [row] = await tx
    .select({
      open: sql<number>`count(*) filter (where ${PLATE_SQL.open})::int`,
      wait: sql<number>`count(*) filter (where ${PLATE_SQL.wait})::int`,
      closed: sql<number>`count(*) filter (where ${PLATE_SQL.closed})::int`,
      unread: sql<number>`count(*) filter (where ${UNREAD_AUTHOR})::int`,
    })
    .from(r)
    .where(requestSeen(viewer));
  return row ?? { open: 0, wait: 0, closed: 0, unread: 0 };
}

/** Сколько запросов организация отправила за последний час (предел — `REQUEST_LIMITS.perHour`). */
export async function orgRequestsLastHour(tx: Tx): Promise<number> {
  return tx.$count(r, sql`${r.createdAt} > now() - interval '1 hour'`);
}

/** Сколько сообщений организации за последний час (без сообщений администратора и смен статуса). */
export async function orgMessagesLastHour(tx: Tx): Promise<number> {
  return tx.$count(
    requestMessages,
    sql`${requestMessages.createdAt} > now() - interval '1 hour' and not ${requestMessages.byAdmin} and ${requestMessages.kind} = 'msg'`,
  );
}

/* ───────────── «Похоже, это уже есть» ───────────── */

/**
 * Значения справочника формы для «Похоже, это уже есть» (прототип `reqSimilar`): действующие значения
 * справочника платформы; у ГКЭД — коды и названия, похожие на введённое (кодов тысячи). Шаблоны
 * «Витрины данных» — только видимые организации (RLS). У «Другое» — ничего.
 */
export async function requestSimilarNames(
  tx: Tx,
  form: RequestDictForm,
  q: string,
): Promise<string[]> {
  const names = <T extends { name: string }>(rows: readonly T[]) => rows.map((x) => x.name);
  switch (form) {
    case 'type':
      return (await listReportTypes(tx)).flatMap((x) => [x.name, x.shortName]);
    case 'tax':
      return names(await listTaxes(tx));
    case 'ben':
      return names(await listTaxBenefits(tx));
    case 'base':
      return names(await listReportBases(tx));
    case 'ugns':
      return names(await listTaxOffices(tx));
    case 'organ':
      return names(await listAuthorities(tx));
    case 'bank':
      return names(await listBanks(tx));
    case 'cat':
      return names(await listTaskCategories(tx));
    case 'reason':
      return names(await listDueChangeReasons(tx));
    case 'gked': {
      const like = `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const rows = await tx
        .select({ code: gkedItems.code, name: gkedItems.name })
        .from(gkedItems)
        .where(
          and(
            eq(gkedItems.active, true),
            or(
              ilike(gkedItems.code, like),
              ilike(gkedItems.name, like),
              sql`${q.trim()} ilike '%' || ${gkedItems.code} || '%'`,
            ),
          ),
        )
        .orderBy(asc(gkedItems.sortOrder))
        .limit(50);
      return rows.flatMap((x) => [x.code, x.name]);
    }
    case 'dm':
      return names(await tx.select({ name: dmTemplates.name }).from(dmTemplates));
    // У неточности в календаре похожих значений нет: это правка дня, а не новое значение.
    case 'cal':
    case 'other':
      return [];
  }
}

/* ───────────── Отправить ───────────── */

export interface RequestCreate {
  kind: RequestKind;
  topic: string;
  formId: RequestDictForm | null;
  form: Readonly<Record<string, string>>;
  where: RequestWhere | null;
}

/**
 * Отправить запрос: организация и автор — из контекста, статус «Новый», номер ставит база. В историю
 * организации — «Запрос № … отправлен» (вид и тема), в той же транзакции.
 */
export async function createRequest(
  tx: Tx,
  input: RequestCreate,
): Promise<{ id: string; no: number }> {
  const [row] = await tx
    .insert(r)
    .values({
      orgId: sql`app.current_org_id()`,
      kind: input.kind,
      topic: input.topic,
      formId: input.formId,
      form: { ...input.form },
      whereInfo: input.where,
      createdBy: sql`app.current_user_id()`,
    })
    .returning({ id: r.id, no: r.no });
  await writeHistory(tx, {
    entity: 'dict_request',
    entityId: row!.id,
    action: 'create',
    changes: [
      { field: 'kind', to: input.kind },
      { field: 'topic', to: input.topic },
    ],
  });
  return row!;
}

/* ───────────── Карточка ───────────── */

/** Сообщение ленты для экрана. `author` — краткое ФИО; у администратора — null («Администратор платформы»). */
export interface RequestFeedRow {
  n: number;
  kind: 'msg' | 'ask' | 'st';
  byAdmin: boolean;
  author: string | null;
  text: string;
  from: RequestStatus | null;
  to: RequestStatus | null;
  why: string;
  at: Date;
}

export interface RequestCardRow {
  id: string;
  orgId: string;
  no: number;
  kind: RequestKind;
  topic: string;
  formId: RequestDictForm | null;
  form: Record<string, string>;
  where: RequestWhere | null;
  status: RequestStatus;
  wait: boolean;
  createdBy: string;
  createdByName: string | null;
  createdAt: Date;
  closedAt: Date | null;
  leadAdmin: string | null;
  readAuthor: number;
  readAdmin: number;
  addedLink: { dict: string; code: string; name: string } | null;
  version: number;
  feed: RequestFeedRow[];
  shots: RequestShotRow[];
}

/** Снимок экрана: к самому запросу (`n` пусто) или к сообщению ленты с номером `n`. */
export interface RequestShotRow {
  id: string;
  n: number | null;
  name: string;
  size: number;
  mime: string;
}

const cardFields = {
  id: r.id,
  orgId: r.orgId,
  no: r.no,
  kind: sql<RequestKind>`${r.kind}`,
  topic: r.topic,
  formId: sql<RequestDictForm | null>`${r.formId}`,
  form: r.form,
  where: r.whereInfo,
  status: sql<RequestStatus>`${r.status}`,
  wait: r.wait,
  createdBy: r.createdBy,
  createdByName: AUTHOR_NAME,
  createdAt: r.createdAt,
  closedAt: r.closedAt,
  leadAdmin: r.leadAdmin,
  readAuthor: r.readAuthor,
  readAdmin: r.readAdmin,
  addedLink: r.addedLink,
  version: r.version,
};

async function feedOf(tx: Tx, id: string): Promise<RequestFeedRow[]> {
  const m = requestMessages;
  return tx
    .select({
      n: m.n,
      kind: sql<'msg' | 'ask' | 'st'>`${m.kind}`,
      byAdmin: m.byAdmin,
      author: sql<string | null>`case when ${m.byAdmin} then null else ${employees.shortName} end`,
      text: m.text,
      from: sql<RequestStatus | null>`${m.fromStatus}`,
      to: sql<RequestStatus | null>`${m.toStatus}`,
      why: m.why,
      at: m.createdAt,
    })
    .from(m)
    .leftJoin(employees, eq(employees.userId, m.authorUserId))
    .where(eq(m.requestId, id))
    .orderBy(asc(m.n));
}

async function shotsOf(tx: Tx, id: string): Promise<RequestShotRow[]> {
  const s = requestShots;
  const m = requestMessages;
  return tx
    .select({ id: s.id, n: m.n, name: s.name, size: s.size, mime: s.mime })
    .from(s)
    .leftJoin(m, eq(m.id, s.messageId))
    .where(eq(s.requestId, id))
    .orderBy(asc(s.createdAt), asc(s.id));
}

async function cardOf(tx: Tx, where: SQL, lock: boolean): Promise<RequestCardRow | null> {
  const q = tx.select(cardFields).from(r).where(where);
  const [row] = lock ? await q.for('update', { of: r }) : await q;
  if (!row) return null;
  const [feed, shots] = [await feedOf(tx, row.id), await shotsOf(tx, row.id)];
  return { ...row, form: row.form ?? {}, where: row.where ?? null, feed, shots };
}

/* ───────────── Снимки экрана ───────────── */

/**
 * Куда положить снимок (блок 2, пункт 4): к самому запросу (`n` = 0) — только его автор; к сообщению
 * `n` — только автор сообщения (администратор платформы — к своему сообщению администратора). Не позже
 * `REQUEST_SHOT_MINUTES` минут после запроса или сообщения: снимки отправляются сразу вслед за ним
 * (прототип прикладывает их к той же отправке). Вызывать в транзакции с заблокированным запросом.
 * Ответ — номер сообщения (пусто — к запросу) и сколько снимков там уже есть; null — некуда.
 */
export async function requestShotSlot(
  tx: Tx,
  row: RequestCardRow,
  n: number,
  opts: { byAdmin: boolean; minutes: number },
): Promise<{ messageId: string | null; count: number } | null> {
  const fresh = (at: SQL) => sql`${at} > now() - make_interval(mins => ${opts.minutes}::int)`;
  let messageId: string | null = null;
  if (n === 0) {
    if (opts.byAdmin) return null;
    const [ok] = await tx
      .select({ id: r.id })
      .from(r)
      .where(
        and(
          eq(r.id, row.id),
          sql`${r.createdBy} = app.current_user_id()`,
          fresh(sql`${r.createdAt}`),
        ),
      );
    if (!ok) return null;
  } else {
    const m = requestMessages;
    const [msg] = await tx
      .select({ id: m.id })
      .from(m)
      .where(
        and(
          eq(m.requestId, row.id),
          eq(m.n, n),
          sql`${m.kind} in ('msg', 'ask')`,
          eq(m.byAdmin, opts.byAdmin),
          sql`${m.authorUserId} = app.current_user_id()`,
          fresh(sql`${m.createdAt}`),
        ),
      );
    if (!msg) return null;
    messageId = msg.id;
  }
  const s = requestShots;
  const [c] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(s)
    .where(
      and(
        eq(s.requestId, row.id),
        messageId ? eq(s.messageId, messageId) : sql`${s.messageId} is null`,
      ),
    );
  return { messageId, count: c?.count ?? 0 };
}

/** Записать снимок: организация запроса, автор — вошедший, время — база. */
export async function insertRequestShot(
  tx: Tx,
  row: RequestCardRow,
  shot: { messageId: string | null; storageKey: string; name: string; size: number; mime: string },
): Promise<string> {
  const [x] = await tx
    .insert(requestShots)
    .values({
      orgId: row.orgId,
      requestId: row.id,
      messageId: shot.messageId,
      storageKey: shot.storageKey,
      name: shot.name,
      size: shot.size,
      mime: shot.mime,
      createdBy: sql`app.current_user_id()`,
      createdAt: sql`now()`,
    })
    .returning({ id: requestShots.id });
  return x!.id;
}

/** Ключ хранилища и тип снимка запроса (запрос уже проверен вызывающим на видимость). */
export async function requestShotFile(
  tx: Tx,
  requestId: string,
  shotId: string,
): Promise<{ storageKey: string; name: string; mime: string } | null> {
  const s = requestShots;
  const [x] = await tx
    .select({ storageKey: s.storageKey, name: s.name, mime: s.mime })
    .from(s)
    .where(and(eq(s.requestId, requestId), eq(s.id, shotId)));
  return x ?? null;
}

/** Карточка запроса глазами организации; невидимый вошедшему — null (как чужой организации). */
export function getRequestCard(
  tx: Tx,
  viewer: RequestViewer,
  id: string,
  opts: { lock?: boolean } = {},
): Promise<RequestCardRow | null> {
  return cardOf(tx, and(eq(r.id, id), requestSeen(viewer))!, opts.lock ?? false);
}

/** Имя автора запроса — для текста сообщений и строк истории. */
export const requestAuthorName = (row: RequestCardRow) =>
  auditActorName(row.createdBy, row.createdByName);

/* ───────────── Действия организации ───────────── */

/** Строка смены статуса в ленте. */
async function insertStatusMessage(
  tx: Tx,
  row: RequestCardRow,
  to: RequestStatus,
  why: string,
  byAdmin: boolean,
): Promise<number> {
  const [m] = await tx
    .insert(requestMessages)
    .values({
      orgId: row.orgId,
      requestId: row.id,
      n: 0,
      kind: 'st',
      byAdmin,
      fromStatus: row.status,
      toStatus: to,
      why: why.slice(0, 4000),
      createdAt: sql`now()`,
    })
    .returning({ n: requestMessages.n });
  return m!.n;
}

async function insertMessage(
  tx: Tx,
  row: RequestCardRow,
  kind: 'msg' | 'ask',
  text: string,
  byAdmin: boolean,
): Promise<number> {
  const [m] = await tx
    .insert(requestMessages)
    .values({
      orgId: row.orgId,
      requestId: row.id,
      n: 0,
      kind,
      byAdmin,
      text,
      createdAt: sql`now()`,
    })
    .returning({ n: requestMessages.n });
  return m!.n;
}

/**
 * Сообщение организации (прототип `reqSay`, блок 4, пункт 3): `reopen` — запрос закрыт не дольше 30 дней:
 * сначала «В работе» (строкой ленты с причиной `why`), потом сообщение; «Ждёт вашего ответа» снимается,
 * автору — прочитано до своего сообщения. Решение «можно ли» (`requestReplyEffect`) — у вызывающего.
 */
export async function postOrgRequestMessage(
  tx: Tx,
  row: RequestCardRow,
  input: { text: string; reopen: boolean; why: string },
): Promise<number> {
  const set: Partial<typeof r.$inferInsert> = { wait: false, lastAt: sql`now()` as never };
  if (input.reopen) {
    await tx
      .update(r)
      .set({ status: 'in_work', updatedAt: sql`now()`, version: sql`${r.version} + 1` })
      .where(eq(r.id, row.id));
    await insertStatusMessage(tx, row, 'in_work', input.why, false);
  }
  const n = await insertMessage(tx, row, 'msg', input.text, false);
  await tx
    .update(r)
    .set({
      ...set,
      ...(row.createdBy === (await currentUser(tx)) ? { readAuthor: n } : {}),
      updatedAt: sql`now()`,
      version: sql`${r.version} + 1`,
    })
    .where(eq(r.id, row.id));
  return n;
}

async function currentUser(tx: Tx): Promise<string | null> {
  const [x] = await tx.execute<{ id: string | null }>(sql`select app.current_user_id() as id`);
  return x?.id ?? null;
}

/** «Отозвать запрос» (автор, пока «Новый» — проверяет вызывающий): статус «Отозван» и строка ленты. */
export async function withdrawRequest(tx: Tx, row: RequestCardRow, why: string): Promise<void> {
  await tx
    .update(r)
    .set({
      status: 'withdrawn',
      lastAt: sql`now()`,
      updatedAt: sql`now()`,
      version: sql`${r.version} + 1`,
    })
    .where(eq(r.id, row.id));
  await insertStatusMessage(tx, row, 'withdrawn', why, false);
  await writeHistory(tx, {
    entity: 'dict_request',
    entityId: row.id,
    action: 'update',
    changes: [{ field: 'status', from: row.status, to: 'withdrawn' }],
  });
}

/** «Прочитано» автором: до последнего сообщения ленты (чужой запрос не отмечается). */
export async function markRequestReadByAuthor(tx: Tx, id: string): Promise<void> {
  await tx
    .update(r)
    .set({ readAuthor: MAX_N as never })
    .where(
      and(
        eq(r.id, id),
        sql`${r.createdBy} = app.current_user_id()`,
        sql`${r.readAuthor} < ${MAX_N}`,
      ),
    );
}

/* ───────────── Админка ───────────── */

/**
 * Запросы всех организаций для Админки → «Запросы» (миграция 0181): представление от владельца схемы,
 * строки — только администратору платформы. «Заметок» в нём нет.
 */
export const adminRequestsView = pgSchema('app')
  .view('admin_requests', {
    id: uuid('id').notNull(),
    orgId: uuid('org_id').notNull(),
    orgName: text('org_name').notNull(),
    no: integer('no').notNull(),
    kind: text('kind').notNull(),
    topic: text('topic').notNull(),
    formId: text('form_id'),
    form: jsonb('form').$type<Record<string, string>>().notNull(),
    whereInfo: jsonb('where_info').$type<RequestWhere>(),
    status: text('status').notNull(),
    wait: boolean('wait').notNull(),
    leadAdmin: uuid('lead_admin'),
    leadLogin: text('lead_login'),
    readAdmin: integer('read_admin').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdByName: text('created_by_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    addedLink: jsonb('added_link').$type<{ dict: string; code: string; name: string }>(),
    version: integer('version').notNull(),
    lastByAdmin: boolean('last_by_admin'),
    lastByName: text('last_by_name'),
    lastMsgAt: timestamp('last_msg_at', { withTimezone: true }).notNull(),
    lastN: integer('last_n').notNull(),
    unreadAdmin: boolean('unread_admin').notNull(),
    unreadMsgs: jsonb('unread_msgs').$type<{ n: number; text: string; at: string }[]>().notNull(),
    searchText: text('search_text').notNull(),
  })
  .existing();

const v = adminRequestsView;

/** Вкладки модуля «Запросы» Админки (прототип `REQ_ADM_T`). */
export type AdminRequestTab = AdminRequestTabCode;

const ADMIN_TAB_SQL: Record<AdminRequestTab, SQL | undefined> = {
  new: sql`${v.status} = 'new'`,
  work: sql`(${v.status} = 'in_work' and not ${v.wait})`,
  wait: sql`(${v.status} = 'in_work' and ${v.wait})`,
  closed: sql`${v.status} not in ('new', 'in_work')`,
  all: undefined,
};

const ADMIN_STATUS = sql<string>`case when ${v.status} = 'in_work' and ${v.wait} then 'wait_author' else ${v.status} end`;

/**
 * Столбцы Админки (прототип `reqCols(true)`): «№», «Дата», «Организация», «Вид», «Тема», «Отправил»,
 * «Статус», «Ведёт», «Последнее сообщение» (сначала новые и с непрочитанным ответом автора), скрытые
 * «Справочник», «Где», «Версия» и «Текст» (поиск по значениям формы и переписке).
 */
export function adminRequestColumns(t: ListTexts): ListColumns {
  const unread = sql`(${v.status} = 'new' or ${v.unreadAdmin})`;
  return {
    no: { type: 'int', label: 'rq.col.no', value: v.no },
    at: { type: 'date', label: 'rq.col.at', value: v.createdAt },
    org: { type: 'enum', label: 'rq.col.org', value: v.orgName },
    kind: {
      type: 'enum',
      label: 'rq.col.kind',
      value: v.kind,
      display: labelCase(sql`${v.kind}`, REQUEST_KINDS, (k) => `rq.kind.${k}`, t),
      sort: { value: orderCase(sql`${v.kind}`, REQUEST_KINDS), text: false },
    },
    topic: { type: 'text', label: 'rq.col.topic', value: v.topic },
    by: { type: 'enum', label: 'rq.col.by', value: auditActorValue(v.createdBy, v.createdByName) },
    st: {
      type: 'enum',
      label: 'rq.col.st',
      value: ADMIN_STATUS,
      display: labelCase(ADMIN_STATUS, REQUEST_SHOWN_STATUSES, (s) => `rq.st.${s}`, t),
      sort: { value: orderCase(ADMIN_STATUS, REQUEST_SHOWN_STATUSES), text: false },
    },
    lead: { type: 'enum', label: 'rq.col.lead', value: sql`coalesce(${v.leadLogin}, '')` },
    last: {
      type: 'datetime',
      label: 'rq.col.last',
      value: v.lastAt,
      display: lastDisplay(
        sql`${v.lastByAdmin}`,
        sql`${v.lastByName}`,
        sql`${v.createdByName}`,
        sql`${v.lastAt}`,
        t,
      ),
      sort: {
        value: sql`(extract(epoch from ${v.lastAt}) + case when ${unread} then 1e10 else 0 end)`,
        text: false,
      },
    },
    dict: {
      type: 'enum',
      label: 'rq.col.dict',
      value: dictValue(sql`${v.form}`, sql`${v.formId}`),
      display: dictDisplay(sql`${v.form}`, sql`${v.formId}`, t),
    },
    where: {
      type: 'text',
      label: 'rq.col.where',
      value: sql`coalesce(${v.whereInfo} ->> 'path', '')`,
    },
    ver: { type: 'enum', label: 'rq.col.ver', value: sql`coalesce(${v.whereInfo} ->> 'ver', '')` },
    text: { type: 'text', label: 'rq.col.text', value: v.searchText },
  };
}

/** Строка списка Админки. */
export interface AdminRequestRow {
  id: string;
  orgId: string;
  orgName: string;
  no: number;
  kind: RequestKind;
  topic: string;
  status: RequestStatus;
  wait: boolean;
  formId: RequestDictForm | null;
  dict: string;
  wherePath: string;
  whereVer: string;
  createdAt: Date;
  createdBy: string | null;
  leadLogin: string | null;
  mineLead: boolean;
  lastAt: Date;
  lastByAdmin: boolean;
  lastBy: string | null;
  unread: boolean;
}

const adminFields = {
  id: v.id,
  orgId: v.orgId,
  orgName: v.orgName,
  no: v.no,
  kind: sql<RequestKind>`${v.kind}`,
  topic: v.topic,
  status: sql<RequestStatus>`${v.status}`,
  wait: v.wait,
  formId: sql<RequestDictForm | null>`${v.formId}`,
  dict: sql<string>`case when ${v.formId} = 'other' then coalesce(${v.form} ->> 'dict', '') else '' end`,
  wherePath: sql<string>`coalesce(${v.whereInfo} ->> 'path', '')`,
  whereVer: sql<string>`coalesce(${v.whereInfo} ->> 'ver', '')`,
  createdAt: v.createdAt,
  createdBy: auditActorValue(v.createdBy, v.createdByName) as SQL<string | null>,
  leadLogin: v.leadLogin,
  mineLead: sql<boolean>`coalesce(${v.leadAdmin} = app.current_user_id(), false)`,
  lastAt: v.lastAt,
  lastByAdmin: sql<boolean>`coalesce(${v.lastByAdmin}, false)`,
  lastBy: sql<string | null>`coalesce(${v.lastByName}, ${v.createdByName})`,
  unread: sql<boolean>`(${v.status} = 'new' or ${v.unreadAdmin})`,
};

const ADMIN_NATURAL = [v.lastAt, v.id];
const adminFrom =
  (tx: Tx): ListFrom =>
  (f) =>
    tx.select(f).from(v).$dynamic();

export async function listAdminRequestsPage(
  tx: Tx,
  tab: AdminRequestTab,
  query: ListQuery,
  t: ListTexts,
): Promise<ListPageResult<AdminRequestRow>> {
  return selectListPage({
    query,
    columns: adminRequestColumns(t),
    natural: ADMIN_NATURAL,
    defaultSort: { key: 'last', dir: 'desc' },
    scope: ADMIN_TAB_SQL[tab],
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({ ...adminFields, ...window })
        .from(v)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: adminFrom(tx),
  });
}

export function listAdminRequestValues(
  tx: Tx,
  tab: AdminRequestTab,
  key: string,
  t: ListTexts,
  q?: string,
) {
  return selectListValues({
    columns: adminRequestColumns(t),
    key,
    scope: ADMIN_TAB_SQL[tab],
    from: adminFrom(tx),
    q,
  });
}

export function exportAdminRequests(
  tx: Tx,
  tab: AdminRequestTab,
  query: ListQuery,
  keys: readonly string[],
  t: ListTexts,
) {
  return selectListExport({
    query,
    columns: adminRequestColumns(t),
    keys,
    natural: ADMIN_NATURAL,
    defaultSort: { key: 'last', dir: 'desc' },
    scope: ADMIN_TAB_SQL[tab],
    from: adminFrom(tx),
  });
}

/**
 * Счётчики вкладок «Новые» и «В работе», плитка «Запросы пользователей» «Организаций» (открытые и новые)
 * и «Запросы на добавление: N новых» «Справочников платформы».
 */
export async function adminRequestCounts(
  tx: Tx,
): Promise<{ new: number; work: number; open: number; dictNew: number; unread: number }> {
  const [row] = await tx
    .select({
      new: sql<number>`count(*) filter (where ${ADMIN_TAB_SQL.new})::int`,
      work: sql<number>`count(*) filter (where ${ADMIN_TAB_SQL.work})::int`,
      open: sql<number>`count(*) filter (where ${v.status} in ('new', 'in_work'))::int`,
      dictNew: sql<number>`count(*) filter (where ${v.status} = 'new' and ${v.kind} = 'dict')::int`,
      unread: sql<number>`count(*) filter (where ${v.unreadAdmin})::int`,
    })
    .from(v);
  return row ?? { new: 0, work: 0, open: 0, dictNew: 0, unread: 0 };
}

/** Организация запроса (для контекста действий Админки); нет такого или не администратор — null. */
export async function adminRequestOrg(
  tx: Tx,
  id: string,
): Promise<{ orgId: string; orgName: string } | null> {
  const [row] = await tx.select({ orgId: v.orgId, orgName: v.orgName }).from(v).where(eq(v.id, id));
  return row ?? null;
}

/** «Заметка» администратора (видят только администраторы платформы). */
export interface RequestNoteRow {
  id: string;
  author: string | null;
  text: string;
  at: Date;
}

/** Карточка запроса глазами администратора платформы — в контексте организации запроса. */
export async function adminRequestCard(
  tx: Tx,
  id: string,
  opts: { lock?: boolean } = {},
): Promise<(RequestCardRow & { leadLogin: string | null; notes: RequestNoteRow[] }) | null> {
  const row = await cardOf(
    tx,
    and(eq(r.id, id), sql`app.is_platform_admin()`)!,
    opts.lock ?? false,
  );
  if (!row) return null;
  const n = requestNotes;
  const [notes, lead] = await Promise.all([
    tx
      .select({
        id: n.id,
        author: sql<string | null>`${users.login}::text`,
        text: n.text,
        at: n.createdAt,
      })
      .from(n)
      .leftJoin(users, eq(users.id, n.authorUserId))
      .where(eq(n.requestId, id))
      .orderBy(asc(n.createdAt), asc(n.id)),
    row.leadAdmin
      ? tx
          .select({ login: sql<string>`${users.login}::text` })
          .from(users)
          .where(eq(users.id, row.leadAdmin))
      : Promise.resolve([]),
  ]);
  return { ...row, notes, leadLogin: lead[0]?.login ?? null };
}

/** «Взять в работу» (прототип `reqTake`): «Новый» → «В работе» строкой ленты; «Ведёт» — вошедший. */
export async function adminTakeRequest(tx: Tx, row: RequestCardRow): Promise<void> {
  let readAdmin: number | undefined;
  if (row.status === 'new') {
    readAdmin = await insertStatusMessage(tx, row, 'in_work', '', true);
  }
  await tx
    .update(r)
    .set({
      ...(row.status === 'new' ? { status: 'in_work' as const, closedAt: null } : {}),
      leadAdmin: sql`app.current_user_id()`,
      ...(readAdmin && row.readAdmin === readAdmin - 1 ? { readAdmin } : {}),
      lastAt: sql`now()`,
      updatedAt: sql`now()`,
      version: sql`${r.version} + 1`,
    })
    .where(eq(r.id, row.id));
}

/**
 * «Ответить» и «Спросить у автора» (прототип `reqSay` администратора): на «Новый» — сначала «В работе»;
 * вопрос ставит «Ждёт вашего ответа», ответ снимает; прочитано администраторами — до своего сообщения.
 */
export async function adminSayRequest(
  tx: Tx,
  row: RequestCardRow,
  kind: 'msg' | 'ask',
  text: string,
): Promise<number> {
  if (row.status === 'new') {
    await adminTakeRequest(tx, row);
    row = { ...row, status: 'in_work' };
  }
  const n = await insertMessage(tx, row, kind, text, true);
  const open = row.status === 'in_work';
  await tx
    .update(r)
    .set({
      wait: open && kind === 'ask',
      leadAdmin: sql`coalesce(${r.leadAdmin}, app.current_user_id())`,
      readAdmin: sql`greatest(${r.readAdmin}, ${n})` as never,
      lastAt: sql`now()`,
      updatedAt: sql`now()`,
      version: sql`${r.version} + 1`,
    })
    .where(eq(r.id, row.id));
  return n;
}

/** «Заметка» (прототип `k: 'note'`): только администраторам, ленту и статус не меняет. */
export async function adminNoteRequest(tx: Tx, row: RequestCardRow, text: string): Promise<void> {
  await tx.insert(requestNotes).values({
    orgId: row.orgId,
    requestId: row.id,
    text,
    createdAt: sql`now()`,
  });
}

/**
 * «Решён», «Добавлено», «Отклонить» (прототип `reqClose`): ответ — сообщением ленты (по желанию, у
 * «Отклонить» — причина обязательна, её проверяет вызывающий), смена статуса с причиной у отказа, «Ведёт» —
 * вошедший, если никто; «Запись» — у «Добавлено» из окна справочника и у «Решён» из окна «Изменить день» календаря.
 */
export async function adminCloseRequest(
  tx: Tx,
  row: RequestCardRow,
  input: { to: 'solved' | 'added' | 'rejected'; text: string; link: RequestCardRow['addedLink'] },
): Promise<number> {
  if (input.text) await insertMessage(tx, row, 'msg', input.text, true);
  const n = await insertStatusMessage(
    tx,
    row,
    input.to,
    input.to === 'rejected' ? input.text : '',
    true,
  );
  await tx
    .update(r)
    .set({
      status: input.to,
      wait: false,
      closedAt: sql`now()`,
      answer: input.text.slice(0, 2000),
      decidedBy: sql`app.current_user_id()`,
      decidedAt: sql`now()`,
      // «Запись» прежнего «Добавлено» остаётся, новую ставит закрытие из окна справочника (прототип `reqClose`).
      addedLink: input.to !== 'rejected' && input.link ? input.link : sql`${r.addedLink}`,
      leadAdmin: sql`coalesce(${r.leadAdmin}, app.current_user_id())`,
      readAdmin: sql`greatest(${r.readAdmin}, ${n})` as never,
      lastAt: sql`now()`,
      updatedAt: sql`now()`,
      version: sql`${r.version} + 1`,
    })
    .where(eq(r.id, row.id));
  return n;
}

/** Прочитано администраторами — до последнего сообщения ленты (открыл карточку). */
export async function adminMarkRequestRead(tx: Tx, id: string): Promise<void> {
  await tx
    .update(r)
    .set({ readAdmin: MAX_N as never })
    .where(and(eq(r.id, id), sql`app.is_platform_admin()`, sql`${r.readAdmin} < ${MAX_N}`));
}

/* ───────────── Колокольчик Админки (при чтении) ───────────── */

/**
 * Что положить в колокольчик администратора при чтении (прототип `reqTellAdm`): новые запросы — всем,
 * сообщения организации после прочитанного — тому, кто ведёт, иначе всем; не старше `since`.
 */
export async function adminRequestBellFacts(
  tx: Tx,
  since: Date,
): Promise<
  {
    id: string;
    no: number;
    kind: RequestKind;
    orgName: string;
    topic: string;
    status: RequestStatus;
    createdAt: Date;
    replies: { n: number; text: string; at: Date }[];
  }[]
> {
  const rows = await tx
    .select({
      id: v.id,
      no: v.no,
      kind: sql<RequestKind>`${v.kind}`,
      orgName: v.orgName,
      topic: v.topic,
      status: sql<RequestStatus>`${v.status}`,
      createdAt: v.createdAt,
      replies: v.unreadMsgs,
    })
    .from(v)
    .where(
      sql`(${v.leadAdmin} is null or ${v.leadAdmin} = app.current_user_id())
        and ((${v.status} = 'new' and ${v.createdAt} >= ${since.toISOString()}::timestamptz) or ${v.unreadAdmin})`,
    )
    .limit(200);
  return rows.map((x) => ({
    ...x,
    replies: x.replies
      .filter((y) => new Date(y.at) >= since)
      .map((y) => ({ n: y.n, text: y.text, at: new Date(y.at) })),
  }));
}

/* ───────────── Уведомления автору ───────────── */

/**
 * Получит ли автор уведомление (прототип `reqTell`: `u.active !== false`): сотрудник организации из
 * контекста действует, учётная запись не заблокирована.
 */
export async function requestAuthorActive(tx: Tx, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: employees.id })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(employees.userId, userId), eq(employees.active, true), eq(users.blocked, false)));
  return !!row;
}

/**
 * Сообщения администраторам платформы о запросе (миграция 0181): «Новый запрос» (`n` = 0) — всем, ответ
 * (`n` — номер сообщения вошедшего) — тому, кто ведёт запрос, иначе всем. Функция базы сама сверяет
 * вошедшего, организацию, запрос и сообщение; «Ведёт» берёт из запроса.
 */
export async function requestAdminNotice(
  tx: Tx,
  o: {
    kind: 'request_new' | 'request_reply';
    requestId: string;
    n: number;
    text: string;
    now: Date;
  },
): Promise<number> {
  const [row] = await tx.execute<{ n: number | string | null }>(
    sql`select app.request_admin_notice(${o.requestId}::uuid, ${o.n}::integer, ${o.kind}, ${o.text}, ${o.now.toISOString()}::timestamptz) as n`,
  );
  return Number(row?.n ?? 0);
}
