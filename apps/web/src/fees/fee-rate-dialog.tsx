'use client';

import {
  bishkekDate,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  monthLabel,
  monthLabelGen,
  parseSom,
  tariffErrorCode,
  tariffNeedsReason,
  tariffProblem,
  tariffSpan,
  type TariffPeriod,
} from '@buhuchet/domain';
import { isRecordChanged, TariffSaved, type ContractorFees } from '@buhuchet/shared';
import {
  CheckRow,
  Field,
  FormFooter,
  FormGrid,
  Hint,
  inputClass,
  Modal,
  MonthInput,
  Note,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { ApiFailure } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { FeeImpactBox, useFeeImpact } from './fee-impact';
import { addTariff, contractorFeesQuery } from './fees-data';

/*
 * «Новая ставка обслуживания» (карточка → «Обслуживание») и «Стоимость обслуживания: <контрагент>» (из списка
 * контрагентов, `list`) — доработки 10.12.2026, параметры оплаты, блок 1, пункт 1; блок 2; прототип v202
 * modules/fee-month.js `feeRateDlg`: сумма, периодичность, месяц — любой месяц начислений, в том числе прошлый;
 * галочка «Начислить и за месяцы до заведения в программе», если начало обслуживания раньше; причина — для
 * прошлого и текущего месяца и при правке ставки этого месяца; под полями — где действует ставка и «Что
 * изменится». На месяц, где ставка уже есть, кнопка — «Изменить ставку»: вторая ставка не добавляется.
 * Правила — домен (`tariffProblem`, `tariffNeedsReason`), сервер проверяет их ещё раз с правом и областью.
 */

const todayBishkek = () => bishkekDate(new Date());

type Errors = { amount?: string; from?: string; reason?: string };

const perText = (t: Translate, p: TariffPeriod) =>
  t(p === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month');

/** Сообщение после «Сохранить» (прототип v202): что сделано и на сколько изменился долг. */
export function rateSavedText(t: Translate, saved: TariffSaved | null, list: boolean): string {
  if (saved && !saved.changed) return t('fee.tedit.none');
  const text = t(
    saved?.edited ? 'fee.tedit.saved' : list ? 'fee.tariff.saved_list' : 'fee.tariff.saved',
  );
  const delta = saved?.debtDelta ?? 0;
  if (!delta) return text;
  return t(delta > 0 ? 'fee.tariff.saved_delta_up' : 'fee.tariff.saved_delta_down', {
    text,
    amount: formatSomWithUnit(Math.abs(delta)),
  });
}

export function TariffDialog({
  fees,
  list = false,
  open,
  onClose,
  onDone,
}: {
  fees: ContractorFees;
  /** Окно открыто из списка контрагентов (блок 1, пункт 1). */
  list?: boolean;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const cp = fees.contractor;
  const form = fees.tariffForm;
  const today = todayBishkek();
  const [amount, setAmount] = useState(() =>
    form?.amount != null ? formatSom(form.amount, 'auto') : '',
  );
  const [period, setPeriod] = useState<TariffPeriod>(form?.period ?? 'M');
  // Из списка у контрагента со ставкой — текущий месяц, в карточке — следующий (прототип `feeRateDlg`).
  const [from, setFrom] = useState(() =>
    form ? (list && form.hasTariff ? today.slice(0, 7) : form.from) : '',
  );
  const [pre, setPre] = useState(false);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  // Ставку выбранного месяца изменили после открытия окна (409 `record_changed`, блок 4, пункт 3).
  const [changed, setChanged] = useState(false);

  const journal = fees.tariffs;
  const existing = journal.find((x) => x.from === from) ?? null;
  const sum = parseSom(amount);
  const minFrom = form ? (pre ? form.startMonth : form.minFrom) : '';
  const valid = sum !== null && sum >= 0 && !!from && from >= minFrom;
  const impact = useFeeImpact(
    cp.id,
    valid
      ? {
          changes: [
            { type: 'tariff', amount: sum, period, from, ...(pre ? { fromStart: true } : {}) },
          ],
        }
      : null,
  );
  const span = from ? tariffSpan(journal, from) : null;
  const spanText = span
    ? span.next && span.to
      ? t('fee.tariff.span_to', {
          from: monthLabelGen(from),
          to: monthLabel(span.to),
          next: monthLabelGen(span.next.from),
          amount: formatSomWithUnit(span.next.amount),
        })
      : t('fee.tariff.span_open', { from: monthLabelGen(from) })
    : '';
  const needReason = tariffNeedsReason(journal, from || null, today);
  const current =
    fees.current ?? [...journal].sort((a, b) => (a.from < b.from ? 1 : -1))[0] ?? null;

  const save = async () => {
    if (!form) return;
    // Все ошибки сразу — сумма, месяц и причина, как в окне прототипа v202 (`feeRateDlg`: `[setErr…].every`).
    const errs: Errors = {};
    if (sum === null || sum < 0) errs.amount = t('fee.tariff.amount_err');
    const fromProblem = tariffProblem(
      {
        tariffs: journal,
        start: cp.startDate,
        createdOn: cp.createdOn,
        fromStart: cp.fromStart,
        oneOff: cp.oneOff,
      },
      { amount: 0, from: from || null, reason: '-', fromStart: pre },
      today,
    );
    if (fromProblem)
      errs.from =
        fromProblem === 'month_early'
          ? t(form.early && !pre ? 'err.tariff_month_early_pre' : 'err.tariff_month_early', {
              month: monthLabel(minFrom),
            })
          : t(`err.${tariffErrorCode(fromProblem)}`);
    if (needReason && !reason.trim()) errs.reason = t(`err.${tariffErrorCode('reason_required')}`);
    if (errs.amount || errs.from || errs.reason) return setErrors(errs);
    if (existing && existing.amount === sum && existing.period === period && !pre) {
      onClose();
      return void toast(t('fee.tedit.none'));
    }
    setBusy(true);
    const res = await addTariff(cp.id, {
      amount: sum ?? 0,
      period,
      from,
      reason,
      fromStart: pre,
      list,
      version: existing?.version ?? null,
    });
    setBusy(false);
    if (res.ok) {
      const saved = TariffSaved.safeParse(res.data);
      onDone();
      onClose();
      return void toast(rateSavedText(t, saved.success ? saved.data : null, list));
    }
    if (isRecordChanged(res.error)) return setChanged(true);
    const message = errorText(res.error);
    const field = (res.error.details as { field?: string } | undefined)?.field;
    if (field === 'amount' || field === 'from' || field === 'reason')
      return setErrors({ [field]: message });
    toast(message, { bad: true });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={list ? t('fee.tariff.title_list', { name: cp.name }) : t('fee.tariff.title')}
      sub={
        list
          ? current
            ? t('fee.tariff.sub_now', {
                amount: formatSomWithUnit(current.amount),
                per: perText(t, current.period),
              })
            : t('fee.tariff.sub_none')
          : cp.name
      }
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-fee-ok"
          label={t(existing ? 'fee.tariff.ok_edit' : 'fee.tariff.ok')}
          busy={busy || !form || changed}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-fee-tariff-dialog={cp.id}>
        {changed ? (
          <div data-fee-tariff-changed="">
            <RecordChangedNotice
              message={t('err.record_changed')}
              reloadLabel={t('form.reload')}
              onReload={() => {
                setChanged(false);
                onDone();
              }}
            />
          </div>
        ) : null}
        <FormGrid>
          <Field id={`${id}-amount`} label={t('fee.tariff.amount')} required error={errors.amount}>
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                data-fee-tariff-amount=""
                className={`${inputClass()} tabular-nums`}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setErrors((x) => ({ ...x, amount: undefined }));
                }}
              />
            )}
          </Field>
          <Field
            id={`${id}-period`}
            label={t('fee.tariff.period')}
            hint={t('fee.tariff.period_hint')}
          >
            {(control) => (
              <select
                {...control}
                data-fee-tariff-period=""
                className={`${inputClass()} cursor-pointer`}
                value={period}
                onChange={(e) => setPeriod(e.target.value as TariffPeriod)}
              >
                <option value="M">{t('fee.tariff.period_month')}</option>
                <option value="Y">{t('fee.tariff.period_year')}</option>
              </select>
            )}
          </Field>
          <Field
            id={`${id}-from`}
            label={t('fee.tariff.from')}
            required
            hint={<span data-fee-tariff-span="">{spanText}</span>}
            error={errors.from}
          >
            {(control) => (
              <MonthInput
                {...control}
                data-fee-tariff-from=""
                min={minFrom || undefined}
                className={inputClass()}
                value={from}
                onChange={(ym) => {
                  setFrom(ym);
                  setErrors((x) => ({ ...x, from: undefined, reason: undefined }));
                }}
              />
            )}
          </Field>
          {form?.early ? (
            <div className="col-span-full">
              <CheckRow
                kind="check"
                checked={pre}
                onChange={(on) => {
                  setPre(on);
                  setErrors((x) => ({ ...x, from: undefined }));
                }}
                data-fee-tariff-pre=""
                label={t('fee.tariff.pre', { month: monthLabelGen(form.startMonth) })}
              >
                <Hint>
                  {t('fee.tariff.pre_hint', {
                    created: formatDateRu(cp.createdOn),
                    start: formatDateRu(cp.startDate),
                  })}
                </Hint>
              </CheckRow>
            </div>
          ) : null}
          <Field
            id={`${id}-reason`}
            label={t('fee.tariff.reason')}
            full
            hint={t(
              needReason
                ? existing
                  ? 'fee.tariff.reason_edit'
                  : 'fee.tariff.reason_back'
                : 'fee.tariff.reason_free',
            )}
            error={errors.reason}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                data-fee-tariff-reason=""
                maxLength={500}
                placeholder={t('fee.tariff.reason_ph')}
                className={inputClass()}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setErrors((x) => ({ ...x, reason: undefined }));
                }}
              />
            )}
          </Field>
        </FormGrid>
        {existing ? (
          <Note tone="warn">
            {t('fee.tariff.exists', {
              month: monthLabel(existing.from),
              amount: formatSomWithUnit(existing.amount),
              per: perText(t, existing.period),
            })}
          </Note>
        ) : null}
        {from ? <FeeImpactBox impact={impact.data} failed={impact.isError} /> : null}
      </div>
    </Modal>
  );
}

/**
 * «Стоимость обслуживания: <контрагент>» из списка контрагентов (доработки 10.12.2026, блок 1, пункт 1;
 * прототип `feeRateDlg(c, {list:true})`): окно ждёт плату контрагента с сервера; отказ — всплывающим
 * сообщением.
 */
export function ListTariffDialog({
  contractorId,
  open,
  onClose,
  onDone,
}: {
  contractorId: string;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const errorText = useErrorText();
  const query = useQuery(contractorFeesQuery(contractorId));
  const failure = query.isError ? query.error : null;
  useEffect(() => {
    if (!failure) return;
    toast(
      errorText(failure instanceof ApiFailure ? failure.error : { code: 'unknown', message: '' }),
      { bad: true },
    );
    onClose();
  }, [failure, toast, errorText, onClose]);
  if (!query.data) return null;
  return <TariffDialog fees={query.data} list open={open} onClose={onClose} onDone={onDone} />;
}
