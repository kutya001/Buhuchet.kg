'use client';

import {
  bishkekDate,
  CONTACTS_MAX,
  contactProblem,
  contractEnding,
  contractProblem,
  CONTRACTS_MAX,
  diffDays,
  formatDateRu,
  joinPhone,
  splitPhone,
} from '@buhuchet/domain';
import {
  ContractorLists,
  isRecordChanged,
  type Contractor,
  type ContractorContact,
  type ContractorContract,
  type SaveContactRequest,
  type SaveContractRequest,
} from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  ConfirmDialog,
  Field,
  FormFooter,
  FormGrid,
  Icon,
  iconButtonClass,
  inputClass,
  linkButtonClass,
  MenuItems,
  Modal,
  Note,
  PhoneInput,
  Pill,
  Popover,
  RecordChangedNotice,
  Tag,
  useToast,
  type MenuItem,
} from '@buhuchet/ui';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { api, apiFailure, callApi, type ApiResult } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { pickedFilesProblem, uploadFile } from '../files/files-data';
import { FileWindow } from '../files/file-window';
import { AttachFilesInput } from '../files/gdrive';
import { LinkPickRow, type PickedLink } from '../files/link-pick-row';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useShell } from '../shell/context';
import { phoneCodesQuery } from '../staff/staff-data';
import { PhoneLinks } from './contractor-columns';
import { useContractorsRefresh } from './contractor-data';
import { contractorFilesQuery } from './contractor-files';

/*
 * «Контакты» и «Договоры» карточки контрагента (доработки 26.12.2026, П10; прототип modules/cp-lists.js,
 * `cplHtml`): список, меню строки и окна «Контакт», «Договор». Телефон и договор в списке контрагентов —
 * основной контакт и действующий договор, их обновляет сервер.
 */

export const contractorListsQuery = (id: string) =>
  queryOptions({
    queryKey: ['contractors', 'lists', id],
    queryFn: async () => {
      const res = await api.api.contractors[':id'].lists.$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return ContractorLists.parse(await res.json());
    },
  });

/** «№ 45/26 от 01.02.2026», «Без номера от …» (прототип `cplNo`). */
export function contractTitle(t: Translate, x: { no: string; signedOn: string | null }): string {
  if (!x.signedOn) return x.no ? `№ ${x.no}` : t('cpl.dg.no_number');
  const date = formatDateRu(x.signedOn);
  return x.no ? t('cp.contract', { no: x.no, date }) : t('cp.contract.no_number', { date });
}

const contactTitle = (t: Translate, x: ContractorContact) =>
  [x.name, x.title, x.phoneText, x.email].filter(Boolean).join(', ') || t('cpl.ct.no_name');

type Kind = 'contact' | 'contract';
type Ask = { kind: Kind; id: string; version: number; title: string; text: string };

const contactBody = (x: ContractorContact): SaveContactRequest => ({
  name: x.name,
  title: x.title,
  phone: x.phone,
  email: x.email,
  main: x.main,
  version: x.version,
});
const contractBody = (x: ContractorContract): SaveContractRequest => ({
  no: x.no,
  signedOn: x.signedOn,
  endsOn: x.endsOn,
  current: x.current,
  version: x.version,
});

const putContact = (id: string, itemId: string, json: SaveContactRequest) =>
  callApi(() =>
    api.api.contractors[':id'].contacts[':itemId'].$put({ param: { id, itemId }, json }),
  );
const putContract = (id: string, itemId: string, json: SaveContractRequest) =>
  callApi(() =>
    api.api.contractors[':id'].contracts[':itemId'].$put({ param: { id, itemId }, json }),
  );

