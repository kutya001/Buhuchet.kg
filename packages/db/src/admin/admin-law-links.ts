import {
  LAW_HISTORY_DICT,
  lawActEditions,
  lawEditionText,
  lawMove,
  type HistoryChange,
  type LawActValue,
  type LawLinkDict,
  type LawLinkValue,
} from '@buhuchet/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { foreignKeyViolation, uniqueViolation } from '../errors';
import { writePlatformHistory } from '../platform-history';
import {
  lawActs,
  lawLinks,
  platformReference,
  reportTypes,
  singleTaxRates,
  taxBenefits,
  taxRegimes,
} from '../schema';

/*
 * Админка → «Справочники платформы» → «Акты и редакции» и окно «Ссылки на закон» записей пяти справочников
 * (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов», блоки 2–3; прототип v181
 * admin/law-admin.js; план разработки 01.12.2026, этап 1, П6–П9; docs/decisions.md п. О-80). Роль приложения
 * таблицы только читает: пишут функции `app.admin_law_*` (миграция 0184; не администратору платформы —
 * пусто). Всё — в `withUserContext` администратора платформы. История: акты — раздел `lawacts:<ключ>`,
 * ссылки — в историю своей записи («ссылки на закон: было N, стало M»).
 */

/** Акт Админки: поля, версия и ссылки на него по редакциям. */
export interface AdminLawAct extends LawActValue {
  sortOrder: number;
  version: number;
  /** Ссылок на акт. */
  links: number;
  /** Ссылки по редакциям: редакция `YYYY-MM-DD` или null — без редакции. */
  byEdition: { edition: string | null; n: number }[];
  /** Ссылок не на текущей редакции акта (у акта без редакции — 0). */
  old: number;
}

/** Ссылка записи с номером и версией. */
export interface AdminLawLink extends LawLinkValue {
  id: string;
  ord: number;
  version: number;
}

const actFields = {
  key: lawActs.key,
  name: lawActs.name,
  shortName: lawActs.shortName,
  edition: lawActs.edition,
  editionLaw: lawActs.editionLaw,
  url: lawActs.url,
  note: lawActs.note,
  editions: lawActs.editions,
  sortOrder: lawActs.sortOrder,
  version: lawActs.version,
};

/** Акты в порядке справочника с числами ссылок (прототип renderLawActs, lawUses). */
export async function adminLawActs(tx: Tx, key?: string): Promise<AdminLawAct[]> {
  const [acts, uses] = await Promise.all([
    tx
      .select(actFields)
      .from(lawActs)
      .where(key === undefined ? undefined : eq(lawActs.key, key))
      .orderBy(asc(lawActs.sortOrder), asc(lawActs.key)),
    tx
      .select({ act: lawLinks.actKey, edition: lawLinks.edition, n: sql<number>`count(*)::int` })
      .from(lawLinks)
      .where(key === undefined ? undefined : eq(lawLinks.actKey, key))
      .groupBy(lawLinks.actKey, lawLinks.edition)
      .orderBy(sql`${lawLinks.edition} nulls first`),
  ]);
  return acts.map((a) => {
    const byEdition = uses
      .filter((u) => u.act === a.key)
      .map((u) => ({ edition: u.edition, n: u.n }));
    return {
      ...a,
      editions: { ...(a.editions ?? {}) },
      links: byEdition.reduce((s, u) => s + u.n, 0),
      byEdition,
      old: a.edition
        ? byEdition.filter((u) => u.edition !== a.edition).reduce((s, u) => s + u.n, 0)
        : 0,
    };
  });
}

/** Ключи актов — для проверки ссылок. */
export async function lawActKeys(tx: Tx): Promise<Set<string>> {
  return new Set((await tx.select({ key: lawActs.key }).from(lawActs)).map((a) => a.key));
}

const actRow = (a: LawActValue) => ({
  name: a.name.trim(),
  shortName: a.shortName.trim(),
  edition: a.edition,
  editionLaw: a.editionLaw.trim(),
  url: a.url?.trim() || null,
  note: a.note.trim(),
  editions: a.editions,
});

