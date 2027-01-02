import {
  FIRM_CATEGORY_NAME_MAX,
  FIRM_EXPENSE_STATUSES,
  FIRM_MOVE_KINDS,
  FIRM_NAME_MAX,
  FIRM_NOTE_MAX,
  FIRM_OP_KINDS,
  FIRM_SETUP_STEPS,
  FIRM_SPREAD_MAX,
  HISTORY_ACTIONS,
  isYearMonth,
  MONEY_AMOUNT_MAX,
  OP_REASON_MAX,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordAudit, RecordVersion, Tyiyn, Uuid } from './common';
import { listPageSchema } from './list';

/*
 * «Учёт»: деньги фирмы (доработки 01.01.2027, П1–П4, И1, И2, К1, К2; прототип modules/mgmt-money.js,
 * mgmt-main.js, mgmt-dict.js, mgmt-setup.js). Суммы — тыйыны; счёт — ключ: `cash`, `owner` или id счёта
 * организации.
 */

const Month = z.string().refine(isYearMonth, 'Месяц — ГГГГ-ММ');
const Signed = z.number().int();
const Amount = Tyiyn.refine((v) => v > 0, 'Введите сумму больше нуля').refine(
  (v) => v <= MONEY_AMOUNT_MAX,
  'Сумма слишком большая',
);
const Note = z.string().trim().max(FIRM_NOTE_MAX).default('');
const Reason = z.string().trim().min(1).max(OP_REASON_MAX);

export const FirmAccountKey = z.union([z.enum(['cash', 'owner']), Uuid]);
export type FirmAccountKey = z.infer<typeof FirmAccountKey>;

export const FirmIdParam = z.object({ id: Uuid });
export const FirmAccountParam = z.object({ key: FirmAccountKey });

/** Удаление с причиной: запись остаётся в истории. */
export const FirmDeleteRequest = z.strictObject({ version: RecordVersion, reason: Reason });
export type FirmDeleteRequest = z.infer<typeof FirmDeleteRequest>;
export const FirmVersionRequest = z.strictObject({ version: RecordVersion });

export const FirmSaved = z.object({ id: Uuid });
export type FirmSaved = z.infer<typeof FirmSaved>;

/** История записи: кто, когда и что изменил (прототип `histBox('ma', id)`). */
const FirmHistory = z.array(
  z.object({
    id: z.number().int(),
    at: z.string(),
    actor: z.string().nullable(),
    action: z.enum(HISTORY_ACTIONS),
    changes: z.array(
      z.object({ field: z.string(), from: z.unknown().optional(), to: z.unknown().optional() }),
    ),
    reason: z.string().nullable(),
  }),
);
export type FirmHistoryItem = z.infer<typeof FirmHistory>[number];

/** Счёт фирмы: из реквизитов организации, «Наличные», «У владельца». */
export const FirmAccount = z.object({
  key: FirmAccountKey,
  kind: z.enum(['acc', 'phone', 'cash', 'owner']),
  name: z.string(),
  sub: z.string(),
  /** Счёт «Основной» для налогов: на нём лежат и деньги клиентов. */
  mainTax: z.boolean(),
});
export type FirmAccount = z.infer<typeof FirmAccount>;

/* ───────────── Операции ───────────── */

/** Дополнительные столбцы: ключ столбца → значение (сначала скрыты, О2). */
export const ExtraCells = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
export type ExtraCells = z.infer<typeof ExtraCells>;

/** Что открывает нажатие на строку. */
export const FirmOpTarget = z.object({
  kind: z.enum(['fee', 'svc', 'proj', 'expense', 'move', 'out', 'tax', 'bonus']),
  /** Запись-источник; пусто — открыть нечего (или нельзя). */
  id: Uuid.nullable(),
  contractorId: Uuid.nullable(),
});
export type FirmOpTarget = z.infer<typeof FirmOpTarget>;

