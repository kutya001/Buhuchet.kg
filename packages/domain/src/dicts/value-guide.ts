import type { Translate } from '../l10n/texts';
import type { EnRatePeriod, EnRateValue } from '../platform-dicts/catalog';
import { dueRuleText, payRuleText, type PayRule } from './report-types';

/*
 * Окна значений справочников платформы (ТЗ «Справочники платформы — только просмотр»: «строка режима,
 * формы, органа, льготы, основания или ставки единого налога — окно значения с пояснениями»; прототип
 * modules/dict-guide.js `valueGuideHtml`, `enRateViewDlg`, report-pick.js `benDescHtml`): тексты,
 * которые считаются из правил, — «Меняет сроки» льготы и строки суммы ставки единого налога.
 */

/** Свой срок вида отчёта у статуса (строка `tax_benefit_due_rules`): пусто — как у вида. */
export interface BenefitDueOverride {
  reportType: string;
  dueDay: number | null;
  dueAfter: number | null;
  dueMonth: number | null;
  payDay: number | null;
  payAfter: number | null;
}

/** Вид отчёта для «Меняет сроки»: правило срока и краткое название. */
export interface DueOverrideType extends PayRule {
  shortName: string;
}

/**
 * «Меняет сроки» (прототип `benOvTxt` и `ovText`): «НДС: сдача — до последнего дня месяца после
 * отчётного; уплата — до 25-го числа месяца после отчётного». Свой день и «месяцев после» — из правила
 * статуса, остальное — как у вида; у вида «Уплата» основной срок — срок оплаты. Вида нет в каталоге —
 * строки нет.
 */
export function benefitDueText(
  rules: readonly BenefitDueOverride[],
  typeOf: (code: string) => DueOverrideType | undefined,
  t: Translate,
): string {
  return rules
    .flatMap((r) => {
      const x = typeOf(r.reportType);
      if (!x) return [];
      const e: PayRule = {
        ...x,
        dueDay: r.dueDay ?? x.dueDay,
        dueAfter: r.dueAfter ?? x.dueAfter,
        dueMonth: r.dueMonth ?? x.dueMonth,
        // Свой срок оплаты статуса считается от «месяцев после» вида и месяца срока сдачи.
        ...(r.payDay === null
          ? {}
          : { payDay: r.payDay, payAfter: r.payAfter ?? x.dueAfter, payMonth: null }),
      };
      const hasPay = x.act !== 'sub' && e.payDay !== null;
      const main =
        x.act === 'pay' && e.payDay !== null
          ? dueRuleText(
              {
                ...e,
                dueDay: e.payDay,
                dueAfter: e.payAfter ?? e.dueAfter,
                dueMonth: e.payMonth ?? e.dueMonth,
              },
              t,
            )
          : dueRuleText(e, t);
      const text = t(x.act === 'pay' ? 'dicts.value.due_pay' : 'dicts.value.due_sub', {
        rule: main,
      });
      return [
        `${x.shortName}: ${
          hasPay && x.act !== 'pay'
            ? t('dicts.value.due_and_pay', { text, pay: payRuleText(e, t) })
            : text
        }`,
      ];
    })
    .join('; ');
}

/** Ставка единого налога для строк суммы (поля `single_tax_rates`). */
export interface SingleTaxRateText {
  code: string;
  rate: string;
  rateCashless: string;
  rateCash: string;
  /**
   * «Ставки по датам» (доработки 20.12.2026, налоги, Д1 п. 3; прототип v213 `periods`): пусто или нет — ставка
   * одна на все периоды, как раньше.
   */
  periods?: readonly EnRatePeriod[];
}

/** Вариант ставки по месту в периоде: название и ставка (одна или пара «безнал + нал»). */
type EnRateVariant = EnRateValue & { n: string };

/** Начало периода для порядка: «Действует с», у периода только с «Действует по» — она. */
const periodKey = (p: EnRatePeriod) => p.from || p.to || '';

/** Периоды ставки по порядку (прототип `rtPers`); у строки без «Ставок по датам» — null. */
export function singleTaxPeriods(x: Pick<SingleTaxRateText, 'periods'>): EnRatePeriod[] | null {
  if (!x.periods?.length) return null;
  return [...x.periods].sort((a, b) => (periodKey(a) < periodKey(b) ? -1 : 1));
}

/**
 * Период ставки на дату (прототип `rtPerOf`): тот, что её содержит; дата в промежутке между периодами —
 * прошлый период; раньше всех — первый. У отчёта дата — первый день периода отчёта (ТЗ Д1 п. 3).
 */