/** Поля акта для «было → стало» истории. */
const ACT_FIELDS = ['shortName', 'name', 'edition', 'editionLaw', 'url', 'note'] as const;

async function actHistory(
  tx: Tx,
  key: string,
  action: 'create' | 'update' | 'delete',
  changes: HistoryChange[],
) {
  if (!changes.length) return;
  await writePlatformHistory(tx, {
    entity: 'platform_dict',
    entityId: `lawacts:${key}`,
    action,
    changes,
  });
}

export type LawActSaveResult =
  | { ok: true; act: AdminLawAct; editionChanged: boolean }
  | { ok: false; reason: 'changed' | 'taken' };

/**
 * Сохранить акт (прототип lawActDlg «Сохранить»): новый — ключ из формы (занят — `taken`), правка — по
 * версии. Адрес с «/edition/<номер>/» запоминает номер редакции. Смена редакции ссылки не переводит:
 * `editionChanged` — показать «Ссылки остались на прежней редакции». Проверка полей — до вызова
 * (`lawActProblems`); база проверяет ещё раз.
 */
export async function adminLawActSave(
  tx: Tx,
  input: LawActValue,
  version: number | null,
): Promise<LawActSaveResult> {
  const [before] = version === null ? [] : await adminLawActs(tx, input.key);
  if (version !== null && !before) return { ok: false, reason: 'changed' };
  const row = actRow({
    ...input,
    editions: lawActEditions(before?.editions ?? {}, input.edition, input.url),
  });
  let saved: number | null;
  try {
    saved = await tx.transaction(async (sp) => {
      const [r] = await sp.execute<{ version: number | null }>(
        sql`select app.admin_law_act_save(${input.key}, ${JSON.stringify(row)}::jsonb, ${version}::int) as version`,
      );
      return r?.version ?? null;
    });
  } catch (err) {
    if (version === null && uniqueViolation(err) !== null) return { ok: false, reason: 'taken' };
    throw err;
  }
  if (saved === null) return { ok: false, reason: 'changed' };
  const [act] = await adminLawActs(tx, input.key);
  if (!act) return { ok: false, reason: 'changed' };
  const changes: HistoryChange[] = before
    ? ACT_FIELDS.filter((f) => (before[f] ?? '') !== (act[f] ?? '')).map((f) => ({
        field: f,
        from: before[f] ?? null,
        to: act[f] ?? null,
      }))
    : [{ field: 'name', to: act.shortName }];
  await actHistory(tx, act.key, before ? 'update' : 'create', changes);
  return {
    ok: true,
    act,
    editionChanged: !!before && before.edition !== act.edition && act.links > 0,
  };
}

export type LawActDeleteResult =
  { ok: true } | { ok: false; reason: 'changed' } | { ok: false; reason: 'used'; n: number };

/** Удалить акт по версии; на акт есть ссылки — отказ `used` с их числом (внешний ключ `restrict`). */
export async function adminLawActDelete(
  tx: Tx,
  key: string,
  version: number,
): Promise<LawActDeleteResult> {
  const [act] = await adminLawActs(tx, key);
  if (!act || act.version !== version) return { ok: false, reason: 'changed' };
  if (act.links > 0) return { ok: false, reason: 'used', n: act.links };
  let deleted: boolean;
  try {
    deleted = await tx.transaction(async (sp) => {
      const [r] = await sp.execute<{ deleted: boolean | null }>(
        sql`select app.admin_law_act_delete(${key}, ${version}::int) as deleted`,
      );
      return r?.deleted === true;
    });
  } catch (err) {
    if (foreignKeyViolation(err) === null) throw err;
    const [now] = await adminLawActs(tx, key);
    return { ok: false, reason: 'used', n: now?.links ?? 0 };
  }
  if (!deleted) return { ok: false, reason: 'changed' };
  await actHistory(tx, key, 'delete', [{ field: 'name', from: act.shortName }]);
  return { ok: true };
}

