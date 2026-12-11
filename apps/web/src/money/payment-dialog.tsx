'use client';

import {
  bishkekDate,
  formatSom,
  formatSomWithUnit,
  parseSom,
  paymentDefaults,
  paymentFreeShort,
  paymentProblem,
} from '@buhuchet/domain';
import { isRecordChanged, PaymentSaved, type ReportCard } from '@buhuchet/shared';
import {
  CheckRow,
  Field,
  FormGrid,
  inputClass,
  KeyValues,
  Modal,
  Note,
  RecordChangedNotice,
  useToast,
  FormFooter,
} from '@buhuchet/ui';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { joinFailures, linkPicked, LinkPickRow, type PickedLink } from '../files/link-pick-row';
import { InfoTip } from '../kpi/kpi-table';
import { useErrorText, useT } from '../l10n/provider';
import { reportSub } from '../reports/report-menu';
import { useShell } from '../shell/context';
import { pickedMoneyFilesProblem, uploadMoneyFiles } from './tax-data';
import { AttachFilesInput } from '../files/gdrive';

/* «Оплата налога в бюджет» (разделено из tax-dialogs.tsx, аудит 06.12, Н-34). */
export const todayBishkek = () => bishkekDate(new Date());

/** Поле, к которому относится отказ сервера (`details.field`). */
export const fieldOf = (details: unknown): string | undefined =>
  (details as { field?: string } | undefined)?.field;

/* ───────────── «Оплата налога в бюджет» ───────────── */

/**
 * «Отметить оплаченным» (прототип payDlg): к уплате, уже оплачено, деньги контрагента на счёте;
 * «Оплатил контрагент сам» включён сразу, если денег контрагента на этот отчёт не хватает; дата не
 * позже сегодняшней, сумма (по умолчанию — ближайший неоплаченный платёж графика, может быть больше —
 * пеня) и платёжное поручение. Без «Оплатил сам» — только деньгами контрагента.
 */
