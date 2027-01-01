import { FirmAccountKey } from './mgmt-money';
import {
  BONUS_LOG_KINDS,
  BONUS_NOTE_MAX,
  HISTORY_ACTIONS,
  MONEY_AMOUNT_MAX,
  MONEY_HOLDER_KINDS,
  MONEY_NOTE_MAX,
  MONEY_OP_KINDS,
  MOVE_KINDS,
  OP_REASON_MAX,
  SERVICE_BONUS_LINES_MAX,
  SERVICE_DESCRIPTION_MAX,
  SERVICE_NAME_MAX,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordAudit, RecordVersion, Tyiyn, Uuid } from './common';
import { FeePaymentForm, FeePaymentRequest } from './fees';
import { listPageSchema } from './list';
import { ReceiptForm, ReceiptRequest } from './money';

/*
 * Остаток контрагента и окно финансовой операции (задача 2.20; ТЗ «Виртуальные счета сотрудников» →
 * «Остаток после оплаты», «Финансовые операции по контрагентам» → «Окно оплаты», «Обратные записи»,
 * «Счёт организации»; «Сотрудники» → вкладка «Счёт»; прототип modules/contractors.js `moneyOpDlg`,
 * `restDlg`, modules/finance.js `xferDlg`, `corrDlg`, modules/fin-op.js `opWin`, `opDelDlg`,
 * modules/staff.js — вкладка `acc`, ui/status-scale.js `waDlg({r})`). Суммы — тыйыны.
 */

/** Сумма больше нуля и не больше предела. */
const Positive = Tyiyn.refine((v) => v > 0, 'Введите сумму больше нуля').refine(
  (v) => v <= MONEY_AMOUNT_MAX,
  'Сумма слишком большая',
);
const Note = z.string().max(MONEY_NOTE_MAX);
const Reason = z.string().trim().min(1, 'Укажите причину').max(OP_REASON_MAX);

export const OperationIdParam = z.object({ id: Uuid });

/** «Списать в бонус» и «Вернуть остаток» (прототип moneyOpDlg): сумма, дата, причина или комментарий. */
export const WriteOffRequest = z.strictObject({
  kind: z.enum(['bonus', 'refund']),
  amount: Positive,
  date: IsoDate,
  note: Note.default(''),
});
export type WriteOffRequest = z.input<typeof WriteOffRequest>;

/** Записанная операция: к ней загружаются файлы и открывается её окно. */
export const OperationSaved = z.object({ id: Uuid });
export type OperationSaved = z.infer<typeof OperationSaved>;

/** Окно «Перевод на счёт сотрудника» (прототип xferDlg): сколько можно и кому. */
export const TransferForm = z.object({
  contractor: z.object({ id: Uuid, name: z.string() }),
  /** Не больше денег контрагента на счёте организации и не больше денег на счетах. */
  max: Tyiyn,
  /** «Кому»: активные сотрудники, кроме владельца; ответственный — по умолчанию. */
  targets: z.array(z.object({ id: Uuid, name: z.string(), responsible: z.boolean() })),
  today: IsoDate,
});
export type TransferForm = z.infer<typeof TransferForm>;

export const TransferRequest = z.strictObject({
  to: Uuid,
  amount: Positive,
  date: IsoDate,
  note: Note.default(''),
});
export type TransferRequest = z.input<typeof TransferRequest>;

/** «Обратная запись к поступлению» (прототип corrDlg): уменьшить или увеличить, с причиной. */
export const CorrectionRequest = z.strictObject({
  sign: z.enum(['-', '+']),
  amount: Positive,
  date: IsoDate,
  reason: Reason,
});
export type CorrectionRequest = z.input<typeof CorrectionRequest>;

/** «Удалить», «Отменить списание», «Отменить возврат»: причина обязательна. */
export const OperationDeleteRequest = z.strictObject({ reason: Reason });
export type OperationDeleteRequest = z.infer<typeof OperationDeleteRequest>;

/** Почему «Изменить», «Обратная запись» или «Удалить» нельзя: код и текст словаря. */
const Lock = z.object({ code: z.string(), text: z.string() }).nullable();

/** Кто и когда. */
const Audit = z.object({ name: z.string().nullable(), at: z.string() });

/** Отметки переноса другому контрагенту (версия 223, П7; прототип `movedTo`, `movedFrom`). */
export const MovedMarks = z.object({
  to: z.object({ id: Uuid.nullable(), contractor: z.string() }).nullable(),
  from: z.object({ id: Uuid.nullable(), contractor: z.string(), reason: z.string() }).nullable(),
});
export type MovedMarks = z.infer<typeof MovedMarks>;