export type LawActMoveResult =
  { ok: true; n: number } | { ok: false; reason: 'changed' | 'cannot' };

/**
 * «Перевести N ссылок с ред. X на ред. Y» (прототип lawActDlg, `data-lamv`): все ссылки акта на редакции
 * `from` (null — без редакции) — на текущую редакцию акта по правилу `lawMove`. Версия акта — та, что видел
 * администратор: его редакцию и адрес могли сменить. Каждая ссылка — функцией правки по своей версии.
 */
export async function adminLawActMove(
  tx: Tx,
  key: string,
  version: number,
  from: string | null,
  startText: string,
): Promise<LawActMoveResult> {
  const [act] = await adminLawActs(tx, key);
  if (!act || act.version !== version) return { ok: false, reason: 'changed' };
  if (from === act.edition) return { ok: false, reason: 'cannot' };
  const links = await tx
    .select()
    .from(lawLinks)
    .where(
      and(
        eq(lawLinks.actKey, key),
        from === null ? sql`${lawLinks.edition} is null` : eq(lawLinks.edition, from),
      ),
    )
    .orderBy(asc(lawLinks.dict), asc(lawLinks.recordCode), asc(lawLinks.ord));
  let n = 0;
  for (const l of links) {
    const moved = lawMove(linkValue(l), act, startText);
    if (!moved) return { ok: false, reason: 'cannot' };
    const [r] = await tx.execute<{ version: number | null }>(
      sql`select app.admin_law_link_update(${l.id}::uuid, ${l.version}::int, ${JSON.stringify(moved)}::jsonb) as version`,
    );
    if (r?.version == null) return { ok: false, reason: 'changed' };
    n++;
  }
  if (n) {
    await actHistory(tx, key, 'update', [
      {
        field: 'move',
        from: from === null ? null : lawEditionText(from),
        to: lawEditionText(act.edition),
      },
      { field: 'n', to: n },
    ]);
  }
  return { ok: true, n };
}

const linkValue = (l: typeof lawLinks.$inferSelect): LawLinkValue => ({
  act: l.actKey,
  place: l.place,
  edition: l.edition,
  url: l.url,
  exact: l.exact,
  opensAt: l.opensAt,
  verify: l.verify,
});

/** Ссылки записи по порядку. */
export async function recordLawLinks(
  tx: Tx,
  dict: LawLinkDict,
  code: string,
): Promise<AdminLawLink[]> {
  const rows = await tx
    .select()
    .from(lawLinks)
    .where(and(eq(lawLinks.dict, dict), eq(lawLinks.recordCode, code)))
    .orderBy(asc(lawLinks.ord));
  return rows.map((l) => ({ ...linkValue(l), id: l.id, ord: l.ord, version: l.version }));
}

/** Запись истории записи справочника: «ссылки на закон: было N, стало M». */
export async function lawLinksHistory(
  tx: Tx,
  dict: LawLinkDict,
  code: string,
  from: number,
  to: number,
): Promise<void> {
  await writePlatformHistory(tx, {
    entity: 'platform_dict',
    entityId: `${LAW_HISTORY_DICT[dict]}:${code}`,
    action: 'update',
    changes: [{ field: 'law', from, to }],
  });
}

/** Тот же набор ссылок: сравнение для «Без изменений» (прототип `nz`). */
const sameLinks = (a: readonly LawLinkValue[], b: readonly LawLinkValue[]) =>
  JSON.stringify(a.map(linkValue2)) === JSON.stringify(b.map(linkValue2));
const linkValue2 = (l: LawLinkValue) => [
  l.act,
  l.place,
  l.edition ?? '',
  l.url ?? '',
  l.exact,
  l.opensAt,
  l.verify,
];

export type LawLinksSaveResult =
  { ok: true; links: AdminLawLink[]; changed: boolean } | { ok: false; reason: 'changed' };

