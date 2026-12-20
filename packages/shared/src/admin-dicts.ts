import {
  ADMIN_TAX_LISTS,
  BY_PLACE_VALUES,
  ADMIN_VALUE_DICTS,
  BANK_KINDS,
  BENEFIT_KINDS,
  BIZ_SIZES,
  CALENDAR_ADD_TYPES,
  CALENDAR_DAY_KINDS,
  DECLARATION_FOR,
  DICT_NAME_MAX,
  DICT_NOTE_MAX,
  DICT_REQUEST_ANSWER_MAX,
  DICT_REQUEST_ANSWERS,
  DICT_REQUEST_DICTS,
  DICT_REQUEST_STATUSES,
  DUE_FROM,
  GKED_CODE_PATTERN,
  GKED_GROUP_ACTS,
  GKED_GROUP_ASK_MAX,
  GKED_GROUP_ID_PATTERN,
  GKED_LEVEL_ORDER,
  GKED_NAME_MAX,
  isIsoDate,
  LAST_DAY_OF_MONTH,
  ORGAN_CONTACTS_MAX,
  PHONE_DIAL_CODE_PATTERN,
  PAYER_KINDS,
  PHONE_MASK_PATTERN,
  REPORT_ACTS,
  REPORT_KINDS,
  REPORT_PERIODS,
  organSiteUrl,
  parsePaySchedule,
  PAY_SCHEDULE_MAX,
  PICK_GROUPS,
  REGIME_KINDS,
  REPORT_DUE_AFTER_MAX,
  REPORT_PAYMENTS_MAX,
  reportDueAfterMin,
  reportTypeProblems,
  UGNS_CODE_PATTERN,
  BANK_BIK_CODE_PATTERN,
  type UiTextKey,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordAudit, RecordVersion, Uuid } from './common';
import { listPageSchema } from './list';
import { EnRatePeriod, GkedRule } from './platform-dicts';

/*
 * Админка → «Справочники платформы» (задача 2.36; прототип admin/platform-dicts*.js): значения
 * справочников с «№», «Используется» и «Статусом», окна правки, «История изменений» и «Запросы»
 * организаций с ответом.
 */

const message = (key: UiTextKey) => ({ message: key });

export const AdminValueDictParam = z.object({ dict: z.enum(ADMIN_VALUE_DICTS) });

export const AdminDictCodeParam = AdminValueDictParam.extend({ code: z.string().min(1).max(80) });

const Contact = z.object({ label: z.string(), value: z.string() });

/**
 * «Тип»: у банковского провайдера — банк или кошелёк, у режима — общий или специальный, у льготы —
 * льгота или статус, у вида отчёта — сквозной, режимный или внутренний.
 */
const Kind = z.enum([...BANK_KINDS, ...REGIME_KINDS, ...BENEFIT_KINDS, ...REPORT_KINDS]);

/** «Что уплачивается» у вида отчёта: платёж, получатель (код органа) и код платежа. */
const ReportPayment = z.object({ name: z.string(), authority: z.string(), kbk: z.string() });

const dueDay = z.number().int().min(1).max(LAST_DAY_OF_MONTH).nullable();
const dueAfter = z.number().int().min(0).max(12).nullable();

/**
 * Строка «Меняет сроки» статуса: свой срок сдачи и (или) уплаты вида отчёта; пусто — как у вида, день
 * 31 — последний день месяца.
 */
export const BenefitDueRule = z.object({
  reportType: z.string().min(1).max(80),
  dueDay,
  dueAfter,
  dueMonth: z.number().int().min(1).max(12).nullable(),
  payDay: dueDay,
  payAfter: dueAfter,
});
export type BenefitDueRule = z.infer<typeof BenefitDueRule>;

