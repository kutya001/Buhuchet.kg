'use client';

import { formatSom, formatSomWithUnit, monthLabel, parseSom } from '@buhuchet/domain';
import {
  FeeOffSaved,
  FeeOwnSaved,
  isRecordChanged,
  type ContractorFees,
  type FeeImpactRequest,
} from '@buhuchet/shared';
import {
  CheckRow,
  Field,
  FormFooter,
  Hint,
  FormGrid,
  Icon,
  iconButtonClass,
  inputClass,
  MenuItems,
  Modal,
  Note,
  Popover,
  RecordChangedNotice,
  Tag,
  useToast,
  type MenuItem,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useTasksRefresh } from '../tasks/tasks-data';
import { FeeImpactBox, useFeeImpact } from './fee-impact';
import { feeOffPreviewQuery, markFeeOff, markFeeOwn, useFeesRefresh } from './fees-data';

/*
 * Месяц без обслуживания и своя сумма за месяц (доработки 10.12.2026, параметры оплаты, блок 3; прототип v202
 * modules/fee-month.js): меню «…» строки месяца во вкладке «Обслуживание» (`feeMonMenu`), окна «Без
 * обслуживания в этом месяце» / «Вернуть обслуживание за этот месяц» (`feeOffDlg`), «Месяцы без
 * обслуживания» (`feeOffListDlg`), «Своя сумма за этот месяц» / «Вернуть сумму по ставке» (`feeOwnDlg`). Деньги
 * («Что изменится») и отчёты с задачами считает сервер; права, область и правила месяца он проверяет ещё раз.
 */

type FeeMonth = ContractorFees['months'][number];

/** Что открыть из меню месяца. */
export type FeeMonthAction =
  { kind: 'off'; month: string; on: boolean } | { kind: 'own'; month: string; rate: boolean };

/**
 * Пункты меню «…» месяца (прототип `feeMonMenu`); пусто — нет прав, сообщение о правах. «Без обслуживания» —
 * только у месяца из окна «Месяцы без обслуживания» (обслуживаемый, не дальше 12 месяцев вперёд): у месяца
 * внутри приостановки пункта нет (ТЗ, блок 3, пункт 1).
 */
export function feeMonthMenuItems(
  t: Translate,
  f: Pick<ContractorFees, 'canOff' | 'canOwn' | 'offList'>,
  m: Pick<FeeMonth, 'month' | 'mark' | 'ownOk'>,
): (MenuItem & { action: FeeMonthAction })[] {
  const out: (MenuItem & { action: FeeMonthAction })[] = [];
  if (f.canOff && (m.mark === 'off' || f.offList?.some((x) => x.month === m.month)))
    out.push(
      m.mark === 'off'
        ? {
            id: 'back',
            label: t('fee.month.back'),
            icon: 'play',
            action: { kind: 'off', month: m.month, on: false },
          }
        : {
            id: 'off',
            label: t('fee.month.off'),
            sub: t('fee.month.off_sub'),
            icon: 'pause',
            action: { kind: 'off', month: m.month, on: true },
          },
    );
  if (m.ownOk)
    out.push({
      id: 'own',
      label: t(m.mark === 'own' ? 'fee.month.own_edit' : 'fee.month.own'),
      icon: 'edit',
      action: { kind: 'own', month: m.month, rate: false },
    });
  if (m.mark === 'own' && f.canOwn)
    out.push({
      id: 'rate',
      label: t('fee.month.own_rate'),
      icon: 'refresh',
      action: { kind: 'own', month: m.month, rate: true },
    });
  return out;
}

/** Кнопка «…» строки месяца с меню действий. */
export function FeeMonthMenu({
  f,
  m,
  onPick,
}: {
  f: ContractorFees;
  m: FeeMonth;
  onPick: (a: FeeMonthAction) => void;
}) {
  const t = useT();
  const toast = useToast();
  const items = feeMonthMenuItems(t, f, m);
  const label = t('fee.month.menu_label', { month: monthLabel(m.month) });
  if (!items.length)
    return (
      <button
        type="button"
        data-fee-month-menu={m.month}
        className={iconButtonClass('sm')}
        title={t('fee.month.menu')}
        aria-label={label}
        onClick={() => toast(t('fee.month.no_rights'), { bad: true, icon: 'lock' })}
      >
        <Icon name="more" size="sm" />
      </button>
    );
  return (
    <Popover
      label={label}
      role="menu"
      placement="bottom-end"
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          data-fee-month-menu={m.month}
          className={iconButtonClass('sm')}
          title={t('fee.month.menu')}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={id}
          onClick={toggle}
        >
          <Icon name="more" size="sm" />
        </button>
      )}
    >
      {(close) => (
        <div data-fee-month-items={m.month} className="flex min-w-[260px] flex-col p-1">
          <MenuItems
            items={items}
            onSelect={(id) => {
              close();
              const hit = items.find((x) => x.id === id);
              if (hit) onPick(hit.action);
            }}
          />
        </div>
      )}
    </Popover>
  );
}

