'use client';

import {
  formatDateRu,
  type PayOutKind,
  type PayWithholdingReason,
  type YearMonth,
} from '@buhuchet/domain';
import { PAY_WITHHOLD_SHARE, PAY_WITHHOLDING_REASONS } from '@buhuchet/domain';
import type { PayListView, PayTaxes, PayWithholdView } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CHECKBOX_CLASS,
  CheckRow,
  FormGrid,
  Icon,
  iconButtonClass,
  inputClass,
  KeyValues,
  linkButtonClass,
  Modal,
  Note,
  useToast,
  type ActionEntry,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { useCopyText } from '../../kb/video/video-copy';
import { useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import {
  payListQuery,
  payOptionsQuery,
  payOutQuery,
  payRequest,
  payTaxesQuery,
  payWithholdQuery,
} from './data';
import { firmFormQuery } from '../money-data';
import { lackText } from '../ops/expense-windows';
import { ExportButton, Head, useMenu } from './doc-windows';
import { DoneFooter, HistoryBox } from './how';
import {
  BlockEmpty,
  Dot,
  Gate,
  inputSom,
  Line,
  monthOptions,
  monthText,
  noErrors,
  parseAmount,
  parseNumber,
  PayForm,
  Row,
  SelectField,
  som,
  StatePill,
  TextField,
  Total,
  usePaySave,
  useRequestKey,
  useValues,
  type WindowProps,
} from './parts';
import { usePayWin } from './wins';

/*
 * Ведомость на выплату, карточка выплаты, налог и взносы, «Удержать лишнее» (доработки 01.01.2027, П9, Л, Т6;
 * прототип v229 mgmt-outs.js). Платформа деньги не переводит: здесь отметка, каждому человеку — своя операция.
 */

/** Действия с ведомостью: в таблице и в окне (прототип `maPlActs`). */
export function useListActions() {
  const t = useT();
  const win = usePayWin();
  const { data: options } = useQuery(payOptionsQuery);
  const { save } = usePaySave();
  return (
    l: { id: string; no: string; version: number; hasOuts: boolean },
    outside: boolean,
    excel?: () => void,
  ): ActionEntry[] => [
    ...(outside
      ? [
          {
            id: 'open',
            label: t('pay.w.open'),
            icon: 'wallet' as const,
            run: () => win.open({ w: 'list', id: l.id }),
          },
        ]
      : []),
    ...(excel && options?.can.export
      ? [
          {
            id: 'excel',
            label: t('pay.w.bank_excel'),
            icon: 'download' as const,
            run: excel,
          },
        ]
      : []),
    {
      id: 'history',
      label: t('pay.w.list_history'),
      icon: 'history',
      run: () => win.open({ w: 'history', entity: 'pay_list', id: l.id, title: l.no }),
    },
    ...(options?.can.run
      ? [
          {
            id: 'delete',
            label: t('pay.w.delete'),
            icon: 'trash' as const,
            danger: true,
            disabled: l.hasOuts,
            reason: t('pay.w.list_has_outs'),
            run: () =>
              win.open({
                w: 'ask',
                title: t('pay.w.list_delete_ask', { name: l.no }),
                text: t('pay.w.list_delete_text'),
                ok: t('pay.w.delete'),
                danger: true,
                run: async () => {
                  const res = await save(
                    'post',
                    `/lists/${l.id}/delete`,
                    { version: l.version },
                    {
                      text: t('pay.w.list_deleted'),
                      icon: 'trash',
                    },
                  );
                  if (res.ok) win.close('list');
                },
              }),
          },
        ]
      : []),
  ];
}

export function ListWindow({ open, onClose, id }: WindowProps & { id: string }) {
  const t = useT();
  const query = useQuery(payListQuery(id));
  if (query.data) return <ListOpen open={open} onClose={onClose} l={query.data} />;
  return (
    <Modal open={open} onClose={onClose} size="wide" title={t('pay.c.list')}>
      <Gate query={query}>{() => null}</Gate>
    </Modal>
  );
}

/** Правка строки, пока она не записана: сумма текстом и галочка. */
type Edits = Readonly<Record<string, { text?: string; off?: boolean }>>;
const SAVE_DELAY_MS = 900;

function ListOpen({ open, onClose, l }: WindowProps & { l: PayListView }) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const win = usePayWin();
  const client = useQueryClient();
  const { data: options } = useQuery(payOptionsQuery);
  const copy = useCopyText();
  const menu = useMenu(t('pay.w.more'));
  const pool = useMenu(t('pay.w.add_person'));
  const actions = useListActions();
  const exporter = useListExport(() => payRequest('get', `/lists/${l.id}/export`));
  const form = usePaySave(['account', 'paidOn', 'percent', ...l.rows.map((r) => r.personId)]);
  const [edits, setEdits] = useState<Edits>({});
  const [percent, setPercent] = useState<string | null>(null);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writing = useRef<Promise<unknown>>(Promise.resolve());

  const run = !!options?.can.run;
  const advance = l.kind === 'adv';
  const wait = l.rows.filter((r) => !r.out);
  const any = l.rows.some((r) => r.out);
  const active = run && (wait.length > 0 || !l.rows.length);
  const fresh = active && !any;
  const offOf = (r: PayListView['rows'][number]) => edits[r.personId]?.off ?? r.off;
  const textOf = (r: PayListView['rows'][number]) => edits[r.personId]?.text ?? inputSom(r.amount);
  const amountOf = (r: PayListView['rows'][number]) =>
    edits[r.personId]?.text === undefined ? r.amount : (parseAmount(textOf(r)) ?? 0);
  const rowsNow = () =>
    l.rows.map((r) => ({ personId: r.personId, amount: amountOf(r), off: offOf(r) }));
  const marked = wait.filter((r) => !offOf(r));
  const toPay = marked.reduce((a, r) => a + amountOf(r), 0);
  const paid = l.rows.reduce((a, r) => a + (r.out?.sum ?? 0), 0);

  /** Правки пишутся друг за другом: версия берётся из последнего ответа. */
  const put = (json: object, reset = false) => {
    writing.current = writing.current.then(async () => {
      const now = await client.fetchQuery(payListQuery(l.id));
      const res = await form.save('put', `/lists/${l.id}`, { version: now.version, ...json });
      if (res.ok && reset) setEdits({});
      if (res.ok) await client.fetchQuery(payListQuery(l.id));
    });
    return writing.current;
  };
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    const pending = timer.current !== null;
    timer.current = null;
    return pending ? put({ rows: rowsNow() }) : writing.current;
  };
  const later = useEffectEvent(() => void flush());
  useEffect(() => {
    if (!Object.keys(edits).length) return;
    timer.current = setTimeout(() => later(), SAVE_DELAY_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [edits]);
  const edit = (personId: string, patch: { text?: string; off?: boolean }) => {
    form.setErrors({});
    setEdits((x) => ({ ...x, [personId]: { ...x[personId], ...patch } }));
  };
  const close = () => {
    if (active) void flush();
    onClose();
  };
  const setRows = (rows: { personId: string; amount: number; off: boolean }[]) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void put({ rows });
  };
  const savePercent = () => {
    if (percent === null) return;
    const n = parseNumber(percent);
    if (
      !noErrors(
        { percent: (n === null || n <= 0 || n > 100) && t('pay.w.percent_range') },
        form.setErrors,
      )
    )
      return;
    setPercent(null);
    void put({ percent: n }, true);
  };

  const pay = async () => {
    if (!marked.length) return toast(t('pay.w.mark_someone'), { bad: true, icon: 'alert' });
    const errors = Object.fromEntries(
      marked.map((r): [string, string | false] => [
        r.personId,
        amountOf(r) <= 0
          ? t('pay.w.need_sum')
          : !advance && amountOf(r) > r.left
            ? t('pay.w.not_more', { sum: som(r.left) })
            : false,
      ]),
    );
    if (!noErrors(errors, form.setErrors)) return;
    await flush();
    const now = await client.fetchQuery(payListQuery(l.id));
    const rows = marked.map((r) => ({ personId: r.personId, amount: amountOf(r) }));
    const account = now.accounts.find((a) => a.key === now.account)?.label ?? '';
    // Остатки счетов видит тот, кто ведёт деньги фирмы; без этого права предупреждения нет.
    const firm = await client.fetchQuery({ ...firmFormQuery, retry: false }).catch(() => null);
    const lack = firm && lackText(t, firm.accounts, now.account, toPay);
    win.open({
      w: 'ask',
      title: t('pay.w.pay_ask', { sum: som(toPay) }),
      text: (
        <>
          {t('pay.w.pay_text', {
            what: t(`pay.out.${now.kind}`),
            month: monthText(now.month),
            n: rows.length,
            account,
            date: formatDateRu(now.paidOn),
          })}
          {lack ? (
            <span data-pay-lack="" className="mt-2 block">
              {lack}
            </span>
          ) : null}
        </>
      ),
      ok: t('pay.w.pay'),
      run: async () => {
        const res = await form.save(
          'post',
          `/lists/${l.id}/pay`,
          { version: now.version, account: now.account, paidOn: now.paidOn, rows, requestKey },
          { text: t('pay.w.paid_toast', { sum: som(toPay) }), icon: 'wallet' },
        );
        if (!res.ok) return;
        setEdits({});
        setRequestKey(crypto.randomUUID());
      },
    });
  };

  const months = [...new Set([...l.months, l.month])].sort().reverse();
  const title = t('pay.w.list_title', { n: l.no });
  return (
    <Modal
      open={open}
      onClose={close}
      size="wide"
      title={title}
      sub={t('pay.w.kind_for', {
        what: t(`pay.out.${l.kind}`),
        month: monthText(l.month),
      })}
      footer={
        <>
          <button
            type="button"
            data-pay-more=""
            className={buttonClass('ghost')}
            onClick={(e) =>
              menu.show(
                e.currentTarget,
                actions(
                  { id: l.id, no: t('pay.list.no', { n: l.no }), version: l.version, hasOuts: any },
                  false,
                  () => void exporter.run(),
                ),
              )
            }
          >
            <Icon name="more" size="sm" />
            {t('pay.w.more')}
          </button>
          {menu.node}
          <div className="flex-1" />
          <ExportButton path={`/lists/${l.id}/export`} label={t('pay.w.bank_excel')} />
          {run && wait.length ? (
            <button
              type="button"
              data-pay-list-pay=""
              className={buttonClass('cta')}
              disabled={!toPay}
              onClick={() => void pay()}
            >
              {advance
                ? t('pay.w.pay_adv', { sum: som(toPay) })
                : t('pay.w.pay_salary', { sum: som(toPay) })}
            </button>
          ) : (
            <button type="button" data-pay-done="" className={buttonClass('cta')} onClick={close}>
              {t('pay.w.done')}
            </button>
          )}
        </>
      }
    >
      <div data-pay-list={l.status} className="flex flex-col gap-3">
        <Box>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
            <SelectField
              id={id}
              name="kind"
              label={t('pay.w.what_pay')}
              value={l.kind}
              disabled={!fresh || form.busy}
              options={[
                ['pay', t('pay.out.pay')],
                ['adv', t('pay.out.adv')],
              ]}
              onChange={(kind) => void put({ kind: kind as PayOutKind }, true)}
            />
            <SelectField
              id={id}
              name="month"
              label={t('pay.c.month')}
              value={l.month}
              disabled={!fresh || form.busy}
              options={monthOptions(months)}
              onChange={(month) => void put({ month }, true)}
            />
            <SelectField
              id={id}
              name="account"
              label={t('pay.w.from_account')}
              value={l.account}
              disabled={!active}
              error={form.errors.account}
              options={l.accounts.map((a) => [a.key, a.label])}
              onChange={(account) => void put({ account })}
            />
            <TextField
              key={l.paidOn}
              id={id}
              name="paidOn"
              type="date"
              label={t('pay.c.date')}
              value={l.paidOn}
              max={options?.today}
              disabled={!active}
              error={form.errors.paidOn}
              onChange={(paidOn) => {
                if (paidOn) void put({ paidOn });
              }}
            />
            {advance ? (
              <div onBlur={savePercent}>
                <TextField
                  id={id}
                  name="percent"
                  numeric
                  label={t('pay.w.salary_share')}
                  value={percent ?? String(l.percent ?? '')}
                  disabled={!active}
                  error={form.errors.percent}
                  onChange={setPercent}
                />
              </div>
            ) : null}
          </div>
          <Head
            items={[
              [
                t('pay.c.state'),
                <StatePill key="s" code={l.status} text={t(`pay.stage.${l.status}`)} />,
              ],
              [t('pay.w.people'), l.rows.length],
              [t('pay.w.all'), som(toPay + paid)],
              [
                t('pay.c.given'),
                <b key="p" className="text-ok tabular-nums">
                  {som(paid)}
                </b>,
              ],
            ]}
          />
          {l.account === 'cash' && options?.legalEntity ? (
            <Note tone="warn">{t('pay.w.cash_note')}</Note>
          ) : null}
        </Box>
        <Box
          title={t('pay.w.whom')}
          actions={
            active && l.pool.length ? (
              <button
                type="button"
                data-pay-list-add=""
                className={buttonClass('default', 'sm')}
                onClick={(e) =>
                  pool.show(
                    e.currentTarget,
                    l.pool.map((p) => ({
                      id: p.personId,
                      label: p.name,
                      icon: 'user',
                      run: () =>
                        setRows([
                          ...rowsNow(),
                          { personId: p.personId, amount: p.amount, off: false },
                        ]),
                    })),
                  )
                }
              >
                <Icon name="plus" size="sm" />
                {t('pay.c.who')}
              </button>
            ) : undefined
          }
        >
          {pool.node}
          {l.rows.length ? (
            l.rows.map((r) => (
              <Row
                key={r.personId}
                name={r.personId}
                title={r.name}
                hint={
                  r.out
                    ? t('pay.w.paid_on', {
                        date: formatDateRu(r.out.date),
                        account: r.out.account,
                      })
                    : [
                        advance
                          ? r.salary !== null
                            ? t('pay.term.salary', { amount: som(r.salary) })
                            : t('pay.w.no_salary')
                          : t('pay.w.left_hint', { sum: som(r.left) }),
                        r.requisites || t('pay.w.no_rq'),
                      ].join(' · ')
                }
                lead={
                  r.out ? (
                    <Dot icon="check" on />
                  ) : (
                    <input
                      type="checkbox"
                      className={CHECKBOX_CLASS}
                      checked={!offOf(r)}
                      disabled={!run}
                      aria-label={r.name}
                      onChange={(e) => edit(r.personId, { off: !e.target.checked })}
                    />
                  )
                }
                onOpen={r.out ? () => win.open({ w: 'out', id: r.out!.id }) : undefined}
              >
                {r.out ? (
                  <b className="whitespace-nowrap tabular-nums">{som(r.out.sum)}</b>
                ) : (
                  <>
                    {r.requisites ? (
                      <button
                        type="button"
                        className={iconButtonClass('sm')}
                        title={t('pay.w.copy_rq')}
                        aria-label={t('pay.w.copy_rq')}
                        onClick={() => void copy.copy(r.requisites, t('pay.w.rq_copied'))}
                      >
                        <Icon name="copy" size="sm" />
                      </button>
                    ) : null}
                    <div className="w-[140px] flex-none max-md:w-[112px]">
                      <input
                        inputMode="decimal"
                        data-pay-amount={r.personId}
                        className={`${inputClass()} text-right tabular-nums`}
                        value={textOf(r)}
                        disabled={!run}
                        aria-label={t('pay.w.sum_of', { name: r.name })}
                        aria-invalid={!!form.errors[r.personId]}
                        onChange={(e) => edit(r.personId, { text: e.target.value })}
                      />
                      {form.errors[r.personId] ? (
                        <div role="alert" className="pt-0.5 text-[12px] text-danger">
                          {form.errors[r.personId]}
                        </div>
                      ) : null}
                    </div>
                    {run ? (
                      <button
                        type="button"
                        data-pay-list-drop={r.personId}
                        className={iconButtonClass('sm')}
                        title={t('pay.w.drop')}
                        aria-label={t('pay.w.drop_of', { name: r.name })}
                        onClick={() => setRows(rowsNow().filter((x) => x.personId !== r.personId))}
                      >
                        <Icon name="x" size="sm" />
                      </button>
                    ) : null}
                  </>
                )}
              </Row>
            ))
          ) : (
            <BlockEmpty icon="users">
              {advance ? t('pay.w.adv_empty') : t('pay.w.pay_empty')}
            </BlockEmpty>
          )}
          {run && wait.length ? (
            <div className="pt-2 text-[12px] text-muted">{t('pay.w.list_hint')}</div>
          ) : null}
        </Box>
        {copy.node}
      </div>
    </Modal>
  );
}

