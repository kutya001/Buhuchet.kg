import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { money, recordVersion } from './columns';
import { platformReadOnly } from './rls';
import { users } from './users';

/*
 * Справочник платформы «Среднемесячная зарплата по районам и городам» и ставка взноса ИП за себя
 * (доработки 04.12.2026, ТЗ «Доработки 04.12.2026: взнос ИП за себя — расчёт 6 % от среднемесячной
 * зарплаты в «Сумме к уплате»», П5; прототип v192 `refDB.avgWages`, `refDB.ipSelfRates`,
 * admin/avg-wage.js). Общие для всех организаций, как остальные справочники платформы: без org_id,
 * приложение только читает (RLS и права — миграция 0185), пишут функции Админки `app.admin_avg_wage_*`,
 * `app.admin_ip_self_rate_*` и наполнение. База строки «Взнос ИП за себя» в окнах «Сумма к уплате» и
 * «Сдан» (docs/deviations.md п. О-141).
 */

/** Управляющие знаки и знаки смены направления письма, как у «Актов и редакций» (`LAW_BAD_CHARS`). */
const BAD_CHARS =
  '\\u0001-\\u001f\\u007f-\\u009f\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069';
const BAD_CHARS_LINES =
  '\\u0001-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069';
const clean = (column: string, lines = false) =>
  `${column} !~ '[${lines ? BAD_CHARS_LINES : BAD_CHARS}]'`;

/** Кто и когда завёл и кто поправил значение в Админке; null — значение из наполнения. */
const auditColumns = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => users.id),
  /** Поправленное в Админке значение `db:seed --update` не затирает. */
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Среднемесячная зарплата района или города с датой действия: значение на новый год — новая запись,
 * прежняя остаётся для прошлых месяцев. Расчёт берёт запись, которая действует на первый день месяца,
 * по УГНС контрагента (`offices` — коды «Налоговых органов (УГНС)», массив без внешнего ключа: как в
 * прототипе, «Используется» УГНС его не считает, а код удалённого УГНС ни с одним контрагентом не
 * совпадёт). Повтор «та же дата и общий УГНС» не пускает функция записи (`app.admin_avg_wage_save`).
 */
export const avgWages = pgTable(
  'avg_wages',
  {
    /** Постоянный ключ: smz-bishkek, smz-chui-2027, … */
    key: text('key').primaryKey(),
    /** Район или город. */
    place: text('place').notNull(),
    /** Область. */
    region: text('region').notNull().default(''),
    offices: text('offices')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** «Действует с». */
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    /** Сумма, целые сомы в тыйынах; null — значения ещё нет («сумму впишите сами»). */
    amount: money('amount'),
    /**
     * «Полная» средняя зарплата для зарплаты сотрудников («Учёт», правила v229, часть 8, Т1); взнос ИП за себя
     * по-прежнему берёт `amount`. Пусто — как `amount`.
     */
    fullAmount: money('full_amount'),
    source: text('source').notNull().default(''),
    note: text('note').notNull().default(''),
    /** Пометка «сверить». */
    verify: boolean('verify').notNull().default(false),
    active: boolean('active').notNull().default(true),
    ...auditColumns(),
    version: recordVersion(),
  },
  (t) => [
    check('avg_wages_key_check', sql`${t.key} ~ '^[a-z0-9-]{1,60}$'`),
    check('avg_wages_place_check', sql`btrim(${t.place}) <> ''`),
    check(
      'avg_wages_amount_check',
      sql`(${t.amount} is null or (${t.amount} > 0 and ${t.amount} % 100 = 0)) and (${t.fullAmount} is null or (${t.fullAmount} > 0 and ${t.fullAmount} % 100 = 0))`,
    ),
    check('avg_wages_offices_check', sql`array_position(${t.offices}, null) is null`),
    check(
      'avg_wages_text_check',
      sql.raw(
        [
          clean('place'),
          clean('region'),
          clean('source', true),
          clean('note', true),
          'length(place) <= 200 and length(region) <= 200',
          'length(source) <= 1000 and length(note) <= 2000 and cardinality(offices) <= 50',
        ].join(' and '),
      ),
    ),
    platformReadOnly('avg_wages_read'),
  ],
).enableRLS();

/** Ставка взноса ИП за себя с датой действия (по закону — «не менее 6 процентов», ст. 6 п. 1). */
export const ipSelfRates = pgTable(
  'ip_self_rates',
  {
    /** Постоянный ключ: ip-self из наполнения, у новых — от сервера. */
    key: text('key').primaryKey(),
    /** «Действует с»: одна ставка на дату. */
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    /** Ставка, проценты. */
    rate: numeric('rate', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    /** «Основание»: статья закона. */
    basis: text('basis').notNull().default(''),
    note: text('note').notNull().default(''),
    verify: boolean('verify').notNull().default(false),
    ...auditColumns(),
    version: recordVersion(),
  },
  (t) => [
    uniqueIndex('ip_self_rates_from_key').on(t.validFrom),
    check('ip_self_rates_key_check', sql`${t.key} ~ '^[a-z0-9-]{1,60}$'`),
    check('ip_self_rates_rate_check', sql`${t.rate} > 0 and ${t.rate} <= 100`),
    check(
      'ip_self_rates_text_check',
      sql.raw(
        [clean('basis'), clean('note', true), 'length(basis) <= 500 and length(note) <= 2000'].join(
          ' and ',
        ),
      ),
    ),
    platformReadOnly('ip_self_rates_read'),
  ],
).enableRLS();
