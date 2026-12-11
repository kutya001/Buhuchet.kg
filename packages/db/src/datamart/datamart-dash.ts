import type { DmLinkLogResult, DmLinkTryOutcome, IsoDate } from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client';

/*
 * Дашборды «Витрины данных» и ссылки на них с кодом (доработки 11.12.2026: дашборды в Витрине данных и
 * просмотр по ссылке; этап 0, миграции 0198–0199; docs/decisions.md п. О-97). Дашборд и своё представление —
 * в контексте организации (RLS), общая память результатов — в контексте того, кто запускает шаблон.
 * Страница по ссылке без входа: ссылку находит и код сверяет база (`app.dm_link_*`, SECURITY DEFINER), всё
 * остальное — уже в контексте организации ссылки.
 */

const asDate = (v: unknown): Date | null =>
  v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v));
const mustDate = (v: unknown): Date => asDate(v) ?? new Date(NaN);
const isoDate = (v: unknown): IsoDate =>
  (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) as IsoDate;

/** Опубликованный дашборд шаблона: тело, «Версия N», когда опубликован. */
export interface DmDashboard {
  templateId: string;
  body: unknown;
  number: number;
  publishedAt: Date;
}

/**
 * Опубликованный дашборд шаблона в контексте: организация видит его, только если видит сам шаблон (RLS
 * `dm_dashboards_org_read`), администратор платформы — любой. Нет — null.
 */
export async function dmDashboardOf(tx: Tx, templateId: string): Promise<DmDashboard | null> {
  const [row] = await tx.execute<{ body: unknown; number: number; published_at: unknown }>(sql`
    select body, number, published_at from public.dm_dashboards where template_id = ${templateId}::uuid`);
  return row
    ? {
        templateId,
        body: row.body,
        number: row.number,
        publishedAt: mustDate(row.published_at),
      }
    : null;
}

/** Шапка результата в общей памяти: столбцы, сколько строк, обрезан ли, время запроса, когда взят. */
export interface DashCacheHead {
  parts: number;
  columns: unknown;
  rowCount: number;
  more: boolean;
  ms: number;
  at: Date;
  /** Сколько секунд назад взят (по часам базы). */
  ageSeconds: number;
}

/** Часть результата из общей памяти, если её срок не вышел; иначе null. */
export async function dashCacheRead(
  tx: Tx,
  key: string,
  part: number,
): Promise<{ head: DashCacheHead; data: string } | null> {
  const [row] = await tx.execute<{
    parts: number;
    columns: unknown;
    row_count: number;
    more: boolean;
    ms: number;
    at: unknown;
    age: number;
    data: string;
  }>(sql`
    select parts, columns, row_count, more, ms, at,
      extract(epoch from now() - at)::float8 as age, data
    from public.dm_dash_cache
    where key = ${key} and part = ${part}::integer and expires_at > now()`);
  if (!row) return null;
  return {
    head: {
      parts: row.parts,
      columns: row.columns,
      rowCount: row.row_count,
      more: row.more,
      ms: row.ms,
      at: mustDate(row.at),
      ageSeconds: Number(row.age),
    },
    data: row.data,
  };
}

/**
 * Положить результат в общую память на `seconds` секунд (прежний с тем же ключом заменяется) и убрать
 * просроченные результаты этой же организации — чтобы таблица не росла до ночной очистки. Организация —
 * из контекста (у шаблона Админки — пусто). Отвечает, когда взят результат. Два одновременных запуска
 * одного ключа не падают на уникальности: вторая запись заменяет части первой, а смешать части разных
 * запусков не даёт отметка `at` (часть с другим `at` — 409 у читающего).
 */