export function ContractorListsBoxes({ c }: { c: Contractor }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const { access } = useShell();
  const edit = access.can('createCp') && c.serviceStatus !== 'archived';
  const lists = useQuery(contractorListsQuery(c.id)).data;
  const [contact, setContact] = useState<DialogSlot<ContractorContact | null> | null>(null);
  const [contract, setContract] = useState<DialogSlot<ContractorContract | null> | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [file, setFile] = useState<string | null>(null);
  if (!lists) return null;
  const { contacts, contracts } = lists;
  const today = bishkekDate(new Date());

  const run = async (
    call: Promise<ApiResult<unknown>>,
    done: string,
    icon: 'star' | 'check' | 'trash',
  ) => {
    const res = await call;
    refresh();
    if (!res.ok) return toast(errorText(res.error), { icon: 'alert', bad: true });
    toast(done, { icon });
  };

  const contactMenu = (x: ContractorContact): MenuItem[] => [
    ...(x.phone ? [{ id: 'wa', label: t('cpl.ct.wa'), icon: 'chat' } satisfies MenuItem] : []),
    ...(edit
      ? ([
          { id: 'edit', label: t('cpl.edit'), icon: 'edit' },
          ...(x.main
            ? []
            : [
                {
                  id: 'main',
                  label: t('cpl.ct.make_main'),
                  icon: 'star',
                  sub: t('cpl.ct.make_main_sub'),
                } satisfies MenuItem,
              ]),
          {
            id: 'del',
            label: t('cpl.del'),
            icon: 'trash',
            sep: true,
            ...(x.main && contacts.length > 1 ? { disabled: true, sub: t('cpl.ct.del_main') } : {}),
          },
        ] satisfies MenuItem[])
      : []),
  ];
  const onContact = (x: ContractorContact, id: string) => {
    if (id === 'wa') {
      window.open(`https://wa.me/${x.phone.replace(/\D/g, '')}`, '_blank', 'noopener');
    } else if (id === 'edit') setContact(openSlot<ContractorContact | null>(x));
    else if (id === 'main') {
      void run(
        putContact(c.id, x.id, { ...contactBody(x), main: true }),
        t('cpl.ct.main_done'),
        'star',
      );
    } else {
      setAsk({
        kind: 'contact',
        id: x.id,
        version: x.version,
        title: t('cpl.ct.del_title'),
        text: t('cpl.del_text', { what: contactTitle(t, x) }),
      });
    }
  };

  const contractMenu = (x: ContractorContract): MenuItem[] => [
    { id: 'edit', label: t('cpl.edit'), icon: 'edit' },
    ...(x.current
      ? []
      : [{ id: 'current', label: t('cpl.dg.make_current'), icon: 'check' } satisfies MenuItem]),
    { id: 'del', label: t('cpl.del'), icon: 'trash', sep: true },
  ];
  const onContract = (x: ContractorContract, id: string) => {
    if (id === 'edit') setContract(openSlot<ContractorContract | null>(x));
    else if (id === 'current') {
      void run(
        putContract(c.id, x.id, { ...contractBody(x), current: true }),
        t('cpl.dg.current_done'),
        'check',
      );
    } else {
      setAsk({
        kind: 'contract',
        id: x.id,
        version: x.version,
        title: t('cpl.dg.del_title'),
        text: t('cpl.dg.del_text', {
          what: contractTitle(t, x),
          current: x.current ? t('cpl.dg.del_current') : '',
        }),
      });
    }
  };
  const remove = (a: Ask) => {
    const param = { id: c.id, itemId: a.id };
    const query = { version: String(a.version) };
    void run(
      callApi(() =>
        a.kind === 'contact'
          ? api.api.contractors[':id'].contacts[':itemId'].$delete({ param, query })
          : api.api.contractors[':id'].contracts[':itemId'].$delete({ param, query }),
      ),
      t(a.kind === 'contact' ? 'cpl.ct.deleted' : 'cpl.dg.deleted'),
      'trash',
    );
  };

  const current = contracts.find((x) => x.current) ?? null;
  const soon =
    current?.endsOn && c.serviceStatus !== 'archived' && contractEnding(current.endsOn, today)
      ? endText(t, current.endsOn, today)
      : null;
  const add = (kind: Kind, full: boolean) =>
    edit ? (
      <button
        type="button"
        data-cpl-add={kind}
        className={buttonClass('default', 'sm')}
        disabled={full}
        title={
          !full
            ? undefined
            : kind === 'contact'
              ? t('cpl.ct.full', { n: CONTACTS_MAX })
              : t('cpl.dg.full', { n: CONTRACTS_MAX })
        }
        onClick={() =>
          kind === 'contact'
            ? setContact(openSlot<ContractorContact | null>(null))
            : setContract(openSlot<ContractorContract | null>(null))
        }
      >
        <Icon name="plus" size="sm" />
        {t('cpl.add')}
      </button>
    ) : null;

  return (
    <>
      <div data-cpl="contacts">
        <Box
          title={t('cpl.ct.title', { n: contacts.length })}
          actions={add('contact', contacts.length >= CONTACTS_MAX)}
        >
          {contacts.length ? (
            contacts.map((x) => (
              <Row
                key={x.id}
                attr={{ 'data-cpl-contact': x.name }}
                title={
                  <>
                    {x.name || t('cpl.ct.no_name')}
                    {x.main ? <Tag>{t('cpl.ct.main')}</Tag> : null}
                    {x.title ? <span className="font-normal text-faint">{x.title}</span> : null}
                  </>
                }
                menu={contactMenu(x)}
                menuLabel={t('cpl.actions')}
                onSelect={(id) => onContact(x, id)}
              >
                {x.phone ? (
                  <PhoneLinks t={t} phone={x.phone} text={x.phoneText} />
                ) : (
                  <span className="text-faint">{t('cpl.ct.no_phone')}</span>
                )}
                {x.email ? (
                  <a className="break-all underline" href={`mailto:${x.email}`}>
                    {x.email}
                  </a>
                ) : null}
              </Row>
            ))
          ) : (
            <span className="text-faint">{t('cpl.ct.none')}</span>
          )}
        </Box>
      </div>
      <div data-cpl="contracts">
        <Box
          title={t('cpl.dg.title', { n: contracts.length })}
          actions={add('contract', contracts.length >= CONTRACTS_MAX)}
        >
          {soon ? (
            <Note tone="warn" icon="alert">
              <span data-cpl-soon="">{t('cpl.dg.soon', { end: soon })}</span>
            </Note>
          ) : null}
          {contracts.length ? (
            contracts.map((x) => (
              <Row
                key={x.id}
                attr={{ 'data-cpl-contract': x.no }}
                title={
                  <>
                    {contractTitle(t, x)}
                    {x.current ? (
                      <Pill tone="ok" size="sm">
                        {t('cpl.dg.current')}
                      </Pill>
                    ) : null}
                  </>
                }
                menu={edit ? contractMenu(x) : []}
                menuLabel={t('cpl.actions')}
                onSelect={(id) => onContract(x, id)}
              >
                {x.endsOn ? (
                  <span className={x.current && soon ? 'text-bad' : undefined}>
                    {t('cpl.dg.until', { date: formatDateRu(x.endsOn) })}
                  </span>
                ) : (
                  <span>{t('cpl.dg.open_ended')}</span>
                )}
                {x.file ? (
                  <button
                    type="button"
                    data-cpl-file={x.file.name}
                    className={`${linkButtonClass()} inline-flex max-w-full items-center gap-1`}
                    onClick={() => setFile(x.file!.id)}
                  >
                    <Icon name="file" size="sm" />
                    <span className="truncate">{x.file.name}</span>
                  </button>
                ) : null}
              </Row>
            ))
          ) : (
            <span className="text-faint">{t('cpl.dg.none')}</span>
          )}
        </Box>
      </div>
      {contact ? (
        <ContactDialog
          key={`ct-${contact.n}`}
          c={c}
          x={contact.data}
          contacts={contacts}
          open={contact.open}
          onClose={() => setContact(closeSlot)}
        />
      ) : null}
      {contract ? (
        <ContractDialog
          key={`dg-${contract.n}`}
          c={c}
          x={contract.data}
          current={current}
          open={contract.open}
          onClose={() => setContract(closeSlot)}
        />
      ) : null}
      {file ? <ContractFile contractorId={c.id} id={file} onClose={() => setFile(null)} /> : null}
      <ConfirmDialog
        open={ask !== null}
        title={ask?.title ?? ''}
        text={ask?.text ?? ''}
        ok={t('cpl.del')}
        danger
        onClose={() => setAsk(null)}
        onConfirm={() => {
          if (ask) remove(ask);
          setAsk(null);
        }}
      />
    </>
  );
}

