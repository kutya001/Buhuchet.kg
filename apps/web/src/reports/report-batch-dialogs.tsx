'use client';

import { formatSom, parseSom, pluralForm, reportHasAmount } from '@buhuchet/domain';
import {
  REPORT_NOTE_MAX,
  ReportBatchResult,
  ReportBatchSubmitResult,
  type ReportRow,
} from '@buhuchet/shared';
import { Field, FormGrid, inputClass, MiniTable, Modal, Note, Pill, useToast } from '@buhuchet/ui';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { payFirstNeedsPay, payFirstNeedsSum } from '../money/report-money';
import { Footer, fieldOf, todayBishkek } from './report-dialog-parts';

/* ───────────── Массово «Отметить сданными» ───────────── */

/**
 * Ни один не отмечен — почему (прототип v190 submitDlg): только «Нет суммы», есть «Нет оплаты», «Нет суммы»
 * вместе с «нужен файл», только «нужен файл» или ничего из этого (отчёты уже не в работе).
 */
export const batchNoneKey = (missed: number, noSum: number, unpaid: number, shut = 0) =>
  shut && !missed && !noSum && !unpaid
    ? 'report.submit.all_shut'
    : noSum && !unpaid && !missed
      ? 'report.pay_first.all_no_sum'
      : unpaid
        ? 'report.pay_first.all_unpaid'
        : noSum
          ? 'report.pay_first.all_no_sum_or_pay'
          : missed
            ? 'report.submit.all_need_file'
            : 'report.submit.none';

/** «Сданными отмечено: N; без файла …; без суммы …; без оплаты не отмечено: M» (прототип v190 submitDlg). */
export const batchDoneText = (
  t: Translate,
  n: { done: number; missed: number; noSum: number; unpaid: number; shut?: number },
) =>
  [
    t('report.submit.done_many', { n: n.done }),
    n.missed ? t('report.submit.skip_file', { n: n.missed }) : '',
    n.noSum ? t('report.submit.skip_sum', { n: n.noSum }) : '',
    n.unpaid ? t('report.submit.skip_pay', { n: n.unpaid }) : '',
    n.shut ? t('report.submit.skip_shut', { n: n.shut }) : '',
  ]
    .filter(Boolean)
    .join('; ');

/** Файл обязателен, а файлов нет: в массовом окне строка помечена и не отмечается (прототип needF). */
export const rowNeedsFile = (r: ReportRow, o: { confirmOn: boolean; filesOn: boolean }) =>
  o.filesOn && (r.needFile || (!o.confirmOn && r.needReceipt)) && !r.hasFiles;

/**
 * Пометка строки «Отметить сданными» (прототип v191 `submitDlg`): «нужен файл» — без «Нет суммы» и «Нет оплаты»
 * и не в их числах, такой отчёт сдают из карточки; «Нет оплаты» — сумма больше 0 без оплаты, «Нет суммы» —
 * суммы нет (при «Сдаче только после оплаты» такие не отмечаются — их пропускает сервер).
 */
export const batchRowMark = (
  r: ReportRow,
  o: { confirmOn: boolean; filesOn: boolean; payFirst: boolean },
): 'file' | 'pay' | 'sum' | null =>
  rowNeedsFile(r, o)
    ? 'file'
    : payFirstNeedsPay(r, o.payFirst)
      ? 'pay'
      : payFirstNeedsSum(r, o.payFirst)
        ? 'sum'
        : null;

/** Квитанция обязательна, а файлов нет: массово не подтверждается (прототип needRcpt). */
export const rowNeedsReceipt = (r: ReportRow, o: { filesOn: boolean }) =>
  o.filesOn && r.needReceipt && !r.hasFiles;

interface BatchProps {
  rows: readonly ReportRow[];
  confirmOn: boolean;
  filesOn: boolean;
  open: boolean;
  onClose: () => void;
  /** После действия: снять галочки, перечитать списки. */
  onDone: () => void;
}

/**
 * «Отметить сданными: N» (прототип submitDlg, несколько отчётов): одна дата сдачи; сумма к уплате —
 * в строке каждого отчёта с уплатой; отчёты, где файл при сдаче обязателен, а файлов нет, помечены
 * «нужен файл» и не отмечаются — их сдают из карточки.
 */
