'use client';

import {
  formatDateRu,
  formatMomentRu,
  formatSom,
  formatSomWithUnit,
  monthLabel,
  type MoveKind,
  type YearMonth,
} from '@buhuchet/domain';
import { OperationMoved, OperationMoveForm, type MovedMarks } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Field,
  Icon,
  inputClass,
  linkButtonClass,
  MiniTable,
  Modal,
  Note,
  Pill,
  useToast,
  type ActionEntry,
} from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { ProjectPaymentWindowDialog } from '../projects/project-payments';
import { useReportActions } from '../reports/report-actions';
import { ContractorSelect } from '../shell/contractor-select';
import { FeePaymentWindowDialog } from './fee-payment-window';
import { useFinanceRefresh } from './finance-data';
import { OperationWindowDialog } from './operation-window';
import { ServicePaymentWindowDialog } from './service-card';

/*
 * «Перенести другому контрагенту» (версия 223, П7; прототип modules/op-move.js): поступление, оплата
 * обслуживания, разовой услуги или проекта, записанные не тому. «Куда ляжет» считает сервер — тем же
 * расчётом, которым потом переносит.
 */

const REASON_MAX = 300;
/** Поля окна, к которым относится отказ сервера (`details.field`); остальное — над полями. */
const FIELDS: ReadonlySet<string> = new Set(['contractor', 'account', 'target', 'reason']);

/** Любая из четырёх операций — своим окном. */
type AnyOperation = { kind: MoveKind; id: string } | { kind: 'op'; id: string };

function AnyOperationWindow({
  op,
  open,
  onClose,
}: {
  op: AnyOperation;
  open: boolean;
  onClose: () => void;
}) {
  const reports = useReportActions();
  const own = { id: op.id, open, onClose };
  const onOpenReport = (id: string) => reports.openCard({ id });
  return (
    <>
      {op.kind === 'fee' ? (
        <FeePaymentWindowDialog {...own} onOpenReport={onOpenReport} />
      ) : op.kind === 'sp' ? (
        <ServicePaymentWindowDialog {...own} />
      ) : op.kind === 'pt' ? (
        <ProjectPaymentWindowDialog {...own} />
      ) : (
        <OperationWindowDialog {...own} onOpenReport={onOpenReport} />
      )}
      {reports.dialogs}
    </>
  );
}

/** Операция в окне: чья, удалена ли, возврат ли и чем занята правка. */
interface MovableOperation {
  id: string;
  back?: boolean;
  deleted: unknown;
  locks: { edit: { code: string } | null };
}

/**
 * Пункт «Действий» и окна переноса — для окон операций. Без права на операцию этого вида пункта нет
 * (прототип: `opMoveCan(d) && can(opPerm(d))`); остальные причины окно называет само.
 */
export function useOperationMove(kind: MoveKind): {
  entry: (op: MovableOperation) => ActionEntry[];
  openMoved: (id: string) => void;
  dialogs: ReactNode;
} {
  const t = useT();
  const [move, setMove] = useState<DialogSlot<string> | null>(null);
  const [next, setNext] = useState<DialogSlot<AnyOperation> | null>(null);
  return {
    entry: (op) =>
      op.deleted || op.back || op.locks.edit?.code === 'op_view_only'
        ? []
        : [
            {
              id: 'move',
              label: t('fin.move.title'),
              icon: 'repeat',
              sub: t('fin.move.sub_action'),
              run: () => setMove(openSlot(op.id)),
            },
          ],
    openMoved: (id) => setNext(openSlot<AnyOperation>({ kind, id })),
    dialogs: (
      <>
        {move ? (
          <OperationMoveDialog
            key={`move-${move.n}`}
            kind={kind}
            id={move.data}
            open={move.open}
            onClose={() => setMove(closeSlot)}
            onOpen={(op) => setNext(openSlot(op))}
          />
        ) : null}
        {next ? (
          <AnyOperationWindow
            key={`moved-${next.n}`}
            op={next.data}
            open={next.open}
            onClose={() => setNext(closeSlot)}
          />
        ) : null}
      </>
    ),
  };
}

/** Отметка «Перенесена» вместо «Удалена» в окне операции. */
export function MovedPill({ t }: { t: Translate }) {
  return (
    <Pill tone="plain" icon="repeat">
      {t('fin.move.pill')}
    </Pill>
  );
}

/** «Перенесена: ОсОО «…» · кто, когда. Причина: …» со ссылкой на новую операцию. */
export function MovedToNote({
  t,
  to,
  deleted,
  onOpen,
}: {
  t: Translate;
  to: NonNullable<MovedMarks['to']>;
  deleted: { name: string | null; at: string; reason: string };
  onOpen: (id: string) => void;
}) {
  const id = to.id;
  return (
    <Note icon="repeat">
      <span data-moved-to="">
        <b>{t('fin.move.to', { name: to.contractor })}</b>
        {' · '}
        {t('fin.move.to_text', {
          who: deleted.name ?? '—',
          at: formatMomentRu(new Date(deleted.at)),
          reason: deleted.reason,
        })}{' '}
        {id ? (
          <button type="button" className={linkButtonClass()} onClick={() => onOpen(id)}>
            {t('fin.move.open_new')}
          </button>
        ) : null}
      </span>
    </Note>
  );
}