/** «закончился 01.12.2026», «заканчивается сегодня», «до 20.01.2027» (прототип `cplEndTxt`). */
function endText(t: Translate, endsOn: string, today: string): string {
  const n = diffDays(endsOn, today);
  if (n === 0) return t('cpl.dg.soon_today');
  return t(n < 0 ? 'cpl.dg.soon_past' : 'cpl.dg.soon_ahead', { date: formatDateRu(endsOn) });
}

function Row({
  title,
  children,
  menu,
  menuLabel,
  onSelect,
  attr,
}: {
  title: ReactNode;
  children: ReactNode;
  menu: MenuItem[];
  menuLabel: string;
  onSelect: (id: string) => void;
  attr: Record<`data-${string}`, string>;
}) {
  return (
    <div
      {...attr}
      className="flex items-start gap-2 border-b border-line pb-2 last:border-b-0 last:pb-0"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold break-words">{title}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
          {children}
        </div>
      </div>
      {menu.length ? (
        <Popover
          trigger={({ open, toggle, id }) => (
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls={id}
              onClick={toggle}
              className={iconButtonClass('sm')}
              title={menuLabel}
              aria-label={menuLabel}
              data-cpl-menu=""
            >
              <Icon name="more" size="sm" />
            </button>
          )}
          label={menuLabel}
          role="menu"
          placement="bottom-end"
        >
          {(close) => (
            <div className="flex min-w-[240px] flex-col p-1">
              <MenuItems
                items={menu}
                onSelect={(id) => {
                  close();
                  onSelect(id);
                }}
              />
            </div>
          )}
        </Popover>
      ) : null}
    </div>
  );
}

