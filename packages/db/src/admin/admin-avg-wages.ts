import {
  type AvgWageEntry,
  type AvgWageValue,
  type HistoryChange,
  type HistoryValue,
  type IpSelfRateEntry,
  type IpSelfRateValue,
} from '@buhuchet/domain';
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { checkViolation, uniqueViolation } from '../errors';
import { writePlatformHistory } from '../platform-history';
import { avgWages, ipSelfRates, taxOffices } from '../schema';

/*
 * «Среднемесячная зарплата по районам и городам» и ставка взноса ИП за себя (доработки 04.12.2026, ТЗ
 * «Доработки 04.12.2026: взнос ИП за себя…», П2, П5; прототип v192 admin/avg-wage.js, modules/kpi-tax.js).
 * Расчёт строки «Взнос ИП за себя» читает справочник (`ipSelfDict`) в контексте любого вошедшего; Админка
 * пишет функциями `app.admin_avg_wage_*`, `app.admin_ip_self_rate_*` (миграция 0185; не администратору
 * платформы — пусто) в `withUserContext` администратора платформы. История — раздел `smz`: записи —
 * `smz:<ключ>`, ставки — `smz:rate:<ключ>`.
 */

/** Записи и ставки для расчёта взноса (все записи: неактивные расчёт отбрасывает сам). */
export async function ipSelfDict(
  tx: Tx,
): Promise<{ wages: AvgWageEntry[]; rates: IpSelfRateEntry[] }> {
  const [wages, rates] = await Promise.all([
    tx
      .select({
        key: avgWages.key,
        place: avgWages.place,
        offices: avgWages.offices,
        from: avgWages.validFrom,
        amount: avgWages.amount,
        verify: avgWages.verify,
        active: avgWages.active,
      })
      .from(avgWages)
      .orderBy(
        asc(avgWages.region),
        asc(avgWages.place),
        asc(avgWages.validFrom),
        asc(avgWages.key),
      ),
    tx
      .select({ from: ipSelfRates.validFrom, rate: ipSelfRates.rate })
      .from(ipSelfRates)
      .orderBy(asc(ipSelfRates.validFrom)),
  ]);
  return { wages, rates };
}

/** Запись Админки: поля, версия и число ИП с этими УГНС (столбец «ИП»). */
export interface AdminAvgWage extends AvgWageValue {
  fullAmount: number | null;
  version: number;
  ips: number;
}

/** Ставка Админки с версией. */
export interface AdminIpSelfRate extends IpSelfRateValue {
  version: number;
}

const wageFields = {
  key: avgWages.key,
  place: avgWages.place,
  region: avgWages.region,
  offices: avgWages.offices,
  from: avgWages.validFrom,
  amount: avgWages.amount,
  fullAmount: avgWages.fullAmount,
  source: avgWages.source,
  note: avgWages.note,
  verify: avgWages.verify,
  active: avgWages.active,
  version: avgWages.version,
};

const rateFields = {
  key: ipSelfRates.key,
  from: ipSelfRates.validFrom,
  rate: ipSelfRates.rate,
  basis: ipSelfRates.basis,
  note: ipSelfRates.note,
  verify: ipSelfRates.verify,
  version: ipSelfRates.version,
};

/** Запись без столбца «ИП» — для проверок и правки. */
export type AvgWageRecord = Omit<AdminAvgWage, 'ips'>;

/**
 * Записи в порядке вкладки (прототип: по области) и ставки, сначала новые (прототип renderAvgWage), — без
 * столбца «ИП»: проверка формы и строки Excel контрагентов всех организаций не считает.
 */
export async function avgWageRecords(
  tx: Tx,
): Promise<{ items: AvgWageRecord[]; rates: AdminIpSelfRate[] }> {
  const [items, rates] = await Promise.all([
    tx
      .select(wageFields)
      .from(avgWages)
      .orderBy(
        asc(avgWages.region),
        asc(avgWages.place),
        asc(avgWages.validFrom),
        asc(avgWages.key),
      ),
    tx.select(rateFields).from(ipSelfRates).orderBy(desc(ipSelfRates.validFrom)),
  ]);
  return { items, rates };
}

/** Вкладка Админки: записи со столбцом «ИП» (ИП всех организаций с этими УГНС — только числа) и ставки. */
export async function adminAvgWages(
  tx: Tx,
): Promise<{ items: AdminAvgWage[]; rates: AdminIpSelfRate[] }> {
  const [{ items, rates }, counts] = await Promise.all([
    avgWageRecords(tx),
    tx.execute<{ key: string; n: number }>(sql`select key, n from app.admin_avg_wage_ip_counts()`),
  ]);
  const ips = new Map(counts.map((c) => [c.key, Number(c.n)]));
  return {
    items: items.map((x) => ({ ...x, ips: ips.get(x.key) ?? 0 })),
    rates,
  };
}

