'use client';

import {
  addMonths,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  FIRM_NOTE_MAX,
  FIRM_SPREAD_MAX,
  monthLabel,
  monthOf,
  parseSom,
  pluralForm,
  type IsoDate,
  type YearMonth,
} from '@buhuchet/domain';
import {
  FirmExpensePaid,
  FirmSaved,
  isRecordChanged,
  type FirmExpenseCard,
  type FirmForm,
} from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  ConfirmDialog,
  Field,
  FormGrid,
  Hint,
  Icon,
  HelpTip,
  KeyValues,
  linkButtonClass,
  MiniTable,
  Modal,
  Note,
  Pill,
  RecordChangedNotice,
  Tag,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { AttachFilesInput } from '../../files/gdrive';
import { RecordFiles } from '../../files/record-files';
import { OpHistoryFold } from '../../finance/op-window-parts';
import { useErrorText, useT } from '../../l10n/provider';
import type { ApiErrorLike, Translate } from '../../l10n/translate';
import { useRequestKey } from '../../money/request-key';
import { pickedMoneyFilesProblem, uploadMoneyFiles } from '../../money/tax-data';
import { useShell } from '../../shell/context';
import {
  createExpense,
  editExpense,
  firmExpenseQuery,
  firmFormQuery,
  payExpense,
  useMgmtRefresh,
} from '../money-data';
import {
  firmHistoryItems,
  FirmFormModal,
  SelectField,
  TextField,
  todayBishkek,
  useAsk,
  useFirmFail,
  WindowState,
  type FieldErrors,
} from './parts';
import type { MoneyWindows } from './windows';

/* Окна расхода фирмы (прототип v229 mgmt-money.js: maExpDlg, maExpCard, maExpPayDlg, maDelAsk). */

/** Чем заполнить окно «Расход»: из поставщика, календаря, повтора. */
export interface ExpensePreset {
  amount?: number;
  categoryId?: string;
  supplierId?: string;
  account?: string;
  date?: IsoDate;
  note?: string;
  /** «За какой месяц» — иначе месяц даты. */
  month?: YearMonth;
  /** «Ещё не оплачен»: счёт поставщика. */
  unpaid?: boolean;
  /** Платёж из календаря: его номер и раз. */
  recurring?: { id: string; key: string };
  title?: string;
  sub?: string;
  /** Подсказка под суммой. */
  hint?: string;
}

const NEW = '+';
/** Месяцы поля «За какой месяц»: два вперёд, год назад, не раньше начала учёта. */
export function expenseMonths(today: IsoDate, start: YearMonth, extra?: YearMonth): YearMonth[] {
  const now = monthOf(today);
  const list: YearMonth[] = [];
  for (let k = 2; k >= -12; k--) {
    const m = addMonths(now, k);
    if (m >= start) list.push(m);
  }
  if (extra && !list.includes(extra)) list.push(extra);
  return list.length ? list : [now];
}

/** «На счёте … по учёту …»: денег фирмы меньше, чем сумма. Пусто — хватает. */
export function lackText(
  t: Translate,
  accounts: FirmForm['accounts'],
  key: string,
  amount: number,
): string {
  const a = accounts.find((x) => x.key === key);
  if (!a || amount <= a.balance) return '';
  return t('ma.exp.lack_text', {
    account: a.name,
    balance: formatSomWithUnit(a.balance),
    after: formatSomWithUnit(a.balance - amount),
  });
}

type ExpField = 'sum' | 'cat' | 'sup' | 'supname' | 'due' | 'acc' | 'date' | 'month' | 'files';
const EXP_FIELDS: Readonly<Record<string, ExpField>> = {
  firm_category_invalid: 'cat',
  firm_supplier_invalid: 'sup',
  firm_supplier_required: 'sup',
  firm_supplier_advance: 'sup',
  firm_account_invalid: 'acc',
  firm_future: 'date',
  firm_before_start: 'date',
  month_closed: 'month',
  mgmt_month_closed: 'month',
  firm_less_paid: 'sum',
};

