'use client';

import {
  bishkekDate,
  formatSomWithUnit,
  reportRatesChanged,
  submitNeedsSum,
} from '@buhuchet/domain';
import { type ReportCard } from '@buhuchet/shared';
import {
  buttonClass,
  CheckRow,
  Field,
  Hint,
  Icon,
  inputClass,
  MiniTable,
  Note,
  RecordChangedNotice,
  useToast,
  type IconName,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { filesQuery, pickedFilesProblem, uploadFile } from '../files/files-data';
import { InfoTip } from '../kpi/kpi-table';
import { useFailText, useT } from '../l10n/provider';
import type { ApiErrorLike, Translate } from '../l10n/translate';
import { type readAmount, withRevenue, withTax, type AmountForm } from './report-amount';
import { reportQuery } from './reports-data';
import { AttachFilesInput } from '../files/gdrive';

/* Общие части окон сдачи и подтверждения отчёта (разделено из report-status-dialogs.tsx, аудит 06.12, Н-34). */
/** Поле, к которому относится отказ сервера (`details.field`). */
export const fieldOf = (details: unknown): string | undefined =>
  (details as { field?: string } | undefined)?.field;

export const todayBishkek = () => bishkekDate(new Date());

export function Footer({
  t,
  onClose,
  label,
  icon,
  tone = 'cta',
  busy,
  onOk,
}: {
  t: Translate;
  onClose: () => void;
  label: string;
  icon: IconName;
  tone?: 'cta' | 'ok' | 'danger';
  busy: boolean;
  onOk: () => void;
}) {
  return (
    <>
      <button type="button" className={buttonClass('ghost')} onClick={onClose}>
        {t('btn.cancel')}
      </button>
      <button
        type="button"
        data-report-ok=""
        className={buttonClass(tone)}
        disabled={busy}
        onClick={onOk}
      >
        <Icon name={icon} size="sm" />
        {label}
      </button>
    </>
  );
}

/** Карточка в окне: свежая с сервера по «Перечитать», если запись изменил другой пользователь. */
export function useFreshCard(initial: ReportCard, onFresh: (card: ReportCard) => void) {
  const t = useT();
  const failText = useFailText();
  const toast = useToast();
  const client = useQueryClient();
  const [card, setCard] = useState(initial);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);
  const reload = async () => {
    setReloading(true);
    try {
      const fresh = await client.fetchQuery({ ...reportQuery(initial.id), staleTime: 0 });
      setCard(fresh);
      setChanged(false);
      onFresh(fresh);
    } catch (e) {
      toast(failText(e), { bad: true });
    } finally {
      setReloading(false);
    }
  };
  const notice = changed ? (
    <RecordChangedNotice
      message={t('err.record_changed')}
      reloadLabel={t('form.reload')}
      onReload={() => void reload()}
      reloading={reloading}
    />
  ) : null;
  return { card, setChanged, notice };
}

/** Загрузить выбранные файлы в блок «Файлы» отчёта: номера загруженных или текст ошибки. */
export async function uploadPicked(
  t: Translate,
  errorText: (e: ApiErrorLike) => string,
  reportId: string,
  picked: readonly File[],
  /** Примечание — одно на все выбранные файлы (окно «Прикрепить файлы», прототип v95 `fileDlg`). */
  note?: string,
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const problem = pickedFilesProblem(picked);
  if (problem) {
    return {
      ok: false,
      error:
        'names' in problem
          ? t('files.too_large', { names: problem.names })
          : t('files.upload_failed', {
              name: problem.name,
              error: errorText({ code: problem.code, message: '' }),
            }),
    };
  }
  const ids: string[] = [];
  for (const file of picked) {
    const res = await uploadFile(
      { kind: 'report', id: reportId },
      file,
      note ? { note } : undefined,
    );
    if (!res.ok)
      return {
        ok: false,
        error: t('files.upload_failed', { name: file.name, error: errorText(res.error) }),
      };
    ids.push(res.item.id);
  }
  return { ok: true, ids };
}

/** Можно ли загружать файлы в отчёт (право «Загружать файлы», контрагент не в архиве). */
export function useCanUpload(card: ReportCard) {
  const files = useQuery({
    ...filesQuery({ kind: 'report', id: card.id }),
    enabled: card.filesOn,
  });
  return card.filesOn && (files.data?.canUpload ?? false);
}

