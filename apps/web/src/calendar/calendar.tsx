'use client';

import {
  addDays,
  CAL_VIEWS,
  calChips,
  calFiltersDefault,
  calGrid,
  calIsInit,
  calIsoWeek,
  calQuick,
  calReset,
  calShift,
  calSwipeSel,
  calWeekStart,
  formatDateRu,
  lastDayOf,
  monthOf,
  type CalEvent,
  type CalViewKind,
  type IsoDate,
} from '@buhuchet/domain';
import {
  buttonClass,
  DockSlot,
  Icon,
  iconButtonClass,
  linkButtonClass,
  MenuItems,
  Note,
  Popover,
  Segments,
  Tag,
  useToast,
  type IconName,
} from '@buhuchet/ui';
import {
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { CalendarFilters } from './calendar-filters';
import {
  calLookups,
  dayFacts,
  dowShort,
  filterChips,
  monthCells,
  viewTitle,
  weekDays,
  type CalLookups,
} from './calendar-model';
import { ChipButton, CountPills, Dot } from './calendar-parts';
import { CalendarSlice, type CalendarOpeners, type SliceSel } from './calendar-slice';
import type { CalendarApi } from './use-calendar';

/*
 * Общий календарь (доработки 29.11.2026; прототип modules/calendar.js, `calRender`, `calMount`): шапка
 * со стрелками, «Сегодня», «Весь календарь», мини-кнопки «Все / Задачи / Отчёты» и «Праздники», вид
 * выпадающим списком, «Фильтры», «Сбросить»; чипы фильтров; месяц, неделя, день или список; срез сбоку
 * (на телефоне — снизу).
 */

const VIEW_ICON: Readonly<Record<CalViewKind, IconName>> = {
  day: 'calendar',
  week: 'columns',
  month: 'table',
  list: 'list',
};

type Sel = { from: IsoDate; to: IsoDate };
const same = (a: Sel | null, b: Sel) => !!a && a.from === b.from && a.to === b.to;
const inSel = (sel: Sel | null, d: IsoDate) => !!sel && d >= sel.from && d <= sel.to;

/** Действия календаря поверх `update` (прототип `calMount`). */
function useActions(cal: CalendarApi) {
  const { place, today, update } = cal;
  return {
    shift: (k: -1 | 0 | 1) =>
      update((s) => ({
        ...s,
        anchor: calShift(s.view, s.anchor, k, today),
        sel: s.view === 'day' ? null : s.sel,
      })),
    setView: (v: CalViewKind) =>
      update((s) => ({
        ...s,
        view: v,
        anchor: v === 'day' && s.sel ? s.sel.from : s.anchor,
        sel: v === 'day' || v === 'list' ? null : s.sel,
      })),
    toggleSel: (r: Sel, toMonth = false) =>
      update((s) => ({
        ...s,
        sel: same(s.sel, r) ? null : r,
        view: toMonth && s.view === 'list' ? 'month' : s.view,
      })),
    day: (d: IsoDate) =>
      update((s) => {
        if (s.view === 'day') return s;
        if (s.view === 'list') return { ...s, view: 'month', anchor: d, sel: { from: d, to: d } };
        return { ...s, sel: same(s.sel, { from: d, to: d }) ? null : { from: d, to: d } };
      }),
    quick: (k: 'd' | 'w' | 'm') =>
      update((s) => {
        if (s.view === 'day' && k === 'd') return { ...s, anchor: today };
        const r = calQuick(k, today);
        return {
          ...s,
          sel: r,
          anchor: r.from,
          view: s.view === 'day' || s.view === 'list' ? 'month' : s.view,
        };
      }),
    close: () =>
      update((s) => ({
        ...s,
        noDef: !s.sel && place === 'home' ? true : s.noDef,
        sel: null,
        full: false,
      })),
    full: () => update((s) => ({ ...s, full: !s.full })),
    swipe: (k: -1 | 1) =>
      update((s) => {
        if (s.view === 'month' && s.sel) {
          const sel = calSwipeSel(s.sel, k);
          return { ...s, sel, anchor: sel.from };
        }
        return { ...s, anchor: calShift(s.view, s.anchor, k, today) };
      }),
  };
}

/** Строка «В течение месяца» (`.cal-strip`): задачи «На месяц» и их повторы, нажатие — срез месяца. */
function MonthStrip({
  t,
  events,
  month,
  onPick,
}: {
  t: Translate;
  events: CalEvent[];
  month: string;
  onPick: (m: string) => void;
}) {
  const counts = calGrid(events.filter((e) => e.month)).months[month];
  if (!counts) return null;
  return (
    <button
      type="button"
      data-cal-strip={month}
      className="flex w-full cursor-pointer flex-wrap items-center gap-1.5 rounded-lg bg-violet-bg px-2.5 py-1.5 text-left text-[12.5px]"
      onClick={() => onPick(month)}
    >
      <Icon name="task" size="sm" />
      <b>{t('cal.month_strip')}</b>
      <CountPills t={t} counts={counts} compact={false} />
    </button>
  );
}

const HINT = 'text-[12px] text-muted';

function MonthView({
  cal,
  t,
  split,
  onDay,
  onWeek,
  onMonth,
}: {
  cal: CalendarApi;
  t: Translate;
  split: boolean;
  onDay: (d: IsoDate) => void;
  onWeek: (start: IsoDate) => void;
  onMonth: (m: string) => void;
}) {
  const st = cal.st!;
  const m = monthOf(st.anchor);
  const { start, weeks } = monthCells(st, cal.phone);
  const end = addDays(start, 7 * weeks - 1);
  const first = `${m}-01` < start ? `${m}-01` : start;
  const last = lastDayOf(m) > end ? lastDayOf(m) : end;
  const events = cal.events(first, last);
  const grid = calGrid(events);
  const compact = split || cal.phone;
  const homeDef = cal.place === 'home' && !st.sel && !cal.phone && !st.noDef;
  const cells: ReactNode[] = [];
  for (let w = 0; w < weeks; w++) {
    const ws = addDays(start, 7 * w);
    const n = calIsoWeek(ws);
    cells.push(
      <button
        key={`w-${ws}`}
        type="button"
        data-cal-week={ws}
        title={t('cal.week_tip', { n })}
        aria-label={t('cal.week_n', { n })}
        className="grid cursor-pointer place-items-center self-stretch rounded-md text-[10.5px] text-faint tabular-nums hover:bg-row-hover hover:text-ink"
        onClick={() => onWeek(ws)}
      >
        {n}
      </button>,
    );
    for (const d of weekDays(ws)) {
      const counts = grid.days[d] ?? {};
      const total = Object.values(counts).reduce((a, x) => a + (x ?? 0), 0);
      const inM = monthOf(d) === m;
      const fx = dayFacts(cal.prod, d, st.hol);
      const sel = inSel(st.sel, d);
      const label = fx.holiday
        ? t('cal.day_aria_hol', { date: formatDateRu(d), hol: fx.holiday, n: total })
        : t('cal.day_aria', { date: formatDateRu(d), n: total });
      cells.push(
        <button
          key={d}
          type="button"
          data-cal-day={d}
          data-today={d === cal.today ? '' : undefined}
          aria-pressed={sel}
          aria-label={label}
          title={fx.holiday || (fx.workSat ? t('cal.work_sat') : undefined)}
          className={[
            'flex min-w-0 cursor-pointer flex-col gap-[3px] rounded-lg border border-line-strong text-left transition-shadow hover:shadow-flat',
            compact ? 'min-h-[54px] px-1.5 py-1' : 'min-h-[92px] px-2 py-1.5',
            fx.holiday ? 'bg-danger-bg' : fx.working ? 'bg-raised' : 'bg-pane-alt',
            inM || weeks === 1 ? '' : 'opacity-40',
            d === cal.today ? 'shadow-[inset_0_0_0_2px_var(--color-accent)]' : '',
            sel ? 'shadow-btn-active' : '',
          ].join(' ')}
          onClick={() => onDay(d)}
        >
          <span
            className={`flex justify-between gap-1 text-[13px] font-bold tabular-nums ${fx.holiday ? 'text-danger' : ''}`}
          >
            <span>{Number(d.slice(8))}</span>
            {fx.workSat ? (
              <span className="text-[10.5px] font-[650] text-ok">{t('cal.work_sat_short')}</span>
            ) : !fx.working && inM && !compact ? (
              <span className="text-[11px] font-[450] text-faint">{t('cal.off_short')}</span>
            ) : null}
          </span>
          {fx.holiday && inM && !compact ? (
            <span className="overflow-hidden text-[10.5px] leading-[1.2] text-ellipsis whitespace-nowrap text-danger max-md:hidden">
              {fx.holiday}
            </span>
          ) : null}
          <span
            className={`mt-auto flex max-w-full gap-0.5 overflow-hidden ${compact ? 'w-full flex-row items-center justify-between max-md:flex-col max-md:items-start' : 'flex-col items-start'} ${homeDef ? '[&_[data-pill]]:text-[10.5px] [&_[data-pill]_svg]:hidden' : ''}`}
          >
            <CountPills t={t} counts={counts} compact={compact} />
          </span>
        </button>,
      );
    }
  }
  return (
    <>
      <MonthStrip t={t} events={events} month={m} onPick={onMonth} />
      <div
        data-cal-month={m}
        className="grid grid-cols-[30px_repeat(7,minmax(0,1fr))] gap-1.5 max-md:grid-cols-[22px_repeat(7,minmax(0,1fr))] max-md:gap-[3px]"
      >
        <div />
        {Array.from({ length: 7 }, (_, i) => (
          <div
            key={i}
            className="px-1.5 text-[11px] font-bold tracking-[0.07em] text-faint uppercase"
          >
            {dowShort(t, i)}
          </div>
        ))}
        {cells}
      </div>
      {weeks === 1 ? <div className={HINT}>{t('cal.swipe_hint')}</div> : null}
      {!st.sel && cal.place !== 'home' ? <div className={HINT}>{t('cal.day_hint')}</div> : null}
    </>
  );
}

function WeekView({
  cal,
  t,
  look,
  split,
  open,
  onDay,
  onMonth,
}: {
  cal: CalendarApi;
  t: Translate;
  look: CalLookups;
  split: boolean;
  open: CalendarOpeners;
  onDay: (d: IsoDate) => void;
  onMonth: (m: string) => void;
}) {
  const st = cal.st!;
  const from = calWeekStart(st.anchor);
  const events = cal.events(from, addDays(from, 6));
  const byDay = (d: IsoDate) => events.filter((e) => !e.month && e.date === d);
  const lim = split ? 3 : 8;
  return (
    <>
      <MonthStrip t={t} events={events} month={monthOf(from)} onPick={onMonth} />
      <div data-cal-weekview={from} className="grid grid-cols-7 gap-1.5 max-md:grid-cols-1">
        {weekDays(from).map((d, i) => {
          const fx = dayFacts(cal.prod, d, st.hol);
          const rows = calChips(byDay(d));
          const sel = inSel(st.sel, d);
          return (
            <div
              key={d}
              data-cal-wday={d}
              className={[
                'flex min-w-0 flex-col rounded-lg border border-line-strong',
                split ? 'min-h-[120px]' : 'min-h-[180px]',
                'max-md:min-h-0',
                fx.holiday ? 'bg-danger-bg' : fx.working ? 'bg-raised' : 'bg-pane-alt',
                d === cal.today ? 'shadow-[inset_0_0_0_2px_var(--color-accent)]' : '',
                sel ? 'shadow-btn-active' : '',
              ].join(' ')}
            >
              <button
                type="button"
                data-cal-day={d}
                aria-pressed={sel}
                className="flex cursor-pointer flex-wrap items-baseline gap-1.5 border-b border-line px-2 py-1.5 text-left text-[12px] text-muted max-md:border-b-0"
                onClick={() => onDay(d)}
              >
                <span>{dowShort(t, i)}</span>
                <b className={`text-[15px] ${fx.holiday ? 'text-danger' : 'text-ink'}`}>
                  {Number(d.slice(8))}
                </b>
                {fx.holiday ? (
                  <span className="w-full text-[10.5px] text-danger">{fx.holiday}</span>
                ) : fx.workSat ? (
                  <span className="w-full text-[10.5px] font-[650] text-ok">
                    {t('cal.work_day')}
                  </span>
                ) : null}
              </button>
              <div className="flex flex-col gap-[3px] p-[5px]">
                {rows.slice(0, lim).map((c, j) => (
                  <ChipButton
                    key={j}
                    t={t}
                    chip={c}
                    data={look}
                    onDay={() => onDay(d)}
                    onTask={open.task}
                    onSeries={open.series}
                  />
                ))}
                {rows.length > lim ? (
                  <button
                    type="button"
                    className={`${linkButtonClass()} self-start text-[12px] normal-case`}
                    onClick={() => onDay(d)}
                  >
                    {t('cal.more', { n: rows.length - lim })}
                  </button>
                ) : null}
                {!rows.length ? <span className="px-1 py-0.5 text-faint">—</span> : null}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function ListView({
  cal,
  t,
  look,
  open,
  onDay,
  onMonth,
}: {
  cal: CalendarApi;
  t: Translate;
  look: CalLookups;
  open: CalendarOpeners;
  onDay: (d: IsoDate) => void;
  onMonth: (m: string) => void;
}) {
  const st = cal.st!;
  const m = monthOf(st.anchor);
  const events = cal.events(`${m}-01`, lastDayOf(m));
  const days = [...new Set(events.filter((e) => !e.month).map((e) => e.date))].sort();
  return (
    <>
      <MonthStrip t={t} events={events} month={m} onPick={onMonth} />
      {!days.length ? (
        <div data-cal-list-empty="" className="px-0.5 py-3 text-muted">
          {t('cal.list_empty')}
        </div>
      ) : (
        <div data-cal-list={m} className="flex flex-col gap-1.5">
          {days.map((d) => {
            const hol = dayFacts(cal.prod, d, st.hol).holiday;
            const i = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
            return (
              <div
                key={d}
                data-cal-lday={d}
                className="grid grid-cols-[70px_minmax(0,1fr)] gap-2.5 border-b border-line py-1.5"
              >
                <button
                  type="button"
                  data-cal-day={d}
                  className="flex cursor-pointer flex-col text-left text-[11.5px] text-muted"
                  onClick={() => onDay(d)}
                >
                  <b
                    className={`text-[20px] tabular-nums ${d === cal.today ? 'text-accent' : 'text-ink'}`}
                  >
                    {Number(d.slice(8))}
                  </b>
                  <span>
                    {dowShort(t, i)}
                    {hol ? (
                      <>
                        {' · '}
                        <span className="text-danger">{hol}</span>
                      </>
                    ) : null}
                  </span>
                </button>
                <div className="flex flex-wrap content-start gap-1">
                  {calChips(events.filter((e) => !e.month && e.date === d)).map((c, j) => (
                    <ChipButton
                      key={j}
                      t={t}
                      chip={c}
                      data={look}
                      onDay={() => onDay(d)}
                      onTask={open.task}
                      onSeries={open.series}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Шапка (прототип `calRender` → `head`, `calMiniHtml`, `calResetHtml`). */
function Head({
  cal,
  t,
  back,
  act,
}: {
  cal: CalendarApi;
  t: Translate;
  back: boolean;
  act: ReturnType<typeof useActions>;
}) {
  const toast = useToast();
  const st = cal.st!;
  const nf = !calFiltersDefault(cal.place, st.f);
  const init = calIsInit(cal.place, st, cal.today);
  const viewName = t(`cal.view.${st.view}`);
  return (
    <div data-cal-head="" className="flex flex-wrap items-center gap-2 max-md:gap-1.5">
      <button
        type="button"
        data-cal-move="-1"
        className={iconButtonClass()}
        aria-label={t('cal.prev')}
        onClick={() => act.shift(-1)}
      >
        <Icon name="left" />
      </button>
      <h3
        data-cal-title=""
        className="m-0 min-w-0 text-[15.5px] font-bold max-md:flex-[1_1_auto] max-md:text-center max-md:text-[15px]"
      >
        {viewTitle(t, st)}
      </h3>
      <button
        type="button"
        data-cal-move="1"
        className={iconButtonClass()}
        aria-label={t('cal.next')}
        onClick={() => act.shift(1)}
      >
        <Icon name="right" />
      </button>
      <button
        type="button"
        data-cal-move="0"
        className={buttonClass('ghost', 'sm')}
        onClick={() => act.shift(0)}
      >
        {t('cal.today')}
      </button>
      {back ? (
        <button
          type="button"
          data-cal-all=""
          className={`${buttonClass('default', 'sm')} border border-accent`}
          title={t('cal.all_tip')}
          aria-label={t('cal.all')}
          onClick={act.close}
        >
          <Icon name="calendar" size="sm" />
          <span className="max-md:hidden">{t('cal.all')}</span>
        </button>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 max-md:order-8 max-md:basis-full max-md:gap-1.5 max-md:[&_[data-segments]]:flex max-md:[&_[data-segments]]:flex-1 max-md:[&_[data-segments]>button]:flex-1">
        {cal.place === 'home' ? (
          <Segments
            label={t('cal.grp')}
            size="sm"
            value={st.grp}
            onChange={(grp) => cal.update((s) => ({ ...s, grp }))}
            options={(['all', 'task', 'rep'] as const)
              .filter((k) => k !== 'task' || cal.data?.tasksOn !== false)
              .map((k) => ({ value: k, label: t(`cal.grp.${k}`) }))}
          />
        ) : null}
        <button
          type="button"
          data-cal-hol=""
          aria-pressed={st.hol}
          title={t(st.hol ? 'cal.hol_hide' : 'cal.hol_show')}
          className={`${buttonClass('default', 'sm')} ${st.hol ? 'bg-danger-bg' : 'text-muted'}`}
          onClick={() => cal.update((s) => ({ ...s, hol: !s.hol }))}
        >
          <Dot color={st.hol ? 'red' : 'faint'} />
          {t('cal.hol')}
        </button>
      </div>
      <div className="flex-1 max-md:hidden" />
      <Popover
        label={t('cal.view.title')}
        role="menu"
        placement="bottom-end"
        trigger={({ open, toggle, id }) => (
          <button
            type="button"
            data-cal-view={st.view}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={id}
            aria-label={t('cal.view.aria', { view: viewName })}
            title={t('cal.view.title')}
            className={buttonClass('default', 'sm')}
            onClick={toggle}
          >
            {viewName}
            <Icon name="down" size="sm" />
          </button>
        )}
      >
        {(close) => (
          <MenuItems
            active={st.view}
            items={CAL_VIEWS.map((v) => ({ id: v, label: t(`cal.view.${v}`), icon: VIEW_ICON[v] }))}
            onSelect={(v) => {
              close();
              act.setView(v as CalViewKind);
            }}
          />
        )}
      </Popover>
      <Popover
        label={t('cal.filters')}
        role="dialog"
        padded
        placement="bottom-end"
        // Без `relative`: окно фильтров открывается у правого края шапки календаря, как раньше.
        className="max-md:order-6 max-md:flex max-md:flex-[1_1_auto]"
        trigger={({ open, toggle, id }) => (
          <button
            type="button"
            data-cal-filters={nf ? 'on' : ''}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={id}
            aria-label={nf ? t('cal.filters_on_aria') : t('cal.filters')}
            className={`${buttonClass(nf ? 'default' : 'ghost', 'sm')} max-md:w-full max-md:justify-center ${nf ? 'border border-accent' : ''}`}
            onClick={toggle}
          >
            <Icon name="filter" size="sm" />
            {/* Н-92: на телефоне подпись видна (прототип `.cal-tb [data-cf] .cl{display:inline}`). */}
            <span>{t(nf ? 'cal.filters_on' : 'cal.filters')}</span>
          </button>
        )}
      >
        {(close) => <CalendarFilters cal={cal} close={close} />}
      </Popover>
      <button
        type="button"
        data-cal-reset=""
        disabled={init}
        aria-label={t('cal.reset')}
        title={t(init ? 'cal.reset_init' : 'cal.reset_tip')}
        className={`${buttonClass('default', 'sm')} max-md:flex-[1_1_auto] max-md:justify-center ${init ? '' : 'border border-accent'}`}
        onClick={() => {
          cal.update(() => calReset(cal.place, cal.today));
          toast(t('cal.reset_done'));
        }}
      >
        <Icon name="refresh" size="sm" />
        <span>{t('cal.reset')}</span>
      </button>
      {/* «+ Добавить» модуля — в конце шапки календаря (прототип v177: `.calhead` — `pg-bar`). */}
      <DockSlot prio={1} />
    </div>
  );
}

/**
 * Календарь места. `cal` — `useCalendar(place, today)`; `open` — что открывают строки и «+ Задача».
 * На «Главной» без выбранного дня сбоку — «Сегодня и просроченное»; «Весь календарь» убирает его до
 * «Сбросить» (решение 29.11, вопрос 2 «А»).
 */
export function Calendar({
  cal,
  open,
  grid,
}: {
  cal: CalendarApi;
  open: CalendarOpeners;
  /** Таблица среза модуля («Отчеты для сдачи», «Задачи») вместо разделов среза. */
  grid?: (sel: SliceSel) => ReactNode;
}) {
  const t = useT();
  const act = useActions(cal);
  const look = useMemo(() => calLookups(cal.data), [cal.data]);
  const mainRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const st = cal.st;
  const split = !!st?.sel && (st.view === 'month' || st.view === 'week');
  const full = split && !!st?.full && !cal.phone;
  const homeDef =
    cal.place === 'home' && !!st && !st.sel && st.view === 'month' && !cal.phone && !st.noDef;
  const selKey = st?.sel ? `${st.sel.from}:${st.sel.to}` : '';

  // Телефон: срез снизу — прокрутить к нему после выбора (прототип `calSideFocus`).
  useEffect(() => {
    if (cal.phone && selKey) sideRef.current?.scrollIntoView({ block: 'nearest' });
  }, [cal.phone, selKey]);

  // ПК: срез рядом с месяцем не длиннее календаря — список внутри прокручивается сам (замечания к v174).
  const fit = !cal.phone && !full && st?.view !== 'week' && (split || homeDef);
  useEffect(() => {
    const main = mainRef.current;
    const side = sideRef.current;
    if (!fit || !main || !side) {
      if (side) side.style.maxHeight = '';
      return;
    }
    const set = () => {
      side.style.maxHeight = `${Math.max(main.offsetHeight, 420)}px`;
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(main);
    return () => ro.disconnect();
  }, [fit]);

  // Пока нет настроек вида — заглушка «грузится»: «Показать как» и «Перейти» ждут календарь, а не
  // выбрасывают его облачка (docs/typical-mistakes.md № 81).
  if (!st) return <div data-cal-loading="" className="min-h-[200px]" aria-busy="true" />;

  const onWeek = (ws: IsoDate) => act.toggleSel({ from: ws, to: addDays(ws, 6) });
  const onMonth = (m: string) => act.toggleSel({ from: `${m}-01`, to: lastDayOf(m) }, true);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && st.sel) cal.update((s) => ({ ...s, sel: null }));
  };
  const swipeOn = cal.phone && (st.view === 'month' || st.view === 'week');
  const onTouchStart = (e: TouchEvent) => {
    touch.current =
      e.touches.length > 1 ? null : { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const t0 = touch.current;
    touch.current = null;
    const p = e.changedTouches[0];
    if (!t0 || !p) return;
    const dx = p.clientX - t0.x;
    const dy = p.clientY - t0.y;
    if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
    act.swipe(dx < 0 ? 1 : -1);
  };

  let main: ReactNode = null;
  let side: ReactNode = null;
  if (st.view === 'month')
    main = (
      <MonthView cal={cal} t={t} split={split} onDay={act.day} onWeek={onWeek} onMonth={onMonth} />
    );
  else if (st.view === 'week')
    main = (
      <WeekView
        cal={cal}
        t={t}
        look={look}
        split={split}
        open={open}
        onDay={act.day}
        onMonth={onMonth}
      />
    );
  else if (st.view === 'list')
    main = <ListView cal={cal} t={t} look={look} open={open} onDay={act.day} onMonth={onMonth} />;
  const sliceSel =
    st.view === 'day'
      ? { from: st.anchor, to: st.anchor }
      : split || homeDef
        ? (st.sel ?? { from: cal.today, to: cal.today, def: true })
        : null;
  if (sliceSel)
    side = (
      <CalendarSlice
        cal={cal}
        sel={sliceSel}
        closable={st.view !== 'day' && !homeDef}
        open={open}
        onQuick={act.quick}
        onClose={act.close}
        onFull={cal.place !== 'home' && !cal.phone && split ? act.full : undefined}
        grid={grid?.(sliceSel)}
      />
    );
  const chips = cal.data ? filterChips(t, cal.place, st.f, cal.data.options) : [];
  const cols = full
    ? 'grid-cols-[minmax(0,1fr)]'
    : split && st.view === 'month'
      ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] max-md:grid-cols-[minmax(0,1fr)]'
      : homeDef
        ? 'grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)] max-md:grid-cols-[minmax(0,1fr)]'
        : 'grid-cols-[minmax(0,1fr)]';
  return (
    <div
      data-calendar={cal.place}
      data-cal-state={st.view}
      className="flex min-w-0 flex-col gap-2.5"
      onKeyDown={onKeyDown}
    >
      <Head cal={cal} t={t} back={split || homeDef} act={act} />
      {chips.length ? (
        <div data-cal-chips="" className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <Tag key={c}>{c}</Tag>
          ))}
          <button
            type="button"
            data-cal-chips-reset=""
            className={`${linkButtonClass()} normal-case`}
            onClick={() => cal.update((s) => ({ ...s, f: calReset(cal.place, cal.today).f }))}
          >
            {t('cal.reset')}
          </button>
        </div>
      ) : null}
      {cal.failed && !cal.data ? (
        <Note tone="bad" icon="alert">
          <span>{t('cal.load_error')}</span>{' '}
          <button type="button" className={linkButtonClass()} onClick={cal.retry}>
            {t('grid.retry')}
          </button>
        </Note>
      ) : null}
      <div
        data-cal-body={split ? 'split' : homeDef ? 'home' : 'one'}
        data-cal-full={full ? '' : undefined}
        aria-busy={cal.loading}
        className={`grid items-start gap-3.5 ${cols}`}
      >
        {main && !full ? (
          <div
            ref={mainRef}
            className="flex min-w-0 flex-col gap-2"
            onTouchStart={swipeOn ? onTouchStart : undefined}
            onTouchEnd={swipeOn ? onTouchEnd : undefined}
          >
            {main}
          </div>
        ) : null}
        {side ? (
          <div
            ref={sideRef}
            data-cal-side=""
            className={`flex min-w-0 flex-col gap-2.5 overflow-auto rounded-xl border border-line px-3.5 py-3 max-md:px-2.5 max-md:py-2.5 ${st.view === 'day' ? 'bg-raised' : 'bg-pane-alt'}`}
          >
            {side}
          </div>
        ) : null}
      </div>
      {cal.place === 'rep' ? <div className={HINT}>{t('cal.rep_hint')}</div> : null}
    </div>
  );
}
