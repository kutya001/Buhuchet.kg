'use client';

import {
  addDays,
  bishkekDate,
  formatDateRu,
  substitutionOpen,
  substitutionPeriod,
  substitutionStage,
  type SubstitutionStage,
} from '@buhuchet/domain';
import {
  isRecordChanged,
  Substitutions,
  type Substitution,
  type Substitutions as SubstitutionsData,
} from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  ConfirmDialog,
  Field,
  FormFooter,
  FormGrid,
  Icon,
  inputClass,
  Modal,
  Note,
  Pill,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, callApi, type ApiResult } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useT } from '../l10n/provider';
import { useShell } from '../shell/context';
import { substitutionsQuery, useStaffRefresh } from './staff-data';

/*
 * «Замещение» на время отпуска (версия 223, П4; прототип modules/deputy.js): блок в карточке сотрудника и в
 * «Моём профиле», окна «Назначить», «Предложить», «Изменить замещение» и «Отклонить предложение».
 */

const TONE = {
  waiting: 'warn',
  soon: 'info',
  now: 'ok',
  ended: 'plain',
  declined: 'bad',
} as const satisfies Record<SubstitutionStage, string>;

interface Person {
  id: string;
  shortName: string;
  fullName: string;
}

/** Что открыто в окне: новое назначение, предложение на свои дни или срок назначенного. */
type FormMode = { kind: 'assign' | 'propose' } | { kind: 'change'; row: Substitution };

/** Ответ сервера — сразу в блок того, чья карточка открыта; остальные списки — заново. */
function useSubstitutionSave(of: string) {
  const client = useQueryClient();
  const refresh = useStaffRefresh();
  return (res: ApiResult<unknown>) => {
    const body = res.ok ? Substitutions.safeParse(res.data) : null;
    refresh();
    // Кому что видно, решает сервер по датам: списки контрагентов, отчётов и задач — тоже заново.
    void client.invalidateQueries({ queryKey: ['list'] });
    if (body?.success) client.setQueryData(substitutionsQuery(of).queryKey, body.data);
  };
}