/** Поля значения сверх кода и названия — у каждого справочника свои (`ADMIN_DICT_META.fields`). */
export const AdminDictData = z.object({
  fullName: z.string().optional(),
  shortName: z.string().optional(),
  declarationFor: z.enum(DECLARATION_FOR).optional(),
  note: z.string().optional(),
  description: z.string().optional(),
  contacts: z.array(Contact).optional(),
  hours: z.string().optional(),
  site: z.string().optional(),
  contactsNote: z.string().optional(),
  /** Код ГНС управления; null — не сверен. */
  gnsCode: z.string().nullable().optional(),
  region: z.string().optional(),
  /** У банковского провайдера и режима — «Тип»; у провайдера — «Переводы по номеру телефона». */
  kind: Kind.optional(),
  /** У банка — «Код банка в БИК» (3 цифры); null — нет. */
  bikCode: z.string().nullable().optional(),
  byPhone: z.boolean().optional(),
  /** У режима: «Освобождает от», «Кто применяет», «Как переходят», «Совмещается с». */
  frees: z.string().optional(),
  who: z.string().optional(),
  how: z.string().optional(),
  combines: z.string().optional(),
  accountantNote: z.string().optional(),
  article: z.string().optional(),
  /** У основания: коды видов отчётов, в порядке каталога. */
  types: z.array(z.string()).optional(),
  /** У кода страны: флаг, телефонный код без «+» и маска номера. */
  flag: z.string().optional(),
  dialCode: z.string().optional(),
  mask: z.string().optional(),
  /**
   * У льготы: «Что даёт», «Кто может применять», «Условия», «Как подтверждается», «Срок действия»,
   * «Действует до» (null — без даты), «Сверить» и «Что сверить».
   */
  gives: z.string().optional(),
  payer: z.enum(PAYER_KINDS).optional(),
  conditions: z.string().optional(),
  confirmation: z.string().optional(),
  term: z.string().optional(),
  validUntil: IsoDate.nullable().optional(),
  verify: z.boolean().optional(),
  verifyNote: z.string().optional(),
  /** У льготы: «Подсказка юрлицу при наличной зарплате» (ЛЬГ-29, прототип v82 `bn-cash`). */
  cashHint: z.string().optional(),
  /** У льготы: виды отчётов, которые статус делает ненужными и добавляет, — в порядке каталога. */
  removes: z.array(z.string()).optional(),
  adds: z.array(z.string()).optional(),
  /** У льготы: «Меняет сроки» — в порядке каталога видов. */
  dueRules: z.array(BenefitDueRule).optional(),
  /** У льготы: «Ставится по УГНС» — постоянные ключи управлений. */
  offices: z.array(z.string()).optional(),
  /**
   * У вида отчёта (прототип typeEditDlg): код формы, орган, периодичность и правило срока сдачи,
   * свой срок оплаты (пусто — как срок сдачи) и график оплаты ([месяц, число]), «Что нужно сделать»
   * и «Что уплачивается», ставки и поля «Подбора отчётов». «Применимые режимы», «Не для режимов» и
   * «Основания» — коды в порядке справочника.
   */
  formCode: z.string().optional(),
  statIndex: z.string().optional(),
  respondents: z.string().optional(),
  authorityCode: z.string().optional(),
  period: z.enum(REPORT_PERIODS).optional(),
  dueFrom: z.enum(DUE_FROM).optional(),
  dueDay: z.number().int().optional(),
  dueAfter: z.number().int().nullable().optional(),
  dueMonth: z.number().int().nullable().optional(),
  payDay: z.number().int().nullable().optional(),
  payAfter: z.number().int().nullable().optional(),
  payMonth: z.number().int().nullable().optional(),
  paySchedule: z
    .array(z.tuple([z.number().int(), z.number().int()]))
    .nullable()
    .optional(),
  shiftToWorkday: z.boolean().optional(),
  oneOff: z.boolean().optional(),
  eventLabel: z.string().optional(),
  act: z.enum(REPORT_ACTS).optional(),
  payments: z.array(ReportPayment).optional(),
  regimes: z.array(z.string()).optional(),
  notForRegimes: z.array(z.string()).optional(),
  bases: z.array(z.string()).optional(),
  rates: z.array(z.string()).optional(),
  notForEnRates: z.array(z.string()).optional(),
  bizSizes: z.array(z.enum(BIZ_SIZES)).optional(),
  pickGroup: z.enum(PICK_GROUPS).optional(),
  /** «Сдаётся по месту учёта» (доработки 11.12.2026, места учёта, П9; прототип v208 `te-bypl`). */
  byPlace: z.enum(BY_PLACE_VALUES).optional(),
  preselect: z.boolean().optional(),
  choiceNote: z.string().optional(),
  clientNote: z.string().optional(),
  source: z.string().optional(),
  /**
   * «Виды деятельности (ГКЭД)» режима, льготы и вида отчёта (задача 2.38): перечни кодов и служебные
   * признаки правила; без правила — null.
   */
  gked: GkedRule.nullable().optional(),
  /** Код ГКЭД: уровень и «Входит в» (у секции — null). */
  level: z.enum(GKED_LEVEL_ORDER).optional(),
  parentCode: z.string().nullable().optional(),
});
export type AdminDictData = z.infer<typeof AdminDictData>;

/** Значение справочника: «№» (у справочника без порядка — null), «Используется», «Статус». */
export const AdminDictValue = z.object({
  code: z.string(),
  n: z.number().int().nullable(),
  name: z.string(),
  data: AdminDictData,
  active: z.boolean(),
  used: z.number().int().nonnegative(),
  /** У УГНС: у скольких контрагентов указано. */
  contractors: z.number().int().nonnegative(),
  /**
   * У вида отчёта в списке — столбцы словами, как их считает сервер: «Что уплачивается», срок сдачи и
   * оплаты, орган, режимы.
   */
  texts: z.record(z.string(), z.string()).optional(),
  /**
   * У вида отчёта — созданные по нему отчёты: всего, несданных и в скольких организациях (для
   * предупреждений окна вида).
   */
  reports: z
    .object({
      total: z.number().int().nonnegative(),
      open: z.number().int().nonnegative(),
      orgs: z.number().int().nonnegative(),
    })
    .optional(),
  /** У вида отчёта в списке — «Назначен»: у скольких контрагентов вид назначен сейчас. */
  assigned: z.number().int().nonnegative().optional(),
  /** У вида отчёта — «Сверено с ГНС»: дата и кто; null — ещё не сверялось. */
  gns: z.object({ at: IsoDate.nullable(), by: z.string().nullable() }).optional(),
  /** У кода ГКЭД — «Вложенных кодов». */
  children: z.number().int().nonnegative().optional(),
  audit: RecordAudit.extend({
    /** Когда администратор добавил значение; у значений из наполнения — null. */
    createdAt: z.iso.datetime().nullable(),
  }),
  version: RecordVersion,
});
export type AdminDictValue = z.infer<typeof AdminDictValue>;

export const AdminDictList = listPageSchema(AdminDictValue).extend({
  /** Всего значений в справочнике (без фильтров): «Ниже» у последнего по «№» недоступно. */
  count: z.number().int().nonnegative(),
});
export type AdminDictList = z.infer<typeof AdminDictList>;

const text = (max: number) => z.string().trim().max(max, message('form.too_long'));

