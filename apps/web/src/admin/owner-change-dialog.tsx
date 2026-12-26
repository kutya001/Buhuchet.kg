'use client';

import {
  formatSomWithUnit,
  FULL_NAME_MAX_LENGTH,
  isValidLogin,
  joinPhone,
  LOGIN_MAX_LENGTH,
  OWNER_CHANGE_REASON_MAX,
  OWNER_PREVIOUS_MODES,
} from '@buhuchet/domain';
import {
  OwnerChanged,
  OwnerChangeInfo,
  type AdminOrganization,
  type OwnerChangeRequest,
} from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CHECKBOX_CLASS,
  CheckRow,
  Field,
  FormGrid,
  Hint,
  inputClass,
  KeyValues,
  MiniTable,
  Modal,
  Note,
  PasswordText,
  PhoneInput,
  RecordChangedNotice,
  useToast,
  type PhoneInputValue,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiFailure, callApi } from '../api-client';
import { usePasswordEye } from '../auth/fields';
import { useErrorText, useT } from '../l10n/provider';
import {
  issuedCount,
  nextOwner,
  ownerChangeLines,
  revokeOn,
  type OwnerChangeDraft,
} from './owner-change-model';

/*
 * «Сменить владельца» (доработки 25.12.2026, В1–В11; прототип admin/owner-change.js): только
 * администратор платформы. Форма → «Проверьте смену владельца» (Было → Станет) → у нового человека и у
 * сотрудника без своего пароля окно с временным паролем, который показывается один раз.
 */

type Errors = Partial<
  Record<'employee' | 'fullName' | 'login' | 'phone' | 'previous' | 'role' | 'reason', string>
>;

const EMPTY: OwnerChangeDraft = {
  mode: 'employee',
  employeeId: '',
  fullName: '',
  login: '',
  previous: null,
  roleId: '',
  reason: '',
  revoke: null,
  setHead: true,
};

