import {
  BIZ_SIZES,
  CONTRACTOR_KINDS,
  FEE_DAY_MAX,
  FEE_DAY_MIN,
  FEE_MARK_REASON_MAX,
  FEE_MONTH_MARKS,
  FIRST_MONTH_MODES,
  PAUSE_REASON_MAX,
  PLACE_NAME_MAX,
  PAYS_TO,
  SERVICE_STATUSES,
  SOCFUND_FLAGS,
  SOCFUND_PAYS,
  SOCFUND_TARIFFS,
  MONEY_AMOUNT_MAX,
  TARIFF_PERIODS,
  type ContractorGkedConfirmation,
  type ContractorRegistration,
  type SocfundChoice,
  type SocfundFlags,
} from '@buhuchet/domain';
import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { money, recordVersion, timestamps } from './columns';
import { organizations } from './organizations';
import { gkedItems } from './platform';
import { ownershipForms, reportBases, taxBenefits, taxOffices, taxRegimes } from './platform-dicts';
import { appRole, orgIsolation } from './rls';
import { employees } from './staff';
import { users } from './users';

/** Список ключей объекта JSON для `jsonb - text[]` (без кавычек в самих ключах). */
const jsonKeys = (keys: readonly string[]) => `array[${keys.map((k) => `'${k}'`).join(', ')}]`;

