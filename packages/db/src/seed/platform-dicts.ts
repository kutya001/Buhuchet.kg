import {
  BIK_KINDS,
  BIK_STATUSES,
  BIZ_SIZES,
  CALENDAR_NORM_KEYS,
  calendarEntryProblem,
  DECLARATION_FOR,
  calendarKindOf,
  LAST_DAY_OF_MONTH,
  PAYER_KINDS,
  PHONE_DIAL_CODE_PATTERN,
  PHONE_MASK_PATTERN,
  PICK_GROUPS,
  REPORT_ACTS,
  REPORT_KINDS,
  REPORT_PERIODS,
  type CalendarEntry,
} from '@buhuchet/domain';
import {
  and,
  desc,
  eq,
  getTableColumns,
  getTableName,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  sql,
} from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Db } from '../client';
import {
  authorities,
  banks,
  bikCodes,
  countryPhoneCodes,
  dueChangeReasons,
  duesRecalcs,
  ownershipForms,
  platformAuditLog,
  productionCalendar,
  productionCalendarYears,
  reportBases,
  reportTypeBases,
  reportTypeRegimes,
  reportTypes,
  singleTaxRates,
  taxBenefitDueRules,
  taxBenefitOffices,
  taxBenefitReportTypes,
  taskCategories,
  taxBenefits,
  taxOffices,
  taxRegimes,
} from '../schema';
import type { SeedOptions, SeedReport } from './platform';

/*
 * Справочники платформы для контрагентов и отчётов (задача #20): разделы refDB.json → свои таблицы.
 * Записи сопоставляются по постоянному коду. Без --update — только добавляются недостающие записи (и
 * связи новых записей); с --update изменившиеся записи обновляются (версия +1), связи записей
 * приводятся к refDB.json. Записи, которых нет в refDB.json, не удаляются: значение справочника только
 * отключают (ТЗ). Ссылки между разделами проверяются до записи: неизвестный код останавливает наполнение.
 */

/** Разделы refDB.json, которые лежат в своих таблицах и в `platform_reference` не копируются. */
export const TABLE_SECTIONS = [
  'reportTypes',
  'enRates',
  'holidays',
  'workingSaturdays',
  'calYears',
  'phoneCodes',
  'messageTemplates',
  'templateNotes',
  // Копии разделов, у которых таблицы уже были: ui_texts, permissions, role_templates.
  'localization',
  'permissions',
  'roleTemplates',
  // «Новости» Базы знаний — таблица news (задача 2.32).
  'news',
  // Видео платформы — таблица videos (прототип v79); видео прототипа не заливаются (docs/deviations.md п. О-53).
  'videos',
  // Подписки и «Витрина данных» (доработки 20.11.2026, прототип v151 и v155) — свои таблицы этапа 0
  // (subscription_plans, subscription_settings, dm_templates): виды, цены и реквизиты платформы и SQL
  // шаблонов организациям в общем справочнике не показываются.
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-86
  'subKinds',
  'subPrices',
  'dmTemplates',
  // «Акты и редакции» (прототип v181) — таблица law_acts (план разработки 01.12.2026, этап 0, П2).
  'lawActs',
  // «Среднемесячная зарплата по районам и городам» и ставка взноса ИП за себя (прототип v192) — таблицы
  // avg_wages и ip_self_rates (`seed/avg-wages.ts`).
  'avgWages',
  'ipSelfRates',
  // Готовые шаблоны сайта организации (доработки 20.12.2026, сайт П5) — таблица site_templates
  // (`seed/site-templates.ts`, миграция 0206).
  'siteTemplates',
] as const;

/** Справочники раздела `dictionaries`, которые лежат в своих таблицах. */
export const TABLE_DICTIONARIES = [
  'organs',
  'regimes',
  'bases',
  'ugns',
  'benefits',
  'forms',
  'reasons',
  'banks',
  'cats',
  // «БИК банков» — таблица bik_codes (аудит 06.12.2026, Н-73).
  'bik',
] as const;

// Служебные отметки прототипа «кто и когда создал и изменил» в базу не переносятся: история продукта —
// audit_log с первой правки в Админке.
const audit = {
  _cb: z.string().optional(),
  _ca: z.string().optional(),
  _ub: z.string().optional(),
  _ua: z.string().optional(),
};

const Codes = z.array(z.string().min(1));

/**
 * Ссылки на закон у записи справочника (прототип v181, поле `law`: акт, место, редакция, адрес, ведёт ли
 * ссылка на саму статью и куда откроется). Здесь — только проверка формы: в таблицу `law_links` их пишет
 * `seedLawLinks` (`seed/law-links.ts`, план 01.12.2026, этап 0, П3).
 */
export const LawLinkSchema = z
  .object({
    act: z.string().min(1),
    ref: z.string().min(1),
    ed: z.string().nullable(),
    // Только https, как `lawHttps` прототипа: адрес станет ссылкой на экране (ТЗ, блок 5, пункт 1).
    url: z
      .string()
      .regex(/^https:\/\/[^\s"'<>]+$/i)
      .nullable(),
    exact: z.boolean(),
    at: z.string().optional(),
  })
  .strict();
const LawLinks = z.array(LawLinkSchema).optional();

const GkedRuleSchema = z
  .object({
    in: Codes,
    ex: Codes,
    warn: Codes.optional(),
    ip: Codes.optional(),
    ipEx: Codes.optional(),
    itd: Codes.optional(),
    main: z.boolean().optional(),
    hint: z.boolean().optional(),
    note: z.string().optional(),
    verify: z.string().optional(),
    who: z.string().optional(),
    strict: z.string().optional(),
  })
  .strict();

// Схемы строгие: новое поле в refDB.json останавливает наполнение, пока для него нет столбца, —
// данные справочника не теряются молча.
const OrganSchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    note: z.string().default(''),
    contacts: z.array(z.object({ label: z.string(), value: z.string() }).strict()).default([]),
    hours: z.string().default(''),
    site: z.string().default(''),
    contactsNote: z.string().default(''),
    active: z.boolean(),
    ...audit,
  })
  .strict();

const RegimeSchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    full: z.string().min(1),
    type: z.enum(['Общий', 'Специальный']),
    frees: z.string().default(''),
    who: z.string().default(''),
    how: z.string().default(''),
    combines: z.string().default(''),
    acc: z.string().default(''),
    art: z.string().default(''),
    law: LawLinks,
    gked: GkedRuleSchema.optional(),
    active: z.boolean(),
    ...audit,
  })
  .strict();

const BaseSchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    desc: z.string().default(''),
    note: z.string().default(''),
    // «Какие виды отчётов включает» — по полю «Основание» вида (ТЗ): связь берётся из видов отчётов.
    types: Codes,
    active: z.boolean(),
    ...audit,
  })
  .strict();

const UgnsSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    short: z.string().min(1),
    code: z.union([z.literal(''), z.string().regex(/^\d{3}$/)]),
    city: z.string().default(''),
    verify: z.boolean().default(false),
    note: z.string().default(''),
    active: z.boolean(),
    ...audit,
  })
  .strict();

const DueOverrideSchema = z
  .object({
    day: z.union([z.literal('last'), z.number().int().min(1).max(LAST_DAY_OF_MONTH)]).optional(),
    after: z.number().int().min(0).max(12).optional(),
    ym: z.number().int().min(1).max(12).optional(),
    pay: z
      .object({
        day: z.union([z.literal('last'), z.number().int().min(1).max(LAST_DAY_OF_MONTH)]),
        after: z.number().int().min(0).max(12).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const BenefitSchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    kind: z.enum(['status']).optional(),
    gives: z.string().default(''),
    art: z.string().default(''),
    law: LawLinks,
    who: z.enum(PAYER_KINDS),
    cond: z.string().default(''),
    confirm: z.string().default(''),
    combines: z.string().default(''),
    term: z.string().default(''),
    // Без поля — срока нет, как пустое (прототип v213: у ЛЬГ-04 «до 01.01.2027» снято вместе с полем).
    until: z.union([z.literal(''), z.iso.date()]).default(''),
    verify: z.boolean().default(false),
    verifyNote: z.string().default(''),
    /** Подсказка юрлицу с наличной зарплатой (ЛЬГ-29, прототип v82). */
    cashHint: z.string().default(''),
    gked: GkedRuleSchema.optional(),
    gkedMain: z.boolean().default(false),
    tax: z.string().default(''),
    removes: Codes,
    adds: Codes,
    suggest: z
      .object({
        basis: z.string().min(1).optional(),
        ugns: Codes.optional(),
        preselect: z.boolean().optional(),
        notWith: Codes.optional(),
        warnForms: Codes.optional(),
        note: z.string().optional(),
      })
      .strict()
      .optional(),
    dueOverride: z.record(z.string(), DueOverrideSchema).optional(),
    active: z.boolean(),
    ...audit,
  })
  .strict();

const Month = z.number().int().min(1).max(12);

const ReportTypeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    short: z.string().min(1),
    code: z.string().default(''),
    index: z.string().default(''),
    respondents: z.string().default(''),
    organ: z.string().min(1),
    per: z.enum(REPORT_PERIODS),
    day: z.number().int().min(1),
    // −1 — месяц перед периодом, только «от начала периода» (доработки 20.12.2026, налоги, Д2; проверка — ниже).
    after: z.number().int().min(-1).max(12).optional(),
    ym: Month.optional(),
    from: z.literal('start').optional(),
    pay: z
      .object({ day: z.number().int().min(1).max(31), after: z.number().int().min(-1).max(12) })
      .extend({ ym: Month.optional() })
      .strict()
      .optional(),
    inst: z.array(z.tuple([Month, z.number().int().min(1).max(31)])).optional(),
    shift: z.boolean(),
    skipQ: z.array(z.number().int().min(1).max(4)).default([]),
    oneOff: z.boolean().default(false),
    /**
     * «Сдаётся по месту учёта» (доработки 11.12.2026, места учёта, П2; прототип v208 `byPlace`): 'yes' — по каждому
     * месту, 'opt' — по выбору в окне места.
     */
    byPlace: z.enum(['yes', 'opt']).optional(),
    /** «По сроку в днях» (доработки 19.12.2026, П6; прототип v211 `perDays`): патент и полис ИП. */
    perDays: z.boolean().default(false),
    evLabel: z.string().default(''),
    perAssign: z.boolean().default(false),
    act: z.enum(REPORT_ACTS),
    // Производные от «Что нужно сделать» (прототип ACTF): в базу не пишутся.
    sum: z.boolean(),
    payOnly: z.boolean(),
    pays: z.array(
      z.object({ n: z.string().min(1), to: z.string().min(1), kbk: z.string() }).strict(),
    ),
    kind: z.enum(REPORT_KINDS),
    who: z.enum(PAYER_KINDS),
    regimes: z.array(z.string().min(1)),
    regimesNot: z.array(z.string().min(1)).default([]),
    enRatesNot: Codes.default([]),
    basis: Codes,
    bizSize: z.array(z.enum(BIZ_SIZES)).default([]),
    group: z.enum(PICK_GROUPS),
    preselect: z.boolean(),
    choice: z.string().default(''),
    extra: z.string().default(''),
    rates: z.array(z.string()),
    rateAdd: z
      .array(
        z
          .object({
            k: z.string().min(1),
            name: z.string().min(1),
            short: z.string().optional(),
            rate: z.string().min(1),
            rateCashless: z.string().optional(),
            rateCash: z.string().optional(),
            art: z.string().optional(),
          })
          .strict(),
      )
      .default([]),
    desc: z.string().default(''),
    clientNote: z.string().default(''),
    art: z.string().default(''),
    law: LawLinks,
    note: z.string().default(''),
    source: z.string().default(''),
    verify: z.boolean(),
    verifyNote: z.string().default(''),
    gnsAt: z.union([z.literal(''), z.iso.date()]).default(''),
    gnsBy: z.string().default(''),
    gked: GkedRuleSchema.optional(),
    // Не используются прототипом: диапазон сумм для демо-данных и прежняя ставка по умолчанию.
    range: z.tuple([z.number(), z.number()]).optional(),
    rate: z.string().optional(),
    active: z.boolean(),
    ...audit,
  })
  .strict();

const FormSchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    full: z.string().default(''),
    short: z.string().default(''),
    end: z.enum(DECLARATION_FOR),
    note: z.string().default(''),
    active: z.boolean(),
    ...audit,
  })
  .strict();

/** Ставка периода или варианта «Ставок по датам». */
const EnRateValueFields = {
  rate: z.string().optional(),
  rateCashless: z.string().optional(),
  rateCash: z.string().optional(),
};

/** Период «Ставок по датам» (доработки 20.12.2026, налоги, Д1 п. 3; прототип v213 `periods`). */
const EnRatePeriodSchema = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    ...EnRateValueFields,
    vars: z.array(z.object({ n: z.string().min(1), ...EnRateValueFields }).strict()).optional(),
    art: z.string().optional(),
  })
  .strict()
  .refine((p) => !!(p.from || p.to), 'у периода нет ни «Действует с», ни «Действует по»');

const EnRateSchema = z
  .object({
    code: z.string().min(1),
    activity: z.string().min(1),
    rate: z.string().min(1),
    rateCashless: z.string().default(''),
    rateCash: z.string().default(''),
    cond: z.string().default(''),
    art: z.string().default(''),
    law: LawLinks,
    explain: z.string().default(''),
    gked: GkedRuleSchema.optional(),
    addTo: Codes.default([]),
    periods: z.array(EnRatePeriodSchema).default([]),
    active: z.boolean(),
    ...audit,
  })
  .strict();

const ReasonSchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    note: z.string().default(''),
    active: z.boolean(),
    ...audit,
  })
  .strict();

/** «Категории задач». */
const CategorySchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    note: z.string().optional(),
    active: z.boolean(),
    ...audit,
  })
  .strict();

/** «Банковские провайдеры»: «Тип» в refDB.json — словами. */
const BANK_KIND_OF = { Банк: 'bank', 'Электронный кошелёк': 'wallet' } as const;

const BankSchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    type: z.enum(['Банк', 'Электронный кошелёк']),
    byPhone: z.boolean().default(false),
    // «Код банка в БИК» (прототип v107; аудит 06.12.2026, Н-73): 3 цифры у банка, пусто — нет.
    bikCode: z
      .string()
      .regex(/^(\d{3})?$/)
      .optional(),
    note: z.string().default(''),
    active: z.boolean(),
    ...audit,
  })
  .strict();

/** «Коды стран телефонов»: `cc` — страна (код записи), `code` — телефонный код без «+». */
const PhoneCodeSchema = z
  .object({
    cc: z.string().min(1),
    flag: z.string().default(''),
    name: z.string().min(1),
    code: z.string().regex(PHONE_DIAL_CODE_PATTERN),
    mask: z.string().regex(PHONE_MASK_PATTERN),
    active: z.boolean().default(true),
    ...audit,
  })
  .strict();

/** «БИК банков» (прототип v107, `DICT.bik`; аудит 06.12.2026, Н-73). */
const BikSchema = z
  .object({
    bik: z.string().regex(/^\d{6}$/),
    swift: z.string().default(''),
    type: z.enum(BIK_KINDS),
    name: z.string().trim().min(1),
    addr: z.string().default(''),
    status: z.enum(BIK_STATUSES),
    succ: z
      .string()
      .regex(/^(\d{6})?$/)
      .default(''),
    bank: z.string().default(''),
    note: z.string().default(''),
    ...audit,
  })
  .strict();

const Dictionary = <T extends z.ZodType>(item: T) =>
  z.object({ title: z.string(), items: z.array(item) }).strict();

/** Раздел `platform_reference`, на коды которого ссылаются справочники (налоги и платежи). */
const CodedSection = z.array(z.object({ code: z.string() }));

const RefSections = z.object({
  dictionaries: z.object({
    organs: Dictionary(OrganSchema),
    regimes: Dictionary(RegimeSchema),
    bases: Dictionary(BaseSchema),
    ugns: Dictionary(UgnsSchema),
    benefits: Dictionary(BenefitSchema),
    forms: Dictionary(FormSchema),
    reasons: Dictionary(ReasonSchema),
    banks: Dictionary(BankSchema),
    cats: Dictionary(CategorySchema),
    bik: z.object({ title: z.string(), src: z.string().optional(), items: z.array(BikSchema) }),
  }),
  reportTypes: z.array(ReportTypeSchema),
  enRates: z.array(EnRateSchema),
  taxes: CodedSection,
  holidays: z.record(z.string(), z.string().min(1)),
  workingSaturdays: z.array(z.iso.date()),
  // Годы производственного календаря (доработки 23.12.2026, П2): приказ, отметки дней и норма времени.
  calYears: z.array(
    z.object({
      y: z.int(),
      no: z.string(),
      date: z.union([z.iso.date(), z.literal('')]),
      rep: z.string(),
      file: z.string(),
      note: z.string(),
      marks: z.record(
        z.iso.date(),
        z.strictObject({
          n: z.string().min(1),
          s: z.literal(1).optional(),
          h: z.literal(1).optional(),
          o: z.literal(1).optional(),
        }),
      ),
      norm: z.record(z.enum(CALENDAR_NORM_KEYS), z.array(z.number()).length(12)).nullable(),
      avg: z.strictObject({ h40: z.number(), h36: z.number(), h24: z.number() }).nullable(),
    }),
  ),
  phoneCodes: z.array(PhoneCodeSchema),
});
type RefSections = z.infer<typeof RefSections>;

export type PlatformDictsReport = Record<
  | 'authorities'
  | 'taxRegimes'
  | 'reportBases'
  | 'taxOffices'
  | 'reportTypes'
  | 'taxBenefits'
  | 'ownershipForms'
  | 'singleTaxRates'
  | 'dueChangeReasons'
  | 'banks'
  | 'bikCodes'
  | 'phoneCodes'
  | 'taskCategories'
  | 'productionCalendar'
  | 'productionCalendarYears',
  SeedReport
