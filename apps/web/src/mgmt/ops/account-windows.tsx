'use client';

import {
  addMonths,
  bishkekDate,
  firmReconcileDiff,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  lastDayOf,
  monthLabel,
  monthOf,
  parseSom,
  type IsoDate,
} from '@buhuchet/domain';
import { FirmReconcileSaved, type FirmAccountCard, type FirmOp } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  Fold,
  FormGrid,
  Hint,
  MiniTable,
  Modal,
  Note,
  useToast,
} from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../l10n/provider';
import { useRequestKey } from '../../money/request-key';
import {
  assignAccount,
  firmAccountQuery,
  firmFormQuery,
  firmNoAccountQuery,
  firmReconcileQuery,
  reconcile,
  useMgmtRefresh,
} from '../money-data';
import {
  FirmFormModal,
  OpLine,
  SelectField,
  TextField,
  TotalLine,
  useFirmFail,
  WindowState,
  type FieldErrors,
} from './parts';
import type { MoneyWindows } from './windows';

/* Окно счёта, «Сверить» и «Куда поступили деньги» (прототип v229 maAccDlg, maRecDlg, maNoAccDlg, maAccSetDlg). */

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function AccountDialog({
  accountKey,
  open,
  onClose,
  windows,
}: {
  accountKey: string;
  open: boolean;
  onClose: () => void;
  windows: MoneyWindows;
}) {
  const t = useT();
  const query = useQuery(firmAccountQuery(accountKey));
  const a = query.data;
  const check = !a?.lastCheck
    ? t('ma.card.never')
    : a.lastCheck.diff
      ? t('ma.card.checked_diff', {
          date: formatDateRu(a.lastCheck.date),
          amount: formatSomWithUnit(a.lastCheck.diff),
        })
      : t('ma.card.checked', { date: formatDateRu(a.lastCheck.date) });
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      title={a?.name ?? t('ma.f.account')}
      sub={a ? t('ma.card.sub', { sub: a.sub, amount: formatSomWithUnit(a.balance) }) : undefined}
      footer={
        <>
          {a?.canEdit ? (
            <button
              type="button"
              data-ma-rec=""
              className={buttonClass()}
              onClick={() => windows.reconcile(a)}
            >
              {t(a.kind === 'acc' ? 'ma.card.check_bank' : 'ma.card.check')}
            </button>
          ) : null}
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('ma.done')}
          </button>
        </>
      }
    >
      {!a ? (
        <WindowState error={query.error} />
      ) : (
        <div data-ma-account={accountKey} className="flex min-w-0 flex-col gap-3.5">
          <Box>
            <MiniTable
              label={t('ma.card.month')}
              empty={t('ma.load_error')}
              phoneCards={false}
              columns={[
                { key: 'month', label: t('ma.card.month') },
                { key: 'start', label: t('ma.card.start'), numeric: true },
                { key: 'in', label: t('ma.card.in'), numeric: true },
                { key: 'out', label: t('ma.card.out'), numeric: true },
                { key: 'end', label: t('ma.card.end'), numeric: true },
              ]}
              rows={a.months.map((m) => ({
                key: m.month,
                cells: {
                  month: cap(monthLabel(m.month)),
                  start: formatSom(m.start),
                  in: <span className="text-ok">{formatSom(m.in)}</span>,
                  out: <span className="text-danger">{formatSom(m.out)}</span>,
                  end: <b>{formatSom(m.end)}</b>,
                },
              }))}
            />
            <Hint>
              {t('ma.card.own')} {check}
            </Hint>
          </Box>
          <Box title={t('ma.op.title')}>
            {a.ops.length ? (
              <div>
                {a.ops.map((op) => (
                  <OpLine key={op.id} op={op} onOpen={() => windows.openOp(op)} />
                ))}
              </div>
            ) : (
              <span className="text-faint">{t('ma.op.empty')}</span>
            )}
            {a.opsTotal > a.ops.length ? (
              <Hint>{t('ma.card.last', { n: a.ops.length, total: a.opsTotal })}</Hint>
            ) : null}
          </Box>
        </div>
      )}
    </Modal>
  );
}

/** Дата сверки «по умолчанию»: конец прошлого месяца, пока он не сверен, иначе — сегодня. */
function reconcileDate(today: IsoDate, last: IsoDate | null, startsOn: IsoDate | undefined) {
  const end = lastDayOf(addMonths(monthOf(today), -1));
  return (!last || last < end) && (!startsOn || end >= startsOn) ? end : today;
}