/** Коды ГКЭД перечня: заглавными, без повторов (проверку по справочнику делает сервер). */
const GkedCodes = z
  .array(z.string().trim().toUpperCase().min(1).max(20))
  .max(3000)
  .transform((v) => [...new Set(v)]);

/**
 * Перечни «Виды деятельности (ГКЭД)» из окна (прототип gkRuleFields): перечень и «Кроме»; у статуса —
 * «Предупреждать при ГКЭД»; у режима — перечни для ИП и ИТД. Перечня нет — он прежний.
 */
export const GkedRuleLists = z.object({
  in: GkedCodes,
  ex: GkedCodes,
  warn: GkedCodes.optional(),
  ip: GkedCodes.optional(),
  ipEx: GkedCodes.optional(),
  itd: GkedCodes.optional(),
});
export type GkedRuleLists = z.output<typeof GkedRuleLists>;

/** День срока вида отчёта: от 1 до 31 (31 — последний день месяца). */
const typeDay = z
  .number(message('pdicts.err.day'))
  .int(message('pdicts.err.day'))
  .min(1, message('pdicts.err.day'))
  .max(LAST_DAY_OF_MONTH, message('pdicts.err.day'));
/**
 * «M-го месяца после периода» (или от его начала): от 0 до 6; у «от начала периода» и −1 — месяц перед периодом
 * (доработки 20.12.2026, налоги, Д2): −1 при «после периода» не пропускает `reportTypeProblems`.
 */
const typeAfter = z
  .number(message('pdicts.err.after'))
  .int(message('pdicts.err.after'))
  .min(-1, message('pdicts.err.after_start'))
  .max(REPORT_DUE_AFTER_MAX, message('pdicts.err.after'));
const typeMonth = z.number().int().min(1).max(12);

/**
 * Окно значения (прототип valueDlg, ugnsDlg; React Hook Form): название обязательно — «Введите
 * название»; остальные поля — у своих справочников. Код ГНС — ровно три цифры или пусто.
 */
export const AdminDictValueForm = z.object({
  name: z
    .string()
    .trim()
    .min(1, message('pdicts.err.name_required'))
    .max(DICT_NAME_MAX, message('form.too_long')),
  fullName: text(DICT_NAME_MAX).optional(),
  shortName: text(DICT_NAME_MAX).optional(),
  declarationFor: z.enum(DECLARATION_FOR).optional(),
  note: text(DICT_NOTE_MAX).optional(),
  description: text(DICT_NOTE_MAX).optional(),
  // Строка телефона с подписью — с номером; пустые строки сервер не сохраняет.
  // ОТКЛОНЕНИЕ: docs/deviations.md#Д-4
  contacts: z
    .array(
      z.object({ label: text(100), value: text(100) }).refine((c) => !c.label || c.value, {
        path: ['value'],
        ...message('pdicts.err.phone_required'),
      }),
    )
    .max(ORGAN_CONTACTS_MAX)
    .optional(),
  hours: text(300).optional(),
  site: text(300).transform(organSiteUrl).optional(),
  contactsNote: text(300).optional(),
  gnsCode: z
    .string()
    .trim()
    .refine((v) => v === '' || UGNS_CODE_PATTERN.test(v), message('pdicts.err.ugns_code'))
    .optional(),
  region: text(DICT_NAME_MAX).optional(),
  kind: Kind.optional(),
  bikCode: z
    .string()
    .trim()
    .refine((v) => v === '' || BANK_BIK_CODE_PATTERN.test(v), message('pdicts.err.bik_code'))
    // Строка выгрузки без кода приходит с null (загрузка проверяет значение схемой окна).
    .nullable()
    .optional(),
  byPhone: z.boolean().optional(),
  frees: text(DICT_NOTE_MAX).optional(),
  who: text(DICT_NOTE_MAX).optional(),
  how: text(DICT_NOTE_MAX).optional(),
  combines: text(DICT_NOTE_MAX).optional(),
  accountantNote: text(DICT_NOTE_MAX).optional(),
  article: text(DICT_NAME_MAX).optional(),
  types: z.array(z.string().min(1).max(80)).max(500).optional(),
  flag: text(16).optional(),
  dialCode: z
    .string()
    .trim()
    .regex(PHONE_DIAL_CODE_PATTERN, message('pdicts.err.dial_code'))
    .optional(),
  mask: z.string().trim().max(30).regex(PHONE_MASK_PATTERN, message('pdicts.err.mask')).optional(),
  gives: text(DICT_NOTE_MAX).optional(),
  payer: z.enum(PAYER_KINDS).optional(),
  conditions: text(DICT_NOTE_MAX).optional(),
  confirmation: text(DICT_NOTE_MAX).optional(),
  term: text(DICT_NAME_MAX).optional(),
  // Пусто — без даты окончания.
  validUntil: z
    .string()
    .trim()
    .refine((v) => v === '' || isIsoDate(v), message('pdicts.err.until'))
    .optional(),
  verify: z.boolean().optional(),
  verifyNote: text(300).optional(),
  cashHint: text(DICT_NOTE_MAX).optional(),
  removes: z.array(z.string().min(1).max(80)).max(500).optional(),
  adds: z.array(z.string().min(1).max(80)).max(500).optional(),
  dueRules: z.array(BenefitDueRule).max(500).optional(),
  offices: z.array(z.string().min(1).max(80)).max(500).optional(),
  // Вид отчёта (прототип typeEditDlg): дни — от 1 до 31 (31 — последний день), «M-го месяца» — от 0
  // до 6, месяц — от 1 до 12.
  formCode: text(50).optional(),
  statIndex: text(50).optional(),
  respondents: text(DICT_NOTE_MAX).optional(),
  authorityCode: z.string().trim().max(80).optional(),
  period: z.enum(REPORT_PERIODS).optional(),
  dueFrom: z.enum(DUE_FROM).optional(),
  dueDay: typeDay.optional(),
  dueAfter: typeAfter.nullable().optional(),
  dueMonth: typeMonth.nullable().optional(),
  payDay: typeDay.nullable().optional(),
  payAfter: typeAfter.nullable().optional(),
  payMonth: typeMonth.nullable().optional(),
  paySchedule: z
    .array(z.tuple([typeMonth, typeDay]))
    .max(PAY_SCHEDULE_MAX)
    .nullable()
    .optional(),
  shiftToWorkday: z.boolean().optional(),
  oneOff: z.boolean().optional(),
  eventLabel: text(DICT_NAME_MAX).optional(),
  act: z.enum(REPORT_ACTS).optional(),
  payments: z
    .array(
      z.object({
        name: text(DICT_NAME_MAX),
        authority: z.string().trim().max(80),
        kbk: text(50),
      }),
    )
    .max(REPORT_PAYMENTS_MAX)
    .optional(),
  regimes: z.array(z.string().min(1).max(80)).max(100).optional(),
  notForRegimes: z.array(z.string().min(1).max(80)).max(100).optional(),
  bases: z.array(z.string().min(1).max(80)).max(100).optional(),
  rates: z.array(text(50)).max(30).optional(),
  notForEnRates: z.array(z.string().trim().min(1).max(20)).max(100).optional(),
  bizSizes: z.array(z.enum(BIZ_SIZES)).max(BIZ_SIZES.length).optional(),
  pickGroup: z.enum(PICK_GROUPS).optional(),
  /** «Сдаётся по месту учёта» (доработки 11.12.2026, места учёта, П9; прототип v208 `te-bypl`). */
  byPlace: z.enum(BY_PLACE_VALUES).optional(),
  preselect: z.boolean().optional(),
  choiceNote: text(300).optional(),
  clientNote: text(DICT_NOTE_MAX).optional(),
  // «Источник» открывается ссылкой в новой вкладке — только адрес с протоколом, как сайт органа.
  // ОТКЛОНЕНИЕ: docs/deviations.md#Д-10
  source: text(300).transform(organSiteUrl).optional(),
  // «Виды деятельности (ГКЭД)» (задача 2.38): перечни окна; нет поля — правило не меняется, null — без
  // правила.
  gked: GkedRuleLists.nullable().optional(),
  // Код ГКЭД (прототип gkEditDlg): код нового кода, уровень, «Входит в» и «Действует».
  code: z.string().trim().toUpperCase().max(20).optional(),
  level: z.enum(GKED_LEVEL_ORDER).optional(),
  parentCode: z.string().trim().toUpperCase().max(20).nullable().optional(),
  active: z.boolean().optional(),
});
export type AdminDictValueFormInput = z.input<typeof AdminDictValueForm>;
export type AdminDictValueForm = z.output<typeof AdminDictValueForm>;

