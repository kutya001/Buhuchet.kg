'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ChangePasswordForm, MeResponse, type TelegramInfo } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  Field,
  FormGrid,
  Hint,
  Icon,
  inputClass,
  KeyValues,
  linkButtonClass,
  Modal,
  MONO_CLASS,
  Note,
  PasswordInput,
  Pill,
  useToast,
  useWindow,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { api, callApi } from '../api-client';
import { fieldError, NewPasswordFields, usePasswordEye } from '../auth/fields';
import { TelegramLinkRow, useTelegramLink } from '../auth/telegram-link';
import { kbStateQuery } from '../kb/kb-data';
import { BOX_LINK_CLASS, KbBox } from '../kb/kb-parts';
import { useKb } from '../kb/kb-provider';
import { useErrorText, useT } from '../l10n/provider';
import { DisplayNameDialog } from './display-name-dialog';
import { AiProfileBox } from '../ai/ai-profile-box';
import { ProfilePhotoRow } from './profile-photo';
import { MySlipsBox } from '../mgmt/pay/slips-box';
import { MyWalletsBox } from '../money/wallets';
import { currentTheme, setTheme } from '../shell/browser';
import { SubstitutionBox } from '../staff/substitutions';
import { NotifyBox } from '../telegram/notify-box';
import { tabHref } from '../shell/modules';
import type { Theme } from '../shell/prefs';

/**
 * «Мой профиль» (ТЗ «Профиль пользователя», прототип modules/profile.js profileDlg): основное
 * (фото профиля — доработки 20.12.2026, П6; ФИО, отображаемое имя с «Изменить» — у сотрудника организации, прототип v74; логин, телефон, роль), Telegram для уведомлений (привязка по ссылке, «Отвязать»), «Мои реквизиты
 * для переводов» (задача 2.18), тема и смена пароля, вверху — уровень знаний («Открыть Базу знаний»). Окно —
 * карточка; пока в «Смене пароля» что-то введено, протяжка вниз, «Назад» и выход из аккаунта спрашивают.
 * «Уведомления в Telegram» — режим и переключатели (задача 2.25), у сотрудника организации.
 */
export function ProfileWindow({
  open,
  onClose,
  me,
  onAi,
}: {
  open: boolean;
  onClose: () => void;
  me: MeResponse;
  /** Открыть «Мой ИИ»; нет — у роли нет права его подключать. */
  onAi?: (() => void) | undefined;
}) {
  const t = useT();
  const [dirty, setDirty] = useState(false);
  const fullName = me.employee?.fullName ?? t('profile.platform_admin');
  const close = () => {
    setDirty(false);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={close}
      kind="card"
      size="mid"
      dirty={dirty}
      title={t('profile.title')}
      sub={fullName}
      footer={<ProfileFooter />}
    >
      <ProfileKbBox />
      <Box title={t('profile.main')}>
        {me.employee ? (
          <ProfilePhotoRow
            employeeId={me.employee.id}
            fullName={fullName}
            initial={me.employee.photo}
          />
        ) : null}
        <KeyValues
          items={[
            { id: 'fio', label: t('profile.fio'), value: fullName },
            ...(me.employee
              ? [
                  {
                    id: 'short',
                    label: t('profile.display_name'),
                    value: <DisplayNameValue fullName={fullName} initial={me.employee.shortName} />,
                  },
                ]
              : []),
            { id: 'login', label: t('profile.login'), value: me.user.login, mono: true },
            { id: 'phone', label: t('profile.phone'), value: me.employee?.phone ?? '—' },
            {
              id: 'role',
              label: t('profile.role'),
              value: me.user.isPlatformAdmin
                ? t('profile.platform_admin')
                : (me.employee?.roleName ?? '—'),
            },
          ]}
        />
      </Box>
      <TelegramBox initial={me.telegram} initialPrevious={me.telegramPrevious ?? null} />
      {me.employee ? (
        <SubstitutionBox
          own
          person={{ id: me.employee.id, shortName: me.employee.shortName, fullName }}
        />
      ) : null}
      {me.employee && onAi ? <AiProfileBox onOpen={onAi} /> : null}
      {me.employee ? <MyWalletsBox holderDefault={me.employee.shortName} /> : null}
      {me.employee && me.features.mgmt ? <MySlipsBox /> : null}
      {me.employee ? <NotifyBox /> : null}
      <Box title={t('profile.settings')}>
        <FormGrid>
          <ThemeField />
        </FormGrid>
        <KnownRow />
      </Box>
      <PasswordBox onDirty={setDirty} />
    </Modal>
  );
}

