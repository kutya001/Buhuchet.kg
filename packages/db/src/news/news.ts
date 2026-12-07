import { randomBytes } from 'node:crypto';
import {
  newsOrder,
  diffChanges,
  newsHistoryKinds,
  newsModuleTitle,
  NEWS_MODULES,
  NEWS_TYPES,
  type IsoDate,
  type ListQuery,
  type NewsAudience,
  type NewsHistoryKind,
  type NewsStatus,
  type NewsType,
} from '@buhuchet/domain';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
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
import { welcomeSeenByMe } from '../leads/onboarding';
import { writePlatformHistory } from '../platform-history';
import { news, newsAdminTexts, newsReads, platformAuditLog } from '../schema';

/*
 * «Новости» Базы знаний (задача 2.32, docs/decisions.md п. Г-3): лента и прочитанность пользователя,
 * окно «Что нового», список и правка новостей в Админке. Лента читается в контексте пользователя
 * (`withOrgContext` сотрудника или `withUserContext` администратора платформы): что видно, решает
 * политика `news_read`, здесь — те же условия явно, чтобы администратор в своей ленте не видел черновики.
 */

/** Ссылка «Подробнее»: статья или модуль Базы знаний, видео платформы («▶ Смотреть видео»). */
export interface NewsLinkRef {
  kind: 'art' | 'mod' | 'video';
  id: string;
}

