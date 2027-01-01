'use client';

import { Box, linkButtonClass } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useT } from '../../l10n/provider';
import { tabHref } from '../../shell/modules';
import { MonthBars } from '../bars';
import { BlockEmpty, QueryGate } from '../look';
import { mainPlanQuery, setCalendar, type CalendarState } from './data';
import { PlanRow } from './plan-rows';
import { useMgmtOpen } from './windows';

export { mainPlanQuery };

/** Переход в календарь на нужном виде и месяце — с «Главного» и его карточек. */
export function useOpenCalendar(): (state: Partial<CalendarState>) => void {
  const router = useRouter();
  return (state) => {
    setCalendar({ day: '', ...state });
    router.push(tabHref('ma', 'cal'));
  };
}

/** «План на полгода вперёд» — блок «Главного». */
export function MainPlanBars() {
  const t = useT();
  const query = useQuery(mainPlanQuery);
  const go = useOpenCalendar();
  return (
    <div data-main-plan-bars="">
      <Box title={t('mar.main.title')}>
        <QueryGate query={query}>
          {(data) => (
            <MonthBars
              months={data.months.map((m) => m.month)}
              income={data.months.map((m) => m.in)}
              expense={data.months.map((m) => m.out)}
              legend={{ in: t('mar.main.in'), out: t('mar.main.out') }}
              onPick={(month) => go({ view: 'm', month })}
            />
          )}
        </QueryGate>
        <span className="text-[12px] text-muted">{t('mar.main.hint')}</span>
      </Box>
    </div>
  );
}

/** «Ближайшие платежи»: просроченное и на 45 дней вперёд — блок «Главного». */
export function NearestPayments() {
  const t = useT();
  const query = useQuery(mainPlanQuery);
  const win = useMgmtOpen();
  const go = useOpenCalendar();
  const late = query.data?.lateCount ?? 0;
  return (
    <div data-nearest="">
      <Box
        title={
          <span className="inline-flex items-center gap-2">
            {t('mar.main.soon')}
            {late ? (
              <span className="rounded-full bg-danger-btn px-2 text-[11.5px] text-white">
                {t('mar.main.late', { count: late })}
              </span>
            ) : null}
          </span>
        }
        actions={
          <button
            type="button"
            className={linkButtonClass()}
            onClick={() => go({ view: 'y', month: null })}
          >
            {t('mar.main.all')}
          </button>
        }
      >
        <QueryGate query={query}>
          {(data) =>
            data.rows.length ? (
              <div>
                {data.rows.map((x) => (
                  <PlanRow
                    key={x.id}
                    row={x}
                    today={data.today}
                    win={win}
                    canEdit={data.canEdit}
                    brief
                  />
                ))}
                {data.total > data.rows.length ? (
                  <p className="m-0 pt-2 text-[12px] text-muted">
                    {t('mar.main.more', { count: data.total - data.rows.length })}
                  </p>
                ) : null}
              </div>
            ) : (
              <BlockEmpty icon="ok">{t('mar.main.empty')}</BlockEmpty>
            )
          }
        </QueryGate>
      </Box>
      {win.dialogs}
    </div>
  );
}

/** Оба блока «Главного» рядом: план на полгода и ближайшие платежи. */
export function MainPlan() {
  return (
    <div data-main-plan="" className="grid grid-cols-2 items-start gap-3.5 max-md:grid-cols-1">
      <MainPlanBars />
      <NearestPayments />
    </div>
  );
}