export function singleTaxPeriodOn(
  x: Pick<SingleTaxRateText, 'periods'>,
  date: string,
): EnRatePeriod | null {
  const ps = singleTaxPeriods(x);
  if (!ps) return null;
  const d = date.slice(0, 10);
  return (
    ps.find((p) => (!p.from || p.from <= d) && (!p.to || d <= p.to)) ??
    ps.filter((p) => p.to && p.to < d).pop() ??
    ps[0]!
  );
}

/** Ставка одним текстом: «4 % безнал + 6 % нал» или «5 %» (прототип `rtPairTxt`). */
const pairText = (o: EnRateValue, t: Translate) =>
  o.rateCashless && o.rateCash
    ? t('report.rate.split', { cashless: o.rateCashless, cash: o.rateCash })
    : (o.rate ?? '');

/** Ставка периода: варианты по месту или одна ставка (пара). */
const periodValues = (p: EnRatePeriod): EnRateVariant[] =>
  p.vars?.length
    ? p.vars
    : [{ n: '', rate: p.rate, rateCashless: p.rateCashless, rateCash: p.rateCash }];

/**
 * Ставка строки на дату текстом (прототип `rtRateTxt`): у «Ставок по датам» — ставки периода («Бишкек и Ош —
 * 4 % безнал + 6 % нал, остальная территория — 2 % безнал + 4 % нал»), иначе поле «Ставка» как есть.
 */
export function singleTaxRateOn(
  x: Pick<SingleTaxRateText, 'rate' | 'periods'>,
  date: string,
  t: Translate,
): string {
  const p = singleTaxPeriodOn(x, date);
  if (!p) return x.rate;
  return periodValues(p)
    .map((o) =>
      o.n ? t('dicts.value.en_var', { name: o.n, rate: pairText(o, t) }) : pairText(o, t),
    )
    .join(', ');
}

