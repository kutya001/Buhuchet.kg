'use client';

import { formatSom, formatSomWithUnit, reportHasAmount, type Tyiyn } from '@buhuchet/domain';
import { isRecordChanged, ReportSubmitted, type AiLineRef } from '@buhuchet/shared';
import { Field, FormGrid, FormMore, inputClass, Modal, Note, useToast } from '@buhuchet/ui';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useReportTaxBox } from '../kpi/kpi-tax-box';
import { useErrorText, useT } from '../l10n/provider';
import { useMonthShut } from '../mgmt/close/month-shut';
import { amountFormOf, readAmount, withTaxFill, type AmountForm } from './report-amount';
import { ReportCalcBox, useReportIpSelf } from './ip-self-box';
import { reportSub } from './report-menu';
import {
  type AmountErrors,
  AmountFields,
  type CardDialogProps,
  FilesInput,
  Footer,
  amountErrors,
  fieldOf,
  submitDialogProblem,
  todayBishkek,
  uploadPicked,
  useCanUpload,
  useFreshCard,
} from './report-dialog-parts';

/* ───────────── «Отметить сданным» ───────────── */

/**
 * «Отметить отчёт сданным» (прототип submitDlg, один отчёт): дата сдачи не позже сегодняшней; у вида с
 * уплатой — сумма (строки, платежи, итог) и «Повторять эту сумму»; с «Файлами в карточках» — файлы
 * (отчёт, квитанция): у вида с обязательным файлом без файла «Сдан» не ставится. Поле суммы у вида
 * «Сдача» (статистика) не показывается.
 */
