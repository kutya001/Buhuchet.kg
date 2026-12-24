'use client';

import {
  addDays,
  calendarCount,
  calendarLiveSource,
  calendarMonthDays,
  calendarMonths,
  calendarRangeDays,
  calendarSpecialDays,
  calendarSum,
  diffDays,
  lastDayOf,
  monthOf,
  weekdayMondayFirst,
  type CalendarCount,
  type CalendarView,
  type CalendarViewKind,
  type IsoDate,
  type UiTextKey,
} from '@buhuchet/domain';
import type { CalendarDayRow, ProductionCalendarState } from '@buhuchet/shared';
import {
  buttonClass,
  EmptyState,
  Icon,
  DockSlot,
  Note,
  PHONE_QUERY,
  Plate,
  Segments,
  useMediaQuery,
  type ActionEntry,
  type IconName,
  type PlateColor,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useT } from '../l10n/provider';
import {
  dayText,
  isPreliminary,
  loadedYear,
  longDate,
  monthName,
  numText,
  orderText,
  plainName,
  prodCalStateQuery,
  viewOf,
} from './prod-cal-data';
import { DayDialog, DayInfo } from './prod-cal-day';
import { DaysList } from './prod-cal-list';
import { NormTable, RangeBox } from './prod-cal-stat';
import {
  setProdCal,
  showProdCalDay,
  useProdCal,
  type ProdCalHighlight,
  type ProdCalView,
} from './prod-cal-store';
import './prod-cal.css';

