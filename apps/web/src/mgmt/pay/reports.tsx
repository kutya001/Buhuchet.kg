'use client';

import { type YearMonth } from '@buhuchet/domain';
import type { PayOptions, PayPersonReport, PaySummaryReport } from '@buhuchet/shared';
import { Box, buttonClass, MiniTable, Note, Segments } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import { payHowQuery, payPersonReportQuery, paySummaryQuery } from './data';
import { ExportButton } from './doc-windows';
import { HowBody } from './how';
import {
  BigNumber,
  BigNumbers,
  BlockEmpty,
  Gate,
  monthText,
  monthTitle,
  RowSelect,
  whole,
} from './parts';
import { usePeriod } from './period';
import { usePayWin } from './wins';

/* «Отчёты» по зарплате: «Свод», «По сотруднику», «Расчётный листок» (прототип v229 `maPayReps`). */

const VIEWS = ['summary', 'person', 'slip'] as const;
type View = (typeof VIEWS)[number];
const TURN = ['before', 'gross', 'held', 'paid', 'after'] as const;

const Num = ({ v }: { v: number }) => (
  <span className={v < 0 ? 'text-danger' : undefined}>{whole(v)}</span>
);

export function ReportsTab({ options }: { options: PayOptions }) {
  const t = useT();
  const [view, setView] = useState<View>('summary');
  const [person, setPerson] = useState('');
  // Сначала — последний месяц, за который документ уже мог быть утверждён.
  const many = usePeriod(options, {
    start: 'month',
    def: options.lastApproved ?? options.workMonth,
  });
  const year = usePeriod(options, { start: 'year', all: true });
  const people = useQuery(paySummaryQuery(many.period.from, many.period.to));
  const personId = people.data?.people.some((x) => x.id === person)
    ? person
    : (people.data?.people[0]?.id ?? '');
  const has = !!people.data?.people.length;
  const at = view === 'person' ? year : many;
  const { from, to } = at.period;
  return (
    <div data-pay-reps={view} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="max-w-full overflow-x-auto">
          <Segments
            label={t('pay.w.report')}
            value={view}
            options={VIEWS.map((v) => ({ value: v, label: t(`pay.rep.${v}`) }))}
            onChange={setView}
          />
        </div>
        {has && view !== 'summary' ? (
          <RowSelect
            name="person"
            label={t('pay.c.who')}
            value={personId}
            options={people.data!.people.map((x) => [x.id, x.name])}
            onChange={setPerson}
          />
        ) : null}
        {has ? at.node : null}
        <div className="flex-1" />
        {has ? (
          view === 'summary' ? (
            <ExportButton path="/reports/summary/export" query={{ from, to }} />
          ) : view === 'person' ? (
            <ExportButton path="/reports/person/export" query={{ personId, from, to }} />
          ) : (
            <ExportButton path="/reports/slip/export" query={{ personId, from: to, to }} />
          )
        ) : null}
      </div>
      <Gate query={people}>
        {(r) =>
          !r.people.length ? (
            <Box>
              <BlockEmpty icon="file">{t('pay.w.reps_empty')}</BlockEmpty>
            </Box>
          ) : view === 'summary' ? (
            <Summary
              r={r}
              title={many.period.title}
              year={many.period.year}
              onPerson={(id) => {
                setPerson(id);
                setView('person');
              }}
              onMonth={many.setMonth}
            />
          ) : view === 'person' ? (
            <Person personId={personId} from={from} to={to} />
          ) : (
            <Slip personId={personId} month={to} />
          )
        }
      </Gate>
    </div>
  );
}

function Summary({
  r,
  title,
  year,
  onPerson,
  onMonth,
}: {
  r: PaySummaryReport;
  title: string;
  year: string;
  onPerson: (id: string) => void;
  onMonth: (m: YearMonth) => void;
}) {
  const t = useT();
  const turn = TURN.map((k) => ({ key: k, label: t(`pay.turn.${k}`), numeric: true }));
  const cells = (x: PaySummaryReport['total']) =>
    Object.fromEntries(TURN.map((k) => [k, <Num key={k} v={x[k]} />]));
  const cap = title.charAt(0).toUpperCase() + title.slice(1);
  return (
    <>
      {r.missing.length ? (
        <Note>{t('pay.w.reps_missing', { months: r.missing.map(monthText).join(', ') })}</Note>
      ) : null}
      <Box title={t('pay.w.each', { period: cap })}>
        <MiniTable
          label={t('pay.w.each', { period: cap })}
          empty={t('pay.w.nothing')}
          columns={[{ key: 'who', label: t('pay.c.who') }, ...turn]}
          rows={[
            ...r.rows.map((x) => ({ key: x.personId, cells: { who: x.name, ...cells(x) } })),
            { key: 'total', total: true, cells: { who: t('pay.w.total'), ...cells(r.total) } },
          ]}
          onOpen={onPerson}
        />
        <div className="pt-2 text-[12px] text-muted">{t('pay.w.turn_hint')}</div>
      </Box>
      <Box title={t('pay.w.by_year', { year })}>
        <MiniTable
          label={t('pay.w.by_year', { year })}
          empty=""
          phoneCards={false}
          columns={[
            { key: 'month', label: t('pay.w.month') },
            ...turn,
            { key: 'cost', label: t('pay.c.cost'), numeric: true },
          ]}
          rows={r.year.map((x) => ({
            key: x.month,
            cells: { month: monthTitle(x.month), ...cells(x), cost: whole(x.cost) },
          }))}
          onOpen={(m) => onMonth(m)}
        />
      </Box>
    </>
  );
}

