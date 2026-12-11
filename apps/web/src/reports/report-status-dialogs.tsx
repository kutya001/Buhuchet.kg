'use client';

import { formatDateRu, formatSomWithUnit, reportHasAmount } from '@buhuchet/domain';
import { isRecordChanged, REPORT_NOTE_MAX, ReportSaved, type ReportRow } from '@buhuchet/shared';
import { Field, FormGrid, inputClass, KeyValues, Modal, Note, useToast } from '@buhuchet/ui';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { FileNoteInput } from '../files/attach-dialog';
import { useReportTaxBox } from '../kpi/kpi-tax-box';
import { useErrorText, useT } from '../l10n/provider';
import { amountBelowPaid, amountFormOf, readAmount, withTaxFill } from './report-amount';
import { ReportCalcBox, useReportIpSelf } from './ip-self-box';
import { reportSub } from './report-menu';
import { cleanNote } from './report-batch-dialogs';
import {
  type AmountErrors,
  AmountFields,
  type CardDialogProps,
  FilesInput,
  Footer,
  amountErrors,
  fieldOf,
  uploadPicked,
  useCanUpload,
  useFreshCard,
} from './report-dialog-parts';
export {
  ReportBatchConfirmDialog,
  ReportBatchSubmitDialog,
  batchDoneText,
  batchNoneKey,
  batchRowMark,
  rowNeedsFile,
  rowNeedsReceipt,
} from './report-batch-dialogs';
export { submitDialogProblem } from './report-dialog-parts';
export { ReportSubmitDialog } from './report-submit-dialog';

/*
 * Окна сдачи и подтверждения отчёта (ТЗ «Отчеты для сдачи» → «Сдача отчёта», «Подтверждение сдачи»,
 * «Сумма к уплате»; прототип ui/status-scale.js: submitDlg, repConfDlg, repFixDlg, sumDlg, fileDlg).
 * Одно окно открывается по свежей карточке с сервера; запись изменил другой — предупреждение и
 * «Перечитать». Файлы, выбранные в окне, загружаются в блок «Файлы» отчёта до отметки.
 */
/* ───────────── «Подтвердить» ───────────── */

/**
 * «Подтвердить сдачу отчёта» (прототип repConfDlg, один отчёт): кто и когда сдал, сумма, файлы, сколько
 * ждёт; комментарий (необязательно); с «Файлами в карточках» — квитанция о приёме: у вида с
 * обязательной квитанцией без неё сдачу не подтвердить, если квитанции нет среди файлов отчёта.
 */
