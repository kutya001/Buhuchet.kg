import {
  FEE_MARK_REASON_MAX,
  FEE_MONTH_MARKS,
  FIRST_MONTH_MODES,
  MONEY_AMOUNT_MAX,
  MONEY_NOTE_MAX,
  OP_REASON_MAX,
  TARIFF_PERIODS,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion, Tyiyn, Uuid } from './common';

/*
 * Плата за обслуживание (задача 2.21; ТЗ «Контрагенты» → «Плата за обслуживание»; прототип
 * modules/contractor-card.js — вкладка «Обслуживание», `tariffDlg`, `feePayDlg`; ui/status-scale.js —
 * `waDlg` с `fee`). Суммы — тыйыны, месяцы — `ГГГГ-ММ`.
 */

/** Месяц `ГГГГ-ММ`. */
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Месяц — ГГГГ-ММ');
/** Сумма больше нуля и не больше предела. */
const Positive = Tyiyn.refine((v) => v > 0, 'Введите сумму больше нуля').refine(
  (v) => v <= MONEY_AMOUNT_MAX,
  'Сумма слишком большая',
);
/** Строка распределения или ставка: 0 — пусто. */
const Amount = Tyiyn.refine((v) => v >= 0 && v <= MONEY_AMOUNT_MAX, 'Неверная сумма');
/** Строк распределения по месяцам — не больше (месяцы с 2000 года). */
const ALLOCATION_ROWS_MAX = 400;

export const FeeContractorParam = z.object({ id: Uuid });
export const FeeTariffParam = z.object({ id: Uuid, tariffId: Uuid });

const FeeMonthItem = z.object({
  month: Month,
  charge: Tyiyn,
  /** Оплачено распределением оплат. */
  paid: Tyiyn,
  /** Засчитано из аванса. */
  fromAdvance: Tyiyn,
  /** Всего получено: оплаты и аванс. */
  got: Tyiyn,
  due: IsoDate,
  status: z.enum(['unpaid', 'partial', 'paid']),
  /** Срок оплаты прошёл, а оплачено не всё (досчитанная часть со своим сроком не в счёт). */
  overdue: z.boolean(),
  /** Отметка месяца: «Без обслуживания», «своя сумма»; null — по ставке (доработки 10.12.2026, блок 3). */
  mark: z.enum(FEE_MONTH_MARKS).nullable(),
  /** Долг месяца, срок которого наступил: красный. */
  over: Tyiyn,
  /** Досчитано задним числом, срок впереди: в долге, но не красное (доработки 10.12.2026, блок 2, п. 6). */
  soon: Tyiyn,
  /** Срок оплаты досчитанной части; null — её нет. */
  soonDue: IsoDate.nullable(),
  /**
   * Кто и когда поставил отметку месяца, причина, у своей суммы — начисление по ставке; версия — для «Изменить
   * свою сумму» (прототип v202: подсказка у «Без обслуживания» и «своя сумма»). null — отметки нет.
   */
  markInfo: z
    .object({
      by: z.string().nullable(),
      at: z.string(),
      reason: z.string(),
      rate: Tyiyn.nullable(),
      version: RecordVersion,
    })
    .nullable(),
  /** «Своя сумма за этот месяц» есть в меню месяца (прототип `feeOwnOk`). */
  ownOk: z.boolean(),
  /** Начисление по ставке без своей суммы месяца (подсказка «По ставке: …» окна своей суммы). */
  byRate: Tyiyn,
});

const AllocationItem = z.object({ month: Month, amount: Tyiyn });

/**
 * Окно «Новая ставка обслуживания» и «Стоимость обслуживания: <контрагент>» (доработки 10.12.2026, блок 1,
 * пункт 1; блок 2): что подставить, с какого месяца можно, есть ли галочка «Начислить и за месяцы до
 * заведения в программе».
 */
