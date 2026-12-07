import {
  LAW_HISTORY_DICT,
  LAW_LIMITS,
  lawActProblems,
  lawLinkClean,
  lawLinkCode,
  lawLinkProblems,
  type HistoryChange,
  type LawActField,
  type LawLinkDict,
  type LawLinkField,
  type LawLinkValue,
  type UiTextKey,
} from '@buhuchet/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { IoRecord } from './admin-dict-io';
import type { SectionSaveResult, SectionWriter } from './admin-io-sections';
import {
  adminLawActDelete,
  adminLawActs,
  adminLawActSave,
  lawActKeys,
  lawLinkCount,
  lawLinksHistory,
} from './admin-law-links';
import type { Tx } from '../client';
import { writePlatformHistory } from '../platform-history';
import {
  lawLinks,
  platformReference,
  reportTypes,
  singleTaxRates,
  taxBenefits,
  taxRegimes,
} from '../schema';

/*
 * «Выгрузить» и «Загрузить» вкладки «Акты и редакции» (доработки 30.11.2026, прототип v181 DX.acts,
 * DX.lawlinks; план разработки 01.12.2026, этап 1, П8): акты — по ключу, все ссылки справочников одной
 * таблицей — по коду «код записи#номер ссылки». Новый номер добавляет ссылку в конец записи; удаления
 * через загрузку нет. Откат загрузки — общий (`rollbackDictLoad`): ссылка, изменённая после загрузки
 * (перевод редакции, окно записи), откат останавливает (ОТКЛОНЕНИЕ: docs/deviations.md#Д-15).
 */

const fail = (
  key: UiTextKey,
  col?: UiTextKey,
  params?: Record<string, string>,
): SectionSaveResult => ({
  ok: false,
  fail: { key, ...(col ? { col } : {}), ...(params ? { params } : {}) },
});
const CHANGED: SectionSaveResult = { ok: false, fail: 'changed' };

/** Порядок справочников в файле (прототип LAW_DICTS): код записи ищется в первом, где он есть. */
const LAW_IO_ORDER: readonly LawLinkDict[] = [
  'taxes',
  'report_types',
  'regimes',
  'benefits',
  'en_rates',
];

/** Записи пяти справочников в порядке файла: справочник и код. */
export async function lawRecordIndex(tx: Tx): Promise<{ dict: LawLinkDict; code: string }[]> {
  const [[taxes], types, regimes, benefits, rates] = await Promise.all([
    tx
      .select({ payload: platformReference.payload })
      .from(platformReference)
      .where(eq(platformReference.key, 'taxes')),
    tx
      .select({ code: reportTypes.code })
      .from(reportTypes)
      .orderBy(asc(reportTypes.sortOrder), asc(reportTypes.code)),
    tx
      .select({ code: taxRegimes.code })
      .from(taxRegimes)
      .orderBy(asc(taxRegimes.sortOrder), asc(taxRegimes.code)),
    tx
      .select({ code: taxBenefits.code })
      .from(taxBenefits)
      .orderBy(asc(taxBenefits.sortOrder), asc(taxBenefits.code)),
    tx
      .select({ code: singleTaxRates.code })
      .from(singleTaxRates)
      .orderBy(asc(singleTaxRates.sortOrder), asc(singleTaxRates.code)),
  ]);
  const taxCodes = (Array.isArray(taxes?.payload) ? (taxes.payload as { code?: unknown }[]) : [])
    .map((t) => t.code)
    .filter((c): c is string => typeof c === 'string');
  const byDict: Record<LawLinkDict, readonly string[]> = {
    taxes: taxCodes,
    report_types: types.map((x) => x.code),
    regimes: regimes.map((x) => x.code),
    benefits: benefits.map((x) => x.code),
    en_rates: rates.map((x) => x.code),
  };
  const seen = new Set<string>();
  return LAW_IO_ORDER.flatMap((dict) =>
    byDict[dict].flatMap((code) => {
      if (seen.has(code)) return [];
      seen.add(code);
      return [{ dict, code }];
    }),
  );
}

/* ───────────── Акты ───────────── */