export function ReconcileDialog({
  account,
  open,
  onClose,
  windows,
}: {
  account: FirmAccountCard;
  open: boolean;
  onClose: () => void;
  windows: MoneyWindows;
}) {
  const t = useT();
  const toast = useToast();
  const refresh = useMgmtRefresh();
  const requestKey = useRequestKey(open);
  const id = useId();
  const today = bishkekDate(new Date());
  const startMonth = account.months.at(-1)?.month;
  const [date, setDate] = useState<string>(() =>
    reconcileDate(today, account.lastCheck?.date ?? null, startMonth && `${startMonth}-01`),
  );
  const [bank, setBank] = useState('');
  const [errors, setErrors] = useState<FieldErrors<'date' | 'bank'>>({});
  const [busy, setBusy] = useState(false);
  const info = useQuery({
    ...firmReconcileQuery(account.key, date),
    enabled: !!date && date <= today,
    placeholderData: keepPreviousData,
  });
  const fail = useFirmFail(
    {
      firm_future: 'date',
      firm_before_start: 'date',
      month_closed: 'date',
      mgmt_month_closed: 'date',
    } as const,
    setErrors,
  );
  const d = info.data;
  const n = bank.trim() ? parseSom(bank) : null;
  const diff = d && n !== null ? firmReconcileDiff(n, d.book, d.clients) : null;

  const save = async () => {
    const found: FieldErrors<'date' | 'bank'> = {};
    if (!date) found.date = t('ma.f.date_bad');
    else if (date > today) found.date = t('err.firm_future');
    if (n === null) found.bank = t('ma.rec.sum_bad');
    setErrors(found);
    if (Object.keys(found).length || n === null) return;
    setBusy(true);
    const res = await reconcile(account.key, { date: date as IsoDate, bank: n, requestKey });
    setBusy(false);
    if (!res.ok) return fail(res.error);
    const saved = FirmReconcileSaved.parse(res.data);
    refresh();
    onClose();
    toast(
      saved.diff
        ? t('ma.rec.done_diff', { amount: formatSomWithUnit(saved.diff) })
        : t('ma.rec.done'),
      { icon: saved.diff ? 'alert' : 'check' },
    );
  };

  return (
    <FirmFormModal
      title={t('ma.rec.title', { name: account.name })}
      sub={
        d?.last
          ? t('ma.rec.last', { date: formatDateRu(d.last) })
          : d
            ? t('ma.rec.first')
            : undefined
      }
      open={open}
      onClose={onClose}
      ok={t('ma.rec.ok')}
      busy={busy}
      onOk={save}
    >
      <FormGrid>
        <TextField
          id={id}
          name="date"
          type="date"
          max={today}
          label={t('ma.rec.date')}
          value={date}
          required
          error={errors.date}
          onChange={(v) => {
            setDate(v);
            setErrors((e) => ({ ...e, date: undefined }));
          }}
        />
        <TextField
          id={id}
          name="bank"
          money
          label={t(account.kind === 'acc' ? 'ma.rec.bank' : 'ma.rec.real')}
          value={bank}
          required
          error={errors.bank}
          onChange={(v) => {
            setBank(v);
            setErrors((e) => ({ ...e, bank: undefined }));
          }}
        />
      </FormGrid>
      {info.error ? <WindowState error={info.error} /> : null}
      {d ? (
        <Box>
          <TotalLine label={t('ma.rec.book')} value={formatSomWithUnit(d.book)} />
          {d.clients ? (
            <TotalLine label={t('ma.rec.clients')} value={formatSomWithUnit(d.clients)} />
          ) : null}
          <TotalLine label={t('ma.rec.must')} value={formatSomWithUnit(d.book + d.clients)} />
          {diff !== null ? (
            <TotalLine
              label={t('ma.rec.diff')}
              value={diff ? formatSomWithUnit(diff) : t('ma.rec.match')}
              tone={diff ? 'bad' : 'ok'}
            />
          ) : null}
        </Box>
      ) : null}
      {diff ? <Hint>{t('ma.rec.hint')}</Hint> : null}
      {d ? (
        <Fold box title={t('ma.rec.ops')}>
          {d.ops.length ? (
            d.ops.map((op) => <OpLine key={op.id} op={op} onOpen={() => windows.openOp(op)} />)
          ) : (
            <span className="text-faint">{t('ma.op.empty')}</span>
          )}
        </Fold>
      ) : null}
    </FirmFormModal>
  );
}