export function ReportBatchSubmitDialog({
  rows,
  confirmOn,
  filesOn,
  payFirst,
  open,
  onClose,
  onDone,
  shutWhy,
}: BatchProps & {
  payFirst: boolean;
  /** Почему отчёт закрытого месяца не сдать (версия 229, Н6): строка остаётся с причиной и пропускается. */
  shutWhy: (r: ReportRow) => string;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [date, setDate] = useState(todayBishkek);
  const [dateError, setDateError] = useState<string | undefined>();
  const [sums, setSums] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      rows.map((r) => [r.id, r.amount === null ? '' : formatSom(r.amount, 'auto')]),
    ),
  );
  const [busy, setBusy] = useState(false);
  // Сумму «Нет суммы» можно вписать в таблице (прототип v190 subNoSum, subNeedPay).
  const mark = (r: ReportRow) => batchRowMark(r, { confirmOn, filesOn, payFirst });
  const needFile = (r: ReportRow) => mark(r) === 'file';
  const closed = (r: ReportRow) => !!shutWhy(r);
  const skip = rows.filter((r) => needFile(r) && !closed(r)).length;
  const shut = rows.filter(closed);
  const needSum = (r: ReportRow) => mark(r) === 'sum';
  const needPay = (r: ReportRow) => mark(r) === 'pay';
  const noSum = rows.filter((r) => needSum(r) && !closed(r)).length;
  const unpaid = rows.filter((r) => needPay(r) && !closed(r)).length;

  const submit = async () => {
    if (!date || date > todayBishkek()) return setDateError(t('err.submit_date_invalid'));
    const go = rows.filter((r) => !needFile(r) && !closed(r));
    if (!go.length && shut.length)
      return void toast(shutWhy(shut[0]!), { bad: true, icon: 'lock' });
    if (!go.length)
      return void toast(t('report.submit.all_need_file'), { bad: true, icon: 'alert' });
    const items = go.map((r) => {
      const n = reportHasAmount(r.act) ? parseSom(sums[r.id] ?? '') : null;
      return {
        id: r.id,
        version: r.version,
        amount: n !== null && n >= 0 && n !== r.amount ? n : null,
      };
    });
    setBusy(true);
    const res = await callApi(() => api.api.reports.submit.$post({ json: { date, items } }));
    setBusy(false);
    const out = res.ok ? ReportBatchSubmitResult.safeParse(res.data) : null;
    if (!res.ok) {
      if (fieldOf(res.error.details) === 'date') return setDateError(errorText(res.error));
      onDone();
      return void toast(errorText(res.error), { bad: true });
    }
    if (!out?.success) return void toast(t('err.unknown'), { bad: true });
    onDone();
    onClose();
    const { done, skipped, skippedFile, skippedPay, skippedSum, skippedShut } = out.data;
    const missed = skippedFile + skip + skipped;
    const closedCount = shut.length + skippedShut;
    if (!done)
      return void toast(t(batchNoneKey(missed, skippedSum, skippedPay, closedCount)), {
        bad: true,
        icon: 'alert',
      });
    toast(
      batchDoneText(t, { done, missed, noSum: skippedSum, unpaid: skippedPay, shut: closedCount }),
      {
        icon: 'send',
      },
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('report.submit.title_many', { n: rows.length })}
      sub={t('report.submit.sub_many')}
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
      <div className="flex flex-col gap-3.5" data-report-batch-submit="">
        <FormGrid>
          <Field id={`${id}-date`} label={t('report.submit.date')} required error={dateError}>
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
                  setDateError(undefined);
                }}
              />
            )}
          </Field>
        </FormGrid>
        {noSum ? (
          <Note tone="warn" icon="coins">
            {t('report.pay_first.no_sum_note', {
              n: t(`report.count.${pluralForm(noSum)}`, { n: noSum }),
            })}
          </Note>
        ) : null}
        {unpaid ? (
          <Note tone="warn" icon="lock">
            {t('report.pay_first.batch_note', {
              n: t(`report.count.${pluralForm(unpaid)}`, { n: unpaid }),
            })}
          </Note>
        ) : null}
        {shut.length ? (
          <Note tone="warn" icon="lock">
            {t('report.submit.shut_note', { n: shut.length, why: shutWhy(shut[0]!) })}
          </Note>
        ) : null}
        {skip ? <Note tone="warn">{t('report.submit.need_file_note', { n: skip })}</Note> : null}
        <MiniTable
          label={t('report.submit.title_many', { n: rows.length })}
          empty=""
          columns={[
            { key: 'cp', label: t('report.submit.col_cp') },
            { key: 'report', label: t('report.submit.col_report') },
            { key: 'period', label: t('report.submit.col_period') },
            { key: 'amount', label: t('report.submit.col_amount'), numeric: true, width: 150 },
          ]}
          rows={rows.map((r) => ({
            key: r.id,
            cells: {
              cp: r.contractor.name,
              report: (
                <span className="inline-flex flex-wrap items-center gap-1">
                  {r.type.shortName}
                  {closed(r) ? (
                    <Pill tone="warn" size="sm" icon="lock">
                      {t('report.bulk.why_shut')}
                    </Pill>
                  ) : needPay(r) ? (
                    <Pill tone="warn" size="sm" icon="lock">
                      {t('report.pay_first.pill')}
                    </Pill>
                  ) : needSum(r) ? (
                    <Pill tone="warn" size="sm" icon="coins">
                      {t('report.pay_first.no_sum_pill')}
                    </Pill>
                  ) : null}
                  {needFile(r) && !closed(r) ? (
                    <Pill tone="warn" size="sm" icon="clip">
                      {t('report.submit.need_file_pill')}
                    </Pill>
                  ) : null}
                </span>
              ),
              period: r.periodLabel,
              amount: closed(r) ? (
                <span className="text-faint">{r.amount === null ? '—' : formatSom(r.amount)}</span>
              ) : needFile(r) ? (
                <span className="text-faint">{t('report.submit.from_card')}</span>
              ) : reportHasAmount(r.act) ? (
                <input
                  type="text"
                  inputMode="decimal"
                  data-batch-amount={r.id}
                  aria-label={t('report.submit.col_amount')}
                  className={`${inputClass()} max-w-[130px] text-right tabular-nums md:ml-auto`}
                  value={sums[r.id] ?? ''}
                  onChange={(e) => setSums((s) => ({ ...s, [r.id]: e.target.value }))}
                />
              ) : (
                <span className="text-faint">{t('report.submit.no_amount')}</span>
              ),
            },
          }))}
        />
      </div>
    </Modal>
  );
}