/**
 * Тело «Добавить» и «Изменить» значения: названия кодов ГКЭД длиннее (до 500 знаков, как в
 * классификаторе) — у остальных справочников предел названия проверяет сервер.
 */
export const AdminDictValueBody = AdminDictValueForm.extend({
  name: z
    .string()
    .trim()
    .min(1, message('pdicts.err.name_required'))
    .max(GKED_NAME_MAX, message('form.too_long')),
});
export type AdminDictValueBody = z.output<typeof AdminDictValueBody>;

/** Окно кода ГКЭД (прототип gkEditDlg): название до 500 знаков; код нового — в формате классификатора. */
export const GkedValueForm = AdminDictValueBody.extend({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === '' || GKED_CODE_PATTERN.test(v), message('pdicts.err.gked_code_format'))
    .optional(),
});
export type GkedValueFormInput = z.input<typeof GkedValueForm>;

/**
 * Проверки окна сразу, как в прототипе (все ошибки вместе): код нового обязателен, «Входит в» — у всех,
 * кроме секции, у секции пусто. Есть ли код в справочнике и уровень выше — отвечает сервер.
 */
export const gkedValueForm = (isNew: boolean) =>
  GkedValueForm.superRefine((v, ctx) => {
    if (isNew && !v.code) {
      ctx.addIssue({ code: 'custom', path: ['code'], message: 'err.gked_code_required' });
    }
    const parent = (v.parentCode ?? '').trim();
    if (v.level === 'section' ? parent : !parent) {
      ctx.addIssue({
        code: 'custom',
        path: ['parentCode'],
        message: v.level === 'section' ? 'err.gked_parent_section' : 'err.gked_parent_required',
      });
    }
  });

/** Окно налогового органа: краткое название тоже обязательно — «Введите краткое название». */
export const UgnsValueForm = AdminDictValueForm.extend({
  shortName: z
    .string()
    .trim()
    .min(1, message('pdicts.err.short_required'))
    .max(DICT_NAME_MAX, message('form.too_long')),
});

/** Окно режима: полное название тоже обязательно — «Введите полное название». */
export const RegimeValueForm = AdminDictValueForm.extend({
  fullName: z
    .string()
    .trim()
    .min(1, message('pdicts.err.full_required'))
    .max(DICT_NAME_MAX, message('form.too_long')),
});

