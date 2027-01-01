'use client';

import { formatDateRu, monthLabel, monthOf, type YearMonth } from '@buhuchet/domain';
import type { MgmtEntriesQuery } from '@buhuchet/shared';
import { buttonClass, Icon, inputClass, linkButtonClass, Modal, Segments } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { useShell } from '../../shell/context';
import { mgmtApi, useMgmtFresh } from '../cal/data';
import { useMgmtOpen, type MgmtOpen } from '../cal/windows';
import { ListDialog, SumLines } from '../list-dialog';
import { monthName, monthTitle, QueryGate } from '../look';
import { CashReport } from './cash';
import { ContractorsReport } from './contractors';
import { entriesQuery, periodQuery, reportInfoQuery, type Period } from './data';
import { PlanReport } from './plan';
import { ProfitReport } from './profit';
import { StateReport } from './state';

const REPORTS = ['prof', 'cash', 'state', 'cp', 'plan'] as const;
type Report = (typeof REPORTS)[number];
/** Строк в «Откуда цифры» у каждого отчёта. */
const HOW = { prof: 5, cash: 4, state: 3, cp: 3, plan: 3 } as const satisfies Record<
  Report,
  number
>;
const EXPORT = { prof: 'profit', cash: 'cash', state: 'state', plan: 'plan' } as const;

/** Отчёт и срок держатся, пока открыта программа (прототип `S.maRep`, `S.maRP`). */
let last: { report: Report; period: { year: string; month: string | null } | null } = {
  report: 'prof',
  period: null,
};

const remember = (next: Partial<typeof last>) => void (last = { ...last, ...next });

/** Выбранный срок по месяцам, которые есть в учёте (прототип `maPer`). */
function periodOf(
  months: readonly YearMonth[],
  today: string,
  report: Report,
  chosen: { year: string; month: string | null } | null,
): Period & { years: string[]; yearMonths: YearMonth[] } {
  const all = [...months].sort().reverse();
  const now = monthOf(today);
  const start =
    (report === 'plan' ? all.find((m) => m === now) : all.find((m) => m < now)) ?? all[0] ?? now;
  const years = [...new Set(all.map((m) => m.slice(0, 4)))];
  const want = chosen ?? { year: start.slice(0, 4), month: start.slice(5) };
  const year = years.includes(want.year) ? want.year : start.slice(0, 4);
  const yearMonths = all.filter((m) => m.startsWith(year));
  const month = want.month && yearMonths.includes(`${year}-${want.month}`) ? want.month : null;
  return {
    year,
    month,
    months: month ? [`${year}-${month}`] : [...yearMonths].reverse(),
    years,
    yearMonths,
  };
}

export type ShowEntries = (q: MgmtEntriesQuery, name: string) => void;