/** Окно финансовой операции (прототип `opWin`): поля, как их вводили, и что с ней можно сделать. */
export const OperationWindow = z.object({
  id: Uuid,
  /** Версия записи: «Изменить» сохраняет её с ней (устаревшая — «запись изменена другим пользователем»). */
  version: RecordVersion,
  kind: z.enum(MONEY_OP_KINDS),
  /** Отметка «Изменена» (задача 2.22). */
  edited: z.boolean(),
  /** «Оплатил контрагент сам». */
  self: z.boolean(),
  date: IsoDate,
  /** Сумма; у обратной записи — со знаком; у поступления — вся сумма (тому, кто видит плату). */
  amount: Tyiyn,
  /** Поступление: на налоги, за обслуживание (0 — без права на плату), аванс. */
  receiptParts: z.object({ tax: Tyiyn, fee: Tyiyn, advance: Tyiyn }).nullable(),
  contractor: z.object({ id: Uuid, name: z.string(), archived: z.boolean() }),
  /** Отчёт оплаты и возврата по уточнённому. */
  report: z.object({ id: Uuid, label: z.string(), revision: z.number().int() }).nullable(),
  holder: z.object({ kind: z.enum(MONEY_HOLDER_KINDS), name: z.string().nullable() }),
  note: z.string(),
  allocations: z.array(z.object({ reportId: Uuid, label: z.string(), amount: Tyiyn })),
  feeAllocations: z.array(z.object({ month: z.string(), amount: Tyiyn })),
  /** Обратная запись — к какому поступлению. */
  receipt: z.object({ id: Uuid, date: IsoDate, total: Tyiyn }).nullable(),
  corrections: z.array(
    z.object({
      id: Uuid,
      date: IsoDate,
      note: z.string(),
      author: z.string().nullable(),
      amount: Tyiyn,
      deleted: z.boolean(),
    }),
  ),
  created: Audit,
  updated: Audit,
  deleted: z.object({ name: z.string().nullable(), at: z.string(), reason: z.string() }).nullable(),
  locks: z.object({ edit: Lock, del: Lock }),
  /** «Перенесена» (версия 223, П7): куда и откуда; `id` — если вторая операция сотруднику видна. */
  moved: MovedMarks,
  /** Удалить нельзя: деньги уже потрачены — и оплаты, которые сначала изменяют или удаляют. */
  deleteBlock: z
    .object({
      code: z.enum(['receipt_spent', 'correction_spent']),
      available: Tyiyn,
      amount: Tyiyn,
      payments: z.array(z.object({ id: Uuid, report: z.string(), date: IsoDate, amount: Tyiyn })),
    })
    .nullable(),
  /** Блок «Файлы»: источник файлов операции; null — у этого вида файлов нет или они выключены. */
  files: z.object({ kind: z.enum(['receipt', 'tax_payment', 'money_operation']) }).nullable(),
  history: z.array(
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
  ),
});
export type OperationWindow = z.infer<typeof OperationWindow>;

/* ───────────── «Перенести другому контрагенту» (версия 223, П7) ───────────── */

export const OperationMoveParams = z.object({ kind: z.enum(MOVE_KINDS), id: Uuid });
export const OperationMoveQuery = z.object({
  /** Выбранный контрагент: в ответе — «Куда ляжет», без списка контрагентов. */
  contractor: Uuid.optional(),
  account: z.string().max(64).optional(),
  target: Uuid.optional(),
});

/** Окно «Перенести другому контрагенту» (прототип `opMoveDlg`). */
export const OperationMoveForm = z.object({
  kind: z.enum(MOVE_KINDS),
  contractor: z.object({ id: Uuid, name: z.string() }),
  amount: Tyiyn,
  date: IsoDate,
  /** «Перенести нельзя»: почему и какие операции мешают. */
  block: z
    .object({
      code: z.string(),
      text: z.string(),
      ops: z.array(
        z.object({
          src: z.enum(['op', 'fee']),
          id: Uuid,
          kind: z.enum(['in', 'pay', 'bonus', 'refund', 'fee_back']),
          report: z.string().nullable(),
          date: IsoDate,
          amount: Tyiyn,
        }),
      ),
    })
    .nullable(),
  /** «Новый контрагент»; при выбранном — null. */
  contractors: z
    .array(z.object({ id: Uuid, name: z.string(), inn: z.string(), archived: z.boolean() }))
    .nullable(),
  /** «Куда ляжет» у выбранного контрагента. */
  plan: z
    .object({
      contractor: z.object({ id: Uuid, name: z.string(), archived: z.boolean() }),
      /** Контрагент получает деньги на другой счёт: где они лежат, куда он переводит, что выбрано. */
      account: z
        .object({
          current: z.string(),
          wanted: z.string(),
          value: z.string(),
          options: z.array(
            z.object({ key: z.string(), name: z.string().nullable(), responsible: z.boolean() }),
          ),
        })
        .nullable(),
      /** Услуги или проекты, куда помещается вся сумма. */
      targets: z.array(z.object({ id: Uuid, name: z.string(), left: Tyiyn.nullable() })).nullable(),
      target: Uuid.nullable(),
      lines: z.array(
        z.object({
          kind: z.enum(['report', 'month', 'target', 'advance']),
          /** Отчёт, месяц `ГГГГ-ММ`, услуга или проект; у аванса — пусто. */
          label: z.string(),
          amount: Tyiyn,
        }),
      ),
      problem: z.object({ code: z.string(), field: z.string(), text: z.string() }).nullable(),
    })
    .nullable(),
});
export type OperationMoveForm = z.infer<typeof OperationMoveForm>;