/** Скобки из комментария убираются, как в прототипе: комментарий пишется в историю в скобках. */
export const cleanNote = (s: string) => s.trim().replace(/[()]/g, '');

/**
 * «Подтвердить сдачу: N» во вкладке «Ожидают подтверждения» (прототип repConfDlg, несколько отчётов):
 * свои сданные и не ждущие подтверждения не подтверждаются (сколько — подсказкой); отчётам, которым
 * нужна квитанция, а файлов нет, — пометка «нужна квитанция», они подтверждаются из карточки.
 */
export function ReportBatchConfirmDialog({
  rows,
  skipped,
  filesOn,
  total,
  open,
  onClose,
  onDone,
}: Omit<BatchProps, 'confirmOn'> & { skipped: number; total: number }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const needReceipt = (r: ReportRow) => rowNeedsReceipt(r, { filesOn });
  const noReceipt = rows.filter(needReceipt).length;

  const submit = async () => {
    const go = rows.filter((r) => !needReceipt(r));
    if (!go.length)
      return void toast(t('report.confirm.all_need_receipt'), { bad: true, icon: 'alert' });
    setBusy(true);
    const res = await callApi(() =>
      api.api.reports.confirm.$post({
        json: { note: cleanNote(note), items: go.map((r) => ({ id: r.id, version: r.version })) },
      }),
    );
    setBusy(false);
    const out = res.ok ? ReportBatchResult.safeParse(res.data) : null;
    onDone();
    if (!res.ok) return void toast(errorText(res.error), { bad: true });
    if (!out?.success) return void toast(t('err.unknown'), { bad: true });
    onClose();
    const { done, skippedFile } = out.data;
    const missed = skippedFile + noReceipt;
    if (!done)
      return void toast(t(missed ? 'report.confirm.all_need_receipt' : 'report.confirm.none'), {
        bad: true,
        icon: 'alert',
      });
    toast(
      missed
        ? t('report.confirm.done_many_skip', { n: done, m: missed })
        : t('report.confirm.done_many', { n: done }),
      { icon: 'check' },
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      dirty={note !== ''}
      title={t('report.confirm.title_many', { n: rows.length })}
      sub={t('report.confirm.sub_many')}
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
      <div className="flex flex-col gap-3.5" data-report-batch-confirm="">
        <MiniTable
          label={t('report.confirm.title_many', { n: rows.length })}
          empty=""
          columns={[
            { key: 'cp', label: t('report.submit.col_cp') },
            { key: 'report', label: t('report.submit.col_report') },
            { key: 'period', label: t('report.submit.col_period') },
            { key: 'by', label: t('report.submit.col_by') },
            { key: 'wait', label: t('report.submit.col_wait'), numeric: true },
          ]}
          rows={rows.map((r) => ({
            key: r.id,
            cells: {
              cp: r.contractor.name,
              report: (
                <span className="inline-flex flex-wrap items-center gap-1">
                  {r.type.shortName}
                  {needReceipt(r) ? (
                    <Pill tone="warn" size="sm" icon="clip">
                      {t('report.confirm.receipt_pill')}
                    </Pill>
                  ) : null}
                </span>
              ),
              period: r.periodLabel,
              by: r.submittedBy?.shortName ?? r.responsible?.shortName ?? '—',
              wait: String(r.waitDays ?? 0),
            },
          }))}
        />
        {skipped ? <Note>{t('report.confirm.skip', { n: skipped, m: total })}</Note> : null}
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
        </FormGrid>
        {noReceipt ? (
          <Note tone="warn">{t('report.confirm.receipt_note', { n: noReceipt })}</Note>
        ) : null}
      </div>
    </Modal>
  );
}