export function SubstitutionBox({ person, own = false }: { person: Person; own?: boolean }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const { access } = useShell();
  const canManage = access.can('staff');
  const query = useQuery({ ...substitutionsQuery(person.id), enabled: own || canManage });
  const saved = useSubstitutionSave(person.id);
  const [form, setForm] = useState<DialogSlot<FormMode> | null>(null);
  const [decline, setDecline] = useState<DialogSlot<Substitution> | null>(null);
  const [end, setEnd] = useState<Substitution | null>(null);
  const [busy, setBusy] = useState(false);
  if (!own && !canManage) return null;
  const today = bishkekDate(new Date());
  const data = query.data;
  const rows = data?.rows ?? [];
  const open = rows.filter((x) => substitutionOpen(x, today));
  const past = rows.filter((x) => !substitutionOpen(x, today));

  const act = async (x: Substitution, what: 'confirm' | 'end') => {
    setBusy(true);
    const res = await callApi(() =>
      api.api.staff.substitutions[':id'][what].$post({
        param: { id: x.id },
        query: { of: person.id },
        json: { version: x.version },
      }),
    );
    setBusy(false);
    saved(res);
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    const done =
      what === 'confirm'
        ? 'staff.dep.done_confirm'
        : x.status === 'proposed'
          ? 'staff.dep.done_recall'
          : 'staff.dep.done_end';
    toast(t(done), { icon: 'users' });
  };

  const button = (label: string, onClick: () => void, key: string, cta = false) => (
    <button
      type="button"
      data-dep={key}
      disabled={busy}
      className={buttonClass(cta ? 'cta' : 'default', 'sm')}
      onClick={onClick}
    >
      {label}
    </button>
  );

  const row = (x: Substitution) => {
    const stage = substitutionStage(x, today);
    const away = x.absent.id === person.id;
    const live = substitutionOpen(x, today);
    return (
      <div
        key={x.id}
        data-dep-row={stage}
        className="flex flex-wrap items-center gap-2 border-b border-line pb-2 last:border-b-0 last:pb-0"
      >
        <div className="min-w-0 flex-1 basis-[220px]">
          <div className="flex flex-wrap items-center gap-1.5 font-semibold">
            {away
              ? t('staff.dep.row_away', { name: x.substitute.shortName })
              : t(own ? 'staff.dep.row_acting_own' : 'staff.dep.row_acting', {
                  name: x.absent.shortName,
                })}
            <Pill size="sm" tone={TONE[stage]}>
              {t(`staff.dep.st_${stage}`, { date: formatDateRu(x.from).slice(0, 5) })}
            </Pill>
          </div>
          <div className="text-[12.5px] break-words text-muted">
            {[substitutionPeriod(x), x.note, live ? '' : x.endReason].filter(Boolean).join(' · ')}
          </div>
        </div>
        {!live ? null : x.status === 'proposed' ? (
          canManage ? (
            <>
              {button(t('staff.dep.decline'), () => setDecline(openSlot(x)), 'decline')}
              {button(t('staff.dep.confirm'), () => void act(x, 'confirm'), 'confirm', true)}
            </>
          ) : own && away ? (
            button(t('staff.dep.recall'), () => setEnd(x), 'end')
          ) : null
        ) : canManage ? (
          <>
            {button(
              t('staff.dep.change'),
              () => setForm(openSlot<FormMode>({ kind: 'change', row: x })),
              'change',
            )}
            {button(t('staff.dep.end'), () => setEnd(x), 'end')}
          </>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <Box
        title={t('staff.dep.title')}
        actions={
          <button
            type="button"
            data-dep={own ? 'propose' : 'assign'}
            disabled={!data}
            className={buttonClass('default', 'sm')}
            onClick={() => setForm(openSlot<FormMode>({ kind: own ? 'propose' : 'assign' }))}
          >
            <Icon name="users" size="sm" />
            {t(own ? 'staff.dep.propose' : 'staff.dep.assign')}
          </button>
        }
      >
        {query.isError ? (
          <Note tone="bad">{t('staff.dep.load_error')}</Note>
        ) : !data ? null : open.length ? (
          open.map(row)
        ) : (
          <span className="text-faint">{t(own ? 'staff.dep.empty_own' : 'staff.dep.empty')}</span>
        )}
        {past.length ? (
          <details className="group" data-dep-past="">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] text-muted group-open:mb-1.5 [&::-webkit-details-marker]:hidden">
              <span className="grow">{t('staff.dep.past', { n: past.length })}</span>
              <Icon name="down" size="sm" />
            </summary>
            <div className="flex flex-col gap-2">{past.map(row)}</div>
          </details>
        ) : null}
      </Box>
      {form && data ? (
        <SubstitutionDialog
          key={`form-${form.n}`}
          person={person}
          mode={form.data}
          candidates={data.candidates}
          open={form.open}
          onClose={() => setForm(closeSlot)}
        />
      ) : null}
      {decline ? (
        <DeclineDialog
          key={`decline-${decline.n}`}
          of={person.id}
          x={decline.data}
          open={decline.open}
          onClose={() => setDecline(closeSlot)}
        />
      ) : null}
      <ConfirmDialog
        open={end !== null}
        onClose={() => setEnd(null)}
        title={t(end?.status === 'proposed' ? 'staff.dep.recall_title' : 'staff.dep.end_title')}
        text={
          end
            ? t(end.status === 'proposed' ? 'staff.dep.recall_text' : 'staff.dep.end_text', {
                who: end.substitute.shortName,
                absent: end.absent.shortName,
              })
            : ''
        }
        ok={t(end?.status === 'proposed' ? 'staff.dep.recall' : 'staff.dep.end')}
        onConfirm={() => {
          if (end) void act(end, 'end');
          setEnd(null);
        }}
      />
    </>
  );
}

export function SubstitutionDialog({
  person,
  mode,
  candidates,
  open,
  onClose,
}: {
  person: Person;
  mode: FormMode;
  candidates: SubstitutionsData['candidates'];
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const saved = useSubstitutionSave(person.id);
  const today = bishkekDate(new Date());
  const row = mode.kind === 'change' ? mode.row : null;
  const [who, setWho] = useState(row?.substitute.id ?? '');
  const [from, setFrom] = useState(row?.from ?? today);
  const [to, setTo] = useState(row?.to ?? addDays(today, 13));
  const [note, setNote] = useState(row?.note ?? '');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = row ? [row.substitute] : candidates;

  const submit = async () => {
    const next = {
      from: from ? undefined : t('staff.dep.err_date'),
      to: !to
        ? t('staff.dep.err_date')
        : from && to < from
          ? t('err.substitution.order')
          : to < today
            ? t('err.substitution.past')
            : undefined,
      substituteId: who ? undefined : t('staff.dep.err_who'),
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    setBusy(true);
    const res = await callApi(() =>
      row
        ? api.api.staff.substitutions[':id'].$put({
            param: { id: row.id },
            query: { of: person.id },
            json: { from, to, note, version: row.version },
          })
        : api.api.staff[':id'].substitutions.$post({
            param: { id: person.id },
            json: { substituteId: who, from, to, note, propose: mode.kind === 'propose' },
          }),
    );
    setBusy(false);
    if (!res.ok) {
      if (isRecordChanged(res.error)) return setChanged(true);
      const field = (res.error.details as { field?: string } | undefined)?.field;
      if (field) return setErrors({ [field]: errorText(res.error) });
      return toast(errorText(res.error), { icon: 'alert', bad: true });
    }
    saved(res);
    onClose();
    toast(
      mode.kind === 'assign'
        ? t('staff.dep.done_assign', { name: list.find((x) => x.id === who)?.shortName ?? '' })
        : t(mode.kind === 'propose' ? 'staff.dep.done_propose' : 'staff.dep.done_change'),
      { icon: 'users' },
    );
  };

  const set = (key: string, apply: (v: string) => void) => (v: string) => {
    apply(v);
    setErrors({ ...errors, [key]: undefined });
  };
  const date = (key: 'from' | 'to', value: string, apply: (v: string) => void) => (
    <Field
      id={`${id}-${key}`}
      label={t(`staff.dep.${key}`)}
      required
      error={errors[key]}
      hint={key === 'to' ? t('staff.dep.to_hint') : undefined}
    >
      {(control) => (
        <input
          {...control}
          type="date"
          data-dep-field={key}
          className={inputClass()}
          min={key === 'to' ? today : undefined}
          value={value}
          onChange={(e) => set(key, apply)(e.target.value)}
        />
      )}
    </Field>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t(
        mode.kind === 'change'
          ? 'staff.dep.change_title'
          : mode.kind === 'propose'
            ? 'staff.dep.propose'
            : 'staff.dep.assign',
      )}
      sub={
        mode.kind === 'propose'
          ? t('staff.dep.sub_own')
          : t('staff.dep.sub_for', { name: row ? row.absent.shortName : person.fullName })
      }
      dirty={
        who !== (row?.substitute.id ?? '') ||
        note !== (row?.note ?? '') ||
        from !== (row?.from ?? today) ||
        to !== (row?.to ?? addDays(today, 13))
      }
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-dep-ok"
          label={t(`staff.dep.ok_${mode.kind}`)}
          busy={busy}
          onClose={onClose}
          onOk={submit}
        />
      }
    >
      {changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={onClose}
        />
      ) : null}
      <FormGrid>
        <Field
          id={`${id}-who`}
          label={t('staff.dep.who')}
          required
          full
          error={errors.substituteId}
        >
          {(control) => (
            <select
              {...control}
              data-dep-field="who"
              className={`${inputClass()} cursor-pointer`}
              disabled={!!row}
              value={who}
              onChange={(e) => set('substituteId', setWho)(e.target.value)}
            >
              <option value="">{t('staff.dep.choose')}</option>
              {list.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.shortName}
                </option>
              ))}
            </select>
          )}
        </Field>
        {date('from', from, setFrom)}
        {date('to', to, setTo)}
        <Field id={`${id}-note`} label={t('staff.dep.note')} full>
          {(control) => (
            <input
              {...control}
              data-dep-field="note"
              maxLength={200}
              placeholder={t('staff.dep.note_ph')}
              className={inputClass()}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
      </FormGrid>
      <Note>
        {t('staff.dep.info')}
        {mode.kind === 'propose' ? ` ${t('staff.dep.info_propose')}` : ''}
      </Note>
    </Modal>
  );
}