>;

const blankToNull = (value: string): string | null => (value === '' ? null : value);

/** Ссылка на код другого раздела: неизвестный код — ошибка наполнения с местом. */
function lookup(map: ReadonlyMap<string, string>, key: string, where: string): string {
  const code = map.get(key);
  if (code === undefined) throw new Error(`refDB.json: ${where} — «${key}» нет в справочнике`);
  return code;
}

function unique(values: string[], where: string): void {
  const seen = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) throw new Error(`refDB.json: ${where} — код «${v}» повторяется`);
    seen.add(v);
  }
}

/** Строки таблиц из разделов refDB.json; ссылки между разделами проверены. */
export function platformDictRows(refDB: unknown) {
  const ref: RefSections = RefSections.parse(refDB);
  const d = ref.dictionaries;
  unique(
    d.organs.items.map((x) => x.code),
    'organs',
  );
  unique(
    d.regimes.items.map((x) => x.code),
    'regimes',
  );
  unique(
    d.bases.items.map((x) => x.code),
    'bases',
  );
  unique(
    d.ugns.items.map((x) => x.id),
    'ugns',
  );
  unique(
    d.benefits.items.map((x) => x.code),
    'benefits',
  );
  unique(
    ref.reportTypes.map((x) => x.id),
    'reportTypes',
  );
  unique(
    d.forms.items.map((x) => x.code),
    'forms',
  );
  unique(
    ref.enRates.map((x) => x.code),
    'enRates',
  );
  unique(
    d.reasons.items.map((x) => x.code),
    'reasons',
  );
  unique(
    d.banks.items.map((x) => x.code),
    'banks',
  );
  unique(
    d.cats.items.map((x) => x.code),
    'cats',
  );
  unique(
    d.bik.items.map((x) => x.bik),
    'bik',
  );
  unique(
    d.banks.items.flatMap((x) => (x.bikCode ? [x.bikCode] : [])),
    'banks.bikCode',
  );

  const authorityByName = new Map(d.organs.items.map((o) => [o.name, o.code]));
  const regimeByName = new Map(d.regimes.items.map((r) => [r.name, r.code]));
  const baseCodes = new Map(d.bases.items.map((b) => [b.code, b.code]));
  const officeIds = new Map(d.ugns.items.map((u) => [u.id, u.id]));
  const typeCodes = new Map(ref.reportTypes.map((t) => [t.id, t.id]));
  const benefitCodes = new Map(d.benefits.items.map((b) => [b.code, b.code]));
  const codesIn = (items: { code: string }[]) => new Map(items.map((x) => [x.code, x.code]));
  const enRateCodes = codesIn(ref.enRates);
  const formCodes = codesIn(d.forms.items);
  const taxCodes = codesIn(ref.taxes);

  const authorityRows = d.organs.items.map((o, i) => ({
    code: o.code,
    name: o.name,
    description: o.note,
    contacts: o.contacts,
    hours: o.hours,
    site: o.site,
    contactsNote: o.contactsNote,
    active: o.active,
    sortOrder: i + 1,
  }));

  const regimeRows = d.regimes.items.map((r, i) => ({
    code: r.code,
    name: r.name,
    fullName: r.full,
    kind: r.type === 'Общий' ? ('general' as const) : ('special' as const),
    frees: r.frees,
    who: r.who,
    how: r.how,
    combines: r.combines,
    accountantNote: r.acc,
    article: r.art,
    gked: r.gked ?? null,
    active: r.active,
    sortOrder: i + 1,
  }));

  const baseRows = d.bases.items.map((b, i) => ({
    code: b.code,
    name: b.name,
    description: b.desc,
    note: b.note,
    active: b.active,
    sortOrder: i + 1,
  }));
  for (const b of d.bases.items)
    for (const t of b.types) lookup(typeCodes, t, `bases.${b.code}.types`);

  const officeRows = d.ugns.items.map((u, i) => ({
    code: u.id,
    name: u.name,
    shortName: u.short,
    gnsCode: blankToNull(u.code),
    region: u.city,
    verify: u.verify,
    note: u.note,
    active: u.active,
    sortOrder: i + 1,
  }));

  for (const t of ref.reportTypes) {
    // Месяц −1 — срок до начала периода: только у правила «от начала периода» (проверка `report_types_rule_check`).
    if ((t.after === -1 || t.pay?.after === -1) && t.from !== 'start')
      throw new Error(
        `refDB.json: reportTypes.${t.id} — месяц −1 только у срока «от начала периода»`,
      );
  }
  const typeRows = ref.reportTypes.map((t, i) => ({
    code: t.id,
    name: t.name,
    shortName: t.short,
    formCode: t.code,
    statIndex: t.index,
    respondents: t.respondents,
    authorityCode: lookup(authorityByName, t.organ, `reportTypes.${t.id}.organ`),
    period: t.per,
    dueDay: t.day,
    dueAfter: t.after ?? null,
    dueMonth: t.ym ?? null,
    dueFrom: t.from ?? ('end' as const),
    payDay: t.pay?.day ?? null,
    payAfter: t.pay?.after ?? null,
    payMonth: t.pay?.ym ?? null,
    paySchedule: t.inst ?? null,
    shiftToWorkday: t.shift,
    skipQuarters: t.skipQ,
    oneOff: t.oneOff,
    eventLabel: t.evLabel,
    periodPerAssignment: t.perAssign,
    byPlace: t.byPlace ?? '',
    perDays: t.perDays,
    act: t.act,
    payments: t.pays.map((p) => ({
      name: p.n,
      authority: lookup(authorityByName, p.to, `reportTypes.${t.id}.pays`),
      kbk: p.kbk,
    })),
    kind: t.kind,
    payer: t.who,
    rates: t.rates,
    rateAdditions: t.rateAdd,
    notForEnRates: t.enRatesNot.map((c) =>
      lookup(enRateCodes, c, `reportTypes.${t.id}.enRatesNot`),
    ),
    bizSizes: t.bizSize,
    pickGroup: t.group,
    preselect: t.preselect,
    choiceNote: t.choice,
    pickHint: t.extra,
    description: t.desc,
    clientNote: t.clientNote,
    article: t.art,
    note: t.note,
    source: t.source,
    verify: t.verify,
    verifyNote: t.verifyNote,
    gnsCheckedAt: blankToNull(t.gnsAt),
    gnsCheckedBy: t.gnsBy,
    gked: t.gked ?? null,
    active: t.active,
    sortOrder: i + 1,
  }));
  const typeRegimeRows = ref.reportTypes.flatMap((t) => [
    ...t.regimes.map((r) => ({
      reportTypeCode: t.id,
      regimeCode: lookup(regimeByName, r, `reportTypes.${t.id}.regimes`),
      relation: 'applies' as const,
    })),
    ...t.regimesNot.map((r) => ({
      reportTypeCode: t.id,
      regimeCode: lookup(regimeByName, r, `reportTypes.${t.id}.regimesNot`),
      relation: 'excludes' as const,
    })),
  ]);
  unique(
    typeRegimeRows.map((r) => `${r.reportTypeCode}/${r.regimeCode}`),
    'reportTypes.regimes',
  );
  const typeBaseRows = ref.reportTypes.flatMap((t) =>
    t.basis.map((b) => ({
      reportTypeCode: t.id,
      baseCode: lookup(baseCodes, b, `reportTypes.${t.id}.basis`),
    })),
  );

  const benefitRows = d.benefits.items.map((b, i) => {
    const { ugns: _offices, ...suggest } = b.suggest ?? {};
    if (suggest.basis) lookup(baseCodes, suggest.basis, `benefits.${b.code}.suggest.basis`);
    for (const c of suggest.notWith ?? []) lookup(benefitCodes, c, `benefits.${b.code}.notWith`);
    for (const c of suggest.warnForms ?? []) lookup(formCodes, c, `benefits.${b.code}.warnForms`);
    if (b.tax) lookup(taxCodes, b.tax, `benefits.${b.code}.tax`);
    return {
      code: b.code,
      name: b.name,
      kind: b.kind ?? ('benefit' as const),
      gives: b.gives,
      article: b.art,
      payer: b.who,
      conditions: b.cond,
      confirmation: b.confirm,
      combines: b.combines,
      term: b.term,
      validUntil: blankToNull(b.until),
      verify: b.verify,
      verifyNote: b.verifyNote,
      cashHint: b.cashHint,
      gked: b.gked ?? null,
      gkedMainOnly: b.gkedMain,
      taxCode: b.tax,
      suggest: b.suggest ? suggest : null,
      active: b.active,
      sortOrder: i + 1,
    };
  });
  const benefitTypeRows = d.benefits.items.flatMap((b) => [
    ...b.adds.map((t) => ({
      benefitCode: b.code,
      reportTypeCode: lookup(typeCodes, t, `benefits.${b.code}.adds`),
      effect: 'adds' as const,
    })),
    ...b.removes.map((t) => ({
      benefitCode: b.code,
      reportTypeCode: lookup(typeCodes, t, `benefits.${b.code}.removes`),
      effect: 'removes' as const,
    })),
  ]);
  unique(
    benefitTypeRows.map((r) => `${r.benefitCode}/${r.reportTypeCode}`),
    'benefits.adds/removes',
  );
  const benefitOfficeRows = d.benefits.items.flatMap((b) =>
    (b.suggest?.ugns ?? []).map((u) => ({
      benefitCode: b.code,
      taxOfficeCode: lookup(officeIds, u, `benefits.${b.code}.suggest.ugns`),
    })),
  );
  const dayOf = (v: number | 'last' | undefined) =>
    v === undefined ? null : v === 'last' ? LAST_DAY_OF_MONTH : v;
  const benefitDueRows = d.benefits.items.flatMap((b) =>
    Object.entries(b.dueOverride ?? {}).map(([type, o]) => ({
      benefitCode: b.code,
      reportTypeCode: lookup(typeCodes, type, `benefits.${b.code}.dueOverride`),
      dueDay: dayOf(o.day),
      dueAfter: o.after ?? null,
      dueMonth: o.ym ?? null,
      payDay: dayOf(o.pay?.day),
      payAfter: o.pay?.after ?? null,
    })),
  );

  const formRows = d.forms.items.map((f, i) => ({
    code: f.code,
    name: f.name,
    fullName: f.full,
    shortName: f.short,
    declarationFor: f.end,
    note: f.note,
    active: f.active,
    sortOrder: i + 1,
  }));

  const enRateRows = ref.enRates.map((r, i) => {
    for (const c of r.addTo) {
      if (c === r.code)
        throw new Error(`refDB.json: enRates.${r.code}.addTo — ставка у самой себя`);
      lookup(enRateCodes, c, `enRates.${r.code}.addTo`);
    }
    return {
      code: r.code,
      activity: r.activity,
      rate: r.rate,
      rateCashless: r.rateCashless,
      rateCash: r.rateCash,
      conditions: r.cond,
      article: r.art,
      explanation: r.explain,
      gked: r.gked ?? null,
      addsTo: r.addTo,
      periods: r.periods,
      active: r.active,
      sortOrder: i + 1,
    };
  });

  const reasonRows = d.reasons.items.map((r, i) => ({
    code: r.code,
    name: r.name,
    note: r.note,
    active: r.active,
    sortOrder: i + 1,
  }));

  const bankRows = d.banks.items.map((b, i) => ({
    code: b.code,
    name: b.name,
    kind: BANK_KIND_OF[b.type],
    byPhone: b.byPhone,
    note: b.note,
    bikCode: b.bikCode ? b.bikCode : null,
    active: b.active,
    sortOrder: i + 1,
  }));

  const bankCodes = codesIn(d.banks.items);
  const bikCodeRows = d.bik.items.map((x) => ({
    bik: x.bik,
    swift: x.swift,
    kind: x.type,
    name: x.name,
    address: x.addr,
    status: x.status,
    successor: blankToNull(x.succ),
    bankCode: x.bank ? lookup(bankCodes, x.bank, `bik ${x.bik}`) : null,
    note: x.note,
  }));

  unique(
    ref.phoneCodes.map((x) => x.cc),
    'phoneCodes',
  );
  const phoneCodeRows = ref.phoneCodes.map((p, i) => ({
    code: p.cc,
    name: p.name,
    flag: p.flag,
    dialCode: p.code,
    mask: p.mask,
    active: p.active,
    sortOrder: i + 1,
  }));

  const categoryRows = d.cats.items.map((c, i) => ({
    code: c.code,
    name: c.name,
    note: c.note ?? '',
    active: c.active,
    sortOrder: i + 1,
  }));

  const workingSaturdays = new Set(ref.workingSaturdays);
  const calendarRows: CalendarEntry[] = [
    ...Object.entries(ref.holidays).map(([day, name]) => ({
      day,
      kind: calendarKindOf(name, false),
      name,
    })),
    ...ref.workingSaturdays.map((day) => ({ day, kind: calendarKindOf('', true), name: '' })),
  ];
  for (const e of calendarRows) {
    const problem = calendarEntryProblem(e);
    if (problem) throw new Error(`refDB.json: производственный календарь — ${problem}`);
    if (e.kind !== 'workday' && workingSaturdays.has(e.day))
      throw new Error(`refDB.json: ${e.day} — и праздник, и рабочая суббота`);
  }

  const yearRows = ref.calYears.map((y) => {
    const alien = Object.keys(y.marks).find((d) => Number(d.slice(0, 4)) !== y.y);
    if (alien) throw new Error(`refDB.json: отметка ${alien} — не ${y.y} года`);
    return {
      year: y.y,
      orderNo: y.no,
      orderDate: y.date || null,
      replaces: y.rep,
      fileName: y.file,
      note: y.note,
      marks: y.marks,
      norm: y.norm,
      averages: y.avg,
      loaded: true,
    };
  });

  return {
    authorities: authorityRows,
    taxRegimes: regimeRows,
    reportBases: baseRows,
    taxOffices: officeRows,
    reportTypes: typeRows,
    reportTypeRegimes: typeRegimeRows,
    reportTypeBases: typeBaseRows,
    taxBenefits: benefitRows,
    taxBenefitReportTypes: benefitTypeRows,
    taxBenefitOffices: benefitOfficeRows,
    taxBenefitDueRules: benefitDueRows,
    ownershipForms: formRows,
    singleTaxRates: enRateRows,
    dueChangeReasons: reasonRows,
    banks: bankRows,
    bikCodes: bikCodeRows,
    phoneCodes: phoneCodeRows,
    taskCategories: categoryRows,
    productionCalendar: calendarRows,
    productionCalendarYears: yearRows,
  };
}

