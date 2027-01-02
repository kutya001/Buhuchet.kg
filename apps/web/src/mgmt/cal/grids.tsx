'use client';

import {
  dayInMonth,
  formatDateRu,
  lastDayOf,
  monthOf,
  recurWeekday,
  type YearMonth,
} from '@buhuchet/domain';
import type { MgmtCalendar, MgmtPlanPart, MgmtPlanRow } from '@buhuchet/shared';
import { Icon, PHONE_QUERY, useMediaQuery, type IconName } from '@buhuchet/ui';
import { useT } from '../../l10n/provider';
import { kindIcon } from '../icons';
import { monthName, monthTitle, shortSom, whole } from '../look';
import { setCalendar } from './data';

const PICKED = 'border-accent shadow-[inset_0_0_0_1px_var(--bu-accent)]';
type Month = MgmtCalendar['months'][number];

const shareOf = (p: MgmtPlanPart) =>
  p.fact + p.left > 0 ? Math.round((p.fact / (p.fact + p.left)) * 100) : 0;
/** Всё прошло: впереди нет ни известной, ни примерной суммы. */
const isDone = (p: MgmtPlanPart) => p.sum > 0 && !p.left && !p.estimated;

function ShareBar({ percent }: { percent: number }) {
  return (
    <span className="mt-1 block h-1 overflow-hidden rounded-full bg-pane-alt">
      <span className="block h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
    </span>
  );
}

const CARD_TONE = {
  ok: 'bg-ok-bg text-ok',
  bad: 'bg-danger-bg text-danger',
  info: 'bg-info-bg text-info',
} as const;

function TopCard({
  id,
  icon,
  tone,
  label,
  value,
  bad,
  sub,
  percent,
  wide,
}: {
  id: string;
  icon: IconName;
  tone: keyof typeof CARD_TONE;
  label: string;
  value: string;
  bad?: boolean;
  sub: string;
  percent?: number;
  wide?: boolean;
}) {
  const t = useT();
  return (
    <div
      data-cal-top={id}
      className={`flex min-w-0 flex-1 items-start gap-2.5 rounded-xl border border-line bg-raised px-3 py-[9px] max-md:px-2.5 max-md:py-2 ${wide ? 'max-md:col-span-2' : ''}`}
    >
      <span
        aria-hidden="true"
        className={`grid h-7 w-7 flex-none place-items-center rounded-[7px] max-md:hidden ${CARD_TONE[tone]}`}
      >
        <Icon name={icon} size="sm" />
      </span>
      <span className="flex min-w-0 grow flex-col text-[12.5px] leading-[1.35] text-muted">
        <span>{label}</span>
        <b
          data-cal-top-sum=""
          className={`text-[18px] whitespace-nowrap tabular-nums max-md:text-[16px] ${bad ? 'text-danger' : 'text-ink'}`}
        >
          {value} <small className="text-[12px] font-medium text-muted">{t('mar.unit')}</small>
        </b>
        <span>{sub}</span>
        {percent === undefined ? null : <ShareBar percent={percent} />}
      </span>
    </div>
  );
}

/** Сколько осталось заплатить и получить и что будет на конец (прототип `maCalSum`). */
function CalendarTop({
  months,
  end,
}: {
  months: readonly Month[];
  end: { label: string; value: number } | null;
}) {
  const t = useT();
  const side = (dir: 'in' | 'out'): MgmtPlanPart => {
    const parts = months.map((m) => m[dir]);
    const sum = (key: 'sum' | 'fact' | 'left') => parts.reduce((n, p) => n + p[key], 0);
    return {
      sum: sum('sum'),
      fact: sum('fact'),
      left: sum('left'),
      estimated: parts.some((p) => p.estimated),
    };
  };
  return (
    <div data-cal-sum="" className="flex gap-2.5 max-md:grid max-md:grid-cols-2 max-md:gap-2">
      {(['out', 'in'] as const).map((dir) => {
        const p = side(dir);
        const done = isDone(p);
        const left = whole(p.left);
        return (
          <TopCard
            key={dir}
            id={dir}
            icon={done ? 'ok' : dir === 'out' ? 'up' : 'dn'}
            tone={done || dir === 'in' ? 'ok' : 'bad'}
            label={t(done ? `mar.cal.top.${dir}_done` : `mar.cal.top.${dir}`)}
            value={done ? whole(p.fact) : p.estimated ? t('mar.approx', { amount: left }) : left}
            sub={t(`mar.cal.part.${dir}`, { fact: whole(p.fact), all: whole(p.fact + p.left) })}
            percent={shareOf(p)}
          />
        );
      })}
      {end ? (
        <TopCard
          id="end"
          icon="wallet"
          tone="info"
          label={end.label}
          value={t('mar.approx', { amount: whole(end.value) })}
          bad={end.value < 0}
          sub={t('mar.cal.top.end_sub')}
          wide
        />
      ) : null}
    </div>
  );
}