/** Строка «Операций»; перевод — одна строка «откуда → куда». */
export const FirmOp = z.object({
  id: z.string(),
  date: IsoDate,
  kind: z.enum(FIRM_OP_KINDS),
  /** «За что»: обслуживание, статья расхода, вид движения — текстом. */
  group: z.string(),
  /** Ключ значка вида денег (`firmIcon` домена). */
  icon: z.string(),
  title: z.string(),
  /** Счёт или «откуда → куда» словами; «Без счёта» — `accountKey` пуст. */
  account: z.string(),
  accountKey: z.string(),
  /** Со знаком. */
  sum: Signed,
  target: FirmOpTarget,
});
export type FirmOp = z.infer<typeof FirmOp>;
export const FirmOpListRow = FirmOp.extend({ extra: ExtraCells });
export type FirmOpListRow = z.infer<typeof FirmOpListRow>;
/** Отбор списка: даты и «Движение денег» — без переводов и без оплат, где счёт не указан. */
export const FirmOpFilter = z.object({
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  flow: z.literal('1').optional(),
  /** Подвкладка: приходы, расходы или переводы. */
  kind: z.enum(FIRM_OP_KINDS).optional(),
});
export const FirmOpTotals = z.object({
  in: Signed,
  out: Signed,
  net: Signed,
  inCount: z.number().int().nonnegative(),
  outCount: z.number().int().nonnegative(),
  moves: z.number().int().nonnegative(),
  /** Сколько перевели между своими счетами. */
  moved: Tyiyn,
  /** До трёх самых больших «За что» — у подвкладок «Приходы» и «Расходы». */
  groups: z.array(z.object({ name: z.string(), icon: z.string(), sum: Tyiyn })),
});
export type FirmOpTotals = z.infer<typeof FirmOpTotals>;
export const FirmOpList = listPageSchema(FirmOpListRow).extend({
  /** «Статистика» — по всем строкам после фильтра и поиска. */
  stats: FirmOpTotals,
});
export type FirmOpList = z.infer<typeof FirmOpList>;

/* ───────────── «Главное» и счёт ───────────── */

const AccountBalance = FirmAccount.extend({
  balance: Signed,
  in: Tyiyn,
  out: Tyiyn,
  /** Остаток по дням за 60 дней; мало дней — пусто. */
  line: z.array(Signed),
});
export const FirmMonthBar = z.object({ month: Month, income: Tyiyn, expense: Tyiyn });
export type FirmMonthBar = z.infer<typeof FirmMonthBar>;

/** Сколько месяцев показывают столбики «Доходы и расходы». */
export const FirmMainQuery = z.object({
  months: z.coerce.number().int().min(1).max(36).default(6),
});

export const FirmMain = z.object({
  today: IsoDate,
  startsOn: IsoDate,
  money: Signed,
  /** Изменение с начала месяца. */
  change: Signed,
  clients: z.object({ org: Signed, staff: Tyiyn }),
  accounts: z.array(AccountBalance),
  /** Оплаты услуг и проектов, у которых не указано, куда поступили деньги. */
  noAccount: z.object({ count: z.number().int().nonnegative(), sum: Signed }),
  months: z.array(FirmMonthBar),
  recent: z.array(FirmOp),
  canEdit: z.boolean(),
  /** Непройденные шаги настройки — только владельцу, остальным ноль. */
  setupLeft: z.number().int().nonnegative(),
});
export type FirmMain = z.infer<typeof FirmMain>;

export const FirmAccountCard = FirmAccount.extend({
  balance: Signed,
  months: z.array(z.object({ month: Month, start: Signed, in: Tyiyn, out: Tyiyn, end: Signed })),
  ops: z.array(FirmOp),
  opsTotal: z.number().int().nonnegative(),
  lastCheck: z.object({ date: IsoDate, diff: Signed }).nullable(),
  canEdit: z.boolean(),
});
export type FirmAccountCard = z.infer<typeof FirmAccountCard>;

