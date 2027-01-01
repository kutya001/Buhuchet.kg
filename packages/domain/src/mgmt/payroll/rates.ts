import type { Tyiyn } from '../../common/money';
import { socfundCapAt, socfundCapSom, type SocfundTariff } from '../../contractors/socfund';
import type { YearMonth } from '../../common/months';
import type { PayHold, PayKind, PayYearBefore } from './types';

/*
 * ВСЕ ставки и пределы зарплаты — в этом файле: налоговый консультант сверяет их с законом, правка — здесь
 * и в тесте `rates.test.ts`. Взносы и предельная база — из справочника «Тарифы Соцфонда», средняя зарплата —
 * из справочника «Среднемесячная зарплата».
 */

/** Обычный вычет работника в месяц: 1 000 сом (НК КР). */
export const PAY_DEDUCTION: Tyiyn = 1_000_00;
/** Договор действовал в месяце меньше стольких дней — обычного вычета нет (НК ст. 200 ч. 7). */
export const PAY_DEDUCTION_MIN_DAYS = 15;
/** Удержать лишне выданное — не больше этой доли от «на руки» месяца (ТК ст. 96 ч. 4). */
export const PAY_WITHHOLD_SHARE = 0.2;
/** Счётную ошибку удерживают не позже стольких месяцев со дня выплаты (ТК ст. 96 ч. 3). */
export const PAY_WITHHOLD_MONTHS = 1;
/** Подоходный налог. */
export const PAY_INCOME_TAX = 0.1;
/** Среднее число календарных дней месяца для среднего заработка (ТК ст. 95). */
export const PAY_AVG_DAYS = 29.6;
/** За сколько прошлых месяцев берётся средний заработок (ТК ст. 95). */
export const PAY_AVG_MONTHS = 3;
/** Дней отпуска за год (ТК ст. 68). */
export const PAY_VACATION_DAYS = 28;
/** Часов в рабочем дне на полной ставке. */
export const PAY_DAY_HOURS = 8;
/** Число следующего месяца, до которого платят налог и взносы. */
export const PAY_TAX_DUE_DAY = 20;
/** День выплаты зарплаты, пока фирма не задала свой. */
export const PAY_DAY_DEFAULT = 5;
/** Доля оклада в ведомости на аванс, %. */
export const PAY_ADVANCE_PERCENT = 40;

/** Ставки месяца (прототип `maRates`). */
export interface PayRates {
  /** Доля взносов фирмы. */
  firm: number;
  /** Доля взносов работника. */
  emp: number;
  /** Предельная база взносов; null — предела нет. */
  cap: Tyiyn | null;
  /** Среднемесячная зарплата района фирмы (поле «полная», где оно есть); 0 — нет в справочнике. */
  avgWage: Tyiyn;
}

const percentOf = (tariff: Pick<SocfundTariff, 'parts'> | null, payer: RegExp): number => {
  const part = tariff?.parts.find((p) => payer.test(p.payer));
  return part ? (Number.parseFloat(part.rate.replace(',', '.')) || 0) / 100 : 0;
};

/** Ставки месяца по тарифу фирмы и средней зарплате района. */
export function payRates(
  tariff: Pick<SocfundTariff, 'parts' | 'caps'> | null,
  month: YearMonth,
  avgWage: Tyiyn,
): PayRates {
  const cap = socfundCapSom(socfundCapAt(tariff, month));
  return {
    firm: percentOf(tariff, /работодатель/i),
    emp: percentOf(tariff, /работник/i),
    cap: cap ? Math.round(cap * 100) : null,
    avgWage,
  };
}

/** Без удержаний: стажёр и исполнитель с ИП или патентом. */
export const payFree = (kind: PayKind): boolean => kind === 'st' || kind === 'ip';

/**
 * Округление до тыйына — один раз на каждую сумму, как `maR2` прототипа. Сначала снимается погрешность
 * двоичной дроби (0,1 + 0,2), чтобы половина тыйына округлялась одинаково.
 */
export const payRound = (tyiyn: number): Tyiyn => Math.round(Number(tyiyn.toPrecision(14))) + 0;