const ACT_COL: Readonly<Record<LawActField, UiTextKey>> = {
  key: 'pdicts.io.col.key',
  shortName: 'pdicts.law.col.short',
  name: 'pdicts.io.col.full',
  edition: 'pdicts.law.col.edition',
  editionLaw: 'pdicts.law.col.edition_law',
  url: 'pdicts.law.col.url',
  note: 'pdicts.io.col.remark',
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Акты (прототип DX.acts): код — ключ, название — короткое. */
const lawactsWriter: SectionWriter = {
  async records(tx) {
    return (await adminLawActs(tx)).map((a): IoRecord => ({
      code: a.key,
      name: a.shortName,
      active: true,
      data: {
        fullName: a.name,
        edition: a.edition,
        editionLaw: a.editionLaw,
        url: a.url ?? '',
        note: a.note,
      },
      version: a.version,
    }));
  },
  async save(tx, value, base) {
    const [before] = base ? await adminLawActs(tx, value.code) : [];
    const input = {
      key: value.code,
      shortName: value.name.trim(),
      name: str(value.data.fullName).trim(),
      edition: (value.data.edition as string | null | undefined) ?? null,
      editionLaw: str(value.data.editionLaw).trim(),
      url: str(value.data.url).trim() || null,
      note: str(value.data.note).trim(),
      editions: before?.editions ?? {},
    };
    const keys = await lawActKeys(tx);
    const problems = lawActProblems(input, { isNew: !base, keys });
    const first = Object.entries(problems)[0] as [LawActField, string] | undefined;
    if (first) {
      const [field, problem] = first;
      if (field === 'key') return fail('pdicts.law.io.err.key');
      return fail(`pdicts.law.err.${problem}` as UiTextKey, ACT_COL[field]);
    }
    const saved = await adminLawActSave(tx, input, base ? base.version : null);
    if (!saved.ok) return saved.reason === 'taken' ? fail('pdicts.law.err.key_taken') : CHANGED;
    const [record] = (await this.records(tx, '' as never)).filter((r) => r.code === input.key);
    return record ? { ok: true, record } : CHANGED;
  },
  async remove(tx, record) {
    const [now] = await adminLawActs(tx, record.code);
    if (!now) return { ok: true };
    const deleted = await adminLawActDelete(tx, record.code, now.version);
    if (deleted.ok) return { ok: true };
    return deleted.reason === 'used'
      ? fail('pdicts.law.io.err.used', undefined, { n: String(deleted.n) })
      : CHANGED;
  },
};

/* ───────────── Ссылки ───────────── */

const LINK_COL: Readonly<Record<LawLinkField, UiTextKey>> = {
  act: 'pdicts.law.col.act',
  place: 'pdicts.law.col.place',
  edition: 'pdicts.law.col.edition',
  url: 'pdicts.law.col.url',
  opensAt: 'pdicts.law.col.opens',
};

type LinkRow = typeof lawLinks.$inferSelect;

const linkData = (l: LinkRow) => ({
  act: l.actKey,
  place: l.place,
  edition: l.edition,
  url: l.url ?? '',
  opensAt: l.opensAt,
  verify: l.verify,
  // Не столбец файла: нужен, чтобы откат вернул ссылку «не на статью» без «Куда откроется».
  exact: l.exact,
});

/** Строка файла: код «запись#номер», название — «Акт, место». */
function linkRecord(record: string, l: LinkRow, short: ReadonlyMap<string, string>): IoRecord {
  return {
    code: `${record}#${l.ord}`,
    name: `${short.get(l.actKey) ?? l.actKey}, ${l.place}`,
    active: true,
    data: linkData(l),
    version: l.version,
  };
}

async function actShorts(tx: Tx): Promise<Map<string, string>> {
  return new Map((await adminLawActs(tx)).map((a) => [a.key, a.shortName]));
}

/** Справочник записи по коду файла (первый в порядке прототипа). */
async function dictOf(tx: Tx, record: string): Promise<LawLinkDict | null> {
  return (await lawRecordIndex(tx)).find((r) => r.code === record)?.dict ?? null;
}

async function linkAt(tx: Tx, dict: LawLinkDict, record: string, ord: number) {
  const [row] = await tx
    .select()
    .from(lawLinks)
    .where(and(eq(lawLinks.dict, dict), eq(lawLinks.recordCode, record), eq(lawLinks.ord, ord)));
  return row ?? null;
}

/** Ссылка из строки файла (поля уже слиты с прежней ссылкой, `exact` — по правилу `lawIoExact`). */
function linkOf(data: Readonly<Record<string, unknown>>): LawLinkValue {
  return lawLinkClean({
    act: str(data.act),
    place: str(data.place),
    edition: (data.edition as string | null | undefined) ?? null,
    url: str(data.url) || null,
    exact: data.exact !== false,
    opensAt: str(data.opensAt),
    verify: data.verify === true,
  });
}

/**
 * Все ссылки справочников (прототип DX.lawlinks): правка — функцией одной ссылки по её версии, новый
 * номер — в конец записи. В историю записи — «ссылка № N изменена» или «было N, стало N + 1».
 */
const lawlinksWriter: SectionWriter = {
  async records(tx) {
    const [index, links, short] = await Promise.all([
      lawRecordIndex(tx),
      tx.select().from(lawLinks).orderBy(asc(lawLinks.ord)),
      actShorts(tx),
    ]);
    const byRecord = new Map<string, LinkRow[]>();
    for (const l of links) {
      const k = `${l.dict}|${l.recordCode}`;
      byRecord.set(k, [...(byRecord.get(k) ?? []), l]);
    }
    return index.flatMap((r) =>
      (byRecord.get(`${r.dict}|${r.code}`) ?? []).map((l) => linkRecord(r.code, l, short)),
    );
  },
  async save(tx, value, base) {
    const code = lawLinkCode(value.code);
    const dict = code && (await dictOf(tx, code.record));
    if (!code || !dict) return fail('pdicts.law.io.err.code');
    const link = linkOf(value.data);
    const problems = lawLinkProblems(link, await lawActKeys(tx));
    const first = Object.entries(problems)[0] as [LawLinkField, string] | undefined;
    if (first) return fail(`pdicts.law.err.${first[1]}` as UiTextKey, LINK_COL[first[0]]);
    let ord: number;
    if (base) {
      const now = await linkAt(tx, dict, code.record, code.n);
      if (!now) return CHANGED;
      const [r] = await tx.execute<{ version: number | null }>(
        sql`select app.admin_law_link_update(${now.id}::uuid, ${base.version}::int, ${JSON.stringify(link)}::jsonb) as version`,
      );
      if (r?.version == null) return CHANGED;
      ord = now.ord;
      await writePlatformHistory(tx, {
        entity: 'platform_dict',
        entityId: `${LAW_HISTORY_DICT[dict]}:${code.record}`,
        action: 'update',
        changes: [{ field: 'lawEdit', to: ord } satisfies HistoryChange],
      });
    } else {
      const n = await lawLinkCount(tx, dict, code.record);
      if (n >= LAW_LIMITS.links) return fail('pdicts.law.io.err.links');
      const [r] = await tx.execute<{ out: { ord: number } | null }>(
        sql`select app.admin_law_link_append(${dict}, ${code.record}, ${JSON.stringify(link)}::jsonb) as out`,
      );
      if (!r?.out) return CHANGED;
      ord = r.out.ord;
      await lawLinksHistory(tx, dict, code.record, n, n + 1);
    }
    const row = await linkAt(tx, dict, code.record, ord);
    if (!row) return CHANGED;
    return { ok: true, record: linkRecord(code.record, row, await actShorts(tx)) };
  },
  async remove(tx, record) {
    const code = lawLinkCode(record.code);
    const dict = code && (await dictOf(tx, code.record));
    if (!code || !dict) return { ok: true };
    const now = await linkAt(tx, dict, code.record, code.n);
    if (!now) return { ok: true };
    const n = await lawLinkCount(tx, dict, code.record);
    const [r] = await tx.execute<{ deleted: boolean | null }>(
      sql`select app.admin_law_link_delete(${now.id}::uuid, ${now.version}::int) as deleted`,
    );
    if (r?.deleted !== true) return CHANGED;
    await lawLinksHistory(tx, dict, code.record, n, n - 1);
    return { ok: true };
  },
};

export const LAW_SECTION_WRITERS = {
  lawacts: lawactsWriter,
  lawlinks: lawlinksWriter,
} as const;
