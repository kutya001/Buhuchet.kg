'use client';

import {
  addDays,
  calendarCount,
  calendarKindOff,
  calendarLiveSource,
  calendarMonthDays,
  calendarRangeDays,
  diffDays,
  formatDateRu,
  isoWeekNumber,
  nextWorkingDay,
  OPEN_REPORT_STATUSES,
  productionCalendar,
  weekdayMondayFirst,
  type IsoDate,
  type UiTextKey,
} from '@buhuchet/domain';
import type { CalendarReport, ProductionCalendarState } from '@buhuchet/shared';
import { buttonClass, Icon, linkButtonClass, Modal, Pill } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import { calendarQuery } from '../calendar/calendar-data';
import { openCalendarDay } from '../calendar/use-calendar';
import { useT } from '../l10n/provider';
import { useReportActions } from '../reports/report-actions';
import { useShell } from '../shell/context';
import { tabHref } from '../shell/modules';
import {
  isPreliminary,
  KIND_PILL,
  loadedYear,
  longDate,
  orderText,
  plainName,
  viewOf,
} from './prod-cal-data';

/** Сколько отчётов дня видно в «Ваших сроках» (остальные — в календаре отчётов). */
const REPORTS_SHOWN = 5;

/** Отчёты дня: сдать и оплатить (прототип pcalDayHtml `due`, `pay`). */
export function dayReports(reports: readonly CalendarReport[], date: IsoDate) {
  const due = reports.filter(
    (r) => r.act !== 'pay' && r.due === date && OPEN_REPORT_STATUSES.has(r.status),
  );
  const pay = reports.filter(
    (r) => r.payDue === date && r.amount > 0 && r.paid < r.amount && !due.includes(r),
  );
  return { due, pay, moved: due.filter((r) => r.dueMoved).length };
}

/** «Ваши сроки в этот день»: только отчёты, которые сотрудник и так видит. */
function MyDues({ date, onLeave }: { date: IsoDate; onLeave: () => void }) {
  const t = useT();
  const router = useRouter();
  const { access } = useShell();
  const reports = useReportActions();
  const query = useQuery(calendarQuery('home', date, date));
  // Прежний ответ (`keepPreviousData`) — про другой день: пока новый не пришёл, раздел пуст.
  const data = query.data && !query.isPlaceholderData ? query.data : null;
  const { due, pay, moved } = dayReports(data?.reports ?? [], date);
  const shownPay = data?.taxpay ? pay : [];
  const all = [...due, ...shownPay];
  let body: ReactNode;
  if (query.isError) body = <span className="text-faint">{t('grid.load_error')}</span>;
  else if (!data) body = <div className="h-9" aria-busy="true" />;
  else if (!all.length) body = <span className="text-faint">{t('prodcal.day.mine.none')}</span>;
  else {
    body = (
      <>
        <div className="pcal-reps">
          {all.slice(0, REPORTS_SHOWN).map((r) => (
            <button
              key={r.id}
              type="button"
              className="pcal-rep"
              data-pcal-report={r.id}
              onClick={() => reports.openCard({ id: r.id })}
            >
              <b>{r.typeShort}</b>
              <span>{r.contractorName}</span>
              <small>{t(due.includes(r) ? 'prodcal.day.mine.due' : 'prodcal.day.mine.pay')}</small>
            </button>
          ))}
        </div>
        <div className="text-[12px] text-faint">
          {t('prodcal.day.mine.sum', { due: due.length, pay: shownPay.length })}
          {moved ? t('prodcal.day.mine.moved', { n: moved }) : ''}
        </div>
        {access.feature('calendar') ? (
          <button
            type="button"
            className={linkButtonClass()}
            data-pcal-open-reports=""
            onClick={() => {
              openCalendarDay('rep', date);
              onLeave();
              router.push(tabHref('reports', 'calendar'));
            }}
          >
            {t('prodcal.day.mine.open')}
          </button>
        ) : null}
      </>
    );
  }
  return (
    <div className="pcal-sec" data-pcal-dues="">
      <h4>{t('prodcal.day.mine')}</h4>
      {body}
      {reports.dialogs}
    </div>
  );
}

export interface DayActions {
  /** Другой день: «Следующий праздник», «переносится на …». */
  onPick: (date: IsoDate) => void;
  /** «Изменить день» — только в Админке. */
  onEdit?: (date: IsoDate) => void;
  /** «Сообщить о неточности» — у организации. */
  onReport?: (date: IsoDate) => void;
  /** Уход с экрана: окно дня закрывается. */
  onLeave?: () => void;
}