export const TariffForm = z.object({
  /** Действующая (иначе последняя) ставка; null — ставки нет, поле пустое. */
  amount: Tyiyn.nullable(),
  period: z.enum(TARIFF_PERIODS),
  from: Month,
  /** Первый месяц начислений без галочки (с галочкой — `startMonth`). */
  minFrom: Month,
  /** Начало обслуживания раньше месяца заведения, галочки ещё нет: она есть в окне. */
  early: z.boolean(),
  /** Месяц начала обслуживания. */
  startMonth: Month,
  /** В журнале уже есть ставки. */
  hasTariff: z.boolean(),
});
export type TariffForm = z.infer<typeof TariffForm>;

/** Вкладка «Обслуживание» карточки контрагента. */
export const ContractorFees = z.object({
  contractor: z.object({
    id: Uuid,
    name: z.string(),
    archived: z.boolean(),
    oneOff: z.boolean(),
    /** С какого месяца разовый, если переведён из постоянных: новых начислений нет, прежние и долг остались. */
    oneOffSince: Month.nullable(),
    /** День месяца, до которого платят за обслуживание. */
    feeDay: z.number().int(),
    /** Начало обслуживания и день, когда завели: «с 22-го» у первого неполного месяца. */
    startDate: IsoDate,
    /** Правило первого неполного месяца — для окна «Изменить ставку». */
    firstMonth: z.enum(FIRST_MONTH_MODES),
    /** День, когда контрагента завели в программе (по Бишкеку). */
    createdOn: IsoDate,
    /** Галочка «Начислять и за месяцы до заведения в программе» (доработки 10.12.2026, блок 2, п. 3). */
    fromStart: z.boolean(),
    version: RecordVersion,
  }),
  /** Действующая ставка; null — ставки нет. */
  current: z.object({ amount: Tyiyn, period: z.enum(TARIFF_PERIODS), from: Month }).nullable(),
  /** Начисления по месяцам от старых к новым. */
  months: z.array(FeeMonthItem),
  /** Просроченный долг: красный, «Должники», напоминания. */
  debt: Tyiyn,
  /** Досчитано задним числом, срок впереди: в долге, но не красное. */
  soon: Tyiyn,
  /** Всё неоплаченное: у архивного это и есть долг (версия 223, П1). */
  owed: Tyiyn,
  advance: Tyiyn,
  /** Оплаты — последние 24, от новых к старым. */
  payments: z.array(
    z.object({
      id: Uuid,
      date: IsoDate,
      amount: Tyiyn,
      /** Возврат аванса (версия 223, П8): сумма положительная, на экране — со знаком «−». */
      back: z.boolean(),
      allocation: z.array(AllocationItem),
      /** Часть за обслуживание из общего поступления от контрагента. */
      fromReceipt: z.boolean(),
      /** От кого перенесена (версия 223, П7) — ярлык «перенесена» с подсказкой; null — записана здесь. */
      movedFrom: z.string().nullable(),
      /** Изменена после ввода — ярлык «изменена» (прототип contractor-card.js, `f.edited`). */
      edited: z.boolean(),
      author: z.string().nullable(),
    }),
  ),
  /** Сколько оплат всего (больше 24 — подсказка «Показаны последние 24…»). */
  paymentsTotal: z.number().int().nonnegative(),
  /** Журнал тарифов от новых записей к старым. */
  tariffs: z.array(
    z.object({
      id: Uuid,
      amount: Tyiyn,
      period: z.enum(TARIFF_PERIODS),
      from: Month,
      note: z.string(),
      author: z.string().nullable(),
      at: IsoDate,
      version: RecordVersion,
      /** Ставку правили — ярлык «изменена»: кто, когда (момент) и почему (прототип v86 `t.edited`). */
      edited: z
        .object({ by: z.string().nullable(), at: z.string(), reason: z.string() })
        .nullable(),
      /** Первая ставка журнала: «действует с» — не раньше месяца начала обслуживания. */
      first: z.boolean(),
      /** В окне есть поле «Первый неполный месяц». */
      firstMonthEditable: z.boolean(),
      /** Есть кнопка «Удалить ставку»: ставка ещё не начала действовать и в журнале не одна. */
      deletable: z.boolean(),
      /** В окне есть галочка «Начислять и за месяцы до заведения» (первая ставка, галочка стоит). */
      fromStartEditable: z.boolean(),
    }),
  ),
  /** «Принять оплату за обслуживание»: права «Видеть плату» и «Менять журнал тарифов», есть начисления. */
  canAccept: z.boolean(),
  /** «Вернуть аванс» (версия 223, П8): те же права, есть аванс; и у контрагента в архиве. */
  canRefund: z.boolean(),
  /** «Новая ставка»: право «Менять журнал тарифов», контрагент не разовый и не в архиве. */
  canTariff: z.boolean(),
  /** «Изменить ставку» у записей журнала: то же право, контрагент не разовый и не в архиве. */
  canEditTariff: z.boolean(),
  /** «Напомнить в WhatsApp»: есть долг. */
  canRemind: z.boolean(),
  /** Что подставить в окне «Новая ставка»; null — ставку вносить нельзя. */
  tariffForm: TariffForm.nullable(),
  /**
   * «Без обслуживания в этом месяце» и «Месяцы без обслуживания» (доработки 10.12.2026, блок 3; прототип
   * `feeOffOk`): права «Видеть плату», «Приостанавливать контрагентов» и «Менять журнал тарифов», контрагент не
   * разовый и не в архиве.
   */
  canOff: z.boolean(),
  /** «Своя сумма за этот месяц» и «Вернуть сумму по ставке»: права «Видеть плату» и «Менять журнал тарифов». */
  canOwn: z.boolean(),
  /**
   * Кнопка «…» у месяцев (прототип `feeMonBtn`): не разовый, не в архиве, право «Менять журнал тарифов» или
   * «Приостанавливать контрагентов»; без нужных пунктов меню — сообщение о правах.
   */
  monthMenu: z.boolean(),
  /**
   * Окно «Месяцы без обслуживания»: обслуживаемые месяцы с начала обслуживания до 12 месяцев вперёд, сначала
   * поздние, с отметками; null — окна нет (`canOff` false).
   */
  offList: z.array(z.object({ month: Month, off: z.boolean(), own: z.boolean() })).nullable(),
});
export type ContractorFees = z.infer<typeof ContractorFees>;