export function FilesInput({
  control,
  onPick,
  what,
}: {
  control: object;
  onPick: (files: File[]) => void;
  /** Для чего файл — в заголовок окна Google (отчёт, контрагент, период). */
  what?: string;
}) {
  // С кнопкой «С Google Диска» (доработки 08.12.2026, П1).
  return (
    <AttachFilesInput control={control} attr="data-report-files" onPick={onPick} what={what} />
  );
}

/* ───────────── Сумма: строки по ставкам, по платежам, итог, «Повторять» ───────────── */

export interface AmountErrors {
  lines?: string;
  amount?: string;
}

/**
 * Поля суммы (прототип linesFld, partsFld, поле итога, repeatBox): таблица «Выручка и налог по
 * ставкам», поле на каждый платёж «Что уплачивается», итог (при строках — только для чтения) и
 * «Повторять эту сумму в следующих отчётах», если у отчёта есть действующее назначение.
 */
export function AmountFields({
  t,
  id,
  card,
  form,
  onForm,
  repeat,
  onRepeat,
  errors,
  mode,
  part,
}: {
  t: Translate;
  id: string;
  card: ReportCard;
  form: AmountForm;
  onForm: (form: AmountForm) => void;
  repeat: boolean;
  onRepeat: (on: boolean) => void;
  errors: AmountErrors;
  mode: 'submit' | 'amount';
  /** Окно «Сдан» (прототип v134): `main` — платежи и итог на виду, `extra` — строки по ставкам и «Повторять» под «Дополнительно». */
  part?: 'main' | 'extra';
}) {
  const defs = card.lineDefs;
  const rate = defs.flatMap((d, k) => (d.kind === 'rate' ? [{ d, k }] : []));
  const parts = defs.flatMap((d, k) => (d.kind === 'payment' ? [{ d, k }] : []));
  const total = defs.length > 0;
  const cashHint = rate.some(({ d }) => d.cash !== null);
  const label = total
    ? t('report.amount.field_total')
    : t(mode === 'submit' ? 'report.amount.field_due' : 'report.amount.field');
  const fixed = card.repeat?.fixedAmount ?? null;
  // Ставки периода в справочнике изменены («Ставки по датам», Д1 п. 3; прототип v213 linesFld): у несданного
  // отчёта прежние строки с суммой остаются, новые пустые, сумма к уплате прежняя — пометка над строками.
  const ratesChanged = reportRatesChanged(card.status, defs, card.lines);
  return (
    <>
      {part !== 'main' && rate.length > 0 ? (
        <div
          data-field=""
          data-report-lines=""
          className="col-span-full flex min-w-0 flex-col gap-[5px]"
        >
          <span className="text-[12px] font-semibold tracking-[.01em] text-muted">
            {t('report.lines.title')}
          </span>
          {ratesChanged ? (
            <div data-rates-changed="">
              <Note tone="warn" icon="alert">
                {t('report.lines.rates_changed')}
              </Note>
            </div>
          ) : null}
          <MiniTable
            label={t('report.lines.title')}
            empty=""
            columns={[
              { key: 'rate', label: t('report.lines.rate') },
              { key: 'revenue', label: t('report.lines.revenue'), numeric: true, width: 180 },
              { key: 'tax', label: t('report.lines.tax'), numeric: true, width: 150 },
            ]}
            rows={rate.map(({ d, k }) => ({
              key: d.key,
              cells: {
                rate: (
                  <span>
                    {d.label}
                    {d.cash !== null ? (
                      <span className="block text-[11.5px] text-faint">
                        {t(d.cash ? 'report.lines.cash' : 'report.lines.cashless')}
                      </span>
                    ) : null}
                  </span>
                ),
                revenue: (
                  <input
                    type="text"
                    inputMode="decimal"
                    data-line-revenue={d.key}
                    aria-label={t('report.lines.revenue_of', { label: d.label })}
                    placeholder={t('report.lines.optional')}
                    className={`${inputClass()} text-right tabular-nums`}
                    value={form.lines[k]!.revenue}
                    onChange={(e) => onForm(withRevenue(defs, form, k, e.target.value))}
                  />
                ),
                tax: (
                  <input
                    type="text"
                    inputMode="decimal"
                    data-line-tax={d.key}
                    aria-label={t('report.lines.tax_of', { label: d.label })}
                    placeholder="0"
                    className={`${inputClass()} text-right tabular-nums`}
                    value={form.lines[k]!.tax}
                    onChange={(e) => onForm(withTax(defs, form, k, e.target.value))}
                  />
                ),
              },
            }))}
          />
          <div className="text-[12px] leading-[1.4] text-muted">
            {t('report.lines.hint')}
            {cashHint ? ` ${t('report.lines.hint_cash')}` : ''}
          </div>
          {errors.lines ? (
            <div role="alert" className="text-[11.5px] text-danger">
              {errors.lines}
            </div>
          ) : null}
        </div>
      ) : null}
      {(part === 'extra' ? [] : parts).map(({ d, k }) => {
        const authority = card.payments[Number(d.key.slice('pay:'.length))]?.authority;
        return (
          <Field
            key={d.key}
            id={`${id}-part-${k}`}
            label={t('report.part.label', {
              name: authority ? `${d.label} · ${authority}` : d.label,
            })}
            hint={d.kbk ? t('report.part.kbk', { kbk: d.kbk }) : undefined}
            error={rate.length === 0 && k === parts[0]?.k ? errors.lines : undefined}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                data-line-tax={d.key}
                className={`${inputClass()} tabular-nums`}
                value={form.lines[k]!.tax}
                onChange={(e) => onForm(withTax(defs, form, k, e.target.value))}
              />
            )}
          </Field>
        );
      })}
      {part !== 'extra' ? (
        <Field id={`${id}-amount`} label={label} full error={errors.amount}>
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="decimal"
              data-report-amount=""
              readOnly={total}
              placeholder={t('report.amount.placeholder_zero')}
              className={`${inputClass()} tabular-nums`}
              value={form.amount}
              onChange={(e) => onForm({ ...form, amount: e.target.value })}
            />
          )}
        </Field>
      ) : null}
      {part !== 'main' && card.repeat ? (
        <div className="col-span-full">
          <CheckRow
            kind="check"
            plain
            checked={repeat}
            onChange={onRepeat}
            data-report-repeat=""
            label={
              <span className="inline-flex items-center gap-2">
                <Icon name="repeat" size="sm" />
                {t('report.repeat.label')}
                <InfoTip
                  label={t('report.repeat.tip')}
                  text={t('report.repeat.hint', { type: card.type.shortName })}
                />
              </span>
            }
          >
            {fixed !== null ? (
              <Hint>{t('report.repeat.now', { sum: formatSomWithUnit(fixed) })}</Hint>
            ) : null}
          </CheckRow>
        </div>
      ) : null}
    </>
  );
}

