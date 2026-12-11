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

/** Строка вкладки «Ссылки» (блок 5, пункт 1; блок 6, пункт 3; прототип `renderDmLinks`). */
export interface DmLinkListRow {
  id: string;
  /** Организация ссылки (у Админки — столбец «Организация»). */
  orgId: string;
  orgName: string | null;
  name: string;
  notify: boolean;
  templateId: string;
  /** Название шаблона; шаблон больше не виден организации — null. */
  templateName: string | null;
  contractorId: string | null;
  contractorName: string | null;
  term: number;
  till: IsoDate;
  closedAt: Date | null;
  revokedAt: Date | null;
  /** Отозвал администратор платформы (не сотрудник организации) — «администратор платформы». */
  revokedByAdmin: boolean;
  revokedByName: string | null;
  createdBy: string;
  createdByName: string | null;
  /** Выдавший уволен — «(уволен)» после имени. */
  createdByFired: boolean;
  createdAt: Date;
  lastAt: Date | null;
  lastName: string | null;
  opens30: number;
  version: number;
}

/**
 * Ссылки организации контекста от новых к старым: выдавший и отозвавший — по сотрудникам организации,
 * «Последнее открытие» и «Открытий за 30 дней» — по журналу открытий (итог «Открыто», с `since`). Вне
 * организации (администратор платформы, блок 6, пункт 3) — ссылки всех организаций, имена выдавшего и
 * отозвавшего — через `app.dm_link_people` (сотрудники других организаций ему не видны).
 */
export async function dmLinkList(tx: Tx, since: Date, id?: string): Promise<DmLinkListRow[]> {
  const rows = await tx.execute<{
    id: string;
    org_id: string;
    org_name: string | null;
    name: string;
    notify: boolean;
    template_id: string;
    tpl_name: string | null;
    contractor_id: string | null;
    cp_name: string | null;
    term: number;
    till: unknown;
    closed_at: unknown;
    revoked_at: unknown;
    revoked_by_id: string | null;
    revoked_by_staff: boolean;
    revoked_by_name: string | null;
    created_by: string;
    created_by_name: string | null;
    created_by_active: boolean | null;
    created_at: unknown;
    last_at: unknown;
    last_name: string | null;
    opens30: number;
    version: number;
  }>(sql`
    select l.id, l.org_id, coalesce(o.name, ao.name) as org_name, l.name, l.notify, l.template_id, t.name as tpl_name,
      l.contractor_id, c.name as cp_name,
      l.term, l.till,
      l.closed_at, l.revoked_at, l.revoked_by as revoked_by_id,
      exists (select 1 from public.employees e where e.user_id = l.revoked_by) as revoked_by_staff,
      (select e.short_name from public.employees e where e.user_id = l.revoked_by) as revoked_by_name,
      l.created_by, w.short_name as created_by_name, w.active as created_by_active, l.created_at,
      last.at as last_at, last.name as last_name,
      (select count(*)::integer from public.dm_link_log g
        where g.link_id = l.id and g.result = 'open' and g.at >= ${since.toISOString()}::timestamptz)
        as opens30,
      l.version
    from public.dm_links l
    left join public.organizations o on o.id = l.org_id
    -- Администратору платформы организации не видны через RLS: название — из представления Админки.
    left join app.admin_organizations ao on ao.id = l.org_id
    left join public.dm_templates t on t.id = l.template_id
    left join public.contractors c on c.id = l.contractor_id
    left join public.employees w on w.user_id = l.created_by
    left join lateral (
      select g.at, g.name from public.dm_link_log g
      where g.link_id = l.id and g.result = 'open' order by g.at desc, g.id desc limit 1
    ) last on true
    where (${id ?? null}::uuid is null or l.id = ${id ?? null}::uuid)
    order by l.created_at desc, l.id`);
  const people = await linkPeople(
    tx,
    rows.flatMap((r) => (r.revoked_by_id ? [r.created_by, r.revoked_by_id] : [r.created_by])),
  );
  return rows.map((r) => {
    const by = people.get(r.created_by);
    const rev = r.revoked_by_id ? people.get(r.revoked_by_id) : undefined;
    return {
      id: r.id,
      orgId: r.org_id,
      orgName: r.org_name,
      name: r.name,
      notify: r.notify,
      templateId: r.template_id,
      templateName: r.tpl_name,
      contractorId: r.contractor_id,
      contractorName: r.cp_name,
      term: r.term,
      till: isoDate(r.till),
      closedAt: asDate(r.closed_at),
      revokedAt: asDate(r.revoked_at),
      revokedByAdmin: r.revoked_at !== null && !r.revoked_by_staff && !rev,
      revokedByName: r.revoked_by_name ?? rev?.name ?? null,
      createdBy: r.created_by,
      createdByName: r.created_by_name ?? by?.name ?? null,
      createdByFired: (r.created_by_active ?? by?.active) === false,
      createdAt: mustDate(r.created_at),
      lastAt: asDate(r.last_at),
      lastName: r.last_name,
      opens30: Number(r.opens30),
      version: r.version,
    };
  });
}