export const OperationMoveRequest = z.strictObject({
  contractorId: Uuid,
  account: z.string().max(64).nullable().default(null),
  target: Uuid.nullable().default(null),
  reason: Reason,
});
export type OperationMoveRequest = z.input<typeof OperationMoveRequest>;

/** Перенесено: новая операция — её окно открывается сразу. */
export const OperationMoved = z.object({
  id: Uuid,
  contractor: z.object({ id: Uuid, name: z.string() }),
});
export type OperationMoved = z.infer<typeof OperationMoved>;

/** Номер сотрудника в пути. */
export const AccountEmployeeParam = z.object({ id: Uuid });

/** Вкладка «Счёт» карточки сотрудника (прототип staff.js, `acc`). */
export const EmployeeAccount = z.object({
  balance: Tyiyn,
  received: Tyiyn,
  paid: Tyiyn,
  bonus: Tyiyn,
  /**
   * Плашка «Накоплено бонусов» (прототип v84 `bonusSum`): остаток бонусов сотрудника, сколько списано
   * и сколько начислено за разовые услуги.
   */
  bonuses: z.object({ bal: z.number().int(), out: Tyiyn, svc: Tyiyn }),
  rows: z.array(
    z.object({
      contractorId: Uuid,
      name: z.string(),
      received: Tyiyn,
      paid: Tyiyn,
      bonus: Tyiyn,
      rest: Tyiyn,
    }),
  ),
});
export type EmployeeAccount = z.infer<typeof EmployeeAccount>;

/** Остаток архивного контрагента (прототип restDlg): вернуть контрагенту или списать в бонус. */
export const ArchiveRestItem = z.object({
  id: Uuid,
  name: z.string(),
  paysTo: z.enum(['emp', 'org']),
  /** Где деньги: ответственный — у контрагента, который переводит деньги ему. */
  holder: z.string().nullable(),
  free: Tyiyn,
});
export type ArchiveRestItem = z.infer<typeof ArchiveRestItem>;

/** Окно «Напомнить в WhatsApp» о налоге по отчёту (прототип waDlg с `r`). */
export const TaxReminder = z.object({
  contractor: z.object({ id: Uuid, name: z.string() }),
  /** Номер контрагента; null — номера нет, отправить нельзя. */
  phone: z.string().nullable(),
  phoneText: z.string(),
  /** Текст по шаблону waTax без реквизитов: окно подставляет «{реквизиты}» по отметкам. */
  base: z.string(),
  /** Куда переводить: счета организации для налогов или реквизиты ответственного. */
  to: z.enum(['org', 'employee']),
  /** Ответственный — чьи реквизиты; null — у контрагента его нет. */
  holder: z.object({ id: Uuid, name: z.string(), self: z.boolean() }).nullable(),
  /**
   * Реквизиты ответственного скрыты: их видят только он сам, владелец и главный бухгалтер (решение
   * 27.10.2026, docs/deviations.md п. В-1 и В-25); `requisites` тогда пуст.
   */
  hidden: z.boolean(),
  requisites: z.array(
    z.object({
      id: Uuid,
      text: z.string(),
      bank: z.string(),
      number: z.string(),
      phone: z.boolean(),
      holder: z.string(),
      main: z.boolean(),
    }),
  ),
});
export type TaxReminder = z.infer<typeof TaxReminder>;

/* ───────────── Журнал «Финансовые операции по контрагентам» (задача 2.22) ───────────── */

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Месяц — ГГГГ-ММ');
const Flag = z.enum(['0', '1']).optional();

/** Вкладки журнала (прототип FIN_TABS): «Проекты и услуги» — разовые услуги (позже и транши проектов). */
export const FIN_JOURNAL_TAB_IDS = ['all', 'tax', 'fee', 'proj', 'wo'] as const;

/** Вкладка журнала и «Показать удалённые». */
export const FinJournalParams = z.object({
  tab: z.enum(FIN_JOURNAL_TAB_IDS).default('all'),
  deleted: Flag,
});

/** «Журнал поступлений»: «Показать удалённые». */
export const ReceiptJournalParams = z.object({ deleted: Flag });

/**
 * Строка журнала (прототип finRows): операция по счёту контрагента, оплата за обслуживание, разовая
 * услуга или оплата по проекту — транш (`pt`).
 */
