import { singleTaxPeriodLabel } from '../dicts/value-guide';
import type { Translate } from '../l10n/texts';
import type { EnRatePeriod, EnRateValue } from './catalog';

/*
 * «Ставки по датам» в окне ставки единого налога (доработки 20.12.2026, налоги, Д1 п. 3; прототип v213
 * admin/gked-admin.js: erPct, erPerUi, erPerCheck, erPerOut): периоды с «Действует с» и (или) «Действует по», у
 * периода ставка, пара «безнал + нал» или варианты по месту. Одни правила у окна и у сервера.
 */

/** Вариант периода в окне: название (пусто — ставка для всех), ставка, безнал, нал. */
export interface EnRateVariantDraft {
  n: string;
  rate: string;
  cl: string;
  ca: string;
}

/** Период в окне: даты ГГГГ-ММ-ДД (пусто — нет), статья закона, варианты (хотя бы один). */
export interface EnRatePeriodDraft {
  from: string;
  to: string;
  art: string;
  vars: EnRateVariantDraft[];
}

/** Ставка процентом (прототип erPct): «4» и «4.5» → «4 %», «4,5 %»; «6%» → «6 %»; другое — как есть. */
export function enRatePct(value: string): string {
  const v = value.trim().replace('.', ',');
  if (/^\d+(,\d+)?$/.test(v)) return `${v} %`;
  if (/^\d+(,\d+)?\s*%$/.test(v)) return v.replace(/\s*%$/, ' %');
  return v;
}

const draftOf = (o: EnRateValue & { n?: string }): EnRateVariantDraft => ({
  n: o.n ?? '',
  rate: o.rate ?? '',
  cl: o.rateCashless ?? '',
  ca: o.rateCash ?? '',
});

/** Период справочника → период окна (прототип erPerUi): ставка периода без вариантов — один вариант без названия. */
export function enRatePeriodDraft(p: EnRatePeriod): EnRatePeriodDraft {
  return {
    from: p.from ?? '',
    to: p.to ?? '',
    art: p.art ?? '',
    vars: p.vars?.length ? p.vars.map(draftOf) : [draftOf(p)],
  };
}

/** Новый вариант: всё пусто. */
export const enRateVariantBlank = (n = ''): EnRateVariantDraft => ({ n, rate: '', cl: '', ca: '' });

/**
 * «Добавить период» (прототип enRateDlg): варианты — те же названия, что у последнего периода (варианты одни во
 * всех периодах), ставки пустые; первый период — один вариант без названия.
 */
export function enRatePeriodBlank(periods: readonly EnRatePeriodDraft[]): EnRatePeriodDraft {
  const last = periods[periods.length - 1];
  return {
    from: '',
    to: '',
    art: '',
    vars: last ? last.vars.map((o) => enRateVariantBlank(o.n)) : [enRateVariantBlank()],
  };
}

const ISO = /^\d{4}-\d\d-\d\d$/;

/**
 * Ошибка периодов (прототип erPerCheck), '' — всё верно: у периода есть дата; «с» не позже «по»; у варианта ставка
 * или пара; у нескольких вариантов — названия; периоды не пересекаются; варианты одни во всех периодах.
 */
export function enRatePeriodsProblem(periods: readonly EnRatePeriodDraft[], t: Translate): string {
  for (const [i, p] of periods.entries()) {
    const n = i + 1;
    if (!p.from && !p.to) return t('pdicts.enrate.per.err_date', { n });
    if (p.from && p.to && p.from > p.to) return t('pdicts.enrate.per.err_order', { n });
    if ([p.from, p.to].some((d) => d && !ISO.test(d)))
      return t('pdicts.enrate.per.err_format', { n });
    for (const o of p.vars) {
      if (!(o.rate || (o.cl && o.ca))) {
        return o.n
          ? t('pdicts.enrate.per.err_rate_named', { n, name: o.n })
          : t('pdicts.enrate.per.err_rate', { n });
      }
    }
    if (p.vars.length > 1 && p.vars.some((o) => !o.n))
      return t('pdicts.enrate.per.err_names', { n });
  }
  const sorted = periods
    .map((p) => ({ a: p.from || '0000-01-01', b: p.to || '9999-12-31', p }))
    .sort((x, y) => (x.a < y.a ? -1 : 1));
  for (let k = 1; k < sorted.length; k++) {
    if (sorted[k]!.a <= sorted[k - 1]!.b) {
      return t('pdicts.enrate.per.err_cross', {
        a: singleTaxPeriodLabel(sorted[k - 1]!.p, t),
        b: singleTaxPeriodLabel(sorted[k]!.p, t),
      });
    }
  }
  const names = (p: EnRatePeriodDraft) => p.vars.map((o) => o.n).join('|');
  if (periods.some((p) => names(p) !== names(periods[0]!))) return t('pdicts.enrate.per.err_vars');
  return '';
}

const valueOut = (o: EnRateVariantDraft): EnRateValue =>
  o.rate
    ? { rate: enRatePct(o.rate) }
    : { rateCashless: enRatePct(o.cl), rateCash: enRatePct(o.ca) };

/**
 * Периоды окна → значение справочника (прототип erPerOut): один вариант без названия — ставка периода, иначе
 * варианты; ставки — процентом (`enRatePct`); пустые даты и статья не пишутся.
 */
export function enRatePeriodsOut(periods: readonly EnRatePeriodDraft[]): EnRatePeriod[] {
  return periods.map((p) => {
    const one = p.vars.length === 1 && !p.vars[0]!.n;
    return {
      ...(p.from ? { from: p.from } : {}),
      ...(p.to ? { to: p.to } : {}),
      ...(one ? valueOut(p.vars[0]!) : { vars: p.vars.map((o) => ({ n: o.n, ...valueOut(o) })) }),
      ...(p.art ? { art: p.art } : {}),
    };
  });
}