/** Чем вкладка Админки отличается от просмотра: правка дня, загрузка файла года, меню строк «Списка». */
export interface ProdCalAdmin {
  onEdit: (date: IsoDate) => void;
  onLoad: () => void;
  rowActions: (x: CalendarDayRow) => readonly ActionEntry[];
  /** Полоса «Выгрузить» и «Загрузить» над «Списком». */
  listBar: ReactNode;
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
/** Виды дней в обозначениях; первые три — всегда, остальные — когда такие дни в году есть. */
const LEGEND: readonly CalendarViewKind[] = ['std', 'short', 'sth', 'wk', 'hol', 'off', 'work'];
const LEGEND_ALWAYS: readonly CalendarViewKind[] = ['std', 'wk', 'hol'];
const ARROWS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/** Месяц года: заголовок с нормой и дни кнопками (прототип pcalMonHtml). */
function MonthCard({
  view,
  year,
  month,
  count,
  today,
  selected,
  onPick,
}: {
  view: CalendarView;
  year: number;
  month: number;
  count: CalendarCount;
  today: IsoDate;
  selected: IsoDate;
  onPick: (d: IsoDate) => void;
}) {
  const t = useT();
  const days = calendarMonthDays(year, month);
  const current = monthOf(days[0]!) === monthOf(today);
  return (
    <section className={`pcal-m${current ? ' cur' : ''}`} data-pcal-month={month}>
      <h3>
        {monthName(t, month)}
        <span title={t('prodcal.month.hint')}>
          {t('prodcal.month.norm', { d: count.d5, h: numText(count.h40) })}
        </span>
      </h3>
      <div className="pcal-g">
        {WEEKDAYS.map((d) => (
          <span key={d} className="pcal-w">
            {t(`shell.dow.${d}`)}
          </span>
        ))}
        {Array.from({ length: weekdayMondayFirst(days[0]!) }, (_, i) => (
          <span key={`pad${i}`} />
        ))}
        {days.map((d) => {
          const kind = view.kind(d);
          const name = view.name(d);
          const kindText = t(`prodcal.kind.${kind}`);
          const cls = ['pcal-d', kind];
          if (view.mark(d)?.h && kind !== 'hol') cls.push('gh');
          if (d === today) cls.push('today');
          if (d === selected) cls.push('sel');
          return (
            <button
              key={d}
              type="button"
              className={cls.join(' ')}
              data-pcal-date={d}
              data-kind={kind}
              tabIndex={d === selected ? 0 : -1}
              aria-pressed={d === selected}
              title={name && name !== kindText ? `${name} · ${kindText}` : kindText}
              aria-label={`${longDate(t, d)}, ${dayText(t, view, d)}`}
              onClick={() => onPick(d)}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Обозначения цветов под месяцами. */
function Legend({ view, year }: { view: CalendarView; year: number }) {
  const t = useT();
  const special = calendarSpecialDays(view, year);
  const used = (k: CalendarViewKind) =>
    LEGEND_ALWAYS.includes(k) ||
    special.some((x) => x.kind === k || (k === 'sth' && !!view.mark(x.date)?.h));
  const label = (k: CalendarViewKind) =>
    k === 'sth' || k === 'hol' ? t(`prodcal.legend.${k}`) : t(`prodcal.kind.${k}`);
  return (
    <div className="pcal-leg" data-pcal-legend="">
      {LEGEND.filter(used).map((k) => (
        <span key={k}>
          <i className={`pcal-d ${k === 'sth' ? 'std gh' : k}`} aria-hidden="true">
            {k === 'wk' ? 6 : 1}
          </i>
          {label(k)}
        </span>
      ))}
    </div>
  );
}

/**
 * «Производственный календарь» (доработки 23.12.2026, П2; прототип v215 renderProdCal): год по дням,
 * сведения о дне, плашки, норма рабочего времени, рабочие дни между датами. Одно и то же окно у
 * организации («Справочники», просмотр и «Сообщить о неточности») и в Админке (`admin` — правка).
 */
export function ProdCalendar({
  admin,
  onReport,
}: {
  admin?: ProdCalAdmin;
  /** «Сообщить о неточности»: день или пусто — сегодня без «Как показано сейчас». */
  onReport?: (date: IsoDate | null, state: ProductionCalendarState) => void;
}) {
  const t = useT();
  const query = useQuery(prodCalStateQuery);
  if (query.data) return <Loaded state={query.data} admin={admin} onReport={onReport} />;
  if (query.isError)
    return (
      <EmptyState
        icon="alert"
        title={t('prodcal.load_error')}
        text={t('grid.load_error_text')}
        actions={[
          {
            id: 'retry',
            label: t('grid.retry'),
            icon: 'refresh',
            onClick: () => void query.refetch(),
          },
        ]}
      />
    );
  return <div className="h-64" aria-busy="true" />;
}

function Loaded({
  state,
  admin,
  onReport,
}: {
  state: ProductionCalendarState;
  admin?: ProdCalAdmin;
  onReport?: (date: IsoDate | null, state: ProductionCalendarState) => void;
}) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const st = useProdCal();
  const root = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<DialogSlot<IsoDate> | null>(null);
  const view = useMemo(() => viewOf(state), [state]);
  const { today } = state;
  const thisYear = Number(today.slice(0, 4));
  // Годы для просмотра: загруженные, текущий и следующий (прототип pcalYears).
  const years = [...new Set([...state.years.map((y) => y.year), thisYear, thisYear + 1])].sort(
    (a, b) => a - b,
  );
  const year = st.year !== null && years.includes(st.year) ? st.year : thisYear;
  const day =
    st.day && Number(st.day.slice(0, 4)) === year
      ? st.day
      : year === thisYear
        ? today
        : `${year}-01-01`;
  const range = st.range ?? { from: today, to: lastDayOf(monthOf(today)) };
  const at = years.indexOf(year);
  const info = loadedYear(view, year);
  const full = calendarMonths(view, year, false);
  const byOrder = calendarSum(calendarMonths(view, year, true));
  const withLunar = calendarSum(full);
  const left =
    year === thisYear
      ? calendarCount(
          calendarRangeDays(today, diffDays(`${year}-12-31`, today) + 1),
          calendarLiveSource(view, false),
        ).d5
      : null;
  const need = [thisYear, thisYear + 1].filter((y) => !loadedYear(view, y));
  const preliminary = calendarSpecialDays(view, year).filter((x) => isPreliminary(x.name));
  const yearView = st.view === 'year';

  // Переход к дню: на телефоне месяц этого дня — на экран.
  useEffect(() => {
    if (!st.jump || !window.matchMedia(PHONE_QUERY).matches) return;
    const month = Number((st.day ?? today).slice(5, 7));
    const timer = setTimeout(
      () =>
        root.current
          ?.querySelector(`[data-pcal-month="${month}"]`)
          ?.scrollIntoView({ block: 'center' }),
      60,
    );
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только на новый переход, а не на выбор дня
  }, [st.jump]);

  const pick = (d: IsoDate) => {
    setProdCal({ day: d, year: Number(d.slice(0, 4)) });
    if (phone || !yearView) setDialog(openSlot(d));
  };
  const actions = {
    onPick: pick,
    ...(admin ? { onEdit: admin.onEdit } : {}),
    ...(onReport ? { onReport: (d: IsoDate) => onReport(d, state) } : {}),
  };

  // Стрелки ходят по дням, Enter и пробел выбирают (нажатие кнопки).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = (e.target as HTMLElement).dataset.pcalDate;
    const step = ARROWS[e.key];
    if (!from || !step) return;
    e.preventDefault();
    const d = addDays(from, step);
    const button = root.current?.querySelector<HTMLElement>(`[data-pcal-date="${d}"]`);
    if (!button) return;
    button.focus();
    if (!phone) setProdCal({ day: d, year });
  };

  const highlight = (k: ProdCalHighlight) => () => {
    if (yearView) setProdCal({ highlight: st.highlight === k ? null : k });
  };
  const toStat = () =>
    root.current?.querySelector('[data-pcal-stat]')?.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  const plate = (
    id: string,
    icon: IconName,
    color: PlateColor,
    value: number,
    sub: string,
    onClick: () => void,
    on = false,
  ) => (
    <Plate
      id={`pcal-${id}`}
      icon={icon}
      color={color}
      label={t(`prodcal.plate.${id}` as UiTextKey)}
      value={numText(value)}
      sub={sub}
      on={on}
      onClick={onClick}
    />
  );
  const hl = st.highlight;

  return (
    <div
      ref={root}
      className={`pcal${hl ? ` hl-${hl}` : ''}`}
      data-prod-cal={year}
      onKeyDown={onKeyDown}
    >
      <div className="flex flex-wrap items-center gap-2.5 max-md:gap-2" data-pcal-bar="">
        <div className="pcal-y">
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            aria-label={t('prodcal.prev_year')}
            disabled={at <= 0}
            onClick={() => setProdCal({ year: years[at - 1]! })}
          >
            <Icon name="left" />
          </button>
          <h2>{year}</h2>
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            aria-label={t('prodcal.next_year')}
            disabled={at >= years.length - 1}
            onClick={() => setProdCal({ year: years[at + 1]! })}
          >
            <Icon name="right" />
          </button>
        </div>
        <Segments<ProdCalView>
          label={t('prodcal.view')}
          value={st.view}
          options={[
            { value: 'year', label: t('prodcal.view.year'), icon: 'calendar' },
            { value: 'list', label: t('prodcal.view.list'), icon: 'list' },
          ]}
          onChange={(v) => setProdCal({ view: v })}
        />
        <button
          type="button"
          data-pcal-today=""
          className={buttonClass('default', 'sm')}
          onClick={() => showProdCalDay(today)}
        >
          {t('prodcal.today')}
        </button>
        <div className="grow max-md:hidden" />
        {admin ? (
          <button
            type="button"
            data-pcal-load=""
            className={`${buttonClass('default', 'sm')} max-md:flex-[1_1_100%]`}
            onClick={admin.onLoad}
          >
            <Icon name="upload" size="sm" />
            {t('prodcal.load')}
          </button>
        ) : null}
        {onReport ? (
          <button
            type="button"
            data-pcal-report-any=""
            className={`${buttonClass('default', 'sm')} max-md:flex-[1_1_100%]`}
            onClick={() => onReport(yearView && !phone ? day : null, state)}
          >
            <Icon name="send" size="sm" />
            {t('prodcal.report')}
          </button>
        ) : null}
        <DockSlot prio={1} phone={phone} />
      </div>
      <div className="pcal-src" data-pcal-order="">
        <Icon name="file" size="sm" />
        <span>
          {info
            ? orderText(t, info) +
              (info.orderNo ? '' : t('prodcal.src.no_number')) +
              (info.replaces ? t('prodcal.src.replaces', { order: info.replaces }) : '')
            : t('prodcal.src.none', { y: year })}
        </span>
      </div>
      {admin && need.length ? (
        <Note tone="warn">
          {t('prodcal.need', {
            years:
              need.length > 1
                ? t('prodcal.need.and', { a: need[0]!, b: need[1]! })
                : String(need[0]),
          })}
        </Note>
      ) : null}
      {preliminary.length ? (
        <Note>
          {t(preliminary.length > 1 ? 'prodcal.pre.many' : 'prodcal.pre.one', {
            days: preliminary.map((x) => `${plainName(x.name)}, ${longDate(t, x.date)}`).join('; '),
            who: t(admin ? 'prodcal.pre.you' : 'prodcal.pre.admin'),
          })}
        </Note>
      ) : null}
      {/* Плашки календаря — сама статистика: видны и при скрытой «Статистике», на телефоне — по две в ряд. */}
      <div
        className="pcal-plates group/plates grid grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-2 max-md:grid-cols-2"
        data-static=""
        data-pcal-plates=""
      >
        {plate(
          'work',
          'briefcase',
          'green',
          byOrder.d5,
          withLunar.d5 !== byOrder.d5
            ? t('prodcal.plate.work.lunar', { n: withLunar.d5 })
            : t('prodcal.plate.work.sub'),
          highlight('work'),
          hl === 'work',
        )}
        {plate(
          'off',
          'home',
          'red',
          byOrder.w5 + byOrder.h,
          t('prodcal.plate.off.sub', { w: byOrder.w5, h: byOrder.h }),
          highlight('off'),
          hl === 'off',
        )}
        {plate(
          'short',
          'clock',
          'yellow',
          withLunar.sh,
          t('prodcal.plate.short.sub'),
          highlight('short'),
          hl === 'short',
        )}
        <Plate
          id="pcal-hours"
          icon="gauge"
          color="blue"
          label={t('prodcal.plate.hours')}
          value={numText(byOrder.h40)}
          sub={t('prodcal.plate.hours.sub')}
          onClick={toStat}
        />
        {left !== null
          ? plate('left', 'hourglass', 'blue', left, t('prodcal.plate.left.sub'), highlight('work'))
          : null}
      </div>
      {yearView ? (
        <div className="pcal-body">
          <div className="pcal-main">
            <div className="pcal-ms" data-pcal-year="">
              {MONTHS.map((m) => (
                <MonthCard
                  key={m}
                  view={view}
                  year={year}
                  month={m}
                  count={full[m - 1]!}
                  today={today}
                  selected={day}
                  onPick={pick}
                />
              ))}
            </div>
            <Legend view={view} year={year} />
          </div>
          {phone ? null : (
            <aside className="pcal-side" aria-live="polite" aria-label={t('prodcal.day.side')}>
              <DayInfo key={day} state={state} date={day} {...actions} />
            </aside>
          )}
        </div>
      ) : (
        <>
          {admin?.listBar}
          <DaysList
            key={year}
            year={year}
            onOpen={pick}
            actions={admin && year >= thisYear ? admin.rowActions : undefined}
          />
        </>
      )}
      <NormTable view={view} year={year} byOrder={st.byOrder} />
      <RangeBox view={view} range={range} />
      {dialog ? (
        <DayDialog
          key={`day-${dialog.n}`}
          state={state}
          date={dialog.data}
          open={dialog.open}
          onClose={() => setDialog(closeSlot)}
          {...actions}
        />
      ) : null}
    </div>
  );
}
