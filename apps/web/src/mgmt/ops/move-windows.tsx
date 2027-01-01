'use client';

import {
  firmMoveTextKey,
  FIRM_MOVE_KINDS,
  FIRM_NOTE_MAX,
  formatDateRu,
  formatSomWithUnit,
  OP_REASON_MAX,
  formatSom,
  parseSom,
  type FirmMoveKind,
  type IsoDate,
} from '@buhuchet/domain';
import type { FirmForm } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  FormGrid,
  Icon,
  KeyValues,
  Modal,
  Pill,
  useToast,
  type KeyValueItem,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { OpHistoryFold } from '../../finance/op-window-parts';
import { useT } from '../../l10n/provider';
import { useRequestKey } from '../../money/request-key';
import {
  createMove,
  deleteExpense,
  deleteMove,
  firmFormQuery,
  firmMoveQuery,
  useMgmtRefresh,
} from '../money-data';
import {
  firmHistoryItems,
  FirmFormModal,
  SelectField,
  TextField,
  useFirmFail,
  WindowState,
  type FieldErrors,
} from './parts';
import type { MoneyWindows } from './windows';

/* Перевод, вложение, займ, прочий доход и удаление с причиной (прототип v229 maMoveDlg, maMoveCard, maDelAsk). */

export interface MovePreset {
  amount?: number;
  account?: string;
  note?: string;
  date?: IsoDate;
  recurring?: { id: string; key: string };
  title?: string;
  sub?: string;
  /** Подсказка под суммой. */
  hint?: string;
}

type MoveField = 'sum' | 'date' | 'acc' | 'to' | 'fee' | 'note';
const FIELDS: Readonly<Record<string, MoveField>> = {
  firm_future: 'date',
  firm_before_start: 'date',
  month_closed: 'date',
  mgmt_month_closed: 'date',
  firm_account_invalid: 'acc',
  firm_same_account: 'to',
  firm_note_required: 'note',
};