/** Файл договора — в обычном окне файла (прототип `data-cplf` → `openFile`). */
function ContractFile({
  contractorId,
  id,
  onClose,
}: {
  contractorId: string;
  id: string;
  onClose: () => void;
}) {
  const query = useQuery(contractorFilesQuery(contractorId));
  const row = query.data?.items.find((x) => x.id === id);
  if (!row) return null;
  return <FileWindow files={[row]} index={0} open onClose={onClose} onSource={() => null} />;
}

type SaveResult = ApiResult<unknown>;

/** Отказ сервера: чужая правка — плашкой, поле — под полем, остальное — уведомлением. */
function useSave(fields: readonly string[], onDone: () => void) {
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const save = async (call: () => Promise<SaveResult>, done: string) => {
    setBusy(true);
    const res = await call();
    setBusy(false);
    if (res.ok) {
      refresh();
      onDone();
      return toast(done);
    }
    if (isRecordChanged(res.error)) {
      refresh();
      return setChanged(true);
    }
    const field = (res.error.details as { field?: string } | undefined)?.field ?? '';
    if (fields.includes(field)) setErrors({ [field]: errorText(res.error) });
    else toast(errorText(res.error), { icon: 'alert', bad: true });
  };
  return { errors, setErrors, busy, setBusy, changed, save };
}

const CONTACT_FIELDS = ['name', 'title', 'phone', 'email'];

