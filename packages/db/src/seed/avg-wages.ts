import { AVG_WAGE_KEY_RE, avgWageDateValid, avgWageDuplicate } from '@buhuchet/domain';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import { avgWages, ipSelfRates, platformAuditLog } from '../schema';
import type { SeedOptions, SeedReport } from './platform';

/*
 * Наполнение «Среднемесячной зарплаты по районам и городам» и ставки взноса ИП за себя из refDB.json
 * (прототип v192: разделы `avgWages`, `ipSelfRates`; начальный набор — справочник ГНС на 2026 и 2027 годы).
 * Без `--update` добавляются недостающие записи; с `--update` изменившиеся обновляются — кроме поправленных
 * в Админке (`updated_by` задан). Запись или ставка, удалённая в Админке (история `smz:<ключ>`,
 * `smz:rate:<ключ>` с действием «удалено»), заново не заводится. Ссылка на закон у ставки (`law`) прототипом
 * нигде не показывается — не переносится (docs/deviations.md п. О-141).
 */

const IsoDay = z.string().refine(avgWageDateValid, 'дата — не ГГГГ-ММ-ДД');

const WageSchema = z
  .object({
    id: z.string().regex(AVG_WAGE_KEY_RE),
    place: z.string().trim().min(1),
    region: z.string().nullable().default(''),
    ugns: z.array(z.string().min(1)).default([]),
    from: IsoDay,
    // Сумма — целые сомы (прототип хранит `Math.round`); null — значения ещё нет.
    sum: z.number().positive().nullable(),
    /** «Полная» средняя — для налога и взносов зарплаты («Учёт», доработки 01.01.2027, часть 8, Т2). */
    full: z.number().positive().nullable().default(null),
    source: z.string().nullable().default(''),
    note: z.string().nullable().default(''),
    verify: z.boolean().default(false),
    active: z.boolean().default(true),
    _cb: z.string().optional(),
    _ca: z.string().optional(),
    _ub: z.string().optional(),
    _ua: z.string().optional(),
  })
  .strict();

const RateSchema = z
  .object({
    id: z.string().regex(AVG_WAGE_KEY_RE),
    name: z.string().optional(),
    rate: z.number().positive().max(100),
    unit: z.literal('%').optional(),
    from: IsoDay,
    art: z.string().nullable().default(''),
    law: z.array(z.unknown()).optional(),
    verify: z.boolean().default(false),
    note: z.string().nullable().default(''),
    _cb: z.string().optional(),
    _ca: z.string().optional(),
    _ub: z.string().optional(),
    _ua: z.string().optional(),
  })
  .strict();

const Sections = z.object({
  avgWages: z.array(WageSchema).default([]),
  ipSelfRates: z.array(RateSchema).default([]),
});

type WageRow = typeof avgWages.$inferInsert;
type RateRow = typeof ipSelfRates.$inferInsert;

/** Записи и ставки из refDB.json; повтор ключа, даты ставки или «дата + УГНС» останавливает наполнение. */
export function avgWageRows(refDB: unknown): { wages: WageRow[]; rates: RateRow[] } {
  const ref = Sections.parse(refDB);
  const wages = ref.avgWages.map((w): WageRow => ({
    key: w.id,
    place: w.place,
    region: w.region ?? '',
    offices: [...new Set(w.ugns)],
    validFrom: w.from,
    amount: w.sum === null ? null : Math.round(w.sum) * 100,
    fullAmount: w.full === null ? null : Math.round(w.full) * 100,
    source: w.source ?? '',
    note: w.note ?? '',
    verify: w.verify,
    active: w.active,
  }));
  const keys = new Set<string>();
  for (const w of wages) {
    if (keys.has(w.key)) throw new Error(`refDB.json: avgWages — ключ «${w.key}» повторяется`);
    keys.add(w.key);
    const dup = avgWageDuplicate(
      { key: w.key, from: w.validFrom, offices: w.offices ?? [] },
      wages.map((x) => ({ key: x.key, from: x.validFrom, offices: x.offices ?? [] })),
    );
    if (dup) {
      throw new Error(`refDB.json: avgWages — «${w.key}» и «${dup.key}» с одной даты и общим УГНС`);
    }
  }
  const rates = ref.ipSelfRates.map((r): RateRow => ({
    key: r.id,
    validFrom: r.from,
    rate: Math.round(r.rate * 100) / 100,
    basis: r.art ?? '',
    note: r.note ?? '',
    verify: r.verify,
  }));
  const rateKeys = new Set(rates.map((r) => r.key));
  const rateDays = new Set(rates.map((r) => r.validFrom));
  if (rateKeys.size !== rates.length || rateDays.size !== rates.length) {
    throw new Error('refDB.json: ipSelfRates — ключ или «Действует с» повторяется');
  }
  return { wages, rates };
}

