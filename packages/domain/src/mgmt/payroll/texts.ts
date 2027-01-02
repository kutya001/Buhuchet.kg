import { formatDateRu } from '../../common/dates';
import { pluralForm } from '../../common/list';
import { formatSomWithUnit as som, type Tyiyn } from '../../common/money';
import type { Translate } from '../../l10n/texts';
import { payRound } from './rates';
import type { PayTermMethods } from '../constants';
import type { PayAvgSource, PayRowLine } from './types';

/* «Как посчитано» словами (прототип `maCalc`: `t` и `how` строки). */

/** Число с запятой, не больше двух знаков: «15,5». */
export const payNumber = (n: number): string => String(payRound(n * 100) / 100).replace('.', ',');

export function payLineTitle(line: PayRowLine, t: Translate): string {
  if (line.k === 'salary' && line.intern) return t('pay.line.intern');
  if (line.k === 'prem' && line.sum < 0) return t('pay.line.prem_less');
  if (line.k === 'repBack') return t('pay.line.rep_back');
  if (line.k === 'premFloor') return t('pay.line.prem_floor');
  return t(`pay.line.${line.k}`);
}

function avgText(avg: PayAvgSource, t: Translate): string {
  if (avg.src === 'months') return t('pay.how.avg_months', { amount: som(avg.total) });
  if (avg.src === 'manual') return t('pay.how.avg_manual', { amount: som(avg.avg) });
  return t('pay.how.avg_salary');
}

export { avgText as payAvgText };

export function payLineHow(line: PayRowLine, t: Translate): string {
  switch (line.k) {
    case 'salary':
      return [
        som(line.base),
        line.net === null ? '' : t('pay.how.net', { amount: som(line.net) }),
        line.rate === 1 ? '' : t('pay.how.rate', { rate: payNumber(line.rate) }),
        line.worked === line.workdays
          ? t('pay.how.full_month', { days: line.workdays })
          : t('pay.how.part_month', { worked: payNumber(line.worked), days: line.workdays }),
      ].join('');
    case 'fee':
      return t('pay.how.fee', {
        percent: payNumber(line.percent),
        amount: som(line.base),
        count: line.count,
      });
    case 'cp':
      return (
        t(`pay.how.cp.${pluralForm(line.count)}`, { each: som(line.each), count: line.count }) +
        (line.part === line.count ? '' : t('pay.how.cp_part', { part: payNumber(line.part) }))
      );
    case 'rep':
      return line.mixed
        ? t('pay.how.rep_mixed', { count: line.count })
        : t(`pay.how.rep.${pluralForm(line.count)}`, { each: som(line.each), count: line.count });
    case 'repBack':
      return t('pay.how.rep_back', { count: line.count });
    case 'corr':
    case 'prem':
      return line.reason;
    case 'premFloor':
      return t('pay.how.prem_floor');
    case 'vac':
      return t('pay.how.vac', {
        days: line.days,
        amount: som(line.perDay),
        avg: avgText(line.avg, t),
      });
    case 'sick':
      return t('pay.how.sick', { from: formatDateRu(line.from), to: formatDateRu(line.to) });
    case 'comp':
      return t('pay.how.comp', {
        days: line.days,
        amount: som(line.perDay),
        avg: avgText(line.avg, t),
      });
  }
}

/** Условия одной строкой: «оклад 30 000 сом + 15 % от оплат» (прототип `maTermTxt`). */
export function payMethodsText(m: PayTermMethods, t: Translate): string {
  return (
    [
      m.salary &&
        t(m.salary.net ? 'pay.term.salary_net' : 'pay.term.salary', { amount: som(m.salary.v) }),
      m.fee && t('pay.term.fee', { percent: payNumber(m.fee.v) }),
      m.cp && t('pay.term.cp', { amount: som(m.cp.v) }),
      m.rep && t('pay.term.rep', { amount: som(m.rep.v) }),
    ]
      .filter(Boolean)
      .join(' + ') || t('pay.term.only_premium')
  );
}

/** Виды начислений столбцами: «Подробнее» в документе и «Начисление» → «По сотрудникам» (прототип `MA_WK`). */
export const PAY_LINE_GROUPS = [
  'salary',
  'fee',
  'cp',
  'rep',
  'vac',
  'sick',
  'comp',
  'prem',
  'corr',
] as const;
export type PayLineGroup = (typeof PAY_LINE_GROUPS)[number];

/** Сумма строк одного вида: возврат отчётов — вместе с отчётами, «премия не меньше нуля» — с премией. */
export const payGroupSum = (
  lines: readonly { k: string; sum: Tyiyn }[],
  group: PayLineGroup,
): Tyiyn =>
  lines
    .filter((l) => (l.k === 'repBack' ? 'rep' : l.k === 'premFloor' ? 'prem' : l.k) === group)
    .reduce((a, l) => a + l.sum, 0);