/** «Отображаемое имя» и «Изменить» (прототип v74 profileDlg → `#pf-short`, shortDlg). */
function DisplayNameValue({ fullName, initial }: { fullName: string; initial: string }) {
  const t = useT();
  const [value, setValue] = useState(initial);
  const [shown, setShown] = useState(initial);
  // Меню перечитано с сервера (имя сменили на другом устройстве) — показываем новое.
  if (shown !== initial) {
    setShown(initial);
    setValue(initial);
  }
  const [open, setOpen] = useState(false);
  return (
    <span data-profile-short="" className="flex flex-wrap items-baseline gap-x-2">
      <span>{value}</span>
      <button type="button" className={linkButtonClass()} onClick={() => setOpen(true)}>
        {t('profile.display_name.change')}
      </button>
      {open ? (
        <DisplayNameDialog
          fullName={fullName}
          shortName={value}
          open
          onClose={() => setOpen(false)}
          onSaved={setValue}
        />
      ) : null}
    </span>
  );
}

/** Свой уровень знаний (прототип profileDlg → kbBox с «Открыть Базу знаний»). */
function ProfileKbBox() {
  const t = useT();
  const { leave } = useWindow();
  const state = useQuery(kbStateQuery).data;
  if (!state) return null;
  return (
    <KbBox
      progress={state.progress}
      action={
        <Link href={tabHref('kb', 'level')} replace onClick={leave} className={BOX_LINK_CLASS}>
          {t('kb.open')}
        </Link>
      }
    />
  );
}

function ProfileFooter() {
  const t = useT();
  const { close } = useWindow();
  return (
    <>
      <div className="flex-1" />
      <button type="button" className={buttonClass('cta')} onClick={close}>
        {t('btn.done')}
      </button>
    </>
  );
}