/** Ключи, удалённые в Админке: записи (`smz:<ключ>`) и ставки (`smz:rate:<ключ>`). */
async function deletedInAdmin(db: Db): Promise<{ wages: Set<string>; rates: Set<string> }> {
  const rows = await db
    .select({ entityId: platformAuditLog.entityId })
    .from(platformAuditLog)
    .where(
      and(
        eq(platformAuditLog.entity, 'platform_dict'),
        eq(platformAuditLog.action, 'delete'),
        sql`starts_with(${platformAuditLog.entityId}, 'smz:')`,
      ),
    );
  const wages = new Set<string>();
  const rates = new Set<string>();
  for (const { entityId } of rows) {
    const code = entityId.slice('smz:'.length);
    if (code.startsWith('rate:')) rates.add(code.slice('rate:'.length));
    else wages.add(code);
  }
  return { wages, rates };
}

export interface AvgWagesReport {
  wages: SeedReport;
  rates: SeedReport;
}

export async function seedAvgWages(
  db: Db,
  refDB: unknown,
  options: SeedOptions,
): Promise<AvgWagesReport> {
  const parsed = avgWageRows(refDB);
  const deleted = await deletedInAdmin(db);
  const [presentWages, presentRates] = await Promise.all([
    db.select({ key: avgWages.key }).from(avgWages),
    db.select({ key: ipSelfRates.key, from: ipSelfRates.validFrom }).from(ipSelfRates),
  ]);
  const haveWage = new Set(presentWages.map((w) => w.key));
  const haveRate = new Set(presentRates.map((r) => r.key));
  const wages = parsed.wages.filter((w) => haveWage.has(w.key) || !deleted.wages.has(w.key));
  // Ставка, удалённая в Админке, и ставка на дату, которую в Админке заняли другой ставкой, — пропускаются.
  const takenDays = new Map(presentRates.map((r) => [r.from, r.key]));
  const rates = parsed.rates.filter(
    (r) =>
      (haveRate.has(r.key) || !deleted.rates.has(r.key)) &&
      (takenDays.get(r.validFrom) ?? r.key) === r.key,
  );
  const wages$: SeedReport = {
    inserted: 0,
    updated: 0,
    unchanged: parsed.wages.length - wages.length,
  };
  const rates$: SeedReport = {
    inserted: 0,
    updated: 0,
    unchanged: parsed.rates.length - rates.length,
  };

  // С записью, которую добавили или поправили в Админке, с той же датой и общим УГНС наполнение не
  // заводит и не правит свою (`--update` тоже): записи refDB.json между собой уже сверены в `avgWageRows`.
  const seeded = new Set(parsed.wages.map((w) => w.key));
  const current = await db
    .select({
      key: avgWages.key,
      from: avgWages.validFrom,
      offices: avgWages.offices,
      edited: sql<boolean>`${avgWages.updatedBy} is not null`,
    })
    .from(avgWages);
  const others = current.filter((x) => !seeded.has(x.key) || x.edited);
  const clash = (w: WageRow) =>
    !!avgWageDuplicate({ key: w.key, from: w.validFrom, offices: w.offices ?? [] }, others);
  const fresh = wages.filter((w) => !clash(w));
  wages$.unchanged += wages.length - fresh.length;
  if (fresh.length) {
    const insert = db.insert(avgWages).values(fresh);
    const result = options.update
      ? await insert
          .onConflictDoUpdate({
            target: avgWages.key,
            set: {
              place: sql`excluded.place`,
              fullAmount: sql`excluded.full_amount`,
              region: sql`excluded.region`,
              offices: sql`excluded.offices`,
              validFrom: sql`excluded.valid_from`,
              amount: sql`excluded.amount`,
              source: sql`excluded.source`,
              note: sql`excluded.note`,
              verify: sql`excluded.verify`,
              active: sql`excluded.active`,
              updatedAt: sql`now()`,
              version: sql`${avgWages.version} + 1`,
            },
            setWhere: sql`${avgWages.updatedBy} is null and (${avgWages.place}, ${avgWages.region},
              ${avgWages.offices}, ${avgWages.validFrom}, ${avgWages.amount}, ${avgWages.fullAmount}, ${avgWages.source},
              ${avgWages.note}, ${avgWages.verify}, ${avgWages.active}) is distinct from (excluded.place,
              excluded.region, excluded.offices, excluded.valid_from, excluded.amount, excluded.full_amount, excluded.source,
              excluded.note, excluded.verify, excluded.active)`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` })
      : await insert.onConflictDoNothing().returning({ inserted: sql<boolean>`true` });
    wages$.inserted = result.filter((r) => r.inserted).length;
    wages$.updated = result.length - wages$.inserted;
    wages$.unchanged += fresh.length - result.length;
    // Записи, поправленные в Админке, наполнение не меняет, но «полной» средней у них до миграции 0223 не было:
    // пустая дополняется. Очищенная в Админке остаётся пустой — её правка есть в истории с полем `fullAmount`.
    if (options.update) {
      for (const w of fresh) {
        if (w.fullAmount == null) continue;
        await db
          .update(avgWages)
          .set({ fullAmount: w.fullAmount, version: sql`${avgWages.version} + 1` })
          .where(
            and(
              eq(avgWages.key, w.key),
              isNull(avgWages.fullAmount),
              eq(avgWages.validFrom, w.validFrom),
              sql`not exists (select 1 from ${platformAuditLog} h where h.entity = 'platform_dict'
                and h.entity_id = 'smz:' || ${avgWages.key} and h.changes::text like '%"fullAmount"%')`,
            ),
          );
      }
    }
  }

  if (rates.length) {
    const insert = db.insert(ipSelfRates).values(rates);
    const result = options.update
      ? await insert
          .onConflictDoUpdate({
            target: ipSelfRates.key,
            set: {
              validFrom: sql`excluded.valid_from`,
              rate: sql`excluded.rate`,
              basis: sql`excluded.basis`,
              note: sql`excluded.note`,
              verify: sql`excluded.verify`,
              updatedAt: sql`now()`,
              version: sql`${ipSelfRates.version} + 1`,
            },
            setWhere: sql`${ipSelfRates.updatedBy} is null and (${ipSelfRates.validFrom},
              ${ipSelfRates.rate}, ${ipSelfRates.basis}, ${ipSelfRates.note}, ${ipSelfRates.verify})
              is distinct from (excluded.valid_from, excluded.rate, excluded.basis, excluded.note,
              excluded.verify)`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` })
      : await insert.onConflictDoNothing().returning({ inserted: sql<boolean>`true` });
    rates$.inserted = result.filter((r) => r.inserted).length;
    rates$.updated = result.length - rates$.inserted;
    rates$.unchanged += rates.length - result.length;
  }
  return { wages: wages$, rates: rates$ };
}