/** Окно льготы или статуса: «Что даёт» тоже обязательно — «Опишите, что даёт статус». */
export const BenefitValueForm = AdminDictValueForm.extend({
  gives: z
    .string()
    .trim()
    .min(1, message('pdicts.err.gives_required'))
    .max(DICT_NOTE_MAX, message('form.too_long')),
});
export type BenefitValueFormInput = z.input<typeof BenefitValueForm>;
export type BenefitValueForm = z.output<typeof BenefitValueForm>;

/** Число из поля окна: пусто — null; минус можно ввести и знаком «−». */
const numberOf = (v: string): number | null =>
  v.trim() === '' ? null : Number(v.trim().replace('−', '-'));

/** Поле числа окна вида отчёта прошло схему поля (`typeDay`, `typeAfter`, месяц). */
const fits = (schema: z.ZodType, v: string) => schema.safeParse(numberOf(v)).success;

/**
 * Окно вида отчёта (прототип typeEditDlg; React Hook Form): числа срока — строками полей (скрытое поле
 * хранит прежнее значение, в том числе пустое); «Срок оплаты совпадает со сроком сдачи»; «График
 * оплаты», «Ставки» и «Не для ставок ЕН» — строкой через точку с запятой. Краткое название, орган и
 * «Что нужно сделать» обязательны; у режимного — хотя бы один режим, у вида с уплатой — платёж с
 * названием (`reportTypeProblems`). Проверяются только видимые поля срока. В запрос — `reportTypeBody`.
 */
export const ReportTypeValueForm = AdminDictValueForm.omit({
  dueDay: true,
  dueAfter: true,
  dueMonth: true,
  payDay: true,
  payAfter: true,
  payMonth: true,
  paySchedule: true,
  rates: true,
  notForEnRates: true,
})
  .extend({
    shortName: z
      .string()
      .trim()
      .min(1, message('pdicts.err.short_required'))
      .max(DICT_NAME_MAX, message('form.too_long')),
    authorityCode: z.string().trim().min(1, message('pdicts.err.organ_required')).max(80),
    period: z.enum(REPORT_PERIODS),
    kind: z.enum(REPORT_KINDS),
    act: z.enum(REPORT_ACTS, message('pdicts.err.act_required')),
    oneOff: z.boolean(),
    regimes: z.array(z.string()),
    payments: z.array(
      z.object({
        name: text(DICT_NAME_MAX),
        authority: z.string().trim().max(80),
        kbk: text(50),
      }),
    ),
    dueDay: z.string(),
    dueAfter: z.string(),
    dueMonth: z.string(),
    paySame: z.boolean(),
    payDay: z.string(),
    payAfter: z.string(),
    payMonth: z.string(),
    paySchedule: z
      .string()
      .refine((v) => parsePaySchedule(v) !== null, message('pdicts.err.schedule')),
    rates: z.string().max(1500, message('form.too_long')),
    notForEnRates: z.string().max(1500, message('form.too_long')),
  })
  .superRefine((x, ctx) => {
    const bad = (path: string, key: UiTextKey) =>
      ctx.addIssue({ code: 'custom', path: [path], message: key });
    const yearly = x.period === 'Y';
    // Месяц: у «от начала периода» от −1 до 6, у «после периода» — от 0 до 6 (прототип v213 typeNumErrs).
    const start = x.dueFrom === 'start';
    const afterOk = (v: string) =>
      fits(typeAfter, v) && numberOf(v)! >= reportDueAfterMin(x.dueFrom);
    const afterErr = start ? 'pdicts.err.after_start' : 'pdicts.err.after';
    if (!fits(typeDay, x.dueDay)) bad('dueDay', 'pdicts.err.day');
    if (!x.oneOff && !yearly && !afterOk(x.dueAfter)) bad('dueAfter', afterErr);
    if (!x.oneOff && yearly && !fits(typeMonth, x.dueMonth)) bad('dueMonth', 'pdicts.err.day');
    if (x.act !== 'sub' && !x.paySame) {
      if (!fits(typeDay, x.payDay)) bad('payDay', 'pdicts.err.day');
      if (!yearly && !afterOk(x.payAfter)) bad('payAfter', afterErr);
      if (yearly && !fits(typeMonth, x.payMonth)) bad('payMonth', 'pdicts.err.day');
    }
    // Месяц срока проверен выше по видимым полям; здесь — режимы и платежи.
    const { kind, regimes, act, payments } = x;
    for (const p of reportTypeProblems({ kind, regimes, act, payments })) {
      bad(p.field, `pdicts.err.${p.problem}`);
    }
  });
export type ReportTypeValueFormInput = z.input<typeof ReportTypeValueForm>;
export type ReportTypeValueForm = z.output<typeof ReportTypeValueForm>;