const SERVICE_COLUMNS = new Set([
  'created_at',
  'created_by',
  'updated_by',
  'updated_at',
  'version',
]);

/**
 * Записи справочника по ключу: новые добавляются; с `update` изменившиеся обновляются (версия +1,
 * время правки), одинаковые и поправленные в Админке (`updated_by` задан) не трогаются. Возвращает
 * счёт и ключи записей, связи которых ведёт наполнение: без `update` — добавленных, с `update` — всех
 * из refDB.json, кроме поправленных в Админке.
 */
async function upsertDict(
  db: Db,
  table: PgTable,
  key: PgColumn,
  rows: readonly object[],
  update: boolean,
): Promise<{ report: SeedReport; seeded: string[]; changed: string[] }> {
  if (!rows.length)
    return { report: { inserted: 0, updated: 0, unchanged: 0 }, seeded: [], changed: [] };
  const all = Object.values(getTableColumns(table));
  const columns = all.filter((c) => c.name !== key.name && !SERVICE_COLUMNS.has(c.name));
  const own = (name: string) => sql.raw(`"${getTableName(table)}"."${name}"`);
  const excluded = (c: PgColumn) => sql.raw(`excluded."${c.name}"`);
  const hasVersion = all.some((c) => c.name === 'version');
  const insert = db.insert(table).values(rows as Record<string, unknown>[]);
  const result = update
    ? await insert
        .onConflictDoUpdate({
          target: key,
          set: {
            ...Object.fromEntries(
              Object.entries(getTableColumns(table))
                .filter(([, c]) => columns.includes(c))
                .map(([name, c]) => [name, excluded(c)]),
            ),
            updatedAt: sql`now()`,
            ...(hasVersion ? { version: sql`${own('version')} + 1` } : {}),
          },
          setWhere: sql`${own('updated_by')} is null and (${sql.join(
            columns.map((c) => own(c.name)),
            sql`, `,
          )}) is distinct from (${sql.join(columns.map(excluded), sql`, `)})`,
        })
        .returning({ key, inserted: sql<boolean>`(xmax = 0)` })
    : await insert.onConflictDoNothing().returning({ key, inserted: sql<boolean>`true` });
  const inserted = result.filter((r) => r.inserted).map((r) => String(r.key));
  // Записи, которые были и изменились (не новые): по ним наполнение ставит пересчёт сроков.
  const changed = result.filter((r) => !r.inserted).map((r) => String(r.key));
  const report = {
    inserted: inserted.length,
    updated: result.length - inserted.length,
    unchanged: rows.length - result.length,
  };
  if (!update) return { report, seeded: inserted, changed };
  const edited = new Set(
    (
      await db
        .select({ key })
        .from(table)
        .where(isNotNull(own('updated_by')))
    ).map((r) => String(r.key)),
  );
  const keyName = Object.entries(getTableColumns(table)).find(([, c]) => c === key)![0];
  const seeded = (rows as Record<string, unknown>[])
    .map((r) => String(r[keyName]))
    .filter((k) => !edited.has(k));
  return { report, seeded, changed };
}

