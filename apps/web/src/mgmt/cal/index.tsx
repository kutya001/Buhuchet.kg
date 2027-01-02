'use client';

import { addMonths, formatDateRu, monthOf } from '@buhuchet/domain';
import type { MgmtCalendar } from '@buhuchet/shared';
import { buttonClass, DockSlot, Segments } from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { monthTitle, QueryGate, StepNav } from '../look';
import { calendarQuery, setCalendar, useCalendarState, useMgmtFresh } from './data';
import { MonthGrid, plannedPreset, YearGrid } from './grids';
import { PlanFact } from './plan-fact';
import { PlanList } from './plan-rows';
import { RecurringLists } from './recurring-lists';
import { useMgmtOpen, type MgmtOpen } from './windows';

const VIEWS = ['y', 'm', 'pf', 'rec'] as const;

/** «Учёт» → «Платёжный календарь» (прототип v229 `renderMaCal`): год, месяц, «План и факт», повторы. */
export function MgmtCal() {
  const t = useT();
  const win = useMgmtOpen();
  const { addRequest, clearAddRequest } = useShell();
  const { view, month, day } = useCalendarState();
  useMgmtFresh();
  const query = useQuery({ ...calendarQuery(month), placeholderData: keepPreviousData });

  // «+ Добавить» → «Запланировать» (выбранный день уже стоит) и «Счёт поставщика».
  const request = addRequest?.moduleId === 'ma' ? addRequest : null;
  const start = useEffectEvent((id: string) => {
    const { today, month: shown } = query.data ?? { today: '', month: null };
    if (id !== 'plan') return win.add(id);
    win.recurring({ pre: shown ? plannedPreset({ view, month: shown, day, today }) : {} });
    return true;
  });
  useEffect(() => {
    if (request && start(request.actionId)) clearAddRequest();
  }, [request, clearAddRequest]);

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
                {/* «+ Добавить» — в одном ряду с видами и месяцем (замечания 02.01.2027, Х5). */}
                <DockSlot prio={1} />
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
  const own = (x: { date: string | null }) => !day || x.date === day;
  return (
    <div data-cal-plan="" className="flex min-w-0 flex-col gap-3">
      <h3 className="m-0 flex items-center gap-2 text-[14px]">
        <span data-cal-title="" className="grow">
          {day ? formatDateRu(day) : monthTitle(data.month)}
        </span>
        {day ? (
          <button
            type="button"
            data-cal-whole=""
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
      </h3>
      <PlanList
        rows={data.rows.filter(own)}
        free={data.unplanned.filter(own)}
        today={data.today}
        day={!!day}
        win={win}
        canEdit={data.canEdit}
      />
    </div>
  );
}