/** «Сверить»: что должно быть на счёте на дату. */
export const FirmReconcileQuery = z.object({ date: IsoDate });
export const FirmReconcileInfo = z.object({
  /** Деньги фирмы по учёту. */
  book: Signed,
  /** Деньги клиентов на налоги — только у основного счёта для налогов. */
  clients: Signed,
  last: IsoDate.nullable(),
  ops: z.array(FirmOp),
});
export type FirmReconcileInfo = z.infer<typeof FirmReconcileInfo>;
export const FirmReconcileRequest = z.strictObject({
  date: IsoDate,
  bank: Signed.refine((v) => Math.abs(v) <= MONEY_AMOUNT_MAX, 'Сумма слишком большая'),
  requestKey: Uuid.optional(),
});
export type FirmReconcileRequest = z.infer<typeof FirmReconcileRequest>;
export const FirmReconcileSaved = z.object({ id: Uuid, diff: Signed });

/* ───────────── Формы ───────────── */

/** Данные окон «Расход», «Перевод», «Оплачено»: счета с остатками, статьи, поставщики. */
export const FirmForm = z.object({
  today: IsoDate,
  startsOn: IsoDate,
  accounts: z.array(FirmAccount.extend({ balance: Signed })),
  categories: z.array(z.object({ id: Uuid, name: z.string(), hidden: z.boolean() })),
  suppliers: z.array(z.object({ id: Uuid, name: z.string(), advance: Tyiyn })),
});
export type FirmForm = z.infer<typeof FirmForm>;

/* ───────────── Расходы ───────────── */

const ExpenseFields = {
  amount: Amount,
  categoryId: Uuid,
  month: Month,
  supplierId: Uuid.nullable().default(null),
  note: Note,
  spread: z.number().int().min(1).max(FIRM_SPREAD_MAX).default(1),
};

export const FirmExpenseRequest = z
  .strictObject({
    ...ExpenseFields,
    /** «+ Новый поставщик»: название; такой уже есть — берётся он. */
    supplierName: z.string().trim().min(1).max(FIRM_NAME_MAX).optional(),
    /** Оплачен сразу: счёт и дата. */
    pay: z.strictObject({ account: FirmAccountKey, date: IsoDate }).optional(),
    /** «Ещё не оплачен»: срок и отметка «Долг до начала учёта». */
    dueOn: IsoDate.optional(),
    beforeStart: z.boolean().default(false),
    /** Оплата из календаря: плановый платёж и ключ раза. */
    recurring: z.strictObject({ id: Uuid, key: z.string().min(1).max(40) }).optional(),
    /** «Похоже на повтор» уже показано — записать ещё один. */
    repeatOk: z.boolean().default(false),
    requestKey: Uuid.optional(),
  })
  .refine((v) => !!v.pay !== !!v.dueOn, 'Нужен счёт с датой оплаты или срок оплаты')
  .refine((v) => !v.beforeStart || !!v.dueOn, 'Долг до начала учёта — только у неоплаченного счёта')
  .refine((v) => !(v.supplierId && v.supplierName), 'Поставщик указан дважды');
export type FirmExpenseRequest = z.input<typeof FirmExpenseRequest>;

export const FirmExpenseEditRequest = z.strictObject({
  ...ExpenseFields,
  version: RecordVersion,
  supplierName: z.string().trim().min(1).max(FIRM_NAME_MAX).optional(),
  dueOn: IsoDate.nullable().default(null),
});
export type FirmExpenseEditRequest = z.input<typeof FirmExpenseEditRequest>;

/** «Оплачено»: счёт или зачёт аванса поставщика. */
export const FirmExpensePayRequest = z.strictObject({
  version: RecordVersion,
  amount: Amount,
  date: IsoDate,
  account: z.union([FirmAccountKey, z.literal('advance')]),
  requestKey: Uuid.optional(),
});
export type FirmExpensePayRequest = z.infer<typeof FirmExpensePayRequest>;
export const FirmExpensePaid = z.object({
  id: Uuid,
  paymentId: Uuid,
  left: Tyiyn,
  /** Излишек этой оплаты — аванс поставщику. */
  over: Tyiyn,
});
export type FirmExpensePaid = z.infer<typeof FirmExpensePaid>;