/** Отработанная часть месяца и прошлые месяцы года — от них зависят средняя зарплата и доплата. */
export interface PayHoldOptions {
  /** Больничный внутри начисленного. */
  sick?: Tyiyn;
  extraDeduction?: Tyiyn;
  /** Доля ставки. */
  rate?: number;
  /** Отработанная доля месяца, 0–1. */
  share?: number;
  /** Сколько календарных дней месяца действовал договор. */
  contractDays?: number;
  noAvg?: boolean;
  before?: PayYearBefore;
}

/** Вычет месяца: у совместителя и при договоре короче 15 дней обычного вычета нет (НК ст. 200 ч. 7). */
export const payDeduction = (
  kind: PayKind,
  o: Pick<PayHoldOptions, 'extraDeduction' | 'contractDays'>,
): Tyiyn =>
  (kind === 'sov' || (o.contractDays ?? 31) < PAY_DEDUCTION_MIN_DAYS ? 0 : PAY_DEDUCTION) +
  (o.extraDeduction ?? 0);

/**
 * Взносы, налог, «Доплата налога за счёт фирмы», на руки, стоит фирме («Правила v229, часть 8», Т1–Т5):
 * - база налога = начислено без больничного − взносы работника − вычеты;
 * - взнос фирмы — не меньше чем со средней зарплаты месяца; взнос работника — с начисленного;
 * - доплата = 10 % от (сумма средних − сумма баз) с начала года минус доплаченное раньше.
 */
export function payHold(
  gross: Tyiyn,
  kind: PayKind,
  rates: PayRates,
  o: PayHoldOptions = {},
): PayHold {
  const none = {
    wage: 0,
    wageForTax: false,
    deduction: 0,
    base: 0,
    soc: 0,
    tax: 0,
    firm: 0,
    top: 0,
  };
  if (payFree(kind)) return { ...none, net: gross, cost: gross };
  const pay = gross - (o.sick ?? 0);
  const deduction = payDeduction(kind, o);
  if (pay <= 0) return { ...none, deduction, net: gross, cost: gross };
  const capped = (n: Tyiyn) => (rates.cap === null ? n : Math.min(n, rates.cap));
  const wage = payRound(rates.avgWage * (o.rate || 1) * Math.min(1, o.share ?? 1));
  const soc = payRound(capped(pay) * rates.emp);
  const firm = payRound(capped(Math.max(pay, wage)) * rates.firm);
  const base = Math.max(0, pay - soc - deduction);
  const tax = payRound(base * PAY_INCOME_TAX);
  const wageForTax = kind !== 'sov' && !o.noAvg && wage > 0;
  const was = o.before ?? { avg: 0, base: 0, top: 0 };
  const top = wageForTax
    ? Math.max(0, payRound((was.avg + wage - was.base - base) * PAY_INCOME_TAX) - was.top)
    : 0;
  return {
    wage,
    wageForTax,
    deduction,
    base,
    soc,
    tax,
    net: gross - soc - tax,
    firm,
    top,
    cost: gross + firm + top,
  };
}

/** Оклад «на руки» → начисленный (прототип `maGrossUp`). */
// ОТКЛОНЕНИЕ: docs/deviations.md#У2-1
export function payGrossUp(
  net: Tyiyn,
  kind: PayKind,
  rates: PayRates,
  extraDeduction: Tyiyn = 0,
): Tyiyn {
  if (payFree(kind)) return net;
  const deduction = payDeduction(kind, { extraDeduction });
  const keep = 1 - rates.emp;
  const gross = (net - deduction * PAY_INCOME_TAX) / (keep * (1 - PAY_INCOME_TAX));
  // Выше предельной базы взнос больше не растёт: обычная формула завысила бы начисленное.
  if (rates.cap !== null && gross > rates.cap)
    return payRound(
      (net - deduction * PAY_INCOME_TAX) / (1 - PAY_INCOME_TAX) + rates.cap * rates.emp,
    );
  return payRound(gross * keep > deduction ? gross : net / keep);
}
