import {
  auditActorName,
  calendarAdminYears,
  calendarCopyPlan,
  calendarEntryChanges,
  calendarKindOff,
  calendarPut,
  calendarPutProblems,
  calendarSpecialDays,
  calendarView,
  calendarYear,
  CALENDAR_DAY_COLUMNS,
  CALENDAR_DAY_SORT,
  nextWorkingDay,
  productionCalendar as calendarOf,
  weekdayMondayFirst,
  type CalendarCopyItem,
  type CalendarDayKind,
  type CalendarEditKind,
  type CalendarEntry,
  type CalendarPutProblem,
  type CalendarSpecialDay,
  type CalendarState,
  type CalendarYearInfo,
  type HistoryChange,
  type IsoDate,
  type ListQuery,
} from '@buhuchet/domain';
import { and, asc, count, desc, eq, sql, type SQL } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { AdminDictHistoryItem } from './admin-platform-dicts';
import { lockDictLoads } from './dict-loads-lock';
import type { Db, Tx } from '../client';
import {
  selectListExport,
  selectListPage,
  selectListValues,
  type ListColumn,
  type ListColumns,
  type ListFrom,
  type ListTexts,
} from '../list';
import { writePlatformHistory } from '../platform-history';
import { platformAuditLog, productionCalendar, productionCalendarYears } from '../schema';

/*
 * «Производственный календарь» (ТЗ «Производственный календарь КР»; доработки 23.12.2026, П2; прототип v215
 * modules/prod-cal.js, admin/prod-cal-admin.js): состояние календаря — записи, по которым переносятся сроки
 * (`production_calendar`), и сведения о годах из приказов (`production_calendar_years`); «Список» особых дней
 * года; правка дня и копирование на следующий год. Читают все, пишет администратор платформы функциями
 * базы (миграции 0051, 0068, 0209), история — в `platform_audit_log` (сущность `platform_dict`, ключ
 * `calendar:<день>`).
 */

/** День календаря текущего и следующего года для Excel: запись (`key`) на дату года. */
export interface AdminCalendarDayRecord {
  key: string;
  date: IsoDate;
  kind: CalendarDayKind;
  name: string;
  everyYear: boolean;
  version: number;
}

const entityId = (day: string) => `calendar:${day}`;

async function calendarRecords(tx: Db | Tx) {
  return tx.select().from(productionCalendar).orderBy(asc(productionCalendar.day));
}

const entryOf = (r: { day: string; kind: CalendarDayKind; name: string }): CalendarEntry => ({
  day: r.day,
  kind: r.kind,
  name: r.name,
});

/**
 * Дни текущего и следующего года по Бишкеку: праздник «каждый год» — в обоих годах, если на эту дату нет
 * своей записи; отменённый на дату — не показывается (правила — `calendarYear`).
 */
export async function calendarDays(tx: Tx, today: IsoDate): Promise<AdminCalendarDayRecord[]> {
  const rows = await calendarRecords(tx);
  const versions = new Map(rows.map((r) => [r.day, r.version]));
  const entries = rows.map(entryOf);
  return calendarAdminYears(today).flatMap((year) =>
    calendarYear(entries, year).map((d) => {
      const key = d.everyYear ? d.date.slice(5) : d.date;
      return { key, ...d, version: versions.get(key)! };
    }),
  );
}

/* ───────────── Состояние ───────────── */

/** Календарь целиком и версии записей — для правки. */
export interface StoredCalendar {
  state: CalendarState;
  entryVersions: ReadonlyMap<string, number>;
  yearVersions: ReadonlyMap<number, number>;
}