/** Ошибка суммы для полей окна; null — сумма в порядке. */
export function amountErrors(
  t: Translate,
  read: ReturnType<typeof readAmount>,
): AmountErrors | null {
  if (read.ok) return null;
  return read.field === 'lines'
    ? { lines: t('report.lines.invalid', { label: read.label }) }
    : { amount: t('report.amount.invalid') };
}

/**
 * Что мешает «Отметить сданным» одного отчёта, когда дата и поля суммы уже прочитаны (прототип v190
 * submitDlg): сначала обязательный файл, потом пустая сумма — тот же порядок, что у сервера; null — можно.
 * `amount` — сумма из поля (null — поле пустое, даже если у отчёта сумма уже была: `subNoSum(r0, null)`),
 * `undefined` — поля суммы нет. Пустая сумма — «Сдан» не ставится, файлы не загружаются.
 * `hasFiles`, а не список: без права «Просматривать файлы» имён файлов в карточке нет.
 */
export const submitDialogProblem = (
  card: Pick<
    ReportCard,
    'act' | 'status' | 'superseded' | 'taxpay' | 'payFirst' | 'fileRequired' | 'hasFiles' | 'amount'
  >,
  amount: number | null | undefined,
  picked: number,
): 'files' | 'amount' | null => {
  if (card.fileRequired && !card.hasFiles && picked === 0) return 'files';
  const facts = { ...card, sum: card.amount };
  if (amount === null && submitNeedsSum(facts, card.taxpay && card.payFirst, null)) return 'amount';
  return null;
};

export interface CardDialogProps {
  card: ReportCard;
  open: boolean;
  onClose: () => void;
  /** После действия: перечитать карточку и списки. */
  onDone: () => void;
}