async function wageOf(tx: Tx, key: string) {
  const [w] = await tx.select(wageFields).from(avgWages).where(eq(avgWages.key, key));
  return w;
}

async function rateOf(tx: Tx, key: string) {
  const [r] = await tx.select(rateFields).from(ipSelfRates).where(eq(ipSelfRates.key, key));
  return r;
}

/** Коды УГНС справочника — для проверки записи. */
export async function taxOfficeCodes(tx: Tx): Promise<Set<string>> {
  return new Set((await tx.select({ code: taxOffices.code }).from(taxOffices)).map((x) => x.code));
}

/** Новый ключ записи (прототип: `smz-` и время в base36). */
export const newAvgWageKey = () =>
  `smz-${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, '0')}`;

// ОТКЛОНЕНИЕ: docs/deviations.md#О-141 — ключ по дате, а не по году (`ip-self-<год>` прототипа).
/** Ключ новой ставки: по дате, одна ставка на дату. */
export const newIpSelfRateKey = (from: string) => `ip-self-${from}`;

/** Кратко для истории: «г. Бишкек с 01.01.2026: 28 829 сом» строит экран из этих полей. */
const wageBrief = (
  w: Pick<AvgWageValue, 'place' | 'from' | 'amount' | 'fullAmount'>,
): HistoryValue => ({
  place: w.place,
  from: w.from,
  amount: w.amount,
  fullAmount: w.fullAmount ?? null,
});
const rateBrief = (r: Pick<IpSelfRateValue, 'from' | 'rate'>): HistoryValue => ({
  from: r.from,
  rate: r.rate,
});

const WAGE_FIELDS = [
  'place',
  'region',
  'offices',
  'from',
  'amount',
  'fullAmount',
  'source',
  'note',
  'verify',
  'active',
] as const;
const RATE_FIELDS = ['from', 'rate', 'basis', 'note', 'verify'] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function fieldChanges<T extends Record<string, unknown>>(
  fields: readonly (keyof T & string)[],
  before: T,
  after: T,
): HistoryChange[] {
  return fields
    .filter((f) => !same(before[f], after[f]))
    .map((f) => ({
      field: f,
      from: (before[f] ?? null) as HistoryValue,
      to: (after[f] ?? null) as HistoryValue,
    }));
}

export type AvgWageSaveResult =
  | { ok: true; item: AdminAvgWage }
  | { ok: false; reason: 'changed' | 'taken' | 'office' }
  | { ok: false; reason: 'dup'; place: string };

const wageRow = (v: AvgWageValue) => ({
  place: v.place.trim(),
  region: v.region.trim(),
  offices: [...new Set(v.offices)],
  validFrom: v.from,
  amount: v.amount,
  fullAmount: v.fullAmount,
  source: v.source.trim(),
  note: v.note.trim(),
  verify: v.verify,
  active: v.active,
});

/**
 * Сохранить запись (прототип awDlg «Сохранить»): новая — ключ от сервера или из файла (занят — `taken`),
 * правка — по версии. Та же дата с общим УГНС — `dup` с названием записи, которая мешает; УГНС не из
 * справочника — `office`. Проверка полей — до вызова (`avgWageProblems`); база проверяет ещё раз.
 */
export async function adminAvgWageSave(
  tx: Tx,
  value: AvgWageValue,
  version: number | null,
): Promise<AvgWageSaveResult> {
  const before = version === null ? undefined : await wageOf(tx, value.key);
  if (version !== null && !before) return { ok: false, reason: 'changed' };
  const row = wageRow(value);
  let saved: number | null;
  try {
    saved = await tx.transaction(async (sp) => {
      const [r] = await sp.execute<{ version: number | null }>(
        sql`select app.admin_avg_wage_save(${value.key}, ${JSON.stringify(row)}::jsonb, ${version}::int) as version`,
      );
      return r?.version ?? null;
    });
  } catch (err) {
    if (checkViolation(err) === 'avg_wages_offices_known') return { ok: false, reason: 'office' };
    const constraint = uniqueViolation(err);
    if (constraint === 'avg_wages_from_offices') {
      const [other] = await tx
        .select({ place: avgWages.place })
        .from(avgWages)
        .where(
          sql`${avgWages.key} <> ${value.key} and ${avgWages.validFrom} = ${row.validFrom}
            and ${avgWages.offices} && array(select jsonb_array_elements_text(${JSON.stringify(row.offices)}::jsonb))`,
        );
      return { ok: false, reason: 'dup', place: other?.place ?? '' };
    }
    if (version === null && constraint !== null) return { ok: false, reason: 'taken' };
    throw err;
  }
  if (saved === null) return { ok: false, reason: 'changed' };
  const after = await wageOf(tx, value.key);
  if (!after) return { ok: false, reason: 'changed' };
  const changes: HistoryChange[] = before
    ? [
        { field: 'smz', from: wageBrief(before), to: wageBrief(after) },
        ...fieldChanges(WAGE_FIELDS, before, after),
      ]
    : [
        { field: 'name', to: after.place },
        { field: 'smz', to: wageBrief(after) },
      ];
  if (!before || changes.length > 1) {
    await writePlatformHistory(tx, {
      entity: 'platform_dict',
      entityId: `smz:${after.key}`,
      action: before ? 'update' : 'create',
      changes,
    });
  }
  const [counted] = await tx.execute<{ n: number }>(
    sql`select n from app.admin_avg_wage_ip_counts(${after.key})`,
  );
  return { ok: true, item: { ...after, ips: Number(counted?.n ?? 0) } };
}