/** Значение столбца — одно из постоянных кодов (без кавычек в самих кодах). */
const oneOf = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} in (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`;

/**
 * Контрагенты организации (ТЗ «Контрагенты»: регистрация, обязательные и необязательные поля,
 * закрепление за сотрудником). ИНН уникален в организации среди всех контрагентов, включая архив.
 * Справочные значения — постоянными кодами справочников платформы. Основной ГКЭД может быть пуст только
 * у заведённых раньше или загруженных без него: при сохранении карточки его требует API.
 */
export const contractors = pgTable(
  'contractors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    inn: text('inn').notNull(),
    /** В формате +996…: код страны и цифры. */
    phone: text('phone').notNull(),
    /** Постоянное обслуживание или разовое. */
    kind: text('kind', { enum: CONTRACTOR_KINDS }).notNull().default('regular'),
    formCode: text('form_code')
      .notNull()
      .references(() => ownershipForms.code),
    regimeCode: text('regime_code').references(() => taxRegimes.code),
    regime2Code: text('regime2_code').references(() => taxRegimes.code),
    gked: text('gked').references(() => gkedItems.code),
    taxOfficeCode: text('tax_office_code').references(() => taxOffices.code),
    bizSize: text('biz_size', { enum: BIZ_SIZES }).notNull().default('small'),
    /** Ответственный бухгалтер; пусто — после блокировки сотрудника (контрагент подсвечивается). */
    responsibleEmployeeId: uuid('responsible_employee_id'),
    head: text('head').notNull().default(''),
    contact: text('contact').notNull().default(''),
    contractNo: text('contract_no').notNull().default(''),
    contractDate: date('contract_date', { mode: 'string' }),
    note: text('note').notNull().default(''),
    registration: jsonb('registration').$type<ContractorRegistration>().notNull().default({}),
    /** Начало обслуживания (у разового — дата первого обращения). */
    startDate: date('start_date', { mode: 'string' }).notNull(),
    /** «Первый неполный месяц»; без поля в форме — «Полный месяц» (docs/deviations.md п. А-1). */
    firstMonthMode: text('first_month_mode', { enum: FIRST_MONTH_MODES }).notNull().default('full'),
    /**
     * «День оплаты обслуживания» в месяце; по умолчанию 1-е число (решение заказчика 14.11.2026,
     * доработки 14.11.2026, блок 3; у заведённых раньше остаётся свой день).
     */
    feeDay: smallint('fee_day').notNull().default(1),
    /**
     * «Начислить и за месяцы до заведения в программе» (доработки 10.12.2026, блок 2, пункт 3; прототип v202
     * `c.feeFromStart`): начисления идут с месяца начала обслуживания, а не с месяца заведения.
     */
    feeFromStart: boolean('fee_from_start').notNull().default(false),
    /** Куда переводит деньги на налоги (поток В, задача 2.18). */
    paysTo: text('pays_to', { enum: PAYS_TO }).notNull().default('emp'),
    /** «Файл при поступлении: обязательно требовать» — поступление без файла не сохраняется (2.19). */
    needReceiptFile: boolean('need_receipt_file').notNull().default(false),
    /**
     * «Файл при оплате налога: обязательно требовать» — оплата налога в бюджет без файла не сохраняется,
     * и «Оплатил контрагент сам» тоже (доработки 05.12.2026, ТЗ ред. 303–305).
     */
    needPayFile: boolean('need_pay_file').notNull().default(false),
    /**
     * Перерегистрация с новым ИНН (доработки 26.12.2026, П6): прежняя карточка этого клиента. Ключ на пару
     * (previous_contractor_id, org_id) с ON DELETE SET NULL (previous_contractor_id) — в миграции 0217: Drizzle не
     * умеет SET NULL части ключа.
     */
    previousContractorId: uuid('previous_contractor_id'),
    /**
     * У прежней карточки — последний месяц обслуживания: до архива она ждёт его, и пара занимает одно место
     * в пакете (`app.org_usage`). «Вернуть из архива» месяц стирает: дальше карточка считается отдельно.
     */
    closingMonth: date('closing_month', { mode: 'string' }),
    /** «Платит одной суммой»: налоги и обслуживание одним поступлением, деление подставляется само (2.21). */
    oneSum: boolean('one_sum').notNull().default(false),
    serviceStatus: text('service_status', { enum: SERVICE_STATUSES }).notNull().default('active'),
    /** Подтверждение права на режим по ГКЭД; действует, пока не изменился набор данных `sig`. */
    gkedConfirmation: jsonb('gked_confirmation').$type<ContractorGkedConfirmation>(),
    /** Признаки для тарифа Соцфонда: только указанные, да или нет (docs/decisions.md п. А-3). */
    socfundFlags: jsonb('socfund_flags').$type<SocfundFlags>().notNull().default({}),
    /** Тариф Соцфонда: какой, выбран ли вручную и почему; пусто — не определён. */
    socfundTariff: jsonb('socfund_tariff').$type<SocfundChoice>(),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    unique('contractors_id_org_unique').on(t.id, t.orgId),
    uniqueIndex('contractors_org_inn_key').on(t.orgId, t.inn),
    foreignKey({
      name: 'contractors_responsible_fk',
      columns: [t.responsibleEmployeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }),
    index('contractors_responsible_idx').on(t.orgId, t.responsibleEmployeeId),
    index('contractors_service_idx').on(t.orgId, t.serviceStatus),
    // У прежней карточки — одна новая.
    uniqueIndex('contractors_previous_key')
      .on(t.previousContractorId)
      .where(sql`${t.previousContractorId} is not null`),
    index('contractors_closing_idx')
      .on(t.orgId, t.closingMonth)
      .where(sql`${t.closingMonth} is not null`),
    check(
      'contractors_previous_check',
      sql`${t.previousContractorId} is null or ${t.previousContractorId} <> ${t.id}`,
    ),
    check(
      'contractors_closing_check',
      sql`${t.closingMonth} is null or ${t.closingMonth} = date_trunc('month', ${t.closingMonth})::date`,
    ),
    check('contractors_inn_check', sql`${t.inn} ~ '^[0-9]{14}$'`),
    check('contractors_kind_check', oneOf(t.kind, CONTRACTOR_KINDS)),
    check('contractors_biz_size_check', oneOf(t.bizSize, BIZ_SIZES)),
    check('contractors_first_month_check', oneOf(t.firstMonthMode, FIRST_MONTH_MODES)),
    check('contractors_pays_to_check', oneOf(t.paysTo, PAYS_TO)),
    check('contractors_service_check', oneOf(t.serviceStatus, SERVICE_STATUSES)),
    check(
      'contractors_fee_day_check',
      sql`${t.feeDay} between ${sql.raw(String(FEE_DAY_MIN))} and ${sql.raw(String(FEE_DAY_MAX))}`,
    ),
    check(
      'contractors_regime2_check',
      sql`${t.regime2Code} is null or (${t.regimeCode} is not null and ${t.regime2Code} <> ${t.regimeCode})`,
    ),
    check(
      'contractors_socfund_flags_check',
      // Признаки «да / нет» и «Выплата зарплаты» (прототип v82 sf.pay) — одна из постоянных
      sql`jsonb_typeof(${t.socfundFlags}) = 'object' and ${t.socfundFlags} - ${sql.raw(jsonKeys([...SOCFUND_FLAGS, 'pay']))} = '{}'::jsonb and ${sql.raw(
        SOCFUND_FLAGS.map(
          (k) => `coalesce(jsonb_typeof(socfund_flags -> '${k}'), 'boolean') = 'boolean'`,
        ).join(' and '),
      )} and ${sql.raw(
        `coalesce(jsonb_typeof(socfund_flags -> 'pay'), 'string') = 'string' and coalesce(socfund_flags ->> 'pay', '${SOCFUND_PAYS[0]}') in (${SOCFUND_PAYS.map((p) => `'${p}'`).join(', ')})`,
      )}`,
    ),
    check(
      'contractors_socfund_tariff_check',
      // coalesce: без ключа id или manual проверка дала бы NULL, а CHECK с NULL проходит.
      sql`${t.socfundTariff} is null or (jsonb_typeof(${t.socfundTariff}) = 'object' and ${t.socfundTariff} - ${sql.raw(jsonKeys(['id', 'manual', 'reason']))} = '{}'::jsonb and coalesce(${t.socfundTariff} ->> 'id', '') in (${sql.raw(
        SOCFUND_TARIFFS.map((v) => `'${v}'`).join(', '),
      )}) and coalesce(jsonb_typeof(${t.socfundTariff} -> 'manual'), 'null') = 'boolean' and coalesce(jsonb_typeof(${t.socfundTariff} -> 'reason'), 'null') in ('null', 'string') and (${t.socfundTariff} -> 'manual' = 'true' or coalesce(jsonb_typeof(${t.socfundTariff} -> 'reason'), 'null') = 'null'))`,
    ),
    orgIsolation('contractors_isolation', t.orgId),
  ],
).enableRLS();

/** Ссылка дочерней записи на контрагента той же организации; удаляется вместе с ним. */
const contractorRef = (name: string, t: { contractorId: AnyPgColumn; orgId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.contractorId, t.orgId],
    foreignColumns: [contractors.id, contractors.orgId],
  }).onDelete('cascade');

const orgColumn = () =>
  uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' });

/** Дополнительные виды деятельности (ГКЭД): сколько угодно, основной не повторяется (проверяет API). */
export const contractorGkedExtra = pgTable(
  'contractor_gked_extra',
  {
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    gked: text('gked')
      .notNull()
      .references(() => gkedItems.code),
    /** Порядок, в котором коды указаны. */
    sortOrder: integer('sort_order').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.contractorId, t.gked] }),
    contractorRef('contractor_gked_extra_contractor_fk', t),
    index('contractor_gked_extra_code_idx').on(t.orgId, t.gked),
    orgIsolation('contractor_gked_extra_isolation', t.orgId),
  ],
).enableRLS();

/** Льготы и особые статусы контрагента со сроком действия (за 60 дней до окончания — предупреждение). */
export const contractorBenefits = pgTable(
  'contractor_benefits',
  {
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    benefitCode: text('benefit_code')
      .notNull()
      .references(() => taxBenefits.code),
    validFrom: date('valid_from', { mode: 'string' }),
    validTo: date('valid_to', { mode: 'string' }),
  },
  (t) => [
    primaryKey({ columns: [t.contractorId, t.benefitCode] }),
    contractorRef('contractor_benefits_contractor_fk', t),
    index('contractor_benefits_code_idx').on(t.benefitCode),
    check(
      'contractor_benefits_dates_check',
      sql`${t.validFrom} is null or ${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`,
    ),
    orgIsolation('contractor_benefits_isolation', t.orgId),
  ],
).enableRLS();

/** Основания для сквозных отчётов: что есть у контрагента (сотрудники, имущество, …). */
export const contractorBases = pgTable(
  'contractor_bases',
  {
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    baseCode: text('base_code')
      .notNull()
      .references(() => reportBases.code),
  },
  (t) => [
    primaryKey({ columns: [t.contractorId, t.baseCode] }),
    contractorRef('contractor_bases_contractor_fk', t),
    index('contractor_bases_code_idx').on(t.baseCode),
    orgIsolation('contractor_bases_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Периоды обслуживания контрагента (задача 2.12; ТЗ «Остановка и возобновление обслуживания»; прототип
 * `c.periods`): с месяца по месяц включительно (первые числа), у последнего конец пуст, пока обслуживание
 * не приостановлено; пауза — промежуток между периодами. В месяцы вне периодов отчёты не создаются.
 * Периоды не пересекаются — их собирают правила `@buhuchet/domain` (contractors/service.ts), а пишет
 * `setServicePeriods` целым набором вместе со статусом и версией контрагента; открытый период — один.
 * У разового контрагента периодов может не быть.
 */
export const contractorServicePeriods = pgTable(
  'contractor_service_periods',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    fromMonth: date('from_month', { mode: 'string' }).notNull(),
    toMonth: date('to_month', { mode: 'string' }),
    /**
     * Причина приостановки, которая начинается после этого периода: её пишет в «Историю статусов» задача
     * по расписанию, когда наступает запланированный месяц.
     */
    pauseReason: text('pause_reason').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    contractorRef('contractor_service_periods_contractor_fk', t),
    unique('contractor_service_periods_from_key').on(t.contractorId, t.fromMonth),
    uniqueIndex('contractor_service_periods_open_key')
      .on(t.contractorId)
      .where(sql`${t.toMonth} is null`),
    index('contractor_service_periods_org_idx').on(t.orgId, t.contractorId),
    check(
      'contractor_service_periods_month_check',
      sql`${t.fromMonth} = date_trunc('month', ${t.fromMonth})::date and (${t.toMonth} is null or (${t.toMonth} = date_trunc('month', ${t.toMonth})::date and ${t.toMonth} >= ${t.fromMonth}))`,
    ),
    check(
      'contractor_service_periods_reason_check',
      sql`char_length(${t.pauseReason}) <= ${sql.raw(String(PAUSE_REASON_MAX))}`,
    ),
    orgIsolation('contractor_service_periods_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Журнал тарифов обслуживания (ТЗ «Плата за обслуживание»): сумма и периодичность с месяца. Запись
 * не меняется и не удаляется (права роли приложения — миграция); новая ставка — новая запись. Сейчас
 * пишется только первая — при создании контрагента; журнал целиком — задача 2.21 (поток В).
 */
export const contractorTariffs = pgTable(
  'contractor_tariffs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    amount: money('amount').notNull(),
    period: text('period', { enum: TARIFF_PERIODS }).notNull().default('M'),
    /** Первый день месяца, с которого действует ставка. */
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Правка ошибочно внесённой ставки (прототип v86 `t.edited`): кто, когда и почему; пусто — не правили. */
    editedBy: uuid('edited_by').references(() => users.id),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    editReason: text('edit_reason'),
    version: recordVersion(),
  },
  (t) => [
    contractorRef('contractor_tariffs_contractor_fk', t),
    index('contractor_tariffs_contractor_idx').on(t.orgId, t.contractorId, t.validFrom),
    check('contractor_tariffs_amount_check', sql`${t.amount} >= 0`),
    check('contractor_tariffs_period_check', oneOf(t.period, TARIFF_PERIODS)),
    check(
      'contractor_tariffs_month_check',
      sql`${t.validFrom} = date_trunc('month', ${t.validFrom})::date`,
    ),
    check(
      'contractor_tariffs_edit_check',
      sql`(${t.editedAt} is null and ${t.editedBy} is null and ${t.editReason} is null) or (${t.editedAt} is not null and ${t.editedBy} is not null and btrim(${t.editReason}) <> '')`,
    ),
    orgIsolation('contractor_tariffs_isolation', t.orgId),
    // Правку ставки записывают только от своего имени и с причиной (столбцы — в миграции прав).
    pgPolicy('contractor_tariffs_update_guard', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`true`,
      withCheck: sql`${t.editedBy} = app.current_user_id() and ${t.editedAt} is not null and btrim(${t.editReason}) <> ''`,
    }),
  ],
).enableRLS();

/**
 * Отметки месяца платы за обслуживание (доработки 10.12.2026, блок 3; прототип v202 `c.feeOff`, `c.feeOwn`):
 * «Без обслуживания» — начисления нет, отчёты и задачи месяца не создаются, как при приостановке;
 * «Своя сумма» — начисление равно `amount` (0 — не платит, а отчёты сдаём), смена ставки месяц не
 * пересчитывает. На месяц — одна отметка; снять отметку — удалить строку (с записью в историю).
 */
export const contractorFeeMonths = pgTable(
  'contractor_fee_months',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    /** Первый день месяца. */
    month: date('month', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: FEE_MONTH_MARKS }).notNull(),
    /** Своя сумма за месяц; у «Без обслуживания» пусто. */
    amount: money('amount'),
    /** Начисление по ставке, когда указали свою сумму (подсказка «По ставке: …» в карточке). */
    rateAmount: money('rate_amount'),
    /**
     * «Без обслуживания»: отчёты месяца всё же создаются — снята галочка «Не создавать отчёты за этот месяц»
     * (доработки 11.12.2026, отчёты месяца без обслуживания, П2, П5; прототип v209 `feeOff[m].rep === false`).
     * У отметок до доработки и у «Своей суммы» — false: отчёты месяца не создаются, как было.
     */
    withReports: boolean('with_reports').notNull().default(false),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    contractorRef('contractor_fee_months_contractor_fk', t),
    uniqueIndex('contractor_fee_months_month_key').on(t.orgId, t.contractorId, t.month),
    check(
      'contractor_fee_months_month_check',
      sql`${t.month} = date_trunc('month', ${t.month})::date`,
    ),
    check('contractor_fee_months_kind_check', oneOf(t.kind, FEE_MONTH_MARKS)),
    check(
      'contractor_fee_months_amount_check',
      // `is not null` явно: `null between …` дало бы NULL, а CHECK с NULL проходит.
      sql`(${t.kind} = 'off' and ${t.amount} is null and ${t.rateAmount} is null) or (${t.kind} = 'own' and ${t.amount} is not null and ${t.amount} between 0 and ${sql.raw(String(MONEY_AMOUNT_MAX))} and (${t.rateAmount} is null or ${t.rateAmount} between 0 and ${sql.raw(String(MONEY_AMOUNT_MAX))}))`,
    ),
    check(
      'contractor_fee_months_with_reports_check',
      sql`${t.kind} = 'off' or not ${t.withReports}`,
    ),
    check(
      'contractor_fee_months_reason_check',
      sql`btrim(${t.reason}) <> '' and char_length(${t.reason}) <= ${sql.raw(String(FEE_MARK_REASON_MAX))}`,
    ),
    orgIsolation('contractor_fee_months_isolation', t.orgId),
    // Отметку ставят и меняют только от своего имени (столбцы правки — в миграции прав).
    pgPolicy('contractor_fee_months_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.createdBy} = app.current_user_id()`,
    }),
    pgPolicy('contractor_fee_months_update_guard', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`true`,
      withCheck: sql`${t.updatedBy} = app.current_user_id()`,
    }),
  ],
).enableRLS();