/** Вариант с пояснением (прототип `.check-row` с radio). */
function RadioRow({
  name,
  value,
  checked,
  disabled = false,
  onSelect,
  label,
  hint,
}: {
  name: string;
  value: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  label: ReactNode;
  hint: ReactNode;
}) {
  return (
    <label
      data-owner-option={value}
      className={`flex items-center gap-2.5 border-b border-line py-2 last:border-b-0 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        className={CHECKBOX_CLASS}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
      />
      <span className="min-w-0 flex-1">
        {label}
        <Hint>{hint}</Hint>
      </span>
    </label>
  );
}

export function OwnerChangeDialog({
  org,
  open,
  onClose,
  onDone,
}: {
  org: Pick<AdminOrganization, 'id' | 'name'>;
  open: boolean;
  onClose: () => void;
  /** Владелец сменён: перечитать список и карточку. */
  onDone: () => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const eye = usePasswordEye();
  const client = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  // Снимок на момент открытия: изменили организацию или сотрудника — сервер смену не проведёт (В8).
  // Сам по себе запрос не перечитывается, иначе администратор подтвердил бы не то, что видел.
  const query = useQuery({
    queryKey: ['admin', 'owner-change', org.id, id],
    queryFn: async () => {
      const res = await callApi(() =>
        api.api.admin.organizations[':id'].owner.$get({ param: { id: org.id } }),
      );
      if (!res.ok) throw new ApiFailure(res.status, res.error);
      return OwnerChangeInfo.parse(res.data);
    },
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const info = query.data;
  const [draft, setDraft] = useState(EMPTY);
  const [phone, setPhone] = useState<PhoneInputValue>({ cc: '', local: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [created, setCreated] = useState<OwnerChanged | null>(null);

  // Других активных сотрудников нет — остаётся только «Новый человек».
  const mode = info && info.staff.length === 0 ? 'new' : draft.mode;
  const d: OwnerChangeDraft = { ...draft, mode };
  const codes = info?.phoneCodes ?? [];
  const phoneValue = phone.cc
    ? phone
    : { ...phone, cc: (codes.find((c) => c.active) ?? codes[0])?.cc ?? '' };
  const picked = info?.staff.find((s) => s.employeeId === d.employeeId);
  const role = info?.roles.find((r) => r.id === d.roleId)?.name ?? '';

  const set = (patch: Partial<OwnerChangeDraft>, ...clear: (keyof Errors)[]) => {
    setDraft((x) => ({ ...x, ...patch }));
    if (clear.length)
      setErrors((x) => ({ ...x, ...Object.fromEntries(clear.map((k) => [k, undefined])) }));
  };

  // Первое поле с ошибкой — на экран: форма длинная, на телефоне оно может быть выше.
  useEffect(() => {
    if (Object.values(errors).some(Boolean))
      formRef.current
        ?.querySelector('[aria-invalid="true"], [data-owner-previous-error]')
        ?.scrollIntoView({ block: 'center' });
  }, [errors]);

  const reload = async () => {
    const res = await query.refetch();
    if (res.error) return toast(t('err.unknown'), { bad: true });
    // Выбранного сотрудника или роли могло не стать.
    setDraft((x) => ({
      ...x,
      employeeId: res.data?.staff.some((s) => s.employeeId === x.employeeId) ? x.employeeId : '',
      roleId: res.data?.roles.some((r) => r.id === x.roleId) ? x.roleId : '',
    }));
    setChanged(false);
  };

  const check = (event: FormEvent) => {
    event.preventDefault();
    if (!info || changed) return;
    const next = nextOwner(info, d);
    const typed = joinPhone(phoneValue.cc, phoneValue.local, codes);
    const found: Errors = {
      ...(mode === 'employee'
        ? picked
          ? {}
          : { employee: t('orgs.owner.employee_pick') }
        : {
            ...(next.fullName ? {} : { fullName: t('err.owner_fio_required') }),
            ...(isValidLogin(next.login) ? {} : { login: t('staff.err.login') }),
            ...(typed.missing > 0 ? { phone: t('staff.err.phone', { n: typed.need }) } : {}),
          }),
      ...(d.previous
        ? d.roleId
          ? {}
          : { role: t('orgs.owner.role_pick') }
        : { previous: t('err.owner_previous_required') }),
      ...(d.reason.trim() ? {} : { reason: t('err.owner_reason_required') }),
    };
    setErrors(found);
    if (Object.keys(found).length === 0) setConfirm(true);
  };

  const submit = async () => {
    if (!info || !d.previous || busy) return;
    const next = nextOwner(info, d);
    const json: OwnerChangeRequest = {
      orgVersion: info.org.version,
      owner: { employeeId: info.owner.employeeId, version: info.owner.version },
      next:
        picked && mode === 'employee'
          ? { kind: 'employee', employeeId: picked.employeeId, version: picked.version }
          : {
              kind: 'new',
              ...next,
              phone: joinPhone(phoneValue.cc, phoneValue.local, codes).phone,
            },
      previous: { mode: d.previous, roleId: d.roleId },
      revokeIssued: revokeOn(info, d),
      issued: info.issued,
      setHead: d.setHead,
      reason: d.reason.trim(),
    };
    setBusy(true);
    const res = await callApi(() =>
      api.api.admin.organizations[':id'].owner.$post({ param: { id: org.id }, json }),
    );
    setBusy(false);
    setConfirm(false);
    if (!res.ok) {
      const text = errorText(res.error);
      switch (res.error.code) {
        case 'record_changed':
          return setChanged(true);
        case 'login_taken':
        case 'invalid_login':
          return setErrors({ login: text });
        case 'invalid_phone':
          return setErrors({ phone: text });
        case 'role_not_found':
          return setErrors({ role: text });
        default:
          return toast(text, { bad: true });
      }
    }
    onDone();
    // Учётные записи обоих изменились: список и открытая карточка пользователя (ACCOUNT_CARD_KEY).
    void client.invalidateQueries({ queryKey: ['list', 'accounts.list'] });
    void client.invalidateQueries({ queryKey: ['admin', 'account-card'] });
    onClose();
    toast(t('orgs.owner.done'), { icon: 'check' });
    const body = OwnerChanged.safeParse(res.data);
    if (body.success && body.data.temporaryPassword) setCreated(body.data);
  };

  const person = (p: { fullName: string; login: string }) => (
    <>
      {p.fullName}
      <div className="font-mono text-[12px] font-normal text-muted">{p.login}</div>
    </>
  );
  const formId = `${id}-form`;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        size="mid"
        title={t('orgs.action.owner')}
        sub={org.name}
        footer={
          <>
            <button type="button" className={buttonClass('ghost')} onClick={onClose}>
              {t('btn.cancel')}
            </button>
            <button
              type="submit"
              form={formId}
              data-owner-next=""
              className={buttonClass('cta')}
              disabled={!info || changed}
            >
              {t('orgs.owner.go')}
            </button>
          </>
        }
      >
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => void reload()}
            reloading={query.isFetching}
          />
        ) : null}
        {query.error ? (
          <Note tone="bad" alert>
            {query.error instanceof ApiFailure ? errorText(query.error.error) : t('err.unknown')}
          </Note>
        ) : null}
        {!info ? (
          query.error ? null : (
            <div aria-busy="true" className="min-h-40" />
          )
        ) : (
          <form
            ref={formRef}
            id={formId}
            onSubmit={check}
            noValidate
            className="flex flex-col gap-3.5"
            data-owner-form={org.id}
          >
            <Box>
              <KeyValues
                items={[
                  { id: 'now', label: t('orgs.owner.now'), value: <b>{info.owner.fullName}</b> },
                  {
                    id: 'login',
                    label: t('orgs.owner.login'),
                    value: <span className="font-mono">{info.owner.login}</span>,
                  },
                ]}
              />
            </Box>
            <Box title={t('orgs.owner.next')}>
              <div role="radiogroup" aria-label={t('orgs.owner.next')}>
                <RadioRow
                  name={`${id}-mode`}
                  value="employee"
                  checked={mode === 'employee'}
                  disabled={info.staff.length === 0}
                  onSelect={() => set({ mode: 'employee' })}
                  label={t('orgs.owner.mode.employee')}
                  hint={t(
                    info.staff.length
                      ? 'orgs.owner.mode.employee_hint'
                      : 'orgs.owner.mode.employee_none',
                  )}
                />
                <RadioRow
                  name={`${id}-mode`}
                  value="new"
                  checked={mode === 'new'}
                  onSelect={() => set({ mode: 'new' })}
                  label={t('orgs.owner.mode.new')}
                  hint={t('orgs.owner.mode.new_hint')}
                />
              </div>
              {mode === 'employee' ? (
                <>
                  <Field
                    id={`${id}-employee`}
                    label={t('orgs.owner.employee')}
                    required
                    error={errors.employee}
                  >
                    {(control) => (
                      <select
                        {...control}
                        className={`${inputClass()} cursor-pointer`}
                        value={d.employeeId}
                        onChange={(e) => set({ employeeId: e.target.value }, 'employee')}
                      >
                        <option value="">{t('orgs.owner.employee_pick')}</option>
                        {info.staff.map((s) => (
                          <option key={s.employeeId} value={s.employeeId}>
                            {s.fullName} · {s.role}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  {picked?.temporaryPassword ? (
                    <Note tone="warn">{t('orgs.owner.temporary')}</Note>
                  ) : null}
                  {picked?.balance ? (
                    <Note tone="warn">
                      {t('orgs.owner.balance', { sum: formatSomWithUnit(picked.balance) })}
                    </Note>
                  ) : null}
                </>
              ) : (
                <>
                  <FormGrid>
                    <Field
                      id={`${id}-fio`}
                      label={t('orgs.owner.fio')}
                      required
                      full
                      error={errors.fullName}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          className={inputClass()}
                          value={d.fullName}
                          maxLength={FULL_NAME_MAX_LENGTH}
                          autoComplete="off"
                          onChange={(e) => set({ fullName: e.target.value }, 'fullName')}
                        />
                      )}
                    </Field>
                    <Field
                      id={`${id}-login`}
                      label={t('orgs.owner.login')}
                      required
                      hint={t('orgs.owner.login_hint')}
                      error={errors.login}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          className={inputClass({ mono: true })}
                          value={d.login}
                          maxLength={LOGIN_MAX_LENGTH}
                          autoComplete="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          onChange={(e) => set({ login: e.target.value }, 'login')}
                        />
                      )}
                    </Field>
                    <Field id={`${id}-phone`} label={t('orgs.owner.phone')} error={errors.phone}>
                      {(control) => (
                        <PhoneInput
                          codes={codes}
                          value={phoneValue}
                          onChange={(next) => {
                            setPhone(next);
                            set({}, 'phone');
                          }}
                          control={control}
                          codeLabel={t('staff.phone.code')}
                        />
                      )}
                    </Field>
                  </FormGrid>
                  <Hint>{t('orgs.owner.new_note')}</Hint>
                </>
              )}
            </Box>
            <Box title={t('orgs.owner.previous')}>
              <div
                role="radiogroup"
                aria-label={t('orgs.owner.previous')}
                aria-describedby={errors.previous ? `${id}-previous-err` : undefined}
              >
                {OWNER_PREVIOUS_MODES.map((m) => (
                  <RadioRow
                    key={m}
                    name={`${id}-previous`}
                    value={m}
                    checked={d.previous === m}
                    // Флажок «Отозвать» снова следует за выбором.
                    onSelect={() => set({ previous: m, revoke: null }, 'previous')}
                    label={t(`orgs.owner.${m}`)}
                    hint={t(`orgs.owner.${m}_hint`)}
                  />
                ))}
              </div>
              {errors.previous ? (
                <div
                  id={`${id}-previous-err`}
                  data-owner-previous-error=""
                  className="text-[12px] text-danger"
                >
                  {errors.previous}
                </div>
              ) : null}
              {d.previous ? (
                <Field
                  id={`${id}-role`}
                  label={t('orgs.owner.role')}
                  required
                  hint={d.previous === 'off' ? t('orgs.owner.role_hint') : undefined}
                  error={errors.role}
                >
                  {(control) => (
                    <select
                      {...control}
                      className={`${inputClass()} cursor-pointer`}
                      value={d.roleId}
                      onChange={(e) => set({ roleId: e.target.value }, 'role')}
                    >
                      <option value="">{t('orgs.owner.role_pick')}</option>
                      {info.roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              ) : null}
              {d.previous === 'off' ? (
                <div data-owner-held="">
                  <Box title={t('orgs.owner.held')}>
                    <KeyValues
                      items={[
                        ...(['contractors', 'reports', 'tasks', 'series', 'projects'] as const).map(
                          (k) => ({
                            id: k,
                            label: t(`orgs.owner.held.${k}`),
                            value: info.held[k],
                          }),
                        ),
                        {
                          id: 'money',
                          label: t('orgs.owner.held.money'),
                          value: formatSomWithUnit(info.held.money),
                        },
                      ]}
                    />
                  </Box>
                </div>
              ) : null}
            </Box>
            <Field
              id={`${id}-reason`}
              label={t('orgs.owner.reason')}
              required
              full
              hint={t('orgs.owner.reason_hint')}
              error={errors.reason}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  className={inputClass()}
                  value={d.reason}
                  maxLength={OWNER_CHANGE_REASON_MAX}
                  placeholder={t('orgs.owner.reason_example')}
                  onChange={(e) => set({ reason: e.target.value }, 'reason')}
                />
              )}
            </Field>
            <Box>
              {issuedCount(info) ? (
                <CheckRow
                  kind="check"
                  data-owner-revoke=""
                  checked={revokeOn(info, d)}
                  onChange={(revoke) => set({ revoke })}
                  label={t('orgs.owner.revoke', { n: issuedCount(info) })}
                >
                  <Hint>{t('orgs.owner.revoke_hint', info.issued)}</Hint>
                </CheckRow>
              ) : null}
              <CheckRow
                kind="check"
                data-owner-head=""
                checked={d.setHead}
                onChange={(setHead) => set({ setHead })}
                label={t('orgs.owner.head')}
              >
                <Hint>
                  {t('orgs.owner.head_now', { name: info.org.head || t('orgs.owner.head_none') })}
                </Hint>
              </CheckRow>
            </Box>
          </form>
        )}
      </Modal>
      {info ? (
        <Modal
          open={confirm}
          onClose={() => !busy && setConfirm(false)}
          size="mid"
          noMax
          title={t('orgs.owner.check')}
          sub={org.name}
          footer={
            <>
              <button
                type="button"
                className={buttonClass('ghost')}
                disabled={busy}
                onClick={() => setConfirm(false)}
              >
                {t('orgs.owner.back')}
              </button>
              <button
                type="button"
                data-owner-ok=""
                className={buttonClass('danger')}
                disabled={busy}
                onClick={() => void submit()}
              >
                {t('orgs.action.owner')}
              </button>
            </>
          }
        >
          <MiniTable
            label={t('orgs.owner.check')}
            empty=""
            columns={[
              { key: 'what', label: '' },
              { key: 'was', label: t('orgs.owner.was') },
              { key: 'will', label: t('orgs.owner.will') },
            ]}
            rows={[
              {
                key: 'owner',
                cells: {
                  what: t('orgs.owner.row.owner'),
                  was: person(info.owner),
                  will: <b>{person(nextOwner(info, d))}</b>,
                },
              },
              {
                key: 'role',
                cells: {
                  what: t('orgs.owner.role'),
                  was: t('orgs.owner.row.owner_role'),
                  will: <b>{d.previous === 'off' ? t('orgs.owner.row.off', { role }) : role}</b>,
                },
              },
              ...(d.setHead
                ? [
                    {
                      key: 'head',
                      cells: {
                        what: t('orgs.owner.row.head'),
                        was: info.org.head || t('orgs.owner.head_none'),
                        will: <b>{nextOwner(info, d).fullName}</b>,
                      },
                    },
                  ]
                : []),
            ]}
          />
          <ul data-owner-lines="" className="m-0 flex list-disc flex-col gap-1.5 pl-5">
            {ownerChangeLines(t, info, d).map((l) => (
              <li key={l.key}>{l.text}</li>
            ))}
          </ul>
          <KeyValues
            items={[
              { id: 'why', label: t('orgs.owner.reason'), value: d.reason.trim(), wide: true },
            ]}
          />
          <Hint>{t('orgs.owner.same')}</Hint>
        </Modal>
      ) : null}
      <Modal
        open={created !== null}
        onClose={() => setCreated(null)}
        kind="message"
        title={t(mode === 'new' ? 'orgs.owner.created' : 'orgs.owner.reissued')}
        sub={org.name}
        footer={
          <button type="button" className={buttonClass('cta')} onClick={() => setCreated(null)}>
            {t('btn.done')}
          </button>
        }
      >
        <KeyValues
          items={[
            { id: 'fio', label: t('orgs.owner.fio'), value: created?.fullName, wide: true },
            {
              id: 'login',
              label: t('orgs.owner.login'),
              value: <span className="font-mono">{created?.login}</span>,
            },
            {
              id: 'password',
              label: t('orgs.owner.password'),
              value: (
                <PasswordText
                  value={created?.temporaryPassword ?? ''}
                  labels={eye}
                  id={`${id}-pw`}
                />
              ),
            },
          ]}
        />
        <p className="m-0 text-muted">{t('orgs.owner.created_note')}</p>
      </Modal>
    </>
  );
}
