'use client';

import {
  addMonths,
  formatSom,
  monthLabel,
  parseSom,
  sumOf,
  type YearMonth,
} from '@buhuchet/domain';
import type { MgmtPlanReport } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Field,
  FormFooter,
  FormGrid,
  inputClass,
  MiniTable,
  Modal,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { callApi } from '../../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../../dialog-slot';
import { useErrorText, useT } from '../../l10n/provider';
import { mgmtApi } from '../cal/data';
import { KindLabel } from '../icons';
import { BlockEmpty, monthName, monthTitle, QueryGate, signed, whole } from '../look';
import { periodQuery, planReportQuery, type Period } from './data';
import type { ShowEntries } from './index';
import { TotalLine } from './parts';

type PlanEdit = NonNullable<MgmtPlanReport['edit']>;
type Row = MgmtPlanReport['rows'][number];

/** Открытое окно «Заполнить план»: ячейки месяца и его строки. */
interface Slot {
  edit: PlanEdit;
  rows: readonly Row[];
}

/** «План расходов» (прототип `maRepPlan`): план и факт по статьям и деньги к концу месяца. */
export function PlanReport({
  period,
  title,
  onEntries,
}: {
  period: Period;
  title: string;
  onEntries: ShowEntries;
}) {
  const t = useT();
  const q = periodQuery(period);
  const query = useQuery(planReportQuery(q));
  const [slot, setSlot] = useState<DialogSlot<Slot> | null>(null);
  return (
    <>
      <QueryGate query={query}>
        {(data) => {
          const rows = data.rows.filter((x) => x.plan || x.fact);
          const zero = data.rows.filter((x) => !x.plan && !x.fact && !x.hidden);
          const plan = sumOf(rows, (x) => x.plan);
          const fact = sumOf(rows, (x) => x.fact);
          const { edit, forecast: f } = data;
          const left = (a: number, b: number) => (a ? a - b : -b);
          const leftCell = (a: number, b: number) => (
            <span className={left(a, b) < 0 ? 'text-danger' : undefined}>{whole(left(a, b))}</span>
          );
          const byKey = new Map(rows.map((x) => [x.categoryId, x]));
          return (
            <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] items-start gap-3.5 max-[1100px]:grid-cols-[minmax(0,1fr)]">
              <div data-plan-report="">
                <Box
                  title={t('mar.plan.title', { period: title })}
                  actions={
                    edit ? (
                      <button
                        type="button"
                        data-plan-fill=""
                        className={buttonClass('default', 'sm')}
                        onClick={() => setSlot(openSlot<Slot>({ edit, rows: data.rows }))}
                      >
                        {t('mar.plan.fill')}
                      </button>
                    ) : null
                  }
                >
                  {rows.length ? (
                    <MiniTable
                      label={t('mar.rep.plan')}
                      empty=""
                      columns={[
                        { key: 'name', label: t('mar.plan.item') },
                        { key: 'plan', label: t('mar.plan.plan'), numeric: true },
                        { key: 'fact', label: t('mar.plan.fact'), numeric: true },
                        { key: 'left', label: t('mar.plan.left'), numeric: true },
                      ]}
                      rows={[
                        ...rows.map((x) => ({
                          key: x.categoryId,
                          cells: {
                            name: (
                              <KindLabel icon={x.icon} dir={-1} wrap>
                                <PlanName row={x} />
                              </KindLabel>
                            ),
                            plan: x.plan ? whole(x.plan) : '—',
                            fact: x.fact ? whole(x.fact) : '—',
                            left: leftCell(x.plan, x.fact),
                          },
                        })),
                        {
                          key: 'total',
                          total: true,
                          cells: {
                            name: t('mar.plan.all'),
                            plan: plan ? whole(plan) : '—',
                            fact: fact ? whole(fact) : '—',
                            left: leftCell(plan, fact),
                          },
                        },
                      ]}
                      onOpen={(key) => {
                        const x = byKey.get(key);
                        if (x?.fact)
                          onEntries({ report: 'profit', side: 'out', key, ...q }, x.name);
                      }}
                    />
                  ) : (
                    <BlockEmpty icon="coins">{t('mar.plan.empty', { period: title })}</BlockEmpty>
                  )}
                  {zero.length && rows.length ? (
                    <span className="text-[12px] text-muted">
                      {t('mar.plan.zero', {
                        names: zero.map((x) => x.name.toLowerCase()).join(', '),
                      })}
                    </span>
                  ) : null}
                </Box>
              </div>
              <div data-plan-forecast="">
                <Box title={t('mar.plan.end', { month: monthLabel(f.month) })}>
                  <b className={`text-[26px] tabular-nums ${f.end < 0 ? 'text-danger' : ''}`}>
                    {t('mar.approx', { amount: whole(f.end) })}{' '}
                    <small className="text-[13px] font-medium text-muted">{t('mar.unit')}</small>
                  </b>
                  <div>
                    <TotalLine label={t('mar.plan.now')} value={whole(f.now)} />
                    <TotalLine label={t('mar.plan.expected')} value={signed(f.expected, 1)} />
                    <TotalLine label={t('mar.plan.due')} value={signed(f.due, -1)} />
                    <TotalLine
                      label={t('mar.plan.pay', {
                        month: monthName(addMonths(f.month, -1)).toLowerCase(),
                      })}
                      value={signed(f.pay, -1)}
                    />
                  </div>
                </Box>
              </div>
            </div>
          );
        }}
      </QueryGate>
      {slot ? (
        <PlanForm
          key={slot.n}
          open={slot.open}
          edit={slot.data.edit}
          rows={slot.data.rows}
          onClose={() => setSlot(closeSlot)}
        />
      ) : null}
    </>
  );
}