export const FinJournalRow = z.object({
  key: z.string(),
  src: z.enum(['op', 'fee', 'svc', 'pt']),
  id: Uuid,
  kind: z.string(),
  self: z.boolean(),
  contractor: z.object({ id: Uuid, name: z.string() }),
  date: IsoDate,
  /** Сумма без знака; со знаком — `signed` (расход с минусом, у обратной записи — её знак). */
  amount: Tyiyn,
  signed: z.number().int(),
  what: z.string(),
  deleted: z.boolean(),
  edited: z.boolean(),
  acc: z.object({ kind: z.enum(MONEY_HOLDER_KINDS), name: z.string().nullable() }),
  by: z.string().nullable(),
  files: z.number().int().nonnegative(),
  rep: z.string().nullable(),
  per: z.string().nullable(),
  note: z.string(),
  /** Возврат аванса за обслуживание или по проекту (версия 223, П8). */
  back: z.boolean(),
  /** Перенесена другому контрагенту (версия 223, П7): метка «перенесена». */
  moved: z.boolean(),
  /** Оплата за обслуживание — часть общего поступления. */
  receiptPart: z.boolean(),
  /**
   * Разовая услуга (прототип finCols `st`, svcActions): статус оплаты, получено и почему нельзя
   * «Записать оплату»; у остальных строк — null.
   */
  service: z
    .object({
      status: z.enum(['unpaid', 'partial', 'paid']),
      paid: Tyiyn,
      /** Возвращено по услуге (версия 223, П8): метка «возврат». */
      back: Tyiyn,
      pay: Lock,
    })
    .nullable(),
  /** Проект транша (столбец «Проект», «Открыть источник» — карточка проекта); у остальных — null. */
  project: z.object({ id: Uuid, name: z.string() }).nullable(),
  /** «Открыть источник»: отчёт оплаты налога, общее поступление оплаты за обслуживание. */
  reportId: Uuid.nullable(),
  receipt: z.object({ id: Uuid, total: Tyiyn, date: IsoDate }).nullable(),
  /** Меню строки: почему нельзя «Изменить» и «Удалить» (прототип `opLock`); null — можно. */
  locks: z.object({ edit: Lock, del: Lock }),
  audit: RecordAudit,
});
export type FinJournalRow = z.infer<typeof FinJournalRow>;

/** Строка «Журнала поступлений» (прототип renderJournal). */
export const ReceiptJournalRow = z.object({
  id: Uuid,
  contractor: z.object({ id: Uuid, name: z.string() }),
  date: IsoDate,
  total: Tyiyn,
  tax: Tyiyn,
  /** Часть за обслуживание; null — плата не видна. */
  fee: Tyiyn.nullable(),
  distributed: Tyiyn,
  advance: Tyiyn,
  lines: z.number().int().nonnegative(),
  alloc: z.string().nullable(),
  corrections: z.number().int().nullable(),
  /** На налоги уже потрачено (прототип `inMin`). */
  spent: Tyiyn,
  deleted: z.boolean(),
  edited: z.boolean(),
  files: z.number().int().nonnegative(),
  by: z.string().nullable(),
  note: z.string(),
  holder: z.object({ kind: z.enum(MONEY_HOLDER_KINDS), name: z.string().nullable() }),
  audit: RecordAudit,
  /** Замки «Изменить», «Обратная запись» и «Удалить» в меню строки (прототип opActs). */
  locks: z.object({ edit: Lock, del: Lock }),
});
export type ReceiptJournalRow = z.infer<typeof ReceiptJournalRow>;

/** Плашки модуля за текущий месяц (прототип renderFin); null — группа не видна. */
export const FinSummary = z.object({
  month: Month,
  tax: z.object({ received: Tyiyn, paid: Tyiyn }).nullable(),
  fee: Tyiyn.nullable(),
  /** «Проекты и разовые услуги»: получено за месяц; `open` — неоплаченных услуг (счётчик вкладки). */
  proj: z.object({ received: Tyiyn, open: z.number().int().nonnegative() }).nullable(),
  wo: Tyiyn.nullable(),
});
export type FinSummary = z.infer<typeof FinSummary>;

/** Строка вкладки «Списания в бонус» (прототип staff.js, `bonus`). */
export const BonusRow = z.object({
  id: Uuid,
  date: IsoDate,
  contractor: z.object({ id: Uuid, name: z.string() }),
  holder: z.object({ kind: z.enum(MONEY_HOLDER_KINDS), name: z.string().nullable() }),
  amount: Tyiyn,
  note: z.string(),
  by: z.string().nullable(),
  /** Меню строки: почему нельзя «Изменить» и «Отменить списание»; null — можно. */
  locks: z.object({ edit: Lock, del: Lock }),
  audit: RecordAudit,
});
export type BonusRow = z.infer<typeof BonusRow>;

