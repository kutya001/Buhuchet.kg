'use client';

import { formatDateRu, pluralForm, type IsoDate } from '@buhuchet/domain';
import type { CalendarSeries, SeriesTasks } from '@buhuchet/shared';
import {
  buttonClass,
  Icon,
  KeyValues,
  linkButtonClass,
  Modal,
  Note,
  ReasonButton,
  type ActionItem,
  type KeyValueItem,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { statusPillView } from '../status/status-view';
import { seriesTasksQuery, useSeriesActions } from '../tasks/series-actions';

/** Что окно знает о повторе до запроса: из календаря или строки «Ждут моих действий». */
export type SeriesHead = Pick<CalendarSeries, 'id' | 'title' | 'executorName' | 'contractorName'>;

/** Ближайшая задача серии (прототип `tsCur`): первая со сроком с сегодня, иначе последняя. */
export function seriesCurrent(items: SeriesTasks['items'], today: IsoDate) {
  const asc = [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return asc.find((x) => x.dueDate >= today) ?? asc.at(-1) ?? null;
}

/** «Окончание» (прототип `tsEndTxt`): никогда, до даты, N повторов. */
export function seriesEndText(t: Translate, end: SeriesTasks['series']['rule']['end']): string {
  if (end.kind === 'date' && end.date)
    return t('task.series.end.date', { date: formatDateRu(end.date) });
  if (end.kind === 'count' && end.count)
    return t(`task.series.end.count.${pluralForm(end.count)}`, { n: end.count });
  return t('task.series.end.never');
}

function SeriesBody({
  row,
  data,
  today,
  t,
}: {
  row: SeriesHead;
  data: SeriesTasks;
  today: IsoDate;
  t: Translate;
}) {
  const cur = seriesCurrent(data.items, today);
  const items: KeyValueItem[] = [
    { id: 'rule', label: t('cal.ser.rule'), value: data.series.text },
    { id: 'exec', label: t('cal.ser.exec'), value: row.executorName || '—' },
    ...(row.contractorName
      ? [{ id: 'cp', label: t('cal.ser.cp'), value: row.contractorName }]
      : []),
    {
      id: 'cur',
      label: t('cal.ser.cur'),
      value: cur
        ? `${formatDateRu(cur.dueDate)} · ${statusPillView(t, 'task', cur.status).label}`
        : '—',
    },
    {
      id: 'next',
      label: t('cal.ser.next'),
      value: data.series.next ? formatDateRu(data.series.next) : '—',
    },
    { id: 'end', label: t('cal.ser.end'), value: seriesEndText(t, data.series.rule.end) },
  ];
  return (
    <div className="flex flex-col gap-3">
      <Note icon="info">
        <span>{t('cal.ser.note')}</span>
      </Note>
      <KeyValues items={items} />
    </div>
  );
}

/**
 * Окно будущего повтора (прототип `calSerDlg`): правило, исполнитель, ближайшая задача, следующая дата,
 * окончание; кнопки — как в меню вкладки «Повторы» (`tsActions`): открыть ближайшую задачу, изменить,
 * остановить или возобновить, все задачи серии. Отметить выполненным будущий повтор нельзя.
 */
export function useCalendarSeries(today: IsoDate, onOpenTask: (id: string) => void) {
  const t = useT();
  const failText = useFailText();
  const [slot, setSlot] = useState<DialogSlot<SeriesHead> | null>(null);
  const actions = useSeriesActions(onOpenTask);
  const q = useQuery({ ...seriesTasksQuery(slot?.data.id ?? ''), enabled: !!slot?.open });
  const data = slot && q.data?.series.id === slot.data.id ? q.data : null;
  const close = () => setSlot(closeSlot);
  const ref = data ? { info: data.series, title: data.title } : null;
  const cur = data ? seriesCurrent(data.items, today) : null;
  const run = (fn: () => void) => () => {
    close();
    fn();
  };
  const node = (
    <>
      {slot ? (
        <Modal
          key={`cal-ser-${slot.n}`}
          open={slot.open}
          onClose={close}
          title={
            <span className="inline-flex items-center gap-1.5">
              <Icon name="repeat" />
              {data?.title ?? slot.data.title}
            </span>
          }
          label={data?.title ?? slot.data.title}
          sub={t('cal.ser.sub')}
          footer={
            <>
              <button type="button" className={buttonClass('ghost')} onClick={close}>
                {t('cal.ser.close')}
              </button>
              {ref
                ? actions
                    .menu(ref.info, cur ? () => onOpenTask(cur.id) : null, async () => ref)
                    .filter((a): a is ActionItem => !('separator' in a))
                    .map((a) => (
                      <ReasonButton
                        key={a.id}
                        data-cal-ser-act={a.id}
                        why={a.disabled ? a.reason : null}
                        className={buttonClass(a.danger ? 'danger' : 'default')}
                        onClick={run(a.run)}
                      >
                        {a.label}
                      </ReasonButton>
                    ))
                : null}
            </>
          }
        >
          <div data-cal-ser-window={slot.data.id}>
            {data ? (
              <SeriesBody row={slot.data} data={data} today={today} t={t} />
            ) : q.isError && !q.isFetching ? (
              // Не загрузилось — причина и «Повторить», а не пустое окно (аудит 06.12, Н-22).
              <Note tone="bad">
                <span data-cal-ser-failed="">{failText(q.error)}</span>{' '}
                <button
                  type="button"
                  data-cal-ser-retry=""
                  className={linkButtonClass()}
                  onClick={() => void q.refetch()}
                >
                  {t('grid.retry')}
                </button>
              </Note>
            ) : (
              <div
                className="flex min-h-40 items-center justify-center text-faint"
                aria-busy="true"
                data-cal-ser-loading=""
              >
                <Icon name="refresh" className="animate-spin" />
              </div>
            )}
          </div>
        </Modal>
      ) : null}
      {actions.node}
    </>
  );
  return {
    open: (row: SeriesHead) => setSlot(openSlot(row)),
    node,
  };
}