/** Месяц не раньше 2000 года: месяц всегда дата базы (года 0000 в ней нет). */
const DbMonth = Month.refine((m) => m >= '2000-01', 'Месяц — ГГГГ-ММ');

/**
 * Правок в одном расчёте — не больше: окно ставки — до двух, «Месяцы без обслуживания» — месяцы с начала
 * обслуживания до 12 месяцев вперёд, которые изменили (доработки 10.12.2026, блок 3).
 */
export const FEE_IMPACT_CHANGES_MAX = 48;

/** Причина отметки месяца — как в базе (`contractor_fee_months.reason`). */
const MarkReason = z.string().trim().max(FEE_MARK_REASON_MAX).default('');

/**
 * «Без обслуживания в этом месяце», «Вернуть обслуживание за этот месяц», «Месяцы без обслуживания»
 * (доработки 10.12.2026, блок 3, пункт 1): месяцы, где отметку ставят (`on`) или снимают; причина обязательна.
 */
export const FeeOffRequest = z.strictObject({
  months: z
    .array(z.strictObject({ month: DbMonth, on: z.boolean() }))
    .min(1)
    .max(FEE_IMPACT_CHANGES_MAX),
  reason: MarkReason,
  /**
   * Только посчитать, ничего не записывая (окно «Без обслуживания в этом месяце» до «Сохранить»: сколько отчётов
   * получат «Не требуется» и задач отменится). Причина при этом не обязательна.
   */
  preview: z.boolean().default(false),
  /**
   * Галочки «Отчёты этого месяца» у новых отметок (доработки 11.12.2026, отчёты месяца без обслуживания, П1–П3;
   * прототип v209 `feeOffBox`): `reports: false` — снята «Не создавать отчёты за этот месяц» (отчёты создаются,
   * нет только начисления); `drop` — «Удалить уже созданные отчёты» без движения, остальные — «Не требуется».
   */
  reports: z.boolean().default(true),
  drop: z.boolean().default(false),
});
export type FeeOffRequest = z.input<typeof FeeOffRequest>;