/** Список через точку с запятой («2 %; 4 %») — без пустых и повторов. */
const splitList = (v: string) => [
  ...new Set(
    v
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];

/**
 * Окно вида отчёта → тело запроса (прототип typeEditDlg, `snap` и `te-ok`): числа срока — числами
 * (пустое скрытое поле — пусто); «Срок оплаты совпадает» — своего срока оплаты нет; у вида «Сдача» нет
 * срока оплаты, графика и платежей; «Название даты события» — только у разового.
 */
export function reportTypeBody(x: ReportTypeValueForm): AdminDictValueFormInput {
  const { paySame, ...rest } = x;
  const sub = x.act === 'sub';
  const ownPay = !sub && !paySame;
  const schedule = parsePaySchedule(x.paySchedule) ?? [];
  return {
    ...rest,
    dueDay: numberOf(x.dueDay) ?? 1,
    dueAfter: numberOf(x.dueAfter),
    dueMonth: numberOf(x.dueMonth),
    payDay: ownPay ? numberOf(x.payDay) : null,
    payAfter: ownPay ? numberOf(x.payAfter) : null,
    payMonth: ownPay ? numberOf(x.payMonth) : null,
    paySchedule: sub || !schedule.length ? null : schedule,
    rates: splitList(x.rates),
    notForEnRates: splitList(x.notForEnRates),
    payments: sub ? [] : x.payments,
    eventLabel: x.oneOff ? (x.eventLabel ?? '') : '',
  };
}

/** Окно кода страны: телефонный код и маска обязательны. */
export const PhoneValueForm = AdminDictValueForm.extend({
  dialCode: z.string().trim().regex(PHONE_DIAL_CODE_PATTERN, message('pdicts.err.dial_code')),
  mask: z.string().trim().max(30).regex(PHONE_MASK_PATTERN, message('pdicts.err.mask')),
});

/** Изменить значение: поля окна и версия, которую видел администратор. */
export const AdminDictValueUpdate = AdminDictValueBody.extend({ version: RecordVersion });
export type AdminDictValueUpdate = z.infer<typeof AdminDictValueUpdate>;

/** «Выше» (−1) и «Ниже» (1). */
export const AdminDictMove = z.object({
  step: z.union([z.literal(-1), z.literal(1)]),
  version: RecordVersion,
});

/** «Отключить» / «Включить». */
export const AdminDictActive = z.object({ active: z.boolean(), version: RecordVersion });

/** «Удалить»: версия, которую видел администратор. */
export const AdminDictDeleteQuery = z.object({ version: z.coerce.number().int().nonnegative() });

const HistoryChange = z.object({
  field: z.string(),
  from: z.unknown().optional(),
  to: z.unknown().optional(),
});

/** «История изменений · N» справочника: последние записи, сначала новые; total — сколько всего. */
export const AdminDictHistory = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(
    z.object({
      id: z.string(),
      at: z.iso.datetime(),
      actor: z.string().nullable(),
      action: z.string(),
      code: z.string(),
      /** Как значение называлось: название, у УГНС — «код кратко». */
      label: z.string(),
      changes: z.array(HistoryChange),
      /** Правка кода страны: вся строка до и после («Кыргызстан +996 XXX XXX XXX»), как в прототипе. */
      summary: z.object({ from: z.string(), to: z.string() }).optional(),
      /** Раздел записи на вкладке из нескольких: ГКЭД и группы кодов, налоги и две таблицы ставок. */
      section: z
        .enum([
          'gked',
          'gkgroups',
          'taxes',
          'enrates',
          'proprates',
          'calendar',
          'lawacts',
          'lawlinks',
          'smz',
          'bik',
        ])
        .optional(),
    }),
  ),
});
export type AdminDictHistory = z.infer<typeof AdminDictHistory>;

/**
 * День вкладки «Календарь»: ключ записи (`MM-DD` — праздник каждый год, иначе дата), дата в году
 * списка, вид и название. У дней из наполнения «Создано» пусто, как у значений справочников.
 */
export const AdminCalendarDay = z.object({
  key: z.string(),
  date: IsoDate,
  kind: z.enum(CALENDAR_DAY_KINDS),
  name: z.string(),
  everyYear: z.boolean(),
  audit: RecordAudit.extend({ createdAt: z.iso.datetime().nullable() }),
  version: RecordVersion,
});
export type AdminCalendarDay = z.infer<typeof AdminCalendarDay>;

/** Дни текущего и следующего года; `nextFilled` — в следующем году уже есть даты «только в этом году». */
export const AdminCalendarList = listPageSchema(AdminCalendarDay).extend({
  year: z.number().int(),
  nextFilled: z.boolean(),
  /**
   * Пример переноса для пояснения (прототип): вид, период словами, срок по закону и после переноса;
   * без перенесённых сроков — null.
   */
  example: z
    .object({ type: z.string(), period: z.string(), from: IsoDate, to: IsoDate })
    .nullable(),
});
export type AdminCalendarList = z.infer<typeof AdminCalendarList>;

/** Окно «Нерабочий день» (прототип holidayDlg): дата, тип и название праздника. */
export const AdminCalendarAddForm = z
  .object({
    date: z.string().trim().refine(isIsoDate, message('pdicts.cal.err.date')),
    type: z.enum(CALENDAR_ADD_TYPES),
    name: text(DICT_NAME_MAX),
  })
  .refine((x) => x.type === 'workday' || x.name.length > 0, {
    path: ['name'],
    ...message('pdicts.cal.err.name'),
  });
export type AdminCalendarAddFormInput = z.input<typeof AdminCalendarAddForm>;
export type AdminCalendarAddForm = z.output<typeof AdminCalendarAddForm>;

/** Ключ дня календаря: `MM-DD` или `YYYY-MM-DD`. */
export const AdminCalendarDayParam = z.object({
  key: z.string().regex(/^(\d{4}-)?\d{2}-\d{2}$/),
});

/**
 * Предпросмотр пересчёта сроков после правки каталога (задача 2.37; ТЗ «система показывает, сколько
 * несданных отчётов в скольких организациях изменится»): `reports` отчётов в `orgs` организациях.
 */
export const AdminDuesPreview = z.object({
  reports: z.number().int().nonnegative(),
  orgs: z.number().int().nonnegative(),
});
export type AdminDuesPreview = z.infer<typeof AdminDuesPreview>;