/** Сведения о дне (прототип pcalDayHtml): на ПК — панель справа, на телефоне и из «Списка» — окно. */
export function DayInfo({
  state,
  date,
  onPick,
  onEdit,
  onReport,
  onLeave = () => {},
}: { state: ProductionCalendarState; date: IsoDate } & DayActions) {
  const t = useT();
  const { access } = useShell();
  const view = useMemo(() => viewOf(state), [state]);
  const { today } = state;
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const kind = view.kind(date);
  const kindText = t(`prodcal.kind.${kind}`);
  const name = view.name(date);
  const mark = view.mark(date);
  const off = calendarKindOff(kind);
  const working = calendarMonthDays(year, month).filter(view.working);
  const position = working.indexOf(date) + 1;
  const last = `${year}-12-31`;
  const left = calendarCount(
    calendarRangeDays(addDays(date, 1), diffDays(last, date)),
    calendarLiveSource(view, false),
  ).d5;
  const next = calendarRangeDays(addDays(date, 1), 200).find((d) => {
    const holiday = view.holiday(d);
    return holiday && holiday !== name;
  });
  const moved = off ? nextWorkingDay(productionCalendar(state.entries), date) : null;
  const info = loadedYear(view, year);
  const edit = state.admin?.edits.find((e) => e.date === date);
  const past = year < Number(today.slice(0, 4));
  const row = (label: string, value: ReactNode) => (
    <div key={label}>
      <span className="k">{label}</span>
      <span className="v">{value}</span>
    </div>
  );
  const dayLink = (d: IsoDate, text: string) => (
    <button
      type="button"
      className={linkButtonClass()}
      data-pcal-goto={d}
      onClick={() => onPick(d)}
    >
      {text}
    </button>
  );
  const statePill = mark?.h && (kind === 'short' || kind === 'wk');
  return (
    <div className="pcal-day" data-pcal-day={date}>
      <div className="pcal-dh">
        <div className={`pcal-dn ${kind}`}>{Number(date.slice(8))}</div>
        <div>
          <b>{t(`shell.dow_full.${weekdayMondayFirst(date) + 1}` as UiTextKey)}</b>
          <span className="text-muted">
            {longDate(t, date)}
            {date === today ? t('prodcal.day.today') : ''}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Pill {...KIND_PILL[kind]}>{kindText}</Pill>
        {statePill ? (
          <Pill tone="violet" icon="star">
            {t('prodcal.day.state')}
          </Pill>
        ) : null}
        {isPreliminary(name) ? (
          <Pill tone="warn" icon="alert">
            {t('prodcal.day.pre')}
          </Pill>
        ) : null}
      </div>
      {name && name !== kindText ? <div className="pcal-nm">{name}</div> : null}
      {kind === 'wk' && mark?.s ? (
        <div className="text-[12px] text-faint">{t('prodcal.day.six')}</div>
      ) : null}
      <div className="pcal-sec pcal-kv">
        {row(
          t('prodcal.day.hours'),
          off ? '—' : t(kind === 'short' ? 'prodcal.day.hours.short' : 'prodcal.day.hours.full'),
        )}
        {row(
          t('prodcal.day.of_month'),
          position
            ? t('prodcal.day.of_month.n', { n: position, total: working.length })
            : t('prodcal.day.of_month.none'),
        )}
        {row(
          t('prodcal.day.of_year'),
          t('prodcal.day.of_year.n', {
            n: diffDays(date, `${year}-01-01`) + 1,
            w: isoWeekNumber(date),
            q: Math.ceil(month / 3),
          }),
        )}
        {row(t('prodcal.day.left'), left)}
        {next
          ? row(
              t('prodcal.day.next'),
              <>
                {dayLink(next, formatDateRu(next))}{' '}
                {t('prodcal.day.next.in', {
                  name: plainName(view.holiday(next)),
                  n: diffDays(next, date),
                })}
              </>,
            )
          : null}
      </div>
      <div className="pcal-sec">
        <h4>{t('prodcal.day.dues')}</h4>
        <span>
          {moved ? (
            <>
              {t('prodcal.day.dues.moved')} {dayLink(moved, longDate(t, moved))}.
            </>
          ) : (
            t('prodcal.day.dues.stays')
          )}
        </span>
      </div>
      {!access.admin && access.can('repView') ? <MyDues date={date} onLeave={onLeave} /> : null}
      <div className="pcal-sec text-[12px] text-faint" data-pcal-source="">
        {t('prodcal.day.src', { src: info ? orderText(t, info) : t('prodcal.day.src.none') })}
        {edit
          ? t('prodcal.day.edited', {
              who: edit.by ?? '—',
              date: formatDateRu(edit.at.slice(0, 10)),
            })
          : ''}
      </div>
      <div className="pcal-act flex flex-wrap gap-2">
        {onEdit ? (
          <button
            type="button"
            data-pcal-edit=""
            className={buttonClass('cta')}
            disabled={past}
            title={past ? t('prodcal.day.past') : undefined}
            onClick={() => onEdit(date)}
          >
            <Icon name="edit" size="sm" />
            {t('prodcal.day.edit')}
          </button>
        ) : null}
        {onReport ? (
          <button
            type="button"
            data-pcal-report-day=""
            className={buttonClass('default')}
            onClick={() => onReport(date)}
          >
            <Icon name="send" size="sm" />
            {t('prodcal.report')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Окно «День календаря» (прототип pcalDayDlg). */
export function DayDialog({
  state,
  date,
  open,
  onClose,
  ...actions
}: {
  state: ProductionCalendarState;
  date: IsoDate;
  open: boolean;
  onClose: () => void;
} & DayActions) {
  const t = useT();
  const close = (fn?: (d: IsoDate) => void) =>
    fn &&
    ((d: IsoDate) => {
      onClose();
      fn(d);
    });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('prodcal.day.title')}
      sub={t('prodcal.country')}
      footer={
        <button type="button" className={buttonClass('ghost')} onClick={onClose}>
          {t('btn.close')}
        </button>
      }
    >
      <DayInfo
        state={state}
        date={date}
        onPick={actions.onPick}
        onEdit={close(actions.onEdit)}
        onReport={close(actions.onReport)}
        onLeave={onClose}
      />
    </Modal>
  );
}
