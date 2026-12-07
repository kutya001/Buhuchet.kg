'use client';

import {
  bikFind,
  bikLine,
  bikMark,
  purposeServes,
  type AccountPurpose,
  type BikEntry,
  type Translate,
} from '@buhuchet/domain';
import { OrgAccounts, type OrgAccount } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  ConfirmDialog,
  Field,
  FormGrid,
  HelpTip,
  Hint,
  Icon,
  iconButtonClass,
  inputClass,
  MONO_CLASS,
  Modal,
  Note,
  Pill,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { phoneCodesQuery } from '../staff/staff-data';
import { bankAfterBik } from './bik-field';
import { banksQuery, bikQuery, orgAccountsQuery } from './money-data';
import {
  bankText,
  banksOf,
  checkDraft,
  draftOf,
  kindText,
  numberText,
  RequisiteFields,
  type BankItem,
  type PhoneCodeItem,
  type RequisiteDraft,
  type RequisiteErrors,
} from './requisite-form';

/*
 * «Моя организация» → «Реквизиты для приёма денег от контрагентов» (задача 2.18; прототип
 * modules/org.js `orgAccRows`, `orgAccDlg`): счета организации, «Добавить счёт», «Изменить» и «Удалить»
 * с правом «Настройки и учётная политика»; без права и в окне профиля организации — только просмотр.
 */

const PURPOSES: AccountPurpose[] = ['both', 'tax', 'fee'];

/** Отказы сервера, которые показываются под своим полем. */
const FIELD_OF: Record<string, keyof RequisiteErrors> = {
  bank_required: 'bankCode',
  account_no_invalid: 'accountNo',
  bik_invalid: 'bik',
  bik_closed: 'bik',
  bik_bank: 'bankCode',
  invalid_phone: 'phone',
  phone_banks_required: 'phoneBanks',
};