function ContactDialog({
  c,
  x,
  contacts,
  open,
  onClose,
}: {
  c: Contractor;
  x: ContractorContact | null;
  contacts: readonly ContractorContact[];
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const failText = useFailText();
  const id = useId();
  const codesQuery = useQuery(phoneCodesQuery);
  const codes = codesQuery.data;
  const [name, setName] = useState(x?.name ?? '');
  const [title, setTitle] = useState(x?.title ?? '');
  const [typed, setTyped] = useState<{ cc: string; local: string } | null>(null);
  const [email, setEmail] = useState(x?.email ?? '');
  const locked = !contacts.length || !!x?.main;
  const [main, setMain] = useState(locked);
  const s = useSave(CONTACT_FIELDS, onClose);
  const title_ = t(x ? 'cpl.ct.edit' : 'cpl.ct.new');
  if (!codes)
    return (
      <Modal open={open} onClose={onClose} kind="form" title={title_} sub={c.name}>
        {codesQuery.isError ? <Note tone="bad">{failText(codesQuery.error)}</Note> : null}
      </Modal>
    );
  const phone = typed ?? splitPhone(x?.phone || null, codes);

  const submit = () => {
    const read = joinPhone(phone.cc, phone.local, codes);
    const value = {
      name: name.trim(),
      title: title.trim(),
      // Телефон не трогали — уходит прежний, даже если он не подходит под маску страны.
      phone: typed ? (read.phone ?? '') : (x?.phone ?? ''),
      email: email.trim(),
    };
    const bad = contactProblem(
      value,
      contacts.filter((y) => y.id !== x?.id),
      x,
    );
    const next: Record<string, string> = bad ? { [bad.field]: t(`err.${bad.code}`) } : {};
    if (typed && read.missing > 0) next.phone = t('err.phone_digits', { n: read.need });
    s.setErrors(next);
    if (Object.keys(next).length) return;
    if (
      x &&
      main === x.main &&
      value.name === x.name &&
      value.title === x.title &&
      value.phone === x.phone &&
      value.email === x.email
    ) {
      onClose();
      return toast(t('cpl.same'));
    }
    const json = { ...value, main, ...(x ? { version: x.version } : {}) };
    return s.save(
      () =>
        x
          ? putContact(c.id, x.id, json)
          : callApi(() => api.api.contractors[':id'].contacts.$post({ param: { id: c.id }, json })),
      t(x ? 'cpl.ct.saved' : 'cpl.ct.added'),
    );
  };

  const text = (
    key: 'name' | 'title' | 'email',
    label: string,
    value: string,
    set: (v: string) => void,
    more: { required?: boolean; placeholder?: string; max: number; type?: string },
  ) => (
    <Field
      id={`${id}-${key}`}
      label={label}
      {...(more.required ? { required: true } : {})}
      error={s.errors[key]}
    >
      {(control) => (
        <input
          {...control}
          type={more.type ?? 'text'}
          data-cpl-field={key}
          maxLength={more.max}
          placeholder={more.placeholder}
          className={inputClass()}
          value={value}
          onChange={(e) => {
            set(e.target.value);
            s.setErrors({ ...s.errors, [key]: undefined });
          }}
        />
      )}
    </Field>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={title_}
      sub={c.name}
      dirty={
        name !== (x?.name ?? '') ||
        title !== (x?.title ?? '') ||
        email !== (x?.email ?? '') ||
        typed !== null ||
        main !== locked
      }
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-cpl-ok"
          label={t(x ? 'btn.save' : 'cpl.add')}
          busy={s.busy}
          onClose={onClose}
          onOk={submit}
        />
      }
    >
      {s.changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={onClose}
        />
      ) : null}
      <FormGrid>
        {text('name', t('cpl.ct.name'), name, setName, {
          required: true,
          placeholder: t('cpl.ct.name_ph'),
          max: 120,
        })}
        {text('title', t('cpl.ct.pos'), title, setTitle, {
          placeholder: t('cpl.ct.pos_ph'),
          max: 80,
        })}
        <Field id={`${id}-phone`} label={t('cpl.ct.phone')} error={s.errors.phone}>
          {(control) => (
            <PhoneInput
              codes={codes}
              value={phone}
              onChange={(v) => {
                setTyped(v);
                s.setErrors({ ...s.errors, phone: undefined });
              }}
              control={control}
              codeLabel={t('staff.phone.code')}
            />
          )}
        </Field>
        {text('email', t('cpl.ct.email'), email, setEmail, { max: 120, type: 'email' })}
      </FormGrid>
      <CheckRow
        data-cpl-main=""
        checked={main}
        disabled={locked}
        onChange={setMain}
        label={t('cpl.ct.main_label')}
      >
        {t(x?.main && contacts.length > 1 ? 'cpl.ct.main_locked' : 'cpl.ct.main_hint')}
      </CheckRow>
    </Modal>
  );
}

const CONTRACT_FIELDS = ['no', 'signedOn', 'endsOn', 'fileId'];

