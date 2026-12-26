'use client';

import type { HandoverRow } from '@buhuchet/domain';
import { HandoverDone, type Employee, type HandoverPreview } from '@buhuchet/shared';
import {
  buttonClass,
  CheckRow,
  Field,
  Hint,
  inputClass,
  Modal,
  Note,
  Tag,
  useToast,
} from '@buhuchet/ui';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import {
  contractorSplit,
  emptyChoice,
  handoverRequest,
  missingRows,
  rowNote,
  rowValue,
  setRow,
  toAll,
  visibleRows,
  type HandoverChoice,
} from './handover-model';

const SELECT = `${inputClass()} cursor-pointer`;

type Target = HandoverPreview['to'][number];

/**
 * «Передать дела» (версия 223, П3; прототип modules/handover.js, `handDlg`): контрагенты, отдельные отчёты,
 * задачи и проекты, у каждой строки своё «Кому». `block` — «Передать и заблокировать»: одним запросом,
 * либо всё, либо ничего.
 */
export function HandoverDialog({
  employee,
  preview,
  block,
  open,
  onClose,
  onDone,
}: {
  employee: Employee;
  preview: HandoverPreview;
  block: boolean;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [choice, setChoice] = useState<HandoverChoice>(() => emptyChoice(preview));
  const [missing, setMissing] = useState<readonly HandoverRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const name = (to: string) => preview.to.find((e) => e.id === to)?.shortName ?? '';
  const change = (next: HandoverChoice) => {
    setChoice(next);
    setMissing([]);
    setError(null);
  };

  const save = async () => {
    const bad = missingRows(preview, choice);
    setMissing(bad);
    if (bad.length > 0) return;
    setBusy(true);
    const res = await callApi(() =>
      api.api.staff[':id'].handover.$post({
        param: { id: employee.id },
        json: handoverRequest(employee, block, choice),
      }),
    );
    setBusy(false);
    if (!res.ok) return setError(errorText(res.error));
    const done = HandoverDone.safeParse(res.data);
    onDone();
    onClose();
    const names = done.success ? done.data.to.map((e) => e.name).join(', ') : '';
    toast(t(block ? 'staff.hand.done_block' : 'staff.hand.done', { names }), {
      icon: block ? 'lock' : 'refresh',
    });
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        size="mid"
        title={t('staff.hand.title')}
        sub={t(block ? 'staff.hand.sub_block' : 'staff.hand.sub', { name: employee.fullName })}
        dirty={Object.values(choice.contractors).some(Boolean) || !!choice.all}
        footer={
          <>
            <button type="button" className={buttonClass('ghost')} onClick={onClose}>
              {t('btn.cancel')}
            </button>
            <button
              type="button"
              data-hand-ok=""
              className={buttonClass(block ? 'danger' : 'cta')}
              disabled={busy}
              onClick={() => void save()}
            >
              {t(block ? 'staff.hand.ok_block' : 'staff.hand.ok')}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3" data-hand-dialog="">
          {block ? (
            <Note tone="warn" icon="lock">
              {t('staff.hand.block_note')}
            </Note>
          ) : null}
          {error ? (
            <Note tone="bad" alert>
              {error}
            </Note>
          ) : null}
          <Field
            id={`${id}-all`}
            label={t('staff.hand.all')}
            required
            hint={t('staff.hand.all_hint')}
          >
            {(control) => (
              <select
                {...control}
                data-hand-all=""
                className={SELECT}
                value={choice.all}
                onChange={(e) => change(toAll(preview, e.target.value))}
              >
                <option value="">{t('staff.hand.choose')}</option>
                <Targets to={preview.to} />
              </select>
            )}
          </Field>
          <div className="flex flex-col">
            {visibleRows(preview).map(({ row, count }) => {
              const value = rowValue(choice, row);
              const label = t(`staff.hand.row.${row}`);
              return (
                <div
                  key={row}
                  data-hand-row={row}
                  className="flex items-center gap-3 border-b border-line py-2 last:border-b-0 max-md:flex-col max-md:items-stretch max-md:gap-1.5"
                >
                  <div className="min-w-0 grow">
                    <div className="text-[13px]">
                      <b>{label}</b> · <span data-hand-count="">{count}</span>
                    </div>
                    <Hint>{rowNote(preview, row, t)}</Hint>
                    {value === null ? (
                      <Hint>
                        {contractorSplit(choice).map(([to, n], i) => (
                          <span key={to}>
                            {i ? ', ' : ''}
                            {to ? (
                              name(to)
                            ) : (
                              <span className="text-danger-label">
                                {t('staff.hand.not_chosen')}
                              </span>
                            )}
                            {` — ${n}`}
                          </span>
                        ))}
                      </Hint>
                    ) : null}
                    {row === 'contractors' && count > 1 ? (
                      <button
                        type="button"
                        data-hand-pick=""
                        className="cursor-pointer text-[12.5px] text-link hover:underline max-md:min-h-9"
                        onClick={() => setPicking(true)}
                      >
                        {t('staff.hand.pick')}
                      </button>
                    ) : null}
                  </div>
                  <div className="flex-none md:w-[220px]">
                    <select
                      className={SELECT}
                      aria-label={t('staff.hand.to_row', { row: label })}
                      aria-invalid={missing.includes(row) || undefined}
                      aria-describedby={missing.includes(row) ? `${id}-${row}-e` : undefined}
                      value={value ?? ''}
                      onChange={(e) => change(setRow(choice, row, e.target.value))}
                    >
                      <option value="">
                        {t(value === null ? 'staff.hand.various' : 'staff.hand.to')}
                      </option>
                      <Targets to={preview.to} />
                    </select>
                    {missing.includes(row) ? (
                      <div
                        id={`${id}-${row}-e`}
                        role="alert"
                        className="mt-1 text-[12px] text-danger-label"
                      >
                        {t('err.handover_to')}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
          <Hint>{t('staff.hand.hint', { name: employee.shortName.replace(/\.$/, '') })}</Hint>
        </div>
      </Modal>
      {picking ? (
        <PickContractorsDialog
          employee={employee}
          preview={preview}
          value={choice.contractors}
          onClose={() => setPicking(false)}
          onDone={(contractors) => change({ ...choice, contractors })}
        />
      ) : null}
    </>
  );
}

function Targets({ to }: { to: readonly Target[] }) {
  return to.map((e) => (
    <option key={e.id} value={e.id}>
      {e.shortName}
    </option>
  ));
}

/** «Кому каких контрагентов» (прототип `handPick`): отметить часть, выбрать сотрудника, назначить. */
function PickContractorsDialog({
  employee,
  preview,
  value,
  onClose,
  onDone,
}: {
  employee: Employee;
  preview: HandoverPreview;
  value: Readonly<Record<string, string>>;
  onClose: () => void;
  onDone: (value: Readonly<Record<string, string>>) => void;
}) {
  const t = useT();
  const toast = useToast();
  const [draft, setDraft] = useState(value);
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set());
  const [to, setTo] = useState('');
  const assign = () => {
    if (!on.size) return toast(t('staff.hand.mark_first'), { bad: true });
    if (!to) return toast(t('staff.hand.choose_first'), { bad: true });
    setDraft({ ...draft, ...Object.fromEntries([...on].map((id) => [id, to])) });
    setOn(new Set());
  };
  return (
    <Modal
      open
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('staff.hand.pick_title')}
      sub={t('staff.hand.sub', { name: employee.fullName })}
      dirty={draft !== value}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-hand-pick-ok=""
            className={buttonClass('cta')}
            onClick={() => {
              onDone(draft);
              onClose();
            }}
          >
            {t('btn.done')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5" data-hand-pick-dialog="">
        <Hint>{t('staff.hand.pick_hint')}</Hint>
        <div className="max-h-[46vh] overflow-auto">
          {preview.contractors.map((c) => {
            const name = preview.to.find((e) => e.id === draft[c.id])?.shortName;
            return (
              <CheckRow
                key={c.id}
                kind="check"
                compact
                checked={on.has(c.id)}
                onChange={(checked) => {
                  const next = new Set(on);
                  if (checked) next.add(c.id);
                  else next.delete(c.id);
                  setOn(next);
                }}
                label={
                  <span className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 grow">
                      {c.name} {c.archived ? <Tag>{t('cp.tag.archived')}</Tag> : null}
                    </span>
                    <span className={name ? 'text-muted' : 'text-danger-label'}>
                      {name ?? t('staff.hand.not_chosen')}
                    </span>
                  </span>
                }
              />
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            className={`${SELECT} !w-auto`}
            aria-label={t('staff.hand.to_label')}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          >
            <option value="">{t('staff.hand.to')}</option>
            <Targets to={preview.to} />
          </select>
          <button
            type="button"
            data-hand-assign=""
            className={buttonClass('default', 'sm')}
            onClick={assign}
          >
            {t('staff.hand.assign')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
