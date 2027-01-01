'use client';

import {
  bishkekDate,
  bishkekTime,
  formatDateRu,
  formatMomentRu,
  formatSom,
  formatSomWithUnit,
  parseSom,
  projectPaymentProblem,
  projectRefundProblem,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  isRecordChanged,
  ProjectSaved,
  type ProjectCard,
  type ProjectPaymentWindow,
} from '@buhuchet/shared';
import {
  ActionMenu,
  Box,
  buttonClass,
  Field,
  FormGrid,
  Icon,
  iconButtonClass,
  inputClass,
  KeyValues,
  MiniTable,
  miniWide,
  Modal,
  Note,
  Pill,
  RecordChangedNotice,
  Tag,
  TOUCH_AREA,
  useToast,
  type ActionEntry,
  type KeyValueItem,
  type TimelineItem,
  FormFooter,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { MovedFromNote, MovedPill, MovedToNote, useOperationMove } from '../finance/operation-move';
import { useEffect, useEffectEvent, useId, useState } from 'react';
import { ApiFailure } from '../api-client';
import { openContractorCard } from '../contractors/card-store';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { RecordFiles } from '../files/record-files';
import { reasonNeeded, type ChangedPart } from '../finance/edit-reason';
import { WhyButton } from '../finance/finance-dialogs';
import { OpHistoryFold, OpMoreButton, OpWindowSub } from '../finance/op-window-parts';
import { InfoTip } from '../kpi/kpi-table';
import { useErrorText, useT } from '../l10n/provider';
import type { ApiErrorLike, Translate } from '../l10n/translate';
import { joinFailures, linkPicked, LinkPickRow, type PickedLink } from '../files/link-pick-row';
import { pickedMoneyFilesProblem, uploadMoneyFiles } from '../money/tax-data';
import { PayAccountField, usePayAccount } from '../mgmt/ops/pay-account-field';
import { useMgmtRefresh } from '../mgmt/money-data';
import { useShell } from '../shell/context';
import { openProjectCard } from './project-card-store';
import { projectPaymentHistoryText } from './project-history';
import {
  deleteProjectPayment,
  editProjectPayment,
  payProject,
  projectPaymentQuery,
  refundProject,
  usePaymentsRefresh,
} from './projects-data';
import { useRequestKey } from '../money/request-key';
import { AttachFilesInput } from '../files/gdrive';

/*
 * Оплаты по проекту — транши (задача 2.26, часть 2; ТЗ «Оплата по проекту траншами», «Окно оплаты»;
 * прототип modules/projects.js — вкладка «Оплаты» в `openProject`, `projPay`; modules/services.js
 * — `tranchDlg`; modules/fin-op.js — `opWin`, `opEditDlg`, `opDelDlg`, `opActs` с `src: 'pt'`). Блок
 * карточки: транши по дате, «изменена», кто записал, файлы, сумма, «Получено»; строка открывает окно
 * транша, «⋯» — его действия. Окно «Оплата по проекту», окно транша, «Изменить» и «Удалить» с причиной.
 * Файлы окно загружает после записи; сервер проверяет права, видимость проекта и суммы ещё раз.
 */

const todayBishkek = () => bishkekDate(new Date());

type Errors = Partial<Record<'date' | 'amount' | 'files' | 'reason', string>>;

/** Окна траншей, которые открывают карточка проекта, её меню и журнал «Финансовых операций». */
export type ProjectPaymentAction =
  | {
      act: 'pay';
      project: {
        id: string;
        name: string;
        contractor: string;
        contractorId: string;
        left: number | null;
      };
    }
  | {
      /** «Возврат по проекту» (П9 аудита 06.12); `cancel` — из окна «Отменить проект?». */
      act: 'refund';
      project: { id: string; name: string; contractor: string; paid: number };
      cancel?: boolean;
    }
  | { act: 'payment'; id: string }
  | { act: 'payment-edit'; id: string }
  | { act: 'payment-delete'; id: string };

/** «Записать оплату» из карточки или меню проекта: остаток — при заданной стоимости. */
export const payAction = (p: {
  id: string;
  name: string;
  contractor: { id: string; name: string };
  money: { plan: number | null; paid: number } | null;
}): ProjectPaymentAction => ({
  act: 'pay',
  project: {
    id: p.id,
    name: p.name,
    contractor: p.contractor.name,
    contractorId: p.contractor.id,
    left: p.money?.plan ? Math.max(0, p.money.plan - p.money.paid) : null,
  },
});

/** «Возврат по проекту» из карточки или меню проекта (прототип v196 `projBack`). */
export const refundAction = (
  p: { id: string; name: string; contractor: { name: string } },
  paid: number,
  cancel = false,
): ProjectPaymentAction => ({
  act: 'refund',
  project: { id: p.id, name: p.name, contractor: p.contractor.name, paid },
  cancel,
});

/** Отказ сервера — под полем, если он про поле, иначе — всплывающим сообщением. */
function useFail(setErrors: (e: Errors) => void) {
  const toast = useToast();
  const errorText = useErrorText();
  return (error: ApiErrorLike & { details?: unknown }) => {
    const message = errorText(error);
    const field = (error.details as { field?: string } | undefined)?.field;
    if (field === 'date' || field === 'amount' || field === 'reason')
      return setErrors({ [field]: message });
    toast(message, { bad: true });
  };
}

/* ───────────── Блок карточки «Оплаты» ───────────── */

/**
 * «Оплаты · N» (прототип v136 `openProject`, вкладка «Оплаты»): кнопка «Записать оплату» — с правом, пока
 * проект идёт и не получена вся стоимость; строки по дате; «Получено» внизу; про журнал — под «?».
 */
export function PaymentsBox({
  t,
  p,
  onAction,
}: {
  t: Translate;
  p: ProjectCard;
  onAction: (a: ProjectPaymentAction) => void;
}) {
  const [menu, setMenu] = useState<{ el: HTMLElement; items: ActionEntry[] } | null>(null);
  const pays = p.payments ?? [];
  const money = p.money!;
  const full = !!money.plan && money.plan - money.paid <= 0;
  // Прототип v136: «Записать оплату» в блоке — пока проект идёт («Планируется», «В работе»).
  const live = p.status === 'planned' || p.status === 'in_progress';
  const title = t('proj.pays.title', { n: pays.length });

  // Меню «⋯» транша (прототип opMenuBtn → opActs с `pt`): «Открыть», «Изменить», «Открыть источник»
  // («Проект «…»» — эта же карточка), «Удалить».
  const rowMenu = (x: (typeof pays)[number]): ActionEntry[] => [
    {
      id: 'open',
      label: t('fin.op.act_open'),
      icon: 'list',
      run: () => onAction({ act: 'payment', id: x.id }),
    },
    {
      id: 'edit',
      label: t('fin.op.edit'),
      icon: 'edit',
      disabled: !!x.locks.edit,
      reason: x.locks.edit?.text,
      run: () => onAction({ act: 'payment-edit', id: x.id }),
    },
    {
      id: 'source',
      label: t('fin.op.source'),
      icon: 'link',
      sub: t('fin.pt.source', { name: p.name }),
      run: () => openProjectCard(p.id),
    },
    { id: 's1', separator: true },
    {
      id: 'delete',
      label: t('fin.del.ok'),
      icon: 'trash',
      danger: true,
      disabled: !!x.locks.del,
      reason: x.locks.del?.text,
      run: () => onAction({ act: 'payment-delete', id: x.id }),
    },
  ];

  return (
    <Box
      title={
        <span className="inline-flex items-center gap-1.5">
          {title}
          <span className="font-normal tracking-normal normal-case">
            <InfoTip label={t('proj.pays.tip_label')} text={t('proj.pays.hint')} />
          </span>
        </span>
      }
      actions={
        (p.can.keep && money.paid > 0) || (p.can.pay && live && !full) ? (
          <span className="inline-flex flex-wrap gap-1.5">
            {/* П9 аудита 06.12 (прототип v196): «Возврат по проекту», когда что-то получено. */}
            {p.can.keep && money.paid > 0 ? (
              <button
                type="button"
                data-pj-back=""
                className={buttonClass('default', 'sm')}
                onClick={() => onAction(refundAction(p, money.paid))}
              >
                <Icon name="refresh" size="sm" />
                {t('proj.back.act')}
              </button>
            ) : null}
            {p.can.pay && live && !full ? (
              <button
                type="button"
                data-pj-pay=""
                className={buttonClass('default', 'sm')}
                onClick={() => onAction(payAction(p))}
              >
                <Icon name="wallet" size="sm" />
                {t('proj.act.pay')}
              </button>
            ) : null}
          </span>
        ) : undefined
      }
    >
      <div data-pj-pays={p.id} className="contents">
        {pays.length ? (
          <MiniTable
            label={title}
            empty=""
            onOpen={(key) => onAction({ act: 'payment', id: key })}
            columns={[
              { key: 'date', label: t('proj.pays.col.date') },
              { key: 'note', label: t('proj.pays.col.note') },
              { key: 'by', label: t('proj.pays.col.by') },
              { key: 'files', label: t('proj.pays.col.files') },
              { key: 'amount', label: t('proj.pays.col.amount'), numeric: true },
              { key: 'menu', label: '', actions: true, width: 36 },
            ]}
            rows={[
              ...pays.map((x) => ({
                key: x.id,
                blank: [...(x.note ? [] : ['note']), ...(x.files.length ? [] : ['files'])],
                wide: miniWide({ note: x.note, files: x.files.join(', ') }),
                cells: {
                  date: (
                    <span className="inline-flex flex-wrap items-center gap-1.5" data-pt-row={x.id}>
                      {formatDateRu(x.date)}
                      {x.back ? <Tag tone="caution">{t('proj.pays.back')}</Tag> : null}
                      {x.edited ? <Tag tone="warn">{t('proj.pays.edited')}</Tag> : null}
                    </span>
                  ),
                  note: x.note,
                  by: x.by ?? '—',
                  files: x.files.length ? (
                    x.files.join(', ')
                  ) : (
                    <span className="text-faint">—</span>
                  ),
                  amount: (
                    <span className="tabular-nums">
                      {x.back ? '−' : ''}
                      {formatSom(x.amount)}
                    </span>
                  ),
                  menu: (
                    <button
                      type="button"
                      data-pt-menu={x.id}
                      aria-label={t('proj.pays.menu')}
                      title={t('grid.actions')}
                      className={`${iconButtonClass('sm')} ${TOUCH_AREA}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenu({ el: e.currentTarget, items: rowMenu(x) });
                      }}
                    >
                      <Icon name="more" size="sm" />
                    </button>
                  ),
                },
              })),
              // Итог «Получено» — строкой таблицы, как `tr.m-total` прототипа.
              {
                key: 'total',
                total: true,
                blank: ['note', 'by', 'files', 'menu'],
                cells: {
                  date: t('proj.pays.total'),
                  amount: (
                    <span className="tabular-nums" data-pj-paid="">
                      {formatSom(money.paid)}
                    </span>
                  ),
                },
              },
            ]}
          />
        ) : (
          <span className="text-faint">{t('proj.pays.empty')}</span>
        )}
      </div>
      {menu ? (
        <ActionMenu
          items={menu.items}
          place={{ anchor: menu.el }}
          label={t('grid.actions')}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </Box>
  );
}

/* ───────────── Окна по действию ───────────── */

/**
 * Окно по действию (карточка, меню проекта, журнал): «Записать оплату», окно транша, «Изменить» и
 * «Удалить» — загружают транш; замок, который успел появиться, — уведомлением.
 */
export function ProjectPaymentActionDialog({
  action,
  open,
  onClose,
}: {
  action: ProjectPaymentAction;
  open: boolean;
  onClose: () => void;
}) {
  const refresh = usePaymentsRefresh();
  if (action.act === 'pay')
    return (
      <ProjectPayDialog project={action.project} open={open} onClose={onClose} onDone={refresh} />
    );
  if (action.act === 'refund')
    return (
      <ProjectRefundDialog
        project={action.project}
        cancel={!!action.cancel}
        open={open}
        onClose={onClose}
        onDone={refresh}
      />
    );
  if (action.act === 'payment')
    return <ProjectPaymentWindowDialog id={action.id} open={open} onClose={onClose} />;
  return (
    <PaymentById
      id={action.id}
      act={action.act === 'payment-edit' ? 'edit' : 'delete'}
      open={open}
      onClose={onClose}
    />
  );
}

/** Замок, появившийся после загрузки строки, — уведомлением, окно не открывается. */
function useLockToast(text: string | null, onClose: () => void) {
  const toast = useToast();
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!text) return;
    toast(text, { icon: 'lock', bad: true });
    close();
  }, [text, toast]);
}

function PaymentById({
  id,
  act,
  open,
  onClose,
}: {
  id: string;
  act: 'edit' | 'delete';
  open: boolean;
  onClose: () => void;
}) {
  const refresh = usePaymentsRefresh();
  const query = useQuery(projectPaymentQuery(id));
  const p = query.data;
  const lock = p ? ((act === 'edit' ? p.locks.edit : p.locks.del)?.text ?? null) : null;
  useLockToast(lock, onClose);
  if (!p || lock) return null;
  if (act === 'edit')
    return <ProjectPaymentEditDialog payment={p} open={open} onClose={onClose} onDone={refresh} />;
  return <ProjectPaymentDeleteDialog payment={p} open={open} onClose={onClose} onDone={refresh} />;
}

/* ───────────── «Оплата по проекту» ───────────── */

/**
 * «Оплата по проекту» (прототип `projPay` → `tranchDlg`): сумма (подставлен остаток; при стоимости — не
 * больше его, без неё — любая), дата (не позже сегодняшней), комментарий, файлы «платёжка, чек» и «Из
 * файлов контрагента» (блок 2, пункт 9).
 */
export function ProjectPayDialog({
  project,
  open,
  onClose,
  onDone,
}: {
  project: {
    id: string;
    name: string;
    contractor: string;
    contractorId: string;
    left: number | null;
  };
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const requestKey = useRequestKey(open);
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const { access } = useShell();
  const id = useId();
  const canUpload = access.feature('files') && access.can('filesUpload');
  const left = project.left;
  const [amount, setAmount] = useState(left !== null && left > 0 ? formatSom(left, 'auto') : '');
  const [date, setDate] = useState(todayBishkek);
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<File[]>([]);
  const [links, setLinks] = useState<PickedLink[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const fail = useFail(setErrors);
  const account = usePayAccount();
  const refreshMgmt = useMgmtRefresh();

  const save = async () => {
    const n = parseSom(amount);
    const problem = projectPaymentProblem(n, left);
    if (problem)
      return setErrors({
        amount: t(`err.${problem.problem}` as UiTextKey, {
          amount: problem.amount !== undefined ? formatSomWithUnit(problem.amount) : '',
        }),
      });
    // Пустая дата — сегодняшняя, как в прототипе (tranchDlg).
    const paidOn = date || todayBishkek();
    if (paidOn > todayBishkek()) return setErrors({ date: t('fin.edit.date_future') });
    const bad = pickedMoneyFilesProblem(t, errorText, picked);
    if (bad) return setErrors({ files: bad });
    setBusy(true);
    const res = await payProject(project.id, {
      amount: n ?? 0,
      date: paidOn,
      note: note.trim(),
      files: picked.length + links.length,
      requestKey,
      ...account.body,
    });
    const saved = res.ok ? ProjectSaved.safeParse(res.data) : null;
    if (res.ok && saved?.success) {
      const source = { kind: 'project_payment' as const, id: saved.data.id };
      const failedUpload = joinFailures(
        picked.length ? await uploadMoneyFiles(t, errorText, source, picked) : null,
        await linkPicked(t, errorText, source, links),
      );
      setBusy(false);
      onDone();
      refreshMgmt();
      onClose();
      if (failedUpload) toast(failedUpload, { bad: true });
      return void toast(t('proj.pay.done'), { icon: 'wallet' });
    }
    setBusy(false);
    if (res.ok) return void toast(t('err.unknown'), { bad: true });
    fail(res.error);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={picked.length > 0 || links.length > 0 || note !== ''}
      title={t('proj.pay.title')}
      sub={t('proj.pay.sub', { name: project.name, cp: project.contractor })}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-pt-ok"
          label={t('proj.pay.ok')}
          busy={busy || account.pending}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-pj-pay-dlg={project.id}>
        <FormGrid>
          <Field
            id={`${id}-amount`}
            label={t('proj.pay.amount')}
            required
            hint={
              left !== null
                ? t('proj.pay.left', { amount: formatSomWithUnit(left) })
                : t('proj.pay.any')
            }
            error={errors.amount}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                data-pt-amount=""
                className={`${inputClass()} tabular-nums`}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setErrors((x) => ({ ...x, amount: undefined }));
                }}
              />
            )}
          </Field>
          <Field id={`${id}-date`} label={t('proj.pay.date')} required error={errors.date}>
            {(control) => (
              <input
                {...control}
                type="date"
                data-pt-date=""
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
          <PayAccountField account={account} />
          <Field id={`${id}-note`} label={t('proj.pay.note')} full>
            {(control) => (
              <input
                {...control}
                type="text"
                data-pt-note=""
                maxLength={500}
                placeholder={t('proj.pay.note_ph')}
                className={inputClass()}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {canUpload ? (
            <Field id={`${id}-files`} label={t('proj.pay.files')} full error={errors.files}>
              {(control) => (
                <div>
                  <LinkPickRow
                    contractorId={project.contractorId}
                    picked={links}
                    onChange={setLinks}
                  />
                  <AttachFilesInput
                    what={t('proj.pay.sub', { name: project.name, cp: project.contractor })}
                    attr="data-pt-files"
                    control={control}
                    onPick={(files) => {
                      setPicked(files);
                      setErrors((x) => ({ ...x, files: undefined }));
                    }}
                  />
                </div>
              )}
            </Field>
          ) : null}
        </FormGrid>
      </div>
    </Modal>
  );
}

/* ───────────── «Возврат по проекту» ───────────── */

/**
 * «Возврат по проекту» (ТЗ «Доработки 06.12.2026: исправления по аудиту», П9; прототип v196 `projBack`):
 * сумма (подставлено всё полученное, не больше него), дата (не позже сегодняшней), комментарий;
 * «Оформить возврат». Из окна «Отменить проект?» (`cancel`) проект после возврата — «Отменён».
 */
export function ProjectRefundDialog({
  project,
  cancel,
  open,
  onClose,
  onDone,
}: {
  project: { id: string; name: string; contractor: string; paid: number };
  cancel: boolean;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const requestKey = useRequestKey(open);
  const t = useT();
  const toast = useToast();
  const id = useId();
  const [amount, setAmount] = useState(formatSom(project.paid, 'auto'));
  const [date, setDate] = useState(todayBishkek);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const fail = useFail(setErrors);

  const save = async () => {
    const n = parseSom(amount);
    const problem = projectRefundProblem(n, project.paid);
    const amountError = !problem
      ? ''
      : problem.problem === 'op_amount_required'
        ? t('money.amount_invalid')
        : t(`err.${problem.problem}` as UiTextKey, {
            amount: problem.amount !== undefined ? formatSomWithUnit(problem.amount) : '',
          });
    const dateError = !date
      ? t('fin.edit.date_required')
      : date > todayBishkek()
        ? t('fin.edit.date_future')
        : '';
    if (amountError || dateError)
      return setErrors({ amount: amountError || undefined, date: dateError || undefined });
    setBusy(true);
    const res = await refundProject(project.id, {
      amount: n ?? 0,
      date,
      note: note.trim(),
      cancel,
      requestKey,
    });
    setBusy(false);
    if (!res.ok) return fail(res.error);
    onDone();
    onClose();
    toast(t('proj.back.done'), { icon: 'refresh' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={note !== ''}
      title={t('proj.back.title')}
      sub={t('proj.pay.sub', { name: project.name, cp: project.contractor })}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-pb-ok"
          label={t('proj.back.ok')}
          busy={busy}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div data-pj-back-dlg={project.id}>
        <FormGrid>
          <Field
            id={`${id}-amount`}
            label={t('proj.pay.amount')}
            required
            hint={t('proj.back.got', { amount: formatSomWithUnit(project.paid) })}
            error={errors.amount}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                data-pb-amount=""
                className={`${inputClass()} tabular-nums`}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setErrors((x) => ({ ...x, amount: undefined }));
                }}
              />
            )}
          </Field>
          <Field id={`${id}-date`} label={t('proj.pay.date')} required error={errors.date}>
            {(control) => (
              <input
                {...control}
                type="date"
                data-pb-date=""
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
          <Field id={`${id}-note`} label={t('proj.pay.note')} full>
            {(control) => (
              <input
                {...control}
                type="text"
                data-pb-note=""
                maxLength={500}
                placeholder={t('proj.back.note_ph')}
                className={inputClass()}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

/* ───────────── Окно транша ───────────── */

function historyItems(t: Translate, rows: ProjectPaymentWindow['history']): TimelineItem[] {
  return rows.map((h) => {
    const at = new Date(h.at);
    return {
      id: String(h.id),
      date: formatDateRu(bishkekDate(at)),
      time: bishkekTime(at),
      text: projectPaymentHistoryText(t, h),
      who: h.actor ?? t('status.system'),
    };
  });
}

/**
 * Окно оплаты по проекту (прототип v136 opWin с `pt`): тип, сумма, контрагент и дата — в шапке; ниже —
 * «За что» (проект и комментарий), «Проект: получено X из Y», счёт организации, отметки, файлы и
 * свёрнутая «История» (изменения, кто создал и изменил). Внизу — «Действия» («Открыть источник» —
 * карточка проекта, «Удалить») и «Изменить» с замком.
 */
export function ProjectPaymentWindowDialog({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const refresh = usePaymentsRefresh();
  const move = useOperationMove('pt');
  const query = useQuery(projectPaymentQuery(id));
  const [del, setDel] = useState<DialogSlot<ProjectPaymentWindow> | null>(null);
  const [edit, setEdit] = useState<DialogSlot<ProjectPaymentWindow> | null>(null);
  const [more, setMore] = useState<HTMLElement | null>(null);
  const p = query.data;
  const failed =
    query.isError && !p
      ? errorText(
          query.error instanceof ApiFailure ? query.error.error : { code: 'unknown', message: '' },
        )
      : null;
  const lock = p && !p.deleted ? (p.locks.edit ?? p.locks.del) : null;
  // Возврат по проекту — свой вид (прототип v196 `opMeta`: OP_PTB).
  const kind = t(p?.back ? 'fin.pt.back' : 'fin.pt.kind');
  const openContractor = () => {
    if (!p) return;
    onClose();
    openContractorCard({ id: p.contractor.id }, 'money');
  };

  const items: KeyValueItem[] = [];
  if (p) {
    const what = p.note ? `${p.project.name} · ${p.note}` : p.project.name;
    items.push(
      { id: 'what', label: t('fin.op.what'), value: what },
      {
        id: 'proj',
        label: t('fin.pt.received'),
        value: (
          <span className="tabular-nums" data-pt-received="">
            {p.project.plan
              ? t('fin.pt.received_of', {
                  paid: formatSomWithUnit(p.project.paid),
                  plan: formatSomWithUnit(p.project.plan),
                })
              : formatSomWithUnit(p.project.paid)}
          </span>
        ),
      },
      {
        id: 'acc',
        label: t('fin.op.account'),
        value: (
          <span className="inline-flex items-center gap-1">
            <Icon name="building" size="sm" />
            {t('fin.op.acc_org')}
          </span>
        ),
      },
    );
    // «Примечание» — комментарий транша (прототип opWin: `v.note !== v.what`).
    if (p.note && p.note !== what)
      items.push({ id: 'note', label: t('fin.op.note'), value: p.note });
  }

  // «Действия» (прототип `opActs(d, false)` с `pt`): «Изменить», «Открыть источник» — карточка
  // проекта, «Удалить»; у удалённой оплаты — только источник.
  const actions: ActionEntry[] = [];
  if (p) {
    const source: ActionEntry = {
      id: 'source',
      label: t('fin.op.source'),
      icon: 'link',
      sub: t('fin.pt.source', { name: p.project.name }),
      run: () => {
        onClose();
        openProjectCard(p.project.id);
      },
    };
    if (p.deleted) actions.push(source);
    else
      actions.push(
        {
          id: 'edit',
          label: t('fin.op.edit'),
          icon: 'edit',
          disabled: !!p.locks.edit,
          reason: p.locks.edit?.text,
          run: () => setEdit(openSlot(p)),
        },
        ...move.entry(p),
        source,
        { id: 's1', separator: true },
        {
          id: 'delete',
          label: t('fin.del.ok'),
          icon: 'trash',
          danger: true,
          disabled: !!p.locks.del,
          reason: p.locks.del?.text,
          run: () => setDel(openSlot(p)),
        },
      );
  }

  const footer = (
    <>
      {p ? (
        <OpMoreButton t={t} open={more !== null} onClick={(el) => setMore(more ? null : el)} />
      ) : null}
      <div className="flex-1" />
      {p && !p.deleted ? (
        <WhyButton
          icon="edit"
          label={t('fin.op.edit')}
          why={p.locks.edit?.text ?? null}
          data="edit"
          cta
          onClick={() => setEdit(openSlot(p))}
        />
      ) : null}
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="mid"
      title={p ? t('fin.op.title', { kind, amount: formatSomWithUnit(p.amount) }) : ''}
      label={p ? undefined : t('fin.pt.open')}
      sub={
        p ? (
          <OpWindowSub name={p.contractor.name} date={p.date} onContractor={openContractor} />
        ) : undefined
      }
      footer={footer}
    >
      <div className="flex flex-col gap-3.5" data-pt-window={id}>
        {failed ? <Note tone="bad">{failed}</Note> : null}
        {p && (p.deleted || p.edited) ? (
          <div className="flex flex-wrap gap-1.5">
            {p.moved.to ? (
              <MovedPill t={t} />
            ) : p.deleted ? (
              <Pill tone="bad" icon="trash">
                {t('fin.op.deleted_pill')}
              </Pill>
            ) : null}
            {p.edited ? (
              <Pill tone="warn" icon="edit">
                {t('fin.op.edited_pill')}
              </Pill>
            ) : null}
          </div>
        ) : null}
        {p?.deleted && p.moved.to ? (
          <MovedToNote t={t} to={p.moved.to} deleted={p.deleted} onOpen={move.openMoved} />
        ) : p?.deleted ? (
          <Note tone="bad" icon="trash">
            <b>{t('fin.op.deleted_pill')}</b>
            {' · '}
            {t('fin.op.deleted', {
              name: p.deleted.name ?? '—',
              at: formatMomentRu(new Date(p.deleted.at)),
              reason: p.deleted.reason,
            })}
          </Note>
        ) : lock ? (
          <Note icon="lock">{lock.text}</Note>
        ) : null}
        {p?.moved.from && !p.deleted ? <MovedFromNote t={t} from={p.moved.from} /> : null}
        {p ? (
          <Box>
            <KeyValues items={items} />
          </Box>
        ) : null}
        {p && p.files !== null ? (
          <RecordFiles source={{ kind: 'project_payment', id: p.id }} what={p.contractor.name} />
        ) : null}
        {p ? (
          <OpHistoryFold
            t={t}
            items={historyItems(t, p.history)}
            created={p.created}
            updated={p.updated}
          />
        ) : null}
      </div>
      {more && p ? (
        <ActionMenu
          items={actions}
          place={{ anchor: more }}
          label={t('status.act.more')}
          onClose={() => setMore(null)}
        />
      ) : null}
      {move.dialogs}
      {del ? (
        <ProjectPaymentDeleteDialog
          key={`del-${del.n}`}
          payment={del.data}
          open={del.open}
          onClose={() => setDel(closeSlot)}
          onDone={refresh}
        />
      ) : null}
      {edit ? (
        <ProjectPaymentEditDialog
          key={`edit-${edit.n}`}
          payment={edit.data}
          open={edit.open}
          onClose={() => setEdit(closeSlot)}
          onDone={refresh}
        />
      ) : null}
    </Modal>
  );
}

/* ───────────── «Изменить» и «Удалить» ───────────── */

/**
 * «Изменить: оплата по проекту» (прототип opEditDlg с `pt`): сумма (при стоимости — не больше неё без
 * остальных траншей), дата, примечание, «Добавить файлы», причина — если меняются сумма или дата.
 */
export function ProjectPaymentEditDialog({
  payment: p,
  open,
  onClose,
  onDone,
}: {
  payment: ProjectPaymentWindow;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const { access } = useShell();
  const id = useId();
  const canUpload = access.feature('files') && access.can('filesUpload');
  const [amount, setAmount] = useState(formatSom(p.amount, 'auto'));
  const [date, setDate] = useState<string>(p.date);
  const [note, setNote] = useState(p.note);
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<File[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = useFail(setErrors);
  const kind = t(p.back ? 'fin.pt.back' : 'fin.pt.kind');

  const save = async () => {
    const n = parseSom(amount);
    if (n === null || n <= 0) return setErrors({ amount: t('err.op_amount_required') });
    if (p.max !== null && n > p.max)
      return setErrors({
        amount: t(p.back ? 'err.op_project_back_over' : 'err.op_project_over', {
          max: formatSomWithUnit(p.max),
        }),
      });
    if (n < p.min)
      return setErrors({ amount: t('err.op_project_back_min', { min: formatSomWithUnit(p.min) }) });
    if (!date) return setErrors({ date: t('fin.edit.date_required') });
    if (date > p.today) return setErrors({ date: t('fin.edit.date_future') });
    const parts: ChangedPart[] = [];
    if (n !== p.amount) parts.push('amount');
    if (date !== p.date) parts.push('date');
    const bad = pickedMoneyFilesProblem(t, errorText, picked);
    if (bad) return setErrors({ files: bad });
    // Новые файлы — к траншу после сохранения, каждый — своей строкой истории.
    const upload = async () =>
      picked.length
        ? uploadMoneyFiles(t, errorText, { kind: 'project_payment', id: p.id }, picked)
        : null;
    if (parts.length === 0 && note === p.note) {
      if (picked.length === 0) {
        onClose();
        return void toast(t('fin.edit.same'), { icon: 'info' });
      }
      setBusy(true);
      const failedUpload = await upload();
      setBusy(false);
      onDone();
      onClose();
      if (failedUpload) toast(failedUpload, { bad: true });
      return void toast(t('fin.edit.done'), { icon: 'edit' });
    }
    if (parts.length > 0 && !reason.trim())
      return setErrors({ reason: reasonNeeded(t, parts, false) });
    setBusy(true);
    const res = await editProjectPayment(p.id, {
      version: p.version,
      amount: n,
      date,
      note,
      reason: reason.trim(),
    });
    if (res.ok) {
      const failedUpload = await upload();
      setBusy(false);
      onDone();
      onClose();
      if (failedUpload) toast(failedUpload, { bad: true });
      return void toast(t('fin.edit.done'), { icon: 'edit' });
    }
    setBusy(false);
    if (isRecordChanged(res.error)) return setChanged(true);
    fail(res.error);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={reason !== '' || picked.length > 0}
      title={t('fin.edit.title', { kind: kind.toLowerCase() })}
      sub={t('fin.edit.sub', {
        name: p.contractor.name,
        amount: formatSomWithUnit(p.amount),
        date: formatDateRu(p.date),
      })}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-pt-ok"
          label={t('btn.save')}
          busy={busy}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-pt-edit={p.id}>
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={onClose}
            reloading={false}
          />
        ) : null}
        <FormGrid>
          <Field
            id={`${id}-amount`}
            label={t('fin.edit.amount')}
            required
            hint={
              p.max !== null ? t('fin.edit.max', { amount: formatSomWithUnit(p.max) }) : undefined
            }
            error={errors.amount}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                data-pt-amount=""
                className={`${inputClass()} tabular-nums`}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setErrors((x) => ({ ...x, amount: undefined, reason: undefined }));
                }}
              />
            )}
          </Field>
          <Field id={`${id}-date`} label={t('fin.edit.date')} required error={errors.date}>
            {(control) => (
              <input
                {...control}
                type="date"
                data-pt-date=""
                max={p.today}
                className={inputClass()}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setErrors((x) => ({ ...x, date: undefined, reason: undefined }));
                }}
              />
            )}
          </Field>
          <Field id={`${id}-note`} label={t('fin.edit.note')} full>
            {(control) => (
              <input
                {...control}
                type="text"
                data-pt-note=""
                maxLength={500}
                className={inputClass()}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {p.files !== null && canUpload ? (
            <Field
              id={`${id}-files`}
              label={t('fin.edit.files')}
              full
              hint={p.files > 0 ? t('fin.edit.files_have', { n: p.files }) : undefined}
              error={errors.files}
            >
              {(control) => (
                <AttachFilesInput
                  what={p.contractor.name}
                  attr="data-pt-files"
                  control={control}
                  onPick={(files) => {
                    setPicked(files);
                    setErrors((x) => ({ ...x, files: undefined }));
                  }}
                />
              )}
            </Field>
          ) : null}
          <Field
            id={`${id}-why`}
            label={t('fin.edit.reason')}
            full
            hint={t('fin.edit.reason_hint')}
            error={errors.reason}
          >
            {(control) => (
              <textarea
                {...control}
                data-pt-reason=""
                maxLength={500}
                placeholder={t('fin.edit.reason_ph')}
                className={`${inputClass()} min-h-14 resize-y leading-normal`}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setErrors((x) => ({ ...x, reason: undefined }));
                }}
              />
            )}
          </Field>
        </FormGrid>
        <Note icon="info">{t(p.back ? 'fin.edit.info' : 'fin.edit.info_move')}</Note>
      </div>
    </Modal>
  );
}

/**
 * «Удалить» транш (прототип opDelDlg с `pt`): причина обязательна, «Получено» по проекту уменьшится;
 * транш получает отметку «Удалена» и виден с «Показать удалённые».
 */
export function ProjectPaymentDeleteDialog({
  payment: p,
  open,
  onClose,
  onDone,
}: {
  payment: ProjectPaymentWindow;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const id = useId();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const fail = useFail(setErrors);
  const amount = formatSomWithUnit(p.amount);

  const save = async () => {
    if (!reason.trim()) return setErrors({ reason: t('err.op_reason_required') });
    setBusy(true);
    const res = await deleteProjectPayment(p.id, reason.trim());
    setBusy(false);
    if (!res.ok) return fail(res.error);
    onDone();
    onClose();
    toast(t('fin.del.done'), { icon: 'trash' });
  };

  const sub = t('fin.del.sub', {
    kind: t(p.back ? 'fin.pt.back' : 'fin.pt.kind'),
    name: p.contractor.name,
    amount,
    date: formatDateRu(p.date),
  });

  // Возврат, после которого клиент заплатил снова: без него «Получено» стало бы больше стоимости.
  if (p.back && p.min > 0)
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        title={t('fin.del.title_blocked')}
        sub={sub}
        footer={
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('fin.del.understood')}
          </button>
        }
      >
        <div data-pt-delete-blocked={p.id}>
          <Note tone="warn" icon="lock">
            {t('err.project_back_delete_over', {
              paid: formatSomWithUnit(p.project.paid + p.amount),
              amount: formatSomWithUnit(p.project.plan ?? 0),
            })}
          </Note>
        </div>
      </Modal>
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={!!reason}
      title={t('fin.del.title')}
      sub={sub}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-pt-ok"
          label={t('fin.del.ok')}
          icon="trash"
          danger
          busy={busy}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3" data-pt-delete={p.id}>
        <Note icon="history">
          {t(p.back ? 'fin.del.cons.ptb' : 'fin.del.cons.pt')} {t('fin.del.keep')}
        </Note>
        <Field id={`${id}-reason`} label={t('fin.del.reason')} required full error={errors.reason}>
          {(control) => (
            <textarea
              {...control}
              data-pt-reason=""
              maxLength={500}
              placeholder={t('fin.del.reason_ph')}
              className={`${inputClass()} min-h-16 resize-y leading-normal`}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setErrors({});
              }}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

/** Окно действия транша в слоте (карточка проекта, меню, журнал). */
export function ProjectPaymentSlot({
  slot,
  onClose,
}: {
  slot: DialogSlot<ProjectPaymentAction> | null;
  onClose: () => void;
}) {
  if (!slot) return null;
  return (
    <ProjectPaymentActionDialog
      key={`pt-${slot.n}`}
      action={slot.data}
      open={slot.open}
      onClose={onClose}
    />
  );
}