/**
 * Имена выдавших и отозвавших для Админки (`app.dm_link_people`, миграция 0201): в контексте организации
 * функция никого не называет — там имена уже пришли из сотрудников организации.
 */
async function linkPeople(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, { name: string; active: boolean }>> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return new Map();
  const rows = await tx.execute<{ user_id: string; short_name: string; active: boolean }>(sql`
    select user_id, short_name, active from app.dm_link_people(${`{${uniq.join(',')}}`}::uuid[])`);
  return new Map(rows.map((r) => [r.user_id, { name: r.short_name, active: r.active }]));
}

/** Контрагенты для «Контрагент» окна «+ Ссылка»: кроме архивных, по названию. */
export async function dmLinkContractors(
  tx: Tx,
): Promise<{ id: string; name: string; inn: string }[]> {
  const rows = await tx.execute<{ id: string; name: string; inn: string }>(sql`
    select id, name, inn from public.contractors where service_status <> 'archived'
    order by name collate app.ru_natural, id`);
  return rows.map((r) => ({ id: r.id, name: r.name, inn: r.inn }));
}

/** «Отозвать»: сейчас и от имени вошедшего; уже отозванная — null. */
export async function revokeDmLink(
  tx: Tx,
  id: string,
): Promise<{ name: string; contractorId: string | null } | null> {
  const [row] = await tx.execute<{ name: string; contractor_id: string | null }>(sql`
    update public.dm_links set revoked_at = now(), revoked_by = app.current_user_id(),
      updated_at = now(), version = version + 1
    where id = ${id}::uuid and revoked_at is null
    returning name, contractor_id`);
  return row ? { name: row.name, contractorId: row.contractor_id } : null;
}

/** Ссылка блока «Дашборды» страницы контрагента: адрес и код — зашифрованными (их показывает страница). */
export interface DmCpLink {
  id: string;
  name: string;
  till: IsoDate;
  templateId: string;
  params: Record<string, string | null> | null;
  notify: boolean;
  createdBy: string;
  slugEnc: string;
  codeEnc: string;
}

/**
 * Действующие ссылки с закреплённым контрагентом (блок 7, пункт 2): не отозвана, не закрыта, срок не вышел
 * (`today` по Бишкеку); от новых к старым. `id` — одна ссылка этого контрагента.
 */
export async function dmCpLinks(
  tx: Tx,
  contractorId: string,
  today: IsoDate,
  id?: string,
): Promise<DmCpLink[]> {
  const rows = await tx.execute<{
    id: string;
    name: string;
    till: unknown;
    template_id: string;
    params: Record<string, string | null> | null;
    notify: boolean;
    created_by: string;
    slug_enc: string;
    code_enc: string;
  }>(sql`
    select id, name, till, template_id, params, notify, created_by, slug_enc, code_enc
    from public.dm_links
    where contractor_id = ${contractorId}::uuid and revoked_at is null and closed_at is null
      and till >= ${today}::date and (${id ?? null}::uuid is null or id = ${id ?? null}::uuid)
    order by created_at desc, id`);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    till: isoDate(r.till),
    templateId: r.template_id,
    params: r.params,
    notify: r.notify,
    createdBy: r.created_by,
    slugEnc: r.slug_enc,
    codeEnc: r.code_enc,
  }));
}

// ───── Этап 2: окно ссылки, «Сменить код», «Сообщать мне», сообщения ─────

/** Что ещё нужно окну ссылки (блок 5, пункт 6; прототип `dlDlg`): адрес и код — зашифрованными. */
export interface DmLinkCardFacts {
  slugEnc: string;
  codeEnc: string;
  codeAt: Date;
  params: Record<string, string | null> | null;
  /** Параметры шаблона: подписи закреплённых значений. */
  templateParams: { code: string; name: string }[];
}

