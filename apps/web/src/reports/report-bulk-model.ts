import { pluralForm, reportMoneyHeld, reportNotRequiredAllowed } from '@buhuchet/domain';
import type { Translate } from '../l10n/translate';
import { reportFacts, type ReportMenuRow } from './report-menu';

/*
 * Массовые «Не требуется» и «Сменить ответственного» (доработки 05.12.2026, П5, П9; прототип v195
 * modules/report-card.js, `repNaDlg`, `repRespDlg`): какие из выбранных пропускаются и почему. Сервер
 * проверяет то же сам и считает пропуски заново (вдруг отчёт изменили), окно только перечисляет их.
 */

export type BulkSkipWhy = 'old' | 'na' | 'done' | 'money' | 'archived' | 'shut';

/**
 * Почему отчёту нельзя поставить «Не требуется» (прототип v196 `why` в `repNaDlg`); null — можно. С
 * деньгами — оплатой или разнесённым поступлением — «есть оплата» (аудит 06.12, Н-8; ТЗ П4).
 */
export function naSkipWhy(r: ReportMenuRow, confirmOn: boolean, shut = ''): BulkSkipWhy | null {
  if (r.superseded) return 'old';
  if (r.status === 'not_required') return 'na';
  if (!reportNotRequiredAllowed(reportFacts(r), confirmOn)) return 'done';
  if (shut) return 'shut';
  return reportMoneyHeld(r) > 0 ? 'money' : null;
}

/**
 * Почему отчёту нельзя сменить ответственного (прототип `why` в `repRespDlg`); null — можно. Тот же
 * сотрудник — не причина окна: такой отчёт сервер не меняет и считает в «пропущено» (ТЗ ed311, П9).
 */
export function respSkipWhy(r: ReportMenuRow): BulkSkipWhy | null {
  if (r.superseded) return 'old';
  return r.contractor.archived ? 'archived' : null;
}

export interface BulkSplit<R> {
  ok: R[];
  skipped: { row: R; why: BulkSkipWhy }[];
}

/** Выбранные — подходящие и пропущенные с причиной. */
export function bulkSplit<R>(rows: readonly R[], why: (r: R) => BulkSkipWhy | null): BulkSplit<R> {
  const out: BulkSplit<R> = { ok: [], skipped: [] };
  for (const row of rows) {
    const w = why(row);
    if (w) out.skipped.push({ row, why: w });
    else out.ok.push(row);
  }
  return out;
}

const WHY_KEY = {
  old: 'report.bulk.why_old',
  na: 'report.bulk.why_na',
  done: 'report.bulk.why_done',
  money: 'report.bulk.why_money',
  archived: 'report.bulk.why_archived',
  shut: 'report.bulk.why_shut',
} as const satisfies Record<BulkSkipWhy, string>;

export const bulkWhyText = (t: Translate, why: BulkSkipWhy) => t(WHY_KEY[why]);

/** «3 отчёта» (именительный: «Отметить «Не требуется»: 3 отчёта?»). */
export const reportsCount = (t: Translate, n: number) => t(`report.count.${pluralForm(n)}`, { n });

/** «3 отчётов» (родительный: «Ответственный для 3 отчётов»). */
export const reportsGen = (t: Translate, n: number) => t(`report.bulk.gen.${pluralForm(n)}`, { n });

/** Сколько строк пропущенных видно в окне (прототип: 40 и «и ещё N»). */
export const BULK_SKIP_SHOWN = 40;

/** Итог уведомлением: сделано и пропущено (сервер и окно вместе). */
export function bulkDoneText(
  t: Translate,
  kind: 'na' | 'resp',
  done: number,
  skipped: number,
): string {
  const n = reportsCount(t, done);
  if (kind === 'na')
    return skipped
      ? t('report.bulk.na_done_skip', { n, m: skipped })
      : t('report.bulk.na_done', { n });
  return skipped
    ? t('report.bulk.resp_done_skip', { n, m: skipped })
    : t('report.bulk.resp_done', { n });
}
