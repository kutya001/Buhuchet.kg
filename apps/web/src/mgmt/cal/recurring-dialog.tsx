'use client';

import {
  FIRM_NOTE_MAX,
  FIRM_PLAN_FREQUENCIES,
  FIRM_REASON_MAX,
  formatDateRu,
  formatSom,
  parseSom,
  RECUR_IN_MOVES,
  RECUR_NAME_MAX,
  RECUR_OUT_MOVES,
  recurByMonth,
  recurMonthChoices,
  recurPreview,
  recurProblems,
  type FirmMoveKind,
  type RecurFreq,
  type RecurMove,
  type RecurProblem,
  type UiTextKey,
  type YearMonth,
} from '@buhuchet/domain';
import type { MgmtRecurringForm } from '@buhuchet/shared';
import {
  buttonClass,
  CheckRow,
  Field,
  FormFooter,
  FormGrid,
  Hint,
  inputClass,
  Modal,
  Note,
  Segments,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { callApi } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { useRequestKey } from '../../money/request-key';
import { monthTitle, QueryGate } from '../look';
import { mgmtApi, recurringFormQuery } from './data';

/** С чем открыть новый плановый платёж; `linkId` — операция, которая станет первым разом. */
export interface RecurringPreset {
  dir?: 'in' | 'out';
  amount?: number | null;
  categoryId?: string | null;
  /** Перевод между своими счетами не планируют: он придёт как пустой вид. */
  moveKind?: FirmMoveKind | null;
  supplierId?: string | null;
  account?: string | null;
  date?: string;
  month?: YearMonth;
  note?: string;
  name?: string;
  /** «Повторять в календаре»: что за операция — статья и сумма. */
  what?: string;
  linkKind?: 'expense' | 'move';
  linkId?: string;
}

interface Draft {
  dir: 'in' | 'out';
  sum: string;
  /** «c:<статья>» или «m:<вид движения>». */
  what: string;
  estimated: boolean;
  freq: RecurFreq;
  day: string;
  from: YearMonth;
  date: string;
  until: string;
  account: string;
  supplier: string;
  name: string;
  note: string;
  active: boolean;
}

const MOVE_TEXT: Record<RecurMove, UiTextKey> = {
  inc: 'mar.mv.inc',
  'loan+': 'mar.mv.loan_in',
  'own+': 'mar.mv.own_in',
  'loan-': 'mar.mv.loan_out',
  'own-': 'mar.mv.own_out',
};
const sumText = (v: number | null | undefined) =>
  v ? formatSom(v, 'auto').replace(/\s/g, '') : '';

function draftOf(form: MgmtRecurringForm, pre: RecurringPreset | undefined): Draft {
  const { card, today, since } = form;
  if (card)
    return {
      dir: card.dir,
      sum: sumText(card.amount),
      what: card.move ? `m:${card.move}` : card.categoryId ? `c:${card.categoryId}` : '',
      estimated: card.estimated,
      freq: card.freq,
      day: String(card.day ?? 5),
      from: card.nextMonth ?? card.fromMonth ?? today.slice(0, 7),
      date: card.nextDate ?? card.startDate ?? today,
      until: card.until ?? '',
      account: card.account ?? '',
      supplier: card.supplierId ?? '',
      name: card.name,
      note: card.note,
      active: card.active,
    };
  const dir = pre?.dir ?? 'out';
  const date = pre?.date || today;
  const from = pre?.month ?? date.slice(0, 7);
  return {
    dir,
    sum: sumText(pre?.amount),
    what:
      pre?.moveKind && pre.moveKind !== 'tr'
        ? `m:${pre.moveKind}`
        : pre?.categoryId
          ? `c:${pre.categoryId}`
          : dir === 'in'
            ? 'm:inc'
            : '',
    estimated: false,
    freq: 'm',
    day: String(Number(date.slice(8))),
    from: from < since.slice(0, 7) ? since.slice(0, 7) : from,
    date,
    until: '',
    account: pre?.account ?? '',
    supplier: pre?.supplierId ?? '',
    name: pre?.name ?? '',
    note: pre?.note ?? '',
    active: true,
  };
}

/**
 * «Запланировать», «Плановый платёж» и «Повторять в календаре» (прототип `maRecurDlg`): правка
 * повтора действует с ближайшего неоплаченного раза или с выбранного, прошлые остаются как были.
 */
export function RecurringDialog({
  open,
  onClose,
  id,
  pre,
}: {
  open: boolean;
  onClose: () => void;
  id?: string;
  pre?: RecurringPreset;
}) {
  const t = useT();
  const query = useQuery({ ...recurringFormQuery(id ?? null), enabled: open });
  // Форма — с первого ответа: перечитывание списков не стирает введённое.
  const [first, setFirst] = useState<MgmtRecurringForm | null>(null);
  const stale = query.isFetching && !first;
  if (!first && query.data && !stale) setFirst(query.data);
  const link = !id && !!pre?.linkId;
  const title = t(id ? 'mar.rec.title' : link ? 'mar.rec.title_link' : 'mar.rec.title_new');
  const sub = link ? t('mar.rec.sub_link', { what: pre?.what ?? '' }) : t('mar.rec.sub');
  if (first) return <RecurringForm {...{ open, onClose, pre, title, sub, link }} form={first} />;
  return (
    <Modal open={open} onClose={onClose} title={title} sub={sub}>
      <QueryGate query={{ ...query, data: undefined }}>{() => null}</QueryGate>
    </Modal>
  );
}

function RecurringForm({
  open,
  onClose,
  pre,
  title,
  sub,
  link,
  form,
}: {
  open: boolean;
  onClose: () => void;
  pre: RecurringPreset | undefined;
  title: string;
  sub: string;
  link: boolean;
  form: MgmtRecurringForm;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const fid = useId();
  const requestKey = useRequestKey(open);
  const { card, today, since } = form;
  const [d, setD] = useState<Draft>(() => draftOf(form, pre));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [asking, setAsking] = useState(false);
  const set = (next: Partial<Draft>) => {
    setD((v) => ({ ...v, ...next }));
    setDirty(true);
  };
  const byMonth = recurByMonth(d.freq);
  const isMove = d.what.startsWith('m:');
  const parsed = d.sum.trim() === '' ? null : parseSom(d.sum);
  const day = /^\d+$/.test(d.day.trim()) ? Number(d.day) : null;
  const fields = {
    dir: d.dir,
    amount: parsed ?? (d.estimated && d.sum.trim() === '' ? 0 : null),
    estimated: d.estimated,
    categoryId: d.what.startsWith('c:') ? d.what.slice(2) : null,
    move: isMove ? (d.what.slice(2) as RecurMove) : null,
    freq: d.freq,
    day: byMonth ? day : null,
    fromMonth: byMonth ? d.from : null,
    startDate: byMonth ? null : d.date || null,
    until: d.freq === 'once' ? null : d.until || null,
  };
  const problems = new Map(
    recurProblems(fields, since, today).map((p): [string, RecurProblem] => [p.field, p.problem]),
  );
  const errorOf = (field: string) => {
    const p = checked ? problems.get(field) : undefined;
    return p ? t(`err.mgmt_plan_${p}`, { date: formatDateRu(since) }) : undefined;
  };
  const times = recurPreview({ ...fields, day: fields.day ?? 1 }, today);
  const preview = times.length
    ? t('mar.rec.preview', { dates: times.map((x) => formatDateRu(x.due)).join(', ') }) +
      (byMonth && (day ?? 0) > 28 ? `. ${t('mar.rec.preview_short')}` : '')
    : t('mar.rec.preview_none');

  const save = async () => {
    setChecked(true);
    if (problems.size || fields.amount === null) return;
    setBusy(true);
    const json = {
      ...fields,
      amount: fields.amount,
      supplierId: isMove || d.dir === 'in' ? null : d.supplier || null,
      account: (d.account || null) as never,
      name: d.name,
      note: d.note,
    };
    const res = await callApi(() =>
      card
        ? mgmtApi.recurring[':id'].$put({
            param: { id: card.id },
            json: { ...json, active: d.active, version: card.version },
          })
        : mgmtApi.recurring.$post({
            json: {
              ...json,
              requestKey,
              ...(link && pre?.linkId
                ? { link: { kind: pre.linkKind ?? 'expense', id: pre.linkId } }
                : {}),
            },
          }),
    );
    setBusy(false);
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    toast(t(link ? 'mar.rec.linked' : 'mar.rec.saved'), { icon: 'repeat' });
    onClose();
  };

  const months = recurMonthChoices(today, since);
  const moves = d.dir === 'in' ? RECUR_IN_MOVES : RECUR_OUT_MOVES;
  const changing = card && byMonth && (card.fromMonth ?? '') < today.slice(0, 7);
  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        title={title}
        sub={sub}
        dirty={dirty}
        footer={
          <>
            {card ? (
              <button
                type="button"
                data-rec-delete=""
                className={buttonClass('danger')}
                onClick={() => setAsking(true)}
              >
                {t('mar.rec.delete')}
              </button>
            ) : null}
            <div className="flex-1" />
            <FormFooter
              cancel={t('btn.cancel')}
              label={t('mar.save')}
              busy={busy}
              okAttr="data-rec-save"
              onClose={onClose}
              onOk={save}
            />
          </>
        }
      >
        <div data-recurring-form="" className="flex flex-col gap-3">
          {card || link ? null : (
            <Segments
              label={t('mar.col.dir')}
              value={d.dir}
              options={[
                { value: 'out', label: t('mar.out') },
                { value: 'in', label: t('mar.in') },
              ]}
              onChange={(dir) => set({ dir, what: dir === 'in' ? 'm:inc' : '' })}
            />
          )}
          <FormGrid>
            <Field
              id={`${fid}-sum`}
              label={t('mar.rec.f.amount')}
              required={!d.estimated}
              error={errorOf('amount')}
            >
              {(c) => (
                <input
                  {...c}
                  className={`${inputClass()} tabular-nums`}
                  inputMode="decimal"
                  value={d.sum}
                  onChange={(e) => set({ sum: e.target.value })}
                />
              )}
            </Field>
            <Field id={`${fid}-what`} label={t('mar.rec.f.what')} required error={errorOf('what')}>
              {(c) => (
                <select
                  {...c}
                  className={inputClass()}
                  value={d.what}
                  onChange={(e) => set({ what: e.target.value })}
                >
                  {d.dir === 'out' ? (
                    <>
                      <option value="">{t('mar.rec.f.what_empty')}</option>
                      {form.categories.map((x) => (
                        <option key={x.id} value={`c:${x.id}`}>
                          {x.name}
                        </option>
                      ))}
                    </>
                  ) : null}
                  {moves.map((m) => (
                    <option key={m} value={`m:${m}`}>
                      {t(MOVE_TEXT[m])}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </FormGrid>
          <CheckRow
            checked={d.estimated}
            onChange={(estimated) => set({ estimated })}
            label={t('mar.rec.f.estimated')}
            data-rec-estimated=""
          >
            <Hint>{t('mar.rec.f.estimated_hint')}</Hint>
          </CheckRow>
          <FormGrid>
            <Field id={`${fid}-freq`} label={t('mar.rec.f.freq')} required>
              {(c) => (
                <select
                  {...c}
                  className={inputClass()}
                  value={d.freq}
                  onChange={(e) => set({ freq: e.target.value as RecurFreq })}
                >
                  {FIRM_PLAN_FREQUENCIES.map((f) => (
                    <option key={f} value={f}>
                      {t(`mar.freq.${f}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {byMonth ? (
              <Field
                id={`${fid}-day`}
                label={t('mar.rec.f.day')}
                required
                hint={t('mar.rec.f.day_hint')}
                error={errorOf('day')}
              >
                {(c) => (
                  <input
                    {...c}
                    className={`${inputClass()} tabular-nums`}
                    inputMode="numeric"
                    maxLength={2}
                    value={d.day}
                    onChange={(e) => set({ day: e.target.value })}
                  />
                )}
              </Field>
            ) : null}
            {byMonth ? (
              <Field
                id={`${fid}-from`}
                label={t(
                  changing
                    ? 'mar.rec.f.change_from'
                    : d.freq === 'm'
                      ? 'mar.rec.f.from'
                      : 'mar.rec.f.first',
                )}
                required
                error={errorOf('fromMonth')}
              >
                {(c) => (
                  <select
                    {...c}
                    className={inputClass()}
                    value={d.from}
                    onChange={(e) => set({ from: e.target.value })}
                  >
                    {(months.includes(d.from) ? months : [d.from, ...months]).map((m) => (
                      <option key={m} value={m}>
                        {monthTitle(m)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ) : (
              <Field
                id={`${fid}-date`}
                label={t(
                  d.freq === 'once'
                    ? 'mar.rec.f.when'
                    : card
                      ? 'mar.rec.f.change_from'
                      : 'mar.rec.f.from',
                )}
                required
                error={errorOf('startDate')}
              >
                {(c) => (
                  <input
                    {...c}
                    type="date"
                    className={inputClass()}
                    value={d.date}
                    onChange={(e) => set({ date: e.target.value })}
                  />
                )}
              </Field>
            )}
            {d.freq === 'once' ? null : (
              <Field
                id={`${fid}-until`}
                label={t('mar.rec.f.until')}
                hint={t('mar.rec.f.until_hint')}
                error={errorOf('until')}
              >
                {(c) => (
                  <input
                    {...c}
                    type="date"
                    className={inputClass()}
                    value={d.until}
                    onChange={(e) => set({ until: e.target.value })}
                  />
                )}
              </Field>
            )}
            <Field
              id={`${fid}-account`}
              label={t(d.dir === 'in' ? 'mar.rec.f.account_in' : 'mar.rec.f.account_out')}
            >
              {(c) => (
                <select
                  {...c}
                  className={inputClass()}
                  value={d.account}
                  onChange={(e) => set({ account: e.target.value })}
                >
                  <option value="">{t('mar.rec.f.account_fact')}</option>
                  {form.accounts.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {d.dir === 'in' || isMove ? null : (
              <Field id={`${fid}-supplier`} label={t('mar.rec.f.supplier')}>
                {(c) => (
                  <select
                    {...c}
                    className={inputClass()}
                    value={d.supplier}
                    onChange={(e) => set({ supplier: e.target.value })}
                  >
                    <option value="">{t('mar.rec.f.supplier_none')}</option>
                    {form.suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <Field id={`${fid}-name`} label={t('mar.rec.f.name')} hint={t('mar.rec.f.name_hint')}>
              {(c) => (
                <input
                  {...c}
                  className={inputClass()}
                  maxLength={RECUR_NAME_MAX}
                  placeholder={t('mar.rec.f.name_ph')}
                  value={d.name}
                  onChange={(e) => set({ name: e.target.value })}
                />
              )}
            </Field>
            <Field id={`${fid}-note`} label={t('mar.rec.f.note')} full>
              {(c) => (
                <input
                  {...c}
                  className={inputClass()}
                  maxLength={FIRM_NOTE_MAX}
                  value={d.note}
                  onChange={(e) => set({ note: e.target.value })}
                />
              )}
            </Field>
          </FormGrid>
          <Note icon="calendar">
            <span data-rec-preview="">{preview}</span>
          </Note>
          {card ? (
            <CheckRow
              checked={d.active}
              onChange={(active) => set({ active })}
              label={t('mar.rec.f.active')}
              data-rec-active=""
            >
              {t('mar.rec.f.active_hint')}
            </CheckRow>
          ) : null}
        </div>
      </Modal>
      {card ? (
        <DeleteRecurring
          open={asking}
          card={card}
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            onClose();
          }}
        />
      ) : null}
    </>
  );
}

function DeleteRecurring({
  open,
  card,
  onClose,
  onDone,
}: {
  open: boolean;
  card: NonNullable<MgmtRecurringForm['card']>;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [reason, setReason] = useState('');
  const [empty, setEmpty] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!reason.trim()) return setEmpty(true);
    setBusy(true);
    const res = await callApi(() =>
      mgmtApi.recurring[':id'].delete.$post({
        param: { id: card.id },
        json: { version: card.version, reason },
      }),
    );
    setBusy(false);
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    toast(t('mar.rec.deleted'), { icon: 'trash' });
    onDone();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t('mar.rec.delete_title', { name: card.title })}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          label={t('mar.rec.delete')}
          danger
          busy={busy}
          okAttr="data-rec-delete-ok"
          onClose={onClose}
          onOk={remove}
        />
      }
    >
      <div className="flex flex-col gap-3">
        <Hint>{t('mar.rec.delete_hint')}</Hint>
        <Field
          id={id}
          label={t('mar.rec.delete_reason')}
          required
          error={empty && !reason.trim() ? t('svc.reason_required') : undefined}
        >
          {(c) => (
            <input
              {...c}
              className={inputClass()}
              maxLength={FIRM_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
