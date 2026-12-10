'use client';

import { formatDateRu, formatSom, formatSomWithUnit, monthLabel } from '@buhuchet/domain';
import type { FeeImpactRequest, FeeImpactResult } from '@buhuchet/shared';
import { Box, MiniTable, Pill } from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { SEARCH_DELAY_MS, useDebounced } from '../lists/use-list-page';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { feeImpactQuery } from './fees-data';

/*
 * Блок «Что изменится» окон платы за обслуживание (доработки 10.12.2026, параметры оплаты, блок 2, пункт 2;
 * блок 3; прототип v202 modules/fee-month.js `feeImpactHtml`): по каждому месяцу «было начислено → станет»,
 * сколько оплачено, итог по долгу и авансу, срок добавленных сумм. Считает сервер (общий расчёт домена
 * `feeImpact`) по правке, которую окно описывает; окно ничего не считает само.
 */

/** Строк месяцев в блоке — не больше (прототип: `r.slice(0,24)` и «и ещё N мес.»). */
const ROWS_SHOWN = 24;

/**
 * Расчёт «Что изменится» по правке окна с задержкой после ввода; null — правка ещё неполная (нет суммы,
 * месяца). Пока идёт новый расчёт, виден прежний.
 */
export function useFeeImpact(contractorId: string, request: FeeImpactRequest | null) {
  // Окно собирает запрос заново при каждой отрисовке: задержка — по его тексту, иначе новый объект с тем
  // же содержимым перезапускал бы таймер и перерисовывал окно впустую.
  const key = useDebounced(request ? JSON.stringify(request) : null, SEARCH_DELAY_MS);
  const shown = key ? (JSON.parse(key) as FeeImpactRequest) : null;
  return useQuery({
    ...feeImpactQuery(contractorId, shown ?? { changes: [] }),
    enabled: !!shown,
    placeholderData: keepPreviousData,
  });
}

/** Строка «Не пересчитываются: апрель 2027 (без обслуживания), август 2027 (своя сумма)». */
function keptText(t: Translate, kept: FeeImpactResult['kept']): string {
  if (!kept.length) return '';
  const months = kept.map((k) =>
    t(k.kind === 'own' ? 'fee.imp.kept_own' : 'fee.imp.kept_off', { month: monthLabel(k.month) }),
  );
  return t('fee.imp.kept', { months: months.join(', ') });
}

/** Блок «Что изменится» (прототип `.box.flat.fee-imp`). */
export function FeeImpactBox({
  impact,
  failed = false,
  note,
}: {
  impact: FeeImpactResult | undefined;
  failed?: boolean;
  /** Строка под итогом (прототип `feeImpactHtml(I, note)`: «Меняется месяцев: N…»). */
  note?: string;
}) {
  const t = useT();
  if (failed && !impact)
    return <div className="text-[12.5px] text-danger">{t('fee.imp.error')}</div>;
  if (!impact) return null;
  const debt = impact.debtAfter - impact.debtBefore;
  const advance = impact.advanceAfter - impact.advanceBefore;
  const kept = keptText(t, impact.kept);
  return (
    <div data-fee-impact="">
      <Box title={t('fee.imp.title')}>
        {impact.rows.length ? (
          <>
            <MiniTable
              label={t('fee.imp.title')}
              empty=""
              columns={[
                { key: 'month', label: t('fee.imp.col_month') },
                { key: 'before', label: t('fee.imp.col_before'), numeric: true },
                { key: 'after', label: t('fee.imp.col_after'), numeric: true },
                { key: 'paid', label: t('fee.imp.col_paid'), numeric: true },
              ]}
              rows={impact.rows.slice(0, ROWS_SHOWN).map((r) => ({
                key: r.month,
                cells: {
                  month: monthLabel(r.month),
                  before: formatSom(r.before),
                  after: <b>{formatSom(r.after)}</b>,
                  paid: formatSom(r.paid),
                },
              }))}
            />
            {impact.rows.length > ROWS_SHOWN ? (
              <span className="text-[12px] text-muted">
                {t('fee.imp.more', { n: impact.rows.length - ROWS_SHOWN })}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-faint">{t('fee.imp.none')}</span>
        )}
        <div className="flex flex-wrap items-center gap-2" data-fee-impact-total="">
          {debt > 0 ? (
            <Pill tone="bad" icon="alert">
              {t('fee.imp.debt_up', { amount: formatSomWithUnit(debt) })}
            </Pill>
          ) : debt < 0 ? (
            <Pill tone="ok" icon="ok">
              {t('fee.imp.debt_down', { amount: formatSomWithUnit(-debt) })}
            </Pill>
          ) : null}
          {advance > 0 ? (
            <Pill tone="info" icon="info">
              {t('fee.imp.adv_up', { amount: formatSomWithUnit(advance) })}
            </Pill>
          ) : advance < 0 ? (
            <Pill>{t('fee.imp.adv_down', { amount: formatSomWithUnit(-advance) })}</Pill>
          ) : null}
          <span className="text-[12.5px] text-muted">
            {t('fee.imp.debt', {
              from: formatSomWithUnit(impact.debtBefore),
              to: formatSomWithUnit(impact.debtAfter),
            })}
          </span>
        </div>
        {impact.lateDue ? (
          <span className="text-[12px] leading-[1.4] text-muted" data-fee-impact-late="">
            {t('fee.imp.late', { date: formatDateRu(impact.lateDue) })}
          </span>
        ) : null}
        {kept ? <span className="text-[12px] leading-[1.4] text-muted">{kept}</span> : null}
        {note ? <span className="text-[12px] leading-[1.4] text-muted">{note}</span> : null}
      </Box>
    </div>
  );
}
