'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  bishkekDate,
  formatDateRu,
  formatPhone,
  joinPhone,
  LOGO_LINK_SECONDS,
  LOGO_MAX_BYTES,
  ORG_LEGAL_FORMS,
  splitPhone,
} from '@buhuchet/domain';
import {
  OrgMainForm,
  OrgProfile,
  orgSlugField,
  type OrgMainFormInput,
  type PhoneCodes,
  type UpdateOrgProfileRequest,
} from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  ConfirmDialog,
  Field,
  Icon,
  inputClass,
  KeyValues,
  MONO_CLASS,
  Note,
  PhoneInput,
  Pill,
  RecordChangedNotice,
  TOUCH_AREA,
  useToast,
  type KeyValueItem,
  type PhoneInputValue,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { api, callApi, type ApiResult } from '../api-client';
import { fieldError } from '../auth/fields';
import { useKb } from '../kb/kb-provider';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { OrgAccountsBox } from '../money/org-accounts';
import { useShell } from '../shell/context';
import { phoneCodesQuery } from '../staff/staff-data';
import { orgProfileQuery, policyQuery, useOrgRefresh } from './org-data';

/** Отказы сервера, которые показываются под своим полем. */
const FIELD_OF: Record<string, keyof OrgMainFormInput> = {
  name_required: 'name',
  okpo_invalid: 'okpo',
  slug_invalid: 'slug',
  slug_reserved: 'slug',
  slug_taken: 'slug',
};

const LOGO_TYPES = new Set(['image/png', 'image/jpeg']);

/**
 * «Моя организация» → «Основное» (прототип modules/org.js, renderOrg → main; доработки 29.11.2026,
 * «Моя организация» → «Основное», п. 1–3 и «Кнопка «Изменить»», п. 1; прототип v176 `orgMainCard`,
 * `.og-2`): экран поделён на две половины — карточка «Основное» и «Реквизиты для приёма денег от
 * контрагентов» (до 1 100 px и на телефоне — одна под другой). Карточка только для чтения; с правом
 * «Настройки и учётная политика» — «Изменить», и только после неё — форма: название, ИНН и «Форма»
 * (только для просмотра: их меняет администратор платформы — доработки 14.11.2026, блок 1, пункт 4),
 * ОКПО, телефон, адрес, руководитель, «Адрес страницы организации» (если включена «Страница
 * контрагента по ссылке») и логотип. Без права — карточка и счета одна под другой, только для просмотра.
 */
export function OrgMain() {
  const t = useT();
  const { access } = useShell();
  const profile = useQuery(orgProfileQuery);
  const policy = useQuery(policyQuery);
  const codes = useQuery(phoneCodesQuery);
  const [editing, setEditing] = useState(false);
  if (profile.isError || policy.isError || codes.isError) {
    return <Note tone="bad">{t('org.load_error')}</Note>;
  }
  // Пока данные грузятся — заглушка `aria-busy`: «Показать как» ждёт её, а не пустой экран
  // (docs/typical-mistakes.md № 81).
  if (!profile.data || !policy.data || !codes.data)
    return <div className="min-h-[200px]" aria-busy="true" data-org-loading="" />;
  const cppage = policy.data.features.cppage;
  if (!access.can('org')) {
    return (
      <div className="flex flex-col gap-3.5">
        <Note icon="lock">{t('org.readonly')}</Note>
        <OrgMainView profile={profile.data} cppage={cppage} codes={codes.data} />
      </div>
    );
  }
  return (
    <div className={TWO_HALVES} data-org-main="">
      {editing ? (
        <OrgMainEdit
          profile={profile.data}
          cppage={cppage}
          codes={codes.data}
          onDone={() => setEditing(false)}
        />
      ) : (
        <OrgMainCard
          profile={profile.data}
          cppage={cppage}
          codes={codes.data}
          onEdit={() => setEditing(true)}
        />
      )}
      <OrgAccountsBox editable orgName={profile.data.name} />
    </div>
  );
}

/** Две половины экрана (прототип `.og-2`): до 1 100 px — одна под другой. */
const TWO_HALVES =
  'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3.5 max-[1100px]:grid-cols-[minmax(0,1fr)]';

/**
 * «Основное» и счета только для просмотра одна под другой (прототип modules/profile.js, orgMainView,
 * `.og-2.og-1`): без права «Настройки и учётная политика» и в окне профиля организации из левой панели.
 */