function TelegramBox({
  initial,
  initialPrevious,
}: {
  initial: TelegramInfo | null;
  initialPrevious: { name: string | null } | null;
}) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const errorText = useErrorText();
  const [telegram, setTelegram] = useState(initial);
  // Прежний (отвязанный) Telegram — для подсказки у ссылки привязки.
  const [previous, setPrevious] = useState(initialPrevious);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // «Сообщения простым текстом»: выбор хранится у пользователя и отвязку переживает.
  const [plain, setPlain] = useState(initial?.plain ?? false);
  const [plainBusy, setPlainBusy] = useState(false);

  /** «Проверить бота»: бот присылает в привязанный Telegram сообщение с таблицей и кнопкой. */
  // ОТКЛОНЕНИЕ: docs/deviations.md#Т-3 — окна «Прототип: чат с ботом» нет, сообщение приходит в Telegram.
  const test = async () => {
    if (!telegram) return;
    setBusy(true);
    const res = await callApi(() => api.api.telegram.test.$post());
    setBusy(false);
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    toast(t('profile.tg_test_sent', { name: telegram.name }), { icon: 'tg' });
  };

  /** Переключатель сохраняется сразу, как в прототипе (`#pf-tgplain`). */
  const togglePlain = async (next: boolean) => {
    setPlain(next);
    // Пока запрос идёт, переключатель недоступен: два запроса подряд могли бы прийти в обратном порядке.
    setPlainBusy(true);
    const res = await callApi(() => api.api.telegram.plain.$put({ json: { plain: next } }));
    setPlainBusy(false);
    if (!res.ok) {
      setPlain(!next);
      return toast(errorText(res.error), { bad: true, icon: 'alert' });
    }
    toast(t(next ? 'profile.tg_plain_on' : 'profile.tg_plain_off'), { icon: 'tg' });
  };

  const unlink = async () => {
    setBusy(true);
    const res = await callApi(() => api.api.telegram.link.$delete());
    setBusy(false);
    if (!res.ok) return setError(errorText(res.error));
    setError(null);
    setPrevious(null);
    setTelegram(null);
    toast(t('profile.tg_unlinked'), { icon: 'tg' });
    router.refresh();
    // Подсказку о прежнем Telegram (и его имя) отдаёт сервер, как при открытии профиля.
    const me = await callApi(() => api.api.auth.me.$get());
    if (me.ok) setPrevious(MeResponse.parse(me.data).telegramPrevious ?? null);
  };

  return (
    <div data-profile-telegram="" className="flex flex-col">
      <Box title={t('profile.tg')}>
        {telegram ? (
          <>
            {/* «Бот остановлен» (П15, аудит Н-46; прототип v196 profile.js `TG_STOP_TXT`). */}
            {telegram.stopped ? (
              <div data-telegram-stopped="">
                <Note tone="warn">{t('staff.telegram.stopped_note')}</Note>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2.5">
              {telegram.stopped ? (
                <Pill tone="caution" icon="alert">
                  {t('staff.telegram.stopped')}
                </Pill>
              ) : (
                <Pill tone="ok" icon="check">
                  {t('profile.tg_linked')}
                </Pill>
              )}
              <span className={MONO_CLASS}>{telegram.name}</span>
              <div className="grow" />
              <button
                type="button"
                className={buttonClass('default', 'sm')}
                onClick={() => void test()}
                disabled={busy}
                data-telegram-test=""
              >
                <Icon name="tg" size="sm" />
                {t('profile.tg_test')}
              </button>
              <button
                type="button"
                className={buttonClass('ghost', 'sm')}
                onClick={unlink}
                disabled={busy}
              >
                {t('profile.tg_unlink')}
              </button>
            </div>
            <CheckRow
              plain
              checked={plain}
              disabled={plainBusy}
              onChange={(next) => void togglePlain(next)}
              label={t('profile.tg_plain')}
              data-telegram-plain=""
            >
              <Hint>{t('profile.tg_plain_hint')}</Hint>
            </CheckRow>
          </>
        ) : (
          <TelegramLinkPanel
            previous={previous}
            onLinked={(info) => {
              setTelegram(info);
              setPlain(info.plain ?? false);
              setPrevious(null);
              toast(t('profile.tg_done'), { icon: 'tg' });
              router.refresh();
            }}
          />
        )}
        {error ? (
          <Note tone="bad" alert>
            {error}
          </Note>
        ) : null}
      </Box>
    </div>
  );
}

/** Telegram не привязан: предупреждение и ссылка привязки; бот привязал чат — `onLinked`. */
function TelegramLinkPanel({
  previous,
  onLinked,
}: {
  previous: { name: string | null } | null;
  onLinked: (telegram: TelegramInfo) => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const link = useTelegramLink();
  const linked = link.status === 'linked' ? link.me.telegram : null;
  useEffect(() => {
    if (linked) onLinked(linked);
  }, [linked, onLinked]);
  return (
    <>
      <Note tone="warn">{t('profile.tg_missing')}</Note>
      {link.status === 'ready' ? <TelegramLinkRow url={link.url} previous={previous} /> : null}
      {link.status === 'failed' ? <Note>{errorText(link.error)}</Note> : null}
    </>
  );
}

/** «Знакомые элементы в показах» и «Показывать всё заново» (задача 2.31; прототип profileDlg `#pf-known`). */
function KnownRow() {
  const t = useT();
  const kb = useKb();
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
      <span className="min-w-[200px] flex-1">
        <b>{t('kb.known.title')}</b>
        <span className="block text-[12px] leading-[1.4] text-muted">
          {t('kb.known.hint_profile')}
        </span>
      </span>
      <button
        type="button"
        data-known-reset=""
        className={buttonClass('default', 'sm')}
        onClick={kb.resetKnown}
      >
        <Icon name="refresh" size="sm" />
        {t('kb.known.reset')}
      </button>
    </div>
  );
}

/** Тема (прототип: «Светлая» / «Тёмная»): применяется сразу и запоминается на этом устройстве. */
function ThemeField() {
  const t = useT();
  const [theme, choose] = useState<Theme>(currentTheme);
  return (
    <Field id="pf-theme" label={t('profile.theme')}>
      {(control) => (
        <select
          {...control}
          className={`${inputClass()} cursor-pointer`}
          value={theme}
          onChange={(e) => {
            const next = e.target.value === 'dark' ? 'dark' : 'light';
            // Волна идёт со стороны кнопки темы верхней панели (прототип v88).
            setTheme(next, document.querySelector('[data-theme-toggle]'));
            choose(next);
          }}
        >
          <option value="light">{t('profile.theme_light')}</option>
          <option value="dark">{t('profile.theme_dark')}</option>
        </select>
      )}
    </Field>
  );
}

function PasswordBox({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const t = useT();
  const eye = usePasswordEye();
  const toast = useToast();
  const errorText = useErrorText();
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<ChangePasswordForm>({
    resolver: zodResolver(ChangePasswordForm),
    defaultValues: { currentPassword: '', newPassword: '', repeat: '' },
  });
  useEffect(() => onDirty(isDirty), [isDirty, onDirty]);
  // Поля регистрируются по порядку на экране: при ошибках фокус встаёт на первое неверное.
  const currentField = register('currentPassword');
  const passwordFields = { newPassword: register('newPassword'), repeat: register('repeat') };

  const submit = handleSubmit(async ({ currentPassword, newPassword }) => {
    const res = await callApi(() =>
      api.api.auth.password.$post({ json: { currentPassword, newPassword } }),
    );
    if (res.ok) {
      toast(t('profile.password_changed'), { icon: 'key' });
      return reset();
    }
    setError(
      res.error.code === 'current_password_invalid' || res.status === 429
        ? 'currentPassword'
        : 'newPassword',
      { type: 'server', message: errorText(res.error) },
      { shouldFocus: true },
    );
  });

  return (
    <Box title={t('profile.password')}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-2.5">
        <FormGrid>
          <Field
            id="pf-p0"
            label={t('profile.current_password')}
            error={fieldError(t, errors.currentPassword)}
          >
            {(control) => (
              <PasswordInput
                {...control}
                {...currentField}
                labels={eye}
                autoComplete="current-password"
              />
            )}
          </Field>
          <div />
          <NewPasswordFields
            idPrefix="pf"
            fields={passwordFields}
            errors={errors}
            repeatLabel={t('profile.repeat')}
          />
        </FormGrid>
        <div className="flex">
          <button type="submit" className={buttonClass('default', 'sm')} disabled={isSubmitting}>
            {t('auth.change')}
          </button>
        </div>
      </form>
    </Box>
  );
}
