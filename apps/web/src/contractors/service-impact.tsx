'use client';

import {
  formatSom,
  formatSomWithUnit,
  periodLabel,
  type IsoDate,
  type YearMonth,
} from '@buhuchet/domain';
import { ServiceImpactResult, type ServiceImpactRequest } from '@buhuchet/shared';
import { Box, MiniTable } from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, apiFailure } from '../api-client';
import { FeeImpactBox } from '../fees/fee-impact';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { SEARCH_DELAY_MS, useDebounced } from '../lists/use-list-page';

/*
 * «Что изменится» от прошлого месяца в окнах «Приостановить», «Возобновить», «В архив» и «Вернуть из архива»
 * (версия 223, П2; прототип modules/svc-period.js `svcPlanHtml` и сводка `archiveDlg`): считает сервер тем же
 * действием в отменённой транзакции, окно ничего не считает само.
 */

export type ServiceImpactItem = ServiceImpactResult['items'][number];

/** Сданных отчётов в строке — не больше (прототип `P.sub.slice(0,8)`). */
const SUBMITTED_SHOWN = 8;

/** Расчёт по полям окна с задержкой; null — месяц не прошлый или введён неверно. */
export function useServiceImpact(request: ServiceImpactRequest | null) {
  const key = useDebounced(request ? JSON.stringify(request) : null, SEARCH_DELAY_MS);
  // Поле исправили — прежний расчёт не показывается, пока не готов новый.
  const enabled = !!request && !!key;
  const query = useQuery({
    // Не под ключом «contractors»: после сохранения списки обновляются, а расчёт закрываемого окна — нет.
    queryKey: ['service-impact', key],
    queryFn: async () => {
      const res = await api.api.contractors['service-impact'].$post({
        json: JSON.parse(key!) as ServiceImpactRequest,
      });
      if (!res.ok) throw await apiFailure(res);
      return ServiceImpactResult.parse(await res.json()).items;
    },
    enabled,
    staleTime: 0,
    retry: false,
    placeholderData: keepPreviousData,
  });
  return { items: enabled ? query.data : undefined, failed: enabled && query.isError };
}

/** Строки «Станет «Не требуется»: 3», «Останется сданным: НДС 09.2026, …». */
export function impactLines(t: Translate, x: ServiceImpactItem): string[] {
  const lines: string[] = [];
  if (x.notRequired) lines.push(t('svc.imp.off', { n: x.notRequired }));
  if (x.restored) lines.push(t('svc.imp.on', { n: x.restored }));
  if (x.overdue) lines.push(t('svc.imp.overdue', { n: x.overdue }));
  if (x.submitted.length) {
    const list = x.submitted
      .slice(0, SUBMITTED_SHOWN)
      .map(
        (r) =>
          `${r.type} ${periodLabel(
            {
              period: r.period,
              start: r.periodStart as IsoDate,
              event: r.eventDate as IsoDate | null,
            },
            t,
          )}`,
      )
      .join(', ');
    const more = x.submitted.length - SUBMITTED_SHOWN;
    lines.push(
      t('svc.imp.submitted', {
        list: more > 0 ? t('svc.imp.submitted_more', { list, n: more }) : list,
      }),
    );
  }
  return lines;
}

/** «Что изменится» одного контрагента: начисления, долг и аванс (кто видит плату) и отчёты. */
export function ServiceImpactBox({
  items,
  failed,
}: {
  items: readonly ServiceImpactItem[] | undefined;
  failed: boolean;
}) {
  const t = useT();
  const errorText = useErrorText();
  if (failed) return <div className="text-[12.5px] text-danger">{t('svc.imp.error')}</div>;
  const x = items?.[0];
  if (!x) return null;
  if (x.refusal)
    return (
      <div className="text-[12.5px] text-danger">{errorText({ code: x.refusal, message: '' })}</div>
    );
  const lines = impactLines(t, x);
  return (
    <div className="flex flex-col gap-3" data-service-impact="">
      {x.fee ? <FeeImpactBox impact={{ ...x.fee, span: null, kept: [] }} /> : null}
      <Box title={t(x.fee ? 'svc.imp.reports' : 'svc.imp.title')}>
        {lines.length ? (
          <ul className="m-0 list-disc space-y-1 pl-4 text-[13px]">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <span className="text-faint">{t('svc.imp.none')}</span>
        )}
      </Box>
    </div>
  );
}

/** Сводка «В архив» нескольких: общий итог и строка на каждого контрагента. */
export function ServiceImpactTable({
  items,
  failed,
}: {
  items: readonly ServiceImpactItem[] | undefined;
  failed: boolean;
}) {
  const t = useT();
  const errorText = useErrorText();
  if (failed) return <div className="text-[12.5px] text-danger">{t('svc.imp.error')}</div>;
  if (!items) return null;
  const refused = items.filter((x) => x.refusal);
  const ready = items.filter((x) => !x.refusal);
  const fee = ready.some((x) => x.fee);
  const total = (pick: (f: NonNullable<ServiceImpactItem['fee']>) => number) =>
    formatSomWithUnit(ready.reduce((a, x) => a + (x.fee ? pick(x.fee) : 0), 0));
  return (
    <div data-service-impact="many">
      <Box title={t('svc.imp.many')}>
        {refused.map((x) => (
          <div key={x.id} className="text-[12.5px] text-danger" data-service-refused={x.id}>
            {x.name}: {errorText({ code: x.refusal!, message: '' })}
          </div>
        ))}
        <div className="text-[13px]">
          {t('svc.imp.off', { n: ready.reduce((a, x) => a + x.notRequired, 0) })}
          {fee
            ? ` · ${t('svc.imp.many_fee', {
                debt0: total((f) => f.debtBefore),
                debt1: total((f) => f.debtAfter),
                adv0: total((f) => f.advanceBefore),
                adv1: total((f) => f.advanceAfter),
              })}`
            : ''}
        </div>
        <MiniTable
          label={t('svc.imp.many')}
          empty=""
          columns={[
            { key: 'name', label: t('svc.imp.col_cp') },
            { key: 'off', label: t('svc.imp.col_off'), numeric: true },
            { key: 'submitted', label: t('svc.imp.col_submitted'), numeric: true },
            ...(fee
              ? [
                  { key: 'debt', label: t('svc.imp.col_debt'), numeric: true },
                  { key: 'advance', label: t('svc.imp.col_advance'), numeric: true },
                ]
              : []),
          ]}
          rows={ready.map((x) => ({
            key: x.id,
            cells: {
              name: x.name,
              off: String(x.notRequired),
              submitted: String(x.submitted.length),
              debt: x.fee ? formatSom(x.fee.debtAfter) : '—',
              advance: x.fee ? formatSom(x.fee.advanceAfter) : '—',
            },
          }))}
        />
      </Box>
    </div>
  );
}

/** Месяц поля: прошлый он или нет — от идущего. */
export const isPastMonth = (value: string, month: YearMonth) => value !== '' && value < month;