export async function dmLinkCardFacts(tx: Tx, id: string): Promise<DmLinkCardFacts | null> {
  const [r] = await tx.execute<{
    slug_enc: string;
    code_enc: string;
    code_at: unknown;
    params: Record<string, string | null> | null;
    tpl_params: { code?: unknown; name?: unknown }[] | null;
  }>(sql`
    select l.slug_enc, l.code_enc, l.code_at, l.params, t.params as tpl_params
    from public.dm_links l left join public.dm_templates t on t.id = l.template_id
    where l.id = ${id}::uuid`);
  if (!r) return null;
  return {
    slugEnc: r.slug_enc,
    codeEnc: r.code_enc,
    codeAt: mustDate(r.code_at),
    params: r.params,
    templateParams: (r.tpl_params ?? []).flatMap((p) =>
      typeof p.code === 'string' && typeof p.name === 'string'
        ? [{ code: p.code, name: p.name }]
        : [],
    ),
  };
}

/** Запись журнала открытий ссылки (блок 6, пункт 1; прототип `dlLogGrid`). */
export interface DmLinkLogRow {
  id: number;
  at: Date;
  result: DmLinkLogResult;
  name: string | null;
  fromPage: boolean;
  ip: string | null;
  country: string | null;
  city: string | null;
  device: string | null;
  browser: string | null;
  os: string | null;
  note: string | null;
}

/** Журнал одной ссылки от новых к старым: первые `limit` записей и сколько их всего. */
export async function dmLinkLogRows(
  tx: Tx,
  linkId: string,
  limit: number,
): Promise<{ rows: DmLinkLogRow[]; total: number }> {
  const rows = await tx.execute<{
    id: string | number;
    at: unknown;
    result: DmLinkLogResult;
    name: string | null;
    from_page: boolean;
    ip: string | null;
    country: string | null;
    city: string | null;
    device: string | null;
    browser: string | null;
    os: string | null;
    note: string | null;
    total: string | number;
  }>(sql`
    select id, at, result, name, from_page, ip, country, city, device, browser, os, note,
      count(*) over () as total
    from public.dm_link_log where link_id = ${linkId}::uuid
    order by at desc, id desc limit ${limit}`);
  const total = rows.length ? Number(rows[0]!.total) : 0;
  return {
    total,
    rows: rows.map((r) => ({
      id: Number(r.id),
      at: mustDate(r.at),
      result: r.result,
      name: r.name,
      fromPage: r.from_page,
      ip: r.ip,
      country: r.country,
      city: r.city,
      device: r.device,
      browser: r.browser,
      os: r.os,
      note: r.note,
    })),
  };
}

/**
 * «Сменить код» (блок 5, пункт 7; прототип `dlRecode`): новый код сейчас, номер кода растёт — браузеры с
 * запомненным старым кодом снова его просят (`app.dm_link_*` сверяют номер); счёт неверных кодов и
 * закрытие снимаются. Только у не отозванной ссылки со сроком (`today` по Бишкеку); иначе — null.
 */
export async function recodeDmLink(
  tx: Tx,
  id: string,
  code: { hash: string; enc: string },
  today: IsoDate,
): Promise<{ name: string; contractorId: string | null; codeAt: Date } | null> {
  const [row] = await tx.execute<{
    name: string;
    contractor_id: string | null;
    code_at: unknown;
  }>(sql`
    update public.dm_links set code_hash = ${code.hash}, code_enc = ${code.enc},
      code_version = code_version + 1, code_at = now(), fails = 0, locked_until = null,
      closed_at = null, updated_at = now(), version = version + 1
    where id = ${id}::uuid and revoked_at is null and till >= ${today}::date
    returning name, contractor_id, code_at`);
  return row
    ? { name: row.name, contractorId: row.contractor_id, codeAt: mustDate(row.code_at) }
    : null;
}

/**
 * «Сообщать мне об открытиях» (блок 5, пункт 6): меняет только выдавший, у не отозванной ссылки со
 * сроком; не его или уже не действует — null, иначе — название ссылки.
 */
export async function setDmLinkNotify(
  tx: Tx,
  id: string,
  notify: boolean,
  today: IsoDate,
): Promise<string | null> {
  const [row] = await tx.execute<{ name: string }>(sql`
    update public.dm_links set notify = ${notify}, updated_at = now(), version = version + 1
    where id = ${id}::uuid and created_by = app.current_user_id() and revoked_at is null
      and till >= ${today}::date
    returning name`);
  return row?.name ?? null;
}

/** Ссылка для сообщения выдавшему и владельцам (блок 5, пункт 12; прототип `dlTell`). */
export interface DmLinkNoticeFacts {
  id: string;
  name: string;
  templateName: string;
  till: IsoDate;
  createdBy: string;
  notify: boolean;
}

