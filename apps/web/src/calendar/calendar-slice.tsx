'use client';

import {
  calListTarget,
  calQuick,
  formatDateRu,
  formatSomWithUnit,
  pluralForm,
  type CalEvent,
  type IsoDate,
} from '@buhuchet/domain';
import type {
  CalendarForecast,
  CalendarReport,
  CalendarSeries,
  CalendarTask,
} from '@buhuchet/shared';
import {
  buttonClass,
  Icon,
  iconButtonClass,
  linkButtonClass,
  Pill,
  Segments,
  StatusPill,
} from '@buhuchet/ui';
import { useRouter } from 'next/navigation';
import type { KeyboardEvent, ReactNode } from 'react';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { presetHref } from '../lists/preset';
import { useShell } from '../shell/context';
import { statusPillView } from '../status/status-view';
import { DOT_CLASS, dayFacts, rangeLabel, whoText, type CalColor } from './calendar-model';
import type { CalendarApi } from './use-calendar';

/** Что открывает календарь: карточки отчёта и задачи, окно повтора, «+ Задача» на день. */
export interface CalendarOpeners {
  report: (id: string) => void;
  task: (id: string) => void;
  series: (id: string) => void;
  newTask?: (date: IsoDate) => void;
}

/* События пришли из ответа API (`calInputOf`): у них есть названия и имена. */
const repOf = (e: CalEvent) => e.ref as CalendarReport;
const fcOf = (e: CalEvent) => e.ref as CalendarForecast;
const taskOf = (e: CalEvent) => e.ref as CalendarTask;
const serOf = (e: CalEvent) => e.ref as CalendarSeries;

const isRep = (e: CalEvent) => e.k === 'due' || e.k === 'pay' || e.k === 'done' || e.k === 'fc';

/** Строка среза (`.li`): нажатие и Enter открывают запись. */
function Row({
  onOpen,
  pale = false,
  title,
  children,
  ...data
}: {
  onOpen?: () => void;
  pale?: boolean;
  title?: string;
  children: ReactNode;
  [key: `data-${string}`]: string;
}) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') onOpen?.();
  };
  return (
    <div
      {...data}
      title={title}
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={onOpen}
      onKeyDown={onOpen ? onKeyDown : undefined}
      className={`flex min-w-0 items-center gap-2.5 rounded-lg border border-line bg-raised px-2.5 py-2 ${onOpen ? 'cursor-pointer hover:bg-row-hover' : ''} ${pale ? 'opacity-[.72]' : ''}`}
    >
      {children}
    </div>
  );
}

const T1 = 'truncate text-[13px] font-semibold';
const T2 = 'truncate text-[12px] text-faint';

function EventRow({ t, e, open }: { t: Translate; e: CalEvent; open: CalendarOpeners }) {
  if (e.k === 'fc') {
    const x = fcOf(e);
    return (
      <Row data-cal-row="fc" pale title={t('cal.row.fc_tip')}>
        <div className="min-w-0 flex-1">
          <div className={T1}>{x.contractorName}</div>
          <div className={T2}>
            {t('cal.row.fc', {
              period: x.periodLabel,
              date: formatDateRu(x.due),
              who: whoText(t, x.responsibleName),
            })}
          </div>
        </div>
        <Pill size="sm">{t('cal.row.prelim')}</Pill>
      </Row>
    );
  }
  if (e.k === 'due' || e.k === 'pay' || e.k === 'done') {
    const r = repOf(e);
    const pay = e.k === 'pay';
    return (
      <Row data-cal-row={e.k} data-cal-report={r.id} onOpen={() => open.report(r.id)}>
        <div className="min-w-0 flex-1">
          <div className={T1}>{r.contractorName}</div>
          <div className={T2}>
            {t('cal.row.rep', {
              type: r.place ? `${r.typeShort} · ${r.place}` : r.typeShort,
              period: r.periodLabel,
              who: whoText(t, r.responsibleName),
            })}
            {e.over ? (
              <>
                {' · '}
                <span className="text-danger">
                  {t(pay ? 'cal.row.pay_over' : 'cal.row.over', { date: formatDateRu(e.date) })}
                </span>
              </>
            ) : null}
          </div>
        </div>
        {pay ? (
          <span className="text-[13px] font-semibold whitespace-nowrap tabular-nums">
            {formatSomWithUnit(r.amount - r.paid)}
          </span>
        ) : (
          <StatusPill {...statusPillView(t, 'report', r.status)} />
        )}
      </Row>
    );
  }
  if (e.k === 'ser') {
    const s = serOf(e);
    return (
      <Row data-cal-row="ser" data-cal-series={s.id} pale onOpen={() => open.series(s.id)}>
        <Icon name="repeat" className="flex-none text-muted" />
        <div className="min-w-0 flex-1">
          <div className={T1}>{s.title}</div>
          <div className={T2}>
            {t(e.month ? 'cal.row.ser_month' : 'cal.row.ser', {
              date: formatDateRu(e.date),
              who: s.executorName,
            })}
          </div>
        </div>
        <Pill size="sm">{t('cal.row.ser_pill')}</Pill>
      </Row>
    );
  }
  const x = taskOf(e);
  return (
    <Row data-cal-row={e.k} data-cal-task={x.id} onOpen={() => open.task(x.id)}>
      <Icon name={e.k === 'tdone' ? 'ok' : 'task'} className="flex-none text-muted" />
      <div className="min-w-0 flex-1">
        <div className={T1}>
          {x.series ? '↻ ' : ''}
          {x.title}
        </div>
        <div className={T2}>
          {x.contractorName ? `${x.contractorName} · ` : ''}
          {x.executorName}
          {x.term === 'month' ? (
            ` · ${t('cal.row.task_month', { date: formatDateRu(x.date) })}`
          ) : e.over ? (
            <>
              {' · '}
              <span className="text-danger">
                {t('cal.row.task_over', { date: formatDateRu(x.date) })}
              </span>
            </>
          ) : null}
        </div>
      </div>
      <StatusPill {...statusPillView(t, 'task', x.status)} />
    </Row>
  );
}