export interface NewsRecord {
  id: string;
  title: string;
  type: NewsType;
  release: string | null;
  date: IsoDate;
  short: string;
  md: string;
  link: NewsLinkRef | null;
  pinned: boolean;
  showOnLogin: boolean;
  audience: NewsAudience;
  /** «Модули» (доработки 16.11.2026, блок 4, пункт 3): пусто — новость про всё, видят все. */
  modules: string[];
  /**
   * Текст «Для администратора платформы» (блок 4, пункт 1); пусто — его нет. Не администратору
   * платформы — всегда пусто: таблицу второго текста читает только он (политика `news_admin_texts_admin`).
   */
  adminMd: string;
  status: NewsStatus;
  off: boolean;
  publishedAt: Date | null;
  editedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Новость в ленте пользователя: с отметкой «прочитана». */
export interface NewsFeedRecord extends NewsRecord {
  read: boolean;
}

/** Момент, с которого новость видна: дата публикации в 09:00 по Бишкеку. */
const SHOW_AT = sql`((${news.publishDate} + time '09:00') at time zone 'Asia/Bishkek')`;

/** Опубликована, не снята, дата наступила (ТЗ: «появится сама в этот день в 09:00 по Бишкеку»). */
const LIVE = sql`(${news.status} = 'published' and not ${news.off} and ${SHOW_AT} <= now())`;

/** Для всех или «Только режим Админка» — администратору платформы. */
const FOR_ME = sql`(${news.audience} = 'all' or (${news.audience} = 'adm' and app.is_platform_admin()))`;

/**
 * Прочитана вошедшим: открыл, видел в окне «Что нового» или отметил все; новость, вышедшая до появления
 * его учётной записи, — тоже (docs/deviations.md п. Г-3).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#Г-3
const READ = sql`(exists (select 1 from ${newsReads} where ${newsReads.newsId} = ${news.id} and ${newsReads.userId} = app.current_user_id()) or greatest(${news.publishedAt}, ${SHOW_AT}) <= app.current_user_created_at())`;

const textArray = (items: readonly string[]) =>
  items.length
    ? sql`array[${sql.join(
        items.map((k) => sql`${k}`),
        sql`, `,
      )}]::text[]`
    : sql`'{}'::text[]`;

/**
 * По модулям (доработки 16.11.2026, блок 4, пункт 3; прототип v123 newsModsOk): новость без модулей
 * видят все, с модулями — у кого есть хотя бы один из них. `mine` — модули вошедшего
 * (`newsModulesOf` домена: меню по функциям учётной политики и правам и «Плата за обслуживание»);
 * null — администратор платформы, ему видны все.
 */
const FOR_MODULES = (mine: readonly string[] | null) =>
  mine === null
    ? sql`true`
    : sql`(cardinality(${news.modules}) = 0 or ${news.modules} && ${textArray(mine)})`;

/** Второй текст: строка `news_admin_texts` видна только администратору платформы (политика таблицы). */
const ADMIN_MD = sql<
  string | null
>`(select ${newsAdminTexts.md} from ${newsAdminTexts} where ${newsAdminTexts.newsId} = ${news.id})`;

/**
 * Для колокольчика (доработки 16.11.2026, блок 3; поток Т, `telegram-bell.ts`): новость видна вошедшему
 * сейчас, момент её появления и «прочитана» — те же условия, что у ленты «Новостей», с модулями
 * вошедшего (`mine`, как у ленты; null — администратор платформы).
 */
export const NEWS_BELL = {
  live: (mine: NewsModulesOfMe) => sql`(${LIVE} and ${FOR_ME} and ${FOR_MODULES(mine)})`,
  at: SHOW_AT,
  read: READ,
} as const;

const fields = {
  id: news.id,
  title: news.title,
  type: news.type,
  release: news.release,
  date: news.publishDate,
  short: news.short,
  md: news.md,
  linkKind: news.linkKind,
  linkId: news.linkId,
  pinned: news.pinned,
  showOnLogin: news.showOnLogin,
  audience: news.audience,
  modules: news.modules,
  status: news.status,
  off: news.off,
  publishedAt: news.publishedAt,
  editedAt: news.editedAt,
  version: news.version,
  createdAt: news.createdAt,
  updatedAt: news.updatedAt,
};

/** Поля чтения: со вторым текстом (в `returning` его нет — пишется отдельно после новости). */
const readFields = { ...fields, adminMd: ADMIN_MD };

interface Row {
  id: string;
  title: string;
  type: string;
  release: string | null;
  date: string;
  short: string;
  md: string;
  linkKind: string | null;
  linkId: string | null;
  pinned: boolean;
  showOnLogin: boolean;
  audience: string;
  modules: string[];
  adminMd?: string | null;
  status: string;
  off: boolean;
  publishedAt: Date | null;
  editedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

function toRecord(r: Row): NewsRecord {
  return {
    id: r.id,
    title: r.title,
    type: r.type as NewsType,
    release: r.release,
    date: r.date,
    short: r.short,
    md: r.md,
    link: r.linkKind && r.linkId ? { kind: r.linkKind as NewsLinkRef['kind'], id: r.linkId } : null,
    pinned: r.pinned,
    showOnLogin: r.showOnLogin,
    audience: r.audience as NewsAudience,
    modules: r.modules,
    adminMd: r.adminMd ?? '',
    status: r.status as NewsStatus,
    off: r.off,
    publishedAt: r.publishedAt,
    editedAt: r.editedAt,
    version: r.version,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function omitMd({ md: _md, ...rest }: NewsRecord): Omit<NewsRecord, 'md'> {
  return rest;
}

/** Модули вошедшего для ленты: null — администратор платформы (видит все новости). */
export type NewsModulesOfMe = readonly string[] | null;

/** Порядок ленты и «Что нового»: строго по номеру версии, новые сверху (`newsOrder` домена). */
const inFeedOrder = <T extends NewsRecord>(list: readonly T[]): T[] =>
  newsOrder(list, (n) => ({ date: n.date, publishedAt: n.publishedAt, version: n.release }));

/* ───────────── Лента пользователя ───────────── */

/**
 * Лента «Новостей» вошедшего (прототип newsVis + newsRead): от новых к старым, с отметкой
 * «прочитана»; только новости его модулей (`mine`).
 */
export async function newsFeed(tx: Tx, mine: NewsModulesOfMe): Promise<NewsFeedRecord[]> {
  const rows = await tx
    .select({ ...readFields, read: sql<boolean>`${READ}` })
    .from(news)
    .where(and(LIVE, FOR_ME, FOR_MODULES(mine)));
  return inFeedOrder(rows.map((r) => ({ ...toRecord(r), read: r.read })));
}

/** Сколько непрочитанных новостей у вошедшего — счётчик у вкладки и у модуля «База знаний». */
export async function newsUnreadCount(tx: Tx, mine: NewsModulesOfMe): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::integer` })
    .from(news)
    .where(and(LIVE, FOR_ME, FOR_MODULES(mine), sql`not ${READ}`));
  return row?.n ?? 0;
}

/**
 * Окно «Что нового» (прототип whatsNew): непрочитанные новости «Показывать при входе» от новых к
 * старым; `first` — у пользователя ещё нет ни одной прочитанной новости и он не видел приветствия
 * организации (окно впервые — с приветствием и «Открыть Базу знаний»). Кто видел приветствие
 * (задача 2.33), тому приветствие в окне не повторяется, как в прототипе: `firstLogin` ставит ту же
 * отметку `kbw.<пользователь>` (решение заказчика Г-4 «А»).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#Г-4
export async function newsWhatsNew(
  tx: Tx,
  mine: NewsModulesOfMe,
): Promise<{ items: NewsRecord[]; first: boolean }> {
  const rows = await tx
    .select(readFields)
    .from(news)
    .where(and(LIVE, FOR_ME, FOR_MODULES(mine), eq(news.showOnLogin, true), sql`not ${READ}`));
  const [seen] = await tx
    .select({ n: sql<number>`count(*)::integer` })
    .from(newsReads)
    .where(sql`${newsReads.userId} = app.current_user_id()`);
  const first = (seen?.n ?? 0) === 0 && !(await welcomeSeenByMe(tx));
  return { items: inFeedOrder(rows.map(toRecord)), first };
}

/**
 * Отметить новости прочитанными вошедшим (открыл новость, «Понятно» в окне «Что нового»). Только
 * видимые ему непрочитанные новости: уже прочитанные (и вышедшие до его учётной записи) не
 * трогаются. `all` — все видимые («Отметить все прочитанными»). Отвечает, сколько отметок добавлено.
 */
export async function markNewsRead(
  tx: Tx,
  ids: readonly string[] | 'all',
  mine: NewsModulesOfMe,
): Promise<number> {
  const only: SQL = ids === 'all' ? sql`true` : inArray(news.id, [...ids]);
  if (ids !== 'all' && ids.length === 0) return 0;
  const rows = await tx.execute<{ news_id: string }>(sql`
    insert into ${newsReads} (user_id, news_id)
    select app.current_user_id(), ${news.id} from ${news} where ${LIVE} and ${FOR_ME} and ${FOR_MODULES(mine)} and not ${READ} and ${only}
    on conflict do nothing
    returning news_id`);
  return rows.length;
}

/* ───────────── Админка: список ───────────── */

const READS = sql`(select count(*)::integer from ${newsReads} where ${newsReads.newsId} = ${news.id})`;
const STATE = sql`case when ${news.status} = 'draft' then 'draft' when ${news.off} then 'off' when ${SHOW_AT} <= now() then 'live' else 'scheduled' end`;
const CREATED_BY = auditActorValue(news.createdBy, sql`null`);
const HAS_ADMIN_MD = sql<boolean>`exists (select 1 from ${newsAdminTexts} where ${newsAdminTexts.newsId} = ${news.id})`;
const UPDATED_BY = sql`coalesce(${auditActorValue(news.updatedBy, sql`null`)}, ${CREATED_BY})`;

/**
 * Столбцы списка новостей в Админке (прототип admin/news.js, renderNewsAdm): дата публикации, версия,
 * тип, заголовок, статус, для кого; в «Столбцах» — код, «Закреплено», «Изменено» (правка
 * опубликованной), «Прочитали» и служебные «Создал», «Изменил», «Создано», «Изменено».
 */
export function newsAdminColumns(t: ListTexts): ListColumns {
  const moduleName = sql.join(
    NEWS_MODULES.map((code) => sql`when ${code} then ${t(newsModuleTitle(code))}`),
    sql` `,
  );
  const typeName = sql.join(
    NEWS_TYPES.map((code) => sql`when ${code} then ${t(`news.type.${code}`)}`),
    sql` `,
  );
  return {
    id: { type: 'text', label: 'news.col.id', value: news.id },
    date: { type: 'date', label: 'news.col.date', value: news.publishDate },
    release: {
      type: 'enum',
      label: 'news.col.release',
      value: sql`coalesce(${news.release}, '')`,
      display: sql`coalesce(nullif(${news.release}, ''), '—')`,
    },
    type: {
      type: 'enum',
      label: 'news.col.type',
      value: news.type,
      display: sql`case ${news.type} ${typeName} end`,
      sort: {
        value: sql`array_position(${sql.raw(`array[${NEWS_TYPES.map((c) => `'${c}'`).join(', ')}]`)}::text[], ${news.type})`,
        text: false,
      },
    },
    title: { type: 'text', label: 'news.col.title', value: news.title },
    status: {
      type: 'enum',
      label: 'news.col.status',
      value: STATE,
      display: sql`case ${STATE} when 'draft' then ${t('news.state.draft')} when 'off' then ${t('news.state.off')} when 'live' then ${t('news.state.live')} else replace(${t('news.state.scheduled')}, '{date}', to_char(${news.publishDate}, 'DD.MM.YYYY')) end`,
    },
    audience: {
      type: 'enum',
      label: 'news.col.audience',
      value: news.audience,
      display: sql`case when ${news.audience} = 'adm' then ${t('news.aud.adm')} else ${t('news.aud.all')} end`,
    },
    pinned: {
      type: 'enum',
      label: 'news.col.pinned',
      value: sql`case when ${news.pinned} then 'yes' else 'no' end`,
      display: sql`case when ${news.pinned} then ${t('news.yes')} else ${t('news.no')} end`,
    },
    edited: {
      type: 'date',
      label: 'news.col.edited',
      value: sql`(${news.editedAt} at time zone 'Asia/Bishkek')::date`,
    },
    reads: { type: 'int', label: 'news.col.reads', value: READS },
    // Доработки 16.11.2026, блок 4 (прототип v123): «Модули» названиями через запятую и скрытый
    // «Для администратора платформы» — «Есть» / «Нет».
    modules: {
      type: 'text',
      label: 'news.col.modules',
      value: sql`array_to_string(${news.modules}, ',')`,
      display: sql`coalesce(nullif(array_to_string(array(select case u.m ${moduleName} else u.m end from unnest(${news.modules}) with ordinality as u(m, i) order by u.i), ', '), ''), '—')`,
    },
    adminMd: {
      type: 'enum',
      label: 'news.col.admin_md',
      value: sql`case when ${HAS_ADMIN_MD} then 'yes' else 'no' end`,
      display: sql`case when ${HAS_ADMIN_MD} then ${t('news.admin_md.yes')} else ${t('news.admin_md.no')} end`,
    },
    createdAt: { type: 'datetime', label: 'grid.col.created_at', value: news.createdAt },
    updatedAt: { type: 'datetime', label: 'grid.col.updated_at', value: news.updatedAt },
    createdBy: { type: 'enum', label: 'grid.col.created_by', value: CREATED_BY },
    updatedBy: {
      type: 'enum',
      label: 'grid.col.updated_by',
      value: UPDATED_BY,
    },
  };
}

/**
 * Новость в списке Админки: без подробного описания (его берёт окно новости), с состоянием на сейчас,
 * числом прочитавших и «Создал» / «Изменил» для экрана.
 */
export interface NewsAdminRecord extends Omit<NewsRecord, 'md'> {
  /** Есть ли текст «Для администратора платформы» (сам текст список не берёт — его берёт окно). */
  hasAdminMd: boolean;
  state: 'draft' | 'off' | 'scheduled' | 'live';
  reads: number;
  createdBy: string | null;
  updatedBy: string | null;
}

/**
 * По умолчанию, как во всех списках, — от новых к старым по «Создано» (прототип defSort): у истории
 * версий из наполнения «Создано» — момент публикации, поэтому она идёт от новых версий к старым.
 */
const NATURAL = [news.publishDate, news.publishedAt, news.id];

const adminFrom =
  (tx: Tx): ListFrom =>
  (f) =>
    tx.select(f).from(news).$dynamic();

const adminFields = {
  ...fields,
  md: sql<string>`''`,
  hasAdminMd: HAS_ADMIN_MD,
  state: sql<NewsAdminRecord['state']>`${STATE}`,
  reads: sql<number>`${READS}`,
  createdBy: sql<string | null>`${CREATED_BY}`,
  updatedBy: sql<string | null>`${UPDATED_BY}`,
};

/** Страница списка новостей Админки. Не администратору — только опубликованные (политика `news_read`). */
export async function listNewsAdminPage(
  tx: Tx,
  query: ListQuery,
  t: ListTexts,
): Promise<ListPageResult<NewsAdminRecord>> {
  const page = await selectListPage({
    query,
    columns: newsAdminColumns(t),
    natural: NATURAL,
    scope: undefined,
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({ ...adminFields, ...window })
        .from(news)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: adminFrom(tx),
  });
  return {
    ...page,
    rows: page.rows.map((r) => ({
      ...omitMd(toRecord(r)),
      hasAdminMd: r.hasAdminMd,
      state: r.state,
      reads: r.reads,
      createdBy: r.createdBy,
      updatedBy: r.updatedBy,
    })),
  };
}

/** Значения столбца списка новостей для фильтра-галочек; `q` — «Найти значение». */
export function listNewsAdminValues(tx: Tx, key: string, t: ListTexts, q?: string) {
  return selectListValues({
    columns: newsAdminColumns(t),
    key,
    scope: undefined,
    from: adminFrom(tx),
    q,
  });
}

/** Новости для выгрузки в Excel: все под поиском и фильтрами, столбцы `keys`. */
export function exportNewsAdmin(tx: Tx, query: ListQuery, keys: readonly string[], t: ListTexts) {
  return selectListExport({
    query,
    columns: newsAdminColumns(t),
    keys,
    natural: NATURAL,
    scope: undefined,
    from: adminFrom(tx),
  });
}

/* ───────────── Админка: правка ───────────── */

/** Поля новости из окна «Новость». */
export interface NewsInput {
  title: string;
  type: NewsType;
  release: string | null;
  date: IsoDate;
  short: string;
  md: string;
  link: NewsLinkRef | null;
  pinned: boolean;
  showOnLogin: boolean;
  audience: NewsAudience;
  /** «Модули» — коды по порядку `NEWS_MODULES`, без повторов (проверяет вызывающий). */
  modules: readonly string[];
  /** Текст «Для администратора платформы»; пусто — второго текста нет. */
  adminMd: string;
}

const inputColumns = (v: NewsInput) => ({
  title: v.title,
  type: v.type,
  release: v.release,
  publishDate: v.date,
  short: v.short,
  md: v.md,
  linkKind: v.link?.kind ?? null,
  linkId: v.link?.id ?? null,
  pinned: v.pinned,
  showOnLogin: v.showOnLogin,
  audience: v.audience,
  modules: [...v.modules],
});

/**
 * Записать второй текст (политика `news_admin_texts_admin`: только администратор платформы и только от
 * своего имени): пустой — строки нет. Новость правится в той же транзакции, её версия уже поднята.
 */
async function writeAdminMd(tx: Tx, newsId: string, md: string): Promise<void> {
  if (!md) {
    await tx.delete(newsAdminTexts).where(eq(newsAdminTexts.newsId, newsId));
    return;
  }
  await tx
    .insert(newsAdminTexts)
    .values({ newsId, md, updatedBy: sql`app.current_user_id()` })
    .onConflictDoUpdate({
      target: newsAdminTexts.newsId,
      set: { md, updatedAt: sql`now()`, updatedBy: sql`app.current_user_id()` },
    });
}

/**
 * Все новости для «Выгрузить» и «Загрузить» в Excel (задача 2.39, прототип DX.kbnews): сначала новые
 * по дате публикации (администратору платформы — все, политика таблицы).
 */
export async function allNewsForAdmin(tx: Tx): Promise<NewsRecord[]> {
  const rows = await tx
    .select(readFields)
    .from(news)
    .orderBy(desc(news.publishDate), desc(news.createdAt), asc(news.id));
  return rows.map(toRecord);
}

/** Одна новость (администратору — любая, пользователю — только видимая ему). */
export async function getNews(tx: Tx, id: string): Promise<NewsRecord | null> {
  const [row] = await tx.select(readFields).from(news).where(eq(news.id, id));
  return row ? toRecord(row) : null;
}

/** Код новой новости: «n» и 12 случайных знаков. */
export function newNewsId(): string {
  return `n${randomBytes(6).toString('hex')}`;
}

/** Поля новости в истории платформы («было → стало»); моменты публикации и правки видны в списке. */
const historyFields = (n: NewsRecord) => ({
  title: n.title,
  type: n.type,
  release: n.release,
  date: n.date,
  short: n.short,
  md: n.md,
  link: n.link ? `${n.link.kind}:${n.link.id}` : null,
  pinned: n.pinned,
  showOnLogin: n.showOnLogin,
  audience: n.audience,
  modules: n.modules.join(', ') || null,
  adminMd: n.adminMd,
  status: n.status,
  off: n.off,
});

/**
 * Новая новость черновиком или сразу опубликованной (прототип: «Сохранить черновик», «Опубликовать»).
 * `id` — код из файла загрузки Excel (Админка → «База знаний (содержимое)», задача 2.39).
 */
export async function createNews(
  tx: Tx,
  input: NewsInput,
  options: { publish: boolean; id?: string },
): Promise<NewsRecord> {
  const [row] = await tx
    .insert(news)
    .values({
      id: options.id ?? newNewsId(),
      ...inputColumns(input),
      status: options.publish ? 'published' : 'draft',
      publishedAt: options.publish ? sql`now()` : null,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning(fields);
  if (input.adminMd) await writeAdminMd(tx, row!.id, input.adminMd);
  const record = toRecord({ ...row!, adminMd: input.adminMd });
  await writePlatformHistory(tx, {
    entity: 'news',
    entityId: record.id,
    action: 'create',
    changes: Object.entries(historyFields(record))
      .filter(([, to]) => to !== null && to !== '')
      .map(([field, to]) => ({ field, to })),
  });
  return record;
}

export type NewsSaveResult =
  | { ok: true; before: NewsRecord; record: NewsRecord }
  /** `not_draft` — уже опубликована, `not_published` — ещё черновик (снимать с публикации нечего). */
  | { ok: false; reason: 'not_found' | 'not_draft' | 'not_published' }
  /** `current` — версия записи в базе сейчас (для «Перечитать»). */
  | { ok: false; reason: 'changed'; current: number };

/**
 * Правка с проверкой версии; «было → стало» — в историю платформы (`news`) в той же транзакции
 * (`withUserContext` администратора платформы).
 */
async function updateNews(
  tx: Tx,
  id: string,
  version: number,
  patch: (before: NewsRecord) => PgUpdateSetSource<typeof news> | 'not_draft' | 'not_published',
  adminMd?: string,
): Promise<NewsSaveResult> {
  const [locked] = await tx.select(readFields).from(news).where(eq(news.id, id)).for('update');
  if (!locked) return { ok: false, reason: 'not_found' };
  const before = toRecord(locked);
  if (before.version !== version) return { ok: false, reason: 'changed', current: before.version };
  const set = patch(before);
  if (set === 'not_draft' || set === 'not_published') return { ok: false, reason: set };
  const [row] = await tx
    .update(news)
    .set({
      ...set,
      version: sql`${news.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(and(eq(news.id, id), eq(news.version, version)))
    .returning(fields);
  if (!row) return { ok: false, reason: 'changed', current: before.version };
  // Второй текст — в той же транзакции, что новость: его правка подняла и её версию.
  if (adminMd !== undefined && adminMd !== before.adminMd) await writeAdminMd(tx, id, adminMd);
  const record = toRecord({ ...row, adminMd: adminMd ?? before.adminMd });
  await writePlatformHistory(tx, {
    entity: 'news',
    entityId: id,
    action: 'update',
    changes: diffChanges(historyFields(before), historyFields(record)),
  });
  return { ok: true, before, record };
}

/**
 * Сохранить правку (прототип newsEditDlg → save): у черновика — «Сохранить черновик» или
 * «Опубликовать»; опубликованная исправляется с отметкой «Изменено» (ТЗ «видно «Изменено
 * ДД.ММ.ГГГГ»»).
 */
export function saveNews(
  tx: Tx,
  id: string,
  version: number,
  input: NewsInput,
  options: { publish: boolean },
): Promise<NewsSaveResult> {
  return updateNews(
    tx,
    id,
    version,
    (before) => ({
      ...inputColumns(input),
      ...(before.status === 'published'
        ? { editedAt: sql`now()` }
        : options.publish
          ? { status: 'published', publishedAt: sql`now()` }
          : {}),
    }),
    input.adminMd,
  );
}

/** «Опубликовать» черновик из меню записи. Уже опубликованная — `not_draft`. */
export function publishNews(tx: Tx, id: string, version: number): Promise<NewsSaveResult> {
  return updateNews(tx, id, version, (before) =>
    before.status === 'draft' ? { status: 'published', publishedAt: sql`now()` } : 'not_draft',
  );
}

/** «Снять с публикации» и «Вернуть в публикацию». Черновик — `not_published`: снимать нечего. */
export function setNewsOff(
  tx: Tx,
  id: string,
  version: number,
  off: boolean,
): Promise<NewsSaveResult> {
  return updateNews(tx, id, version, (before) =>
    before.status === 'published' ? { off } : 'not_published',
  );
}

/** Удалить черновик (опубликованную — только снять с публикации; так же не даст политика базы). */
export async function deleteNewsDraft(
  tx: Tx,
  id: string,
  version: number,
): Promise<
  | { ok: true; before: NewsRecord }
  | { ok: false; reason: 'not_found' | 'not_draft' }
  | { ok: false; reason: 'changed'; current: number }
> {
  const before = await getNews(tx, id);
  if (!before) return { ok: false, reason: 'not_found' };
  if (before.status !== 'draft') return { ok: false, reason: 'not_draft' };
  const rows = await tx
    .delete(news)
    .where(and(eq(news.id, id), eq(news.version, version), eq(news.status, 'draft')))
    .returning({ id: news.id });
  if (!rows.length) return { ok: false, reason: 'changed', current: before.version };
  // Заголовок удалённого черновика — в самой записи истории («черновик «…» удалён»): новости уже нет.
  await writePlatformHistory(tx, {
    entity: 'news',
    entityId: id,
    action: 'delete',
    changes: [{ field: 'title', from: before.title }],
  });
  return { ok: true, before };
}

/** Сколько последних записей видно в «Истории изменений» (прототип pdHistHtml: `h.slice(0, 12)`). */
export const NEWS_HISTORY_SHOWN = 12;

export interface NewsHistoryItem {
  /** Номер записи истории; у сразу опубликованной новости он общий у двух строк. */
  id: number;
  at: Date;
  newsId: string;
  kind: NewsHistoryKind;
  /** Заголовок на момент записи: из неё самой, из прошлой записи с заголовком или нынешний. */
  title: string;
  /** Загрузка из Excel: сколько добавлено, изменено, отключено. */
  counts?: { added: number; changed: number; disabled: number };
  /** Откат загрузки: когда была загрузка. */
  loadedAt?: Date;
}

/**
 * Записи истории новостей: сами новости и загрузки «Новостей» из Excel с их откатами (справочник
 * `kbnews` Админки → «База знаний (содержимое)», задача 2.39).
 */
const NEWS_HISTORY = sql`(${platformAuditLog.entity} = 'news' or (${platformAuditLog.entity} = 'platform_dict' and ${platformAuditLog.entityId} = 'kbnews:'))`;

/**
 * «История изменений · N» под списком новостей в Админке: всего строк и последние 12, новые сверху
 * (история платформы, сущность `news`; читает только администратор платформы — политика таблицы).
 * Новость, созданная сразу опубликованной, — одна запись истории, но две строки (`newsHistoryKinds`).
 * Состояние до правки — последнее записанное `status` этой новости; у новостей начального наполнения
 * записи о создании нет — для них нынешнее.
 */
export async function newsAdminHistory(
  tx: Tx,
): Promise<{ total: number; items: NewsHistoryItem[] }> {
  const [count] = await tx
    .select({
      total: sql<number>`(count(*) + count(*) filter (where ${platformAuditLog.action} = 'create' and ${platformAuditLog.changes} @> '[{"field":"status","to":"published"}]'::jsonb))::int`,
    })
    .from(platformAuditLog)
    .where(NEWS_HISTORY);
  const rows = await tx.execute<{
    id: number | string;
    at: Date | string;
    news_id: string;
    action: string;
    changes: { field: string; from?: unknown; to?: unknown }[];
    status_before: string | null;
    title: string | null;
  }>(sql`
    select h.id, h.at, h.entity_id as news_id, h.action, h.changes,
      coalesce(
        (select c->>'to' from platform_audit_log p cross join lateral jsonb_array_elements(p.changes) c
          where p.entity = 'news' and p.entity_id = h.entity_id and p.id < h.id and c->>'field' = 'status'
          order by p.id desc limit 1),
        n.status
      ) as status_before,
      coalesce(
        (select coalesce(c->>'to', c->>'from') from jsonb_array_elements(h.changes) c
          where c->>'field' = 'title' limit 1),
        (select c->>'to' from platform_audit_log p cross join lateral jsonb_array_elements(p.changes) c
          where p.entity = 'news' and p.entity_id = h.entity_id and p.id < h.id and c->>'field' = 'title'
          order by p.id desc limit 1),
        n.title
      ) as title
    from platform_audit_log h
    left join news n on h.entity = 'news' and n.id = h.entity_id
    where h.entity = 'news' or (h.entity = 'platform_dict' and h.entity_id = 'kbnews:')
    order by h.at desc, h.id desc
    limit ${NEWS_HISTORY_SHOWN}`);
  return {
    total: count?.total ?? 0,
    items: [...rows]
      .flatMap((r) =>
        newsHistoryKinds(
          r.action,
          r.changes,
          r.status_before === 'published' || r.status_before === 'draft' ? r.status_before : null,
        ).map((kind): NewsHistoryItem => {
          const item = {
            id: Number(r.id),
            at: new Date(r.at),
            newsId: kind === 'import' || kind === 'rollback' ? '' : r.news_id,
            kind,
            title: r.title ?? '',
          };
          const n = (field: string) => Number(r.changes.find((c) => c.field === field)?.to ?? 0);
          if (kind === 'import') {
            return {
              ...item,
              counts: { added: n('added'), changed: n('changed'), disabled: n('disabled') },
            };
          }
          const at = r.changes.find((c) => c.field === 'loadedAt')?.to;
          return kind === 'rollback' && typeof at === 'string'
            ? { ...item, loadedAt: new Date(at) }
            : item;
        }),
      )
      .slice(0, NEWS_HISTORY_SHOWN),
  };
}
