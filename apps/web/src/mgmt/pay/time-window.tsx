'use client';

import {
  PAY_TIME_MARKS,
  formatDateRu,
  payDayHours,
  payMarkOfText,
  pluralForm,
  type PayMark,
  type YearMonth,
} from '@buhuchet/domain';
import type { PayTimesheetView } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Icon,
  Modal,
  Note,
  PHONE_QUERY,
  useMediaQuery,
  useToast,
  type ActionEntry,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import type { ExPutResult, ExWrite, Point } from '../../kpi/ex-table';
import { EX_WRAP, useExTable } from '../../kpi/use-ex-table';
import { useT } from '../../l10n/provider';
import { payOptionsQuery, payTimesheetQuery } from './data';
import { ExportButton } from './doc-windows';
import { DoneFooter } from './how';
import {
  BlockEmpty,
  Gate,
  MARK_LOOK,
  monthOptions,
  monthText,
  noErrors,
  numberText,
  parseNumber,
  PayForm,
  RowSelect,
  TextField,
  usePaySave,
  type WindowProps,
} from './parts';
import { usePayWin } from './wins';

/*
 * Табель месяца: строки — люди, столбцы — дни, отметки ставятся сразу на выделенные дни, как в Excel
 * (доработки 01.01.2027, И4, К4; прототип v229 mgmt-time.js `maTabIn`).
 */

type Cell = PayTimesheetView['rows'][number]['cells'][number];

const CELL =
  '[&_td[data-sr]]:h-[34px] [&_td[data-sr]]:min-w-[22px]! [&_td[data-sr]]:px-0.5 [&_td[data-sr]]:text-center max-md:[&_td[data-sr]]:h-10 max-md:[&_td[data-sr]]:min-w-[34px]!';
const LOOK: Readonly<Record<Cell['kind'], string>> = {
  none: '',
  absence: '',
  edited: 'bg-violet-bg text-violet font-[650]',
  work: '',
  off: 'bg-pane-alt text-muted',
};

export function TimeWindow({ open, onClose, month }: WindowProps & { month: YearMonth }) {
  const t = useT();
  const [chosen, setMonth] = useState<YearMonth | null>(null);
  const m = chosen ?? month;
  const query = useQuery(payTimesheetQuery(m));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="wide"
      title={t('pay.time.no', { month: monthText(m) })}
      sub={t('pay.w.time_sub')}
      footer={
        <DoneFooter onClose={onClose}>
          <ExportButton path={`/timesheets/${m}/export`} />
        </DoneFooter>
      }
    >
      <Gate query={query}>{(data) => <Timesheet key={m} data={data} onMonth={setMonth} />}</Gate>
    </Modal>
  );
}

function Timesheet({ data, onMonth }: { data: PayTimesheetView; onMonth: (m: YearMonth) => void }) {
  const t = useT();
  const win = usePayWin();
  const { data: options } = useQuery(payOptionsQuery);
  const locked = data.state !== 'open';
  const mayRun = !!options?.can.run;
  const run = mayRun && !locked;
  return (
    <div data-pay-time={data.state} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <RowSelect
          name="time-month"
          label={t('pay.w.month')}
          value={data.month}
          options={monthOptions(options?.months.map((x) => x.month) ?? [data.month])}
          onChange={onMonth}
        />
        {locked ? (
          <span className="inline-flex items-center gap-1 text-[12.5px] text-muted">
            <Icon name="lock" size="sm" />
            {data.state === 'closed' ? t('pay.w.time_closed') : t('pay.w.time_locked')}
          </span>
        ) : null}
        {data.state === 'approved' && mayRun && data.sheetId && data.sheetVersion ? (
          <button
            type="button"
            data-pay-time-fix=""
            className={buttonClass('default', 'sm')}
            onClick={() =>
              win.open({
                w: 'fix',
                id: data.sheetId!,
                version: data.sheetVersion!,
                month: data.month,
              })
            }
          >
            {t('pay.w.fix_doc')}
          </button>
        ) : null}
      </div>
      {run && data.sick.length ? (
        <Note tone="warn">
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 grow">
              {t('pay.w.sick_missing', {
                names: data.sick.map((x) => x.name).join(', '),
              })}
            </span>
            <button
              type="button"
              data-pay-sick=""
              className={buttonClass('default', 'sm')}
              onClick={() => win.open({ w: 'sick', items: data.sick })}
            >
              {t('pay.w.enter')}
            </button>
          </span>
        </Note>
      ) : null}
      <Box>
        {data.rows.length ? (
          <Table data={data} run={run} mayRun={mayRun} />
        ) : (
          <BlockEmpty icon="users">{t('pay.w.time_empty')}</BlockEmpty>
        )}
      </Box>
    </div>
  );
}

