'use client';

import { formatDateRu, pluralForm } from '@buhuchet/domain';
import type { MgmtStateRecord } from '@buhuchet/shared';
import type { Translate } from '../../l10n/translate';
import type { MgmtOpen } from '../cal/windows';
import { SumLines } from '../list-dialog';
import { useT } from '../../l10n/provider';

/* Записи «Что есть и что должны» и «Баланса» (Ц2, Ц3; прототип v229 modules/mgmt-bal.js `maRecX`, `maRecRun`). */

/** «за декабрь 2026 · срок 15.01.2027 · просрочено 3 дня». */
export const recordHint = (t: Translate, x: Pick<MgmtStateRecord, 'hint' | 'due' | 'late'>) =>
  [
    x.hint,
    x.due ? t('mar.debt.due', { date: formatDateRu(x.due) }) : '',
    x.late ? t(`mar.cal.late_days.${pluralForm(x.late)}`, { n: x.late }) : '',
  ]
    .filter(Boolean)
    .join(' · ');

export const oldestFirst = (
  a: Pick<MgmtStateRecord, 'late' | 'sum'>,
  b: Pick<MgmtStateRecord, 'late' | 'sum'>,
) => b.late - a.late || b.sum - a.sum;

/** Записи строки: самые просроченные и большие сверху. */
export function RecordLines({ rows, win }: { rows: readonly MgmtStateRecord[]; win: MgmtOpen }) {
  const t = useT();
  return (
    <SumLines
      win={win}
      rows={[...rows].sort(oldestFirst).map((x) => ({
        id: x.id,
        title: x.sub === x.title ? x.title : `${x.sub}: ${lowerFirst(x.title)}`,
        hint: recordHint(t, x),
        sum: x.sum,
        bad: x.late > 0,
        target: x.target,
      }))}
    />
  );
}

/** После двоеточия — со строчной буквы; название из одной заглавной («ИП Асанов») не трогаем. */
const lowerFirst = (s: string) =>
  /^[А-ЯЁ][а-яё]+ [а-яё(]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