export function OrgMainView({
  profile,
  cppage,
  codes,
}: {
  profile: OrgProfile;
  cppage: boolean;
  codes: PhoneCodes['items'];
}) {
  return (
    <div className="flex flex-col gap-3.5" data-org-main-view="">
      <OrgMainCard profile={profile} cppage={cppage} codes={codes} />
      <OrgAccountsBox editable={false} orgName={profile.name} />
    </div>
  );
}

/** Сведения карточки «Основное» (телефон — уже по маске): то же показывает карточка организации в Админке. */
export type OrgCardInfo = Pick<
  OrgProfile,
  'name' | 'inn' | 'legalForm' | 'okpo' | 'address' | 'phone' | 'head' | 'email' | 'slug'
> & { createdAt: string; logoUrl: string | null };

export const orgCardInfo = (p: OrgProfile, codes: PhoneCodes['items']): OrgCardInfo => ({
  name: p.name,
  inn: p.inn,
  legalForm: p.legalForm,
  okpo: p.okpo,
  address: p.address,
  phone: p.phone ? formatPhone(p.phone, codes) : null,
  head: p.head,
  email: p.email,
  slug: p.slug,
  createdAt: p.audit.createdAt,
  logoUrl: p.logo?.url ?? null,
});

/**
 * Карточка «Основное» (доработки 29.11.2026, «Моя организация» → «Основное», п. 2; прототип v176
 * `orgMainCard`): логотип 64 px (нет — значок здания), название, строка «ИНН · форма · ОКПО», ниже пары
 * «название — значение»: руководитель, телефон, адрес, адрес страницы (при «Странице контрагента по
 * ссылке»), «На платформе с». `onEdit` — кнопка «Изменить» (право «Настройки и учётная политика»).
 */
export function OrgMainCard({
  profile,
  cppage,
  codes,
  onEdit,
}: {
  profile: OrgProfile;
  cppage: boolean;
  codes: PhoneCodes['items'];
  onEdit?: () => void;
}) {
  const t = useT();
  return (
    <OrgCardBox
      info={orgCardInfo(profile, codes)}
      cppage={cppage}
      logo={profile.logo ? <OrgLogo link={profile.logo} alt={t('org.field.logo')} big /> : null}
      onEdit={onEdit}
    />
  );
}

/** Разметка карточки «Основное» по готовым сведениям (своя организация и Админка). */
export function OrgCardBox({
  info,
  cppage,
  logo,
  onEdit,
}: {
  info: OrgCardInfo;
  cppage: boolean;
  /** Своя картинка логотипа (перечитывает истёкшую ссылку); без неё — по `info.logoUrl`. */
  logo?: ReactNode;
  onEdit?: (() => void) | undefined;
}) {
  const t = useT();
  const dash = (value: string | null) => value || '—';
  const items: KeyValueItem[] = [
    { id: 'head', label: t('org.field.head'), value: dash(info.head) },
    { id: 'phone', label: t('org.field.phone'), value: dash(info.phone) },
    // Доработки 20.12.2026, сайт П1 (прототип v212 `orgMainCard`): «Электронная почта» после телефона.
    { id: 'email', label: t('org.field.email'), value: dash(info.email) },
    { id: 'address', label: t('org.field.address'), value: dash(info.address) },
  ];
  if (cppage) {
    items.push({ id: 'slug', label: t('org.field.slug'), value: dash(info.slug), mono: true });
  }
  items.push({
    id: 'since',
    label: t('org.field.since'),
    value: formatDateRu(bishkekDate(new Date(info.createdAt))),
  });
  return (
    <Box
      title={t('org.main.title')}
      actions={
        onEdit ? (
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            title={t('org.edit_title')}
            data-org-edit=""
            onClick={onEdit}
          >
            <Icon name="edit" size="sm" />
            {t('org.edit')}
          </button>
        ) : null
      }
    >
      <div className="flex items-center gap-3.5 max-md:gap-2.5" data-org-head="">
        {logo ??
          (info.logoUrl ? (
            <img
              src={info.logoUrl}
              alt={t('org.field.logo')}
              data-org-logo=""
              className={LOGO_BIG}
            />
          ) : (
            <span
              aria-hidden
              data-org-logo-none=""
              className={`${LOGO_BIG} inline-flex items-center justify-center bg-sel text-muted`}
            >
              <Icon name="landmark" />
            </span>
          ))}
        <div className="min-w-0">
          <div className="text-[18px] leading-tight font-[720] tracking-[-.015em] [overflow-wrap:anywhere] text-ink max-md:text-[16px]">
            {info.name}
          </div>
          <div className="mt-[3px] text-[13px] text-muted" data-org-subline="">
            {t('org.field.inn')} <span className={MONO_CLASS}>{info.inn ?? '—'}</span>
            {' · '}
            {info.legalForm ? t(`org.form.${info.legalForm}`) : t('org.card.form_none')}
            {info.okpo ? (
              <>
                {' · '}
                {t('org.field.okpo')} <span className={MONO_CLASS}>{info.okpo}</span>
              </>
            ) : null}
          </div>
        </div>
      </div>
      <KeyValues items={items} />
    </Box>
  );
}

