import { AVG_WAGE_KEY_RE, AVG_WAGE_LIMITS, AVG_WAGE_MAX_SOM } from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion, Tyiyn } from './common';

/*
 * Админка → «Справочники платформы» → «Среднемесячная зарплата» и строка «Взнос ИП за себя» окон «Сумма к
 * уплате» и «Сдан» (доработки 04.12.2026, ТЗ «Доработки 04.12.2026: взнос ИП за себя — расчёт 6 % от
 * среднемесячной зарплаты в «Сумме к уплате»», П1–П5; прототип v192 admin/avg-wage.js, modules/kpi-tax.js).
 * Поля проверяют правила домена (`avgWageProblems`, `ipSelfRateProblems`) у метода: схема задаёт вид и
 * пределы длины, отказ поля — 400 `smz_invalid` с `details.field` и `details.problem`.
 */

const text = (max: number) => z.string().max(max);

/** Запись: район или город, УГНС, «Действует с», сумма (целые сомы в тыйынах; null — значения нет). */
export const AvgWageForm = z.object({
  place: text(AVG_WAGE_LIMITS.place),
  region: text(AVG_WAGE_LIMITS.region),
  offices: z.array(z.string().max(60)).max(AVG_WAGE_LIMITS.offices),
  from: z.string().max(10),
  amount: z
    .number()
    .int()
    .max(AVG_WAGE_MAX_SOM * 100)
    .nullable(),
  /** «Полная средняя» для зарплаты в «Учёте»; поля нет (старая страница) — значение остаётся. */
  fullAmount: z
    .number()
    .int()
    .max(AVG_WAGE_MAX_SOM * 100)
    .nullable()
    .optional(),
  source: text(AVG_WAGE_LIMITS.source),
  note: text(AVG_WAGE_LIMITS.note),
  verify: z.boolean(),
  active: z.boolean(),
});
export type AvgWageForm = z.infer<typeof AvgWageForm>;

export const AvgWageUpdate = AvgWageForm.extend({ version: RecordVersion });
export type AvgWageUpdate = z.infer<typeof AvgWageUpdate>;

export const AdminAvgWage = z.object({
  key: z.string(),
  place: z.string(),
  region: z.string(),
  offices: z.array(z.string()),
  from: IsoDate,
  amount: Tyiyn.nullable(),
  fullAmount: Tyiyn.nullable(),
  source: z.string(),
  note: z.string(),
  verify: z.boolean(),
  active: z.boolean(),
  version: RecordVersion,
  /** Столбец «ИП»: действующие ИП-контрагенты всех организаций с этими УГНС. */
  ips: z.number().int().nonnegative(),
});
export type AdminAvgWage = z.infer<typeof AdminAvgWage>;

/** Ставка взноса ИП за себя: проценты до сотых. */
export const IpSelfRateForm = z.object({
  from: z.string().max(10),
  rate: z.number(),
  basis: text(AVG_WAGE_LIMITS.basis),
  note: text(AVG_WAGE_LIMITS.note),
  verify: z.boolean(),
});
export type IpSelfRateForm = z.infer<typeof IpSelfRateForm>;

export const IpSelfRateUpdate = IpSelfRateForm.extend({ version: RecordVersion });
export type IpSelfRateUpdate = z.infer<typeof IpSelfRateUpdate>;

export const AdminIpSelfRate = z.object({
  key: z.string(),
  from: IsoDate,
  rate: z.number(),
  basis: z.string(),
  note: z.string(),
  verify: z.boolean(),
  version: RecordVersion,
});
export type AdminIpSelfRate = z.infer<typeof AdminIpSelfRate>;

/**
 * Вкладка целиком: записи (по области), ставки (сначала новые), коды и краткие названия УГНС для окна и
 * столбца, предупреждения (прототип renderAvgWage): сколько действующих записей без суммы и нет ли записей
 * на 1 января следующего года (`nextYear` — с 1 ноября).
 */
export const AdminAvgWages = z.object({
  items: z.array(AdminAvgWage),
  rates: z.array(AdminIpSelfRate),
  offices: z.array(z.object({ code: z.string(), shortName: z.string(), active: z.boolean() })),
  warnings: z.object({ empty: z.number().int().nonnegative(), nextYear: IsoDate.nullable() }),
  today: IsoDate,
});
export type AdminAvgWages = z.infer<typeof AdminAvgWages>;

export const AvgWageKeyParam = z.object({ key: z.string().regex(AVG_WAGE_KEY_RE) });

export const AvgWageSaved = z.object({ item: AdminAvgWage });
export type AvgWageSaved = z.infer<typeof AvgWageSaved>;
export const IpSelfRateSaved = z.object({ rate: AdminIpSelfRate });
export type IpSelfRateSaved = z.infer<typeof IpSelfRateSaved>;

/* ───────────── Строка «Взнос ИП за себя» отчёта ───────────── */

const YearMonth = z.string().regex(/^\d{4}-\d{2}$/);

export const IpSelfResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('resident') }),
  z.object({ kind: z.literal('no_office') }),
  z.object({ kind: z.literal('no_wage'), place: z.string(), month: YearMonth }),
  z.object({ kind: z.literal('no_rate'), month: YearMonth }),
  z.object({
    kind: z.literal('ok'),
    amount: Tyiyn,
    groups: z.array(
      z.object({
        rate: z.number(),
        wage: Tyiyn,
        place: z.string(),
        from: IsoDate,
        months: z.number().int().positive(),
      }),
    ),
    months: z.number().int().positive(),
    verify: z.boolean(),
    old: z.object({ year: z.string(), from: z.string() }).nullable(),
  }),
]);
export type IpSelfResult = z.infer<typeof IpSelfResult>;

/**
 * Часть «ИП за себя» окна отчёта; `ips: null` — строки у отчёта нет (не ИП, другой вид, «Не требуется»,
 * заменён уточнённым). `checked` — галочка «Учитывать взнос ИП за себя» по умолчанию, `polis` — ИП
 * назначен полис, `patent` — режим «Патент», `employees` — основание «Есть наёмные сотрудники»; ключи строк
 * платежей «Подоходный налог» и «Страховые взносы» — куда «Подставить в сумму» у «Соцфонда».
 */
export const ReportIpSelf = z.object({
  ips: z
    .object({
      typeCode: z.enum(['soc', 'socip']),
      checked: z.boolean(),
      polis: z.boolean(),
      patent: z.boolean(),
      employees: z.boolean(),
      incomeKey: z.string().nullable(),
      contributionsKey: z.string().nullable(),
      result: IpSelfResult,
    })
    .nullable(),
});
export type ReportIpSelf = z.infer<typeof ReportIpSelf>;