export const FirmExpenseCard = z.object({
  id: Uuid,
  version: RecordVersion,
  amount: Tyiyn,
  left: Tyiyn,
  paid: Tyiyn,
  status: z.enum(FIRM_EXPENSE_STATUSES),
  overdue: z.boolean(),
  category: z.object({ id: Uuid, name: z.string() }),
  month: Month,
  spread: z.number().int(),
  supplier: z.object({ id: Uuid, name: z.string(), advance: Tyiyn }).nullable(),
  dueOn: IsoDate.nullable(),
  beforeStart: z.boolean(),
  note: z.string(),
  recurringId: Uuid.nullable(),
  payments: z.array(
    z.object({
      id: Uuid,
      date: IsoDate,
      amount: Tyiyn,
      /** Название счёта; зачёт аванса — null. */
      account: z.string().nullable(),
      accountKey: z.string().nullable(),
    }),
  ),
  deleted: z.boolean(),
  canEdit: z.boolean(),
  /** Почему нельзя удалить (закрыт месяц расхода или оплаты); null — можно. */
  lock: z.string().nullable(),
  /** Почему нельзя изменить (закрыт месяц расхода); null — можно. */
  editLock: z.string().nullable(),
  audit: RecordAudit,
  history: FirmHistory,
});
export type FirmExpenseCard = z.infer<typeof FirmExpenseCard>;

/* ───────────── Переводы, вложения, займы, прочий доход ───────────── */

export const FirmMoveRequest = z
  .strictObject({
    kind: z.enum(FIRM_MOVE_KINDS),
    account: FirmAccountKey,
    /** «Куда» — только у перевода. */
    toAccount: FirmAccountKey.optional(),
    amount: Amount,
    fee: Tyiyn.refine((v) => v <= MONEY_AMOUNT_MAX, 'Сумма слишком большая').default(0),
    date: IsoDate,
    note: Note,
    recurring: z.strictObject({ id: Uuid, key: z.string().min(1).max(40) }).optional(),
    requestKey: Uuid.optional(),
  })
  .refine((v) => (v.kind === 'tr') === !!v.toAccount, 'Счёт «Куда» — только у перевода')
  .refine((v) => v.kind === 'tr' || v.fee === 0, 'Комиссия — только у перевода');
export type FirmMoveRequest = z.input<typeof FirmMoveRequest>;

export const FirmMoveCard = z.object({
  id: Uuid,
  version: RecordVersion,
  kind: z.enum(FIRM_MOVE_KINDS),
  account: z.string(),
  accountKey: z.string(),
  toAccount: z.string().nullable(),
  amount: Tyiyn,
  fee: Tyiyn,
  date: IsoDate,
  note: z.string(),
  recurringId: Uuid.nullable(),
  deleted: z.boolean(),
  canEdit: z.boolean(),
  lock: z.string().nullable(),
  audit: RecordAudit,
  history: FirmHistory,
});
export type FirmMoveCard = z.infer<typeof FirmMoveCard>;

/* ───────────── «Без счёта» ───────────── */

export const FirmNoAccountItem = z.object({
  kind: z.enum(['svc', 'proj']),
  id: Uuid,
  date: IsoDate,
  title: z.string(),
  sum: Signed,
});
export type FirmNoAccountItem = z.infer<typeof FirmNoAccountItem>;
export const FirmNoAccountList = z.object({ items: z.array(FirmNoAccountItem) });
/** «Куда поступили деньги»: счёт сразу у многих оплат (и исправление счёта одной). */
export const FirmAssignRequest = z.strictObject({
  account: FirmAccountKey,
  items: z
    .array(z.strictObject({ kind: z.enum(['svc', 'proj']), id: Uuid }))
    .min(1)
    .max(1000),
});
export type FirmAssignRequest = z.infer<typeof FirmAssignRequest>;
export const FirmAssigned = z.object({ count: z.number().int().nonnegative() });