/**
 * Связи записей (виды отчётов → режимы, основания; льготы → виды, УГНС, сроки) у записей `scope`:
 * становятся как в refDB.json (прежние удаляются, недостающие добавляются). `frozen` — связи с
 * записями второй стороны, которые поправлены в Админке (виды отчётов основания правятся и из окна
 * основания): их наполнение не трогает.
 */
async function syncLinks(
  db: Db,
  table: PgTable,
  owner: PgColumn,
  rows: readonly object[],
  scope: string[],
  frozen?: { column: PgColumn; keys: readonly string[] },
): Promise<void> {
  if (!scope.length) return;
  const columns = Object.entries(getTableColumns(table));
  const keyOf = (column: PgColumn) => columns.find(([, c]) => c === column)![0];
  const ownerKey = keyOf(owner);
  const frozenKey = frozen ? keyOf(frozen.column) : '';
  const isFrozen = (r: Record<string, unknown>) =>
    !!frozen && frozen.keys.includes(String(r[frozenKey]));
  const wanted = (rows as Record<string, unknown>[]).filter(
    (r) => scope.includes(String(r[ownerKey])) && !isFrozen(r),
  );
  await db
    .delete(table)
    .where(
      frozen?.keys.length
        ? and(inArray(owner, scope), notInArray(frozen.column, [...frozen.keys]))
        : inArray(owner, scope),
    );
  if (wanted.length) await db.insert(table).values(wanted).onConflictDoNothing();
}