function PlanName({ row: x }: { row: Row }) {
  const over = x.plan > 0 && x.fact > x.plan;
  const width = x.plan ? Math.min(100, Math.max(0, (x.fact / x.plan) * 100)) : x.fact ? 100 : 0;
  return (
    <span className="block">
      {x.name}
      <span className="mt-[5px] block h-[5px] max-w-[260px] overflow-hidden rounded-full bg-pane-alt">
        <i
          className={`block h-full rounded-full ${over ? 'bg-danger-btn' : 'bg-accent'}`}
          style={{ width: `${width}%` }}
        />
      </span>
    </span>
  );
}

const text = (v: number) => (v ? formatSom(v, 'auto').replace(/\s/g, '') : '');

/** «Заполнить план»: сумма по каждой статье, «Как в прошлом месяце». */
function PlanForm({
  open,
  edit,
  rows,
  onClose,
}: {
  open: boolean;
  edit: PlanEdit;
  rows: readonly Row[];
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  // Скрытая статья с прежним планом остаётся в форме: иначе её план пропал бы при сохранении.
  const items = rows.filter((x) => !x.hidden || x.plan);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(items.map((x) => [x.categoryId, text(x.plan)])),
  );
  const [dirty, setDirty] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const amountOf = (key: string) => {
    const v = values[key]?.trim() ?? '';
    return v === '' ? 0 : parseSom(v);
  };
  const save = async () => {
    setChecked(true);
    const parsed = items.map((x) => ({ categoryId: x.categoryId, amount: amountOf(x.categoryId) }));
    if (parsed.some((x) => x.amount === null || x.amount < 0)) return;
    setBusy(true);
    const res = await callApi(() =>
      mgmtApi.reports.plan.$put({
        json: {
          month: edit.month as YearMonth,
          stamp: edit.stamp,
          rows: parsed.filter((x): x is { categoryId: string; amount: number } => !!x.amount),
        },
      }),
    );
    setBusy(false);
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    toast(t('mar.plan.saved'), { icon: 'check' });
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="wide"
      title={t('mar.plan.form')}
      sub={monthTitle(edit.month)}
      dirty={dirty}
      footer={
        <>
          {edit.previous.length ? (
            <button
              type="button"
              data-plan-copy=""
              className={buttonClass()}
              onClick={() => {
                const was = new Map(edit.previous.map((x) => [x.categoryId, x.amount]));
                setValues(
                  Object.fromEntries(
                    items.map((x) => [x.categoryId, text(was.get(x.categoryId) ?? 0)]),
                  ),
                );
                setDirty(true);
              }}
            >
              {t('mar.plan.copy')}
            </button>
          ) : null}
          <div className="flex-1" />
          <FormFooter
            cancel={t('btn.cancel')}
            label={t('mar.save')}
            busy={busy}
            okAttr="data-plan-save"
            onClose={onClose}
            onOk={save}
          />
        </>
      }
    >
      <FormGrid>
        {items.map((x) => {
          const v = amountOf(x.categoryId);
          return (
            <Field
              key={x.categoryId}
              id={`${id}-${x.categoryId}`}
              label={x.name}
              error={checked && (v === null || v < 0) ? t('mar.plan.bad') : undefined}
            >
              {(c) => (
                <input
                  {...c}
                  data-plan-item={x.categoryId}
                  className={`${inputClass()} tabular-nums`}
                  inputMode="decimal"
                  placeholder="0"
                  value={values[x.categoryId] ?? ''}
                  onChange={(e) => {
                    setValues((prev) => ({ ...prev, [x.categoryId]: e.target.value }));
                    setDirty(true);
                  }}
                />
              )}
            </Field>
          );
        })}
      </FormGrid>
    </Modal>
  );
}