/* ───────────── Справочники ───────────── */

export const FirmSupplierRow = z.object({
  id: Uuid,
  version: RecordVersion,
  name: z.string(),
  inn: z.string(),
  phone: z.string(),
  requisites: z.string(),
  note: z.string(),
  debt: Tyiyn,
  advance: Tyiyn,
  /** Есть счета или платежи: удалить нельзя. */
  used: z.boolean(),
  audit: RecordAudit,
});
export type FirmSupplierRow = z.infer<typeof FirmSupplierRow>;
export const FirmSupplierList = listPageSchema(FirmSupplierRow.extend({ extra: ExtraCells }));
export type FirmSupplierList = z.infer<typeof FirmSupplierList>;

const SupplierFields = {
  name: z.string().trim().min(1).max(FIRM_NAME_MAX),
  inn: z
    .string()
    .trim()
    .regex(/^(\d{14})?$/, '14 цифр')
    .default(''),
  phone: z.string().trim().max(60).default(''),
  requisites: Note,
  note: Note,
};
export const FirmSupplierRequest = z.strictObject(SupplierFields);
export type FirmSupplierRequest = z.input<typeof FirmSupplierRequest>;
export const FirmSupplierEditRequest = z.strictObject({
  ...SupplierFields,
  version: RecordVersion,
});
export type FirmSupplierEditRequest = z.input<typeof FirmSupplierEditRequest>;

export const FirmSupplierCard = FirmSupplierRow.extend({
  overdue: Tyiyn,
  history: FirmHistory,
  /** Поставщик — ещё и клиент (тот же ИНН); долг за обслуживание — тому, кто его видит. */
  client: z.object({ id: Uuid, name: z.string(), debt: Tyiyn.nullable() }).nullable(),
  expenses: z.array(
    z.object({
      id: Uuid,
      month: Month,
      category: z.string(),
      status: z.enum(FIRM_EXPENSE_STATUSES),
      overdue: z.boolean(),
      dueOn: IsoDate.nullable(),
      amount: Tyiyn,
      left: Tyiyn,
    }),
  ),
  canEdit: z.boolean(),
});
export type FirmSupplierCard = z.infer<typeof FirmSupplierCard>;

export const FirmCategoryRow = z.object({
  id: Uuid,
  version: RecordVersion,
  name: z.string(),
  /** Значок вида: `exp:<код готовой статьи>`. */
  icon: z.string(),
  system: z.boolean(),
  hidden: z.boolean(),
  used: z.boolean(),
  /** Оплачено с начала учёта. */
  sum: Signed,
});
export type FirmCategoryRow = z.infer<typeof FirmCategoryRow>;
export const FirmCategoryList = listPageSchema(FirmCategoryRow.extend({ extra: ExtraCells }));
export type FirmCategoryList = z.infer<typeof FirmCategoryList>;
const CategoryName = z.string().trim().min(1).max(FIRM_CATEGORY_NAME_MAX);
export const FirmCategoryRequest = z.strictObject({ name: CategoryName });
export const FirmCategoryEditRequest = z.strictObject({
  version: RecordVersion,
  name: CategoryName.optional(),
  hidden: z.boolean().optional(),
});
export type FirmCategoryEditRequest = z.infer<typeof FirmCategoryEditRequest>;

export const FirmAccountRow = FirmAccount.extend({
  opening: Signed,
  balance: Signed,
  extra: ExtraCells,
});
export type FirmAccountRow = z.infer<typeof FirmAccountRow>;
export const FirmAccountList = listPageSchema(FirmAccountRow);
export type FirmAccountList = z.infer<typeof FirmAccountList>;