export async function storedCalendar(tx: Db | Tx): Promise<StoredCalendar> {
  const entries = await calendarRecords(tx);
  const years = await tx
    .select()
    .from(productionCalendarYears)
    .orderBy(asc(productionCalendarYears.year));
  return {
    state: {
      entries: entries.map(entryOf),
      years: years.map((y): CalendarYearInfo => ({
        year: y.year,
        orderNo: y.orderNo,
        orderDate: y.orderDate,
        replaces: y.replaces,
        fileName: y.fileName,
        note: y.note,
        marks: y.marks,
        norm: y.norm,
        averages: y.averages,
        loaded: y.loaded,
      })),
    },
    entryVersions: new Map(entries.map((r) => [r.day, r.version])),
    yearVersions: new Map(years.map((y) => [y.year, y.version])),
  };
}

/** JSON с ключами по алфавиту: jsonb хранит ключи в своём порядке. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );

export const sameCalendar = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/** Отметка состояния: календарь не изменился, пока было открыто окно «Загрузить файл года». */
export const calendarStamp = (state: CalendarState): string =>
  createHash('sha256').update(stable(state)).digest('hex');

export interface CalendarDayEdit {
  date: IsoDate;
  by: string | null;
  at: Date;
}

/** Кто и когда правил дни вручную — последняя запись истории каждой даты; видит только администратор. */
export async function calendarDayEdits(tx: Tx): Promise<CalendarDayEdit[]> {
  const rows = await tx
    .selectDistinctOn([platformAuditLog.entityId], {
      id: platformAuditLog.entityId,
      at: platformAuditLog.at,
      by: platformAuditLog.actorUserId,
    })
    .from(platformAuditLog)
    .where(
      and(
        eq(platformAuditLog.entity, 'platform_dict'),
        sql`${platformAuditLog.entityId} ~ '^calendar:[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
      ),
    )
    .orderBy(platformAuditLog.entityId, desc(platformAuditLog.at), desc(platformAuditLog.id));
  return rows.map((r) => ({
    date: r.id.slice('calendar:'.length),
    by: auditActorName(r.by, null),
    at: r.at,
  }));
}

/* ───────────── Список особых дней года ───────────── */

/** Особый день года: `moved` — рабочий день, на который переносится срок; у рабочих дней — пусто. */
export interface CalendarDayRecord extends CalendarSpecialDay {
  moved: IsoDate | null;
  edit: CalendarDayEdit | null;
}

/** Столбец строки из `jsonb_to_recordset`: ключи — постоянные имена столбцов, не ввод пользователя. */
const field = (key: string) => sql.raw(`"r"."${key}"`);

/** Строка списка: тексты столбцов, подписи кодов (`<ключ>_text`) и служебные поля. */
function listRow(x: CalendarDayRecord, ord: number, t: ListTexts) {
  const dow = weekdayMondayFirst(x.date);
  return {
    ord,
    date: x.date,
    dow: String(dow),
    dow_text: t(`pdicts.cal.dow.${dow}`),
    // У дня без названия — его вид (прототип pcalSpecial).
    name: x.name || t(`prodcal.kind.${x.kind}`),
    kind: x.kind,
    kind_text: t(`prodcal.kind.${x.kind}`),
    moved: x.moved,
    updated_at: x.edit?.at.toISOString() ?? null,
    updated_by: x.edit?.by ?? null,
  };
}

const RECORD_DEFS = [
  'ord integer',
  'date date',
  'dow text',
  'dow_text text',
  'name text',
  'kind text',
  'kind_text text',
  'moved date',
  'updated_at timestamptz',
  'updated_by text',
].join(', ');

function recordset(rows: readonly ReturnType<typeof listRow>[]): SQL {
  return sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as r(${sql.raw(RECORD_DEFS)})`;
}

/** Столбцы с кодом в значении: на экране и в сортировке — подпись. */
const TEXT_SHOWN = new Set(['dow', 'kind']);

/** `audit` — «Изменено» и «Изменил»: только администратору платформы. */
export function calendarDayListColumns(audit: boolean): ListColumns {
  const columns: Record<string, ListColumn> = {};
  for (const c of CALENDAR_DAY_COLUMNS) {
    const column: ListColumn = { type: c.type, label: c.label, value: field(c.key) };
    if (TEXT_SHOWN.has(c.key)) {
      column.display = field(`${c.key}_text`);
      // День недели — по порядку недели, вид дня — по подписи.
      column.sort =
        c.key === 'dow'
          ? { value: field('dow'), text: false }
          : { value: field(`${c.key}_text`), text: true };
    }
    columns[c.key] = column;
  }
  if (!audit) return columns;
  return {
    ...columns,
    updatedAt: { type: 'datetime', label: 'grid.col.updated_at', value: field('updated_at') },
    updatedBy: { type: 'enum', label: 'grid.col.updated_by', value: field('updated_by') },
  };
}

const NATURAL = [field('ord')];

const sorted = (query: ListQuery): ListQuery =>
  query.sort === undefined ? { ...query, sort: CALENDAR_DAY_SORT } : query;

export interface CalendarDaysOf {
  year: number;
  t: ListTexts;
  /** Администратор платформы: с «Изменил» и «Изменено». */
  audit: boolean;
}

async function listSource(tx: Tx, { year, t, audit }: CalendarDaysOf) {
  const { state } = await storedCalendar(tx);
  const edits = new Map(audit ? (await calendarDayEdits(tx)).map((e) => [e.date, e] as const) : []);
  const calendar = calendarOf(state.entries);
  const days = calendarSpecialDays(calendarView(state), year).map((x): CalendarDayRecord => ({
    ...x,
    moved: calendarKindOff(x.kind) ? nextWorkingDay(calendar, x.date) : null,
    edit: edits.get(x.date) ?? null,
  }));
  return { days, source: recordset(days.map((x, i) => listRow(x, i + 1, t))) };
}

const fromOf =
  (tx: Tx, source: SQL): ListFrom =>
  (fields) =>
    tx.select(fields).from(source).$dynamic();

/** «Список» календаря: всё, что отличается от обычной недели, — общим механизмом списков. */
export async function listCalendarDaysPage(tx: Tx, query: ListQuery, of: CalendarDaysOf) {
  const { days, source } = await listSource(tx, of);
  const byDate = new Map(days.map((x) => [x.date, x]));
  const page = await selectListPage({
    query: sorted(query),
    columns: calendarDayListColumns(of.audit),
    natural: NATURAL,
    defaultSort: CALENDAR_DAY_SORT,
    scope: undefined,
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({ date: sql<string>`${field('date')}::text`, ...window })
        .from(source)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: fromOf(tx, source),
  });
  return { ...page, rows: page.rows.map((r) => byDate.get(r.date)!) };
}

/** Значения столбца для фильтра-галочек; `q` — «Найти значение». */
export async function listCalendarDayValues(tx: Tx, key: string, of: CalendarDaysOf, q?: string) {
  const { source } = await listSource(tx, of);
  return selectListValues({
    columns: calendarDayListColumns(of.audit),
    key,
    scope: undefined,
    from: fromOf(tx, source),
    q,
  });
}

/** Дни под поиском и фильтрами для выгрузки в Excel, столбцы `keys`. */
export async function exportCalendarDays(
  tx: Tx,
  query: ListQuery,
  keys: readonly string[],
  of: CalendarDaysOf,
) {
  const { source } = await listSource(tx, of);
  return selectListExport({
    query: sorted(query),
    columns: calendarDayListColumns(of.audit),
    keys,
    natural: NATURAL,
    defaultSort: CALENDAR_DAY_SORT,
    scope: undefined,
    from: fromOf(tx, source),
  });
}

/* ───────────── Правка ───────────── */

/** Вставка дня функцией базы: версия; 0 — день уже есть; null — не администратор. */
async function insertDay(tx: Tx, day: string, kind: CalendarDayKind, name: string) {
  const [row] = await tx.execute<{ version: number | null }>(
    sql`select app.admin_calendar_insert(${day}, ${kind}, ${name}) as version`,
  );
  return row?.version ?? null;
}

const createdHistory = (day: string, kind: CalendarDayKind, name: string) => ({
  entity: 'platform_dict' as const,
  entityId: entityId(day),
  action: 'create' as const,
  changes: [{ field: 'kind', to: kind }, ...(name ? [{ field: 'name', to: name }] : [])],
});

/** Запись не прошла: не администратор или запись успели изменить — транзакция откатывается. */
function mustSave(ok: unknown, what: string): void {
  if (!ok) throw new Error(`Производственный календарь: ${what} не сохранён`);
}

/**
 * Привести календарь к состоянию `after`: записываются только отличия от `stored`. Вызывающий держит
 * `lockDictLoads` и прочитал `stored` под ним, поэтому версии не устаревают.
 */
export async function saveCalendar(
  tx: Tx,
  stored: StoredCalendar,
  after: CalendarState,
): Promise<void> {
  const { removed, added, changed } = calendarEntryChanges(stored.state, after);
  for (const e of removed) {
    const [row] = await tx.execute<{ ok: boolean | null }>(
      sql`select app.admin_calendar_delete(${e.day}, ${stored.entryVersions.get(e.day)!}) as ok`,
    );
    mustSave(row?.ok, e.day);
  }
  for (const e of added) mustSave(await insertDay(tx, e.day, e.kind, e.name), e.day);
  for (const e of changed) {
    const [row] = await tx.execute<{ version: number | null }>(
      sql`select app.admin_calendar_update(${e.day}, ${e.kind}, ${e.name}, ${stored.entryVersions.get(e.day)!}) as version`,
    );
    mustSave(row?.version, e.day);
  }
  const was = new Map(stored.state.years.map((y) => [y.year, y]));
  const now = new Set(after.years.map((y) => y.year));
  for (const info of after.years) {
    if (sameCalendar(was.get(info.year), info)) continue;
    const { year, ...data } = info;
    const [row] = await tx.execute<{ version: number | null }>(
      sql`select app.admin_calendar_year_save(${year}, ${JSON.stringify(data)}::jsonb, ${stored.yearVersions.get(year) ?? null}::integer) as version`,
    );
    mustSave(row?.version, `год ${year}`);
  }
  for (const year of was.keys()) {
    if (now.has(year)) continue;
    const [row] = await tx.execute<{ ok: boolean | null }>(
      sql`select app.admin_calendar_year_delete(${year}, ${stored.yearVersions.get(year)!}) as ok`,
    );
    mustSave(row?.ok, `год ${year}`);
  }
}

/** «Было → стало» дня для истории: вид и название. */
function dayChanges(before: CalendarState, after: CalendarState, date: IsoDate): HistoryChange[] {
  const [was, now] = [calendarView(before), calendarView(after)];
  const changes: HistoryChange[] = [];
  if (was.kind(date) !== now.kind(date))
    changes.push({ field: 'day', from: was.kind(date), to: now.kind(date) });
  if (was.name(date) !== now.name(date))
    changes.push({ field: 'name', from: was.name(date), to: now.name(date) });
  return changes;
}

/*
 * Сроки несданных отчётов после правки календаря (прототип recalcDues) пересчитывает вызывающий после
 * конца транзакции: `redueAllOrgs` с областью «календарь» — каждая организация своей транзакцией.
 */

export type AdminCalendarPutResult =
  /** `changed` — день стал другим; прежний вид и название — нечего сохранять и пересчитывать. */
  { ok: true; changed: boolean } | { ok: false; reason: 'invalid'; problem: CalendarPutProblem };

/**
 * «Изменить день календаря» (прототип v215 pcalEditDlg): любой из семи видов дня только на эту дату, в
 * текущем или следующем году.
 */
export async function adminCalendarPut(
  tx: Tx,
  input: { date: string; kind: CalendarEditKind; name: string },
  today: IsoDate,
): Promise<AdminCalendarPutResult> {
  const [problem] = calendarPutProblems(input, calendarAdminYears(today));
  if (problem) return { ok: false, reason: 'invalid', problem };
  await lockDictLoads(tx);
  const stored = await storedCalendar(tx);
  const after = calendarPut(stored.state, input.date, input.kind, input.name);
  if (sameCalendar(stored.state, after)) return { ok: true, changed: false };
  await saveCalendar(tx, stored, after);
  const changes = dayChanges(stored.state, after, input.date);
  if (changes.length) {
    await writePlatformHistory(tx, {
      entity: 'platform_dict',
      entityId: entityId(input.date),
      action: 'update',
      changes,
    });
  }
  return { ok: true, changed: true };
}

/** Что скопирует «Календарь на следующий год копированием»: год, в который копируется, и дни. */
export async function adminCalendarCopyPlan(
  tx: Tx,
  today: IsoDate,
): Promise<{ year: number; items: CalendarCopyItem[] }> {
  const [year, next] = calendarAdminYears(today);
  const entries = (await calendarRecords(tx)).map(entryOf);
  return { year: next, items: calendarCopyPlan(entries, year) };
}

/**
 * «Календарь на следующий год копированием» (прототип calCopyDlg): дни «только в этом году» текущего
 * года — на ту же дату следующего; уже занятые даты не трогаются. Отвечает, сколько скопировано.
 */
export async function adminCalendarCopy(
  tx: Tx,
  today: IsoDate,
): Promise<{ ok: true; year: number; copied: number } | { ok: false }> {
  await lockDictLoads(tx);
  const plan = await adminCalendarCopyPlan(tx, today);
  const history = [];
  for (const [i, x] of plan.items.entries()) {
    const version = await insertDay(tx, x.to, x.kind, x.name);
    // Пусто — в контексте не администратор: тогда уже первый день не записан. После записанных дней
    // так не бывает, но если случится — исключение откатывает всё копирование.
    if (version === null && i === 0) return { ok: false };
    if (version === null) throw new Error(`День ${x.to} не скопирован`);
    if (version > 0) history.push(createdHistory(x.to, x.kind, x.name));
  }
  await writePlatformHistory(tx, ...history);
  return { ok: true, year: plan.year, copied: history.length };
}

// ОТКЛОНЕНИЕ: docs/deviations.md#Д-6
/**
 * «История изменений» календаря (ТЗ: «История видна блоком «История изменений» под каждым
 * справочником»; в прототипе у календаря блока нет): последние записи, сначала новые, и сколько всего.
 * Код записи — день, подпись — название дня из самой записи (у удалённого дня — из записи удаления).
 */
export async function adminCalendarHistory(
  tx: Tx,
  limit: number,
): Promise<{ total: number; items: AdminDictHistoryItem[] }> {
  const where = and(
    eq(platformAuditLog.entity, 'platform_dict'),
    sql`starts_with(${platformAuditLog.entityId}, 'calendar:')`,
  );
  const [rows, [counted]] = await Promise.all([
    tx
      .select()
      .from(platformAuditLog)
      .where(where)
      .orderBy(desc(platformAuditLog.at), desc(platformAuditLog.id))
      .limit(limit),
    tx.select({ n: count() }).from(platformAuditLog).where(where),
  ]);
  return {
    total: counted?.n ?? 0,
    items: rows.map((r) => {
      const changes = (r.changes ?? []) as HistoryChange[];
      const name = changes.find((c) => c.field === 'name');
      return {
        id: String(r.id),
        at: r.at,
        actor: auditActorName(r.actorUserId, null),
        action: r.action,
        code: r.entityId.slice('calendar:'.length),
        label: String(name?.to ?? name?.from ?? ''),
        changes,
      };
    }),
  };
}
