'use client';

import { addDays, formatDateRu, TERM_DAYS_MAX, termEnd } from '@buhuchet/domain';
import { isRecordChanged, ReportSaved, type ReportCard } from '@buhuchet/shared';
import {
  buttonClass,
  Field,
  FormGrid,
  inputClass,
  Modal,
  Note,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';

/** Подсказки поля «Срок, дней» (прототип v211 D_TERMS). */
const TERM_HINTS = [15, 30, 90, 180, 365];

/**
 * «Срок строки» (доработки 19.12.2026, П6; прототип v211 dTermDlg): «Действует с» — это и срок оплаты
 * строки, «Срок, дней» — 15, 30, 90, 180, 365 или своё число; под полями — «Действует по» и когда появится
 * следующая строка. Тот же срок — окно просто закрывается; строка с той же датой уже есть — ошибка под
 * датой; запись изменил другой — предупреждение, «Перечитать» перечитывает карточку.
 */
export function ReportTermDialog({
  report,
  open,
  onClose,
  onDone,
  onReload,
}: {
  report: ReportCard;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  onReload: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const was = { start: report.periodStart, days: report.termDays ?? 1 };
  const [start, setStart] = useState(was.start);
  const [daysText, setDaysText] = useState(String(was.days));
  const [errors, setErrors] = useState<{ start?: string; days?: string }>({});
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const days = Number(daysText);
  const daysOk = /^\d+$/.test(daysText) && days >= 1 && days <= TERM_DAYS_MAX;
  const end = start && daysOk ? termEnd(start, days) : null;

  const save = async () => {
    if (!start) return setErrors({ start: t('err.term_date_required') });
    if (!daysOk) return setErrors({ days: t('err.term_invalid') });
    if (start === was.start && days === was.days) return onClose();
    setBusy(true);
    const res = await callApi(() =>
      api.api.reports[':id'].term.$patch({
        param: { id: report.id },
        json: { start, days, version: report.version },
      }),
    );
    setBusy(false);
    if (res.ok && ReportSaved.safeParse(res.data).success) {
      onDone();
      onClose();
      return void toast(t('report.term.saved'), { icon: 'calendar' });
    }
    if (res.ok) return void toast(t('err.unknown'), { bad: true });
    if (isRecordChanged(res.error)) return setChanged(true);
    const message = errorText(res.error);
    const field = (res.error.details as { field?: string } | undefined)?.field;
    if (field === 'start' || field === 'days') return setErrors({ [field]: message });
    toast(message, { bad: true });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={start !== was.start || daysText !== String(was.days)}
      title={t('report.term.title')}
      sub={`${report.type.name} · ${report.contractor.name}`}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-report-term-ok=""
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void save()}
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5" data-report-term-dialog="">
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => {
              onReload();
              onClose();
            }}
            reloading={false}
          />
        ) : null}
        <FormGrid>
          <Field
            id={`${id}-start`}
            label={t('report.term.from')}
            required
            hint={t('report.term.from_hint')}
            error={errors.start}
          >
            {(control) => (
              <input
                {...control}
                type="date"
                data-report-term-start=""
                className={inputClass()}
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  setErrors((x) => ({ ...x, start: undefined }));
                }}
              />
            )}
          </Field>
          <Field
            id={`${id}-days`}
            label={t('report.term.days')}
            required
            hint={t('report.term.days_hint')}
            error={errors.days}
          >
            {(control) => (
              <>
                <input
                  {...control}
                  data-report-term-days=""
                  className={`${inputClass()} tabular-nums`}
                  inputMode="numeric"
                  list={`${id}-terms`}
                  value={daysText}
                  onChange={(e) => {
                    setDaysText(e.target.value.replace(/\D/g, '').slice(0, 3));
                    setErrors((x) => ({ ...x, days: undefined }));
                  }}
                />
                <datalist id={`${id}-terms`}>
                  {TERM_HINTS.map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
        </FormGrid>
        {end ? (
          <Note>
            <span data-report-term-end="">
              {t('report.term.note', {
                to: formatDateRu(end),
                next: formatDateRu(addDays(end, 1)),
              })}
            </span>
          </Note>
        ) : null}
      </div>
    </Modal>
  );
}