/** Удалить запись по версии (прототип «Удалить»). */
export async function adminAvgWageDelete(
  tx: Tx,
  key: string,
  version: number,
): Promise<{ ok: boolean }> {
  const before = await wageOf(tx, key);
  if (!before || before.version !== version) return { ok: false };
  const [r] = await tx.execute<{ deleted: boolean | null }>(
    sql`select app.admin_avg_wage_delete(${key}, ${version}::int) as deleted`,
  );
  if (r?.deleted !== true) return { ok: false };
  await writePlatformHistory(tx, {
    entity: 'platform_dict',
    entityId: `smz:${key}`,
    action: 'delete',
    changes: [
      { field: 'name', from: before.place },
      { field: 'smz', from: wageBrief(before) },
    ],
  });
  return { ok: true };
}

export type IpSelfRateSaveResult =
  { ok: true; rate: AdminIpSelfRate } | { ok: false; reason: 'changed' | 'dup' };

/** Сохранить ставку (прототип awRateDlg): одна ставка на дату — `dup`; правка — по версии. */
export async function adminIpSelfRateSave(
  tx: Tx,
  value: IpSelfRateValue,
  version: number | null,
): Promise<IpSelfRateSaveResult> {
  const before = version === null ? undefined : await rateOf(tx, value.key);
  if (version !== null && !before) return { ok: false, reason: 'changed' };
  const row = {
    validFrom: value.from,
    rate: value.rate,
    basis: value.basis.trim(),
    note: value.note.trim(),
    verify: value.verify,
  };
  let saved: number | null;
  try {
    saved = await tx.transaction(async (sp) => {
      const [r] = await sp.execute<{ version: number | null }>(
        sql`select app.admin_ip_self_rate_save(${value.key}, ${JSON.stringify(row)}::jsonb, ${version}::int) as version`,
      );
      return r?.version ?? null;
    });
  } catch (err) {
    if (uniqueViolation(err) !== null) return { ok: false, reason: 'dup' };
    throw err;
  }
  if (saved === null) return { ok: false, reason: 'changed' };
  const after = await rateOf(tx, value.key);
  if (!after) return { ok: false, reason: 'changed' };
  const changes: HistoryChange[] = before
    ? [
        { field: 'rate', from: rateBrief(before), to: rateBrief(after) },
        ...fieldChanges(RATE_FIELDS, before, after),
      ]
    : [{ field: 'rate', to: rateBrief(after) }];
  if (!before || changes.length > 1) {
    await writePlatformHistory(tx, {
      entity: 'platform_dict',
      entityId: `smz:rate:${after.key}`,
      action: before ? 'update' : 'create',
      changes,
    });
  }
  return { ok: true, rate: after };
}

/** Удалить ставку по версии; последнюю — нельзя (`last`, прототип: «Удалить» — когда ставок больше одной). */
export async function adminIpSelfRateDelete(
  tx: Tx,
  key: string,
  version: number,
): Promise<{ ok: true } | { ok: false; reason: 'changed' | 'last' }> {
  const before = await rateOf(tx, key);
  if (!before || before.version !== version) return { ok: false, reason: 'changed' };
  let deleted: boolean;
  try {
    deleted = await tx.transaction(async (sp) => {
      const [r] = await sp.execute<{ deleted: boolean | null }>(
        sql`select app.admin_ip_self_rate_delete(${key}, ${version}::int) as deleted`,
      );
      return r?.deleted === true;
    });
  } catch (err) {
    if (checkViolation(err) === 'ip_self_rates_last') return { ok: false, reason: 'last' };
    throw err;
  }
  if (!deleted) return { ok: false, reason: 'changed' };
  await writePlatformHistory(tx, {
    entity: 'platform_dict',
    entityId: `smz:rate:${key}`,
    action: 'delete',
    changes: [{ field: 'rate', from: rateBrief(before) }],
  });
  return { ok: true };
}