/** Закрытые месяцы и «Закрыть <прошлый месяц>» (прототип staff.js: `CLOSED`, `bg-close`). */
export const ClosedMonths = z.object({
  closed: z.array(Month),
  /**
   * Какой месяц закрывает кнопка: самый ранний незакрытый прошлый (П13 аудита 06.12); все закрыты —
   * прошлый месяц, `canClose` — нет.
   */
  toClose: Month,
  /** Кнопка «Закрыть …»: право «Списывать остаток в бонус» и область «Все» финансовых операций. */
  canClose: z.boolean(),
  /** Списаний за этот месяц — для подтверждения. */
  bonuses: z.object({ count: z.number().int().nonnegative(), amount: Tyiyn }),
});
export type ClosedMonths = z.infer<typeof ClosedMonths>;

export const CloseMonthRequest = z.strictObject({ month: Month });
export type CloseMonthRequest = z.infer<typeof CloseMonthRequest>;

/** Счёт в окне изменения: `org` или сотрудник. */
const EditAccount = z.object({
  key: z.string(),
  name: z.string().nullable(),
  responsible: z.boolean(),
});

/** Окно «Изменить: …» (прототип opEditDlg). */
export const OperationEditForm = z.object({
  id: Uuid,
  version: RecordVersion,
  kind: z.enum(MONEY_OP_KINDS),
  self: z.boolean(),
  contractor: z.object({ id: Uuid, name: z.string() }),
  /** Обратная запись: «Уменьшить» или «Увеличить». */
  sign: z.enum(['-', '+']).nullable(),
  amount: Tyiyn,
  date: IsoDate,
  holder: z.string(),
  note: z.string(),
  /** «Счёт» или «Кому»; null — у этого вида счёта нет. */
  accounts: z.array(EditAccount).nullable(),
  /** «Не больше …» у суммы; null — без предела. */
  max: Tyiyn.nullable(),
  /** Обратная запись: уменьшить — не больше этого. */
  available: Tyiyn,
  /**
   * «Добавить файлы» (прототип opEditDlg): сколько файлов уже приложено; null — «Файлы в карточках»
   * выключены.
   */
  files: z.number().int().nonnegative().nullable(),
  today: IsoDate,
});
export type OperationEditForm = z.infer<typeof OperationEditForm>;

const EditReason = z.string().max(OP_REASON_MAX).default('');

export const OperationEditRequest = z.strictObject({
  version: RecordVersion,
  amount: Positive,
  sign: z.enum(['-', '+']).optional(),
  date: IsoDate,
  holder: z.string().max(40).optional(),
  note: Note.default(''),
  reason: EditReason,
});
export type OperationEditRequest = z.input<typeof OperationEditRequest>;

/** Сохранено: `changed` — false, если ничего не менялось («Без изменений»). */
export const OperationEdited = z.object({ changed: z.boolean() });
export type OperationEdited = z.infer<typeof OperationEdited>;

/** Окно «Изменить поступление» (прототип inDlg с `edit`): форма поступления и то, что было введено. */
export const ReceiptEditForm = ReceiptForm.extend({
  edit: z.object({
    id: Uuid,
    version: RecordVersion,
    /** Общая сумма: с платой — тому, кто её видит. */
    total: Tyiyn,
    date: IsoDate,
    rows: z.array(z.object({ reportId: Uuid, amount: Tyiyn })),
    /** Части за обслуживание; null — плата не видна. */
    fee: z.array(z.object({ month: Month, amount: Tyiyn })).nullable(),
    holder: z.string(),
    accounts: z.array(EditAccount),
    /** Уже потрачено на налоги и оплаты, которые мешают уменьшить сильнее (прототип `inEditNote`). */
    spent: z
      .object({
        min: Tyiyn,
        payments: z.array(z.object({ id: Uuid, report: z.string(), date: IsoDate, amount: Tyiyn })),
      })
      .nullable(),
    files: z.number().int().nonnegative(),
  }),
});
export type ReceiptEditForm = z.infer<typeof ReceiptEditForm>;

/** Новые файлы окно изменения загружает к поступлению отдельно, после сохранения. */
export const ReceiptEditRequest = ReceiptRequest.omit({ files: true, requestKey: true }).extend({
  version: RecordVersion,
  holder: z.string().max(40),
  reason: EditReason,
});
export type ReceiptEditRequest = z.input<typeof ReceiptEditRequest>;

/** Окно оплаты за обслуживание (прототип opWin с `src:'fee'`). */
export const FeePaymentWindow = z.object({
  id: Uuid,
  version: RecordVersion,
  contractor: z.object({ id: Uuid, name: z.string(), archived: z.boolean() }),
  date: IsoDate,
  amount: Tyiyn,
  /** Возврат аванса (версия 223, П8): «Возврат аванса», «С какого счёта». */
  back: z.boolean(),
  allocation: z.array(z.object({ month: Month, amount: Tyiyn })),
  /** «Куда поступили»: подпись и вид (владельцу — значок человека, как в прототипе). */
  to: z.string(),
  toOwner: z.boolean(),
  note: z.string(),
  edited: z.boolean(),
  /** Часть общего поступления. */
  receipt: z.object({ id: Uuid, date: IsoDate, total: Tyiyn }).nullable(),
  created: Audit,
  updated: Audit,
  deleted: z.object({ name: z.string().nullable(), at: z.string(), reason: z.string() }).nullable(),
  locks: z.object({ edit: Lock, del: Lock }),
  /** «Перенесена» (версия 223, П7): куда и откуда; `id` — если вторая операция сотруднику видна. */
  moved: MovedMarks,
  /** «Изменить» у части поступления открывает окно поступления. */
  editReceipt: z.boolean(),
  files: z.boolean(),
  history: OperationWindow.shape.history,
});
export type FeePaymentWindow = z.infer<typeof FeePaymentWindow>;