/** Карточка одной выплаты: «Отменить выплату» — только у этого человека. */
export function OutWindow({ open, onClose, id }: WindowProps & { id: string }) {
  const t = useT();
  const win = usePayWin();
  const query = useQuery(payOutQuery(id));
  const { data: options } = useQuery(payOptionsQuery);
  const o = query.data;
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={o ? `${t(`pay.out.${o.kind}`)}: ${o.name}` : t('pay.w.payout')}
      sub={o ? t('pay.w.for_month', { month: monthText(o.month) }) : undefined}
      footer={
        <DoneFooter onClose={onClose}>
          {o && options?.can.run ? (
            <button
              type="button"
              data-pay-out-cancel=""
              className={buttonClass('danger')}
              disabled={o.shut}
              title={o.shut ? t('pay.w.shut') : undefined}
              onClick={() =>
                win.open({
                  w: 'reason',
                  title: t('pay.w.out_cancel_ask'),
                  sub: `${t(`pay.out.${o.kind}`)}, ${o.name}, ${som(o.sum)}`,
                  ok: t('pay.w.out_cancel'),
                  path: `/outs/${o.id}/cancel`,
                  done: t('pay.w.out_cancelled'),
                  close: 'out',
                })
              }
            >
              {t('pay.w.out_cancel')}
            </button>
          ) : null}
        </DoneFooter>
      }
    >
      <Gate query={query}>
        {(x) => (
          <>
            <Box>
              <KeyValues
                items={[
                  { id: 'sum', label: t('pay.c.sum'), value: <b>{som(x.sum)}</b> },
                  { id: 'date', label: t('pay.c.date'), value: formatDateRu(x.date) },
                  { id: 'account', label: t('pay.c.account'), value: x.account },
                  ...(x.list
                    ? [
                        {
                          id: 'list',
                          label: t('pay.c.list'),
                          value: (
                            <button
                              type="button"
                              className={linkButtonClass()}
                              onClick={() => win.open({ w: 'list', id: x.list!.id })}
                            >
                              {`№ ${x.list.no}`}
                            </button>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </Box>
            {x.list ? <HistoryBox entity="pay_list" id={x.list.id} /> : null}
          </>
        )}
      </Gate>
    </Modal>
  );
}

/* ── Налог и взносы ── */

type TaxItem = PayTaxes['items'][number];
const useTaxTitle = () => {
  const t = useT();
  return (x: Pick<TaxItem, 'kind' | 'month'>) =>
    t(x.kind === 'soc' ? 'pay.w.tax_soc_of' : 'pay.w.tax_tax_of', {
      month: monthText(x.month),
    });
};

/** «Что уплатили?» — налог и взносы, которые ещё не уплачены. */
export function TaxPickWindow({ open, onClose }: WindowProps) {
  const t = useT();
  const win = usePayWin();
  const title = useTaxTitle();
  const query = useQuery(payTaxesQuery);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('pay.w.tax_pick')}
      sub={t('pay.w.tax_pick_sub')}
    >
      <Gate query={query}>
        {({ items }) => {
          const wait = items.filter((x) => x.left > 0);
          return wait.length ? (
            <div>
              {wait.map((x) => (
                <Row
                  key={`${x.kind}${x.month}`}
                  name={`${x.kind}-${x.month}`}
                  title={title(x)}
                  hint={t('pay.w.until', { date: formatDateRu(x.due) })}
                  onOpen={() => {
                    onClose();
                    win.open({ w: 'tax', item: x });
                  }}
                >
                  <b className="whitespace-nowrap tabular-nums">{som(x.left)}</b>
                </Row>
              ))}
            </div>
          ) : (
            <BlockEmpty icon="check">{t('pay.w.tax_all')}</BlockEmpty>
          );
        }}
      </Gate>
    </Modal>
  );
}

export function TaxPayWindow({ open, onClose, item }: WindowProps & { item: TaxItem }) {
  const t = useT();
  const id = useId();
  const title = useTaxTitle();
  const requestKey = useRequestKey();
  const taxes = useQuery(payTaxesQuery);
  const { data: options } = useQuery(payOptionsQuery);
  const form = usePaySave(['amount', 'paidOn', 'account']);
  const { v, put, dirty } = useValues(
    { amount: inputSom(item.left), paidOn: '', account: '' },
    form.setErrors,
  );
  const accounts = taxes.data?.accounts ?? [];
  const paidOn = v.paidOn || (options?.today ?? '');
  const account = v.account || (accounts[0]?.key ?? '');
  const ok = async () => {
    const amount = parseAmount(v.amount);
    if (
      !noErrors(
        {
          amount:
            amount === null
              ? t('pay.w.need_sum')
              : amount > item.left && t('pay.w.over_left', { sum: som(item.left) }),
          paidOn: !paidOn && t('pay.w.need_date'),
        },
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'post',
      '/taxes',
      { month: item.month, kind: item.kind, amount, paidOn, account, requestKey },
      { text: t('pay.w.tax_saved') },
    );
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      size="narrow"
      title={t('pay.w.tax_paid')}
      sub={title(item)}
      ok={t('pay.w.tax_ok')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        <TextField
          id={id}
          name="amount"
          numeric
          required
          label={t('pay.w.sum_som')}
          hint={t('pay.w.tax_left', { sum: som(item.left) })}
          value={v.amount}
          error={form.errors.amount}
          onChange={(amount) => put({ amount })}
        />
        <TextField
          id={id}
          name="paidOn"
          type="date"
          required
          label={t('pay.c.date')}
          max={options?.today}
          value={paidOn}
          error={form.errors.paidOn}
          onChange={(x) => put({ paidOn: x })}
        />
        <SelectField
          id={id}
          name="account"
          full
          required
          label={t('pay.c.account')}
          value={account}
          options={accounts.map((a) => [a.key, a.label])}
          error={form.errors.account}
          onChange={(x) => put({ account: x })}
        />
      </FormGrid>
      <Note>{t('pay.w.tax_note')}</Note>
    </PayForm>
  );
}

/* ── «Удержать лишнее» ── */

export function OverWindow({
  open,
  onClose,
  personId,
  month,
}: WindowProps & { personId: string; month: YearMonth }) {
  const t = useT();
  const query = useQuery(payWithholdQuery(personId, month));
  const x = query.data;
  if (x?.months.length && x.over > 0) return <OverForm open={open} onClose={onClose} x={x} />;
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('pay.w.over')}
      sub={x?.name}
      footer={<DoneFooter onClose={onClose} label={t('pay.w.clear')} />}
    >
      <Gate query={query}>
        {(w) => (
          <div className="flex flex-col gap-3">
            <OverTop x={w} />
            {w.over > 0 ? <Note>{t('pay.w.over_later')}</Note> : null}
          </div>
        )}
      </Gate>
    </Modal>
  );
}

function OverTop({ x }: { x: PayWithholdView }) {
  const t = useT();
  return (
    <>
      <Total strong label={t('pay.w.over_for', { month: monthText(x.from) })} value={som(x.over)} />
      {x.done.length ? (
        <Box title={t('pay.w.already_held')}>
          {x.done.map((d) => (
            <Line
              key={d.id}
              title={t('pay.w.from_salary', { month: monthText(d.month) })}
              hint={t(`pay.w.why.${d.reason}`)}
              sum={som(d.sum)}
            />
          ))}
        </Box>
      ) : null}
    </>
  );
}

function OverForm({ open, onClose, x }: WindowProps & { x: PayWithholdView }) {
  const t = useT();
  const id = useId();
  const requestKey = useRequestKey();
  const form = usePaySave(['reason', 'month', 'amount', 'paidOn', 'agreed']);
  const maxOf = (m: YearMonth) => Math.min(x.over, x.months.find((y) => y.month === m)?.max ?? 0);
  const first = x.months[0]!.month;
  const { v, put, dirty } = useValues(
    {
      reason: '' as PayWithholdingReason | '',
      month: first,
      amount: inputSom(maxOf(first)),
      paidOn: x.lastPaidOn as string,
      agreed: false,
    },
    form.setErrors,
  );
  const mistake = v.reason === 'error';
  const max = maxOf(v.month);
  const ok = async () => {
    const amount = parseAmount(v.amount);
    if (
      !noErrors(
        {
          reason: !v.reason && t('pay.w.need_why'),
          amount:
            amount === null
              ? t('pay.w.need_sum')
              : amount > max && t('pay.w.not_more', { sum: som(max) }),
          paidOn: mistake && !v.paidOn && t('pay.w.need_date'),
          agreed: mistake && !v.agreed && t('pay.w.need_agree'),
        },
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'post',
      '/withholdings',
      {
        personId: x.personId,
        overpaidMonth: x.from,
        month: v.month,
        reason: v.reason,
        amount,
        paidOn: mistake ? v.paidOn : null,
        agreed: mistake && v.agreed,
        requestKey,
      },
      { text: t('pay.w.held_saved') },
    );
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      title={t('pay.w.hold_title')}
      sub={x.name}
      ok={t('pay.w.hold')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <OverTop x={x} />
      <FormGrid>
        <SelectField
          id={id}
          name="reason"
          required
          label={t('pay.w.hold_why')}
          hint={t('pay.w.hold_why_hint')}
          value={v.reason}
          options={[
            ['', t('pay.w.choose')],
            ...PAY_WITHHOLDING_REASONS.map((k) => [k, t(`pay.w.why.${k}`)] as const),
          ]}
          error={form.errors.reason}
          onChange={(r) => put({ reason: r as PayWithholdingReason | '' })}
        />
        <SelectField
          id={id}
          name="month"
          required
          label={t('pay.w.from_salary_of')}
          value={v.month}
          options={monthOptions(x.months.map((m) => m.month))}
          error={form.errors.month}
          onChange={(m) => put({ month: m, amount: inputSom(maxOf(m)) })}
        />
        <TextField
          id={id}
          name="amount"
          numeric
          required
          label={t('pay.w.sum_som')}
          value={v.amount}
          error={form.errors.amount}
          onChange={(amount) => put({ amount })}
        />
        {mistake ? (
          <TextField
            id={id}
            name="paidOn"
            type="date"
            required
            label={t('pay.w.over_when')}
            hint={t('pay.w.over_when_hint')}
            value={v.paidOn}
            error={form.errors.paidOn}
            onChange={(paidOn) => put({ paidOn })}
          />
        ) : null}
      </FormGrid>
      {mistake ? (
        <div>
          <CheckRow
            kind="check"
            data-pay-agree=""
            checked={v.agreed}
            onChange={(agreed) => put({ agreed })}
            label={t('pay.w.agree')}
          />
          {form.errors.agreed ? (
            <div role="alert" className="text-[12.5px] text-danger">
              {form.errors.agreed}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="text-[12px] text-muted">
        {t('pay.w.hold_hint', { sum: som(max), percent: PAY_WITHHOLD_SHARE * 100 })}
      </div>
    </PayForm>
  );
}