export async function dashCacheWrite(
  tx: Tx,
  e: {
    key: string;
    orgId: string | null;
    templateId: string;
    columns: unknown;
    rowCount: number;
    more: boolean;
    ms: number;
    parts: readonly string[];
    seconds: number;
  },
): Promise<Date> {
  await tx.execute(sql`
    delete from public.dm_dash_cache
    where key = ${e.key} or (org_id is not distinct from ${e.orgId}::uuid and expires_at <= now())`);
  const columns = JSON.stringify(e.columns);
  let at: Date | null = null;
  for (let part = 0; part < e.parts.length; part++) {
    const [row] = await tx.execute<{ at: unknown }>(sql`
      insert into public.dm_dash_cache (key, part, org_id, template_id, parts, columns, row_count, more,
        ms, data, expires_at)
      values (${e.key}, ${part}::integer, ${e.orgId}::uuid, ${e.templateId}::uuid,
        ${e.parts.length}::integer, ${columns}::jsonb, ${e.rowCount}::integer, ${e.more}, ${e.ms}::integer,
        ${e.parts[part]!}, now() + make_interval(secs => ${e.seconds}::integer))
      on conflict (key, part) do update set org_id = excluded.org_id, template_id = excluded.template_id,
        parts = excluded.parts, columns = excluded.columns, row_count = excluded.row_count,
        more = excluded.more, ms = excluded.ms, data = excluded.data, at = excluded.at,
        expires_at = excluded.expires_at
      returning at`);
    at ??= mustDate(row?.at);
  }
  return at ?? new Date();
}

/** Число действующих ссылок организации (не отозвана, не истекла, не закрыта) — предел 20. */
export async function dmLiveLinkCount(tx: Tx, today: IsoDate): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(sql`
    select count(*)::integer as n from public.dm_links
    where revoked_at is null and closed_at is null and till >= ${today}::date`);
  return row?.n ?? 0;
}