export const FeePaymentIdParam = z.object({ id: Uuid });

/** Окно «Изменить оплату за обслуживание» (прототип feePayDlg с `edit`). */
export const FeePaymentEditForm = FeePaymentForm.extend({
  edit: z.object({
    id: Uuid,
    version: RecordVersion,
    date: IsoDate,
    to: z.string(),
    note: z.string(),
    files: z.number().int().nonnegative(),
  }),
  /** Возврат аванса (версия 223, П8): сумма не больше этого; месяцев нет, `to` — «С какого счёта». */
  refundMax: Tyiyn.nullable(),
});
export type FeePaymentEditForm = z.infer<typeof FeePaymentEditForm>;

/** Новые файлы окно изменения загружает к оплате отдельно, после сохранения. */
export const FeePaymentEditRequest = FeePaymentRequest.omit({
  files: true,
  requestKey: true,
}).extend({
  version: RecordVersion,
  reason: EditReason,
});
export type FeePaymentEditRequest = z.input<typeof FeePaymentEditRequest>;

/* ───────────── Разовые услуги (задача 2.22) ───────────── */

export const ServiceIdParam = z.object({ id: Uuid });

/** Окно «Разовая услуга» (прототип serviceDlg): контрагенты, исполнители, кто по умолчанию. */
export const ServiceForm = z.object({
  /**
   * «Контрагент»: в области «Проекты контрагентов», не в архиве; разовый — с пометкой; `inn` — для
   * поиска в списке (прототип v93).
   */
  contractors: z.array(
    z.object({ id: Uuid, name: z.string(), inn: z.string(), oneOff: z.boolean() }),
  ),
  /** «Исполнитель»: действующие сотрудники. */
  performers: z.array(z.object({ id: Uuid, name: z.string() })),
  /** Исполнитель по умолчанию: ответственный контрагента или сам сотрудник. */
  performer: Uuid.nullable(),
  today: IsoDate,
  /** Блок «Бонусы сотрудникам» (прототип v84): есть право «Списывать остаток в бонус». */
  canBonus: z.boolean(),
});
export type ServiceForm = z.infer<typeof ServiceForm>;

export const ServiceFormQuery = z.object({ contractorId: Uuid.optional() });

const ServiceFields = {
  /** Название, дата и стоимость проверяет сервер — отказ у поля, текстом прототипа. */
  name: z.string().max(SERVICE_NAME_MAX),
  date: IsoDate,
  amount: Tyiyn.refine((v) => v <= MONEY_AMOUNT_MAX, 'Сумма слишком большая'),
  performerId: Uuid.nullable(),
  description: z.string().max(SERVICE_DESCRIPTION_MAX).default(''),
  /**
   * «Бонусы сотрудникам» (прототип v84): строки «сотрудник — сумма»; только с правом «Списывать
   * остаток в бонус». Не передано — бонусы не меняются.
   */
  bonuses: z
    .array(z.strictObject({ employeeId: Uuid, amount: Tyiyn }))
    .max(SERVICE_BONUS_LINES_MAX)
    .optional(),
};

/** «Добавить услугу»: файлы окно загрузит к услуге после ответа (`files` — сколько). */
export const ServiceRequest = z.strictObject({
  contractorId: Uuid,
  ...ServiceFields,
  paidNow: z.boolean().default(false),
  /** «Куда поступили» у «Оплачено сразу»: счёт фирмы — при включённом «Управленческом учёте». */
  account: FirmAccountKey.optional(),
  files: z.number().int().nonnegative().max(50).default(0),
});
export type ServiceRequest = z.input<typeof ServiceRequest>;

/** «Сохранить» в окне «Изменить разовую услугу»: причина — если меняются контрагент, стоимость или дата. */
export const ServiceEditRequest = z.strictObject({
  version: RecordVersion,
  /** Другой контрагент — пока у услуги нет оплат (версия 223, П9); не передан — прежний. */
  contractorId: Uuid.optional(),
  ...ServiceFields,
  reason: EditReason,
});
export type ServiceEditRequest = z.input<typeof ServiceEditRequest>;

export const ServiceSaved = z.object({ id: Uuid });
export type ServiceSaved = z.infer<typeof ServiceSaved>;