export function MovedFromNote({
  t,
  from,
}: {
  t: Translate;
  from: NonNullable<MovedMarks['from']>;
}) {
  return (
    <Note icon="repeat">
      <span data-moved-from="">
        <b>{t('fin.move.from', { name: from.contractor })}</b>.{' '}
        {t('fin.move.reason', { reason: from.reason })}
      </span>
    </Note>
  );
}

type Plan = NonNullable<OperationMoveForm['plan']>;

/** «Счёт организации», «Счёт Иванова А. — ответственный». */
const accountOption = (t: Translate, o: NonNullable<Plan['account']>['options'][number]) =>
  o.name === null
    ? t('fin.move.acc_org')
    : t(o.responsible ? 'fin.move.acc_emp_resp' : 'fin.move.acc_emp', { name: o.name });

/** «счёт организации» / «счёт Иванова А.» — в подсказке поля «Счёт»; ключ счёта — из ответа сервера. */
const accountName = (t: Translate, account: NonNullable<Plan['account']>, key: string) => {
  const name = account.options.find((o) => o.key === key)?.name;
  return name ? t('fin.move.acc_name', { name }) : t('fin.move.acc_org').toLowerCase();
};

function OperationMoveDialog({
  kind,
  id,
  open,
  onClose,
  onOpen,
}: {
  kind: MoveKind;
  id: string;
  open: boolean;
  onClose: () => void;
  /** Окно операции: новой — после переноса, мешающей — из «Перенести нельзя». */
  onOpen: (op: AnyOperation) => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const refresh = useFinanceRefresh();
  const fid = useId();
  const [contractor, setContractor] = useState('');
  const [account, setAccount] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Readonly<Record<string, string | undefined>>>({});
  const [busy, setBusy] = useState(false);
  const load = (query: { contractor?: string; account?: string; target?: string }) => ({
    queryKey: ['finance', 'move', kind, id, query],
    queryFn: async () => {
      const res = await api.api['operation-moves'][':kind'][':id'].$get({
        param: { kind, id },
        query,
      });
      if (!res.ok) throw await apiFailure(res);
      return OperationMoveForm.parse(await res.json());
    },
    staleTime: 0,
  });
  const form = useQuery(load({}));
  const planQuery = useQuery({
    ...load({ contractor, ...(account ? { account } : {}), ...(target ? { target } : {}) }),
    enabled: contractor !== '',
    placeholderData: keepPreviousData,
  });
  const f = form.data;
  const plan =
    contractor && planQuery.data?.plan?.contractor.id === contractor ? planQuery.data.plan : null;
  const kindLabel = t(`fin.move.kind.${kind}`);
  const sub = f
    ? t('fin.move.sub', {
        kind: kindLabel,
        name: f.contractor.name,
        amount: formatSomWithUnit(f.amount),
        date: formatDateRu(f.date),
      })
    : undefined;

  if (f?.block)
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="message"
        title={t('fin.move.blocked')}
        sub={sub}
        footer={
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('fin.move.got_it')}
          </button>
        }
      >
        <div className="flex flex-col gap-3" data-move-blocked={f.block.code}>
          <Note tone="warn" icon="lock">
            {f.block.text}
          </Note>
          {f.block.ops.length ? (
            <MiniTable
              label={t('fin.move.block_ops')}
              empty=""
              headless
              phoneCards={false}
              onOpen={(key) => {
                const op = f.block!.ops.find((o) => o.id === key)!;
                onClose();
                onOpen({ kind: op.src, id: op.id });
              }}
              columns={[
                { key: 'what', label: t('fin.op.what') },
                { key: 'date', label: t('fin.op.date') },
                { key: 'amount', label: t('fin.op.amount'), numeric: true },
              ]}
              rows={f.block.ops.map((o) => ({
                key: o.id,
                cells: {
                  what: `${o.kind === 'fee_back' ? t('fin.fee.back') : t(`money.op.${o.kind}`)}${
                    o.report ? ` · ${o.report}` : ''
                  }`,
                  date: formatDateRu(o.date),
                  amount: formatSom(o.amount),
                },
              }))}
            />
          ) : null}
        </div>
      </Modal>
    );

  const pick = (value: string) => {
    setContractor(value);
    setAccount(null);
    setTarget(null);
    setErrors({});
  };
  const needTarget = plan?.targets != null && plan.targets.length > 0;
  const save = async () => {
    const bad: Record<string, string> = {};
    if (!contractor) bad.contractor = t('err.op_move_contractor');
    else if (plan?.problem)
      bad[needTarget && plan.problem.field === 'target' ? 'target' : 'contractor'] =
        plan.problem.text;
    if (!reason.trim()) bad.reason = t('err.op_reason_required');
    setErrors(bad);
    if (Object.keys(bad).length || !plan) return;
    setBusy(true);
    const res = await callApi(() =>
      api.api['operation-moves'][':kind'][':id'].$post({
        param: { kind, id },
        json: {
          contractorId: contractor,
          account: plan.account?.value ?? null,
          target: plan.target,
          reason: reason.trim(),
        },
      }),
    );
    setBusy(false);
    if (!res.ok) {
      const field = (res.error.details as { field?: string } | undefined)?.field ?? '';
      return setErrors({ [FIELDS.has(field) ? field : 'form']: errorText(res.error) });
    }
    const done = OperationMoved.parse(res.data);
    refresh();
    onClose();
    onOpen({ kind, id: done.id });
    toast(t('fin.move.done', { name: done.contractor.name }), { icon: 'repeat' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('fin.move.title')}
      sub={sub}
      dirty={contractor !== '' || reason !== ''}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-move-ok=""
            className={buttonClass('cta')}
            disabled={busy || !f || (contractor !== '' && !plan)}
            onClick={() => void save()}
          >
            <Icon name="repeat" size="sm" />
            {t('fin.move.ok')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-move-dialog={kind}>
        {form.isError ? <Note tone="bad">{failText(form.error)}</Note> : null}
        {errors.form ? (
          <Note tone="bad" alert>
            {errors.form}
          </Note>
        ) : null}
        <Field id={`${fid}-cp`} label={t('fin.move.contractor')} required error={errors.contractor}>
          {(control) => (
            <ContractorSelect
              {...control}
              data-move-contractor=""
              contractors={(f?.contractors ?? []).map((c) => ({
                id: c.id,
                name: c.name,
                inn: c.inn,
                label: c.archived ? t('fin.move.archived', { name: c.name }) : undefined,
              }))}
              value={contractor}
              onChange={pick}
            />
          )}
        </Field>
        {plan?.account ? (
          <Field
            id={`${fid}-acc`}
            label={t('fin.op.account')}
            required
            error={errors.account}
            hint={t('fin.move.acc_hint', {
              current: accountName(t, plan.account, plan.account.current),
              wanted: accountName(t, plan.account, plan.account.wanted),
            })}
          >
            {(control) => (
              <select
                {...control}
                data-move-account=""
                className={`${inputClass()} cursor-pointer`}
                value={account ?? plan.account!.value}
                onChange={(e) => setAccount(e.target.value)}
              >
                {plan.account!.options.map((o) => (
                  <option key={o.key} value={o.key}>
                    {accountOption(t, o)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : null}
        {needTarget ? (
          <Field
            id={`${fid}-target`}
            label={t(kind === 'sp' ? 'fin.move.target_sp' : 'fin.move.target_pt')}
            required
            error={errors.target}
          >
            {(control) => (
              <select
                {...control}
                data-move-target=""
                className={`${inputClass()} cursor-pointer`}
                value={target ?? plan!.target ?? ''}
                onChange={(e) => {
                  setTarget(e.target.value || null);
                  setErrors({});
                }}
              >
                <option value="">{t('fin.move.choose')}</option>
                {plan!.targets!.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.left === null
                      ? x.name
                      : t('fin.move.target_left', {
                          name: x.name,
                          left: formatSomWithUnit(x.left),
                        })}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : null}
        <Field id={`${fid}-why`} label={t('fin.move.reason_label')} required error={errors.reason}>
          {(control) => (
            <input
              {...control}
              data-move-reason=""
              className={inputClass()}
              value={reason}
              maxLength={REASON_MAX}
              placeholder={t('fin.move.reason_ph')}
              onChange={(e) => {
                setReason(e.target.value);
                setErrors({ ...errors, reason: undefined });
              }}
            />
          )}
        </Field>
        {contractor && planQuery.isError ? (
          <Note tone="bad">{failText(planQuery.error)}</Note>
        ) : null}
        {plan ? (
          <Box title={t('fin.move.plan')}>
            <div className="flex flex-col gap-2" data-move-plan="">
              {plan.lines.length ? (
                <MiniTable
                  label={t('fin.move.plan')}
                  empty=""
                  headless
                  phoneCards={false}
                  columns={[
                    { key: 'what', label: t('fin.op.what') },
                    { key: 'amount', label: t('fin.op.amount'), numeric: true },
                  ]}
                  rows={plan.lines.map((l, i) => ({
                    key: `${l.kind}:${i}`,
                    cells: {
                      what:
                        l.kind === 'month'
                          ? t('fin.move.line_month', { month: monthLabel(l.label as YearMonth) })
                          : l.kind === 'advance'
                            ? t('fin.move.line_advance')
                            : l.label,
                      amount: formatSom(l.amount),
                    },
                  }))}
                />
              ) : null}
              {plan.problem && !(needTarget && plan.problem.field === 'target') ? (
                <Note tone="warn">{plan.problem.text}</Note>
              ) : null}
            </div>
          </Box>
        ) : null}
        {f ? <Note icon="info">{t('fin.move.note', { name: f.contractor.name })}</Note> : null}
      </div>
    </Modal>
  );
}