/** Отметки записаны: месяцев изменено, отчётов «Не требуется» и снова к сдаче, задач отменено, долг. */
export const FeeOffSaved = z.object({
  changed: z.number().int().nonnegative(),
  notRequired: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
  restored: z.number().int().nonnegative(),
  debtDelta: Tyiyn,
  /** Отчёты, которые получили (у `preview` — получат) «Не требуется»: «ЕН 11.2026», по порядку периодов. */
  reports: z.array(z.string()),
  /** Удалено отчётов «К сдаче» без движения (у `preview` — будет удалено), и их названия. */
  deleted: z.number().int().nonnegative().optional(),
  deletedReports: z.array(z.string()).optional(),
  /** Сколько отчётов месяца можно удалить галочкой «Удалить уже созданные отчёты» (у `preview`). */
  droppable: z.number().int().nonnegative().optional(),
});
export type FeeOffSaved = z.infer<typeof FeeOffSaved>;

/**
 * «Своя сумма за этот месяц» (сумма, 0 — не платит) и «Вернуть сумму по ставке» (`amount` null) (доработки
 * 10.12.2026, блок 3, пункт 2); `version` — версия своей суммы месяца, которую видело окно (null — её не было).
 */
export const FeeOwnRequest = z.strictObject({
  month: DbMonth,
  amount: Amount.nullable(),
  reason: MarkReason,
  version: z.number().int().positive().nullable().default(null),
});
export type FeeOwnRequest = z.input<typeof FeeOwnRequest>;

export const FeeOwnSaved = z.object({ changed: z.boolean(), debtDelta: Tyiyn });
export type FeeOwnSaved = z.infer<typeof FeeOwnSaved>;

/**
 * «Новая ставка обслуживания» и «Стоимость обслуживания» из списка (доработки 10.12.2026, блок 1, пункт 1;
 * блок 2): сумма, «в месяц» или «в год», с какого месяца (любого месяца начислений), причина — обязательна для
 * прошлого и текущего месяца и при правке ставки этого месяца, галочка «Начислить и за месяцы до заведения».
 * `list` — окно открыто из списка контрагентов (примечание записи по умолчанию).
 */
export const TariffRequest = z.strictObject({
  amount: Amount,
  period: z.enum(TARIFF_PERIODS),
  from: DbMonth,
  reason: z.string().trim().max(Math.min(OP_REASON_MAX, MONEY_NOTE_MAX)).default(''),
  fromStart: z.boolean().default(false),
  list: z.boolean().default(false),
  /**
   * Версия ставки выбранного месяца, которую видело окно; null — ставки на месяце не было. Не совпала с
   * базой — 409 `record_changed` (доработки 10.12.2026, блок 4, пункт 3).
   */
  version: z.number().int().positive().nullable().default(null),
});
export type TariffRequest = z.input<typeof TariffRequest>;

/**
 * Ставка записана: id записи журнала; `edited` — на этот месяц ставка уже была, она изменена; `changed` —
 * что-то изменилось (иначе «Изменений нет»); на сколько изменился долг (просроченный и досчитанный вместе).
 */
export const TariffSaved = z.object({
  id: Uuid,
  edited: z.boolean(),
  changed: z.boolean(),
  debtDelta: Tyiyn,
});
export type TariffSaved = z.infer<typeof TariffSaved>;

/**
 * «Изменить ставку обслуживания» (прототип v86 `tariffEditDlg`): сумма, периодичность, месяц, у первой
 * ставки неполного месяца — правило первого месяца; причина обязательна.
 */
export const TariffEditRequest = z.strictObject({
  amount: Amount,
  period: z.enum(TARIFF_PERIODS),
  // Нижняя граница — чтобы месяц всегда был датой базы (года 0000 в ней нет).
  from: DbMonth,
  firstMonth: z.enum(FIRST_MONTH_MODES).optional(),
  /** false — снять галочку «Начислять и за месяцы до заведения» (только у первой ставки, блок 2, п. 3). */
  fromStart: z.boolean().optional(),
  reason: z.string().trim().min(1, 'Укажите причину').max(OP_REASON_MAX),
  version: RecordVersion,
});
export type TariffEditRequest = z.input<typeof TariffEditRequest>;

