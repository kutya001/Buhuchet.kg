import {
  formatDateRu,
  monthLabel,
  pluralForm,
  type ClosingConditionKey,
  type MonthSection,
} from '@buhuchet/domain';
import type { ClosingCondition, ClosingRow, ClosingTabId } from '@buhuchet/shared';
import type { PlateColor } from '@buhuchet/ui';
import type { Translate } from '../../l10n/translate';

/* Тексты условий и состояний документа закрытия (прототип v229 `mcConds`, `MC_ST`). */

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const low = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
export const monthCap = (month: string): string => cap(monthLabel(month));
export const sectionName = (t: Translate, s: MonthSection): string => t(`mac.sec.${s}`);

/** Название условия. */
export function conditionTitle(t: Translate, c: ClosingCondition): string {
  const n = c.n ?? 0;
  if (c.key === 'prev') return t('mac.cond.prev', { month: monthLabel(c.month ?? '') });
  if (c.key === 'kpi')
    return t('mac.cond.kpi', { n, word: t(`mac.word.contractor.${pluralForm(n)}`) });
  if (c.key === 'bill') return t('mac.cond.bill', { n });
  return t(`mac.cond.${c.key}`);
}

/** Что мешает: пусто у выполненного условия. */
export function conditionText(t: Translate, c: ClosingCondition): string {
  if (c.ok) return '';
  const n = c.n ?? 0;
  const wait = c.n2 ?? 0;
  const date = c.date ? formatDateRu(c.date) : '';
  const texts: Record<ClosingConditionKey, () => string> = {
    end: () => t('mac.cond.end_x', { date }),
    prev: () => t('mac.cond.prev_x'),
    pay: () =>
      t(
        c.sheet === 'fix'
          ? 'mac.cond.pay_fix'
          : c.sheet === 'draft'
            ? 'mac.cond.pay_draft'
            : 'mac.cond.pay_none',
      ),
    rep: () =>
      [
        n ? t('mac.cond.rep_left', { n, word: t(`mac.word.report.${pluralForm(n)}`) }) : '',
        wait ? t('mac.cond.rep_wait', { n: wait }) : '',
      ]
        .filter(Boolean)
        .join(', '),
    task: () => {
      const text = t('mac.cond.task_left', { n });
      return wait ? t('mac.cond.task_wait', { text, n: wait }) : text;
    },
    rec: () => t('mac.cond.rec_x', { date, names: (c.names ?? []).join(', ') }),
    acc: () => t('mac.cond.acc_x', { n }),
    kpi: () => t('mac.cond.kpi_x'),
    bill: () => t('mac.cond.bill_x'),
  };
  return texts[c.key]();
}

export const STATE_VIEW = {
  draft: { tone: 'plain', icon: 'edit' },
  ready: { tone: 'info', icon: 'check' },
  closed: { tone: 'ok', icon: 'lock' },
  part: { tone: 'warn', icon: 'lock' },
  reopened: { tone: 'warn', icon: 'edit' },
} as const satisfies Record<ClosingRow['state'], { tone: string; icon: string }>;

/** Раздел документа, который показывает условие. */
export const CONDITION_TAB: Partial<Record<ClosingConditionKey, ClosingTabId>> = {
  rep: 'rep',
  task: 'task',
  kpi: 'kpi',
};

/** Подпись итога в «Изменилось после закрытия» и деньги ли это. */
export const TOTAL_VIEW = {
  inc: ['mac.sn.inc', true],
  exp: ['mac.sn.exp', true],
  net: ['mac.sn.net', true],
  in: ['mac.sn.in', true],
  out: ['mac.sn.out', true],
  b1: ['mac.sn.b1', true],
  clIn: ['mac.sn.client_in', true],
  clPay: ['mac.sn.client_pay', true],
  rep: ['mac.sn.rep', false],
  repL: ['mac.sn.rep_left', false],
  task: ['mac.sn.task', false],
  kpi: ['mac.sn.kpi', false],
  cp: ['mac.sn.cp', false],
} as const;

export type { PlateColor };