function ContractDialog({
  c,
  x,
  current,
  open,
  onClose,
}: {
  c: Contractor;
  x: ContractorContract | null;
  current: ContractorContract | null;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const { access } = useShell();
  const id = useId();
  const canFile = access.feature('files') && access.can('filesUpload') && access.can('filesView');
  const [no, setNo] = useState(x?.no ?? '');
  const [signedOn, setSignedOn] = useState(x ? (x.signedOn ?? '') : bishkekDate(new Date()));
  const [endsOn, setEndsOn] = useState(x?.endsOn ?? '');
  const [active, setActive] = useState(x ? x.current : true);
  const [links, setLinks] = useState<PickedLink[]>(x?.file ? [x.file] : []);
  const [picked, setPicked] = useState<File[]>([]);
  const s = useSave(CONTRACT_FIELDS, onClose);

  const submit = async () => {
    const value = { no: no.trim(), signedOn: signedOn || null, endsOn: endsOn || null };
    const bad = contractProblem(value, x);
    const next: Record<string, string> = bad ? { [bad.field]: t(`err.${bad.code}`) } : {};
    const badFile = pickedFilesProblem(picked);
    if (badFile) next.fileId = errorText({ code: badFile.code, message: '' });
    s.setErrors(next);
    if (Object.keys(next).length) return;
    let fileId = links.at(-1)?.id ?? null;
    if (picked[0]) {
      s.setBusy(true);
      const up = await uploadFile({ kind: 'contractor', id: c.id }, picked[0]);
      s.setBusy(false);
      if (!up.ok) return s.setErrors({ fileId: errorText(up.error) });
      fileId = up.item.id;
      // Файл уже в файлах контрагента: повтор «Сохранить» после отказа не загружает его второй раз.
      setPicked([]);
      setLinks([{ id: up.item.id, name: up.item.name }]);
    }
    const json = {
      ...value,
      current: active,
      ...(canFile ? { fileId } : {}),
      ...(x ? { version: x.version } : {}),
    };
    return s.save(
      () =>
        x
          ? putContract(c.id, x.id, json)
          : callApi(() =>
              api.api.contractors[':id'].contracts.$post({ param: { id: c.id }, json }),
            ),
      t(x ? 'cpl.dg.saved' : 'cpl.dg.added'),
    );
  };

  const date = (
    key: 'signedOn' | 'endsOn',
    label: string,
    value: string,
    set: (v: string) => void,
    more: { required?: boolean; hint?: string },
  ) => (
    <Field id={`${id}-${key}`} label={label} {...more} error={s.errors[key]}>
      {(control) => (
        <input
          {...control}
          type="date"
          data-cpl-field={key}
          className={inputClass()}
          value={value}
          onChange={(e) => {
            set(e.target.value);
            s.setErrors({ ...s.errors, [key]: undefined });
          }}
        />
      )}
    </Field>
  );
  const other = current && current.id !== x?.id ? current : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t(x ? 'cpl.dg.edit' : 'cpl.dg.new')}
      sub={c.name}
      dirty={
        no !== (x?.no ?? '') ||
        endsOn !== (x?.endsOn ?? '') ||
        picked.length > 0 ||
        links.at(-1)?.id !== x?.file?.id
      }
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-cpl-ok"
          label={t(x ? 'btn.save' : 'cpl.add')}
          busy={s.busy}
          onClose={onClose}
          onOk={submit}
        />
      }
    >
      {s.changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={onClose}
        />
      ) : null}
      <FormGrid>
        <Field id={`${id}-no`} label={t('cpl.dg.no')} required error={s.errors.no}>
          {(control) => (
            <input
              {...control}
              type="text"
              data-cpl-field="no"
              maxLength={60}
              placeholder={t('cpl.dg.no_ph')}
              className={inputClass()}
              value={no}
              onChange={(e) => {
                setNo(e.target.value);
                s.setErrors({ ...s.errors, no: undefined });
              }}
            />
          )}
        </Field>
        {date('signedOn', t('cpl.dg.date'), signedOn, setSignedOn, { required: true })}
        {date('endsOn', t('cpl.dg.ends'), endsOn, setEndsOn, { hint: t('cpl.dg.ends_hint') })}
        {canFile ? (
          <Field
            id={`${id}-file`}
            label={t('cpl.dg.file')}
            full
            hint={t('cpl.dg.file_hint')}
            error={s.errors.fileId}
          >
            {(control) => (
              <div>
                <LinkPickRow
                  contractorId={c.id}
                  picked={links}
                  // У договора один файл: новый выбор заменяет прежний.
                  onChange={(next) => setLinks(next.slice(-1))}
                />
                <AttachFilesInput
                  what={c.name}
                  attr="data-cpl-files"
                  multiple={false}
                  control={control}
                  onPick={(files) => {
                    setPicked(files);
                    s.setErrors({ ...s.errors, fileId: undefined });
                  }}
                />
              </div>
            )}
          </Field>
        ) : null}
      </FormGrid>
      <CheckRow
        data-cpl-current=""
        checked={active}
        onChange={setActive}
        label={t('cpl.dg.current_label')}
      >
        {other
          ? t('cpl.dg.current_other', { contract: contractTitle(t, other) })
          : t('cpl.dg.current_hint')}
      </CheckRow>
    </Modal>
  );
}