/** Строки раздела (прототип `calSecRows`): отчёты — карточками по виду, остальное — строками. */
function SectionRows({ t, list, open }: { t: Translate; list: CalEvent[]; open: CalendarOpeners }) {
  const reps = list.filter(isRep);
  const other = list.filter((e) => !isRep(e));
  const groups = new Map<string, CalEvent[]>();
  for (const e of reps) {
    const code = (e.ref as { typeCode: string }).typeCode;
    groups.set(code, [...(groups.get(code) ?? []), e]);
  }
  return (
    <>
      {[...groups.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([code, es]) => (
          <details
            key={code}
            data-cal-group={code}
            className="group/g overflow-hidden rounded-lg border border-line bg-raised open:shadow-[0_0_0_1px_var(--sec-color)]"
          >
            {/* Н-91: как прототип `.cal-g>summary` — обычная строка с «▶» браузера, не flex. */}
            <summary
              data-cal-group-head=""
              className="cursor-pointer px-2.5 py-2 text-[13px] group-open/g:border-b group-open/g:border-line"
            >
              <span className="font-semibold">
                {(es[0]!.ref as unknown as { typeShort: string }).typeShort}
              </span>
              <span className="text-muted">
                {t(`cal.group.${pluralForm(es.length)}`, { n: es.length })}
              </span>{' '}
              {es.some((e) => e.over) ? (
                <Pill tone="bad" size="sm" icon="alert">
                  {t('cal.group.over')}
                </Pill>
              ) : null}
            </summary>
            <div className="flex flex-col gap-1.5 px-1.5 pb-1.5">
              {es.map((e, i) => (
                <EventRow key={i} t={t} e={e} open={open} />
              ))}
            </div>
          </details>
        ))}
      {other.map((e, i) => (
        <EventRow key={`o${i}`} t={t} e={e} open={open} />
      ))}
    </>
  );
}

type SectionId = 'over' | 'due' | 'pay' | 'task' | 'ser' | 'mon' | 'fc' | 'done';

/** Цвет раздела (прототип `.cal-sec[data-sec]`): полоса слева, фон и заголовок. */
const SEC_LOOK: Record<SectionId, { color: CalColor; bg: string; head: string; bar: string }> = {
  over: { color: 'red', bg: 'bg-danger-bg', head: 'text-danger', bar: 'var(--color-danger)' },
  due: { color: 'yellow', bg: 'bg-warn-bg', head: 'text-warn-label', bar: 'var(--color-warn)' },
  pay: { color: 'purple', bg: 'bg-violet-bg', head: 'text-violet', bar: 'var(--color-violet)' },
  task: { color: 'blue', bg: 'bg-info-bg', head: 'text-info-label', bar: 'var(--color-info)' },
  mon: { color: 'blue', bg: 'bg-info-bg', head: 'text-info-label', bar: 'var(--color-info)' },
  ser: { color: 'faint', bg: 'bg-label-bg', head: 'text-muted', bar: 'var(--color-faint)' },
  fc: { color: 'faint', bg: 'bg-label-bg', head: 'text-muted', bar: 'var(--color-faint)' },
  done: { color: 'green', bg: 'bg-ok-bg', head: 'text-ok', bar: 'var(--color-ok)' },
};