const LINE = 'flex items-baseline justify-between gap-1.5 text-[12.5px] text-muted';

/** «Заплатить 12 000» или «✓ Оплачено 30 000» в карточке месяца. */
function MonthLine({ dir, part: p }: { dir: 'in' | 'out'; part: MgmtPlanPart }) {
  const t = useT();
  const done = isDone(p);
  const empty = !p.sum && !p.estimated;
  const left = p.left ? whole(p.left) : p.estimated ? t('mar.by_fact') : '0';
  return (
    <>
      <span className={LINE}>
        <span className="inline-flex items-center gap-1">
          {done ? <Icon name="ok" size="sm" className="text-ok" /> : null}
          {t(done ? `mar.cal.did.${dir}` : `mar.cal.do.${dir}`)}
        </span>
        <b
          className={`text-[14px] whitespace-nowrap tabular-nums ${empty ? 'text-faint' : done || dir === 'in' ? 'text-ok' : 'text-danger'}`}
        >
          {done ? whole(p.fact) : p.estimated && p.left ? t('mar.approx', { amount: left }) : left}
        </b>
      </span>
      {done || p.fact ? <ShareBar percent={shareOf(p)} /> : null}
    </>
  );
}

/** Год: 12 месяцев на одной странице (прототип `maYearCal`). */
export function YearGrid({ data }: { data: MgmtCalendar }) {
  const t = useT();
  const { months, month, today } = data;
  const now = monthOf(today);
  const end = months.at(-1)?.end ?? null;
  return (
    <>
      <CalendarTop
        months={months}
        end={
          end === null
            ? null
            : { label: t('mar.cal.top.end_year', { year: month.slice(0, 4) }), value: end }
        }
      />
      <div className="grid grid-cols-4 gap-2.5 max-[1100px]:grid-cols-3 max-md:grid-cols-2 max-md:gap-2">
        {months.map((m) => (
          <button
            key={m.month}
            type="button"
            data-cal-month={m.month}
            disabled={m.off}
            aria-pressed={m.month === month}
            aria-label={t('mar.cal.month_left_aria', {
              month: monthTitle(m.month),
              in: whole(m.in.left),
              out: whole(m.out.left),
            })}
            className={`flex min-w-0 flex-col gap-0.5 rounded-[10px] border bg-raised px-[11px] py-[9px] text-left text-ink enabled:cursor-pointer enabled:hover:border-line-strong disabled:opacity-50 max-md:px-2.5 max-md:py-2 ${m.month === month ? PICKED : 'border-line'}`}
            onClick={() => setCalendar({ month: m.month, day: '' })}
          >
            <span className="flex min-h-[22px] items-center justify-between gap-1.5">
              <b className="text-[14px]">{monthName(m.month)}</b>
              {m.overdue ? (
                <span
                  title={t('mar.cal.overdue', { count: m.overdue })}
                  className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger-btn px-1 text-[11px] font-semibold text-white"
                >
                  {m.overdue}
                </span>
              ) : m.month === now ? (
                <span className="rounded-md bg-label-bg px-1.5 text-[11.5px] text-label">
                  {t('mar.cal.now')}
                </span>
              ) : null}
            </span>
            {m.off ? (
              <span className="text-[12px] text-muted">{t('mar.cal.off')}</span>
            ) : m.end === null ? (
              <PastMonth month={m} />
            ) : (
              <>
                <MonthLine dir="out" part={m.out} />
                <MonthLine dir="in" part={m.in} />
                <span className={`text-[12px] ${m.end < 0 ? 'text-danger' : 'text-muted'}`}>
                  {t('mar.cal.end_short', { amount: whole(m.end) })}
                </span>
              </>
            )}
          </button>
        ))}
      </div>
    </>
  );
}