function DeclineDialog({
  of,
  x,
  open,
  onClose,
}: {
  of: string;
  x: Substitution;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const saved = useSubstitutionSave(of);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!reason.trim()) return setError(t('staff.dep.err_reason'));
    setBusy(true);
    const res = await callApi(() =>
      api.api.staff.substitutions[':id'].decline.$post({
        param: { id: x.id },
        query: { of },
        json: { version: x.version, reason: reason.trim() },
      }),
    );
    setBusy(false);
    saved(res);
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    onClose();
    toast(t('staff.dep.done_decline'));
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t('staff.dep.decline_title')}
      sub={t('staff.dep.decline_sub', {
        who: x.substitute.shortName,
        absent: x.absent.shortName,
        period: substitutionPeriod(x),
      })}
      dirty={reason !== ''}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-dep-decline-ok"
          label={t('staff.dep.decline')}
          busy={busy}
          onClose={onClose}
          onOk={submit}
        />
      }
    >
      <Field id={`${id}-why`} label={t('staff.dep.reason')} required full error={error}>
        {(control) => (
          <input
            {...control}
            data-dep-field="reason"
            maxLength={200}
            placeholder={t('staff.dep.reason_ph')}
            className={inputClass()}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(undefined);
            }}
          />
        )}
      </Field>
    </Modal>
  );
}