const ServiceHistory = z.array(
  z.object({
    id: z.number().int(),
    at: z.string(),
    actor: z.string().nullable(),
    action: z.enum(HISTORY_ACTIONS),
    /** Запись об оплате (её номер) или о самой услуге (null). */
    paymentId: Uuid.nullable(),
    changes: z.array(
      z.object({ field: z.string(), from: z.unknown().optional(), to: z.unknown().optional() }),
    ),
    reason: z.string().nullable(),
  }),
);

/** Карточка разовой услуги (прототип serviceCard, svcActions). */
export const ServiceCard = z.object({
  id: Uuid,
  version: RecordVersion,
  contractor: z.object({ id: Uuid, name: z.string(), archived: z.boolean() }),
  name: z.string(),
  date: IsoDate,
  amount: Tyiyn,
  paid: Tyiyn,
  status: z.enum(['unpaid', 'partial', 'paid']),
  performer: z.object({ id: Uuid, name: z.string().nullable() }).nullable(),
  description: z.string(),
  edited: z.boolean(),
  created: Audit,
  updated: Audit,
  deleted: z.object({ name: z.string().nullable(), at: z.string(), reason: z.string() }).nullable(),
  /**
   * Действующие оплаты: дата, кто записал, названия файлов (без права смотреть файлы — пусто), сумма,
   * отметка «изменена».
   */
  payments: z.array(
    z.object({
      id: Uuid,
      date: IsoDate,
      amount: Tyiyn,
      /** Возврат по услуге (версия 223, П8): сумма положительная, из полученного вычитается. */
      back: z.boolean(),
      edited: z.boolean(),
      by: z.string().nullable(),
      files: z.array(z.string()),
      locks: z.object({ edit: Lock, del: Lock }),
    }),
  ),
  /** Почему нельзя «Изменить», «Удалить», «Записать оплату» (прототип svcActions, `opLock`). */
  locks: z.object({ edit: Lock, del: Lock, pay: Lock }),
  /** «Возврат по услуге» (версия 223, П8): право «Вести проекты», по услуге что-то получено. */
  canRefund: z.boolean(),
  today: IsoDate,
  /** Блок «Файлы»: «Файлы в карточках» включены и есть право «Просматривать файлы». */
  files: z.boolean(),
  /**
   * «Бонусы сотрудникам» (прототип v84 и v87): строки, которые видит сотрудник (с правом «Списывать
   * остаток в бонус» или «Сотрудники и роли» — все, иначе только свои), их сумма и день начисления —
   * услуга оплачена полностью; null — ждут оплаты. Нет видимых строк — null.
   */
  bonuses: z
    .object({
      total: Tyiyn,
      on: IsoDate.nullable(),
      /** `name` — полное ФИО (карточка), `short` — краткое имя (окно «Изменить»). */
      lines: z.array(
        z.object({ employeeId: Uuid, name: z.string(), short: z.string(), amount: Tyiyn }),
      ),
    })
    .nullable(),
  history: ServiceHistory,
});
export type ServiceCard = z.infer<typeof ServiceCard>;

/** «Записать оплату» (прототип svcPay → tranchDlg): файлы окно загрузит к оплате после ответа. */
export const ServicePaymentRequest = z.strictObject({
  amount: Positive,
  date: IsoDate,
  note: Note.default(''),
  files: z.number().int().nonnegative().max(50).default(0),
  /**
   * Ключ повтора от окна (аудит 06.12, Н-4 и Н-82): повтор с тем же ключом не пишет вторую запись, а
   * отвечает первой; ключ в ответах и истории не возвращается.
   */
  requestKey: Uuid.optional(),
  /** «Куда поступили»: счёт фирмы (`FirmAccountKey`) — при включённом «Управленческом учёте». */
  account: FirmAccountKey.optional(),
});
export type ServicePaymentRequest = z.input<typeof ServicePaymentRequest>;

/** «Возврат по услуге» (версия 223, П8): причина обязательна — сервер откажет у поля. */
export const ServiceRefundRequest = ServicePaymentRequest.omit({
  note: true,
  account: true,
}).extend({
  reason: Note,
});
export type ServiceRefundRequest = z.input<typeof ServiceRefundRequest>;

/** Окно оплаты разовой услуги (прототип opWin с `src: 'sp'`) и данные для «Изменить». */
export const ServicePaymentWindow = z.object({
  id: Uuid,
  version: RecordVersion,
  contractor: z.object({ id: Uuid, name: z.string(), archived: z.boolean() }),
  service: z.object({ id: Uuid, name: z.string(), amount: Tyiyn, paid: Tyiyn }),
  date: IsoDate,
  amount: Tyiyn,
  /** Возврат по услуге (версия 223, П8). */
  back: z.boolean(),
  note: z.string(),
  edited: z.boolean(),
  created: Audit,
  updated: Audit,
  deleted: z.object({ name: z.string().nullable(), at: z.string(), reason: z.string() }).nullable(),
  /** Удалена сама услуга: оплата в итоги не входит. */
  serviceDeleted: z.boolean(),
  locks: z.object({ edit: Lock, del: Lock }),
  /** «Перенесена» (версия 223, П7): куда и откуда; `id` — если вторая операция сотруднику видна. */
  moved: MovedMarks,
  /** «Изменить»: сумма не больше этого (прототип `opMax` для `sp`). */
  max: Tyiyn,
  /** Не меньше этого: у возврата, после которого клиент заплатил снова; тогда его нельзя и удалить (0 — можно). */
  min: Tyiyn,
  /** Сколько файлов уже приложено; null — блока «Файлы» нет. */
  files: z.number().int().nonnegative().nullable(),
  today: IsoDate,
  history: ServiceHistory,
});
export type ServicePaymentWindow = z.infer<typeof ServicePaymentWindow>;

