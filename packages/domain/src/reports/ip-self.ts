import type { IsoDate } from '../common/dates';
import type { Tyiyn } from '../common/money';
import type { YearMonth } from '../common/months';
import type { ReportStatus } from './rules';

/*
 * Взнос ИП за себя (доработки 04.12.2026, ТЗ «Доработки 04.12.2026: взнос ИП за себя — расчёт 6 % от
 * среднемесячной зарплаты в «Сумме к уплате»», П1–П4; прототип v192 modules/kpi-tax.js: IPS_TYPES, ipsOn,
 * ipsPolis, ipsCalc, ipsTxt, ipsNotes). У ИП в окнах «Сумма к уплате» и «Сдан» отчётов «Соцфонд» (STI-161)
 * и «Взносы ИП (полис)» — строка «Взнос ИП за себя ≈ …»: ставка × среднемесячная зарплата района или
 * города по УГНС контрагента на первый день каждого месяца отчёта (справочник платформы «Среднемесячная
 * зарплата по районам и городам», П5). От показателей не зависит. Расчёт — подсказка, округление до сома.
 */

/** «Соцфонд» (STI-161): две части — «Сотрудники» по ФОТ и «ИП за себя» с галочкой. */
export const IP_SELF_SOCFUND_TYPE = 'soc';
/** «Страховые взносы ИП за себя (полис)». */
export const IP_SELF_POLIS_TYPE = 'socip';
/** Виды отчётов со строкой «Взнос ИП за себя» (прототип IPS_TYPES). */
export const IP_SELF_REPORT_TYPES: readonly string[] = [IP_SELF_SOCFUND_TYPE, IP_SELF_POLIS_TYPE];

/** Режим «Патент»: под строкой — пометка о полисе на срок патента (прототип ipsNotes). */
export const IP_SELF_PATENT_REGIME = 'РЕЖ-02';

/** Запись справочника «Среднемесячная зарплата по районам и городам». */
export interface AvgWageEntry {
  key: string;
  /** Район или город. */
  place: string;
  /** Коды УГНС, которые относятся к району или городу. */
  offices: readonly string[];
  /** «Действует с». */
  from: IsoDate;
  /** Сумма; null — значения ещё нет. */
  amount: Tyiyn | null;
  verify: boolean;
  active: boolean;
}

/** Ставка взноса ИП за себя с датой действия: проценты (6, 6.5). */
export interface IpSelfRateEntry {
  from: IsoDate;
  rate: number;
}

/**
 * Есть ли строка у отчёта (прототип ipsOn): контрагент — ИП, вид — «Соцфонд» или полис, у периода есть
 * месяцы, отчёт не «Не требуется» и не заменён уточнённым. Режим Админки строки не показывает — его
 * отчёты не открывают.
 */
export function ipSelfShown(input: {
  typeCode: string;
  ip: boolean;
  months: readonly YearMonth[];
  status: ReportStatus;
  superseded: boolean;
}): boolean {
  return (
    IP_SELF_REPORT_TYPES.includes(input.typeCode) &&
    input.ip &&
    input.months.length > 0 &&
    input.status !== 'not_required' &&
    !input.superseded
  );
}

/** Месяц расчёта: запись справочника и ставка, которые действуют на его первый день. */
interface IpSelfMonth {
  month: YearMonth;
  wage: AvgWageEntry & { amount: Tyiyn };
  rate: IpSelfRateEntry;
  /** Сумма месяца в сомах, без округления (как в прототипе). */
  som: number;
  /** Значения на год месяца нет — взято прошлогоднее. */
  old: boolean;
}

/** Часть подсказки: «6 % от 28 829 сом, г. Бишкек, с 01.01.2026», у периода из нескольких месяцев — «× N мес.». */
export interface IpSelfGroup {
  rate: number;
  wage: Tyiyn;
  place: string;
  from: IsoDate;
  months: number;
}

export type IpSelfResult =
  /** Резидент ПВТ или ПКИ: взнос считается иначе. */
  | { kind: 'resident' }
  /** УГНС у контрагента не указан. */
  | { kind: 'no_office' }
  /** Нет среднемесячной зарплаты для места на месяц. */
  | { kind: 'no_wage'; place: string; month: YearMonth }
  /** Нет ставки на месяц. */
  | { kind: 'no_rate'; month: YearMonth }
  | {
      kind: 'ok';
      /** Взнос за все месяцы, тыйыны, округлён до сома. */
      amount: Tyiyn;
      groups: IpSelfGroup[];
      /** Месяцев в расчёте. */
      months: number;
      /** Хоть одно значение справочника с пометкой «сверить». */
      verify: boolean;
      /** Значения на год отчёта нет: год месяца и год взятого значения. */
      old: { year: string; from: string } | null;
    };