/** «Открыть списком» есть у «Сдать», «Оплатить», «Задачи» и «Уже сдано». */
const LIST_LINK: Partial<Record<SectionId, 'due' | 'pay' | 'task' | 'done'>> = {
  due: 'due',
  pay: 'pay',
  task: 'task',
  done: 'done',
};

function Section({
  id,
  title,
  list,
  open: openAtStart,
  link,
  children,
}: {
  id: SectionId;
  title: string;
  list: CalEvent[];
  open: boolean;
  link: ReactNode;
  children: ReactNode;
}) {
  const look = SEC_LOOK[id];
  return (
    <details
      data-cal-sec={id}
      open={openAtStart}
      style={{ ['--sec-color' as string]: look.bar, borderLeftColor: look.bar }}
      className={`rounded-lg border border-l-4 border-line px-2.5 pt-0.5 pb-2 ${look.bg}`}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 py-1 text-[13px] [&::-webkit-details-marker]:hidden">
        <span className={`h-2 w-2 flex-none rounded-full ${DOT_CLASS[look.color]}`} />
        <b className={look.head}>{title}</b>
        <Pill size="sm">{list.length}</Pill>
        <span className="flex-1" />
        {link}
      </summary>
      <div className="flex flex-col gap-1.5">{children}</div>
    </details>
  );
}

export type SliceSel = { from: IsoDate; to: IsoDate; def?: boolean };

/**
 * Срез дня, недели или месяца (прототип `calSliceHtml`, `calSliceBody`): заголовок периода с праздником,
 * число событий, быстрый срез «Сегодня / Неделя / Месяц», «+ Задача» на один день, «На весь экран» и
 * «Закрыть»; разделы «Просрочено» (только у среза с сегодняшним днём), «Сдать», «Оплатить», «Задачи»,
 * «Повторы», «В течение месяца», «Прогноз», «Уже сдано и выполнено» — с «Открыть списком».
 * В «Отчетах для сдачи» и «Задачах» вместо разделов — `grid`, таблица среза модуля (прототип
 * `calSecRepGrid`, `calSecTaskGrid`), а под ней — «Прогноз отчётов» (свёрнут) или «Повторы» (раскрыт).
 */