export function ReportConfirmDialog({ card: initial, open, onClose, onDone }: CardDialogProps) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<File[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const fresh = useFreshCard(initial, () => {});
  const { card } = fresh;
  const canUpload = useCanUpload(card);

  const submit = async () => {
    if (card.receiptRequired && !card.hasFiles && picked.length === 0)
      return setError(t('err.report_receipt_required'));
    setBusy(true);
    const files = await uploadPicked(t, errorText, card.id, picked);
    if (!files.ok) {
      setBusy(false);
      return setError(files.error);
    }
    const res = await callApi(() =>
      api.api.reports[':id'].confirm.$post({
        param: { id: card.id },
        json: { version: card.version, note: cleanNote(note), fileIds: files.ids },
      }),
    );
    setBusy(false);
    if (files.ids.length) onDone();
    if (res.ok && ReportSaved.safeParse(res.data).success) {
      onDone();
      onClose();
      return void toast(t('report.confirm.done'), { icon: 'check' });
    }
    if (res.ok) return void toast(t('err.unknown'), { bad: true });
    if (isRecordChanged(res.error)) return fresh.setChanged(true);
    if (fieldOf(res.error.details) === 'fileIds') return setError(errorText(res.error));
    toast(errorText(res.error), { bad: true });
  };

  const by = card.submittedBy?.shortName ?? card.responsible?.shortName ?? '—';
  const items = [
    {
      id: 'by',
      label: t('report.confirm.by'),
      value: `${by} · ${card.submittedOn ? formatDateRu(card.submittedOn) : '—'}`,
    },
    ...(reportHasAmount(card.act)
      ? [
          {
            id: 'amount',
            label: t('report.card.amount'),
            value: card.amount === null ? t('report.amount.none') : formatSomWithUnit(card.amount),
          },
        ]
      : []),
    // Файлы есть, а имён нет (нет права «Просматривать файлы») — строки нет, а не «нет файлов».
    ...(card.files.length || !card.hasFiles
      ? [
          {
            id: 'files',
            label: t('report.confirm.files'),
            value: card.files.length ? (
              card.files.map((f) => f.name).join(', ')
            ) : (
              <span className="text-faint">{t('report.confirm.no_files')}</span>
            ),
          },
        ]
      : []),
    {
      id: 'wait',
      label: t('report.confirm.wait'),
      value: t('report.confirm.wait_days', { n: card.waitDays ?? 0 }),
    },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={note !== '' || picked.length > 0}
      title={t('report.confirm.title')}
      sub={reportSub(card, 'full')}
      footer={
        <Footer
          t={t}
          onClose={onClose}
          label={t('report.confirm.ok')}
          icon="check"
          tone="ok"
          busy={busy}
          onOk={() => void submit()}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-report-confirm={card.id}>
        {fresh.notice}
        <KeyValues items={items} />
        <FormGrid>
          <Field id={`${id}-note`} label={t('report.confirm.comment')} full>
            {(control) => (
              <textarea
                {...control}
                data-report-note=""
                maxLength={REPORT_NOTE_MAX}
                className={`${inputClass({ multiline: true })} min-h-[56px]`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {card.filesOn && canUpload ? (
            <Field
              id={`${id}-files`}
              label={t('report.confirm.receipt')}
              full
              required={card.receiptRequired && card.files.length === 0}
              error={error}
            >
              {(control) => (
                <FilesInput
                  what={reportSub(card)}
                  control={control}
                  onPick={(f) => {
                    setPicked(f);
                    setError(undefined);
                  }}
                />
              )}
            </Field>
          ) : error ? (
            <div className="col-span-full">
              <Note tone="bad">{error}</Note>
            </div>
          ) : null}
        </FormGrid>
      </div>
    </Modal>
  );
}

/* ───────────── «На исправление» ───────────── */

/**
 * «Вернуть на исправление» (прототип repFixDlg): причина обязательна; отчёт получает «Требует
 * исправления» и снова несданный, ответственный видит причину в карточке. Сообщение в Telegram
 * добавит задача 2.25.
 */
export function ReportFixDialog({ card: initial, open, onClose, onDone }: CardDialogProps) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const fresh = useFreshCard(initial, () => {});
  const { card } = fresh;

  const submit = async () => {
    const why = cleanNote(reason);
    if (!why) return setError(t('err.report_fix_reason'));
    setBusy(true);
    const res = await callApi(() =>
      api.api.reports[':id'].fix.$post({
        param: { id: card.id },
        json: { version: card.version, reason: why },
      }),
    );
    setBusy(false);
    if (res.ok && ReportSaved.safeParse(res.data).success) {
      onDone();
      onClose();
      return void toast(t('report.fix.done'), { icon: 'refresh' });
    }
    if (res.ok) return void toast(t('err.unknown'), { bad: true });
    if (isRecordChanged(res.error)) return fresh.setChanged(true);
    if (fieldOf(res.error.details) === 'reason') return setError(errorText(res.error));
    toast(errorText(res.error), { bad: true });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={reason !== ''}
      title={t('report.fix.title')}
      sub={reportSub(card)}
      footer={
        <Footer
          t={t}
          onClose={onClose}
          label={t('report.fix.ok')}
          icon="refresh"
          tone="danger"
          busy={busy}
          onOk={() => void submit()}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-report-fix={card.id}>
        {fresh.notice}
        <Note>
          {t('report.fix.note', {
            name: card.responsible?.shortName ?? t('report.fix.responsible'),
          })}
        </Note>
        <Field id={`${id}-why`} label={t('report.fix.why')} required error={error}>
          {(control) => (
            <textarea
              {...control}
              data-report-fix-why=""
              maxLength={REPORT_NOTE_MAX}
              placeholder={t('report.fix.placeholder')}
              className={`${inputClass({ multiline: true })} min-h-[72px]`}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(undefined);
              }}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

/* ───────────── «Указать сумму» ───────────── */

/**
 * «Сумма к уплате» (прототип sumDlg; ТЗ «Сумма к уплате»: вводится вручную, 0 — нулевой отчёт,
 * «Повторять эту сумму»): строки по ставкам и платежам, итог, галочка повторяющейся суммы.
 */
export function ReportAmountDialog({ card: initial, open, onClose, onDone }: CardDialogProps) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [form, setForm] = useState(() => amountFormOf(initial));
  const [repeat, setRepeat] = useState(initial.repeat?.fixedAmount != null);
  const [errors, setErrors] = useState<AmountErrors>({});
  const [busy, setBusy] = useState(false);
  const fresh = useFreshCard(initial, (c) => setForm(amountFormOf(c)));
  const { card } = fresh;
  const tax = useReportTaxBox(card);
  const ips = useReportIpSelf(card);

  const submit = async () => {
    const read = readAmount(card.lineDefs, form, true);
    const bad = amountErrors(t, read);
    if (bad || !read.ok) return setErrors(bad ?? {});
    setBusy(true);
    const res = await callApi(() =>
      api.api.reports[':id'].amount.$post({
        param: { id: card.id },
        json: { version: card.version, amount: read.amount, lines: read.lines, repeat },
      }),
    );
    setBusy(false);
    if (res.ok && ReportSaved.safeParse(res.data).success) {
      onDone();
      onClose();
      return void toast(t('report.amount.done'), { icon: 'coins' });
    }
    if (res.ok) return void toast(t('err.unknown'), { bad: true });
    if (isRecordChanged(res.error)) return fresh.setChanged(true);
    const field = fieldOf(res.error.details);
    if (field === 'lines' || field === 'amount')
      return setErrors({ [field]: errorText(res.error) });
    toast(errorText(res.error), { bad: true });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size={card.lineDefs.length || tax.wide || ips.wide ? 'mid' : undefined}
      dirty={form.amount !== form.initial}
      title={t('report.amount.title')}
      sub={reportSub(card)}
      footer={
        <Footer
          t={t}
          onClose={onClose}
          label={t('report.amount.ok')}
          icon="check"
          busy={busy}
          onOk={() => void submit()}
        />
      }
    >
      <div
        className="flex flex-col gap-3.5"
        data-report-amount-dialog={card.id}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.target as HTMLElement).dataset.reportAmount !== undefined) {
            e.preventDefault();
            void submit();
          }
        }}
      >
        {fresh.notice}
        <FormGrid>
          <ReportCalcBox
            card={card}
            tax={tax}
            ips={ips}
            onFill={(fill) => {
              const next = withTaxFill(card.lineDefs, form, fill);
              if (!next) return false;
              setForm(next);
              setErrors({});
              return true;
            }}
          />
          <AmountFields
            t={t}
            id={id}
            card={card}
            form={form}
            onForm={(f) => {
              setForm(f);
              setErrors({});
            }}
            repeat={repeat}
            onRepeat={setRepeat}
            errors={errors}
            mode="amount"
          />
        </FormGrid>
        {amountBelowPaid(form, card.paid) ? (
          <div data-report-amount-over="">
            <Note tone="warn">
              {t('report.amount.below_paid', { sum: formatSomWithUnit(card.paid) })}
            </Note>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

/* ───────────── «Прикрепить файл» ───────────── */

/**
 * «Прикрепить файлы» (прототип fileDlg): отчёт, квитанция, скриншот из кабинета — в блок «Файлы»;
 * необязательное примечание — одно на все выбранные файлы (прототип v95).
 */
export function ReportFileDialog({
  report,
  open,
  onClose,
  onDone,
}: {
  report: ReportRow;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [picked, setPicked] = useState<File[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!picked.length) return setError(t('report.file.required'));
    setBusy(true);
    const res = await uploadPicked(t, errorText, report.id, picked, note);
    setBusy(false);
    onDone();
    if (!res.ok) return setError(res.error);
    onClose();
    toast(t('report.file.done'), { icon: 'clip' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={picked.length > 0 || note !== ''}
      title={t('report.file.title')}
      sub={reportSub(report)}
      footer={
        <Footer
          t={t}
          onClose={onClose}
          label={t('report.file.ok')}
          icon="clip"
          busy={busy}
          onOk={() => void submit()}
        />
      }
    >
      <div className="flex flex-col gap-3.5">
        <Field id={`${id}-files`} label={t('report.file.field')} error={error}>
          {(control) => (
            <FilesInput
              what={reportSub(report)}
              control={control}
              onPick={(f) => {
                setPicked(f);
                setError(undefined);
              }}
            />
          )}
        </Field>
        <Field id={`${id}-note`} label={t('files.note')} hint={t('files.note_hint_many')}>
          {(control) => <FileNoteInput control={control} value={note} onChange={setNote} />}
        </Field>
      </div>
    </Modal>
  );
}