/** Ссылки организации выдаются по очереди: предел 20 действующих не обойти одновременными выдачами. */
export async function lockDmLinks(tx: Tx, orgId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`dm_links:${orgId}`}, 0))`);
}

/**
 * Новая ссылка от имени вошедшего сотрудника в контексте его организации (политика вставки 0198): адрес и
 * код — хешами и зашифрованными (считает вызывающий), срок — «Действует до» по Бишкеку. Предел действующих и
 * права проверяет вызывающий под `lockDmLinks`.
 */
export async function insertDmLink(
  tx: Tx,
  l: {
    templateId: string;
    name: string;
    term: number;
    till: IsoDate;
    contractorId: string | null;
    params: Record<string, string | null> | null;
    notify: boolean;
    slugHash: string;
    slugEnc: string;
    codeHash: string;
    codeEnc: string;
  },
): Promise<{ id: string; createdAt: Date }> {
  const [row] = await tx.execute<{ id: string; created_at: unknown }>(sql`
    insert into public.dm_links (template_id, name, term, till, contractor_id, params, notify, slug_hash,
      slug_enc, code_hash, code_enc)
    values (${l.templateId}::uuid, ${l.name}, ${l.term}::integer, ${l.till}::date,
      ${l.contractorId}::uuid, ${l.params === null ? null : JSON.stringify(l.params)}::jsonb, ${l.notify},
      ${l.slugHash}, ${l.slugEnc}, ${l.codeHash}, ${l.codeEnc})
    returning id, created_at`);
  if (!row) throw new Error('dm_links: ссылка не записана');
  return { id: row.id, createdAt: mustDate(row.created_at) };
}

/** Что пишется в журнал открытий об открывшем (блок 6, пункт 1). */
export interface DmLinkVisitorMeta {
  ip: string | null;
  country: string | null;
  city: string | null;
  device: string | null;
  browser: string | null;
  os: string | null;
}

/**
 * Строка журнала открытий в контексте организации ссылки: «Смена параметра» и «Обновить данные» (блок 6,
 * пункт 2), открытие со страницы контрагента (блок 7). Записи не меняются.
 */
export async function writeDmLinkLog(
  tx: Tx,
  e: {
    linkId: string;
    result: DmLinkLogResult;
    name: string | null;
    fromPage?: boolean;
    meta: DmLinkVisitorMeta;
    note?: string | null;
  },
): Promise<void> {
  const cut = (v: string | null, n: number) => (v === null ? null : v.slice(0, n));
  await tx.execute(sql`
    insert into public.dm_link_log (link_id, result, name, from_page, ip, country, city, device, browser,
      os, note)
    values (${e.linkId}::uuid, ${e.result}, ${cut(e.name, 60)}, ${e.fromPage ?? false},
      ${cut(e.meta.ip, 64)}, ${cut(e.meta.country, 64)}, ${cut(e.meta.city, 100)},
      ${cut(e.meta.device, 20)}, ${cut(e.meta.browser, 60)}, ${cut(e.meta.os, 60)},
      ${cut(e.note ?? null, 300)})`);
}

/** Организация ссылки для страницы без входа: название, не заблокирована ли, «Дашборды по ссылке». */
export interface DmLinkOrgFacts {
  orgName: string;
  active: boolean;
  dashLinks: boolean;
  /** Название закреплённого контрагента (нет закреплённого — null). */
  contractorName: string | null;
}

/**
 * Факты организации контекста для страницы по ссылке (доработки 11.12.2026, блок 5, пункт 11): ссылка не
 * работает у заблокированной организации и при выключенных «Дашбордах по ссылке». Подписку проверяет
 * вызывающий (`orgSubscriptionClosed`).
 */
export async function dmLinkOrgFacts(
  tx: Tx,
  contractorId: string | null,
): Promise<DmLinkOrgFacts | null> {
  const [row] = await tx.execute<{
    name: string;
    active: boolean;
    dash_links: boolean;
    cp_name: string | null;
  }>(sql`
    select o.name, o.status = 'active' as active,
      coalesce(s.dash_links, false) as dash_links,
      (select c.name from public.contractors c where c.id = ${contractorId}::uuid) as cp_name
    from public.organizations o
    left join public.org_settings s on s.org_id = o.id
    where o.id = app.current_org_id()`);
  return row
    ? {
        orgName: row.name,
        active: row.active,
        dashLinks: row.dash_links,
        contractorName: row.cp_name,
      }
    : null;
}

/** Что база сказала о ссылке для браузера (`app.dm_link_state`). */
export type DmLinkTarget =
  | { state: 'code' | 'closed' }
  | { state: 'ip_locked' | 'locked'; until: Date }
  | {
      state: 'open';
      linkId: string;
      orgId: string;
      templateId: string;
      contractorId: string | null;
      params: Record<string, string | null> | null;
      till: IsoDate;
      name: string;
      visitor: string;
      createdBy: string;
    };

/**
 * Страница по ссылке без входа (миграция 0199): хеши адреса, токена из cookie и адреса IP, «сегодня» по
 * Бишкеку. Неизвестная, отозванная, истёкшая и закрытая ссылка — `code`, как обычная.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-176
export async function dmLinkTarget(
  db: Db | Tx,
  q: { slugHash: string; tokenHash: string | null; ipHash: string; today: IsoDate },
): Promise<DmLinkTarget> {
  const [r] = await db.execute<{
    state: string;
    until: unknown;
    link_id: string | null;
    org_id: string | null;
    template_id: string | null;
    contractor_id: string | null;
    params: Record<string, string | null> | null;
    till: unknown;
    name: string | null;
    visitor: string | null;
    created_by: string | null;
  }>(
    sql`select * from app.dm_link_state(${q.slugHash}, ${q.tokenHash}, ${q.ipHash}, ${q.today}::date)`,
  );
  if (!r) return { state: 'code' };
  if (r.state === 'open') {
    return {
      state: 'open',
      linkId: r.link_id!,
      orgId: r.org_id!,
      templateId: r.template_id!,
      contractorId: r.contractor_id,
      params: r.params,
      till: isoDate(r.till),
      name: r.name!,
      visitor: r.visitor!,
      createdBy: r.created_by!,
    };
  }
  if (r.state === 'ip_locked' || r.state === 'locked')
    return { state: r.state, until: mustDate(r.until) };
  return { state: r.state === 'closed' ? 'closed' : 'code' };
}

/** Пределы ввода кода (из `DM_LINK_*` @buhuchet/domain; тесты — свои). */
export interface DmLinkLimits {
  tries: number;
  lockMinutes: number;
  dayMax: number;
  ipMax: number;
  ipWindowMinutes: number;
  ipLockMinutes: number;
  rememberDays: number;
  maxGrants: number;
}

export interface DmLinkTry {
  outcome: DmLinkTryOutcome;
  /** У `wrong` — сколько неверных кодов ещё можно ввести с этого адреса. */
  triesLeft: number | null;
  until: Date | null;
  linkId: string | null;
  orgId: string | null;
  /** Ссылку закрыл этот неверный код (сообщить выдавшему и владельцам, блок 5, пункт 12). */
  closedNow: boolean;
}

/** Ввод кода на странице без входа (`app.dm_link_try_code`, миграция 0199): порядок и пределы — там. */
export async function dmLinkTryCode(
  db: Db,
  q: {
    slugHash: string;
    codeHash: string;
    ipHash: string;
    tokenHash: string;
    today: IsoDate;
    visitor: string;
    meta: DmLinkVisitorMeta;
    limits: DmLinkLimits;
  },
): Promise<DmLinkTry> {
  const m = q.limits;
  const [r] = await db.execute<{
    outcome: DmLinkTryOutcome;
    tries_left: number | null;
    until: unknown;
    link_id: string | null;
    org_id: string | null;
    closed_now: boolean;
  }>(sql`
    select * from app.dm_link_try_code(${q.slugHash}, ${q.codeHash}, ${q.ipHash}, ${q.tokenHash},
      ${q.today}::date, ${q.visitor}, ${JSON.stringify(q.meta)}::jsonb, ${m.tries}::integer,
      ${m.lockMinutes}::integer, ${m.dayMax}::integer, ${m.ipMax}::integer, ${m.ipWindowMinutes}::integer,
      ${m.ipLockMinutes}::integer, ${m.rememberDays}::integer, ${m.maxGrants}::integer)`);
  if (!r) throw new Error('dm_link_try_code: нет ответа');
  return {
    outcome: r.outcome,
    triesLeft: r.tries_left,
    until: asDate(r.until),
    linkId: r.link_id,
    orgId: r.org_id,
    closedNow: r.closed_now,
  };
}

/**
 * Браузер с кодом открыл данные ссылки (`app.dm_link_seen`, миграция 0199): запомнить значения параметров
 * и ответить прежние — по ним сервер сам решает, писать ли «Смена параметра» (блок 6, пункт 2), не веря
 * слову браузера. `known` false — браузер не запомнен (код сменён, срок вышел, «Выйти») — нужен код.
 */
export async function dmLinkSeen(
  db: Db,
  slugHash: string,
  tokenHash: string,
  params: Record<string, unknown>,
): Promise<{ known: boolean; before: Record<string, unknown> | null }> {
  const [r] = await db.execute<{ known: boolean; before: Record<string, unknown> | null }>(sql`
    select * from app.dm_link_seen(${slugHash}, ${tokenHash}, ${JSON.stringify(params)}::jsonb)`);
  return { known: r?.known ?? false, before: r?.before ?? null };
}

/** «Выйти»: браузер забывает код ссылки. */
export async function dmLinkForget(db: Db, slugHash: string, tokenHash: string): Promise<void> {
  await db.execute(sql`select app.dm_link_forget(${slugHash}, ${tokenHash})`);
}

/**
 * «Очистка журналов»: запомненные браузеры (истёкшие, прежнего кода, у отозванных и закрытых ссылок),
 * журнал открытий старше `logDays` дней, просроченная общая память дашбордов. Сколько строк удалено.
 */
export async function cleanupDmLinks(db: Db, logDays: number): Promise<number> {
  const [row] = await db.execute<{ removed: number }>(
    sql`select app.dm_links_cleanup(${logDays}::integer) as removed`,
  );
  return row?.removed ?? 0;
}
