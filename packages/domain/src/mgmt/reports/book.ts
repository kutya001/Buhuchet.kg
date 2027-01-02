import type { IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import type { YearMonth } from '../../common/months';
import type { FirmMoveKind } from '../constants';
import type { RecurMove, RecurRule } from './schedule';

/*
 * «Учёт»: снимок данных фирмы, по которому считаются «Платёжный календарь», «Долги» и «Отчёты»
 * (доработки 01.01.2027, П12, И4, И5; прототип v229 modules/mgmt-core.js, mgmt-plan.js, mgmt-main.js).
 * Снимок собирает сервер в контексте организации; здесь — только расчёт. Суммы — целые тыйыны.
 */

/** Группа строки движения денег: оплаты клиентов, виды движений и `exp:<статья>` (прототип `maLedger`). */
type LedgerGroup = string;

/** Ссылка строки на запись, из которой она сложилась. */
export interface BookRef {
  kind: 'fee' | 'service' | 'project' | 'expense' | 'move' | 'pay' | 'paytax' | 'bonus';
  /** Номер записи: оплаты, расхода, движения; у услуг и проектов — услуги и проекта. */
  id: string;
  contractorId?: string | null;
}

/** Строка движения денег: сумма со знаком; счёта нет — «Без счёта». */
export interface BookLedgerRow {
  date: IsoDate;
  account: string | null;
  sum: Tyiyn;
  group: LedgerGroup;
  title: string;
  ref: BookRef;
}

/** Начисление за обслуживание за месяц, в том числе будущий (прототип `feeCharge`, `feeGot`, `feeDue`). */
export interface BookFeeMonth {
  month: YearMonth;
  charge: Tyiyn;
  got: Tyiyn;
  due: IsoDate;
  /** Весь остаток досчитан задним числом, и срок впереди: этот срок (прототип `feeLeftAt().due`). */
  soonDue: IsoDate | null;
}

export interface BookContractor {
  id: string;
  name: string;
  /** Месяцы с начислением больше нуля, по возрастанию. */
  fees: readonly BookFeeMonth[];
  /** Аванс за обслуживание, ещё не засчитанный. */
  advance: Tyiyn;
}

export interface BookPay {
  date: IsoDate;
  amount: Tyiyn;
  back: boolean;
}

export interface BookService {
  id: string;
  contractorId: string;
  name: string;
  date: IsoDate;
  amount: Tyiyn;
  pays: readonly BookPay[];
}

export interface BookProject {
  id: string;
  contractorId: string;
  name: string;
  plan: Tyiyn | null;
  endsOn: IsoDate | null;
  cancelled: boolean;
  pays: readonly BookPay[];
}

export interface BookCategory {
  id: string;
  name: string;
  /** Код служебной статьи: `pay`, `paytax`, `intern`, `bonus`, `bank`. */
  code: string | null;
  hidden: boolean;
}

export interface BookExpense {
  id: string;
  date: IsoDate;
  categoryId: string;
  supplierId: string | null;
  /** За какой месяц расход. */
  month: YearMonth;
  sum: Tyiyn;
  /** «Оплатить до»; null — оплачен сразу. */
  due: IsoDate | null;
  note: string;
  /** «Долг до начала учёта»: в прибыль не входит. */
  old: boolean;
  /** На сколько месяцев разложен расход вперёд, 1–12. */
  spread: number;
  recurringId: string | null;
  recurringKey: string | null;
  /** Плановая сумма раза на день оплаты. */
  plannedSum: Tyiyn | null;
  pays: readonly { date: IsoDate; sum: Tyiyn; advance: boolean }[];
}

export interface BookMove {
  id: string;
  kind: FirmMoveKind;
  date: IsoDate;
  sum: Tyiyn;
  fee: Tyiyn;
  note: string;
  recurringId: string | null;
  recurringKey: string | null;
  plannedSum: Tyiyn | null;
}

export interface BookRecurring extends RecurRule {
  id: string;
  dir: 'in' | 'out';
  /** 0 — «сумма по факту». */
  amount: Tyiyn;
  estimated: boolean;
  categoryId: string | null;
  move: RecurMove | null;
  supplierId: string | null;
  /** Счёт; null — «По факту». */
  account: string | null;
  name: string;
  note: string;
  active: boolean;
  /** Ключи пропущенных разов. */
  skipped: readonly string[];
}

/** Один человек документа начисления — только тем, у кого есть «Видеть зарплату всех». */
export interface BookPayPerson {
  id: string;
  name: string;
  left: Tyiyn;
  /** Выплачено больше начисленного: «Выдано лишнего», само не вычитается. */
  over: Tyiyn;
  /** Сколько стоит фирме. */
  cost: Tyiyn;
}

/**
 * Зарплата месяца одной суммой: по утверждённому документу или, пока его нет, — примерно (прототип
 * `maSheet`, `maBuild`). Месяцы — с начала учёта по текущий.
 */
export interface BookPayMonth {
  month: YearMonth;
  approved: boolean;
  /** В месяце есть кому платить (прототип `maInMonth`). */
  people: number;
  /** Начислено: сотрудники и отдельно стажёры. */
  gross: Tyiyn;
  internGross: Tyiyn;
  net: Tyiyn;
  /** Взносы работника, взносы фирмы, налог и доплата налога за счёт фирмы. */
  soc: Tyiyn;
  firm: Tyiyn;
  tax: Tyiyn;
  top: Tyiyn;
  /** Выплачено по месяцу авансом и зарплатой. */
  paid: Tyiyn;
  left: Tyiyn;
  over: Tyiyn;
  /** Поимённо; null — нет права «Видеть зарплату всех» или документ не утверждён. */
  rows: readonly BookPayPerson[] | null;
}

/** Взносы и налог с зарплаты к уплате (прототип `maPayTax`); `left` меньше нуля — переплата. */
export interface BookPayTax {
  kind: 'soc' | 'tax';
  month: YearMonth;
  sum: Tyiyn;
  left: Tyiyn;
  due: IsoDate;
}

export interface BookBonus {
  employeeId: string;
  name: string;
  balance: Tyiyn;
}

/** Оплата обслуживания или запись журнала бонусов по дате; сумма со знаком: возврат и списание — с минусом. */
export interface BookFeePay {
  contractorId: string;
  date: IsoDate;
  sum: Tyiyn;
}
export interface BookBonusEntry {
  employeeId: string;
  date: IsoDate;
  sum: Tyiyn;
}

/**
 * Зарплата по людям, месяцам и датам — для «Баланса» на конец любого месяца. Из расчёта имена и отдельные суммы
 * выходят только с `payView`: без него записи складываются по месяцам.
 */
export interface BookPayroll {
  /** «На руки» по утверждённым документам. */
  nets: readonly { personId: string; month: YearMonth; net: Tyiyn }[];
  outs: readonly { personId: string; month: YearMonth; date: IsoDate; sum: Tyiyn }[];
  /** «Удержать»: из зарплаты какого месяца удержано лишнее какого месяца. */
  held: readonly { personId: string; month: YearMonth; fromMonth: YearMonth; sum: Tyiyn }[];
  /** Взносы и налог утверждённых документов — целиком, с долей фирмы. */
  taxes: readonly { month: YearMonth; soc: Tyiyn; tax: Tyiyn }[];
  taxPayments: readonly { kind: 'soc' | 'tax'; month: YearMonth; date: IsoDate; sum: Tyiyn }[];
  /** Месяцы, у которых есть документ начисления, в том числе черновик. */
  sheets: ReadonlySet<YearMonth>;
}

export interface FirmBook {
  today: IsoDate;
  /** «Вести учёт с» — первое число месяца. */
  since: IsoDate;
  /** День выплаты зарплаты, 1–31. */
  payDay: number;
  /** Перенос срока с нерабочего дня (производственный календарь). */
  nextWorkingDay: (date: IsoDate) => IsoDate;
  /** Закрытые месяцы. */
  closed: ReadonlySet<YearMonth>;
  contractors: readonly BookContractor[];
  /** Имя любого контрагента, в том числе архивного и разового. */
  contractorNames: ReadonlyMap<string, string>;
  services: readonly BookService[];
  projects: readonly BookProject[];
  categories: readonly BookCategory[];
  suppliers: readonly { id: string; name: string }[];
  expenses: readonly BookExpense[];
  moves: readonly BookMove[];
  recurring: readonly BookRecurring[];
  ledger: readonly BookLedgerRow[];
  pay: readonly BookPayMonth[];
  payTax: readonly BookPayTax[];
  bonuses: readonly BookBonus[];
  /** Все оплаты обслуживания, в том числе до начала учёта. */
  feePays: readonly BookFeePay[];
  /** Начисленные и списанные бонусы, без ожидающих. */
  bonusLog: readonly BookBonusEntry[];
  payroll: BookPayroll;
  /** Имена сотрудников; пусто без права «Видеть зарплату всех». */
  people: ReadonlyMap<string, string>;
  /** Видны имена и суммы сотрудников (право «Видеть зарплату всех»). */
  payView: boolean;
}

export const sumOf = <T>(rows: readonly T[], f: (row: T) => Tyiyn): Tyiyn =>
  rows.reduce((a, x) => a + f(x), 0);

/** Получено: оплаты минус возвраты (прототип `sumPays`). */
export const paidOf = (pays: readonly BookPay[]): Tyiyn =>
  sumOf(pays, (p) => (p.back ? -p.amount : p.amount));

export const expensePaid = (e: Pick<BookExpense, 'pays'>): Tyiyn => sumOf(e.pays, (p) => p.sum);

/** Остаток долга по расходу (прототип `maExpLeft`). */
export const expenseLeft = (e: Pick<BookExpense, 'sum' | 'pays'>): Tyiyn =>
  Math.max(0, e.sum - expensePaid(e));

/** Аванс поставщику: переплаченное по счетам минус уже зачтённое (прототип `maSupAdv`). */
export function supplierAdvance(book: Pick<FirmBook, 'expenses'>, supplierId: string): Tyiyn {
  const own = book.expenses.filter((e) => e.supplierId === supplierId);
  return (
    sumOf(own, (e) => Math.max(0, expensePaid(e) - e.sum)) -
    sumOf(own, (e) =>
      sumOf(
        e.pays.filter((p) => p.advance),
        (p) => p.sum,
      ),
    )
  );
}

/** Доля расхода в месяце: расход вперёд раскладывается поровну, остаток — в последнем (прототип `maExpIn`). */
export function expenseIn(
  e: Pick<BookExpense, 'old' | 'spread' | 'month' | 'sum'>,
  month: YearMonth,
): Tyiyn {
  if (e.old) return 0;
  const n = e.spread > 1 ? e.spread : 1;
  const at = (m: YearMonth) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5));
  const k = at(month) - at(e.month);
  if (k < 0 || k >= n) return 0;
  const part = Math.round(e.sum / n);
  return k === n - 1 ? e.sum - part * (n - 1) : part;
}

export const categoryOf = (book: Pick<FirmBook, 'categories'>, id: string | null) =>
  book.categories.find((c) => c.id === id);

/** Служебная статья по коду; нет такой — сам код. */
export const categoryIdOf = (book: Pick<FirmBook, 'categories'>, code: string): string =>
  book.categories.find((c) => c.code === code)?.id ?? code;

export const supplierName = (book: Pick<FirmBook, 'suppliers'>, id: string | null): string =>
  (id && book.suppliers.find((s) => s.id === id)?.name) || '';

/** Сумма без нерабочих знаков: пусто пропускается. */
export const joinParts = (...parts: (string | null | undefined)[]): string =>
  parts.filter(Boolean).join(' · ');