/** Ответ на правку: изменилось ли что-то и на сколько вырос (плюс) или уменьшился (минус) долг. */
export const TariffEdited = z.object({ changed: z.boolean(), debtDelta: Tyiyn });
export type TariffEdited = z.infer<typeof TariffEdited>;

/** «Удалить ставку»: причина обязательна. */
export const TariffDeleteRequest = z.strictObject({
  reason: z.string().trim().min(1, 'Укажите причину').max(OP_REASON_MAX),
  version: RecordVersion,
});
export type TariffDeleteRequest = z.input<typeof TariffDeleteRequest>;

/** Правка для «Что изменится» (`FeeChange` домена; доработки 10.12.2026, блок 2, пункт 2; блок 3). */
const FeeChangeItem = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('tariff'),
    amount: Amount,
    period: z.enum(TARIFF_PERIODS),
    from: DbMonth,
    fromStart: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('tariffEdit'),
    was: DbMonth,
    amount: Amount,
    period: z.enum(TARIFF_PERIODS),
    from: DbMonth,
  }),
  z.strictObject({ type: z.literal('fromStart'), on: z.boolean() }),
  z.strictObject({ type: z.literal('off'), month: DbMonth, on: z.boolean() }),
  z.strictObject({ type: z.literal('own'), month: DbMonth, amount: Amount.nullable() }),
  z.strictObject({ type: z.literal('firstMonth'), mode: z.enum(FIRST_MONTH_MODES) }),
  // Дата начала обслуживания (блок 2, пункт 7): «Что изменится» в «Изменить контрагента».
  z.strictObject({ type: z.literal('start'), date: IsoDate }),
]);

/** «Что изменится» окна контрагента: что меняется. */
export const FeeImpactRequest = z
  .strictObject({
    changes: z.array(FeeChangeItem).min(1).max(FEE_IMPACT_CHANGES_MAX),
  })
  // Дата начала — одна: сервер проверяет её до расчёта, вторая обошла бы проверку.
  .refine((r) => r.changes.filter((c) => c.type === 'start').length <= 1, {
    path: ['changes'],
    message: 'Дата начала — одна',
  });
export type FeeImpactRequest = z.input<typeof FeeImpactRequest>;

/**
 * «Что изменится» (прототип v202 `feeImpactHtml`): по каждому месяцу, где начисление меняется, — было,
 * станет, оплачено; долг (просроченный и досчитанный) и аванс до и после; срок добавленных сумм; у ставки —
 * до какого месяца она действует и какие месяцы (своя сумма, без обслуживания) не пересчитываются.
 */
export const FeeImpactResult = z.object({
  rows: z.array(
    z.object({ month: Month, before: Tyiyn, after: Tyiyn, paid: Tyiyn, late: z.boolean() }),
  ),
  debtBefore: Tyiyn,
  debtAfter: Tyiyn,
  advanceBefore: Tyiyn,
  advanceAfter: Tyiyn,
  lateDue: IsoDate.nullable(),
  /** Ставка с месяца `from` действует по `to`; дальше — ставка `next`. null — правка не ставки. */
  span: z
    .object({
      from: Month,
      to: Month.nullable(),
      next: z.object({ amount: Tyiyn, period: z.enum(TARIFF_PERIODS), from: Month }).nullable(),
    })
    .nullable(),
  /** Месяцы со своей суммой и без обслуживания в диапазоне ставки — не пересчитываются. */
  kept: z.array(z.object({ month: Month, kind: z.enum(FEE_MONTH_MARKS) })),
});
export type FeeImpactResult = z.infer<typeof FeeImpactResult>;