/**
 * Ответ правки календаря: у скольких несданных отчётов пересчитан срок; `pending` — пересчитано не во
 * всех организациях, остальные догонит задача по расписанию.
 */
export const AdminCalendarChanged = z.object({
  recalculated: z.number().int().nonnegative(),
  pending: z.boolean(),
});
export type AdminCalendarChanged = z.infer<typeof AdminCalendarChanged>;

/** «Календарь на следующий год копированием»: что будет скопировано в год `year`. */
export const AdminCalendarCopyPlan = z.object({
  year: z.number().int(),
  items: z.array(
    z.object({
      from: IsoDate,
      to: IsoDate,
      kind: z.enum(CALENDAR_DAY_KINDS),
      name: z.string(),
    }),
  ),
});
export type AdminCalendarCopyPlan = z.infer<typeof AdminCalendarCopyPlan>;

/** Скопировано дней и у скольких несданных отчётов пересчитан срок. */
export const AdminCalendarCopied = AdminCalendarChanged.extend({
  year: z.number().int(),
  copied: z.number().int().nonnegative(),
});
export type AdminCalendarCopied = z.infer<typeof AdminCalendarCopied>;

/**
 * Каталог видов отчётов кратко: выбор видов у основания и статуса, подписи «Виды отчётов» и правило
 * срока сдачи — для строк «Меняет сроки» статуса.
 */
export const AdminReportTypeOptions = z.object({
  items: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      shortName: z.string(),
      kind: z.enum(REPORT_KINDS),
      active: z.boolean(),
      period: z.enum(REPORT_PERIODS),
      dueDay: z.number().int(),
      dueAfter: z.number().int().nullable(),
      dueMonth: z.number().int().nullable(),
      dueFrom: z.enum(DUE_FROM),
      act: z.enum(REPORT_ACTS),
      oneOff: z.boolean(),
      periodPerAssignment: z.boolean(),
    }),
  ),
});
export type AdminReportTypeOptions = z.infer<typeof AdminReportTypeOptions>;

/** Шапки вкладок: группы справочников платформы (раздел `dictGroups`) — что это и где используется. */
export const AdminDictGroups = z.object({
  items: z.array(
    z.object({
      group: z.string(),
      tabs: z.array(
        z.object({
          tab: z.string(),
          key: z.string(),
          about: z.string().optional(),
          usedIn: z.string().optional(),
        }),
      ),
    }),
  ),
});
export type AdminDictGroups = z.infer<typeof AdminDictGroups>;

/** Числа на вкладках модуля: новых запросов. */
/** Числа на вкладках: новые запросы организаций и неоткаченные загрузки из Excel. */
export const PdictsTabCounts = z.object({
  requests: z.number().int().nonnegative(),
  loads: z.number().int().nonnegative(),
});
export type PdictsTabCounts = z.infer<typeof PdictsTabCounts>;

/** Запрос организации в «Запросах»: кто, что просил, статус и ответ. «Создал» — кто отправил. */
export const AdminDictRequest = z.object({
  id: Uuid,
  orgName: z.string(),
  dict: z.enum(DICT_REQUEST_DICTS),
  what: z.string(),
  comment: z.string(),
  status: z.enum(DICT_REQUEST_STATUSES),
  answer: z.string(),
  decidedAt: z.iso.datetime().nullable(),
  audit: RecordAudit,
  version: RecordVersion,
});
export type AdminDictRequest = z.infer<typeof AdminDictRequest>;

export const AdminDictRequestList = listPageSchema(AdminDictRequest);
export type AdminDictRequestList = z.infer<typeof AdminDictRequestList>;

export const DictRequestIdParam = z.object({ id: Uuid });

/** Окно ответа (прототип v59 reqAnswerDlg): «Ответ организации». */
export const DictRequestAnswerForm = z.object({
  answer: text(DICT_REQUEST_ANSWER_MAX),
});
export type DictRequestAnswerFormInput = z.input<typeof DictRequestAnswerForm>;

/** «Добавлено» или «Отклонено» с ответом; при отказе ответ обязателен. */
export const DictRequestAnswerRequest = DictRequestAnswerForm.extend({
  status: z.enum(DICT_REQUEST_ANSWERS),
  version: RecordVersion,
}).refine((x) => x.status === 'added' || x.answer.length > 0, {
  message: 'pdicts.req.answer.required',
  path: ['answer'],
});
export type DictRequestAnswerRequest = z.infer<typeof DictRequestAnswerRequest>;

/** Таблица вкладки «Налоги и ставки»: налоги и платежи, ставки единого налога, ставки на имущество. */
export const AdminTaxListParam = z.object({ list: z.enum(ADMIN_TAX_LISTS) });

/** Строка таблицы «Налогов и ставок»: ключ и значения столбцов (деньги — в тыйынах). */
export const AdminTaxRow = z.object({
  id: z.string(),
  values: z.record(z.string(), z.union([z.string(), z.number()])),
});
export type AdminTaxRow = z.infer<typeof AdminTaxRow>;

export const AdminTaxRowList = listPageSchema(AdminTaxRow);
export type AdminTaxRowList = z.infer<typeof AdminTaxRowList>;

/** Пояснения вкладки: размер бизнеса, кто не может применять единый налог, ставки на имущество. */
export const AdminTaxInfo = z.object({
  bizSize: z.array(
    z.object({ code: z.string(), name: z.string(), rule: z.string(), note: z.string() }),
  ),
  enRates: z.array(z.string()),
  propertyRates: z.string(),
});
export type AdminTaxInfo = z.infer<typeof AdminTaxInfo>;