function PastMonth({ month: m }: { month: Month }) {
  const t = useT();
  const open = m.in.left + m.out.left;
  return (
    <>
      <span className={LINE}>
        <span>{t('mar.cal.was.out')}</span>
        <b className="text-[14px] text-ink tabular-nums">{whole(m.factOut)}</b>
      </span>
      <span className={LINE}>
        <span>{t('mar.cal.was.in')}</span>
        <b className="text-[14px] text-ink tabular-nums">{whole(m.factIn)}</b>
      </span>
      <span className="text-[12px] text-muted">
        {open ? t('mar.cal.not_closed', { amount: whole(open) }) : t('mar.cal.all_closed')}
      </span>
    </>
  );
}

/** Платежи дня одного вида: в клетке — значок, вид и сумма. */
interface CellLine {
  key: string;
  icon: string;
  name: string;
  dir: 'in' | 'out';
  done: boolean;
  sum: number;
  estimated: boolean;
  late: boolean;
}
export const planDone = (x: Pick<MgmtPlanRow, 'status'>) =>
  x.status === 'paid' || x.status === 'received';

/** Строки клетки: сначала неоплаченное, расход раньше прихода, крупное первым (прототип `maMonCal`). */
export function cellLines(rows: readonly MgmtPlanRow[]): CellLine[] {
  const lines = new Map<string, CellLine>();
  for (const x of rows) {
    const done = planDone(x);
    const key = `${x.groupKey}|${x.dir}|${done}`;
    const line = lines.get(key) ?? {
      key,
      icon: x.icon,
      name: x.group,
      dir: x.dir,
      done,
      sum: 0,
      estimated: false,
      late: false,
    };
    lines.set(key, {
      ...line,
      sum: line.sum + (done ? x.fact : x.left),
      estimated: line.estimated || (x.estimated && !done),
      late: line.late || x.status === 'overdue',
    });
  }
  return [...lines.values()].sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      Number(a.dir === 'in') - Number(b.dir === 'in') ||
      b.sum - a.sum,
  );
}

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const LEGEND = 'inline-flex items-center gap-1';