const noticeOf = (r: {
  id: string;
  name: string;
  tpl_name: string | null;
  till: unknown;
  created_by: string;
  notify: boolean;
}): DmLinkNoticeFacts => ({
  id: r.id,
  name: r.name,
  templateName: r.tpl_name ?? '',
  till: isoDate(r.till),
  createdBy: r.created_by,
  notify: r.notify,
});

/** Одна ссылка организации контекста для сообщения. */
export async function dmLinkNoticeFacts(tx: Tx, id: string): Promise<DmLinkNoticeFacts | null> {
  const [r] = await tx.execute<{
    id: string;
    name: string;
    tpl_name: string | null;
    till: unknown;
    created_by: string;
    notify: boolean;
  }>(sql`
    select l.id, l.name, t.name as tpl_name, l.till, l.created_by, l.notify
    from public.dm_links l left join public.dm_templates t on t.id = l.template_id
    where l.id = ${id}::uuid`);
  return r ? noticeOf(r) : null;
}

/**
 * Ссылки организации контекста, которым пора напомнить «срок истекает» (блок 5, пункт 12; прототип
 * `dlDaily`): действуют (не отозваны, не закрыты), выданы больше чем на 7 дней, до конца срока от 1 до 7
 * дней (`today` по Бишкеку) и напоминания ещё не было.
 */
export async function dmLinksExpiring(
  tx: Tx,
  today: IsoDate,
  soonDays: number,
): Promise<DmLinkNoticeFacts[]> {
  const rows = await tx.execute<{
    id: string;
    name: string;
    tpl_name: string | null;
    till: unknown;
    created_by: string;
    notify: boolean;
  }>(sql`
    select l.id, l.name, t.name as tpl_name, l.till, l.created_by, l.notify
    from public.dm_links l left join public.dm_templates t on t.id = l.template_id
    where l.revoked_at is null and l.closed_at is null and l.soon_sent_at is null
      and l.term > ${soonDays}::integer
      and l.till between ${today}::date + 1 and ${today}::date + ${soonDays}::integer
    order by l.till, l.id`);
  return rows.map(noticeOf);
}

/** Напоминание «срок истекает» отправлено: второй раз не уходит. */
export async function markDmLinkSoonSent(tx: Tx, id: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    update public.dm_links set soon_sent_at = now()
    where id = ${id}::uuid and soon_sent_at is null returning id`);
  return rows.length > 0;
}

/*
 * Этап 2 (блоки 2 и 3): вид по умолчанию — черновик и публикация в Админке, своё представление сотрудника.
 */

/** Своё представление сотрудника (в контексте организации и сотрудника: RLS `dm_dash_views_own`). */
export interface DmDashViewRow {
  body: unknown;
  baseNumber: number;
  changedAt: Date;
}

export async function dmDashView(tx: Tx, templateId: string): Promise<DmDashViewRow | null> {
  const [row] = await tx.execute<{ body: unknown; base_number: number; changed_at: unknown }>(sql`
    select body, base_number, changed_at from public.dm_dash_views
    where template_id = ${templateId}::uuid and user_id = app.current_user_id() and body is not null`);
  return row
    ? { body: row.body, baseNumber: row.base_number, changedAt: mustDate(row.changed_at) }
    : null;
}

/** «Готово»: своё представление на виде по умолчанию «Версия N» (значения срезов не трогаются). */
export async function saveDmDashView(
  tx: Tx,
  templateId: string,
  body: unknown,
  baseNumber: number,
): Promise<DmDashViewRow> {
  const [row] = await tx.execute<{ body: unknown; base_number: number; changed_at: unknown }>(sql`
    insert into public.dm_dash_views (template_id, body, base_number, changed_at)
    values (${templateId}::uuid, ${JSON.stringify(body)}::jsonb, ${baseNumber}::integer, now())
    on conflict (org_id, user_id, template_id) do update set body = excluded.body,
      base_number = excluded.base_number, changed_at = excluded.changed_at, updated_at = now(),
      version = public.dm_dash_views.version + 1
    returning body, base_number, changed_at`);
  return { body: row!.body, baseNumber: row!.base_number, changedAt: mustDate(row!.changed_at) };
}

/** «Сбросить к виду по умолчанию» (и «совпадает с видом по умолчанию»): своего вида больше нет. */
export async function dropDmDashView(tx: Tx, templateId: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    update public.dm_dash_views set body = null, base_number = null, changed_at = null,
      updated_at = now(), version = version + 1
    where template_id = ${templateId}::uuid and user_id = app.current_user_id() and body is not null
    returning id`);
  return rows.length > 0;
}