/* ───────────── Настройка учёта ───────────── */

const Percent = z.number().min(0).max(100);
/** Методы начисления с обычными суммами: процент — число, суммы — тыйыны. */
export const FirmMethods = z.strictObject({
  salary: z.strictObject({ on: z.boolean(), v: Tyiyn }),
  fee: z.strictObject({ on: z.boolean(), v: Percent }),
  cp: z.strictObject({ on: z.boolean(), v: Tyiyn }),
  rep: z.strictObject({
    on: z.boolean(),
    v: Tyiyn,
    /** Своя сумма по видам отчётов: код вида → сумма. */
    by: z.record(z.string().max(40), Tyiyn),
  }),
  prem: z.strictObject({ on: z.boolean() }),
});
export type FirmMethods = z.infer<typeof FirmMethods>;

export const FirmSettingsView = z.object({
  version: RecordVersion,
  month: Month,
  today: IsoDate,
  tariff: z.string(),
  tariffs: z.array(z.object({ id: z.string(), title: z.string() })),
  /** Виды отчётов организации: «Своя сумма для вида отчёта». */
  reportTypes: z.array(z.object({ code: z.string(), title: z.string() })),
  payDay: z.number().int().min(1).max(31),
  methods: FirmMethods,
  /** У кого назначен метод: выключить нельзя. */
  methodUse: z.record(z.string(), z.array(z.string())),
  accounts: z.array(FirmAccount.extend({ opening: Signed })),
  steps: z.array(z.enum(FIRM_SETUP_STEPS)),
  /** Есть закрытый месяц: дату начала менять нельзя. */
  hasClosed: z.boolean(),
  booksClosed: z.boolean(),
  /** Позже этого месяца начать нельзя: за него утверждён документ начисления. */
  maxMonth: Month,
  isOwner: z.boolean(),
});
export type FirmSettingsView = z.infer<typeof FirmSettingsView>;

export const FirmSettingsRequest = z.strictObject({
  version: RecordVersion,
  month: Month.optional(),
  tariff: z.string().min(1).max(60).optional(),
  payDay: z.number().int().min(1).max(31).optional(),
  methods: FirmMethods.optional(),
  openings: z
    .array(
      z.strictObject({
        account: FirmAccountKey,
        opening: Signed.refine((v) => Math.abs(v) <= MONEY_AMOUNT_MAX, 'Сумма слишком большая'),
      }),
    )
    .max(200)
    .optional(),
  /** Пройденный шаг настройки. */
  step: z.enum(FIRM_SETUP_STEPS).optional(),
});
export type FirmSettingsRequest = z.infer<typeof FirmSettingsRequest>;

/* ───────────── Выбор в «Приход» и «Расход», «Куда поступили» ───────────── */

export const FIRM_PICKS = ['fee', 'svc', 'bill', 'bon'] as const;
export const FirmPickQuery = z.object({ what: z.enum(FIRM_PICKS) });
/** Кому, за что или какой счёт: нажали — открылась форма. */
export const FirmPickList = z.object({
  items: z.array(
    z.object({
      kind: z.enum(['fee', 'svc', 'proj', 'bill', 'bon']),
      id: Uuid,
      title: z.string(),
      sub: z.string(),
      contractorId: Uuid.nullable(),
      due: IsoDate.nullable(),
      sum: Tyiyn,
      /** Бонус: сколько из остатка ещё у фирмы — со счёта или без движения. */
      firm: Signed,
    }),
  ),
});
export type FirmPick = z.infer<typeof FirmPickList>['items'][number];

/** Счета поля «Куда поступили» — без остатков: окно оплаты открывают и без прав «Учёта». */
export const FirmPayAccounts = z.object({
  items: z.array(z.object({ key: FirmAccountKey, name: z.string() })),
  /** Подставить: счёт «Основной» для обслуживания. */
  main: FirmAccountKey,
});
export type FirmPayAccounts = z.infer<typeof FirmPayAccounts>;