/** Логотип карточки 64 × 64 (на телефоне 52 × 52, прототип `.av.og-logo`). */
const LOGO_BIG =
  'size-16 flex-none rounded-[14px] border border-line object-contain max-md:size-[52px]';

/** Через сколько после получения ссылка на логотип могла истечь: срок без минуты на дорогу ответа. */
const LOGO_STALE_MS = (LOGO_LINK_SECONDS - 60) * 1000;

/**
 * Логотип 40 × 40 (в карточке — 64 × 64) по временной ссылке; ссылка живёт 15 минут — если картинка не открылась, потому что
 * срок вышел, «Основное» перечитывается с новой ссылкой. Срок считается по часам браузера от получения
 * ответа: часы компьютера могут расходиться с сервером, а только что полученная ссылка, которая тоже не
 * открылась (хранилище недоступно), не перезапрашивается по кругу.
 */
function OrgLogo({
  link,
  alt,
  big = false,
}: {
  link: NonNullable<OrgProfile['logo']>;
  alt: string;
  /** Логотип карточки «Основное» — 64 px. */
  big?: boolean;
}) {
  const client = useQueryClient();
  return (
    <img
      src={link.url}
      alt={alt}
      data-org-logo=""
      className={
        big ? LOGO_BIG : 'h-10 w-10 flex-none rounded-lg border border-line object-contain'
      }
      onError={() => {
        const at = client.getQueryState(orgProfileQuery.queryKey)?.dataUpdatedAt ?? 0;
        if (Date.now() - at >= LOGO_STALE_MS) {
          void client.invalidateQueries({ queryKey: orgProfileQuery.queryKey });
        }
      }}
    />
  );
}

/** Значения формы из сохранённого «Основного». */
const formValues = (p: OrgProfile): OrgMainFormInput => ({
  name: p.name,
  okpo: p.okpo ?? '',
  address: p.address ?? '',
  head: p.head ?? '',
  email: p.email ?? '',
  slug: p.slug,
});

/** Что изменилось по сравнению с сохранённым: только эти поля уходят на сервер. */
function changedFields(
  saved: OrgProfile,
  values: OrgMainForm,
  phone: string | null,
  cppage: boolean,
): Omit<UpdateOrgProfileRequest, 'version'> {
  const before = formValues(saved);
  const patch: Omit<UpdateOrgProfileRequest, 'version'> = {};
  if (values.name !== before.name) patch.name = values.name;
  if (values.okpo !== before.okpo) patch.okpo = values.okpo;
  if (values.address !== before.address) patch.address = values.address;
  if (values.head !== before.head) patch.head = values.head;
  if (values.email !== before.email) patch.email = values.email;
  if (phone !== saved.phone) patch.phone = phone;
  if (cppage && values.slug !== before.slug) patch.slug = values.slug;
  return patch;
}

/**
 * Форма «Основного» после «Изменить» (доработки 29.11.2026, «Кнопка «Изменить»», п. 1; прототип v176
 * `.og-ed`): метка «изменение», поля по длине содержимого, «Отмена» возвращает карточку без изменений,
 * «Сохранить» — прежние проверки и «Сохранено», после чего снова карточка.
 */