export function ExpenseDialog({
  preset,
  card,
  open,
  onClose,
}: {
  preset: ExpensePreset;
  /** «Изменить расход». */
  card?: FirmExpenseCard;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const form = useQuery({ ...firmFormQuery, enabled: open });
  if (!form.data)
    return (
      <Modal
        open={open}
        onClose={onClose}
        size="mid"
        title={t(card ? 'ma.exp.edit_title' : 'ma.exp.title')}
      >
        <WindowState error={form.error} />
      </Modal>
    );
  return <ExpenseForm form={form.data} preset={preset} card={card} open={open} onClose={onClose} />;
}

function ExpenseForm({
  form,
  preset,
  card,
  open,
  onClose,
}: {
  form: FirmForm;
  preset: ExpensePreset;
  card?: FirmExpenseCard;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useMgmtRefresh();
  const { access } = useShell();
  const requestKey = useRequestKey(open);
  const id = useId();
  const { today } = form;
  const [st, setSt] = useState(() => ({
    sum: card
      ? formatSom(card.amount, 'auto')
      : preset.amount
        ? formatSom(preset.amount, 'auto')
        : '',
    cat: card?.category.id ?? preset.categoryId ?? '',
    acc: preset.account ?? (preset.recurring ? '' : (form.accounts[0]?.key ?? '')),
    date: (preset.date && preset.date <= today ? preset.date : today) as string,
    month: card?.month ?? preset.month ?? monthOf(preset.date ?? today),
    sup: card?.supplier?.id ?? preset.supplierId ?? '',
    supname: '',
    note: card?.note ?? preset.note ?? '',
    due: (card?.dueOn ?? '') as string,
    un: card ? !!card.dueOn : !!preset.unpaid,
    old: card?.beforeStart ?? false,
    spread: String(card?.spread ?? 1),
  }));
  const [picked, setPicked] = useState<File[]>([]);
  const [errors, setErrors] = useState<FieldErrors<ExpField>>({});
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [changed, setChanged] = useState(false);
  const { ask, show, hide } = useAsk();
  const fail = useFirmFail(EXP_FIELDS, setErrors);
  const canUpload = access.feature('files') && access.can('filesUpload');

  const set = (patch: Partial<typeof st>, ...clear: ExpField[]) => {
    setSt((s) => ({ ...s, ...patch }));
    setDirty(true);
    if (clear.length)
      setErrors((e) => ({ ...e, ...Object.fromEntries(clear.map((k) => [k, undefined])) }));
  };

  const categories = form.categories.filter((c) => !c.hidden || c.id === st.cat);
  const supplier = form.suppliers.find((s) => s.id === st.sup);

  const send = async (sure: { lack?: boolean; repeat?: boolean }) => {
    const n = parseSom(st.sum);
    const found: FieldErrors<ExpField> = {};
    if (!n || n <= 0) found.sum = t('ma.f.sum_bad');
    if (!st.cat) found.cat = t('ma.exp.category_pick');
    if (st.un && !st.sup) found.sup = t('ma.exp.supplier_bad');
    if (st.sup === NEW && !st.supname.trim()) found.supname = t('ma.sup.name_bad');
    if (st.un && !st.due) found.due = t('ma.exp.due_bad');
    if (!st.un && !card) {
      if (!st.date) found.date = t('ma.f.date_bad');
      else if (st.date > today) found.date = t('err.firm_future');
      else if (st.date < form.startsOn)
        found.date = t('err.firm_before_start', { date: formatDateRu(form.startsOn) });
      if (!st.acc) found.acc = t('ma.exp.account_bad');
    }
    const bad = pickedMoneyFilesProblem(t, errorText, picked);
    if (bad) found.files = bad;
    setErrors(found);
    if (Object.keys(found).length || !n) return;
    const common = {
      amount: n,
      categoryId: st.cat,
      month: st.month as YearMonth,
      supplierId: st.sup && st.sup !== NEW ? st.sup : null,
      ...(st.sup === NEW ? { supplierName: st.supname.trim() } : {}),
      note: st.note.trim(),
      spread: Number(st.spread) || 1,
    };
    if (card) {
      setBusy(true);
      const res = await editExpense(card.id, {
        ...common,
        version: card.version,
        dueOn: (st.due || null) as IsoDate | null,
      });
      setBusy(false);
      if (!res.ok) {
        if (isRecordChanged(res.error)) return setChanged(true);
        return fail(res.error);
      }
      refresh();
      onClose();
      return toast(t('ma.exp.done_edit'), { icon: 'check' });
    }
    const lack = st.un || sure.lack ? '' : lackText(t, form.accounts, st.acc, n);
    if (lack)
      return show({
        title: t('ma.exp.lack'),
        text: lack,
        ok: t('ma.exp.lack_ok'),
        run: () => void send({ ...sure, lack: true }),
      });
    setBusy(true);
    const res = await createExpense({
      ...common,
      ...(st.un
        ? { dueOn: st.due as IsoDate, beforeStart: st.old }
        : { pay: { account: st.acc, date: st.date as IsoDate } }),
      ...(preset.recurring ? { recurring: preset.recurring } : {}),
      repeatOk: !!sure.repeat,
      requestKey,
    });
    if (!res.ok) {
      setBusy(false);
      if (res.error.code === 'firm_repeat')
        return show({
          title: t('ma.exp.twice'),
          text: errorText(res.error),
          ok: t('ma.exp.twice_ok'),
          run: () => void send({ lack: true, repeat: true }),
        });
      return fail(res.error);
    }
    const saved = FirmSaved.parse(res.data);
    const failed = picked.length
      ? await uploadMoneyFiles(t, errorText, { kind: 'firm_expense', id: saved.id }, picked)
      : null;
    setBusy(false);
    refresh();
    onClose();
    if (failed) toast(failed, { bad: true });
    toast(
      st.un
        ? t('ma.exp.done_bill', { amount: formatSomWithUnit(n), date: formatDateRu(st.due) })
        : t('ma.exp.done', { amount: formatSomWithUnit(n) }),
      { icon: 'coins' },
    );
  };

  return (
    <FirmFormModal
      title={card ? t('ma.exp.edit_title') : (preset.title ?? t('ma.exp.title'))}
      sub={card ? card.category.name : (preset.sub ?? t('ma.exp.sub'))}
      open={open}
      onClose={onClose}
      ok={t(card ? 'btn.save' : 'ma.exp.ok')}
      busy={busy || changed}
      dirty={dirty || picked.length > 0}
      onOk={() => send({})}
    >
      {changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={() => {
            refresh();
            onClose();
          }}
        />
      ) : null}
      {card ? null : (
        <CheckRow
          data-ma-unpaid=""
          checked={st.un}
          onChange={(un) => set({ un }, 'sup', 'due', 'acc', 'date')}
          label={t('ma.exp.unpaid')}
        >
          <Hint>{t('ma.exp.unpaid_hint')}</Hint>
        </CheckRow>
      )}
      <FormGrid>
        <TextField
          id={id}
          name="sum"
          label={t('ma.f.sum')}
          value={st.sum}
          money
          required
          hint={preset.hint}
          error={errors.sum}
          onChange={(sum) => set({ sum }, 'sum')}
        />
        <SelectField
          id={id}
          name="cat"
          label={t('ma.exp.category')}
          value={st.cat}
          required
          options={[
            ['', t('ma.exp.category_pick')],
            ...categories.map((c) => [c.id, c.name] as const),
          ]}
          hint={t('ma.exp.category_hint')}
          error={errors.cat}
          onChange={(cat) => set({ cat }, 'cat')}
        />
        <SelectField
          id={id}
          name="sup"
          label={t(st.un ? 'ma.exp.supplier' : 'ma.exp.supplier_opt')}
          value={st.sup}
          required={st.un}
          options={[
            ['', t(st.un ? 'ma.exp.supplier_pick' : 'ma.exp.supplier_none')],
            ...form.suppliers.map((s) => [s.id, s.name] as const),
            [NEW, t('ma.exp.supplier_new')],
          ]}
          hint={
            supplier && supplier.advance > 0
              ? t('ma.exp.supplier_adv', { amount: formatSomWithUnit(supplier.advance) })
              : undefined
          }
          error={errors.sup}
          onChange={(sup) => set({ sup }, 'sup', 'supname')}
        />
        {st.sup === NEW ? (
          <TextField
            id={id}
            name="supname"
            label={t('ma.exp.supplier_name')}
            value={st.supname}
            required
            maxLength={200}
            hint={t('ma.exp.supplier_name_hint')}
            error={errors.supname}
            onChange={(supname) => set({ supname }, 'supname')}
          />
        ) : null}
        {st.un ? (
          <TextField
            id={id}
            name="due"
            type="date"
            label={t('ma.exp.due')}
            value={st.due}
            required
            error={errors.due}
            onChange={(due) => set({ due }, 'due')}
          />
        ) : card ? null : (
          <>
            <SelectField
              id={id}
              name="acc"
              label={t('ma.f.account')}
              value={st.acc}
              required
              options={[
                ...(st.acc ? [] : [['', t('ma.f.pick_account')] as const]),
                ...form.accounts.map((a) => [a.key, a.name] as const),
              ]}
              error={errors.acc}
              onChange={(acc) => set({ acc }, 'acc')}
            />
            <TextField
              id={id}
              name="date"
              type="date"
              max={today}
              label={t('ma.exp.pay_date')}
              value={st.date}
              required
              error={errors.date}
              onChange={(date) => set({ date }, 'date')}
            />
          </>
        )}
        <SelectField
          id={id}
          name="month"
          label={t('ma.exp.month')}
          value={st.month}
          required
          options={expenseMonths(today, monthOf(form.startsOn), st.month as YearMonth).map((m) => [
            m,
            monthLabel(m),
          ])}
          hint={t('ma.exp.month_hint')}
          error={errors.month}
          onChange={(month) => set({ month: month as YearMonth }, 'month')}
        />
        <SelectField
          id={id}
          name="spread"
          label={t('ma.exp.spread')}
          value={st.spread}
          options={[
            ['1', t('ma.exp.spread_no')],
            ...Array.from(
              { length: FIRM_SPREAD_MAX - 1 },
              (_, i) =>
                [String(i + 2), t(`ma.exp.spread_n.${pluralForm(i + 2)}`, { n: i + 2 })] as const,
            ),
          ]}
          tip={<HelpTip label={t('ma.exp.spread')} text={t('ma.exp.spread_tip')} />}
          onChange={(spread) => set({ spread })}
        />
        <SpreadNote
          amount={parseSom(st.sum)}
          months={Number(st.spread) || 1}
          month={st.month as YearMonth}
          unpaid={st.un}
        />
        <TextField
          id={id}
          name="note"
          label={t('ma.f.note')}
          value={st.note}
          full
          maxLength={FIRM_NOTE_MAX}
          onChange={(note) => set({ note })}
        />
        {card || !canUpload ? null : (
          <Field id={`${id}-files`} label={t('ma.exp.files')} full error={errors.files}>
            {(control) => (
              <AttachFilesInput
                control={control}
                attr="data-ma-files"
                what={t('ma.exp.title')}
                onPick={(files) => {
                  setPicked(files);
                  setErrors((e) => ({ ...e, files: undefined }));
                }}
              />
            )}
          </Field>
        )}
      </FormGrid>
      {st.un && !card ? (
        <CheckRow
          kind="check"
          data-ma-old=""
          checked={st.old}
          onChange={(old) => set({ old })}
          label={t('ma.exp.old')}
        >
          <Hint>{t('ma.exp.old_hint', { date: formatDateRu(form.startsOn) })}</Hint>
        </CheckRow>
      ) : null}
      <ConfirmDialog
        open={!!ask}
        onClose={hide}
        title={ask?.title ?? ''}
        text={ask?.text ?? ''}
        ok={ask?.ok ?? ''}
        onConfirm={() => ask?.run()}
      />
    </FirmFormModal>
  );
}

/** Что будет с деньгами и с прибылью: меняется вместе с суммой, месяцем и числом месяцев (Х1, прототип `maSprTxt`). */
function SpreadNote({
  amount,
  months,
  month,
  unpaid,
}: {
  amount: number | null;
  months: number;
  month: YearMonth;
  unpaid: boolean;
}) {
  const t = useT();
  const sum = amount && amount > 0 ? amount : null;
  return (
    <div
      data-ma-spread-note=""
      aria-live="polite"
      className="col-span-full text-[13px] leading-normal"
    >
      <Note tone="info" icon="calendar">
        {months < 2 ? (
          t('ma.exp.spread_ask')
        ) : (
          <>
            <b>{t('ma.exp.spread_money')}</b>{' '}
            {t(unpaid ? 'ma.exp.spread_bill' : 'ma.exp.spread_now', {
              amount: sum ? formatSomWithUnit(sum) : t('ma.exp.spread_all'),
            })}
            <br />
            <b>{t('ma.exp.spread_profit')}</b>{' '}
            {t('ma.exp.spread_each', {
              part: sum
                ? t('ma.exp.spread_by', { amount: formatSomWithUnit(Math.round(sum / months)) })
                : t('ma.exp.spread_equal'),
              n: months,
              from: monthLabel(month),
              to: monthLabel(addMonths(month, months - 1)),
            })}
          </>
        )}
      </Note>
    </div>
  );
}

/* ───────────── Карточка расхода ───────────── */

export function ExpenseStatusPill({
  t,
  status,
  size,
}: {
  t: Translate;
  status: 'unpaid' | 'part' | 'paid' | 'overdue';
  size?: 'sm';
}) {
  return (
    <Pill
      size={size}
      tone={({ unpaid: 'warn', part: 'info', paid: 'ok', overdue: 'bad' } as const)[status]}
    >
      {t(`ma.exp.st.${status}`)}
    </Pill>
  );
}

export function ExpenseCardDialog({
  id,
  open,
  onClose,
  windows,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
  windows: MoneyWindows;
}) {
  const t = useT();
  const { access } = useShell();
  const query = useQuery(firmExpenseQuery(id));
  const e = query.data;
  const edit = !!e && e.canEdit && !e.deleted;
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="mid"
      title={
        e
          ? t('ma.exp.card_title', {
              category: e.category.name,
              amount: formatSomWithUnit(e.amount),
            })
          : t('ma.exp.title')
      }
      sub={
        e
          ? t(e.spread > 1 ? 'ma.exp.card_sub_spread' : 'ma.exp.card_sub', {
              month: monthLabel(e.month),
              n: e.spread,
            })
          : undefined
      }
      footer={
        <>
          {edit ? (
            <>
              <button
                type="button"
                data-ma-repeat=""
                className={buttonClass()}
                onClick={() => windows.repeatExpense(e)}
              >
                <Icon name="repeat" size="sm" />
                {t(e.recurringId ? 'ma.exp.repeat_on' : 'ma.exp.repeat')}
              </button>
              <button
                type="button"
                data-ma-del=""
                className={buttonClass('danger')}
                disabled={!!e.lock}
                title={e.lock ?? undefined}
                onClick={() =>
                  windows.remove({
                    kind: 'expense',
                    id: e.id,
                    version: e.version,
                    what: `${e.category.name}, ${formatSomWithUnit(e.amount)}`,
                    onDone: onClose,
                  })
                }
              >
                {t('ma.delete')}
              </button>
              <button
                type="button"
                data-ma-edit=""
                className={buttonClass()}
                disabled={!!e.editLock}
                title={e.editLock ?? undefined}
                onClick={() => windows.editExpense(e)}
              >
                {t('ma.edit')}
              </button>
            </>
          ) : null}
          <div className="flex-1" />
          {edit && e.left > 0 ? (
            <button
              type="button"
              data-ma-pay=""
              className={buttonClass('cta')}
              onClick={() => windows.payExpense(e.id)}
            >
              {t('ma.exp.paid')}
            </button>
          ) : (
            <button type="button" className={buttonClass('cta')} onClick={onClose}>
              {t('ma.done')}
            </button>
          )}
        </>
      }
    >
      {!e ? (
        <WindowState error={query.error} />
      ) : (
        <div data-ma-expense={id} className="flex min-w-0 flex-col gap-3.5">
          <div className="flex flex-wrap gap-1.5">
            {e.deleted ? (
              <Pill tone="bad" icon="trash">
                {t('ma.del.done')}
              </Pill>
            ) : (
              <ExpenseStatusPill t={t} status={e.status} />
            )}
            {e.overdue && !e.deleted ? <ExpenseStatusPill t={t} status="overdue" /> : null}
            {e.beforeStart ? <Tag>{t('ma.exp.old_tag')}</Tag> : null}
          </div>
          <Box>
            <KeyValues
              items={[
                {
                  id: 'sup',
                  label: t('ma.exp.supplier'),
                  value: e.supplier ? (
                    <button
                      type="button"
                      data-ma-open-sup=""
                      className={linkButtonClass()}
                      onClick={() => windows.supplierCard(e.supplier!.id)}
                    >
                      {e.supplier.name}
                    </button>
                  ) : (
                    '—'
                  ),
                },
                ...(e.dueOn
                  ? [{ id: 'due', label: t('ma.exp.due'), value: formatDateRu(e.dueOn) }]
                  : []),
                { id: 'left', label: t('ma.exp.left'), value: formatSomWithUnit(e.left) },
                ...(e.spread > 1
                  ? [
                      {
                        id: 'spread',
                        label: t('ma.exp.in_profit'),
                        value: t('ma.exp.in_profit_each', {
                          amount: formatSomWithUnit(Math.round(e.amount / e.spread)),
                          from: monthLabel(e.month),
                          to: monthLabel(addMonths(e.month, e.spread - 1)),
                        }),
                      },
                    ]
                  : []),
                { id: 'note', label: t('ma.f.note'), value: e.note || '—', wide: true },
              ]}
            />
          </Box>
          <Box title={t('ma.exp.pays')}>
            <MiniTable
              label={t('ma.exp.pays')}
              headless
              phoneCards={false}
              empty={t('ma.exp.pays_none')}
              columns={[
                { key: 'date', label: t('ma.f.date') },
                { key: 'acc', label: t('ma.f.account') },
                { key: 'sum', label: t('ma.op.col.sum'), numeric: true },
              ]}
              rows={e.payments.map((p) => ({
                key: p.id,
                cells: {
                  date: formatDateRu(p.date),
                  acc: p.account ?? t('ma.exp.adv_used'),
                  sum: formatSom(p.amount),
                },
              }))}
            />
          </Box>
          {access.feature('files') && !e.deleted ? (
            <RecordFiles source={{ kind: 'firm_expense', id }} what={t('ma.exp.title')} />
          ) : null}
          <OpHistoryFold
            t={t}
            items={firmHistoryItems(t, e.history)}
            created={{ name: e.audit.createdBy, at: e.audit.createdAt }}
            updated={{ name: e.audit.updatedBy, at: e.audit.updatedAt }}
          />
        </div>
      )}
    </Modal>
  );
}