/** Ответ сервера с полем ошибки: под полем причины или суммы, иначе — сообщением. */
const errorField = (error: { details?: unknown }) =>
  (error.details as { field?: string } | undefined)?.field;

/**
 * Сообщение после «Без обслуживания…» / «Вернуть обслуживание…» (прототип `feeOffDlg`): месяц и сколько
 * отчётов стали «Не требуется» или снова к сдаче.
 */
export function feeOffDoneText(
  t: Translate,
  month: string,
  on: boolean,
  saved: FeeOffSaved | null,
  withReports = false,
) {
  const label = monthLabel(month);
  if (saved && !saved.changed) return t('fee.off.none');
  if (on) {
    // Прототип v209 `feeOffRTxt`: «…, удалено отчётов «К сдаче»: N, отчётов «Не требуется»: N, отчёты создаются».
    const base = saved?.notRequired
      ? t('fee.off.done_on_n', { month: label, n: saved.notRequired })
      : t('fee.off.done_on', { month: label });
    const extra = [
      saved?.deleted ? t('fee.off.done_del', { n: saved.deleted }) : '',
      withReports ? t('fee.off.done_rep') : '',
    ].filter(Boolean);
    return extra.length ? `${base}, ${extra.join(', ')}` : base;
  }
  return saved?.restored
    ? t('fee.off.done_off_n', { month: label, n: saved.restored })
    : t('fee.off.done_off', { month: label });
}

/** Отчётов в подсказке окна — не больше (прототип `reps.slice(0,6)` и «…»). */
const REPORTS_SHOWN = 6;

const reportNames = (names: readonly string[]) =>
  names.length
    ? ` (${names.slice(0, REPORTS_SHOWN).join(', ')}${names.length > REPORTS_SHOWN ? '…' : ''})`
    : '';

/** Галочки «Отчёты этого месяца» новых отметок: `rep` — «Не создавать отчёты», `del` — «Удалить уже созданные». */
interface FeeOffRep {
  rep: boolean;
  del: boolean;
}

/**
 * Блок «Отчёты этого месяца» (доработки 11.12.2026, отчёты месяца без обслуживания, П1–П3; прототип v209
 * `feeOffBox`): «Не создавать отчёты за этот месяц» (отмечена) и «Удалить уже созданные отчёты: N» (снята, только
 * при первой; N — отчёты «К сдаче» без движения, `droppable` null — ещё считается).
 */
function FeeOffReportsBox({
  value,
  droppable,
  onChange,
}: {
  value: FeeOffRep;
  droppable: number | null;
  onChange: (v: FeeOffRep) => void;
}) {
  const t = useT();
  return (
    <div
      className="flex flex-col gap-1 rounded-[8px] border border-line px-3 py-2"
      data-fee-off-rep-box=""
    >
      <b className="text-[13px]">{t('fee.off.rep.title')}</b>
      <CheckRow
        kind="check"
        compact
        plain
        checked={value.rep}
        data-fee-off-rep=""
        onChange={(rep) => onChange({ rep, del: rep && value.del })}
        label={t('fee.off.rep.skip')}
      />
      {droppable ? (
        <CheckRow
          kind="check"
          compact
          plain
          checked={value.rep && value.del}
          disabled={!value.rep}
          data-fee-off-del=""
          onChange={(del) => onChange({ ...value, del })}
          label={t('fee.off.rep.del', { n: droppable })}
        >
          <Hint>{t('fee.off.rep.del_hint')}</Hint>
        </CheckRow>
      ) : droppable === 0 ? (
        <span className="text-[12px] text-muted" data-fee-off-del-none="">
          {t('fee.off.rep.del_none')}
        </span>
      ) : null}
      {value.rep ? null : (
        <span className="text-[12px] text-muted" data-fee-off-rep-hint="">
          {t('fee.off.rep.on_hint')}
        </span>
      )}
    </div>
  );
}