export function OrgAccountsBox({
  editable,
  orgName,
}: {
  /** Право «Настройки и учётная политика» на вкладке «Основное»; в окне профиля — false. */
  editable: boolean;
  /** «Получатель» нового счёта по умолчанию. */
  orgName: string;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const accounts = useQuery(orgAccountsQuery);
  const banks = useQuery(banksQuery);
  const codes = useQuery(phoneCodesQuery);
  const biks = useQuery(bikQuery);
  const [dialog, setDialog] = useState<{ account: OrgAccount | null } | null>(null);
  const [removing, setRemoving] = useState<OrgAccount | null>(null);

  if (accounts.isError || banks.isError || codes.isError || biks.isError) {
    return <Note tone="bad">{t('money.load_error')}</Note>;
  }
  // Заглушка `aria-busy`: «Показать как» ждёт блок счетов, а не собирает облачка без него
  // (docs/typical-mistakes.md № 81).
  if (!accounts.data || !banks.data || !codes.data || !biks.data) {
    return <div className="min-h-10" aria-busy="true" data-org-loading="accounts" />;
  }
  const list = accounts.data;
  const bankList = banks.data;

  const remove = async (account: OrgAccount) => {
    const res = await callApi(() =>
      api.api.org.accounts[':id'].$delete({
        param: { id: account.id },
        query: { version: String(account.version) },
      }),
    );
    if (!res.ok) {
      void client.invalidateQueries({ queryKey: orgAccountsQuery.queryKey });
      return toast(errorText(res.error), { bad: true });
    }
    client.setQueryData(orgAccountsQuery.queryKey, OrgAccounts.parse(res.data).items);
    toast(t('money.org.deleted'), { icon: 'trash' });
  };

  return (
    <Box
      title={
        <span className="inline-flex items-center gap-1.5">
          {t('money.org.title')}
          <HelpTip label={t('money.org.title')} text={t('money.org.hint')} />
        </span>
      }
      actions={
        editable ? (
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            data-org-account-add
            onClick={() => setDialog({ account: null })}
          >
            <Icon name="plus" size="sm" />
            {t('money.org.add')}
          </button>
        ) : null
      }
    >
      <OrgAccountCards
        accounts={list}
        banks={bankList}
        codes={codes.data}
        biks={biks.data}
        {...(editable
          ? { onEdit: (a: OrgAccount) => setDialog({ account: a }), onDelete: setRemoving }
          : {})}
      />
      {dialog ? (
        <OrgAccountDialog
          open
          onClose={() => setDialog(null)}
          account={dialog.account}
          first={list.length === 0}
          orgName={orgName}
          banks={bankList}
          codes={codes.data}
          biks={biks.data}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing ? t('money.org.delete_title', { bank: bankText(removing, bankList) }) : ''}
        text={t('money.org.delete_text')}
        ok={t('money.delete')}
        danger
        onConfirm={() => {
          if (removing) void remove(removing);
        }}
      />
    </Box>
  );
}

/**
 * Счета организации карточками (доработки 29.11.2026, «Моя организация» → «Основное», п. 3; прототип v176
 * `orgAccCards`): банк или кошелёк и вид, номер и БИК, получатель и назначение, метки «Основной для
 * налогов» и «Основной для обслуживания». «Изменить» и «Удалить» — только с `onEdit` и `onDelete`
 * (право «Организация»); в окне профиля и в Админке — без кнопок.
 */
export function OrgAccountCards({
  accounts,
  banks,
  codes,
  biks,
  onEdit,
  onDelete,
}: {
  accounts: readonly OrgAccount[];
  banks: readonly BankItem[];
  codes: readonly PhoneCodeItem[];
  /** Справочник «БИК банков»: отметки «БИК закрыт» и «БИК не из справочника» (аудит 06.12.2026, Н-73). */
  biks?: readonly BikEntry[];
  onEdit?: (a: OrgAccount) => void;
  onDelete?: (a: OrgAccount) => void;
}) {
  const t = useT();
  const bikTitle = (bik: string) => {
    const entry = biks ? bikFind(biks, bik) : null;
    return entry && biks ? bikLine(biks, entry) : undefined;
  };
  if (!accounts.length)
    return (
      <div className="py-1.5 text-muted" data-org-accounts-empty="">
        {t('money.org.empty')}
      </div>
    );
  const main = (label: string, on: boolean) =>
    on ? (
      <Pill tone="ok" icon="star">
        {label}
      </Pill>
    ) : null;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label={t('money.org.title')}>
      {accounts.map((a) => {
        const tax = a.mainTax && purposeServes(a.purpose, 'tax');
        const fee = a.mainFee && purposeServes(a.purpose, 'fee');
        const phone = a.kind === 'phone';
        return (
          <li
            key={a.id}
            data-org-account={a.id}
            className="flex flex-col gap-[5px] rounded-lg border border-line bg-raised px-3 py-2.5"
          >
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden
                className={`inline-flex size-8 flex-none items-center justify-center rounded-full ${phone ? 'bg-violet-bg text-violet' : 'bg-info-bg text-info'}`}
              >
                <Icon name={phone ? 'phone' : 'building'} size="sm" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <b className="text-ink">{bankText(a, banks)}</b>
                <span className="text-[12px] text-faint">{kindText(t, a.kind, 'org')}</span>
              </span>
              {onEdit || onDelete ? (
                <span className="flex flex-none gap-0.5">
                  {onEdit ? (
                    <button
                      type="button"
                      className={iconButtonClass('sm')}
                      title={t('money.edit')}
                      aria-label={t('money.org.edit_aria')}
                      onClick={() => onEdit(a)}
                    >
                      <Icon name="edit" size="sm" />
                    </button>
                  ) : null}
                  {onDelete ? (
                    <button
                      type="button"
                      className={iconButtonClass('sm')}
                      title={t('money.delete')}
                      aria-label={t('money.org.delete_aria')}
                      onClick={() => onDelete(a)}
                    >
                      <Icon name="trash" size="sm" />
                    </button>
                  ) : null}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[14px]">
              <span className={MONO_CLASS}>{numberText(a, codes)}</span>
              {a.kind === 'acc' && a.bik ? (
                <span
                  className="inline-flex flex-wrap items-center gap-1 text-[12px] text-muted"
                  title={bikTitle(a.bik)}
                >
                  {t('money.bik_value', { bik: a.bik })}
                  <BikMarkPill mark={biks ? bikMark(biks, a.bik) : null} t={t} />
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[13px]">
              <span>{a.holderName || '—'}</span>
              <span className="text-faint">{t(`money.purpose.${a.purpose}`)}</span>
            </div>
            {tax || fee ? (
              <div className="flex flex-wrap gap-1">
                {main(t('money.main.tax'), tax)}
                {main(t('money.main.fee'), fee)}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Отметка БИК в карточке счёта (прототип v176 `orgAccCards`). */
function BikMarkPill({ mark, t }: { mark: 'closed' | 'unknown' | null; t: Translate }) {
  if (!mark) return null;
  return mark === 'closed' ? (
    <Pill tone="bad" size="sm" icon="ban">
      <span data-bik-mark="closed">{t('money.bik.mark_closed')}</span>
    </Pill>
  ) : (
    <Pill tone="warn" size="sm" icon="alert">
      <span data-bik-mark="unknown">{t('money.bik.mark_unknown')}</span>
    </Pill>
  );
}

/** Окно «Счёт организации» / «Изменить счёт организации» (прототип orgAccDlg). */
function OrgAccountDialog({
  open,
  onClose,
  account,
  first,
  orgName,
  banks,
  codes,
  biks,
}: {
  open: boolean;
  onClose: () => void;
  account: OrgAccount | null;
  /** Счетов ещё нет: оба «Основной» включены. */
  first: boolean;
  orgName: string;
  banks: readonly BankItem[];
  codes: readonly PhoneCodeItem[];
  biks: readonly BikEntry[];
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const id = useId();
  const [current, setCurrent] = useState(account);
  // Банк — по БИК (аудит 06.12.2026, Н-73; прототип orgAccDlg `bikUpd` при открытии): у нового счёта
  // банк пуст, пока не введён БИК; у БИК с провайдером банк — его провайдер.
  const byBik = (d: RequisiteDraft): RequisiteDraft =>
    d.kind === 'acc' ? { ...d, bankCode: bankAfterBik(biks, banks, d, d.bik) } : d;
  const initial = () => ({
    draft: byBik(draftOf(current, { bankCode: '', holderName: orgName }, codes)),
    purpose: current?.purpose ?? ('both' as AccountPurpose),
    mainTax: current ? current.mainTax : first,
    mainFee: current ? current.mainFee : first,
  });
  const [start, setStart] = useState(initial);
  const [draft, setDraft] = useState<RequisiteDraft>(start.draft);
  const [purpose, setPurpose] = useState(start.purpose);
  const [mainTax, setMainTax] = useState(start.mainTax);
  const [mainFee, setMainFee] = useState(start.mainFee);
  const [errors, setErrors] = useState<RequisiteErrors>({});
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);
  const keep = banksOf(current);
  const dirty =
    JSON.stringify([draft, purpose, mainTax, mainFee]) !==
    JSON.stringify([start.draft, start.purpose, start.mainTax, start.mainFee]);

  const focusFirst = (found: RequisiteErrors) => {
    const field = (['bik', 'bankCode', 'accountNo', 'phone', 'phoneBanks'] as const).find(
      (f) => found[f],
    );
    const target = {
      bankCode: 'bank',
      bik: 'bik',
      accountNo: 'number',
      phone: 'phone',
      phoneBanks: 'banks',
    } as const;
    if (field) document.getElementById(`${id}-${target[field]}`)?.focus();
  };

  const reload = async () => {
    setReloading(true);
    const fresh = await client.fetchQuery({ ...orgAccountsQuery, staleTime: 0 }).catch(() => null);
    setReloading(false);
    const row = fresh?.find((a) => a.id === account?.id);
    if (!row) return onClose();
    setCurrent(row);
    const next = {
      draft: byBik(draftOf(row, { bankCode: '', holderName: '' }, codes)),
      purpose: row.purpose,
      mainTax: row.mainTax,
      mainFee: row.mainFee,
    };
    setStart(next);
    setDraft(next.draft);
    setPurpose(next.purpose);
    setMainTax(next.mainTax);
    setMainFee(next.mainFee);
    setErrors({});
    setChanged(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const checked = checkDraft(draft, 'org', banks, codes, keep, t, biks);
    setErrors(checked.errors);
    if (Object.keys(checked.errors).length > 0) return focusFirst(checked.errors);
    const json = {
      ...checked.value,
      purpose,
      mainTax: mainTax && purposeServes(purpose, 'tax'),
      mainFee: mainFee && purposeServes(purpose, 'fee'),
    };
    setBusy(true);
    const res = await callApi(() =>
      current
        ? api.api.org.accounts[':id'].$patch({
            param: { id: current.id },
            json: { ...json, version: current.version },
          })
        : api.api.org.accounts.$post({ json }),
    );
    setBusy(false);
    if (res.ok) {
      client.setQueryData(orgAccountsQuery.queryKey, OrgAccounts.parse(res.data).items);
      onClose();
      return toast(t(current ? 'money.org.changed' : 'money.org.added'), { icon: 'check' });
    }
    const code = res.error.code;
    if (code === 'record_changed') return setChanged(true);
    const field =
      FIELD_OF[code] ??
      (code === 'bank_unavailable' ? (draft.kind === 'acc' ? 'bankCode' : 'phoneBanks') : null);
    if (field) {
      const found = { [field]: errorText(res.error) };
      setErrors(found);
      return focusFirst(found);
    }
    toast(errorText(res.error), { bad: true });
  };
  const formId = `${id}-form`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t(current ? 'money.org.dialog.edit' : 'money.org.dialog.new')}
      sub={t('money.org.dialog.sub')}
      dirty={dirty}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="submit"
            form={formId}
            className={buttonClass('cta')}
            disabled={busy || changed}
          >
            {t(current ? 'btn.save' : 'btn.add')}
          </button>
        </>
      }
    >
      {changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={() => void reload()}
          reloading={reloading}
        />
      ) : null}
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-3.5">
        <FormGrid>
          <RequisiteFields
            id={id}
            owner="org"
            draft={draft}
            onChange={(patch, field) => {
              setDraft((d) => ({ ...d, ...patch }));
              if (field) setErrors((e) => ({ ...e, [field]: undefined }));
            }}
            errors={errors}
            banks={banks}
            codes={codes}
            keep={keep}
            t={t}
            holder={{ label: t('money.col.holder'), hint: t('money.org.field.holder_hint') }}
            biks={biks}
            after={
              <Field
                id={`${id}-purpose`}
                label={t('money.col.purpose')}
                hint={t('money.org.field.purpose_hint')}
              >
                {(control) => (
                  <select
                    {...control}
                    className={`${inputClass()} cursor-pointer`}
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value as AccountPurpose)}
                  >
                    {PURPOSES.map((p) => (
                      <option key={p} value={p}>
                        {t(`money.purpose.${p}`)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            }
          />
        </FormGrid>
        <div className="flex flex-col">
          {purposeServes(purpose, 'tax') ? (
            <CheckRow
              data-main="tax"
              plain
              checked={mainTax}
              onChange={setMainTax}
              label={t('money.main.tax')}
            >
              <Hint>{t('money.org.main_tax_hint')}</Hint>
            </CheckRow>
          ) : null}
          {purposeServes(purpose, 'fee') ? (
            <CheckRow
              data-main="fee"
              plain
              checked={mainFee}
              onChange={setMainFee}
              label={t('money.main.fee')}
            >
              <Hint>{t('money.org.main_fee_hint')}</Hint>
            </CheckRow>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}