export function MoveDialog({
  kind,
  preset,
  open,
  onClose,
}: {
  kind: FirmMoveKind;
  preset: MovePreset;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const form = useQuery({ ...firmFormQuery, enabled: open });
  if (!form.data)
    return (
      <Modal open={open} onClose={onClose} size="mid" title={t(firmMoveTextKey(kind))}>
        <WindowState error={form.error} />
      </Modal>
    );
  return <MoveForm form={form.data} kind={kind} preset={preset} open={open} onClose={onClose} />;
}

function MoveForm({
  form,
  kind,
  preset,
  open,
  onClose,
}: {
  form: FirmForm;
  kind: FirmMoveKind;
  preset: MovePreset;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const refresh = useMgmtRefresh();
  const requestKey = useRequestKey(open);
  const id = useId();
  const tr = kind === 'tr';
  const inc = kind === 'inc';
  const first = form.accounts[0]?.key ?? '';
  const [st, setSt] = useState(() => ({
    kind: kind as string,
    // Плановый платёж «по факту»: счёт выбирают сами, как в окне «Расход».
    acc: preset.account ?? (preset.recurring ? '' : first),
    to: form.accounts.find((a) => a.key !== first && a.key === 'cash')?.key ?? '',
    sum: preset.amount ? formatSom(preset.amount, 'auto') : '',
    fee: '',
    date: (preset.date && preset.date <= form.today ? preset.date : form.today) as string,
    note: preset.note ?? '',
  }));
  const [errors, setErrors] = useState<FieldErrors<MoveField>>({});
  const [busy, setBusy] = useState(false);
  const fail = useFirmFail(FIELDS, setErrors);
  const set = (patch: Partial<typeof st>, ...clear: MoveField[]) => {
    setSt((s) => ({ ...s, ...patch }));
    setErrors((e) => ({ ...e, ...Object.fromEntries(clear.map((k) => [k, undefined])) }));
  };
  const accounts = form.accounts.map((a) => [a.key, a.name] as const);

  const save = async () => {
    const n = parseSom(st.sum);
    const fee = tr ? parseSom(st.fee.trim() || '0') : 0;
    const found: FieldErrors<MoveField> = {};
    if (!n || n <= 0) found.sum = t('ma.f.sum_bad');
    if (!st.date) found.date = t('ma.f.date_bad');
    else if (st.date > form.today) found.date = t('err.firm_future');
    else if (st.date < form.startsOn)
      found.date = t('err.firm_before_start', { date: formatDateRu(form.startsOn) });
    if (!st.acc) found.acc = t('ma.f.pick_account');
    if (tr && (!st.to || st.to === st.acc)) found.to = t('ma.move.to_bad');
    if (fee === null || fee < 0) found.fee = t('ma.move.fee_bad');
    if (inc && !st.note.trim()) found.note = t('ma.move.what_bad');
    setErrors(found);
    if (Object.keys(found).length || !n) return;
    const k = st.kind as FirmMoveKind;
    setBusy(true);
    const res = await createMove({
      kind: k,
      account: st.acc,
      ...(tr ? { toAccount: st.to, fee: fee ?? 0 } : {}),
      amount: n,
      date: st.date as IsoDate,
      note: st.note.trim(),
      ...(preset.recurring ? { recurring: preset.recurring } : {}),
      requestKey,
    });
    setBusy(false);
    if (!res.ok) return fail(res.error);
    refresh();
    onClose();
    toast(
      t('ma.move.done', {
        kind: preset.title ?? t(firmMoveTextKey(k)),
        amount: formatSomWithUnit(n),
      }),
      {
        icon: tr ? 'repeat' : 'wallet',
      },
    );
  };

  return (
    <FirmFormModal
      title={preset.title ?? t(tr ? 'ma.mv.tr' : inc ? 'ma.mv.inc' : 'ma.move.title')}
      sub={preset.sub ?? t(tr ? 'ma.move.sub_tr' : inc ? 'ma.move.sub_inc' : 'ma.move.sub')}
      open={open}
      onClose={onClose}
      ok={t('ma.record')}
      busy={busy}
      onOk={save}
    >
      <FormGrid>
        {tr || inc ? null : (
          <SelectField
            id={id}
            name="kind"
            label={t('ma.move.kind')}
            value={st.kind}
            required
            options={FIRM_MOVE_KINDS.filter((k) => k !== 'tr' && k !== 'inc').map(
              (k) => [k, t(firmMoveTextKey(k))] as const,
            )}
            onChange={(v) => set({ kind: v })}
          />
        )}
        <SelectField
          id={id}
          name="acc"
          label={t(tr ? 'ma.move.from' : 'ma.f.account')}
          value={st.acc}
          required
          options={[...(st.acc ? [] : [['', t('ma.f.pick_account')] as const]), ...accounts]}
          error={errors.acc}
          onChange={(acc) => set({ acc }, 'acc', 'to')}
        />
        {tr ? (
          <SelectField
            id={id}
            name="to"
            label={t('ma.move.to')}
            value={st.to}
            required
            options={[...(st.to ? [] : [['', t('ma.f.pick_account')] as const]), ...accounts]}
            error={errors.to}
            onChange={(to) => set({ to }, 'to')}
          />
        ) : null}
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
        {tr ? (
          <TextField
            id={id}
            name="fee"
            label={t('ma.move.fee')}
            value={st.fee}
            money
            placeholder="0"
            hint={t('ma.move.fee_hint')}
            error={errors.fee}
            onChange={(fee) => set({ fee }, 'fee')}
          />
        ) : null}
        <TextField
          id={id}
          name="date"
          type="date"
          max={form.today}
          label={t('ma.f.date')}
          value={st.date}
          required
          error={errors.date}
          onChange={(date) => set({ date }, 'date')}
        />
        <TextField
          id={id}
          name="note"
          label={t(inc ? 'ma.move.what' : 'ma.f.note')}
          value={st.note}
          required={inc}
          full
          maxLength={FIRM_NOTE_MAX}
          error={errors.note}
          onChange={(note) => set({ note }, 'note')}
        />
      </FormGrid>
    </FirmFormModal>
  );
}

/* ───────────── Карточка движения ───────────── */

export function MoveCardDialog({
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
  const query = useQuery(firmMoveQuery(id));
  const v = query.data;
  const items: KeyValueItem[] = v
    ? [
        ...(v.toAccount !== null
          ? [
              { id: 'from', label: t('ma.move.from'), value: v.account },
              { id: 'to', label: t('ma.move.to'), value: v.toAccount },
              ...(v.fee
                ? [
                    {
                      id: 'fee',
                      label: t('ma.move.fee_short'),
                      value: formatSomWithUnit(v.fee),
                    },
                  ]
                : []),
            ]
          : [{ id: 'acc', label: t('ma.f.account'), value: v.account }]),
        { id: 'note', label: t('ma.f.note'), value: v.note || '—', wide: true },
      ]
    : [];
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="mid"
      title={v ? t(firmMoveTextKey(v.kind)) : t('ma.op.title')}
      sub={
        v
          ? t('ma.move.card_sub', {
              amount: formatSomWithUnit(v.amount),
              date: formatDateRu(v.date),
            })
          : undefined
      }
      footer={
        <>
          {v && v.canEdit && !v.deleted ? (
            <>
              {v.kind === 'tr' ? null : (
                <button
                  type="button"
                  data-ma-repeat=""
                  className={buttonClass()}
                  onClick={() => windows.repeatMove(v)}
                >
                  <Icon name="repeat" size="sm" />
                  {t(v.recurringId ? 'ma.exp.repeat_on' : 'ma.exp.repeat')}
                </button>
              )}
              <button
                type="button"
                data-ma-del=""
                className={buttonClass('danger')}
                disabled={!!v.lock}
                title={v.lock ?? undefined}
                onClick={() =>
                  windows.remove({
                    kind: 'move',
                    id: v.id,
                    version: v.version,
                    what: t(firmMoveTextKey(v.kind)),
                    onDone: onClose,
                  })
                }
              >
                {t('ma.delete')}
              </button>
            </>
          ) : null}
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('ma.done')}
          </button>
        </>
      }
    >
      {!v ? (
        <WindowState error={query.error} />
      ) : (
        <div data-ma-move={id} className="flex min-w-0 flex-col gap-3.5">
          {v.deleted ? (
            <div>
              <Pill tone="bad" icon="trash">
                {t('ma.del.done')}
              </Pill>
            </div>
          ) : null}
          <Box>
            <KeyValues items={items} />
          </Box>
          <OpHistoryFold
            t={t}
            items={firmHistoryItems(t, v.history)}
            created={{ name: v.audit.createdBy, at: v.audit.createdAt }}
            updated={{ name: v.audit.updatedBy, at: v.audit.updatedAt }}
          />
        </div>
      )}
    </Modal>
  );
}

/* ───────────── «Удалить запись?» ───────────── */

export interface RemoveTarget {
  kind: 'expense' | 'move';
  id: string;
  version: number;
  /** Что удаляют — под заголовком. */
  what: string;
  onDone: () => void;
}

export function RemoveDialog({
  target,
  open,
  onClose,
}: {
  target: RemoveTarget;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const refresh = useMgmtRefresh();
  const id = useId();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<FieldErrors<'why'>>({});
  const [busy, setBusy] = useState(false);
  const fail = useFirmFail<'why'>({}, setErrors);
  const save = async () => {
    if (!reason.trim()) return setErrors({ why: t('ma.del.why_bad') });
    setBusy(true);
    const json = { version: target.version, reason: reason.trim() };
    const res = await (target.kind === 'expense'
      ? deleteExpense(target.id, json)
      : deleteMove(target.id, json));
    setBusy(false);
    if (!res.ok) {
      refresh();
      return fail(res.error);
    }
    refresh();
    onClose();
    target.onDone();
    toast(t('ma.del.done'), { icon: 'trash' });
  };
  return (
    <FirmFormModal
      title={t('ma.del.title')}
      sub={target.what}
      size="narrow"
      open={open}
      onClose={onClose}
      ok={t('ma.delete')}
      danger
      busy={busy}
      onOk={save}
    >
      <FormGrid>
        <TextField
          id={id}
          name="why"
          label={t('ma.del.why')}
          value={reason}
          required
          full
          maxLength={OP_REASON_MAX}
          error={errors.why}
          onChange={(v) => {
            setReason(v);
            setErrors({});
          }}
        />
      </FormGrid>
    </FirmFormModal>
  );
}