/** «Указать счета»: оплаты услуг и проектов, у которых не записано, куда поступили деньги. */
export function NoAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const refresh = useMgmtRefresh();
  const id = useId();
  const form = useQuery({ ...firmFormQuery, enabled: open });
  const list = useQuery({ ...firmNoAccountQuery, enabled: open });
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [acc, setAcc] = useState('');
  const [errors, setErrors] = useState<FieldErrors<'acc'>>({});
  const [busy, setBusy] = useState(false);
  const fail = useFirmFail({ firm_account_invalid: 'acc' } as const, setErrors);
  const items = list.data?.items ?? [];
  const save = async () => {
    if (!acc) return setErrors({ acc: t('ma.f.pick_account') });
    const chosen = items.filter((x) => !off.has(x.id));
    if (!chosen.length) return void toast(t('ma.to.none'), { bad: true });
    setBusy(true);
    const res = await assignAccount({
      account: acc,
      items: chosen.map(({ kind, id: item }) => ({ kind, id: item })),
    });
    setBusy(false);
    if (!res.ok) return fail(res.error);
    refresh();
    onClose();
    toast(t('ma.to.done', { n: chosen.length }), { icon: 'wallet' });
  };
  return (
    <FirmFormModal
      title={t('ma.to.title')}
      sub={t('ma.to.sub')}
      open={open}
      onClose={onClose}
      ok={t('ma.to.ok')}
      busy={busy || !form.data || !list.data}
      onOk={save}
    >
      {!form.data || !list.data ? (
        <WindowState error={form.error ?? list.error} />
      ) : (
        <>
          <FormGrid>
            <SelectField
              id={id}
              name="acc"
              label={t('ma.f.account')}
              value={acc}
              required
              full
              options={[
                ['', t('ma.f.pick_account')],
                ...form.data.accounts.map((a) => [a.key, a.name] as const),
              ]}
              error={errors.acc}
              onChange={(v) => {
                setAcc(v);
                setErrors({});
              }}
            />
          </FormGrid>
          <div>
            {items.map((x) => (
              <div key={x.id} className="flex items-center gap-2.5 border-b border-line py-1.5">
                <div className="min-w-0 grow">
                  <CheckRow
                    kind="check"
                    plain
                    data-ma-item={x.id}
                    checked={!off.has(x.id)}
                    onChange={(on) =>
                      setOff((s) => {
                        const next = new Set(s);
                        if (on) next.delete(x.id);
                        else next.add(x.id);
                        return next;
                      })
                    }
                    label={x.title}
                  >
                    <span className="text-[12px] text-muted">{formatDateRu(x.date)}</span>
                  </CheckRow>
                </div>
                <b className="flex-none tabular-nums">{formatSomWithUnit(x.sum)}</b>
              </div>
            ))}
            {items.length ? null : <Note tone="ok">{t('ma.list.empty')}</Note>}
          </div>
        </>
      )}
    </FirmFormModal>
  );
}

/** «Куда поступили деньги» у одной оплаты услуги или проекта. */
export function SetAccountDialog({
  op,
  open,
  onClose,
}: {
  op: FirmOp;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const refresh = useMgmtRefresh();
  const id = useId();
  const form = useQuery({ ...firmFormQuery, enabled: open });
  const [acc, setAcc] = useState(op.accountKey);
  const [errors, setErrors] = useState<FieldErrors<'acc'>>({});
  const [busy, setBusy] = useState(false);
  const fail = useFirmFail(
    {
      firm_account_invalid: 'acc',
      month_closed: 'acc',
      mgmt_month_closed: 'acc',
      firm_before_start: 'acc',
    } as const,
    setErrors,
  );
  const save = async () => {
    if (!acc) return setErrors({ acc: t('ma.f.pick_account') });
    if ((op.target.kind !== 'svc' && op.target.kind !== 'proj') || !op.target.id) return;
    setBusy(true);
    const res = await assignAccount({
      account: acc,
      items: [{ kind: op.target.kind, id: op.target.id }],
    });
    setBusy(false);
    if (!res.ok) return fail(res.error);
    refresh();
    onClose();
    toast(t('ma.to.done', { n: 1 }), { icon: 'wallet' });
  };
  return (
    <FirmFormModal
      title={t('ma.to.title')}
      sub={`${op.title} · ${formatSomWithUnit(op.sum)} · ${formatDateRu(op.date)}`}
      size="narrow"
      open={open}
      onClose={onClose}
      ok={t('ma.to.ok')}
      busy={busy || !form.data}
      onOk={save}
    >
      {!form.data ? (
        <WindowState error={form.error} />
      ) : (
        <FormGrid>
          <SelectField
            id={id}
            name="acc"
            label={t('ma.f.account')}
            value={acc}
            required
            full
            options={[
              ['', t('ma.f.pick_account')],
              ...form.data.accounts.map((a) => [a.key, a.name] as const),
            ]}
            error={errors.acc}
            onChange={(v) => {
              setAcc(v);
              setErrors({});
            }}
          />
        </FormGrid>
      )}
    </FirmFormModal>
  );
}
