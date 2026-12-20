import {
  singleTaxPeriods,
  singleTaxRateParts,
  singleTaxVariants,
  type SingleTaxRateText,
} from '../dicts/value-guide';
import type { Translate } from '../l10n/texts';
import type { RateAddition } from '../platform-dicts/catalog';
import type { AssignmentEnRate } from './rules';

/*
 * Ставка в назначении словами (ТЗ «Ставки и параметры отчёта», «Сумма ЕН при нескольких ставках»;
 * прототип core/tax-lines.js: aRows, aRateTxt, rtTxt): у единого налога — строки «Ставок единого
 * налога» («ЕНС-04 · 4 % безнал + 6 % нал»), у налога с продаж — основная ставка и добавленные строки.
 */

/** Виды единого налога: ставка в назначении — строки «Ставок единого налога» (прототип EN_IDS). */
export const SINGLE_TAX_TYPES: readonly string[] = ['enq', 'enm'];
export const isSingleTaxType = (code: string) => SINGLE_TAX_TYPES.includes(code);

/**
 * Ставка вида по умолчанию (прототип defRate, refDB `defaultRates`): так её показывает форма создания
 * контрагента, так она стоит у демо-контрагентов (НДС 12 %, Соцфонд 10 %, налог с продаж 2 %). У вида
 * с одной ставкой — она; ставки нет — null. У единого налога ставка — строки ЕНС, а не это поле.
 */
export const DEFAULT_TYPE_RATES: Readonly<Record<string, string>> = {
  enq: '4 %',
  enm: '4 %',
  nspm: '2 %',
  nspq: '2 %',
};

export function defaultTypeRate(type: { code: string; rates: readonly string[] }): string | null {
  const preset = DEFAULT_TYPE_RATES[type.code];
  return preset && type.rates.includes(preset) ? preset : (type.rates[0] ?? null);
}

/** Ставка, из которой получается текст: строка ЕНС или добавляемая строка вида. */
type RateSource = Pick<RateAddition, 'rate' | 'rateCashless' | 'rateCash'> &
  Pick<SingleTaxRateText, 'periods'> & { code?: string };

const asSingleTax = (x: RateSource): SingleTaxRateText => ({
  code: x.code ?? '',
  rate: x.rate,
  rateCashless: x.rateCashless ?? '',
  rateCash: x.rateCash ?? '',
  ...(x.periods ? { periods: x.periods } : {}),
});

/** Строка, на которую ссылается «по ставкам ЕНС-04» (без петель). */
function resolved(x: SingleTaxRateText, rates: readonly SingleTaxRateText[]): SingleTaxRateText {
  const seen = new Set<string>();
  let cur = x;
  for (;;) {
    const ref = /по ставкам (ЕНС-\d+)/.exec(cur.rate)?.[1];
    const next =
      ref && ref !== cur.code && !seen.has(ref) ? rates.find((r) => r.code === ref) : null;
    if (!next) return cur;
    seen.add(cur.code);
    cur = next;
  }
}

/**
 * Текст одной ставки (прототип rtTxt): «4 % безнал + 6 % нал», «5 % (Бишкек и Ош)», «0 %»; коротко —
 * «4 / 6 %», «5 %». Ставка по датам — действующая на `date`; без процента — текст ставки как есть.
 */
export function rateText(
  source: RateSource,
  rates: readonly SingleTaxRateText[],
  options: { date: string; variant?: number | null; short?: boolean },
  t: Translate,
): string {
  const x = asSingleTax(source);
  const variant = options.variant ?? 0;
  const parts = singleTaxRateParts(x, rates, options.date, t, variant);
  if (!parts.length) return x.rate;
  // Вариант по месту — и у ставки из текста, и у «Ставок по датам» (у них вариант бывает парой «безнал + нал»).
  const variants = singleTaxVariants(resolved(x, rates), options.date, t);
  const name = variants.length
    ? variants[Math.min(Math.max(0, variant), variants.length - 1)]!.name
    : '';
  if (parts.length === 2) {
    const [cashless, cash] = [parts[0]!, parts[1]!];
    if (options.short)
      return t('report.rate.split_short', {
        cashless: cashless.pct.replace(' %', ''),
        cash: cash.pct,
      });
    const pair = t('report.rate.split', { cashless: cashless.pct, cash: cash.pct });
    return name ? t('report.rate.variant', { pct: pair, variant: name }) : pair;
  }
  const pct = parts[0]!.pct;
  if (options.short) return pct;
  return name ? t('report.rate.variant', { pct, variant: name }) : pct;
}

/** Назначение — то, от чего зависит ставка словами. */
export interface AssignmentRate {
  reportTypeCode: string;
  rate: string | null;
  enRates: readonly AssignmentEnRate[];
  rateAdditions: readonly string[];
}