/** Записи, поправленные в Админке (`updated_by` задан): их связи наполнение не трогает. */
async function editedKeys(db: Db, key: PgColumn, updatedBy: PgColumn): Promise<string[]> {
  return (await db.select({ key }).from(key.table).where(isNotNull(updatedBy))).map((r) =>
    String(r.key),
  );
}

/**
 * Значения справочника `dict`, удалённые в Админке (последняя запись истории значения — «delete»,
 * задача 2.36): наполнение их не возвращает, иначе удалённое появлялось бы снова после каждого
 * `db:seed`. Значение, которое потом добавили заново, удалённым не считается.
 */
async function deletedKeys(db: Db, dict: string): Promise<ReadonlySet<string>> {
  const prefix = `${dict}:`;
  const rows = await db
    .selectDistinctOn([platformAuditLog.entityId], {
      id: platformAuditLog.entityId,
      action: platformAuditLog.action,
    })
    .from(platformAuditLog)
    .where(
      and(
        eq(platformAuditLog.entity, 'platform_dict'),
        sql`starts_with(${platformAuditLog.entityId}, ${prefix})`,
      ),
    )
    .orderBy(platformAuditLog.entityId, desc(platformAuditLog.at), desc(platformAuditLog.id));
  return new Set(rows.filter((r) => r.action === 'delete').map((r) => r.id.slice(prefix.length)));
}

/** Строки без удалённых в Админке значений (`key` — поле строки с кодом). */
const kept = <T extends object>(
  rows: readonly T[],
  deleted: ReadonlySet<string>,
  key: keyof T,
): T[] => rows.filter((r) => !deleted.has(String(r[key])));

/**
 * Чьи даты календаря ведёт Админка (доработки 23.12.2026, П2): годы, загруженные или поправленные там, и
 * дни из «Изменить день календаря». Наполнение их не возвращает и не убирает: «Обычный день» вместо
 * праздника — это удалённая запись, а не пропуск.
 */