/** Поля запроса по галочкам: снятая «Не создавать» — `reports: false`. */
const repRequest = (v: FeeOffRep) => ({ reports: v.rep, drop: v.rep && v.del });

/** «Без обслуживания в этом месяце» (`on`) и «Вернуть обслуживание за этот месяц». */
export function FeeOffDialog({
  fees,
  month,
  on,
  open,
  onClose,
}: {
  fees: ContractorFees;
  month: string;
  on: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFeesRefresh();
  const tasks = useTasksRefresh();
  const id = useId();
  const cp = fees.contractor;
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const impact = useFeeImpact(cp.id, { changes: [{ type: 'off', month, on }] });
  const preview = useQuery({ ...feeOffPreviewQuery(cp.id, [{ month, on: true }]), enabled: on });
  const paid = fees.months.find((m) => m.month === month)?.paid ?? 0;
  const [rep, setRep] = useState<FeeOffRep>({ rep: true, del: false });

  const save = async () => {
    const why = reason.trim();
    if (!why) return setError(t('err.fee_mark_reason_required'));
    setBusy(true);
    const res = await markFeeOff(cp.id, {
      months: [{ month, on }],
      reason: why,
      ...(on ? repRequest(rep) : {}),
    });
    setBusy(false);
    if (res.ok) {
      const saved = FeeOffSaved.safeParse(res.data);
      refresh();
      tasks();
      onClose();
      return void toast(feeOffDoneText(t, month, on, saved.success ? saved.data : null, on && !rep.rep));
    }
    const message = errorText(res.error);
    if (errorField(res.error) === 'reason') return setError(message);
    toast(message, { bad: true });
  };

  // Предпросмотр считает с «удалить»: без галочки удаляемые тоже получат «Не требуется».
  const p = preview.data;
  const del = rep.rep && rep.del ? (p?.deletedReports ?? []) : [];
  const na = !rep.rep ? [] : rep.del ? (p?.reports ?? []) : [...(p?.deletedReports ?? []), ...(p?.reports ?? [])];
  const delN = rep.rep && rep.del ? (p?.deleted ?? 0) : 0;
  const naN = !p || !rep.rep ? 0 : p.notRequired + (rep.del ? 0 : (p.deleted ?? 0));
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t(on ? 'fee.month.off' : 'fee.month.back')}
      sub={`${cp.name} · ${monthLabel(month)}`}
      dirty={!!reason}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-fee-off-ok"
          label={t('btn.save')}
          busy={busy}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-fee-off-dialog={on ? 'on' : 'off'}>
        <FormGrid>
          <Field id={`${id}-month`} label={t('fee.off.month')}>
            {(control) => (
              <input
                {...control}
                type="text"
                disabled
                className={inputClass()}
                value={monthLabel(month)}
              />
            )}
          </Field>
          <Field id={`${id}-reason`} label={t('fee.off.reason')} required full error={error}>
            {(control) => (
              <input
                {...control}
                type="text"
                data-fee-off-reason=""
                maxLength={500}
                placeholder={t(on ? 'fee.off.reason_ph_on' : 'fee.off.reason_ph_off')}
                className={inputClass()}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(undefined);
                }}
              />
            )}
          </Field>
        </FormGrid>
        {on ? (
          <FeeOffReportsBox value={rep} droppable={p ? (p.deleted ?? 0) : null} onChange={setRep} />
        ) : null}
        <FeeImpactBox impact={impact.data} failed={impact.isError} />
        <Note>
          {on ? (
            <span data-fee-off-note="">
              {t('fee.off.note_status')}{' '}
              {paid ? `${t('fee.off.note_paid', { amount: formatSomWithUnit(paid) })} ` : ''}
              {rep.rep ? (
                <>
                  {delN ? (
                    <>
                      {t('fee.off.note_deleted')} <b data-fee-off-deleted="">{delN}</b>
                      {reportNames(del)};{' '}
                    </>
                  ) : null}
                  {t('fee.off.note_reports')}{' '}
                  <b data-fee-off-reports="">{p ? naN : '…'}</b>
                  {reportNames(na)};{' '}
                </>
              ) : (
                `${t('fee.off.note_created')} `
              )}
              {t('fee.off.note_tasks')}{' '}
              <b data-fee-off-tasks="">{p ? p.cancelled : '…'}</b>.
              {rep.rep ? ` ${t('fee.off.note_kept')}` : ''}
            </span>
          ) : (
            t('fee.off.note_back')
          )}
        </Note>
      </div>
    </Modal>
  );
}