/**
 * Ставка назначения словами (прототип aRateTxt): «ЕНС-04 · 4 % безнал + 6 % нал; ЕНС-16 · 4 %»; у
 * налога с продаж с добавленными строками — «2 %; 1 % безнал + 2 % нал — продажа …»; иначе ставка
 * назначения. Коротко (столбец «Ставка») — «ЕНС-04 · 4 / 6 %».
 */
export function assignmentRateText(
  a: AssignmentRate,
  type: { rateAdditions: readonly RateAddition[] },
  rates: readonly SingleTaxRateText[],
  options: { date: string; short?: boolean },
  t: Translate,
): string {
  if (isSingleTaxType(a.reportTypeCode)) {
    return a.enRates
      .map((e) => ({ e, x: rates.find((r) => r.code === e.code) }))
      .filter((r) => r.x)
      .map(({ e, x }) =>
        t('report.rate.en_line', {
          code: e.code,
          rate: rateText(x!, rates, { ...options, variant: e.variant }, t),
        }),
      )
      .join('; ');
  }
  const added = a.rateAdditions
    .map((k) => type.rateAdditions.find((x) => x.k === k))
    .filter((x): x is RateAddition => Boolean(x));
  if (!added.length) return a.rate ?? '';
  return [
    ...(a.rate ? [rateText({ rate: a.rate }, rates, options, t)] : []),
    ...added.map((x) =>
      options.short
        ? rateText(x, rates, { ...options, short: true }, t)
        : t('report.rate.add_line', {
            rate: rateText(x, rates, options, t),
            name: x.name || x.short || '',
          }),
    ),
  ].join('; ');
}

/**
 * Подсказка у ставки, действующей сегодня (прототип v213 `rtOtherTxt`; ТЗ Д1 п. 3): другой период «Ставок по
 * датам» — следующий, если его дата не наступила («с 01.01.2027 — 5 % (Бишкек и Ош)»), иначе прошлый («до
 * 31.12.2026 — 4 % безнал + 6 % нал (Бишкек и Ош)»); у строки без них — ''.
 */
export function rateOtherText(
  x: SingleTaxRateText,
  rates: readonly SingleTaxRateText[],
  options: { today: string; variant?: number | null },
  t: Translate,
): string {
  const ps = singleTaxPeriods(x);
  if (!ps) return '';
  const ddmm = (d: string) => d.split('-').reverse().join('.');
  const next = ps.find((p) => p.from && p.from > options.today);
  if (next?.from)
    return t('report.rate.other_from', {
      date: ddmm(next.from),
      rate: rateText(x, rates, { date: next.from, variant: options.variant }, t),
    });
  const prev = ps.filter((p) => p.to && p.to < options.today).pop();
  return prev?.to
    ? t('report.rate.other_to', {
        date: ddmm(prev.to),
        rate: rateText(x, rates, { date: prev.to, variant: options.variant }, t),
      })
    : '';
}

/**
 * Подсказка под ставкой назначения единого налога (прототип v213 `aRateOther`): «ЕНС-12: с 01.01.2027 — 5 %
 * (Бишкек и Ош)»; у других видов и строк без «Ставок по датам» — ''.
 */
export function assignmentRateOther(
  a: Pick<AssignmentRate, 'reportTypeCode' | 'enRates'>,
  rates: readonly SingleTaxRateText[],
  today: string,
  t: Translate,
): string {
  if (!isSingleTaxType(a.reportTypeCode)) return '';
  return a.enRates
    .flatMap((e) => {
      const x = rates.find((r) => r.code === e.code);
      const other = x ? rateOtherText(x, rates, { today, variant: e.variant }, t) : '';
      return other ? [t('report.rate.other_line', { code: e.code, text: other })] : [];
    })
    .join('; ');
}

/** Ставка ЕН 0 % (прототип v211 `EN0_IP`). */
export const EN_ZERO_IP_RATE = 'ЕНС-15';

/**
 * ИП на ставке ЕН 0 % отчёт по единому налогу не сдаёт (ст. 426 ч. 5 НК; доработки 19.12.2026, П6; прототип
 * v211 makeReport): отчёт создаётся сразу «Не требуется»; сменили ставку — следующие обычные.
 */
export function enZeroIp(s: {
  typeCode: string;
  ip: boolean;
  enRates: readonly { code: string }[];
}): boolean {
  return (
    isSingleTaxType(s.typeCode) &&
    s.ip &&
    s.enRates.length > 0 &&
    s.enRates.every((e) => e.code === EN_ZERO_IP_RATE)
  );
}