/** Окно «Принять оплату за обслуживание». */
export const FeePaymentForm = z.object({
  contractor: z.object({ id: Uuid, name: z.string(), archived: z.boolean() }),
  debt: Tyiyn,
  advance: Tyiyn,
  /** Неоплаченное по месяцам окна. */
  unpaid: Tyiyn,
  /** Сумма по умолчанию: долг, без долга — неоплаченное; null — пусто. */
  amount: Tyiyn.nullable(),
  /** Строки «За какие месяцы» от старых к новым. */
  months: z.array(
    z.object({
      month: Month,
      charge: Tyiyn,
      /** «Уже оплачено». */
      got: Tyiyn,
      /** Сколько ещё можно распределить на месяц. */
      left: Tyiyn,
      /** «просрочено». */
      overdue: z.boolean(),
    }),
  ),
  /** Порядок «От старых к новым». */
  order: z.array(Month),
  /** Распределение по умолчанию. */
  allocation: z.array(AllocationItem),
  /** «Куда поступили деньги»: основной счёт для обслуживания — первым. */
  to: z.array(z.object({ key: z.string(), label: z.string(), main: z.boolean() })),
});
export type FeePaymentForm = z.infer<typeof FeePaymentForm>;

/** Файлов, загружаемых к оплате, — не больше (как у поступления). */
export const FEE_FILES_MAX = 20;

/** «Принять оплату»: сумма, дата, куда, распределение по месяцам (остальное — аванс), примечание. */
export const FeePaymentRequest = z.strictObject({
  amount: Positive,
  date: IsoDate,
  to: z.string().max(60),
  allocation: z
    .array(z.strictObject({ month: Month, amount: Amount }))
    .max(ALLOCATION_ROWS_MAX)
    .default([]),
  note: z.string().max(MONEY_NOTE_MAX).default(''),
  /** Сколько файлов окно загрузит к оплате после сохранения (источник «Оплата за обслуживание»). */
  files: z.number().int().min(0).max(FEE_FILES_MAX).default(0),
  /**
   * Ключ повтора от окна (аудит 06.12, Н-4 и Н-82): повтор с тем же ключом не пишет вторую запись, а
   * отвечает первой; ключ в ответах и истории не возвращается.
   */
  requestKey: Uuid.optional(),
});
export type FeePaymentRequest = z.input<typeof FeePaymentRequest>;

/** Окно «Вернуть аванс» (версия 223, П8): весь аванс, счета и счёт последней оплаты контрагента. */
export const FeeRefundForm = z.object({
  contractor: z.object({ id: Uuid, name: z.string() }),
  advance: Tyiyn,
  from: z.array(z.object({ key: z.string(), label: z.string() })),
  current: z.string(),
  today: IsoDate,
});
export type FeeRefundForm = z.infer<typeof FeeRefundForm>;

/** «Вернуть»: сумма, дата, с какого счёта и причина; файлы окно загрузит к записи после ответа. */
export const FeeRefundRequest = z.strictObject({
  amount: Positive,
  date: IsoDate,
  from: z.string().max(60),
  reason: z.string().trim().max(MONEY_NOTE_MAX),
  files: z.number().int().min(0).max(FEE_FILES_MAX).default(0),
  requestKey: Uuid.optional(),
});
export type FeeRefundRequest = z.input<typeof FeeRefundRequest>;

export const FeePaymentSaved = z.object({ id: Uuid });
export type FeePaymentSaved = z.infer<typeof FeePaymentSaved>;

/** Окно «Напомнить в WhatsApp» о долге за обслуживание. */
export const FeeReminder = z.object({
  contractor: z.object({ id: Uuid, name: z.string() }),
  /** Номер для WhatsApp (+996…); null — номера нет, отправить нельзя. */
  phone: z.string().nullable(),
  /** Номер, как на экране. */
  phoneText: z.string(),
  /** Текст по шаблону waFee справочника платформы. */
  text: z.string(),
  /** Основной счёт организации для обслуживания; null — счетов для обслуживания нет. */
  requisite: z
    .object({ bank: z.string(), number: z.string(), phone: z.boolean(), holder: z.string() })
    .nullable(),
});
export type FeeReminder = z.infer<typeof FeeReminder>;