/** «Месяцы без обслуживания»: галочки с начала обслуживания до 12 месяцев вперёд (прототип `feeOffListDlg`). */
export function FeeOffListDialog({
  fees,
  open,
  onClose,
}: {
  fees: ContractorFees;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFeesRefresh();
  const tasks = useTasksRefresh();
  const id = useId();
  const cp = fees.contractor;
  const list = fees.offList ?? [];
  const [sel, setSel] = useState(() => new Set(list.filter((x) => x.off).map((x) => x.month)));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // Изменённые месяцы — по порядку, от ранних к поздним.
  const changes = list
    .filter((x) => sel.has(x.month) !== x.off)
    .map((x) => ({ month: x.month, on: sel.has(x.month) }))
    .reverse();
  const request: FeeImpactRequest | null = changes.length
    ? { changes: changes.map((x) => ({ type: 'off' as const, ...x })) }
    : null;
  const impact = useFeeImpact(cp.id, request);
  // Новые отметки — с галочками «Отчёты этого месяца» (доработки 11.12.2026, П1–П3; прототип `feeOffListDlg`).
  const added = changes.filter((x) => x.on);
  const [rep, setRep] = useState<FeeOffRep>({ rep: true, del: false });
  const preview = useQuery({
    ...feeOffPreviewQuery(cp.id, added.length ? added : [{ month: '', on: true }]),
    enabled: added.length > 0,
  });

  const save = async () => {
    if (!changes.length) return onClose();
    const why = reason.trim();
    if (!why) return setError(t('err.fee_mark_reason_required'));
    setBusy(true);
    const res = await markFeeOff(cp.id, {
      months: changes,
      reason: why,
      ...(added.length ? repRequest(rep) : {}),
    });
    setBusy(false);
    if (res.ok) {
      const saved = FeeOffSaved.safeParse(res.data);
      refresh();
      tasks();
      onClose();
      return void toast(
        t('fee.offs.done', { n: saved.success ? saved.data.changed : changes.length }),
      );
    }
    const message = errorText(res.error);
    if (errorField(res.error) === 'reason') return setError(message);
    toast(message, { bad: true });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t('fee.btn.off_list')}
      sub={cp.name}
      dirty={changes.length > 0 || !!reason}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-fee-offs-ok"
          label={t('btn.save')}
          busy={busy || !changes.length}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-fee-offs-dialog={cp.id}>
        <Note>{t('fee.offs.note')}</Note>
        <div
          className="max-h-[300px] overflow-auto rounded-[8px] border border-line px-1"
          data-fee-offs=""
        >
          {list.map((x) => (
            <CheckRow
              key={x.month}
              kind="check"
              compact
              plain
              checked={sel.has(x.month)}
              data-fee-offs-month={x.month}
              onChange={(checked) =>
                setSel((s) => {
                  const next = new Set(s);
                  if (checked) next.add(x.month);
                  else next.delete(x.month);
                  return next;
                })
              }
              label={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {monthLabel(x.month)}
                  {x.off ? <Tag>{t('fee.offs.now_off')}</Tag> : null}
                  {x.own ? <Tag>{t('fee.months.own')}</Tag> : null}
                </span>
              }
            />
          ))}
        </div>
        <FormGrid>
          <Field id={`${id}-reason`} label={t('fee.off.reason')} required full error={error}>
            {(control) => (
              <input
                {...control}
                type="text"
                data-fee-offs-reason=""
                maxLength={500}
                className={inputClass()}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(undefined);
                }}
              />
            )}
          </Field>
        </FormGrid>
        {added.length ? (
          <FeeOffReportsBox
            value={rep}
            droppable={preview.data ? (preview.data.deleted ?? 0) : null}
            onChange={setRep}
          />
        ) : null}
        {changes.length ? (
          <FeeImpactBox
            impact={impact.data}
            failed={impact.isError}
            note={
              added.length
                ? `${t('fee.offs.changed_n', { n: changes.length })} ${t(
                    !rep.rep ? 'fee.offs.rep_on' : rep.del ? 'fee.offs.rep_del' : 'fee.offs.rep_na',
                  )}`
                : t('fee.offs.changed', { n: changes.length })
            }
          />
        ) : null}
      </div>
    </Modal>
  );
}