export function CalendarSlice({
  cal,
  sel,
  closable,
  open,
  onQuick,
  onClose,
  onFull,
  grid,
}: {
  cal: CalendarApi;
  sel: SliceSel;
  grid?: ReactNode;
  closable: boolean;
  open: CalendarOpeners;
  onQuick: (k: 'd' | 'w' | 'm') => void;
  onClose: () => void;
  onFull?: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const { access } = useShell();
  const { st, today, data, place } = cal;
  if (!st) return null;
  const { from, to } = sel;
  const ev = cal.events(from, to);
  const ov = from <= today && today <= to ? cal.overdue(from) : [];
  const total = ev.length + ov.length;
  const day = ev.filter((e) => !e.month);
  const hol = from === to ? dayFacts(cal.prod, from, st.hol).holiday : '';
  const quick = (['d', 'w', 'm'] as const).find((k) => {
    if (sel.def) return k === 'd';
    const r = calQuick(k, today);
    return r.from === from && r.to === to;
  });
  const canAdd = !!open.newTask && !!data?.taskCreate && from === to && place !== 'rep';
  const listLink = (id: SectionId) => {
    const kind = LIST_LINK[id];
    if (!kind) return null;
    const target = calListTarget(kind, from, to, access.can('tasksAll'));
    return (
      <button
        type="button"
        data-cal-open-list={kind}
        className={`${linkButtonClass()} text-[12px] normal-case`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          router.push(presetHref(target.module, target.tab, target.filters));
        }}
      >
        {t('cal.open_list')}
      </button>
    );
  };
  const secs: [SectionId, CalEvent[], boolean][] = [
    ['over', ov, true],
    ['due', day.filter((e) => e.k === 'due'), true],
    ['pay', day.filter((e) => e.k === 'pay'), true],
    ['task', day.filter((e) => e.k === 'task'), true],
    ['ser', day.filter((e) => e.k === 'ser'), true],
    ['mon', ev.filter((e) => e.month), false],
    ['fc', day.filter((e) => e.k === 'fc'), false],
    ['done', day.filter((e) => e.k === 'done' || e.k === 'tdone'), false],
  ];
  return (
    <div
      data-cal-slice={sel.def ? 'def' : `${from}:${to}`}
      className="flex min-w-0 flex-col gap-2.5"
    >
      {/* Н-91: как прототип `.cal-sh` — одна строка, кнопки по центру, заголовок `flex:1 1 150px`. */}
      <div className="flex flex-wrap items-center gap-2" data-cal-slice-head="">
        <div className="min-w-0 flex-[1_1_150px]">
          <h3 className="m-0 text-[15.5px] font-bold" data-cal-slice-title="">
            {sel.def ? t('cal.slice.def') : rangeLabel(t, from, to)}
            {hol ? (
              <>
                {' · '}
                <span className="text-danger">{hol}</span>
              </>
            ) : null}
          </h3>
          <div className="text-[12.5px] text-muted" data-cal-slice-n={total}>
            {total ? t(`cal.slice.n.${pluralForm(total)}`, { n: total }) : t('cal.slice.none')}
          </div>
        </div>
        {/* Телефон (прототип pages.css, `.cal-side-head`): первая строка — заголовок и «Закрыть», вторая —
            «Сегодня · Неделя · Месяц» во всю ширину и «+ Задача» (`.cal-add{order:3}`). */}
        <div aria-hidden className="hidden max-md:order-2 max-md:block max-md:basis-full" />
        <div className="max-md:order-3 max-md:min-w-0 max-md:flex-1">
          <Segments
            label={t('cal.slice.quick')}
            size="sm"
            fill={cal.phone}
            value={quick ?? ('' as 'd')}
            onChange={onQuick}
            options={(['d', 'w', 'm'] as const).map((k) => ({
              value: k,
              label: t(`cal.slice.q.${k}`),
              title: t(`cal.slice.q.${k}_tip`),
            }))}
          />
        </div>
        {canAdd ? (
          <button
            type="button"
            data-cal-add={from}
            className={`${buttonClass('default', 'sm')} max-md:order-3`}
            title={t('cal.slice.add_tip')}
            aria-label={t('cal.slice.add_tip')}
            onClick={() => open.newTask?.(from)}
          >
            <Icon name="plus" size="sm" />
            {t('cal.slice.add')}
          </button>
        ) : null}
        {onFull ? (
          <button
            type="button"
            data-cal-full=""
            aria-pressed={st.full}
            className={iconButtonClass()}
            aria-label={t(st.full ? 'cal.slice.unfull' : 'cal.slice.full')}
            title={t(st.full ? 'cal.slice.unfull_tip' : 'cal.slice.full_tip')}
            onClick={onFull}
          >
            <Icon name={st.full ? 'minimize' : 'maximize'} />
          </button>
        ) : null}
        {closable ? (
          <button
            type="button"
            data-cal-close=""
            className={iconButtonClass()}
            aria-label={t('cal.slice.close')}
            title={t('cal.slice.close')}
            onClick={onClose}
          >
            <Icon name="x" />
          </button>
        ) : null}
      </div>
      {grid ? (
        <>
          <div data-cal-grid={place} className="min-w-0">
            {grid}
          </div>
          {secs
            .filter(([id, list]) => id === (place === 'rep' ? 'fc' : 'ser') && list.length)
            .map(([id, list]) => (
              <Section
                key={id}
                id={id}
                title={t(`cal.sec.${id}`)}
                list={list}
                open={id === 'ser'}
                link={null}
              >
                <SectionRows t={t} list={list} open={open} />
              </Section>
            ))}
        </>
      ) : null}
      {(grid ? [] : secs)
        .filter(([, list]) => list.length)
        .map(([id, list, openAtStart]) => (
          <Section
            key={id}
            id={id}
            title={t(`cal.sec.${id}`)}
            list={list}
            open={openAtStart}
            link={listLink(id)}
          >
            <SectionRows t={t} list={list} open={open} />
          </Section>
        ))}
      {!total && !grid ? (
        <div data-cal-empty="" className="flex items-center gap-2 px-0.5 py-2 text-muted">
          <Icon name="ok" />
          <span>{t(sel.def ? 'cal.empty.def' : 'cal.empty.day')}</span>
        </div>
      ) : null}
    </div>
  );
}
