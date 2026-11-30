'use client';

import {
  calFiltersDefault,
  calPeriod,
  calStats,
  calStatTarget,
  type CalStatPart,
  type StatusTone,
} from '@buhuchet/domain';
import { Pill } from '@buhuchet/ui';
import { useRouter } from 'next/navigation';
import { useMemo, type KeyboardEvent } from 'react';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { presetHref } from '../lists/preset';
import { useShell } from '../shell/context';
import { statusName, statusTone } from '../status/status-view';
import { rangeLabel } from './calendar-model';
import type { CalendarApi } from './use-calendar';

/** Цвет полосы и точки статуса (прототип `.sb-<цвет>`, `.cdot.<цвет>`). */
const TONE_BG: Readonly<Record<StatusTone, string>> = {
  gray: 'bg-gray-btn',
  blue: 'bg-info',
  yellow: 'bg-warn',
  green: 'bg-ok',
  orange: 'bg-caution',
  red: 'bg-danger',
  purple: 'bg-violet',
  faint: 'bg-faint',
};

function Part({
  t,
  id,
  title,
  part,
  onPick,
}: {
  t: Translate;
  id: 'rep' | 'task';
  title: string;
  part: CalStatPart;
  onPick: (status: string) => void;
}) {
  const scale = id === 'rep' ? 'report' : 'task';
  const look = part.byStatus.map((x) => ({
    ...x,
    name: statusName(t, scale, x.status),
    bg: TONE_BG[statusTone(t, scale, x.status)],
  }));
  return (
    <div data-cal-st-part={id} className="flex flex-col gap-2 border-t border-line pt-2.5">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <b>{title}</b>
        <Pill size="sm">{part.total}</Pill>
        {part.over ? (
          <Pill tone="bad" size="sm" icon="alert">
            {t('cal.st.over', { n: part.over })}
          </Pill>
        ) : null}
      </div>
      {!part.total ? (
        <div className="text-[12.5px] text-muted">{t('cal.st.none')}</div>
      ) : (
        <>
          <div
            role="img"
            aria-label={look.map((x) => `${x.name} ${x.n}`).join(', ')}
            className="flex h-2.5 gap-0.5 overflow-hidden rounded-full"
          >
            {look.map((x) => (
              <i
                key={x.status}
                title={t('cal.st.chip', { status: x.name, n: x.n })}
                className={x.bg}
                style={{ flex: x.n }}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {look.map((x) => (
              <button
                key={x.status}
                type="button"
                data-cal-st-chip={`${id}:${x.status}`}
                title={t('cal.open_list')}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-raised px-2 py-0.5 text-[12px] hover:bg-row-hover"
                onClick={() => onPick(x.status)}
              >
                <i aria-hidden className={`inline-block h-2 w-2 rounded-full ${x.bg}`} />
                <span>{x.name}</span>
                <b className="tabular-nums">{x.n}</b>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Период «Статистики» для шапки блока (прототип `.st-per`). */
export function CalendarStatsPeriod({ cal }: { cal: CalendarApi }) {
  const t = useT();
  if (!cal.st) return null;
  const p = calPeriod(cal.st);
  return (
    <span data-cal-st-period="" className="text-[12.5px] font-semibold text-muted">
      {rangeLabel(t, p.from, p.to)}
    </span>
  );
}

const num = (v: number, cls = '') =>
  v ? (
    <td className={`px-2 py-1 text-right tabular-nums ${cls}`}>{v}</td>
  ) : (
    <td className="px-2 py-1 text-right text-faint tabular-nums">—</td>
  );

/**
 * «Статистика» «Главной» (замечания 29.11; прототип `calStatsHtml`, `calStatsRender`): период — срез
 * календаря или то, что он показывает; отчёты и задачи по статусам с полосой и чипами (чип открывает
 * список с фильтром); «По сотрудникам» — тому, кто видит чужое, строка ставит фильтр «Сотрудник».
 */
export function CalendarStats({ cal }: { cal: CalendarApi }) {
  const t = useT();
  const router = useRouter();
  const { access } = useShell();
  const { st, data, view } = cal;
  const p = st ? calPeriod(st) : null;
  const stats = useMemo(
    () =>
      st && data && view && p
        ? calStats(
            { reports: data.reports, tasks: data.tasks, tasksOn: data.tasksOn },
            view,
            p.from,
            p.to,
            { reportsAll: data.seeReportsAll, tasksAll: data.seeTasksAll },
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- период — по датам, а не по объекту
    [st, data, view, p?.from, p?.to],
  );
  if (!st || !p) return null;
  const filtered = !calFiltersDefault(cal.place, st.f) || st.grp !== 'all';
  const tasksAll = access.can('tasksAll');
  const go = (part: 'rep' | 'task', status: string) => {
    const target = calStatTarget(part, status, p.from, p.to, tasksAll);
    router.push(presetHref(target.module, target.tab, target.filters));
  };
  const pickEmp = (id: string) =>
    cal.update((s) => ({
      ...s,
      f: s.f.emp === id ? { ...s.f, emp: null } : { ...s.f, emp: id, who: 'all' },
    }));
  const names = new Map((data?.options.employees ?? []).map((o) => [o.id, o.name]));
  const emps = [...(stats?.employees ?? [])].sort((a, b) =>
    (names.get(a.employeeId) ?? '').localeCompare(names.get(b.employeeId) ?? '', 'ru'),
  );
  const seeR = emps.some((e) => e.reports);
  const seeT = emps.some((e) => e.tasks);
  const onKey = (id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Enter') pickEmp(id);
  };
  return (
    <div data-cal-stats={`${p.from}:${p.to}`} className="flex flex-col gap-2.5">
      <div className="text-[12.5px] text-muted">
        {t(p.sel ? 'cal.st.sel' : 'cal.st.view')}
        {filtered ? t('cal.st.filtered') : ''}
      </div>
      {stats?.reports ? (
        <Part
          t={t}
          id="rep"
          title={t('cal.st.reps')}
          part={stats.reports}
          onPick={(s) => go('rep', s)}
        />
      ) : null}
      {stats?.tasks ? (
        <Part
          t={t}
          id="task"
          title={t('cal.st.tasks')}
          part={stats.tasks}
          onPick={(s) => go('task', s)}
        />
      ) : null}
      {emps.length ? (
        <div data-cal-st-part="emp" className="flex flex-col gap-2 border-t border-line pt-2.5">
          <div className="flex flex-wrap items-baseline gap-2 text-[13px]">
            <b>{t('cal.st.emp')}</b>
            <span className="text-[12px] text-muted">{t('cal.st.emp_hint')}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px]">
              <thead className="text-[11.5px] text-muted">
                <tr>
                  <th rowSpan={2} className="px-2 py-1 text-left font-semibold">
                    {t('cal.st.col.emp')}
                  </th>
                  {seeR ? (
                    <th colSpan={3} className="px-2 py-1 font-semibold">
                      {t('cal.st.col.reps')}
                    </th>
                  ) : null}
                  {seeT ? (
                    <th colSpan={3} className="px-2 py-1 font-semibold">
                      {t('cal.st.col.tasks')}
                    </th>
                  ) : null}
                </tr>
                <tr>
                  {seeR ? (
                    <>
                      <th className="px-2 font-normal">{t('cal.st.col.n')}</th>
                      <th className="px-2 font-normal">{t('cal.st.col.done')}</th>
                      <th className="px-2 font-normal">{t('cal.st.col.over')}</th>
                    </>
                  ) : null}
                  {seeT ? (
                    <>
                      <th className="px-2 font-normal">{t('cal.st.col.n')}</th>
                      <th className="px-2 font-normal">{t('cal.st.col.tdone')}</th>
                      <th className="px-2 font-normal">{t('cal.st.col.over')}</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {emps.map((e) => {
                  const on = st.f.emp === e.employeeId;
                  return (
                    <tr
                      key={e.employeeId}
                      data-cal-st-emp={e.employeeId}
                      tabIndex={0}
                      aria-pressed={on}
                      className={`cursor-pointer border-t border-line hover:bg-row-hover ${on ? 'bg-sel' : ''}`}
                      onClick={() => pickEmp(e.employeeId)}
                      onKeyDown={onKey(e.employeeId)}
                    >
                      <td className="px-2 py-1">{names.get(e.employeeId) ?? '—'}</td>
                      {e.reports ? (
                        <>
                          {num(e.reports.n)}
                          {num(e.reports.done, 'text-ok')}
                          {num(e.reports.over, 'text-danger')}
                        </>
                      ) : null}
                      {e.tasks ? (
                        <>
                          {num(e.tasks.n)}
                          {num(e.tasks.done, 'text-ok')}
                          {num(e.tasks.over, 'text-danger')}
                        </>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {stats && !stats.reports && !stats.tasks ? (
        <div className="text-[12.5px] text-muted">{t('cal.st.nothing')}</div>
      ) : null}
    </div>
  );
}
