'use client';

import { addMonths, formatDateRu, monthOf, sumOf } from '@buhuchet/domain';
import type { MgmtCalendar } from '@buhuchet/shared';
import { Box, buttonClass, HelpTip, Icon, Segments } from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { BlockEmpty, monthTitle, QueryGate, som, StepNav } from '../look';
import { calendarQuery, setCalendar, useCalendarState, useMgmtFresh } from './data';
import { MonthGrid, YearGrid } from './grids';
import { PlanFact } from './plan-fact';
import { EntryRow, PlanList } from './plan-rows';
import { RecurringLists } from './recurring-lists';
import { useMgmtOpen, type MgmtOpen } from './windows';

const VIEWS = ['y', 'm', 'pf', 'rec'] as const;
/** Сколько операций «Без плана» показать строками (прототип — 40). */
const FREE_SHOWN = 40;

/** «Учёт» → «Платёжный календарь» (прототип v229 `renderMaCal`): год, месяц, «План и факт», повторы. */
export function MgmtCal() {
  const t = useT();
  const win = useMgmtOpen();
  const { addRequest, clearAddRequest } = useShell();
  const { view, month, day } = useCalendarState();
  useMgmtFresh();
  const query = useQuery({ ...calendarQuery(month), placeholderData: keepPreviousData });
  const { add } = win;

  // «+ Добавить» → «Плановый платёж» и «Счёт поставщика».
  const request = addRequest?.moduleId === 'ma' ? addRequest : null;
  useEffect(() => {
    if (request && add(request.actionId)) clearAddRequest();
  }, [request, clearAddRequest, add]);

  return (
    <>
      <QueryGate query={query}>
        {(data) => {
          const m = data.month;
          const since = monthOf(data.since);
          const now = monthOf(data.today);
          const year = m.slice(0, 4);
          const step = (n: 1 | -1) => {
            const next = addMonths(m, n * (view === 'y' ? 12 : 1));
            setCalendar({ month: next < since ? since : next, day: '' });
          };
          const here = view === 'y' ? year === now.slice(0, 4) : m === now;
          return (
            <div data-mgmt-cal={view} className="flex min-w-0 flex-col gap-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 max-md:w-full max-md:overflow-x-auto">
                  <Segments
                    label={t('mar.cal.views')}
                    value={view}
                    options={VIEWS.map((v) => ({ value: v, label: t(`mar.cal.view.${v}`) }))}
                    onChange={(v) => setCalendar({ view: v, day: '' })}
                  />
                </div>
                {view === 'rec' ? null : (
                  <>
                    <StepNav
                      title={view === 'y' ? year : monthTitle(m)}
                      prevOff={view === 'y' ? year <= since.slice(0, 4) : m <= since}
                      onStep={step}
                      labels={{ prev: t('mar.cal.prev'), next: t('mar.cal.next') }}
                    />
                    {here ? null : (
                      <button
                        type="button"
                        data-cal-today=""
                        className={buttonClass('ghost', 'sm')}
                        onClick={() => setCalendar({ month: now, day: '' })}
                      >
                        {t('mar.cal.today')}
                      </button>
                    )}
                  </>
                )}
              </div>
              {view === 'rec' ? (
                <RecurringLists win={win} />
              ) : view === 'pf' ? (
                <PlanFact month={m} today={data.today} canEdit={data.canEdit} win={win} />
              ) : (
                <>
                  {view === 'y' ? <YearGrid data={data} /> : <MonthGrid data={data} day={day} />}
                  <Lists data={data} day={view === 'm' ? day : ''} year={view === 'y'} win={win} />
                </>
              )}
            </div>
          );
        }}
      </QueryGate>
      {win.dialogs}
    </>
  );
}

function Lists({
  data,
  day,
  year,
  win,
}: {
  data: MgmtCalendar;
  day: string;
  year: boolean;
  win: MgmtOpen;
}) {
  const t = useT();
  const rows = day ? data.rows.filter((x) => x.date === day) : data.rows;
  const free = day ? data.unplanned.filter((x) => x.date === day) : data.unplanned;
  const title = day ? formatDateRu(day) : monthTitle(data.month);
  return (
    <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] items-start gap-3.5 max-[1100px]:grid-cols-[minmax(0,1fr)]">
      <div data-cal-plan="">
        <Box
          title={t('mar.cal.by_plan', { title })}
          actions={
            <>
              {day ? (
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => setCalendar({ day: '' })}
                >
                  {t('mar.cal.whole_month')}
                </button>
              ) : year ? (
                <button
                  type="button"
                  data-cal-days=""
                  className={buttonClass('default', 'sm')}
                  onClick={() => setCalendar({ view: 'm' })}
                >
                  {t('mar.cal.by_days')}
                </button>
              ) : null}
              {data.canEdit ? (
                <button
                  type="button"
                  data-cal-add=""
                  className={buttonClass('default', 'sm')}
                  onClick={() =>
                    win.recurring({
                      pre: {
                        date: day && day >= data.today ? day : undefined,
                        month: data.month,
                      },
                    })
                  }
                >
                  <Icon name="plus" size="sm" />
                  {t('mar.cal.add')}
                </button>
              ) : null}
            </>
          }
        >
          <PlanList rows={rows} today={data.today} day={!!day} win={win} canEdit={data.canEdit} />
        </Box>
      </div>
      <div data-cal-free="">
        <Box
          title={
            <span className="inline-flex items-center gap-1.5">
              {t('mar.cal.free')}
              <HelpTip label={t('mar.cal.free')} text={t('mar.cal.free_tip')} />
            </span>
          }
          actions={
            free.length ? (
              <b className="text-ink tabular-nums">
                {t('mar.som', { amount: som(sumOf(free, (x) => x.sum)) })}
              </b>
            ) : null
          }
        >
          {free.length ? (
            <div>
              {free.slice(0, FREE_SHOWN).map((x) => (
                <EntryRow key={x.id} row={x} win={win} />
              ))}
              {free.length > FREE_SHOWN ? (
                <p className="m-0 pt-2 text-[12px] text-muted">
                  {t('mar.cal.free_more', { count: free.length - FREE_SHOWN })}
                </p>
              ) : null}
            </div>
          ) : (
            <BlockEmpty icon="ok">{t('mar.cal.free_empty')}</BlockEmpty>
          )}
        </Box>
      </div>
    </div>
  );
}