/** «Учёт» → «Отчёты» (прототип v229 `renderMaRep`): пять отчётов, год и месяц — отдельными списками. */
export function MgmtRep() {
  const t = useT();
  const { access } = useShell();
  const win = useMgmtOpen();
  const [report, setReport] = useState<Report>(last.report);
  const [chosen, setChosen] = useState(last.period);
  const [how, setHow] = useState(false);
  const [entries, setEntries] = useState<{ q: MgmtEntriesQuery; name: string } | null>(null);
  const [entriesOpen, setEntriesOpen] = useState(false);
  useMgmtFresh();
  const info = useQuery(reportInfoQuery);
  const pick = (next: { year: string; month: string | null }) => {
    remember({ period: next });
    setChosen(next);
  };
  const show: ShowEntries = (q, name) => {
    setEntries({ q, name });
    setEntriesOpen(true);
  };

  return (
    <div data-mgmt-rep={report} className="flex min-w-0 flex-col gap-3.5">
      <div className="min-w-0 max-md:overflow-x-auto max-md:[&_button]:whitespace-nowrap">
        <Segments
          label={t('mar.rep.tabs')}
          value={report}
          options={REPORTS.map((v) => ({ value: v, label: t(`mar.rep.${v}`) }))}
          onChange={(v) => {
            remember({ report: v });
            setReport(v);
          }}
        />
      </div>
      <QueryGate query={info}>
        {({ today, months }) => {
          const p = periodOf(months, today, report, chosen);
          const title = p.month
            ? monthLabel(p.months[0]!)
            : t('mar.rep.year_title', { year: p.year });
          return (
            <>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
                {report === 'state' ? null : (
                  <>
                    <select
                      data-rep-year=""
                      aria-label={t('mar.rep.year')}
                      className={`${inputClass({ full: false })} w-[92px] max-md:w-auto max-md:flex-[1_1_40%]`}
                      value={p.year}
                      onChange={(e) => pick({ year: e.target.value, month: p.month })}
                    >
                      {p.years.map((y) => (
                        <option key={y}>{y}</option>
                      ))}
                    </select>
                    <select
                      data-rep-month=""
                      aria-label={t('mar.rep.month')}
                      className={`${inputClass({ full: false })} w-[132px] max-md:w-auto max-md:flex-[1_1_40%]`}
                      value={p.month ?? ''}
                      onChange={(e) => pick({ year: p.year, month: e.target.value || null })}
                    >
                      <option value="">{t('mar.rep.whole_year')}</option>
                      {p.yearMonths.map((m) => (
                        <option key={m} value={m.slice(5)}>
                          {monthName(m)}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <b className="text-[13.5px] max-md:basis-full">{t(`mar.rep.q.${report}`)}</b>
                <button
                  type="button"
                  data-rep-how=""
                  className={linkButtonClass()}
                  onClick={() => setHow(true)}
                >
                  {t('mar.rep.how')}
                </button>
                <span className="grow" />
                {report !== 'cp' && access.can('export') ? (
                  <ExcelButton report={EXPORT[report]} period={p} />
                ) : null}
              </div>
              {report === 'prof' ? (
                <ProfitReport period={p} title={title} onEntries={show} />
              ) : report === 'cash' ? (
                <CashReport period={p} onEntries={show} onMonth={pick} />
              ) : report === 'state' ? (
                <StateReport win={win} />
              ) : report === 'cp' ? (
                <ContractorsReport period={p} win={win} />
              ) : (
                <PlanReport period={p} title={title} onEntries={show} />
              )}
            </>
          );
        }}
      </QueryGate>
      <HowDialog open={how} report={report} onClose={() => setHow(false)} />
      <ListDialog
        open={entriesOpen}
        onClose={() => setEntriesOpen(false)}
        title={entries?.name ?? ''}
        sub={
          entries
            ? entries.q.month
              ? monthTitle(`${entries.q.year}-${entries.q.month}`)
              : t('mar.rep.year_title', { year: entries.q.year })
            : undefined
        }
      >
        {entries ? <Entries q={entries.q} win={win} /> : null}
      </ListDialog>
      {win.dialogs}
    </div>
  );
}

/** Записи, из которых сложилась цифра. */
function Entries({ q, win }: { q: MgmtEntriesQuery; win: MgmtOpen }) {
  const query = useQuery(entriesQuery(q));
  return (
    <QueryGate query={query}>
      {(data) => (
        <SumLines
          win={win}
          rows={data.items.map((x) => ({
            id: x.id,
            title: x.title,
            hint: [x.date ? formatDateRu(x.date) : '', x.hint].filter(Boolean).join(' · '),
            sum: x.sum,
            target: x.target,
          }))}
        />
      )}
    </QueryGate>
  );
}

function ExcelButton({
  report,
  period,
}: {
  report: (typeof EXPORT)[keyof typeof EXPORT];
  period: Period;
}) {
  const t = useT();
  const { year, month } = period;
  const send = useCallback(
    () => mgmtApi.reports.export.$get({ query: { report, ...periodQuery({ year, month }) } }),
    [report, year, month],
  );
  const exporter = useListExport(send);
  return (
    <button
      type="button"
      data-rep-excel=""
      className={buttonClass('default', 'sm')}
      disabled={exporter.exporting}
      aria-busy={exporter.exporting}
      onClick={() => void exporter.run()}
    >
      <Icon name="download" size="sm" />
      {t('mar.rep.excel')}
    </button>
  );
}

/** «Откуда цифры» (прототип `maRepHow`). */
function HowDialog({
  open,
  report,
  onClose,
}: {
  open: boolean;
  report: Report;
  onClose: () => void;
}) {
  const t = useT();
  const lines = Array.from({ length: HOW[report] }, (_, i) =>
    t(`mar.rep.h.${report}.${i + 1}` as 'mar.rep.h.prof.1'),
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('mar.rep.how')}
      sub={`${t(`mar.rep.${report}`)}. ${t(`mar.rep.q.${report}`)}`}
      footer={
        <button type="button" className={buttonClass('cta')} onClick={onClose}>
          {t('mar.rep.how_ok')}
        </button>
      }
    >
      <ul
        data-rep-how-list=""
        className="m-0 flex list-disc flex-col gap-[7px] pl-5 leading-[1.45]"
      >
        {lines.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      {report === 'state' || report === 'cp' ? null : (
        <p className="mt-3 mb-0 text-[12px] text-muted">{t('mar.rep.how_hint')}</p>
      )}
    </Modal>
  );
}
