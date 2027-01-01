'use client';

import type { YearMonth } from '@buhuchet/domain';
import type { PayOptions, PayOverview, PayRowView } from '@buhuchet/shared';
import { Box, buttonClass, MiniTable, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import { payOverviewQuery } from './data';
import { useLinesText, usePayCreate } from './doc-windows';
import {
  BigNumber,
  BigNumbers,
  Gate,
  monthOptions,
  monthText,
  monthTitle,
  RowSelect,
  som,
  StatePill,
  whole,
} from './parts';
import { usePayWin } from './wins';

/* «Обзор»: кому, за что и сколько; что делать дальше (прототип v229 `maPayOver`). */

/** «Без условий оплаты: … В начисление они не попадут». */
export function MissingTerms({ options }: { options: PayOptions }) {
  const t = useT();
  const win = usePayWin();
  const list = options.missing;
  if (!list.length) return null;
  return (
    <Note icon="users">
      <span className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 grow">
          {t('pay.w.missing', {
            names: list.map((x) => x.short).join(', '),
          })}
        </span>
        {options.can.run ? (
          <button
            type="button"
            data-pay-missing=""
            className={buttonClass('default', 'sm')}
            onClick={() => win.open({ w: 'terms', id: list[0]!.id })}
          >
            {t('pay.w.fill')}
          </button>
        ) : null}
      </span>
    </Note>
  );
}

export function PayOverviewTab({ options }: { options: PayOptions }) {
  const [month, setMonth] = useState<YearMonth>(options.workMonth);
  const query = useQuery(payOverviewQuery(month));
  return (
    <Gate query={query}>{(o) => <Overview o={o} options={options} onMonth={setMonth} />}</Gate>
  );
}

const sum = (rows: readonly PayRowView[], f: (r: PayRowView) => number) =>
  rows.reduce((a, r) => a + f(r), 0);

function Overview({
  o,
  options,
  onMonth,
}: {
  o: PayOverview;
  options: PayOptions;
  onMonth: (m: YearMonth) => void;
}) {
  const t = useT();
  const win = usePayWin();
  const create = usePayCreate();
  const linesText = useLinesText();
  const { rows, month, sheetId } = o;
  const run = options.can.run;
  const ok = o.stage === 'approved' || o.stage === 'partial' || o.stage === 'paid';
  const left = sum(rows, (r) => r.left);
  const got = sum(rows, (r) => r.paid);
  const refused = !!o.refusal && !sheetId;
  const step: { text: string; label?: string; run?: () => void } | null = refused
    ? null
    : !sheetId
      ? {
          text: t('pay.w.step_none'),
          label: t('pay.w.step_create'),
          run: () => void create.sheet(month),
        }
      : !ok
        ? {
            text: t('pay.w.step_draft'),
            label: t('pay.w.step_open'),
            run: () => win.open({ w: 'sheet', id: sheetId }),
          }
        : left > 0
          ? {
              text: t('pay.w.step_left', { sum: som(left) }),
              label: t('pay.w.step_list'),
              run: () => void create.list('pay', month),
            }
          : o.taxLeft > 0
            ? {
                text: t('pay.w.step_tax', { sum: som(o.taxLeft) }),
                label: t('pay.w.step_tax_do'),
                run: () => win.open({ w: 'taxPick' }),
              }
            : { text: t('pay.w.step_done') };
  const numbers = [
    {
      id: 'gross',
      label: t('pay.c.gross'),
      value: sum(rows, (r) => r.gross),
      sub: t('pay.w.people_n', { n: rows.length }),
      of: (r: PayRowView) => r.gross,
    },
    {
      id: 'net',
      label: t('pay.c.net'),
      value: sum(rows, (r) => r.net),
      sub: t('pay.w.after_tax'),
      of: (r: PayRowView) => r.net,
    },
    {
      id: 'paid',
      label: t('pay.c.given'),
      value: got,
      sub: t('pay.w.adv_and_pay'),
      of: (r: PayRowView) => r.paid,
    },
    {
      id: 'left',
      label: t('pay.w.left_pay'),
      value: ok ? left : Math.max(0, sum(rows, (r) => r.net) - got),
      sub: ok ? t('pay.w.by_approved') : t('pay.w.preliminary'),
      of: (r: PayRowView) => r.left,
    },
  ];
  return (
    <div data-pay-over={o.stage} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <RowSelect
          name="over-month"
          label={t('pay.w.month')}
          value={month}
          options={monthOptions(options.months.map((m) => m.month))}
          onChange={onMonth}
        />
        <StatePill code={o.stage} text={t(`pay.stage.${o.stage}`)} />
        <div className="flex-1" />
        {sheetId ? (
          <button
            type="button"
            data-pay-open-doc=""
            className={buttonClass()}
            onClick={() => win.open({ w: 'sheet', id: sheetId })}
          >
            {t('pay.c.doc')}
          </button>
        ) : null}
      </div>
      {refused ? <Note>{o.refusal!.text}</Note> : null}
      <MissingTerms options={options} />
      {step ? (
        <Note tone={step.label ? 'warn' : 'ok'} icon={step.label ? 'right' : 'check'}>
          <span className="flex flex-wrap items-center gap-2" data-pay-step="">
            <span className="min-w-0 grow">{step.text}</span>
            {step.label && run ? (
              <button
                type="button"
                data-pay-next=""
                disabled={create.busy}
                className={buttonClass('cta')}
                onClick={step.run}
              >
                {step.label}
              </button>
            ) : null}
          </span>
        </Note>
      ) : null}
      {o.older.length ? (
        <Note tone="bad" icon="alert">
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 grow">
              {t('pay.w.older', {
                list: o.older.map((x) => `${monthText(x.month)} ${som(x.left)}`).join(', '),
              })}
            </span>
            {run ? (
              <button
                type="button"
                data-pay-older=""
                className={buttonClass('default', 'sm')}
                onClick={() => void create.list('pay')}
              >
                {t('pay.w.pay_do')}
              </button>
            ) : null}
          </span>
        </Note>
      ) : null}
      {rows.length ? (
        <>
          <BigNumbers>
            {numbers.map((n) => (
              <BigNumber
                key={n.id}
                id={n.id}
                label={n.label}
                value={whole(n.value)}
                sub={n.sub}
                onClick={() =>
                  win.open({
                    w: 'lines',
                    title: n.label,
                    sub: monthTitle(month),
                    lines: rows.map((r) => ({
                      id: r.personId,
                      title: r.name,
                      sum: n.of(r),
                      open: { w: 'how', personId: r.personId, month },
                    })),
                  })
                }
              />
            ))}
          </BigNumbers>
          <div data-pay-who="">
            <Box
              title={t('pay.w.who_what')}
              actions={
                <span className="text-[12px] font-normal text-muted">
                  {t('pay.w.row_hint_how')}
                </span>
              }
            >
              <MiniTable
                label={t('pay.w.who_what')}
                empty=""
                columns={[
                  { key: 'who', label: t('pay.c.who') },
                  { key: 'what', label: t('pay.w.for_what') },
                  { key: 'gross', label: t('pay.c.gross'), numeric: true },
                  { key: 'net', label: t('pay.c.net'), numeric: true },
                  { key: 'paid', label: t('pay.c.given'), numeric: true },
                  { key: 'left', label: t('pay.c.left'), numeric: true },
                ]}
                rows={[
                  ...rows.map((r) => ({
                    key: r.personId,
                    wide: ['what'],
                    cells: {
                      who: (
                        <span>
                          {r.name}
                          {r.kind === 'st' ? (
                            <span className="ml-1.5 rounded-md bg-label-bg px-1.5 text-[11.5px] font-normal text-label">
                              {t('pay.w.intern')}
                            </span>
                          ) : null}
                        </span>
                      ),
                      what: linesText(r),
                      gross: whole(r.gross),
                      net: whole(r.net),
                      paid: whole(r.paid),
                      left: <b>{whole(r.left)}</b>,
                    },
                  })),
                  {
                    key: 'total',
                    total: true,
                    blank: ['what'],
                    cells: {
                      who: t('pay.w.total'),
                      what: '',
                      gross: whole(sum(rows, (r) => r.gross)),
                      net: whole(sum(rows, (r) => r.net)),
                      paid: whole(got),
                      left: whole(left),
                    },
                  },
                ]}
                onOpen={(personId) => win.open({ w: 'how', personId, month })}
              />
              <div className="pt-2 text-[12px] text-muted">
                {t('pay.w.over_cost', { sum: som(sum(rows, (r) => r.cost)) })}
              </div>
            </Box>
          </div>
        </>
      ) : null}
    </div>
  );
}
