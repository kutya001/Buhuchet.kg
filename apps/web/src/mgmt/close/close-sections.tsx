'use client';

import {
  formatCount,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  lastDayOf,
} from '@buhuchet/domain';
import type { ClosingCard, ClosingTab, ClosingTabId, FirmOp } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Hint,
  Icon,
  MiniTable,
  Note,
  Pill,
  Plate,
  Plates,
  StatusPill,
  Tag,
  type MiniColumn,
  type MiniRow,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { openContractorCard } from '../../contractors/card-store';
import { useFailText, useT } from '../../l10n/provider';
import { statusPillView } from '../../status/status-view';
import { closingTabQuery } from './close-data';

/* Разделы документа закрытия (прототип v229 `mcSec`): «Итоги» и таблицы месяца. Строка открывает саму запись. */

export interface SectionOpeners {
  report: (id: string) => void;
  task: (id: string) => void;
  kpi: (contractorId: string) => void;
  line: (line: ExpLine) => void;
  op: (op: FirmOp) => void;
  move: () => void;
}
type ExpTab = Extract<ClosingTab, { tab: 'exp' }>;
export type ExpLine = ExpTab['expenses'][number];

/** Пары «подпись — число» двумя столбцами (прототип `.ma-hg`). */
function Pairs({
  items,
}: {
  items: { id: string; label: string; value: string; tone?: 'bad' | 'ok' }[];
}) {
  return (
    <dl className="m-0 grid grid-cols-2 gap-x-5 gap-y-2.5">
      {items.map((x) => (
        <div key={x.id} data-mac-sum={x.id} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-[11.5px] font-semibold text-faint">{x.label}</dt>
          <dd
            className={`m-0 font-semibold tabular-nums ${x.tone === 'bad' ? 'text-danger' : x.tone === 'ok' ? 'text-ok' : ''}`}
          >
            {x.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function TotalsSection({
  d,
  onTab,
}: {
  d: ClosingCard;
  onTab: (tab: ClosingTabId) => void;
}) {
  const t = useT();
  const f = d.figures;
  const som = (n: number) => formatSom(n, 'auto');
  const unit = t('report.plate.som');
  const count = (n: number) => formatCount(n);
  return (
    <div className="flex flex-col gap-3.5" data-mac-totals="">
      <Plates static>
        <Plate
          id="net"
          icon="scale"
          color={f.net < 0 ? 'red' : 'green'}
          label={t('mac.sn.net')}
          value={som(f.net)}
          unit={unit}
          sub={t(d.payMissing ? 'mac.sum.net_nopay' : 'mac.plate.net_sub')}
          onClick={() => onTab('exp')}
        />
        <Plate
          id="in"
          icon="dn"
          color="blue"
          label={t('mac.sn.in')}
          value={som(f.in)}
          unit={unit}
          sub={t('mac.sum.in_sub')}
          onClick={() => onTab('ops')}
        />
        <Plate
          id="out"
          icon="up"
          color="yellow"
          label={t('mac.sn.out')}
          value={som(f.out)}
          unit={unit}
          sub={t('mac.sum.out_sub')}
          onClick={() => onTab('ops')}
        />
        <Plate
          id="b1"
          icon="wallet"
          color="purple"
          label={t('mac.sn.b1')}
          value={som(f.b1)}
          unit={unit}
          sub={t('mac.sum.b1_sub', { date: formatDateRu(lastDayOf(d.month)) })}
          onClick={() => onTab('ops')}
        />
      </Plates>
      <Box title={t('mac.sum.money')}>
        <div className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
          {(
            [
              ['b0', 'mac.sum.b0', '', f.b0, ''],
              ['in', 'mac.sum.in', '+ ', f.in, 'text-ok'],
              ['out', 'mac.sum.out', '− ', f.out, 'text-danger'],
              ['b1', 'mac.sum.b1', '= ', f.b1, ''],
            ] as const
          ).map(([key, label, sign, sum, tone]) => (
            <div key={key} className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[11.5px] font-semibold text-faint">{t(label)}</span>
              <b className={`tabular-nums ${tone}`}>
                {sign}
                {formatSomWithUnit(sum)}
              </b>
            </div>
          ))}
        </div>
      </Box>
      <div className="grid grid-cols-2 gap-3.5 max-md:grid-cols-1">
        <Box title={t('mac.sum.work')}>
          <Pairs
            items={[
              { id: 'cp', label: t('mac.sum.contractors'), value: count(f.contractors) },
              { id: 'new', label: t('mac.sum.contractors_new'), value: count(f.contractorsNew) },
              { id: 'rep', label: t('mac.sn.rep'), value: count(f.reportsDone) },
              {
                id: 'repl',
                label: t('mac.sn.rep_left'),
                value: count(f.reportsOpen),
                tone: f.reportsOpen ? 'bad' : undefined,
              },
              { id: 'task', label: t('mac.sn.task'), value: count(f.tasksDone) },
              {
                id: 'taskl',
                label: t('mac.sum.tasks_left'),
                value: count(f.tasksLeft),
                tone: f.tasksLeft ? 'bad' : undefined,
              },
              { id: 'moved', label: t('mac.sum.moved'), value: count(d.moved) },
              {
                id: 'kpi',
                label: t('mac.sum.kpi'),
                value: t('mac.of', { n: f.kpiFilled, total: f.kpiNeed }),
              },
            ]}
          />
        </Box>
        <Box title={t('mac.sum.profit')}>
          <Pairs
            items={[
              { id: 'inc', label: t('mac.sn.inc'), value: formatSomWithUnit(f.inc) },
              { id: 'exp', label: t('mac.sn.exp'), value: formatSomWithUnit(f.exp) },
              {
                id: 'net',
                label: t('mac.sn.net'),
                value: formatSomWithUnit(f.net),
                tone: f.net < 0 ? 'bad' : 'ok',
              },
              ...(f.clIn !== null && f.clPay !== null
                ? [
                    {
                      id: 'clin',
                      label: t('mac.sn.client_in'),
                      value: formatSomWithUnit(f.clIn),
                    },
                    {
                      id: 'clpay',
                      label: t('mac.sn.client_pay'),
                      value: formatSomWithUnit(f.clPay),
                    },
                  ]
                : []),
            ]}
          />
        </Box>
      </div>
    </div>
  );
}

/** Таблица раздела: первые 40 строк, остальное — «Показать все» (прототип `mcTbl`). */
function Part({
  title,
  hint,
  columns,
  rows,
  list,
  empty,
  onOpen,
  onAll,
}: {
  title: string;
  hint?: string;
  columns: readonly MiniColumn[];
  rows: readonly MiniRow[];
  /** Сколько строк видно всего: больше показанных — кнопка «Показать все». */
  list: { visible: number };
  empty: string;
  onOpen?: (key: string) => void;
  onAll: () => void;
}) {
  const t = useT();
  return (
    <Box title={title}>
      {hint ? <Hint>{hint}</Hint> : null}
      <MiniTable label={title} columns={columns} rows={rows} empty={empty} onOpen={onOpen} />
      {list.visible > rows.length ? (
        <div>
          <button type="button" className={buttonClass('default', 'sm')} onClick={onAll}>
            {t('mac.show_all', { n: list.visible })}
          </button>
        </div>
      ) : null}
    </Box>
  );
}

function Lines({
  title,
  total,
  lines,
  empty,
  onOpen,
}: {
  title: string;
  total: number;
  lines: readonly ExpLine[];
  empty: string;
  onOpen: (line: ExpLine) => void;
}) {
  const max = Math.max(1, ...lines.map((x) => Math.abs(x.sum)));
  return (
    <Box
      title={title}
      actions={<b className="text-ink tabular-nums">{formatSomWithUnit(total)}</b>}
    >
      {lines.length ? (
        <div className="flex flex-col">
          {lines.map((x) => (
            <button
              key={x.id}
              type="button"
              data-mac-line={x.id}
              onClick={() => onOpen(x)}
              className="flex min-h-9 w-full cursor-pointer flex-col gap-1 rounded-md border-0 bg-transparent px-1 py-1.5 text-left text-ink hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-accent max-md:min-h-11"
            >
              <span className="flex w-full items-baseline gap-3 text-[13px]">
                <span className="min-w-0 grow">{x.name}</span>
                <b className="flex-none tabular-nums">{formatSom(x.sum)}</b>
              </span>
              <span className="block h-1 w-full rounded-full bg-sel">
                <span
                  className="block h-1 rounded-full bg-accent"
                  style={{ width: `${Math.round((Math.abs(x.sum) / max) * 100)}%` }}
                />
              </span>
            </button>
          ))}
        </div>
      ) : (
        <span className="text-faint">{empty}</span>
      )}
    </Box>
  );
}

export function RowsSection({
  d,
  tab,
  open,
}: {
  d: ClosingCard;
  tab: ClosingTabId;
  open: SectionOpeners;
}) {
  const t = useT();
  const failText = useFailText();
  const [all, setAll] = useState(false);
  const { data, error } = useQuery({
    ...closingTabQuery(d.id, tab, all),
    placeholderData: (prev) => (prev?.tab === tab ? prev : undefined),
  });
  if (error) return <Note tone="bad">{failText(error)}</Note>;
  if (!data) return <div aria-busy="true" className="min-h-40" />;
  return (
    <div className="flex flex-col gap-3.5" data-mac-tab={data.tab}>
      <Rows d={d} data={data} open={open} onAll={() => setAll(true)} t={t} />
    </div>
  );
}

function Rows({
  d,
  data,
  open,
  onAll,
  t,
}: {
  d: ClosingCard;
  data: ClosingTab;
  open: SectionOpeners;
  onAll: () => void;
  t: ReturnType<typeof useT>;
}): ReactNode {
  const hint = (text: string, hidden: number, what: 'reports' | 'tasks' | 'contractors') =>
    [text, hidden ? t('mac.hidden', { n: hidden, what: t(`mac.hidden.${what}`) }) : '']
      .filter(Boolean)
      .join(' ');
  switch (data.tab) {
    case 'exp':
      return (
        <>
          <div className="grid grid-cols-2 gap-3.5 max-md:grid-cols-1">
            <Lines
              title={t('mac.exp.spent')}
              total={data.expense}
              lines={data.expenses}
              empty={t('mac.exp.none')}
              onOpen={open.line}
            />
            <Lines
              title={t('mac.exp.earned')}
              total={data.earned}
              lines={data.income}
              empty={t('mac.exp.none_income')}
              onOpen={open.line}
            />
          </div>
          <Hint>{t('mac.exp.hint')}</Hint>
        </>
      );
    case 'ops':
      return (
        <Part
          title={t('mac.ops.title', {
            in: formatSomWithUnit(data.in),
            out: formatSomWithUnit(data.out),
          })}
          columns={[
            { key: 'date', label: t('mac.ops.date'), width: 100 },
            { key: 'kind', label: t('mac.ops.kind'), width: 95 },
            { key: 'group', label: t('mac.ops.group') },
            { key: 'who', label: t('mac.ops.who') },
            { key: 'account', label: t('mac.ops.account') },
            { key: 'sum', label: t('mac.ops.sum'), numeric: true, width: 120 },
          ]}
          rows={data.ops.rows.map((x) => ({
            key: x.id,
            wide: ['who'],
            blank: x.title ? [] : ['who'],
            cells: {
              date: formatDateRu(x.date),
              kind: t(`mac.ops.${x.kind}`),
              group: x.group,
              who: x.title || '—',
              account: x.account,
              sum: (
                <span
                  className={
                    x.kind === 'tr'
                      ? 'text-muted'
                      : x.sum < 0
                        ? 'font-semibold text-danger'
                        : 'font-semibold text-ok'
                  }
                >
                  {x.kind === 'tr' ? '' : x.sum < 0 ? '−' : '+'}
                  {formatSom(Math.abs(x.sum))}
                </span>
              ),
            },
          }))}
          list={data.ops}
          onOpen={(id) => {
            const op = data.ops.rows.find((x) => x.id === id);
            if (op) open.op(op);
          }}
          empty={t('mac.ops.none')}
          onAll={onAll}
        />
      );
    case 'rep': {
      const columns: MiniColumn[] = [
        { key: 'cp', label: t('mac.rep.contractor') },
        { key: 'title', label: t('mac.rep.report') },
        { key: 'period', label: t('mac.rep.period') },
        { key: 'due', label: t('mac.rep.due'), width: 100 },
        { key: 'status', label: t('mac.rep.status') },
        { key: 'who', label: t('mac.rep.responsible') },
      ];
      const rows = (list: typeof data.left): MiniRow[] =>
        list.rows.map((r) => ({
          key: r.id,
          cells: {
            cp: r.contractor,
            title: r.title,
            period: r.period,
            due: formatDateRu(r.dueDate),
            status: (
              <span className="inline-flex flex-wrap items-center gap-1">
                <StatusPill {...statusPillView(t, 'report', r.status)} size="sm" />
                {r.waiting ? <Tag tone="warn">{t('mac.rep.waiting')}</Tag> : null}
              </span>
            ),
            who: r.responsible ?? '—',
          },
        }));
      const left = data.left.visible + data.left.hidden;
      return (
        <>
          <Part
            title={t('mac.rep.left', { n: left })}
            hint={left ? hint(t('mac.rep.left_hint'), data.left.hidden, 'reports') : undefined}
            columns={columns}
            rows={rows(data.left)}
            list={data.left}
            empty={t(left ? 'mac.rep.no_right' : 'mac.rep.left_none')}
            onOpen={open.report}
            onAll={onAll}
          />
          <Part
            title={t('mac.rep.done', { n: data.submitted, na: data.notRequired })}
            hint={hint(t('mac.rep.done_hint'), data.done.hidden, 'reports')}
            columns={columns}
            rows={rows(data.done)}
            list={data.done}
            empty={t('mac.rep.done_none')}
            onOpen={open.report}
            onAll={onAll}
          />
        </>
      );
    }
    case 'task': {
      const columns: MiniColumn[] = [
        { key: 'title', label: t('mac.task.title') },
        { key: 'cp', label: t('mac.rep.contractor') },
        { key: 'who', label: t('mac.task.executor') },
        { key: 'due', label: t('mac.rep.due'), width: 100 },
        { key: 'status', label: t('mac.rep.status') },
      ];
      const rows = (list: typeof data.left): MiniRow[] =>
        list.rows.map((x) => ({
          key: x.id,
          blank: x.contractor ? [] : ['cp'],
          cells: {
            title: x.title,
            cp: x.contractor ?? '—',
            who: x.executor,
            due: formatDateRu(x.dueDate),
            status: <StatusPill {...statusPillView(t, 'task', x.status)} size="sm" />,
          },
        }));
      const total = (x: typeof data.left) => x.visible + x.hidden;
      const left = total(data.left);
      return (
        <>
          {left && d.can.close && d.status !== 'closed' ? (
            <div className="flex justify-end">
              <button type="button" className={buttonClass('default')} onClick={open.move}>
                <Icon name="calendar" size="sm" />
                {t('mac.move')}
              </button>
            </div>
          ) : null}
          <Part
            title={t('mac.rep.left', { n: left })}
            hint={left ? hint(t('mac.task.left_hint'), data.left.hidden, 'tasks') : undefined}
            columns={columns}
            rows={rows(data.left)}
            list={data.left}
            empty={t(left ? 'mac.task.no_right' : 'mac.task.left_none')}
            onOpen={open.task}
            onAll={onAll}
          />
          <Part
            title={t('mac.task.done', { n: total(data.done) })}
            columns={columns}
            rows={rows(data.done)}
            list={data.done}
            empty={t(total(data.done) ? 'mac.task.no_right' : 'mac.task.done_none')}
            onOpen={open.task}
            onAll={onAll}
          />
          {data.moved.length ? (
            <Part
              title={t('mac.task.moved', { n: data.moved.length })}
              columns={[
                { key: 'title', label: t('mac.task.title') },
                { key: 'from', label: t('mac.task.was'), width: 110 },
                { key: 'to', label: t('mac.task.new'), width: 110 },
              ]}
              rows={data.moved.map((x) => ({
                key: x.id,
                cells: {
                  title: x.title,
                  from: x.from ? formatDateRu(x.from) : '—',
                  to: x.to ? formatDateRu(x.to) : '—',
                },
              }))}
              list={{ visible: data.moved.length }}
              empty=""
              onOpen={open.task}
              onAll={onAll}
            />
          ) : null}
          {total(data.off) ? (
            <Part
              title={t('mac.task.off', { n: total(data.off) })}
              columns={columns}
              rows={rows(data.off)}
              list={data.off}
              empty={t('mac.task.no_right')}
              onOpen={open.task}
              onAll={onAll}
            />
          ) : null}
        </>
      );
    }
    case 'kpi':
      return (
        <Part
          title={t('mac.kpi.title', { n: data.filled, total: data.need })}
          hint={data.kpi.hidden ? hint('', data.kpi.hidden, 'contractors') : undefined}
          columns={[
            { key: 'name', label: t('mac.rep.contractor') },
            { key: 'state', label: t('mac.kpi.state') },
            { key: 'who', label: t('mac.rep.responsible') },
          ]}
          rows={data.kpi.rows.map((x) => ({
            key: x.contractorId,
            cells: {
              name: x.name,
              state: <StatusPill {...statusPillView(t, 'indicator', x.status)} size="sm" />,
              who: x.responsible ?? '—',
            },
          }))}
          list={data.kpi}
          empty={t(data.need ? 'mac.kpi.no_right' : 'mac.kpi.none')}
          onOpen={open.kpi}
          onAll={onAll}
        />
      );
    case 'cp': {
      const c = data.contractors;
      const total = c.visible + c.hidden;
      return (
        <Part
          title={t('mac.cp.title', { n: total })}
          hint={[
            [
              data.fresh ? t('mac.cp.fresh', { n: data.fresh }) : '',
              data.gone.length ? t('mac.cp.gone', { names: data.gone.join(', ') }) : '',
            ]
              .filter(Boolean)
              .join('; '),
            c.hidden ? hint('', c.hidden, 'contractors') : '',
          ]
            .filter(Boolean)
            .join('. ')}
          columns={[
            { key: 'name', label: t('mac.rep.contractor') },
            { key: 'who', label: t('mac.rep.responsible') },
            { key: 'rep', label: t('mac.sn.rep'), numeric: true },
            { key: 'acc', label: t('mac.cp.accrued'), numeric: true },
            { key: 'paid', label: t('mac.cp.paid'), numeric: true },
          ]}
          rows={c.rows.map((x) => ({
            key: x.id,
            cells: {
              name: (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {x.name}
                  {x.isNew ? (
                    <Pill tone="ok" size="sm">
                      {t('mac.cp.new')}
                    </Pill>
                  ) : null}
                </span>
              ),
              who: x.responsible ?? '—',
              rep: x.reportsTotal ? t('mac.of', { n: x.reportsDone, total: x.reportsTotal }) : '—',
              acc: x.accrued ? formatSom(x.accrued) : '—',
              paid: x.paid ? formatSom(x.paid) : '—',
            },
          }))}
          list={c}
          empty={t(total ? 'mac.cp.no_right' : 'mac.cp.none')}
          onOpen={(id) => openContractorCard({ id })}
          onAll={onAll}
        />
      );
    }
  }
}