export function PaymentDialog({
  card,
  canUpload,
  open,
  onClose,
  onDone,
  onReload,
  onOpenOperation,
}: {
  card: ReportCard;
  /** Можно ли прикрепить платёжку: «Файлы в карточках» и право «Загружать файлы». */
  canUpload: boolean;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  /** Запись изменил другой: перечитать карточку и открыть окно заново. */
  onReload: () => void;
  /** «Открыть оплату» в уведомлении «Оплата отмечена» (прототип v195 `payDlg`). */
  onOpenOperation?: (id: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const partPay = useShell().access.partPay ?? false;
  const available = card.money?.available ?? 0;
  const defaults = paymentDefaults(
    { sum: card.amount, paid: card.paid },
    card.money?.schedule ?? [],
    card.funds,
  );
  const short = card.funds?.state !== 'enough';
  const [self, setSelf] = useState(defaults.self);
  const [date, setDate] = useState(todayBishkek);
  const [amount, setAmount] = useState(formatSom(Math.max(0, defaults.amount), 'auto'));
  const [picked, setPicked] = useState<File[]>([]);
  // «Из файлов контрагента» (доработки 16.11.2026, блок 2, пункт 9; прототип v124 `payDlg`): прикрепятся
  // ссылкой к оплате после её записи.
  const [links, setLinks] = useState<PickedLink[]>([]);
  const [errors, setErrors] = useState<{
    date?: string;
    amount?: string;
    account?: string;
    files?: string;
  }>({});
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  // «Файл при оплате налога: обязательно требовать» (доработки 05.12.2026; прототип v194 payDlg): без
  // нового файла или «Из файлов контрагента» оплата не сохраняется, и «Оплатил контрагент сам» тоже.
  const needFile = !!card.money?.needPayFile;
  // Аудит 06.12, Н-2 и Н-81 (прототип v196 payDlg): сверх нужного на отчёт — только из свободного
  // остатка; деньги на нескольких счетах — «Со счёта», по умолчанию первый (cpPayAcc).
  const accounts = card.money?.accounts ?? [];
  const [account, setAccount] = useState(accounts[0]?.account ?? null);
  const over = {
    need: Math.max(0, (card.amount ?? 0) - card.paid),
    free: card.money?.free ?? 0,
  };
  const accountLabel = (a: (typeof accounts)[number]) => {
    const amount = formatSomWithUnit(a.amount);
    if (a.account === 'org') return t('money.pay.account_org', { amount });
    return a.name
      ? t('money.pay.account_emp', { name: a.name, amount })
      : t('money.pay.account_emp_none', { amount });
  };

  const notEnough = () =>
    card.funds?.state === 'short'
      ? t('money.pay.not_enough_short', { amount: formatSomWithUnit(card.funds.short) })
      : t('money.pay.not_enough_available', { amount: formatSomWithUnit(available) });

  const save = async () => {
    if (!date || date > todayBishkek()) return setErrors({ date: t('err.money_date_future') });
    const n = parseSom(amount);
    // «Частичная оплата налога» выключена — не меньше суммы окна по умолчанию (прототип v195 payDlg).
    const whole = partPay ? null : defaults.amount;
    const problem = paymentProblem(n ?? 0, self, card.funds, available, whole, over);
    if (problem === 'amount_required') return setErrors({ amount: t('money.amount_invalid') });
    if (problem === 'partial_off') return setErrors({ amount: t('err.payment_partial_off') });
    if (problem === 'not_enough') return setErrors({ amount: notEnough() });
    if (problem === 'free_short')
      return setErrors({
        amount: t('err.payment_free_short', {
          amount: formatSomWithUnit(paymentFreeShort(n!, over)),
        }),
      });
    const from = accounts.find((a) => a.account === account);
    if (!self && accounts.length > 1 && from && n! > from.amount)
      return setErrors({
        account: t('err.payment_account_short', { amount: formatSomWithUnit(from.amount) }),
      });
    const bad = pickedMoneyFilesProblem(t, errorText, picked);
    if (bad) return setErrors({ files: bad });
    if (needFile && picked.length === 0 && links.length === 0)
      return setErrors({ files: t('err.payment_file_required') });
    setBusy(true);
    const res = await callApi(() =>
      api.api.reports[':id'].payments.$post({
        param: { id: card.id },
        json: {
          version: card.version,
          amount: n!,
          date,
          self,
          files: canUpload ? picked.length + links.length : 0,
          account: self ? null : account,
        },
      }),
    );
    const saved = res.ok ? PaymentSaved.safeParse(res.data) : null;
    if (res.ok && saved?.success) {
      const source = { kind: 'tax_payment', id: saved.data.operationId } as const;
      const failed = joinFailures(
        picked.length ? await uploadMoneyFiles(t, errorText, source, picked) : null,
        await linkPicked(t, errorText, source, links),
      );
      setBusy(false);
      onDone();
      onClose();
      if (failed) toast(failed, { bad: true });
      const opId = saved.data.operationId;
      return void toast(t(self ? 'money.pay.done_self' : 'money.pay.done'), {
        icon: 'wallet',
        ...(onOpenOperation
          ? { action: { label: t('report.ops.pay_one'), run: () => onOpenOperation(opId) } }
          : {}),
      });
    }
    setBusy(false);
    if (res.ok) return void toast(t('err.unknown'), { bad: true });
    if (isRecordChanged(res.error)) return setChanged(true);
    const message = errorText(res.error);
    const field = fieldOf(res.error.details);
    if (field === 'date' || field === 'amount' || field === 'account' || field === 'files')
      return setErrors({ [field]: message });
    toast(message, { bad: true });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={picked.length > 0 || links.length > 0}
      title={t('money.pay.title')}
      sub={reportSub(card)}
      footer={
        <FormFooter
          okAttr="data-money-ok"
          label={t('money.pay.ok')}
          icon="wallet"
          busy={busy}
          onClose={onClose}
          onOk={save}
          cancel={t('btn.cancel')}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-payment-dialog={card.id}>
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={onReload}
            reloading={false}
          />
        ) : null}
        <KeyValues
          items={[
            {
              id: 'due',
              label: t('money.pay.due'),
              value: <span className="tabular-nums">{formatSomWithUnit(card.amount ?? 0)}</span>,
            },
            {
              id: 'paid',
              label: t('money.pay.already'),
              value: <span className="tabular-nums">{formatSomWithUnit(card.paid)}</span>,
            },
            {
              id: 'available',
              label: t('money.pay.available'),
              value: <b className="tabular-nums">{formatSomWithUnit(available)}</b>,
            },
          ]}
        />
        <CheckRow
          checked={self}
          onChange={(on) => {
            setSelf(on);
            setErrors((x) => ({ ...x, amount: undefined }));
          }}
          data-payment-self=""
          label={
            <>
              {t('money.pay.self')}{' '}
              <InfoTip label={t('money.pay.self_tip')} text={t('money.pay.self_hint')} />
            </>
          }
        />
        <FormGrid>
          <Field id={`${id}-date`} label={t('money.pay.date')} required error={errors.date}>
            {(control) => (
              <input
                {...control}
                type="date"
                data-payment-date=""
                max={todayBishkek()}
                className={inputClass()}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setErrors((x) => ({ ...x, date: undefined }));
                }}
              />
            )}
          </Field>
          <Field
            id={`${id}-amount`}
            label={t('money.pay.amount')}
            required
            hint={t('money.pay.amount_hint')}
            error={errors.amount}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                data-payment-amount=""
                className={`${inputClass()} tabular-nums`}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setErrors((x) => ({ ...x, amount: undefined, account: undefined }));
                }}
              />
            )}
          </Field>
          {accounts.length > 1 && !self ? (
            <Field
              id={`${id}-account`}
              label={t('money.pay.account')}
              required
              hint={t('money.pay.account_hint')}
              error={errors.account}
            >
              {(control) => (
                <select
                  {...control}
                  data-payment-account=""
                  className={`${inputClass()} cursor-pointer`}
                  value={account ?? ''}
                  onChange={(e) => {
                    setAccount(e.target.value);
                    setErrors((x) => ({ ...x, account: undefined }));
                  }}
                >
                  {accounts.map((a) => (
                    <option key={a.account} value={a.account}>
                      {accountLabel(a)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : null}
          {canUpload ? (
            <Field
              id={`${id}-files`}
              label={t('money.pay.file')}
              full
              required={needFile}
              hint={needFile ? t('money.pay.file_need') : undefined}
              error={errors.files}
            >
              {(control) => (
                <div>
                  <LinkPickRow
                    contractorId={card.contractor.id}
                    picked={links}
                    onChange={(next) => {
                      setLinks(next);
                      setErrors((x) => ({ ...x, files: undefined }));
                    }}
                  />
                  <AttachFilesInput
                    what={reportSub(card)}
                    attr="data-money-files"
                    control={control}
                    onPick={(f) => {
                      setPicked(f);
                      setErrors((x) => ({ ...x, files: undefined }));
                    }}
                  />
                </div>
              )}
            </Field>
          ) : null}
        </FormGrid>
        {!canUpload && needFile ? (
          <Note tone="warn" icon="clip">
            {errors.files ?? t('err.payment_file_required')}
          </Note>
        ) : null}
        {self ? null : (
          <Note icon="lock">
            {t('money.pay.lock')}
            {short ? ` ${t('money.pay.lock_short')}` : ''}
          </Note>
        )}
      </div>
    </Modal>
  );
}