export function ReportSubmitDialog({
  card: initial,
  confirmOn,
  open,
  onClose,
  onDone,
  ai,
}: CardDialogProps & {
  confirmOn: boolean;
  /** Строка предложения ИИ (доработки 25.12.2026, П15): дата и сумма уже стоят, «Сдан» закроет и её. */
  ai?: { line: AiLineRef; date: string; amount: Tyiyn | null };
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [date, setDate] = useState(ai?.date ?? todayBishkek);
  const [form, setForm] = useState(() => {
    const own = amountFormOf(initial);
    // Строки по ставкам итогом не заполнить: их вписывает человек.
    return ai && ai.amount !== null && !own.amount && !own.lines.length
      ? { ...own, amount: formatSom(ai.amount, 'auto') }
      : own;
  });
  const [repeat, setRepeat] = useState(initial.repeat?.fixedAmount != null);
  const [picked, setPicked] = useState<File[]>([]);
  const [errors, setErrors] = useState<AmountErrors & { date?: string; files?: string }>({});
  const [busy, setBusy] = useState(false);
  // «Закрыть без сохранения?» — после любого ввода (прототип `ui/popups.js`): дата сдачи, «Повторять» и
  // выручка в строках по ставкам — тоже ввод. Сравнивается с тем, что было при открытии; «Обновить»
  // после чужой правки заново берёт сумму из отчёта — это не ввод.
  const [opened, setOpened] = useState(() => ({ date, form, repeat }));
  const fresh = useFreshCard(initial, (c) => {
    const next = amountFormOf(c);
    setForm(next);
    setOpened((o) => ({ ...o, form: next }));
  });
  const { card } = fresh;
  const canUpload = useCanUpload(card);
  // Повторная сдача после отказа органа в закрытом месяце: сумма только показана (Н7а; прототип `mcSum`).
  const shut = useMonthShut()('rep', card.superseded ? null : card.dueDate);
  const sumShut = !!shut && reportHasAmount(card.act) && card.amount !== null;
  const withAmount = reportHasAmount(card.act) && !sumShut;
  const tax = useReportTaxBox(card);
  const ips = useReportIpSelf(card);
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-82 — со строками по ставкам «Дополнительно» раскрыто сразу: итог у
  // такого отчёта только для чтения, и без строк сумму не ввести (в прототипе блок свёрнут всегда).
  const [more, setMore] = useState(() => initial.lineDefs.some((d) => d.kind === 'rate'));
  const typed =
    JSON.stringify([date, form, repeat]) !==
    JSON.stringify([opened.date, opened.form, opened.repeat]);
  const onAmountForm = (f: AmountForm) => {
    setForm(f);
    setErrors((x) => ({ ...x, lines: undefined, amount: undefined }));
  };

  const submit = async () => {
    if (!date || date > todayBishkek()) return setErrors({ date: t('err.submit_date_invalid') });
    const read = withAmount ? readAmount(card.lineDefs, form, false) : null;
    const bad = read && amountErrors(t, read);
    if (bad) return setErrors(bad);
    const problem = submitDialogProblem(
      card,
      read?.ok ? read.amount : sumShut ? card.amount : undefined,
      picked.length,
    );
    if (problem === 'files') return setErrors({ files: t('err.report_file_required') });
    if (problem === 'amount') return setErrors({ amount: t('err.report_sum_required') });
    setBusy(true);
    const files = await uploadPicked(t, errorText, card.id, picked);
    if (!files.ok) {
      setBusy(false);
      return setErrors({ files: files.error });
    }
    const res = await callApi(() =>
      api.api.reports[':id'].submit.$post({
        param: { id: card.id },
        json: {
          version: card.version,
          date,
          amount: read?.ok ? read.amount : null,
          lines: read?.ok ? read.lines : null,
          repeat,
          fileIds: files.ids,
          ...(ai && { aiLine: ai.line }),
        },
      }),
    );
    setBusy(false);
    // Загруженные файлы уже в отчёте — карточку перечитать при любом исходе.
    if (files.ids.length) onDone();
    const saved = res.ok ? ReportSubmitted.safeParse(res.data) : null;
    if (res.ok && saved?.success) {
      onDone();
      onClose();
      // «Сдача только после оплаты»: сумма и файлы сохранены, «Сдан» — после оплаты (прототип submitDlg).
      const wait = saved.data.waitsPayment;
      if (wait) {
        const why = t('report.pay_first.why', {
          amount: formatSomWithUnit(wait.amount),
          paid: formatSomWithUnit(wait.paid),
        });
        return void toast(t('report.pay_first.saved', { why }), { bad: true, icon: 'lock' });
      }
      return void toast(t(confirmOn ? 'report.submit.done_confirm' : 'report.submit.done'), {
        icon: 'send',
      });
    }
    if (res.ok) return void toast(t('err.unknown'), { bad: true });
    if (isRecordChanged(res.error)) return fresh.setChanged(true);
    const message = errorText(res.error);
    const field = fieldOf(res.error.details);
    if (field === 'date') return setErrors({ date: message });
    if (field === 'fileIds') return setErrors({ files: message });
    if (field === 'lines' || field === 'amount') return setErrors({ [field]: message });
    toast(message, { bad: true });
  };

  // Редкое — под «Дополнительно» (прототип v134 `fMore`, v192): расчёт по показателям, взнос ИП за себя,
  // строки по ставкам, «Повторять».
  const hasLines = card.lineDefs.some((d) => d.kind === 'rate');
  const hasMore = withAmount && (!!tax.box || !!ips.ips || hasLines || !!card.repeat);

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size={card.lineDefs.length || (withAmount && (tax.wide || ips.wide)) ? 'mid' : undefined}
      dirty={picked.length > 0 || typed}
      title={t('report.submit.title')}
      sub={reportSub(card, 'full')}
      footer={
        <Footer
          t={t}
          onClose={onClose}
          label={t('report.submit.ok')}
          icon="send"
          busy={busy}
          onOk={() => void submit()}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-report-submit={card.id}>
        {fresh.notice}
        <FormGrid>
          <Field id={`${id}-date`} label={t('report.submit.date')} required error={errors.date}>
            {(control) => (
              <input
                {...control}
                type="date"
                data-report-date=""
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
          {sumShut ? (
            <Field id={`${id}-sum`} label={t('report.amount.field_due')} hint={shut}>
              {(control) => (
                <input
                  {...control}
                  type="text"
                  readOnly
                  data-report-sum-shut=""
                  className={inputClass()}
                  value={formatSom(card.amount ?? 0)}
                />
              )}
            </Field>
          ) : null}
          {withAmount ? (
            <AmountFields
              t={t}
              id={id}
              card={card}
              form={form}
              onForm={onAmountForm}
              repeat={repeat}
              onRepeat={setRepeat}
              errors={errors}
              mode="submit"
              part="main"
            />
          ) : null}
          {card.filesOn && canUpload ? (
            <Field
              id={`${id}-files`}
              label={t('report.submit.files')}
              full
              required={card.fileRequired}
              error={errors.files}
            >
              {(control) => (
                <FilesInput
                  what={reportSub(card)}
                  control={control}
                  onPick={(f) => {
                    setPicked(f);
                    setErrors((x) => ({ ...x, files: undefined }));
                  }}
                />
              )}
            </Field>
          ) : card.fileRequired && !card.hasFiles ? (
            <div className="col-span-full">
              <Note tone="warn" icon="clip">
                {errors.files ?? t('report.submit.file_required')}
              </Note>
            </div>
          ) : null}
          {hasMore ? (
            <FormMore
              data-report-more-fields=""
              label={t(
                tax.box
                  ? 'report.submit.more_tax'
                  : ips.ips
                    ? 'report.submit.more_ips'
                    : 'status.fold.more',
              )}
              open={more || !!errors.lines}
              onToggle={setMore}
            >
              <FormGrid>
                <ReportCalcBox
                  card={card}
                  tax={tax}
                  ips={ips}
                  onFill={(fill) => {
                    const next = withTaxFill(card.lineDefs, form, fill);
                    if (!next) return false;
                    setForm(next);
                    setErrors((x) => ({ ...x, lines: undefined, amount: undefined }));
                    return true;
                  }}
                />
                <AmountFields
                  t={t}
                  id={id}
                  card={card}
                  form={form}
                  onForm={onAmountForm}
                  repeat={repeat}
                  onRepeat={setRepeat}
                  errors={errors}
                  mode="submit"
                  part="extra"
                />
              </FormGrid>
            </FormMore>
          ) : null}
        </FormGrid>
      </div>
    </Modal>
  );
}