/* ───────────── «Оплачено» ───────────── */

type PayField = 'sum' | 'date' | 'acc' | 'files';
const PAY_FIELDS: Readonly<Record<string, PayField>> = {
  firm_future: 'date',
  firm_before_start: 'date',
  month_closed: 'date',
  mgmt_month_closed: 'date',
  firm_account_invalid: 'acc',
  firm_advance_short: 'acc',
  firm_over_without_supplier: 'sum',
};

export function ExpensePayDialog({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const form = useQuery({ ...firmFormQuery, enabled: open });
  const card = useQuery({ ...firmExpenseQuery(id), staleTime: 0, enabled: open });
  if (!form.data || !card.data)
    return (
      <Modal open={open} onClose={onClose} title={t('ma.exp.paid')}>
        <WindowState error={form.error ?? card.error} />
      </Modal>
    );
  return <ExpensePayForm form={form.data} card={card.data} open={open} onClose={onClose} />;
}

function ExpensePayForm({
  form,
  card,
  open,
  onClose,
}: {
  form: FirmForm;
  card: FirmExpenseCard;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useMgmtRefresh();
  const { access } = useShell();
  const requestKey = useRequestKey(open);
  const id = useId();
  // Остаток и аванс — на момент открытия: чужая оплата ответит «запись изменена».
  const [start] = useState(card);
  const advance = start.supplier ? Math.min(start.left, start.supplier.advance) : 0;
  const [sum, setSum] = useState(formatSom(start.left, 'auto'));
  const [date, setDate] = useState<string>(form.today);
  const [acc, setAcc] = useState(advance > 0 ? 'advance' : (form.accounts[0]?.key ?? ''));
  const [picked, setPicked] = useState<File[]>([]);
  const [errors, setErrors] = useState<FieldErrors<PayField>>({});
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const { ask, show, hide } = useAsk();
  const fail = useFirmFail(PAY_FIELDS, setErrors);
  const canUpload = access.feature('files') && access.can('filesUpload');

  const send = async (sure: boolean) => {
    const n = parseSom(sum);
    const found: FieldErrors<PayField> = {};
    if (!n || n <= 0) found.sum = t('ma.f.sum_bad');
    else if (acc === 'advance' && n > advance)
      found.acc = t('err.firm_advance_short', { amount: formatSomWithUnit(advance) });
    else if (n > start.left && !start.supplier) found.sum = t('err.firm_over_without_supplier');
    if (!date) found.date = t('ma.f.date_bad');
    else if (date > form.today) found.date = t('err.firm_future');
    const bad = pickedMoneyFilesProblem(t, errorText, picked);
    if (bad) found.files = bad;
    setErrors(found);
    if (Object.keys(found).length || !n) return;
    const lack = sure || acc === 'advance' ? '' : lackText(t, form.accounts, acc, n);
    if (lack)
      return show({
        title: t('ma.exp.lack'),
        text: lack,
        ok: t('ma.exp.lack_ok'),
        run: () => void send(true),
      });
    setBusy(true);
    const res = await payExpense(start.id, {
      version: start.version,
      amount: n,
      date: date as IsoDate,
      account: acc,
      requestKey,
    });
    if (!res.ok) {
      setBusy(false);
      if (isRecordChanged(res.error)) return setChanged(true);
      return fail(res.error as ApiErrorLike);
    }
    const paid = FirmExpensePaid.parse(res.data);
    const failed = picked.length
      ? await uploadMoneyFiles(t, errorText, { kind: 'firm_expense', id: start.id }, picked)
      : null;
    setBusy(false);
    refresh();
    onClose();
    if (failed) toast(failed, { bad: true });
    toast(
      paid.over > 0
        ? t('ma.pay.done_over', { amount: formatSomWithUnit(paid.over) })
        : paid.left > 0
          ? t('ma.pay.done_part', {
              amount: formatSomWithUnit(n),
              left: formatSomWithUnit(paid.left),
            })
          : t('ma.pay.done'),
      { icon: 'check' },
    );
  };

  return (
    <FirmFormModal
      title={t('ma.exp.paid')}
      sub={t('ma.pay.sub', {
        name: start.supplier?.name ?? start.category.name,
        amount: formatSomWithUnit(start.left),
      })}
      size="narrow"
      open={open}
      onClose={onClose}
      ok={t('ma.pay_ok')}
      busy={busy || changed}
      dirty={picked.length > 0}
      onOk={() => send(false)}
    >
      {changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={() => {
            refresh();
            onClose();
          }}
        />
      ) : null}
      <FormGrid>
        <TextField
          id={id}
          name="sum"
          label={t('ma.f.sum')}
          value={sum}
          money
          required
          hint={t('ma.pay.hint')}
          error={errors.sum}
          onChange={(v) => {
            setSum(v);
            setErrors((e) => ({ ...e, sum: undefined, acc: undefined }));
          }}
        />
        <TextField
          id={id}
          name="date"
          type="date"
          max={todayBishkek()}
          label={t('ma.f.date')}
          value={date}
          required
          error={errors.date}
          onChange={(v) => {
            setDate(v);
            setErrors((e) => ({ ...e, date: undefined }));
          }}
        />
        <SelectField
          id={id}
          name="acc"
          label={t('ma.f.account')}
          value={acc}
          required
          full
          options={[
            ...(advance > 0
              ? [['advance', t('ma.pay.adv', { amount: formatSomWithUnit(advance) })] as const]
              : []),
            ...form.accounts.map((a) => [a.key, a.name] as const),
          ]}
          error={errors.acc}
          onChange={(v) => {
            setAcc(v);
            setErrors((e) => ({ ...e, acc: undefined }));
          }}
        />
        {canUpload ? (
          <Field id={`${id}-files`} label={t('ma.pay.file')} full error={errors.files}>
            {(control) => (
              <AttachFilesInput
                control={control}
                attr="data-ma-files"
                what={t('ma.exp.title')}
                onPick={setPicked}
              />
            )}
          </Field>
        ) : null}
      </FormGrid>
      <ConfirmDialog
        open={!!ask}
        onClose={hide}
        title={ask?.title ?? ''}
        text={ask?.text ?? ''}
        ok={ask?.ok ?? ''}
        onConfirm={() => ask?.run()}
      />
    </FirmFormModal>
  );
}