async function adminCalendarDates(db: Db): Promise<(day: string) => boolean> {
  const years = new Set(
    await editedKeys(db, productionCalendarYears.year, productionCalendarYears.updatedBy),
  );
  const edited = await db
    .selectDistinct({ id: platformAuditLog.entityId })
    .from(platformAuditLog)
    .where(
      and(
        eq(platformAuditLog.entity, 'platform_dict'),
        sql`${platformAuditLog.entityId} ~ '^calendar:[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
      ),
    );
  const days = new Set(edited.map((r) => r.id.slice('calendar:'.length)));
  return (day) => days.has(day) || (day.length > 5 && years.has(day.slice(0, 4)));
}

/** Справочники для контрагентов и отчётов из refDB.json → свои таблицы. */
export async function seedPlatformDicts(
  db: Db,
  refDB: unknown,
  options: SeedOptions,
): Promise<PlatformDictsReport> {
  const all = platformDictRows(refDB);
  const { update } = options;
  // Удалённые в Админке значения и связи с ними не возвращаются (справочники механизма 2.36).
  const [organs, regimes, bases, ugns, forms, reasons, bankKeys, days, benefits, types] =
    await Promise.all(
      [
        'organs',
        'regimes',
        'bases',
        'ugns',
        'forms',
        'reasons',
        'banks',
        'calendar',
        'benefits',
        'types',
      ].map((d) => deletedKeys(db, d)),
    );
  const byAdmin = await adminCalendarDates(db);
  const rows = {
    ...all,
    authorities: kept(all.authorities, organs!, 'code'),
    taxRegimes: kept(all.taxRegimes, regimes!, 'code'),
    reportBases: kept(all.reportBases, bases!, 'code'),
    taxOffices: kept(all.taxOffices, ugns!, 'code'),
    ownershipForms: kept(all.ownershipForms, forms!, 'code'),
    dueChangeReasons: kept(all.dueChangeReasons, reasons!, 'code'),
    banks: kept(all.banks, bankKeys!, 'code'),
    productionCalendar: kept(all.productionCalendar, days!, 'day').filter((r) => !byAdmin(r.day)),
    reportTypes: kept(all.reportTypes, types!, 'code'),
    reportTypeRegimes: kept(
      kept(all.reportTypeRegimes, regimes!, 'regimeCode'),
      types!,
      'reportTypeCode',
    ),
    reportTypeBases: kept(kept(all.reportTypeBases, bases!, 'baseCode'), types!, 'reportTypeCode'),
    taxBenefits: kept(all.taxBenefits, benefits!, 'code'),
    taxBenefitReportTypes: kept(
      kept(all.taxBenefitReportTypes, benefits!, 'benefitCode'),
      types!,
      'reportTypeCode',
    ),
    taxBenefitOffices: kept(
      kept(all.taxBenefitOffices, ugns!, 'taxOfficeCode'),
      benefits!,
      'benefitCode',
    ),
    taxBenefitDueRules: kept(
      kept(all.taxBenefitDueRules, benefits!, 'benefitCode'),
      types!,
      'reportTypeCode',
    ),
  };
  const authority = await upsertDict(db, authorities, authorities.code, rows.authorities, update);
  const regime = await upsertDict(db, taxRegimes, taxRegimes.code, rows.taxRegimes, update);
  const base = await upsertDict(db, reportBases, reportBases.code, rows.reportBases, update);
  const office = await upsertDict(db, taxOffices, taxOffices.code, rows.taxOffices, update);
  const type = await upsertDict(db, reportTypes, reportTypes.code, rows.reportTypes, update);
  await syncLinks(
    db,
    reportTypeRegimes,
    reportTypeRegimes.reportTypeCode,
    rows.reportTypeRegimes,
    type.seeded,
  );
  // Виды отчётов основания правятся и из окна основания (задача 2.36): у поправленного основания связи
  // остаются как в Админке.
  await syncLinks(
    db,
    reportTypeBases,
    reportTypeBases.reportTypeCode,
    rows.reportTypeBases,
    type.seeded,
    {
      column: reportTypeBases.baseCode,
      keys: await editedKeys(db, reportBases.code, reportBases.updatedBy),
    },
  );
  const benefit = await upsertDict(db, taxBenefits, taxBenefits.code, rows.taxBenefits, update);
  await syncLinks(
    db,
    taxBenefitReportTypes,
    taxBenefitReportTypes.benefitCode,
    rows.taxBenefitReportTypes,
    benefit.seeded,
  );
  await syncLinks(
    db,
    taxBenefitOffices,
    taxBenefitOffices.benefitCode,
    rows.taxBenefitOffices,
    benefit.seeded,
  );
  await syncLinks(
    db,
    taxBenefitDueRules,
    taxBenefitDueRules.benefitCode,
    rows.taxBenefitDueRules,
    benefit.seeded,
  );
  const form = await upsertDict(
    db,
    ownershipForms,
    ownershipForms.code,
    rows.ownershipForms,
    update,
  );
  const enRate = await upsertDict(
    db,
    singleTaxRates,
    singleTaxRates.code,
    rows.singleTaxRates,
    update,
  );
  const reason = await upsertDict(
    db,
    dueChangeReasons,
    dueChangeReasons.code,
    rows.dueChangeReasons,
    update,
  );
  const bank = await upsertDict(db, banks, banks.code, rows.banks, update);
  // После банков: ссылка «Банк» у БИК — на провайдера.
  const bik = await upsertDict(db, bikCodes, bikCodes.bik, rows.bikCodes, update);
  const phone = await upsertDict(
    db,
    countryPhoneCodes,
    countryPhoneCodes.code,
    rows.phoneCodes,
    update,
  );
  const category = await upsertDict(
    db,
    taskCategories,
    taskCategories.code,
    rows.taskCategories,
    update,
  );
  // Был ли календарь до загрузки: первая загрузка в пустую базу пересчёт сроков не ставит — отчётов ещё нет.
  const [calendarBefore] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(productionCalendar);
  const calendar = await upsertDict(
    db,
    productionCalendar,
    productionCalendar.day,
    rows.productionCalendar,
    update,
  );
  const calendarYears = await upsertDict(
    db,
    productionCalendarYears,
    productionCalendarYears.year,
    rows.productionCalendarYears,
    update,
  );
  if (update) {
    // Календарь сопоставляется по дате: перенесённая в refDB.json дата (например, предварительная дата
    // айта) не должна остаться праздником. Удаляются только дни из наполнения — не заведённые и не
    // поправленные в Админке.
    const extra = and(
      isNull(productionCalendar.createdBy),
      isNull(productionCalendar.updatedBy),
      notInArray(
        productionCalendar.day,
        all.productionCalendar.map((r) => r.day),
      ),
    );
    const stale = (
      await db.select({ day: productionCalendar.day }).from(productionCalendar).where(extra)
    ).filter((r) => !byAdmin(r.day));
    if (stale.length)
      await db.delete(productionCalendar).where(
        inArray(
          productionCalendar.day,
          stale.map((r) => r.day),
        ),
      );
    calendar.report.removed = stale.length;
    // Загрузка поменяла календарь или правило срока вида — сроки несданных отчётов пересчитываются, как после
    // такой же правки в Админке (очередь `dues_recalcs`, задача `platform-dicts.dues-recalc`; ручные сроки и
    // сданные отчёты не меняются). Прототип v213 — `dueFix` после переноса данных (доработки 20.12.2026,
    // налоги, Д0 п. 1 и Д2 п. 5). Повтор без изменений ничего не ставит. Пересчёт по календарю только переносит
    // хранимый срок по закону, поэтому изменившиеся виды ставятся и тогда, когда изменился календарь.
    const calendarChanged =
      (calendarBefore?.n ?? 0) > 0 &&
      calendar.report.inserted + calendar.report.updated + (calendar.report.removed ?? 0) > 0;
    const recalcs = [
      ...(type.changed.length
        ? [{ kind: 'types' as const, codes: type.changed.sort(), createdBy: null }]
        : []),
      ...(calendarChanged ? [{ kind: 'calendar' as const, createdBy: null }] : []),
    ];
    if (recalcs.length) await db.insert(duesRecalcs).values(recalcs);
  }
  return {
    authorities: authority.report,
    taxRegimes: regime.report,
    reportBases: base.report,
    taxOffices: office.report,
    reportTypes: type.report,
    taxBenefits: benefit.report,
    ownershipForms: form.report,
    singleTaxRates: enRate.report,
    dueChangeReasons: reason.report,
    banks: bank.report,
    bikCodes: bik.report,
    phoneCodes: phone.report,
    taskCategories: category.report,
    productionCalendar: calendar.report,
    productionCalendarYears: calendarYears.report,
  };
}