function OrgMainEdit({
  profile,
  cppage,
  codes,
  onDone,
}: {
  profile: OrgProfile;
  cppage: boolean;
  codes: PhoneCodes['items'];
  /** Вернуть карточку: «Отмена» или сохранено. */
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const kb = useKb();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const refresh = useOrgRefresh();
  const id = useId();
  /** Последнее сохранённое «Основное»: от него версия и что изменилось. */
  const [saved, setSaved] = useState(profile);
  const [phone, setPhone] = useState<PhoneInputValue>(() => splitPhone(profile.phone, codes));
  const [phoneError, setPhoneError] = useState<string | undefined>();
  const [logo, setLogo] = useState<{ file: File; url: string } | null>(null);
  const [logoError, setLogoError] = useState<string | undefined>();
  /** «Убрать» у сохранённого логотипа: логотип уходит с «Сохранить» (docs/deviations.md, п. 19). */
  const [dropLogo, setDropLogo] = useState(false);
  /** Новый адрес страницы ждёт подтверждения «Сменить адрес страницы организации?». */
  const [pending, setPending] = useState<{ values: OrgMainForm; phone: string | null } | null>(
    null,
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    control,
    setFocus,
    formState: { errors },
  } = useForm<OrgMainFormInput, unknown, OrgMainForm>({
    resolver: zodResolver(
      cppage ? OrgMainForm.extend({ slug: orgSlugField(profile.slug) }) : OrgMainForm,
    ),
    defaultValues: formValues(profile),
  });
  // Поля регистрируются по порядку на экране: при ошибках фокус встаёт на первое неверное.
  const fields = {
    name: register('name'),
    okpo: register('okpo'),
    head: register('head'),
    email: register('email'),
    address: register('address'),
    slug: register('slug'),
  };
  const slug = useWatch({ control, name: 'slug' });
  // Занятое слово видно сразу при вводе (прототип: og-slug oninput).
  const reserved =
    orgSlugField(profile.slug).safeParse(slug).error?.issues[0]?.message === 'err.slug_reserved';
  const ids = { phone: `${id}-phone`, slug: `${id}-slug`, logo: `${id}-logo` };
  const focus = (target: string) => document.getElementById(target)?.focus();

  // После «Изменить» — сразу в «Название» (прототип v176: `$('#og-name').focus()`).
  useEffect(() => setFocus('name'), [setFocus]);
  // Временная ссылка предпросмотра освобождается, когда выбран другой файл или экран закрыт.
  useEffect(() => () => (logo ? URL.revokeObjectURL(logo.url) : undefined), [logo]);

  const pickLogo = (file: File | undefined) => {
    setLogoError(
      !file
        ? undefined
        : !LOGO_TYPES.has(file.type)
          ? t('err.logo_type')
          : file.size > LOGO_MAX_BYTES
            ? t('err.logo_too_large')
            : undefined,
    );
    setLogo(file ? { file, url: URL.createObjectURL(file) } : null);
  };

  /** «Убрать»: выбранный файл — отменить выбор; сохранённый логотип — убрать при «Сохранить». */
  const removeLogo = () => {
    if (logo) {
      setLogo(null);
      setLogoError(undefined);
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setDropLogo(true);
  };

  const fail = (res: Extract<ApiResult<unknown>, { ok: false }>) => {
    const code = res.error.code;
    if (code === 'record_changed') return setChanged(true);
    const message = errorText(res.error);
    const field = FIELD_OF[code];
    if (field) return setError(field, { type: 'server', message }, { shouldFocus: true });
    if (code === 'invalid_phone') {
      setPhoneError(message);
      return focus(ids.phone);
    }
    if (code === 'logo_too_large' || code === 'logo_type') {
      setLogoError(message);
      return focus(ids.logo);
    }
    toast(message, { bad: true });
  };

  const save = async (values: OrgMainForm, phoneValue: string | null) => {
    setBusy(true);
    try {
      let current = saved;
      const patch = changedFields(current, values, phoneValue, cppage);
      if (Object.keys(patch).length > 0) {
        const res = await callApi(() =>
          api.api.org.$patch({ json: { version: current.version, ...patch } }),
        );
        if (!res.ok) return fail(res);
        current = OrgProfile.parse(res.data);
        setSaved(current);
      }
      if (logo) {
        const file = logo.file;
        const version = current.version;
        const res = await callApi(() =>
          api.api.org.logo.$put(
            { query: { version: String(version) } },
            { headers: { 'content-type': file.type }, init: { body: file } },
          ),
        );
        if (!res.ok) return fail(res);
        current = OrgProfile.parse(res.data);
        setSaved(current);
        setLogo(null);
        if (fileRef.current) fileRef.current.value = '';
      } else if (dropLogo && current.logo) {
        const version = current.version;
        const res = await callApi(() =>
          api.api.org.logo.$delete({ query: { version: String(version) } }),
        );
        if (!res.ok) return fail(res);
        current = OrgProfile.parse(res.data);
        setSaved(current);
      }
      // Без изменений запроса нет и истории нет — шаг «Заполнить профиль организации» засчитывается
      // самим сохранением (docs/decisions.md п. Г-2).
      if (current === saved) kb.hit('profile');
      setDropLogo(false);
      reset(formValues(current));
      toast(t('org.saved'), { icon: 'check' });
      refresh();
      onDone();
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    const typed = joinPhone(phone.cc, phone.local, codes);
    const bad = typed.missing > 0 ? t('staff.err.phone', { n: typed.need }) : undefined;
    setPhoneError(bad);
    void handleSubmit((values) => {
      if (bad) return focus(ids.phone);
      if (logoError) return focus(ids.logo);
      // Смена адреса: ссылки, отправленные контрагентам, перестанут открываться.
      if (cppage && values.slug !== saved.slug) {
        setPending({ values, phone: typed.phone });
        return setConfirmOpen(true);
      }
      return save(values, typed.phone);
    })(event);
  };

  const reload = async () => {
    setBusy(true);
    try {
      const fresh = await client.fetchQuery({ ...orgProfileQuery, staleTime: 0 });
      setSaved(fresh);
      reset(formValues(fresh));
      setPhone(splitPhone(fresh.phone, codes));
      setPhoneError(undefined);
      setDropLogo(false);
      setChanged(false);
    } catch (e) {
      toast(failText(e), { bad: true });
    } finally {
      setBusy(false);
    }
  };

  // Ссылка на сохранённый логотип — из свежих данных, если запись та же: новая ссылка взамен истёкшей
  // приходит перечитыванием «Основного», а не сохранением.
  const savedLogo = profile.version === saved.version ? profile.logo : saved.logo;
  const shownLogo = logo?.url ?? (dropLogo ? undefined : savedLogo?.url);
  return (
    <div
      className="flex flex-col gap-3.5 rounded-xl shadow-[0_0_0_2px_var(--color-sel)]"
      data-org-main-edit=""
    >
      <Box
        title={
          <span className="inline-flex items-center gap-1.5">
            {t('org.main.title')}
            <Pill tone="info" icon="edit">
              {t('org.editing')}
            </Pill>
          </span>
        }
      >
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => void reload()}
            reloading={busy}
          />
        ) : null}
        <form id={`${id}-form`} onSubmit={submit} noValidate className="flex flex-col gap-3.5">
          <div className="flex flex-wrap items-start gap-x-3.5 gap-y-3" data-org-form="">
            <div className="min-w-0 basis-full" data-f="name">
              <Field
                id={`${id}-name`}
                label={t('org.field.name')}
                required
                full
                error={fieldError(t, errors.name)}
              >
                {(c) => <input {...c} {...fields.name} type="text" className={inputClass()} />}
              </Field>
            </div>
            <div
              className="min-w-0 flex-[0_0_172px] max-md:basis-[calc(50%-7px)] max-md:grow max-md:flex-shrink"
              data-f="inn"
            >
              <Field id={`${id}-inn`} label={t('org.field.inn')}>
                {(c) => (
                  <input
                    {...c}
                    type="text"
                    readOnly
                    aria-readonly="true"
                    title={t('org.field.admin_line')}
                    value={profile.inn ?? ''}
                    className={inputClass({ mono: true })}
                  />
                )}
              </Field>
            </div>
            <div
              className="min-w-0 flex-[0_0_120px] max-md:basis-[calc(50%-7px)] max-md:grow max-md:flex-shrink"
              data-f="form"
            >
              <Field id={`${id}-legal`} label={t('org.field.form')}>
                {(c) => (
                  <select
                    {...c}
                    disabled
                    title={t('org.field.admin_line')}
                    value={profile.legalForm ?? ''}
                    className={inputClass()}
                  >
                    <option value="">{t('org.field.form_none')}</option>
                    {ORG_LEGAL_FORMS.map((f) => (
                      <option key={f} value={f}>
                        {t(`org.form.${f}`)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <div
              className="min-w-0 flex-[0_0_120px] max-md:basis-[calc(50%-7px)] max-md:grow max-md:flex-shrink"
              data-f="okpo"
            >
              <Field
                id={`${id}-okpo`}
                label={t('org.field.okpo')}
                error={fieldError(t, errors.okpo)}
              >
                {(c) => (
                  <input
                    {...c}
                    {...fields.okpo}
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    placeholder={t('org.field.okpo_ph')}
                    className={inputClass({ mono: true })}
                  />
                )}
              </Field>
            </div>
            <div
              className="flex basis-full items-center gap-1.5 text-[12px] text-muted -mt-1.5"
              data-org-admin-line=""
            >
              <Icon name="lock" size="sm" />
              {t('org.field.admin_line')}
            </div>
            <div
              className="min-w-0 flex-[0_1_270px] max-md:basis-[calc(50%-7px)] max-md:grow"
              data-f="phone"
            >
              <Field id={ids.phone} label={t('org.field.phone')} error={phoneError}>
                {(c) => (
                  <PhoneInput
                    codes={codes}
                    value={phone}
                    onChange={(next) => {
                      setPhone(next);
                      setPhoneError(undefined);
                    }}
                    control={c}
                    codeLabel={t('staff.phone.code')}
                  />
                )}
              </Field>
            </div>
            <div
              className="min-w-0 flex-[0_1_270px] max-md:basis-[calc(50%-7px)] max-md:grow"
              data-f="email"
            >
              <Field
                id={`${id}-email`}
                label={t('org.field.email')}
                hint={t('org.field.email_hint')}
                error={fieldError(t, errors.email)}
              >
                {(c) => (
                  <input
                    {...c}
                    {...fields.email}
                    type="email"
                    inputMode="email"
                    maxLength={80}
                    autoCapitalize="off"
                    spellCheck={false}
                    className={inputClass()}
                  />
                )}
              </Field>
            </div>
            <div className="min-w-0 flex-[1_1_240px]" data-f="head">
              <Field
                id={`${id}-head`}
                label={t('org.field.head')}
                error={fieldError(t, errors.head)}
              >
                {(c) => <input {...c} {...fields.head} type="text" className={inputClass()} />}
              </Field>
            </div>
            <div className="min-w-0 basis-full" data-f="address">
              <Field
                id={`${id}-address`}
                label={t('org.field.address')}
                full
                error={fieldError(t, errors.address)}
              >
                {(c) => <input {...c} {...fields.address} type="text" className={inputClass()} />}
              </Field>
            </div>
            {cppage ? (
              <div className="min-w-0 basis-full" data-f="slug">
                <Field
                  id={ids.slug}
                  label={t('org.field.slug')}
                  required
                  hint={t('org.field.slug_hint', { slug: saved.slug || '…' })}
                  error={
                    fieldError(t, errors.slug) ?? (reserved ? t('err.slug_reserved') : undefined)
                  }
                >
                  {(c) => (
                    <input
                      {...c}
                      {...fields.slug}
                      type="text"
                      maxLength={30}
                      autoCapitalize="off"
                      autoComplete="off"
                      spellCheck={false}
                      className={`${inputClass({ mono: true })} md:max-w-[300px]`}
                    />
                  )}
                </Field>
              </div>
            ) : null}
            <div className="min-w-0 basis-full" data-f="logo">
              <Field
                id={ids.logo}
                label={t('org.field.logo')}
                hint={t('org.field.logo_hint')}
                error={logoError}
              >
                {(c) => (
                  <div className="flex max-w-[460px] items-center gap-2.5">
                    {shownLogo ? (
                      logo ? (
                        <img
                          src={logo.url}
                          alt={t('org.field.logo')}
                          data-org-logo=""
                          className="h-10 w-10 flex-none rounded-lg border border-line object-contain"
                        />
                      ) : (
                        <OrgLogo link={savedLogo!} alt={t('org.field.logo')} />
                      )
                    ) : null}
                    <input
                      {...c}
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg"
                      onChange={(e) => pickLogo(e.target.files?.[0])}
                      className={`${inputClass({ file: true })} cursor-pointer`}
                    />
                    {shownLogo ? (
                      <button
                        type="button"
                        className={`${buttonClass('ghost', 'sm')} ${TOUCH_AREA}`}
                        onClick={removeLogo}
                      >
                        {t('org.logo.remove')}
                      </button>
                    ) : null}
                  </div>
                )}
              </Field>
            </div>
          </div>
          <div className="flex gap-2">
            <div className="grow" />
            <button
              type="button"
              className={buttonClass('ghost')}
              data-org-cancel=""
              onClick={onDone}
              disabled={busy}
            >
              {t('btn.cancel')}
            </button>
            <button type="submit" className={buttonClass('cta')} disabled={busy || changed}>
              {t('btn.save')}
            </button>
          </div>
        </form>
      </Box>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={t('org.slug.confirm_title')}
        text={t('org.slug.confirm_text', { slug: pending?.values.slug ?? '' })}
        ok={t('org.slug.confirm_ok')}
        danger
        onConfirm={() => {
          if (pending) void save(pending.values, pending.phone);
        }}
      />
    </div>
  );
}