/** Подпись периода (прототип `rtPerLbl`): «с 01.01.2027», «по 31.12.2026», «с … по …». */
export function singleTaxPeriodLabel(p: EnRatePeriod, t: Translate): string {
  const ddmm = (d: string) => d.split('-').reverse().join('.');
  return [
    p.from ? t('dicts.value.en_from', { date: ddmm(p.from) }) : '',
    p.to ? t('dicts.value.en_to', { date: ddmm(p.to) }) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * «Ставки по датам» одной строкой (прототип `erPerTxt`): «по 31.12.2026: Бишкек и Ош — 4 % безнал + 6 % нал, …;
 * с 01.01.2027: Бишкек и Ош — 5 %, …» — окно «Когда применяется» (со статьёй периода в скобках), выгрузка в Excel и
 * история (`art: false`, прототип `erPerTxt`); у строки без них — ''.
 */
export function singleTaxPeriodsText(
  x: Pick<SingleTaxRateText, 'periods'>,
  t: Translate,
  options: { art: boolean } = { art: true },
): string {
  return (singleTaxPeriods(x) ?? [])
    .map((p) =>
      t('dicts.value.en_period', {
        period: singleTaxPeriodLabel(p, t),
        rate: periodValues(p)
          .map((o) =>
            o.n ? t('dicts.value.en_var', { name: o.n, rate: pairText(o, t) }) : pairText(o, t),
          )
          .join(', '),
        art: options.art && p.art ? ` (${p.art})` : '',
      }),
    )
    .join('; ');
}

/** Строка суммы в отчёте по ставке: что облагается и процент. */
export interface SingleTaxRatePart {
  name: string;
  pct: string;
}

// Числа — с пределом длины: без него поиск по длинной строке цифр квадратичный (CodeQL js/polynomial-redos).
const PCT = /\d{1,9}(?:,\d{1,9})? %/;
const PCT_ONLY = /^\d{1,9}(?:,\d{1,9})? %$/;
const SINCE = /с \d\d\.\d\d\.\d{4}/;

/** Части текста ставки: «Бишкек и Ош — 5 %, остальная территория — 3 %», «0 % с 01.08.2026 по …». */
const segments = (rate: string) =>
  rate
    .replace(/[()]/g, ', ')
    // Запятая с пробелом после — граница части; «4,5 %» не делится. Пробелы по краям убирает trim.
    .split(/,(?=\s)/)
    .map((s) => s.trim())
    .filter((s) => PCT.test(s));

/** «31.07.2031» → «2031-07-31». */
const isoOf = (s: string | undefined) => {
  const m = /(\d\d)\.(\d\d)\.(\d{4})/.exec(s ?? '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
};

/**
 * Варианты строки ставки на дату (прототип `rtVars`): у «Ставок по датам» — варианты периода (у пары — «4 %
 * безнал + 6 % нал»), иначе — из текста ставки (`rateVariants`). Порядок вариантов во всех периодах один (это
 * проверяет Админка), поэтому выбранный в назначении номер варианта при смене периода сохраняется.
 */
export function singleTaxVariants(
  x: SingleTaxRateText,
  date: string,
  t: Translate,
): { name: string; pct: string }[] {
  const p = singleTaxPeriodOn(x, date);
  if (!p) return rateVariants(x.rate);
  return p.vars?.length ? p.vars.map((o) => ({ name: o.n, pct: pairText(o, t) })) : [];
}

/** Варианты ставки по территории или виду (прототип `rtVars`); ставка по датам — не варианты. */
export function rateVariants(rate: string): { name: string; pct: string }[] {
  const parts = segments(rate);
  if (parts.length < 2 || parts.some((s) => SINCE.test(s))) return [];
  // «Бишкек и Ош — 5 %»: название, тире в пробелах и только ставка после него (без регулярного выражения
  // с `(.+?)\s+` — оно квадратичное на длинных пробелах, CodeQL js/polynomial-redos).
  const variants = parts.map((s) => {
    const i = s.lastIndexOf('—');
    if (i < 1 || !/\s/.test(s[i - 1]!) || !/\s/.test(s[i + 1] ?? '')) return null;
    const name = s.slice(0, i).trim();
    const pct = s.slice(i + 1).trim();
    return name && PCT_ONLY.test(pct) ? { name, pct } : null;
  });
  return variants.every(Boolean) ? (variants as { name: string; pct: string }[]) : [];
}

/** Ставка, которая действует на дату (прототип `rtByDate`): резидент ПКИ и подобные. */
function rateOnDate(rate: string, date: string): string {
  const dated = segments(rate)
    .map((s) => ({
      pct: PCT.exec(s)![0],
      from: isoOf(/с (\d\d\.\d\d\.\d{4})/.exec(s)?.[1]),
      to: isoOf(/по (\d\d\.\d\d\.\d{4})/.exec(s)?.[1]),
    }))
    .filter((s) => s.from);
  if (!dated.length) return '';
  const hit =
    dated.find((s) => s.from <= date && (!s.to || date <= s.to)) ??
    dated.filter((s) => s.from <= date).sort((a, b) => (a.from < b.from ? 1 : -1))[0] ??
    dated[0]!;
  return hit.pct;
}

/**
 * Строки суммы в отчёте по ставке единого налога (прототип `rtParts`): безнал и нал — две строки;
 * «по ставкам ЕНС-04» — строки той ставки; ставка с вариантами — вариант `variant` (по умолчанию
 * первый); ставка по датам — действующая на `date`; иначе одна строка «Выручка» или «Сумма …».
 */
export function singleTaxRateParts(
  x: SingleTaxRateText | undefined,
  rates: readonly SingleTaxRateText[],
  date: string,
  t: Translate,
  variant = 0,
  seen: ReadonlySet<string> = new Set(),
): SingleTaxRatePart[] {
  if (!x) return [];
  // Ставки по датам (Д1 п. 3): ставка периода на `date`, у вариантов по месту — вариант `variant`.
  const period = singleTaxPeriodOn(x, date);
  if (period) {
    const vs = periodValues(period);
    const o = vs[Math.min(Math.max(0, variant), vs.length - 1)]!;
    if (o.rateCashless && o.rateCash) {
      return [
        { name: t('dicts.value.en_cashless'), pct: o.rateCashless },
        { name: t('dicts.value.en_cash'), pct: o.rateCash },
      ];
    }
    return o.rate ? [{ name: t('dicts.value.en_revenue'), pct: o.rate }] : [];
  }
  if (x.rateCashless && x.rateCash) {
    return [
      { name: t('dicts.value.en_cashless'), pct: x.rateCashless },
      { name: t('dicts.value.en_cash'), pct: x.rateCash },
    ];
  }
  const ref = /по ставкам (ЕНС-\d+)/.exec(x.rate)?.[1];
  if (ref && ref !== x.code && !seen.has(ref)) {
    const next = rates.find((r) => r.code === ref);
    return singleTaxRateParts(next, rates, date, t, variant, new Set([...seen, x.code]));
  }
  const revenue = t('dicts.value.en_revenue');
  const variants = rateVariants(x.rate);
  if (variants.length) {
    const v = variants[Math.min(Math.max(0, variant), variants.length - 1)]!;
    return [{ name: revenue, pct: v.pct }];
  }
  const onDate = rateOnDate(x.rate, date);
  if (onDate) return [{ name: revenue, pct: onDate }];
  const pct = PCT.exec(x.rate)?.[0];
  // «8 % от разницы цены…»: всё после первого « % от » (indexOf вместо `/ % от (.+)$/` — CodeQL js/polynomial-redos).
  const at = x.rate.indexOf(' % от ');
  const base = at >= 0 ? x.rate.slice(at + ' % от '.length).split('\n')[0] || undefined : undefined;
  return pct ? [{ name: base ? t('dicts.value.en_base', { base }) : revenue, pct }] : [];
}