/** Последняя запись с «Действует с» не позже даты (прототип `last`): при равных — первая по списку. */
function lastFrom<T extends { from: IsoDate }>(items: readonly T[], date: IsoDate): T | undefined {
  let best: T | undefined;
  for (const x of items) {
    if (x.from && x.from <= date && (!best || x.from > best.from)) best = x;
  }
  return best;
}

/**
 * Расчёт взноса ИП за себя по месяцам отчёта (прототип ipsCalc). `office` — УГНС контрагента (код и
 * краткое название; null — не указан), `resident` — у ИП статус резидента ПВТ или ПКИ.
 */
export function ipSelfCalc(input: {
  months: readonly YearMonth[];
  office: { code: string; shortName: string } | null;
  resident: boolean;
  wages: readonly AvgWageEntry[];
  rates: readonly IpSelfRateEntry[];
}): IpSelfResult {
  if (input.resident) return { kind: 'resident' };
  const office = input.office;
  if (!office) return { kind: 'no_office' };
  const own = input.wages.filter((w) => w.active && w.offices.includes(office.code));
  const rows: IpSelfMonth[] = [];
  for (const month of input.months) {
    const day = `${month}-01`;
    const wage = lastFrom(own, day);
    if (!wage || wage.amount === null) {
      return { kind: 'no_wage', place: wage ? wage.place : office.shortName, month };
    }
    const rate = lastFrom(input.rates, day);
    if (!rate) return { kind: 'no_rate', month };
    rows.push({
      month,
      wage: { ...wage, amount: wage.amount },
      rate,
      som: ((wage.amount / 100) * rate.rate) / 100,
      old: wage.from.slice(0, 4) < month.slice(0, 4),
    });
  }
  const groups = new Map<string, IpSelfGroup>();
  for (const r of rows) {
    const k = `${r.wage.key}|${r.rate.from}`;
    const g = groups.get(k);
    if (g) g.months++;
    else {
      groups.set(k, {
        rate: r.rate.rate,
        wage: r.wage.amount,
        place: r.wage.place,
        from: r.wage.from > r.rate.from ? r.wage.from : r.rate.from,
        months: 1,
      });
    }
  }
  const old = rows.find((r) => r.old);
  return {
    kind: 'ok',
    amount: Math.round(rows.reduce((a, r) => a + r.som, 0)) * 100,
    groups: [...groups.values()],
    months: rows.length,
    verify: rows.some((r) => r.wage.verify),
    old: old ? { year: old.month.slice(0, 4), from: old.wage.from.slice(0, 4) } : null,
  };
}

/**
 * Галочка «Учитывать взнос ИП за себя» у «Соцфонда» (прототип ipsChk): отмечена, если полис ИП не
 * назначен; у полиса галочки нет — взнос учитывается всегда.
 */
export const ipSelfCheckedByDefault = (typeCode: string, polis: boolean) =>
  typeCode !== IP_SELF_SOCFUND_TYPE || !polis;

/**
 * Кнопка «Подставить в сумму» в части «ИП за себя» (прототип ipsHtml): у полиса — всегда; у «Соцфонда» —
 * при отмеченной галочке, когда нет расчёта по сотрудникам: без основания «Есть наёмные сотрудники» —
 * кнопка (`fill`), с ним — подсказка вписать суммы по сотрудникам самим (`tip`), чтобы их не затереть.
 * Расчёт по сотрудникам есть — взнос подставляет его кнопка «…вместе со взносом ИП» (`none`).
 */
export function ipSelfFillMode(input: {
  typeCode: string;
  checked: boolean;
  employeesCalc: boolean;
  employees: boolean;
}): 'fill' | 'tip' | 'none' {
  if (input.typeCode !== IP_SELF_SOCFUND_TYPE) return 'fill';
  if (!input.checked || input.employeesCalc) return 'none';
  return input.employees ? 'tip' : 'fill';
}