/** «Своя сумма за этот месяц», «Изменить свою сумму» и «Вернуть сумму по ставке» (`rate`). */
export function FeeOwnDialog({
  fees,
  month,
  rate,
  open,
  onClose,
}: {
  fees: ContractorFees;
  month: string;
  rate: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useFeesRefresh();
  const id = useId();
  const cp = fees.contractor;
  const m = fees.months.find((x) => x.month === month);
  const own = m?.mark === 'own' ? m.markInfo : null;
  const [amount, setAmount] = useState(() => (own && m ? formatSom(m.charge, 'auto') : ''));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; reason?: string }>({});
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const sum = parseSom(amount);
  const valid = rate || (sum !== null && sum >= 0);
  const impact = useFeeImpact(
    cp.id,
    valid ? { changes: [{ type: 'own', month, amount: rate ? null : sum }] } : null,
  );
  const tariff =
    [...fees.tariffs]
      .filter((x) => x.from <= month)
      .sort((a, b) => (a.from < b.from ? 1 : -1))[0] ?? null;
  const byRate = t('fee.own.by_rate', {
    amount: formatSomWithUnit(m?.byRate ?? 0),
    per: tariff ? t(tariff.period === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month') : '',
  }).trim();

  const save = async () => {
    // Сначала сумма, потом причина (прототип `feeOwnDlg`).
    if (!rate && (sum === null || sum < 0))
      return setErrors({ amount: t('err.fee_mark_amount_required') });
    const why = reason.trim();
    if (!why) return setErrors({ reason: t('err.fee_mark_reason_required') });
    setBusy(true);
    const res = await markFeeOwn(cp.id, {
      month,
      amount: rate ? null : sum,
      reason: why,
      version: own?.version ?? null,
    });
    setBusy(false);
    if (res.ok) {
      const saved = FeeOwnSaved.safeParse(res.data);
      refresh();
      onClose();
      if (saved.success && !saved.data.changed) return void toast(t('fee.tedit.none'));
      return void toast(
        rate
          ? t('fee.own.done_rate')
          : t('fee.own.done', { month: monthLabel(month), amount: formatSomWithUnit(sum ?? 0) }),
      );
    }
    if (isRecordChanged(res.error)) return setChanged(true);
    const message = errorText(res.error);
    const field = errorField(res.error);
    if (field === 'amount' || field === 'reason') return setErrors({ [field]: message });
    toast(message, { bad: true });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t(rate ? 'fee.month.own_rate' : 'fee.month.own')}
      sub={`${cp.name} · ${monthLabel(month)}`}
      dirty={!!reason}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-fee-own-ok"
          label={t('btn.save')}
          busy={busy || changed}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-fee-own-dialog={rate ? 'rate' : 'set'}>
        {changed ? (
          <div data-fee-own-changed="">
            <RecordChangedNotice
              message={t('err.record_changed')}
              reloadLabel={t('form.reload')}
              onReload={() => {
                setChanged(false);
                refresh();
                onClose();
              }}
            />
          </div>
        ) : null}
        <FormGrid>
          <Field id={`${id}-month`} label={t('fee.off.month')} hint={byRate}>
            {(control) => (
              <input
                {...control}
                type="text"
                disabled
                className={inputClass()}
                value={monthLabel(month)}
              />
            )}
          </Field>
          {rate ? null : (
            <Field
              id={`${id}-amount`}
              label={t('fee.own.amount')}
              required
              hint={t('fee.own.amount_hint')}
              error={errors.amount}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  inputMode="decimal"
                  data-fee-own-amount=""
                  className={`${inputClass()} tabular-nums`}
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setErrors((x) => ({ ...x, amount: undefined }));
                  }}
                />
              )}
            </Field>
          )}
          <Field
            id={`${id}-reason`}
            label={t('fee.off.reason')}
            required
            full
            error={errors.reason}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                data-fee-own-reason=""
                maxLength={500}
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
        <FeeImpactBox impact={impact.data} failed={impact.isError} />
        <Note>{`${t(rate ? 'fee.own.note_rate' : 'fee.own.note')} ${t('fee.own.note_pays')}`}</Note>
      </div>
    </Modal>
  );
}