function Table({ data, run, mayRun }: { data: PayTimesheetView; run: boolean; mayRun: boolean }) {
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const phone = useMediaQuery(PHONE_QUERY);
  const { save } = usePaySave();
  const [count, setCount] = useState(0);
  const [hours, setHours] = useState(false);
  const from = useRef<Point | null>(null);
  const { rows, days } = data;

  const textOf = (c: Cell): string =>
    c.kind === 'none'
      ? ''
      : c.kind === 'off'
        ? t('pay.time.mark.off')
        : c.kind === 'absence'
          ? t(`pay.time.mark.${c.absence ?? 'free'}`)
          : numberText(c.hours);

  const put = async (list: readonly ExWrite[]): Promise<ExPutResult> => {
    const bad: string[] = [];
    const marks: { personId: string; day: string; mark: PayMark; r: number; c: number }[] = [];
    for (const { r, c, t: text } of list) {
      const row = rows[r]!;
      const day = days[c]!;
      // Часы дня приходят готовыми: ставка = норма дня / 8.
      const mark = payMarkOfText(text, { rate: row.norm / payDayHours({ rate: 1 }) }, day.working);
      if (mark === 'bad') bad.push(text);
      else if (mark !== undefined)
        marks.push({ personId: row.personId, day: day.date, mark, r, c });
    }
    if (!marks.length) return { bad, changed: [] };
    const res = await save('put', `/timesheets/${data.month}`, {
      marks: marks.map(({ personId, day, mark }) => ({ personId, day, mark })),
    });
    if (!res.ok) return { bad, changed: [], failed: true };
    await client.refetchQueries({ queryKey: payTimesheetQuery(data.month).queryKey });
    return { bad, changed: marks.map(({ r, c }) => ({ r, c })) };
  };

  const set = (text: string) => {
    const ex = exOf();
    if (!ex?.selection) return toast(t('pay.w.pick_first'), { icon: 'info' });
    ex.paste(text);
    if (!phone) ex.focus();
  };
  const markItems = (): ActionEntry[] =>
    PAY_TIME_MARKS.map(([text, key, kind]) => ({
      id: `mark-${key}`,
      label: t(`pay.mark.${key}`),
      icon: kind ? 'calendar' : 'edit',
      run: () => set(text),
    }));
  const {
    ex: exOf,
    wrapRef,
    layer,
    menu,
  } = useExTable(
    {
      rows: rows.length,
      cols: days.length,
      key: (r, c) => `${rows[r]!.personId}|${days[c]!.date}`,
      get: (r, c) => {
        const x = rows[r]!.cells[c]!;
        return {
          t: textOf(x),
          n: x.hours || null,
          ed: run && x.kind !== 'none',
          why: !mayRun ? t('pay.w.why_right') : !run ? t('pay.w.why_locked') : t('pay.w.why_none'),
        };
      },
      put,
      label: (r, c) => `${rows[r]!.short}, ${formatDateRu(days[c]!.date)}`,
      im: () => 'text',
      align: () => 'left',
      menu: run ? markItems : undefined,
    },
    { ro: !run, stat: false },
  );

  const showCount = () => {
    const q = exOf()?.selection;
    setCount(q ? (q.r1 - q.r0 + 1) * (q.c1 - q.c0 + 1) : 0);
  };
  /** Телефон: первое нажатие — начало, второе в той же строке — конец; имя — весь месяц. */
  const tap = (e: React.MouseEvent) => {
    const ex = exOf();
    if (!phone || !ex) return;
    const target = e.target as HTMLElement;
    const td = target.closest<HTMLElement>('td[data-sr]');
    const name = target.closest<HTMLElement>('[data-exr]');
    if (!td && !name) return;
    e.stopPropagation();
    if (name) {
      const r = Number(name.dataset.exr);
      ex.pick({ r, c: 0 }, { r, c: days.length - 1 });
      from.current = null;
    } else {
      const p = { r: Number(td!.dataset.sr), c: Number(td!.dataset.sc) };
      const a = from.current;
      if (a && a.r === p.r) {
        ex.pick(a, p);
        from.current = null;
      } else {
        from.current = p;
        ex.pick(p);
      }
    }
    showCount();
  };

  const today = new Date(`${days[0]!.date}T00:00:00Z`).getUTCDay();
  const dow = (i: number) => (((today + 6 + i) % 7) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
  const LEGEND = [
    ['8', '', 'hours'],
    [t('pay.time.mark.off'), LOOK.off, 'off'],
    [t('pay.time.mark.vac'), MARK_LOOK.vac, 'vac'],
    [t('pay.time.mark.sick'), MARK_LOOK.sick, 'sick'],
    [t('pay.time.mark.free'), MARK_LOOK.free, 'free'],
    ['4', LOOK.edited, 'edited'],
  ] as const;
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {run ? (
        <div
          role="toolbar"
          aria-label={t('pay.w.mark_days')}
          className="sticky top-0 z-[3] flex flex-wrap items-center gap-1.5 bg-raised pb-2 max-md:flex-nowrap max-md:overflow-x-auto max-md:[&>*]:flex-none"
        >
          <span
            data-pay-picked={count}
            className="min-w-[104px] text-[13px] text-muted max-md:min-w-0"
          >
            {count ? t(`pay.days.${pluralForm(count)}`, { n: count }) : t('pay.w.pick_days')}
          </span>
          {PAY_TIME_MARKS.map(([text, key, kind]) => (
            <button
              key={key}
              type="button"
              data-pay-mark={key}
              className={buttonClass('default', 'sm')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => set(text)}
            >
              {kind ? (
                <i className={`rounded px-[5px] font-[650] not-italic ${MARK_LOOK[kind]}`}>
                  {text}
                </i>
              ) : null}
              {t(`pay.mark.${key}`)}
            </button>
          ))}
          <button
            type="button"
            data-pay-mark="hours"
            className={buttonClass('default', 'sm')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              exOf()?.selection ? setHours(true) : toast(t('pay.w.pick_first'), { icon: 'info' })
            }
          >
            {t('pay.mark.hours')}
          </button>
        </div>
      ) : null}
      <div
        ref={wrapRef}
        data-pay-time-table=""
        className={`${EX_WRAP} ${CELL} overflow-x-auto`}
        onClickCapture={tap}
        onMouseUp={showCount}
        onMouseOver={showCount}
        onKeyUp={showCount}
      >
        {layer}
        <table
          aria-label={t('pay.time.no', { month: monthText(data.month) })}
          className="w-full border-separate border-spacing-0 text-[12.5px] [&_td]:border-b [&_td]:border-line [&_th]:border-b [&_th]:border-line"
        >
          <thead>
            <tr>
              <th className="sticky left-0 z-[1] bg-raised py-1.5 pr-2.5 pl-0.5 text-left">
                {t('pay.c.who')}
              </th>
              {days.map((d, c) => (
                <th
                  key={d.date}
                  data-exc={c}
                  className={`text-center ${d.working ? '' : LOOK.off} ${d.date === options(client)?.today ? '[&_b]:text-accent' : ''}`}
                >
                  <b className="block font-semibold">{Number(d.date.slice(8))}</b>
                  <span className="text-[10.5px] font-medium text-muted">
                    {t(`shell.dow.${dow(c)}`)}
                  </span>
                </th>
              ))}
              <th className="pl-2 text-right">{t('pay.time.days')}</th>
              <th className="pl-2 text-right">{t('pay.c.hours')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={row.personId} data-pay-time-row={row.personId}>
                <td
                  data-exr={r}
                  title={row.name}
                  className="sticky left-0 z-[1] max-w-[118px] truncate bg-raised py-1.5 pr-2.5 pl-0.5 text-left"
                >
                  {row.short}
                </td>
                {row.cells.map((x, c) => (
                  <td
                    key={c}
                    data-sr={r}
                    data-sc={c}
                    className={x.kind === 'absence' ? MARK_LOOK[x.absence ?? 'free'] : LOOK[x.kind]}
                  >
                    {textOf(x)}
                  </td>
                ))}
                <td data-pay-days="" className="pl-2 text-right font-semibold tabular-nums">
                  {row.days}
                </td>
                <td data-pay-hours="" className="pl-2 text-right font-semibold tabular-nums">
                  {numberText(row.hours)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {menu}
      <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-[12.5px] text-muted">
        {LEGEND.map(([text, look, key]) => (
          <span key={key}>
            <i
              className={`mr-1.5 inline-grid h-5 min-w-[22px] place-items-center rounded border border-line text-[11.5px] not-italic ${look}`}
            >
              {text}
            </i>
            {t(`pay.legend.${key}`)}
          </span>
        ))}
      </div>
      <div className="text-[12px] text-muted">
        {run ? (phone ? t('pay.w.time_phone') : t('pay.w.time_desktop')) : null}{' '}
        {t('pay.w.time_hint')}
      </div>
      {hours ? (
        <HoursDialog
          onClose={() => setHours(false)}
          onOk={(n) => {
            setHours(false);
            set(numberText(n));
          }}
        />
      ) : null}
    </div>
  );
}

/** Общие данные уже загружены окном выше: только чтение из кэша. */
const options = (client: ReturnType<typeof useQueryClient>) =>
  client.getQueryData(payOptionsQuery.queryKey);

function HoursDialog({ onClose, onOk }: { onClose: () => void; onOk: (n: number) => void }) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<{ hours?: string }>({});
  return (
    <PayForm
      open
      onClose={onClose}
      size="narrow"
      title={t('pay.w.hours_title')}
      sub={t('pay.w.hours_sub')}
      ok={t('pay.w.hours_ok')}
      busy={false}
      dirty={text !== ''}
      onOk={() => {
        const n = parseNumber(text);
        if (noErrors({ hours: (n === null || n > 24) && t('pay.w.hours_range') }, setErrors))
          onOk(n!);
      }}
    >
      <TextField
        id={id}
        name="hours"
        numeric
        required
        label={t('pay.c.hours')}
        hint={t('pay.w.hours_range')}
        value={text}
        error={errors.hours}
        onChange={(x) => {
          setText(x);
          setErrors({});
        }}
      />
    </PayForm>
  );
}