export const ServicePaymentEditRequest = z.strictObject({
  version: RecordVersion,
  amount: Positive,
  date: IsoDate,
  note: Note.default(''),
  reason: EditReason,
});
export type ServicePaymentEditRequest = z.input<typeof ServicePaymentEditRequest>;

/* ───────────── Бонусы сотрудников (прототип v84 и v87, docs/deviations.md п. О-75) ───────────── */

const BonusSums = {
  /** Из остатков контрагентов. */
  cp: Tyiyn,
  /** За разовые услуги, оплаченные полностью. */
  svc: Tyiyn,
  /** Ожидает оплаты услуг: в остаток не входит. */
  wait: Tyiyn,
  /** Списано. */
  out: Tyiyn,
  /** Остаток бонусов. */
  bal: z.number().int(),
};

/** Плашки «Бонусов» → «Остатки» и что можно делать. */
export const BonusSummary = z.object({
  ...BonusSums,
  /** «Списать бонус» и «Отменить списание»: право «Списывать остаток в бонус». */
  canOut: z.boolean(),
  /** Раздел «Остатки контрагентов»: прежний отчёт о списаниях с закрытием месяца. */
  contractors: z.boolean(),
});
export type BonusSummary = z.infer<typeof BonusSummary>;

/** Строка «Остатков» (прототип: сетка `bonus-bal`). */
export const BonusBalanceRow = z.object({
  id: Uuid,
  fullName: z.string(),
  role: z.string(),
  active: z.boolean(),
  ...BonusSums,
});
export type BonusBalanceRow = z.infer<typeof BonusBalanceRow>;
export const BonusBalanceList = listPageSchema(BonusBalanceRow);

/** Запись журнала «Начисления и списания» (прототип `bonusLog`). */
export const BonusLogRow = z.object({
  id: z.string(),
  kind: z.enum(BONUS_LOG_KINDS),
  date: IsoDate,
  employee: z.object({ id: Uuid, name: z.string() }),
  /** Со знаком: списание — с минусом. */
  amount: z.number().int(),
  /** Контрагент и основание — только тому, кто видит услугу или операцию. */
  contractor: z.object({ id: Uuid, name: z.string() }).nullable(),
  what: z.string(),
  by: z.string().nullable(),
  /** «Открыть услугу», «Открыть операцию», «Отменить списание». */
  serviceId: Uuid.nullable(),
  operationId: Uuid.nullable(),
  writeoff: z.object({ id: Uuid, version: RecordVersion }).nullable(),
});
export type BonusLogRow = z.infer<typeof BonusLogRow>;
export const BonusLogList = listPageSchema(BonusLogRow);

/** Журнал одного сотрудника — окно «Бонусы: начисления и списания». */
export const BonusLogQuery = z.object({ employeeId: Uuid.optional() });

export const BonusEmployeeParam = z.object({ id: Uuid });

/** Окно сотрудника (прототип `bonusEmpDlg`) и «Списать бонус» (`bonusOutDlg`). */
export const BonusEmployee = z.object({
  id: Uuid,
  fullName: z.string(),
  ...BonusSums,
  canOut: z.boolean(),
  today: IsoDate,
});
export type BonusEmployee = z.infer<typeof BonusEmployee>;

/** «Списать бонус»: сумму, дату и основание проверяет сервер — отказ у поля, текстом прототипа. */
export const BonusOutRequest = z.strictObject({
  amount: Tyiyn,
  date: IsoDate,
  note: z.string().max(BONUS_NOTE_MAX),
  /** С какого счёта фирмы выдан — при включённом «Управленческом учёте». */
  account: FirmAccountKey.optional(),
});
export type BonusOutRequest = z.input<typeof BonusOutRequest>;

export const BonusOutSaved = z.object({ id: Uuid, balance: z.number().int() });
export type BonusOutSaved = z.infer<typeof BonusOutSaved>;

export const BonusWriteoffParam = z.object({ id: Uuid });

/** «Отменить списание». */
export const BonusUndoRequest = z.strictObject({ version: RecordVersion });
export type BonusUndoRequest = z.infer<typeof BonusUndoRequest>;