/** Месяц: в клетке дня — за что и сколько; оплаченное — серым с галочкой (прототип `maMonCal`). */
export function MonthGrid({ data, day }: { data: MgmtCalendar; day: string }) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const { month, today } = data;
  const rows = data.rows.filter((x) => x.status !== 'skipped');
  const off = new Set(data.daysOff);
  const free = new Set(data.unplanned.map((x) => x.date));
  const count = Number(lastDayOf(month).slice(8));
  const blanks = recurWeekday(`${month}-01`);
  const own = data.months.find((m) => m.month === month);
  const textOf = (x: CellLine) => {
    const amount = x.sum ? whole(x.sum) : t('mar.by_fact');
    return t(`mar.cal.cell.${x.done ? 'did' : 'do'}_${x.dir}`, {
      kind: x.name,
      amount: x.estimated && x.sum ? t('mar.cal.cell.about', { amount }) : amount,
    });
  };
  return (
    <>
      <CalendarTop
        months={own ? [own] : []}
        end={own && own.end !== null ? { label: t('mar.cal.top.end_month'), value: own.end } : null}
      />
      <div className="grid grid-cols-7 gap-1.5 max-md:gap-[3px]">
        {DAYS.map((d) => (
          <span key={d} className="text-center text-[12px] font-semibold text-muted">
            {t(`shell.dow.${d}`)}
          </span>
        ))}
        {Array.from({ length: blanks }, (_, i) => (
          <span key={`b${i}`} aria-hidden="true" />
        ))}
        {Array.from({ length: count }, (_, i) => {
          const d = dayInMonth(month, i + 1);
          const lines = cellLines(rows.filter((x) => x.date === d));
          const cut = phone ? 2 : 3;
          const shown = lines.length > cut ? lines.slice(0, cut - 1) : lines;
          const texts = lines.map(textOf);
          return (
            <button
              key={d}
              type="button"
              data-cal-day={d}
              aria-pressed={day === d}
              aria-label={[formatDateRu(d), texts.join(', ')].filter(Boolean).join(': ')}
              title={texts.join('\n') || undefined}
              className={`flex min-h-[78px] min-w-0 cursor-pointer flex-col gap-px overflow-hidden rounded-lg border px-1.5 py-[5px] text-left text-ink hover:border-line-strong max-md:min-h-[54px] max-md:gap-0 max-md:p-[3px] ${off.has(d) ? 'bg-pane-alt' : 'bg-raised'} ${day === d ? PICKED : 'border-line'}`}
              onClick={() => setCalendar({ day: day === d ? '' : d })}
            >
              <span className="flex items-center gap-[5px] text-[12.5px] max-md:gap-[3px] max-md:text-[12px]">
                <b className={d === today ? 'rounded-full bg-accent px-[7px] text-on-accent' : ''}>
                  {i + 1}
                </b>
                {free.has(d) ? (
                  <i
                    title={t('mar.cal.free_dot')}
                    className="inline-block h-[7px] w-[7px] rounded-full bg-warn"
                  />
                ) : null}
              </span>
              {shown.map((x) => (
                <span
                  key={x.key}
                  data-cal-line={x.icon}
                  className={`flex min-w-0 items-center gap-1 text-[11.5px] leading-[1.45] max-md:gap-0.5 max-md:text-[10.5px] ${x.done ? 'text-muted' : x.dir === 'in' ? 'text-ok' : 'text-danger'} ${x.late ? '-mx-[3px] rounded bg-danger-bg px-[3px]' : ''}`}
                >
                  <Icon
                    name={x.done ? 'check' : kindIcon(x.icon)}
                    className="!h-3 !w-3 max-md:!h-2.5 max-md:!w-2.5"
                  />
                  <span
                    className={`min-w-0 flex-1 truncate max-md:hidden ${x.done ? '' : 'text-ink'}`}
                  >
                    {x.name}
                  </span>
                  <b
                    className={`flex-none whitespace-nowrap tabular-nums max-md:tracking-[-.04em] ${x.done ? 'font-medium' : ''}`}
                  >
                    {x.sum ? shortSom(t, x.sum) : '?'}
                  </b>
                </span>
              ))}
              {lines.length > shown.length ? (
                <span className="text-[11.5px] text-muted max-md:text-[10.5px]">
                  {t('mar.cal.cell.more', { count: lines.length - shown.length })}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div
        data-cal-legend=""
        className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-0.5 text-[12px] text-muted"
      >
        <span className={`${LEGEND} text-danger`}>
          <Icon name="up" size="sm" />
          {t('mar.cal.leg.out')}
        </span>
        <span className={`${LEGEND} text-ok`}>
          <Icon name="dn" size="sm" />
          {t('mar.cal.leg.in')}
        </span>
        <span className={LEGEND}>
          <Icon name="check" size="sm" />
          {t('mar.cal.leg.done')}
        </span>
        <span className="rounded bg-danger-bg px-[3px] text-danger">{t('mar.cal.leg.late')}</span>
        <span>{t('mar.cal.leg.short')}</span>
      </div>
    </>
  );
}

/** С чем открыть «Запланировать»: выбранный день, иначе первое число не текущего месяца (прототип `maCalPre`). */
export function plannedPreset(o: { view: string; month: YearMonth; day: string; today: string }): {
  month?: YearMonth;
  date?: string;
} {
  if (o.view === 'rec') return {};
  const date =
    o.view === 'm' && o.day && monthOf(o.day) === o.month
      ? o.day
      : o.month === monthOf(o.today)
        ? undefined
        : `${o.month}-01`;
  return { month: o.month, ...(date ? { date } : {}) };
}