/* ───────────── ГКЭД, группы кодов, массовые действия (задачи 2.37, часть 3, и 2.38) ───────────── */

/** Код ГКЭД для дерева и поиска (прототип gkTree): «Используется», у контрагентов, вложенных кодов. */
export const AdminGkedItem = z.object({
  code: z.string(),
  name: z.string(),
  level: z.enum(GKED_LEVEL_ORDER),
  parentCode: z.string().nullable(),
  note: z.string(),
  active: z.boolean(),
  used: z.number().int().nonnegative(),
  contractors: z.number().int().nonnegative(),
  children: z.number().int().nonnegative(),
  version: RecordVersion,
});
export type AdminGkedItem = z.infer<typeof AdminGkedItem>;
export const AdminGkedItems = z.object({ items: z.array(AdminGkedItem) });

const GroupActs = z.union([
  z.enum(GKED_GROUP_ACTS),
  z.record(z.string(), z.enum(GKED_GROUP_ACTS)),
  z.null(),
]);

/** Группа кодов (раздел `gkedGroups`): действие в едином налоге и в тарифе СПиНО. */
export const AdminGkedGroup = z.object({
  id: z.string(),
  name: z.string(),
  codes: z.array(z.string()),
  en: GroupActs,
  spino: GroupActs,
  ask: z.string(),
  why: z.string(),
});
export type AdminGkedGroup = z.infer<typeof AdminGkedGroup>;

const GroupTarget = z.object({
  kind: z.enum(['regime', 'type', 'tax', 'status']),
  code: z.string(),
  name: z.string(),
});
export type AdminGkedGroupTarget = z.infer<typeof GroupTarget>;

export const AdminGkedGroups = z.object({
  items: z.array(AdminGkedGroup),
  version: RecordVersion,
  /** Что меняет правка группы: в едином налоге (режим, виды отчётов, налоги) и в СПиНО (статус). */
  targets: z.object({ en: z.array(GroupTarget), spino: z.array(GroupTarget) }),
});
export type AdminGkedGroups = z.infer<typeof AdminGkedGroups>;

export const AdminGkedGroupIdParam = z.object({ id: z.string().regex(GKED_GROUP_ID_PATTERN) });

/** Окно группы кодов (прототип gkGrpDlg): название и коды обязательны. */
export const AdminGkedGroupForm = z.object({
  name: z.string().trim().min(1, message('pdicts.err.name_required')).max(DICT_NAME_MAX),
  codes: GkedCodes.refine((v) => v.length > 0, message('pdicts.err.gked_codes_required')),
  en: GroupActs,
  spino: GroupActs,
  ask: text(GKED_GROUP_ASK_MAX),
  why: text(DICT_NOTE_MAX),
  version: RecordVersion,
});
export type AdminGkedGroupFormInput = z.input<typeof AdminGkedGroupForm>;

/** Ставка единого налога в Админке: «Виды деятельности (ГКЭД)» для подбора по основному ГКЭД. */
export const AdminEnRate = z.object({
  code: z.string(),
  activity: z.string(),
  rate: z.string(),
  explanation: z.string(),
  article: z.string(),
  gked: GkedRule.nullable(),
  /** «Ставки по датам» (доработки 20.12.2026, налоги, Д1 п. 3); пусто — их нет. */
  periods: z.array(EnRatePeriod),
  version: RecordVersion,
});
export type AdminEnRate = z.infer<typeof AdminEnRate>;

export const AdminEnRateCodeParam = z.object({ code: z.string().min(1).max(40) });

/**
 * «Сохранить» в окне ставки: перечень ГКЭД и «Ставки по датам» (Д1 п. 3; без `periods` — не меняются, как у
 * загрузки из Excel). Проверки периодов — `enRatePeriodsProblem` домена, у окна и у сервера одни.
 */
export const AdminEnRateGkedForm = z.object({
  gked: GkedRuleLists,
  periods: z.array(EnRatePeriod).max(20).optional(),
  version: RecordVersion,
});

/** Справочники с «Включить» / «Отключить» у отмеченных. */
export const AdminBulkActiveParam = AdminValueDictParam;

/** Отмеченные значения: до 500 за раз. */
const BulkCodes = z.array(z.string().min(1).max(80)).min(1).max(500);

export const AdminBulkActive = z.object({ codes: BulkCodes, active: z.boolean() });

/**
 * «Изменить срок у N видов» (прототип bulkDueDlg): число — от 1 до 31, месяцев после периода — от 0 до
 * 6, месяц следующего года — от 1 до 12; пусто — не менять, хотя бы одно — обязательно.
 */
export const AdminBulkDue = z
  .object({
    codes: BulkCodes,
    day: typeDay.optional(),
    after: typeAfter.optional(),
    month: typeMonth.optional(),
  })
  .refine((x) => x.day !== undefined || x.after !== undefined || x.month !== undefined, {
    path: ['day'],
    ...message('pdicts.err.bulk_due_empty'),
  });
export type AdminBulkDueInput = z.input<typeof AdminBulkDue>;

/** «Отметить сверку с ГНС». */
export const AdminMarkGns = z.object({ codes: BulkCodes });

/** Итог массового действия: сколько значений и у скольких отчётов пересчитаны сроки. */
export const AdminBulkResult = z.object({
  n: z.number().int().nonnegative(),
  dues: z.object({
    reports: z.number().int().nonnegative(),
    orgs: z.number().int().nonnegative(),
  }),
  pending: z.boolean(),
});
export type AdminBulkResult = z.infer<typeof AdminBulkResult>;
