'use client';

import {
  bishkekDate,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  parseSom,
} from '@buhuchet/domain';
import {
  FeePaymentSaved,
  FeeRefundForm,
  isRecordChanged,
  ServiceSaved,
  type FeePaymentEditForm,
  type FeePaymentWindow,
} from '@buhuchet/shared';
import {
  Field,
  FormFooter,
  FormGrid,
  inputClass,
  Modal,
  Note,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { AttachFilesInput } from '../files/gdrive';
import { joinFailures, linkPicked, LinkPickRow, type PickedLink } from '../files/link-pick-row';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { ApiErrorLike } from '../l10n/translate';
import { useRequestKey } from '../money/request-key';
import { pickedMoneyFilesProblem, uploadMoneyFiles } from '../money/tax-data';
import { useShell } from '../shell/context';
import { reasonNeeded, type ChangedPart } from './edit-reason';
import { useFinanceRefresh } from './finance-data';
import { editFeePayment, feePaymentEditFormQuery } from './journal-data';

/*
 * «Вернуть аванс» за обслуживание и «Возврат по услуге» (версия 223, П8; прототип modules/fee-refund.js,
 * `refundDlg` — одно окно на оба случая): сумма, дата, счёт, причина и расходный чек. Остаток счёта,
 * закрытый месяц и предел суммы ещё раз проверяет сервер.
 */

const REASON_MAX = 300;
const todayBishkek = () => bishkekDate(new Date());

type Errors = Partial<Record<'amount' | 'date' | 'from' | 'reason' | 'files', string>>;
const FIELDS: ReadonlySet<string> = new Set(['amount', 'date', 'from', 'reason', 'files']);

/** Отказ сервера — под своим полем, остальное — уведомлением. */
function useFail(setErrors: (e: Errors) => void) {
  const toast = useToast();
  const errorText = useErrorText();
  return (error: ApiErrorLike & { details?: unknown }) => {
    const field = (error.details as { field?: string } | undefined)?.field ?? '';
    // Счёт возврата у правки называется `to`, как у самой оплаты.
    const own = field === 'to' ? 'from' : field === 'note' ? 'reason' : field;
    if (FIELDS.has(own)) setErrors({ [own]: errorText(error) });
    else toast(errorText(error), { bad: true });
  };
}

const feeRefundFormQuery = (contractorId: string) => ({
  queryKey: ['fees', 'refund-form', contractorId],
  queryFn: async () => {
    const res = await api.api.contractors[':id']['fee-refund-form'].$get({
      param: { id: contractorId },
    });
    if (!res.ok) throw await apiFailure(res);
    return FeeRefundForm.parse(await res.json());
  },
  staleTime: 0,
});

interface RefundInput {
  amount: number;
  date: string;
  from: string;
  reason: string;
  files: number;
  requestKey: string;
}

type RefundResult =
  { ok: true; id: string } | { ok: false; error: ApiErrorLike & { details?: unknown } };

function RefundModal({
  attr,
  title,
  sub,
  max,
  hint,
  over,
  accounts,
  account,
  contractorId,
  source,
  save,
  open,
  onClose,
}: {
  attr: string;
  title: string;
  sub: string;
  max: number;
  hint: string;
  /** Текст отказа, когда сумма больше `max`. */
  over: string;
  accounts: readonly { key: string; label: string }[];
  account: string;
  contractorId: string;
  source: 'fee_payment' | 'one_off_service_payment';
  save: (input: RefundInput) => Promise<RefundResult>;
  open: boolean;
  onClose: () => void;
}) {
  const requestKey = useRequestKey(open);
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFinanceRefresh();
  const { access } = useShell();
  const id = useId();
  const canUpload = access.feature('files') && access.can('filesUpload');
  const [amount, setAmount] = useState(formatSom(max, 'auto'));
  const [date, setDate] = useState<string>(todayBishkek);
  const [from, setFrom] = useState(account);
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<File[]>([]);
  const [links, setLinks] = useState<PickedLink[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const fail = useFail(setErrors);
  const clear = (key: keyof Errors) => setErrors((x) => ({ ...x, [key]: undefined }));

  const submit = async () => {
    const n = parseSom(amount);
    const bad: Errors = {};
    if (n === null || n <= 0) bad.amount = t('err.fee_amount_required');
    else if (n > max) bad.amount = over;
    if (!date) bad.date = t('fin.edit.date_required');
    else if (date > todayBishkek()) bad.date = t('fin.edit.date_future');
    if (!reason.trim()) bad.reason = t('err.op_reason_required');
    const files = pickedMoneyFilesProblem(t, errorText, picked);
    if (files) bad.files = files;
    setErrors(bad);
    if (Object.keys(bad).length || n === null) return;
    setBusy(true);
    const res = await save({
      amount: n,
      date,
      from,
      reason: reason.trim(),
      files: picked.length + links.length,
      requestKey,
    });
    if (!res.ok) {
      setBusy(false);
      return fail(res.error);
    }
    const target = { kind: source, id: res.id };
    const failedUpload = joinFailures(
      picked.length ? await uploadMoneyFiles(t, errorText, target, picked) : null,
      await linkPicked(t, errorText, target, links),
    );
    setBusy(false);
    refresh();
    onClose();
    if (failedUpload) toast(failedUpload, { bad: true });
    toast(t('fin.back.done'), { icon: 'refresh' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={reason !== '' || picked.length > 0 || links.length > 0}
      title={title}
      sub={sub}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-refund-ok"
          label={t('fin.back.ok')}
          icon="refresh"
          busy={busy}
          onClose={onClose}
          onOk={submit}
        />
      }
    >
      <div data-refund-dialog={attr}>
        <FormGrid>
          <Field
            id={`${id}-amount`}
            label={t('fin.back.amount')}
            required
            hint={hint}
            error={errors.amount}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                data-refund-amount=""
                className={`${inputClass()} tabular-nums`}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  clear('amount');
                }}
              />
            )}
          </Field>
          <Field id={`${id}-date`} label={t('fin.back.date')} required error={errors.date}>
            {(control) => (
              <input
                {...control}
                type="date"
                data-refund-date=""
                max={todayBishkek()}
                className={inputClass()}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  clear('date');
                }}
              />
            )}
          </Field>
          <Field id={`${id}-from`} label={t('fin.back.from')} full error={errors.from}>
            {(control) => (
              <select
                {...control}
                data-refund-from=""
                className={`${inputClass()} cursor-pointer`}
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  clear('from');
                }}
              >
                {accounts.map((a) => (
                  <option key={a.key} value={a.key}>
                    {a.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            id={`${id}-reason`}
            label={t('fin.back.reason')}
            required
            full
            error={errors.reason}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                data-refund-reason=""
                maxLength={REASON_MAX}
                placeholder={t('fin.back.reason_ph')}
                className={inputClass()}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  clear('reason');
                }}
              />
            )}
          </Field>
          {canUpload ? (
            <Field id={`${id}-files`} label={t('fin.back.files')} full error={errors.files}>
              {(control) => (
                <div>
                  <LinkPickRow contractorId={contractorId} picked={links} onChange={setLinks} />
                  <AttachFilesInput
                    what={sub}
                    attr="data-refund-files"
                    control={control}
                    onPick={(files) => {
                      setPicked(files);
                      clear('files');
                    }}
                  />
                </div>
              )}
            </Field>
          ) : null}
        </FormGrid>
      </div>
    </Modal>
  );
}

