'use client';

import type { IsoDate } from '@buhuchet/domain';
import type { HomeWaitingItem } from '@buhuchet/shared';
import { Box } from '@buhuchet/ui';
import { openAiProposal } from '../ai/proposal-store';
import { Calendar } from '../calendar/calendar';
import { useCalendarSeries } from '../calendar/calendar-series';
import type { CalendarOpeners } from '../calendar/calendar-slice';
import { CalendarStats, CalendarStatsPeriod } from '../calendar/calendar-stats';
import { useCalendar } from '../calendar/use-calendar';
import { useT } from '../l10n/provider';
import { HomeWaitingBox } from './home-waiting';

/**
 * Календарь «Главной» и два блока под ним (прототип modules/home.js, `renderHome`: `.home-cal`,
 * `.home-row`): один календарь места `home` отдаёт события и сетку календарю, а период и фильтры —
 * «Статистике».
 */
export function HomeCalendar({
  today,
  openReport,
  openTask,
  newTask,
}: {
  today: IsoDate;
  openReport: (id: string) => void;
  openTask: (id: string) => void;
  newTask: (date: IsoDate) => void;
}) {
  const t = useT();
  const cal = useCalendar('home', today);
  const series = useCalendarSeries(today, openTask);
  const open: CalendarOpeners = {
    report: openReport,
    task: openTask,
    series: (id) => {
      const row = cal.data?.series.find((x) => x.id === id);
      if (row) series.open(row);
    },
    newTask,
  };
  const openWaiting = (x: HomeWaitingItem) => {
    if (x.kind === 'ai_prop' || x.kind === 'ai_send') openAiProposal(x.id);
    else if (x.kind === 'report_fix' || x.kind === 'report_confirm') openReport(x.id);
    else if (x.kind === 'series_stopped')
      series.open({
        id: x.id,
        title: x.title,
        executorName: x.who ?? '',
        contractorName: x.contractorName ?? null,
      });
    else openTask(x.id);
  };
  return (
    <>
      {/* Шапки «Календарь» на «Главной» нет (прототип v174 `.home-cal>h3{display:none}`). */}
      <div data-home-calendar="" role="region" aria-label={t('cal.title')} className="min-w-0">
        <Box>
          <Calendar cal={cal} open={open} />
        </Box>
      </div>
      <div className="grid grid-cols-2 items-start gap-3.5 max-[900px]:grid-cols-1">
        <HomeWaitingBox open={openWaiting} />
        <div data-home-stats="" className="min-w-0">
          <Box title={t('cal.st.title')} actions={<CalendarStatsPeriod cal={cal} />}>
            <CalendarStats cal={cal} />
          </Box>
        </div>
      </div>
      {series.node}
    </>
  );
}