/** Админка: опубликованный дашборд, черновик и число своих представлений шаблона. */
export interface DmAdminDashFacts {
  published: { body: unknown; number: number; at: Date; by: string | null } | null;
  draft: { body: unknown; at: Date; version: number } | null;
  views: number;
}

export async function dmAdminDashFacts(tx: Tx, templateId: string): Promise<DmAdminDashFacts> {
  const [pub] = await tx.execute<{
    body: unknown;
    number: number;
    published_at: unknown;
    by: string | null;
  }>(sql`
    select d.body, d.number, d.published_at, u.login as by
    from public.dm_dashboards d left join public.users u on u.id = d.published_by
    where d.template_id = ${templateId}::uuid`);
  const [draft] = await tx.execute<{ body: unknown; updated_at: unknown; version: number }>(sql`
    select body, updated_at, version from public.dm_dashboard_drafts
    where template_id = ${templateId}::uuid`);
  const [count] = await tx.execute<{ n: number }>(
    sql`select app.dm_dash_view_count(${templateId}::uuid) as n`,
  );
  return {
    published: pub
      ? { body: pub.body, number: pub.number, at: mustDate(pub.published_at), by: pub.by }
      : null,
    draft: draft
      ? { body: draft.body, at: mustDate(draft.updated_at), version: draft.version }
      : null,
    views: Number(count?.n ?? 0),
  };
}

/**
 * «Сохранить черновик»: новый черновик или правка того, что на экране (`version`); черновик успел
 * поменять другой администратор — null (409 «запись изменена»).
 */
export async function saveDmDashDraft(
  tx: Tx,
  templateId: string,
  body: unknown,
  version: number | null,
): Promise<{ at: Date; version: number } | null> {
  const json = JSON.stringify(body);
  const rows =
    version === null
      ? await tx.execute<{ updated_at: unknown; version: number }>(sql`
          insert into public.dm_dashboard_drafts (template_id, body, updated_by)
          values (${templateId}::uuid, ${json}::jsonb, app.current_user_id())
          on conflict (template_id) do nothing
          returning updated_at, version`)
      : await tx.execute<{ updated_at: unknown; version: number }>(sql`
          update public.dm_dashboard_drafts set body = ${json}::jsonb, updated_by = app.current_user_id(),
            updated_at = now(), version = version + 1
          where template_id = ${templateId}::uuid and version = ${version}::integer
          returning updated_at, version`);
  const [row] = rows;
  return row ? { at: mustDate(row.updated_at), version: row.version } : null;
}

/** «Отменить черновик»: был — true. */
export async function dropDmDashDraft(tx: Tx, templateId: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    delete from public.dm_dashboard_drafts where template_id = ${templateId}::uuid returning template_id`);
  return rows.length > 0;
}

/**
 * «Опубликовать»: новая версия (номер на экране `number` + 1; 0 — первая публикация), черновик удаляется.
 * Другой администратор успел опубликовать раньше — null (409).
 */
export async function publishDmDash(
  tx: Tx,
  templateId: string,
  body: unknown,
  number: number,
): Promise<number | null> {
  const json = JSON.stringify(body);
  const rows =
    number === 0
      ? await tx.execute<{ number: number }>(sql`
          insert into public.dm_dashboards (template_id, body, number, published_by)
          values (${templateId}::uuid, ${json}::jsonb, 1, app.current_user_id())
          on conflict (template_id) do nothing
          returning number`)
      : await tx.execute<{ number: number }>(sql`
          update public.dm_dashboards set body = ${json}::jsonb, number = number + 1,
            published_at = now(), published_by = app.current_user_id(), updated_at = now(),
            version = version + 1
          where template_id = ${templateId}::uuid and number = ${number}::integer
          returning number`);
  const [row] = rows;
  if (!row) return null;
  await dropDmDashDraft(tx, templateId);
  return row.number;
}

/** Столбец «Дашборд» списка шаблонов Админки: номер опубликованной версии и есть ли черновик. */
export async function dmDashStates(
  tx: Tx,
): Promise<Map<string, { number: number | null; draft: boolean }>> {
  const [pub, drafts] = await Promise.all([
    tx.execute<{ template_id: string; number: number }>(
      sql`select template_id, number from public.dm_dashboards`,
    ),
    tx.execute<{ template_id: string }>(sql`select template_id from public.dm_dashboard_drafts`),
  ]);
  const out = new Map<string, { number: number | null; draft: boolean }>();
  for (const r of pub) out.set(r.template_id, { number: r.number, draft: false });
  for (const r of drafts) {
    const cur = out.get(r.template_id);
    out.set(r.template_id, { number: cur?.number ?? null, draft: true });
  }
  return out;
}