/**
 * Ссылки записи целиком (окно «Ссылки на закон», «Сохранить»): `expect` — набор (номер, версия), который
 * окно загрузило; набор в базе другой — `changed` («запись изменена другим пользователем»), в том числе
 * после выпуска с `db:seed --update`. Без изменений — ничего не пишется. Проверка ссылок — до вызова
 * (`lawLinkProblems`); база проверяет ещё раз.
 */
export async function recordLawLinksSave(
  tx: Tx,
  dict: LawLinkDict,
  code: string,
  expect: readonly { id: string; version: number }[],
  links: readonly LawLinkValue[],
): Promise<LawLinksSaveResult> {
  const before = await recordLawLinks(tx, dict, code);
  const sameSet =
    before.length === expect.length &&
    before.every((l) => expect.some((e) => e.id === l.id && e.version === l.version));
  if (!sameSet) return { ok: false, reason: 'changed' };
  if (sameLinks(before, links)) return { ok: true, links: before, changed: false };
  const [r] = await tx.execute<{ n: number | null }>(
    sql`select app.admin_law_links_replace(${dict}, ${code}, ${JSON.stringify(expect)}::jsonb, ${JSON.stringify(links)}::jsonb) as n`,
  );
  if (r?.n == null) return { ok: false, reason: 'changed' };
  await lawLinksHistory(tx, dict, code, before.length, links.length);
  return { ok: true, links: await recordLawLinks(tx, dict, code), changed: true };
}

/**
 * Записи справочника удаляются вместе со ссылками (триггер `law_links_record_gone`, миграция 0184): сколько
 * ссылок у записи сейчас — до удаления, чтобы записать в её историю «было N, стало 0».
 */
export async function lawLinkCount(tx: Tx, dict: LawLinkDict, code: string): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(lawLinks)
    .where(and(eq(lawLinks.dict, dict), eq(lawLinks.recordCode, code)));
  return r?.n ?? 0;
}

/** Ссылки записи «Налогов» (раздел без своей таблицы) — при её удалении: возвращает, сколько удалено. */
export async function dropLawLinks(tx: Tx, dict: LawLinkDict, code: string): Promise<number> {
  const [r] = await tx.execute<{ n: number | null }>(
    sql`select app.admin_law_links_drop(${dict}, ${code}) as n`,
  );
  const n = r?.n ?? 0;
  if (n > 0) await lawLinksHistory(tx, dict, code, n, 0);
  return n;
}

/**
 * Название записи справочника для окна «Ссылки на закон» (прототип lawRecName): у ставки ЕН — «код ·
 * вид деятельности»; записи нет — null.
 */
export async function lawRecordName(
  tx: Tx,
  dict: LawLinkDict,
  code: string,
): Promise<string | null> {
  switch (dict) {
    case 'taxes': {
      const [ref] = await tx
        .select({ payload: platformReference.payload })
        .from(platformReference)
        .where(eq(platformReference.key, 'taxes'));
      const items = Array.isArray(ref?.payload)
        ? (ref.payload as { code?: unknown; name?: unknown }[])
        : [];
      const tax = items.find((t) => t.code === code);
      return tax ? String(tax.name ?? code) : null;
    }
    case 'en_rates': {
      const [r] = await tx
        .select({ code: singleTaxRates.code, activity: singleTaxRates.activity })
        .from(singleTaxRates)
        .where(eq(singleTaxRates.code, code));
      return r ? `${r.code} · ${r.activity}` : null;
    }
    case 'report_types': {
      const [r] = await tx
        .select({ name: reportTypes.name })
        .from(reportTypes)
        .where(eq(reportTypes.code, code));
      return r?.name ?? null;
    }
    case 'regimes': {
      const [r] = await tx
        .select({ name: taxRegimes.name })
        .from(taxRegimes)
        .where(eq(taxRegimes.code, code));
      return r?.name ?? null;
    }
    case 'benefits': {
      const [r] = await tx
        .select({ name: taxBenefits.name })
        .from(taxBenefits)
        .where(eq(taxBenefits.code, code));
      return r?.name ?? null;
    }
  }
}