/**
 * Досчитанная задним числом часть начисления месяца и её срок оплаты (доработки 10.12.2026, блок 2,
 * пункт 6; прототип v202 `c.feeLate`, `feeMarkLate`): до срока она видна в долге, но не красная, в
 * «Должники» и в напоминания не попадает. Строки пересчитывает сервер при каждой правке ставки или
 * отметки месяца — набор контрагента целиком, в той же транзакции.
 */
export const contractorFeeLate = pgTable(
  'contractor_fee_late',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    /** Первый день месяца начисления. */
    month: date('month', { mode: 'string' }).notNull(),
    amount: money('amount').notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    ...timestamps(),
  },
  (t) => [
    contractorRef('contractor_fee_late_contractor_fk', t),
    uniqueIndex('contractor_fee_late_month_key').on(t.orgId, t.contractorId, t.month),
    check(
      'contractor_fee_late_month_check',
      sql`${t.month} = date_trunc('month', ${t.month})::date`,
    ),
    check(
      'contractor_fee_late_amount_check',
      sql`${t.amount} > 0 and ${t.amount} <= ${sql.raw(String(MONEY_AMOUNT_MAX))}`,
    ),
    orgIsolation('contractor_fee_late_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Места учёта контрагента (доработки 11.12.2026, места учёта, П1, П3; прототип v208 `c.places`): обособленное
 * подразделение в другом районе стоит на учётной регистрации в УГНС своего района с тем же ИНН (НК КР ст. 29,
 * 114), отчёты отмеченных видов (`report_types`, только виды с признаком «Сдаётся по месту учёта») создаются по
 * месту отдельно. Основное место — УГНС контрагента (`contractors.tax_office_code`), строки у него нет. Место не
 * удаляется: закрывают месяцем `to_month`; у отчётов места — ссылка `reports.place_id`.
 */
export const contractorPlaces = pgTable(
  'contractor_places',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    taxOfficeCode: text('tax_office_code')
      .notNull()
      .references(() => taxOffices.code),
    /** «Название», необязательно: «магазин, Жибек Жолу 100». */
    name: text('name').notNull().default(''),
    /** «С месяца»: первое число месяца. */
    fromMonth: date('from_month', { mode: 'string' }).notNull(),
    /** «По месяц» (закрыто): первое число месяца; пусто — действует. */
    toMonth: date('to_month', { mode: 'string' }),
    /** «Какие отчёты сдаются здесь»: коды видов. */
    reportTypes: text('report_types').array().notNull().default([]),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    unique('contractor_places_id_org_unique').on(t.id, t.orgId),
    // Для ссылки отчёта: место — того же контрагента той же организации (reports_place_fk).
    unique('contractor_places_id_cp_org_unique').on(t.id, t.contractorId, t.orgId),
    contractorRef('contractor_places_contractor_fk', t),
    index('contractor_places_contractor_idx').on(t.orgId, t.contractorId),
    check(
      'contractor_places_from_check',
      sql`${t.fromMonth} = date_trunc('month', ${t.fromMonth})::date`,
    ),
    check(
      'contractor_places_to_check',
      sql`${t.toMonth} is null or (${t.toMonth} = date_trunc('month', ${t.toMonth})::date and ${t.toMonth} >= ${t.fromMonth})`,
    ),
    check(
      'contractor_places_name_check',
      sql`char_length(${t.name}) <= ${sql.raw(String(PLACE_NAME_MAX))}`,
    ),
    orgIsolation('contractor_places_isolation', t.orgId),
    // Место заводят и меняют только от своего имени (как отметки месяца, 0196).
    pgPolicy('contractor_places_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.createdBy} = app.current_user_id()`,
    }),
    pgPolicy('contractor_places_update_guard', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`true`,
      withCheck: sql`${t.updatedBy} = app.current_user_id()`,
    }),
  ],
).enableRLS();