function Person({ personId, from, to }: { personId: string; from: YearMonth; to: YearMonth }) {
  const query = useQuery(payPersonReportQuery(personId, from, to));
  return <Gate query={query}>{(r) => <PersonView r={r} />}</Gate>;
}
function PersonView({ r }: { r: PayPersonReport }) {
  const t = useT();
  const win = usePayWin();
  const kinds = [...new Set(r.months.flatMap((m) => m.lines.map((l) => l.title)))];
  const max = Math.max(1, ...r.months.map((m) => m.gross));
  const row = (
    key: string,
    label: string,
    v: (m: PayPersonReport['months'][number]) => number,
    strong = false,
  ) => ({
    key,
    cells: {
      what: strong ? <b>{label}</b> : label,
      ...Object.fromEntries(
        r.months.map((m) => [
          m.month,
          strong ? (
            <b key={m.month}>
              <Num v={v(m)} />
            </b>
          ) : (
            <Num key={m.month} v={v(m)} />
          ),
        ]),
      ),
    },
  });
  const rows = [
    row('before', t('pay.turn.before'), (m) => m.before),
    ...kinds.map((k) =>
      row(`line-${k}`, k, (m) =>
        m.lines.filter((l) => l.title === k).reduce((a, l) => a + l.sum, 0),
      ),
    ),
    row('gross', t('pay.turn.gross'), (m) => m.gross, true),
    row('held', t('pay.w.held_full'), (m) => m.held),
    row('paid', t('pay.turn.paid'), (m) => m.paid),
    row('after', t('pay.turn.after'), (m) => m.after, true),
    row('cost', t('pay.c.cost'), (m) => m.cost),
  ];
  return (
    <>
      <BigNumbers>
        <BigNumber
          id="total"
          label={t('pay.w.gross_all')}
          value={whole(r.total)}
          sub={t('pay.w.months_n', { n: r.months.filter((m) => m.has).length })}
        />
        <BigNumber
          id="average"
          label={t('pay.w.avg_month')}
          value={whole(r.average)}
          sub={t('pay.w.accrued_sub')}
        />
        <BigNumber
          id="paid"
          label={t('pay.c.given')}
          value={whole(r.paid)}
          sub={t('pay.w.adv_and_pay')}
        />
        <BigNumber
          id="balance"
          label={t('pay.w.to_get')}
          value={whole(r.balance)}
          sub={t('pay.w.for_today')}
        />
      </BigNumbers>
      <Box title={t('pay.w.person_months', { name: r.name })}>
        {r.months.length > 1 ? (
          <div className="mb-3 flex h-[92px] items-end gap-2" aria-hidden="true">
            {r.months.map((m) => (
              <div
                key={m.month}
                title={`${monthTitle(m.month)}: ${whole(m.gross)}`}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
              >
                <i
                  className="w-full max-w-[46px] rounded-t bg-brand-blue"
                  style={{ height: `${((m.gross / max) * 70).toFixed(1)}%` }}
                />
                <span className="text-[11px] text-muted">{monthTitle(m.month).slice(0, 3)}</span>
              </div>
            ))}
          </div>
        ) : null}
        <MiniTable
          label={t('pay.w.person_months', { name: r.name })}
          empty=""
          phoneCards={false}
          columns={[
            { key: 'what', label: '' },
            ...r.months.map((m) => ({ key: m.month, label: monthTitle(m.month), numeric: true })),
          ]}
          rows={rows}
        />
        <div className="pt-3">
          <button
            type="button"
            data-pay-rep-terms=""
            className={buttonClass('default', 'sm')}
            onClick={() => win.open({ w: 'person', id: r.personId })}
          >
            {t('pay.w.terms')}
          </button>
        </div>
      </Box>
    </>
  );
}

function Slip({ personId, month }: { personId: string; month: YearMonth }) {
  const t = useT();
  const query = useQuery(payHowQuery(personId, month));
  const title = t('pay.w.slip_for', { month: monthText(month) });
  if (query.error && (query.error as { status?: number }).status === 404)
    return (
      <Box>
        <BlockEmpty icon="file">
          {t('pay.w.slip_none', {
            month: monthText(month),
          })}
        </BlockEmpty>
      </Box>
    );
  return (
    <Gate query={query}>
      {(h) => (
        <>
          {h.stage === 'draft' || h.stage === 'none' ? <Note>{t('pay.w.slip_draft')}</Note> : null}
          <div data-pay-slip="" className="flex max-w-[720px] flex-col gap-3">
            <div>
              <h3 className="m-0 text-[15px] font-semibold">{title}</h3>
              <span className="text-[12.5px] text-muted">
                {[h.name, h.post].filter(Boolean).join(', ')}
              </span>
            </div>
            <HowBody how={h} own />
          </div>
        </>
      )}
    </Gate>
  );
}