/** «Вернуть аванс» за обслуживание: и у контрагента в архиве. */
export function FeeRefundDialog({
  contractorId,
  open,
  onClose,
}: {
  contractorId: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const failText = useFailText();
  const query = useQuery(feeRefundFormQuery(contractorId));
  const f = query.data;
  if (!f)
    return (
      <Modal open={open} onClose={onClose} kind="form" title={t('fin.back.fee')}>
        {query.isError ? <Note tone="bad">{failText(query.error)}</Note> : null}
      </Modal>
    );
  const amount = formatSomWithUnit(f.advance);
  return (
    <RefundModal
      attr="fee"
      title={t('fin.back.fee')}
      sub={t('fin.back.fee_sub', { name: f.contractor.name, amount })}
      max={f.advance}
      hint={t('fin.back.fee_hint', { amount })}
      over={t('err.fee_refund_over', { amount })}
      accounts={f.from}
      account={f.current}
      contractorId={contractorId}
      source="fee_payment"
      save={async (json) => {
        const res = await callApi(() =>
          api.api.contractors[':id']['fee-refunds'].$post({ param: { id: contractorId }, json }),
        );
        return res.ok ? { ok: true, id: FeePaymentSaved.parse(res.data).id } : res;
      }}
      open={open}
      onClose={onClose}
    />
  );
}

/** Услуга, по которой возвращают деньги. */
export interface RefundService {
  id: string;
  name: string;
  contractor: string;
  contractorId: string;
  paid: number;
}

export function ServiceRefundDialog({
  service: s,
  open,
  onClose,
}: {
  service: RefundService;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const amount = formatSomWithUnit(s.paid);
  return (
    <RefundModal
      attr="service"
      title={t('fin.back.svc')}
      sub={t('fin.svc.pay_sub', { name: s.name, cp: s.contractor })}
      max={s.paid}
      hint={t('fin.back.svc_hint', { amount })}
      over={t('err.service_back_over', { amount })}
      accounts={[{ key: 'org', label: t('fin.move.acc_org') }]}
      account="org"
      contractorId={s.contractorId}
      source="one_off_service_payment"
      save={async ({ from: _org, ...json }) => {
        const res = await callApi(() =>
          api.api['one-off-services'][':id'].refunds.$post({ param: { id: s.id }, json }),
        );
        return res.ok ? { ok: true, id: ServiceSaved.parse(res.data).id } : res;
      }}
      open={open}
      onClose={onClose}
    />
  );
}

/**
 * «Изменить: возврат аванса» (прототип opEditDlg с `fee` и `back`): сумма — не больше аванса и остатка
 * на счёте, дата, примечание, файлы, причина — если меняются сумма или дата.
 */
export function FeeRefundEditDialog({
  payment,
  open,
  onClose,
}: {
  payment: FeePaymentWindow;
  open: boolean;
  onClose: () => void;
}) {
  const query = useQuery(feePaymentEditFormQuery(payment.id));
  const failText = useFailText();
  const t = useT();
  if (!query.data)
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        title={t('fin.edit.title', { kind: t('fin.fee.back').toLowerCase() })}
      >
        {query.isError ? <Note tone="bad">{failText(query.error)}</Note> : null}
      </Modal>
    );
  return <FeeRefundEditModal payment={payment} form={query.data} open={open} onClose={onClose} />;
}

function FeeRefundEditModal({
  payment: p,
  form,
  open,
  onClose,
}: {
  payment: FeePaymentWindow;
  form: FeePaymentEditForm;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFinanceRefresh();
  const { access } = useShell();
  const id = useId();
  const e = form.edit;
  const max = form.refundMax ?? p.amount;
  const canUpload = access.feature('files') && access.can('filesUpload');
  const [amount, setAmount] = useState(formatSom(p.amount, 'auto'));
  const [date, setDate] = useState<string>(e.date);
  const [note, setNote] = useState(e.note);
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<File[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = useFail(setErrors);

  const submit = async () => {
    const n = parseSom(amount);
    if (n === null || n <= 0) return setErrors({ amount: t('err.fee_amount_required') });
    if (n > max)
      return setErrors({ amount: t('fin.back.edit_over', { amount: formatSomWithUnit(max) }) });
    if (!date) return setErrors({ date: t('fin.edit.date_required') });
    if (date > todayBishkek()) return setErrors({ date: t('fin.edit.date_future') });
    const bad = pickedMoneyFilesProblem(t, errorText, picked);
    if (bad) return setErrors({ files: bad });
    const parts: ChangedPart[] = [];
    if (n !== p.amount) parts.push('amount');
    if (date !== e.date) parts.push('date');
    if (parts.length && !reason.trim()) return setErrors({ reason: reasonNeeded(t, parts, false) });
    const same = !parts.length && note === e.note;
    if (same && !picked.length) {
      onClose();
      return void toast(t('fin.edit.same'), { icon: 'info' });
    }
    setBusy(true);
    if (!same) {
      const res = await editFeePayment(p.id, {
        version: e.version,
        amount: n,
        date,
        to: e.to,
        allocation: [],
        note,
        reason: reason.trim(),
      });
      if (!res.ok) {
        setBusy(false);
        return isRecordChanged(res.error) ? setChanged(true) : fail(res.error);
      }
    }
    const failedUpload = picked.length
      ? await uploadMoneyFiles(t, errorText, { kind: 'fee_payment', id: p.id }, picked)
      : null;
    setBusy(false);
    refresh();
    onClose();
    if (failedUpload) toast(failedUpload, { bad: true });
    toast(t('fin.edit.done'), { icon: 'edit' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={reason !== '' || picked.length > 0}
      title={t('fin.edit.title', { kind: t('fin.fee.back').toLowerCase() })}
      sub={t('fin.edit.sub', {
        name: p.contractor.name,
        amount: formatSomWithUnit(p.amount),
        date: formatDateRu(p.date),
      })}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-refund-ok"
          label={t('btn.save')}
          busy={busy}
          onClose={onClose}
          onOk={submit}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-refund-edit={p.id}>
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={onClose}
            reloading={false}
          />
        ) : null}
        <FormGrid>
          <Field
            id={`${id}-amount`}
            label={t('fin.edit.amount')}
            required
            hint={t('fin.edit.max', { amount: formatSomWithUnit(max) })}
            error={errors.amount}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                data-refund-amount=""
                className={`${inputClass()} tabular-nums`}
                value={amount}
                onChange={(ev) => {
                  setAmount(ev.target.value);
                  setErrors({});
                }}
              />
            )}
          </Field>
          <Field id={`${id}-date`} label={t('fin.edit.date')} required error={errors.date}>
            {(control) => (
              <input
                {...control}
                type="date"
                data-refund-date=""
                max={todayBishkek()}
                className={inputClass()}
                value={date}
                onChange={(ev) => {
                  setDate(ev.target.value);
                  setErrors({});
                }}
              />
            )}
          </Field>
          <Field id={`${id}-note`} label={t('fin.edit.note')} full>
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={REASON_MAX}
                className={inputClass()}
                value={note}
                onChange={(ev) => setNote(ev.target.value)}
              />
            )}
          </Field>
          {canUpload ? (
            <Field
              id={`${id}-files`}
              label={t('fin.edit.files')}
              full
              hint={e.files > 0 ? t('fin.edit.files_have', { n: e.files }) : undefined}
              error={errors.files}
            >
              {(control) => (
                <AttachFilesInput
                  what={p.contractor.name}
                  attr="data-refund-files"
                  control={control}
                  onPick={(files) => {
                    setPicked(files);
                    setErrors({});
                  }}
                />
              )}
            </Field>
          ) : null}
          <Field
            id={`${id}-why`}
            label={t('fin.edit.reason')}
            full
            hint={t('fin.edit.reason_hint')}
            error={errors.reason}
          >
            {(control) => (
              <textarea
                {...control}
                data-refund-reason=""
                maxLength={500}
                placeholder={t('fin.edit.reason_ph')}
                className={`${inputClass({ multiline: true })} min-h-14`}
                value={reason}
                onChange={(ev) => {
                  setReason(ev.target.value);
                  setErrors({});
                }}
              />
            )}
          </Field>
        </FormGrid>
        <Note icon="info">{t('fin.edit.info')}</Note>
      </div>
    </Modal>
  );
}
