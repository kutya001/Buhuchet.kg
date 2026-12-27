import {
  LOGIN_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PERMISSION_IDS,
  RESET_CODE_LENGTH,
  SCOPE_GROUPS,
  SCOPES,
  SUBSCRIPTION_STATUSES,
  type PermissionId,
  type ScopeGroupId,
  type UiTextKey,
} from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, Uuid } from './common';
import { FeatureSchema, MenuModuleIdSchema } from './org';
import { TelegramInfo } from './telegram';

/** Вход по логину и паролю (без почты). Логин сравнивается без учёта регистра. */
export const LoginRequest = z.object({
  login: z.string().trim().min(1).max(LOGIN_MAX_LENGTH),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

/**
 * Вход администратора платформы, шаг 2 (docs/deviations.md п. О-13): пароль верный, бот прислал код
 * в Telegram (ответ 202). `challenge` — токен шага входа: с ним и кодом — `POST /auth/login/code`.
 */
export const AdminCodeRequiredResponse = z.object({
  secondFactor: z.literal('telegram'),
  challenge: z.string(),
  expiresAt: z.iso.datetime(),
});
export type AdminCodeRequiredResponse = z.infer<typeof AdminCodeRequiredResponse>;

/** Код из Telegram при входе администратора платформы. */
export const AdminCodeRequest = z.object({
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{${RESET_CODE_LENGTH}}$`)),
});
export type AdminCodeRequest = z.infer<typeof AdminCodeRequest>;

/** Смена своего пароля: текущий и новый (не короче 8 символов). Повтор нового сверяет форма. */
export const ChangePasswordRequest = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

export const PermissionIdSchema = z.enum(PERMISSION_IDS as [PermissionId, ...PermissionId[]]);
export const ScopeGroupIdSchema = z.enum(SCOPE_GROUPS as [ScopeGroupId, ...ScopeGroupId[]]);

/**
 * Кто вошёл (ответ входа и GET /api/auth/me). У администратора платформы нет сотрудника, организации
 * и прав в организации. permissions — действующие права, scopes — область каждой группы, features —
 * функции учётной политики, modules — модули меню: сотрудника — по функциям и правам, администратора
 * платформы — модули Админки.
 */
export const MeResponse = z.object({
  user: z.object({
    id: Uuid,
    login: z.string(),
    isPlatformAdmin: z.boolean(),
    /** Вошёл с временным паролем: пока не сменит, остальные методы отвечают 403. */
    mustChangePassword: z.boolean(),
  }),
  employee: z
    .object({
      id: Uuid,
      fullName: z.string(),
      shortName: z.string(),
      /** Телефон для показа в «Мой профиль»: «+996 555 100 200»; null — не указан. */
      phone: z.string().nullable(),
      roleId: Uuid,
      roleName: z.string(),
      isOwner: z.boolean(),
      /** Метка версии фото профиля (доработки 20.12.2026, П6): null — фото нет, инициалы. */
      photo: z.string().nullable(),
      /**
       * Кого сотрудник замещает сегодня и по какой день (версия 223, П4): метки «замещаю …», плашка
       * «Замещаю», «Только моё» в календаре. Нет — никого.
       */
      actingFor: z.array(z.object({ id: Uuid, name: z.string(), to: z.iso.date() })).optional(),
    })
    .nullable(),
  /** Организация пользователя; ИНН — под названием в левой панели (у созданных без ИНН — null). */
  organization: z
    .object({ id: Uuid, name: z.string(), slug: z.string(), inn: z.string().nullable() })
    .nullable(),
  /** Привязанный Telegram; null — не привязан (напоминания не приходят, «Забыли пароль?» не работает). */
  telegram: TelegramInfo.nullable(),
  /**
   * Telegram не привязан, а прежний (отвязанный) есть — другой чат бот привяжет только по коду, который
   * пришлёт туда (прототип v77, docs/deviations.md п. О-20). `name` — «@имя»; null — имя неизвестно.
   */
  telegramPrevious: z.object({ name: z.string().nullable() }).nullable().optional(),
  permissions: z.array(PermissionIdSchema),
  scopes: z.partialRecord(ScopeGroupIdSchema, z.enum(SCOPES)),
  features: z.partialRecord(FeatureSchema, z.boolean()),
  /** «Сдача отчётов требует подтверждения» (учётная политика): есть ли вкладка «Ожидают подтверждения». */
  reportConfirm: z.boolean(),
  /** «Сдача отчёта только после оплаты» действует (при «Учёте оплаты налогов», задача 2.19). */
  payFirst: z.boolean(),
  /**
   * «Статус «В работе» у отчётов» и «Частичная оплата налога» учётной политики (доработки 05.12.2026,
   * П3): шкалы сдачи и оплаты из трёх шагов.
   */
  inWork: z.boolean(),
  partPay: z.boolean(),
  modules: z.array(MenuModuleIdSchema),
  /**
   * Подписка организации (доработки 20.11.2026, блок 4, пункты 3–6): статус, «Оплачено до» и закрыт
   * ли доступ по подписке — для полосы «Продлите подписку» и экрана «Доступ закрыт»; у администратора
   * платформы — null.
   */
  subscription: z
    .object({
      status: z.enum(SUBSCRIPTION_STATUSES),
      paidUntil: IsoDate.nullable(),
      closed: z.boolean(),
    })
    .nullable()
    .optional(),
  /**
   * Доступ организации закрыт по подписке (доработки 20.11.2026, блок 4, пункты 4–5): так входит только
   * владелец, ему открыта лишь «Моя организация» → «Подписка» (прототип subLockMods). Нет — открыт.
   */
  subClosed: z.boolean().optional(),
});
export type MeResponse = z.infer<typeof MeResponse>;

/** «Забыли пароль?», шаг 1: логин — бот пришлёт код в привязанный Telegram. */
export const PasswordResetRequest = z.object({
  login: z.string().trim().min(1).max(LOGIN_MAX_LENGTH),
});
export type PasswordResetRequest = z.infer<typeof PasswordResetRequest>;

/**
 * «Забыли пароль?», шаг 1: один ответ для любого логина — пришлёт ли бот код, не сообщается
 * (docs/deviations.md, п. 4, решение Б).
 */
export const PasswordResetRequestedResponse = z.object({ message: z.string() });
export type PasswordResetRequestedResponse = z.infer<typeof PasswordResetRequestedResponse>;

/** «Забыли пароль?», шаг 2: код из Telegram и новый пароль. Повтор нового пароля сверяет форма. */
export const PasswordResetConfirmRequest = z.object({
  login: z.string().trim().min(1).max(LOGIN_MAX_LENGTH),
  code: z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{${RESET_CODE_LENGTH}}$`)),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});
export type PasswordResetConfirmRequest = z.infer<typeof PasswordResetConfirmRequest>;

/** Пароль сброшен владельцем или администратором: временный пароль показывается один раз. */
export const TemporaryPasswordResponse = z.object({
  temporaryPassword: z.string(),
  /** Бот сообщил о смене пароля в привязанный Telegram. */
  telegramNotified: z.boolean(),
});
export type TemporaryPasswordResponse = z.infer<typeof TemporaryPasswordResponse>;

/**
 * «Сбросить пароль» в Админке → «Учётные записи» (прототип admin/accounts-orgs.js, accResetPass): ещё и
 * сообщение владельцам организации о сброшенном пароле сотрудника — кому из них бот его прислал и
 * текст; null — никому (сброшен пароль владельца, у владельцев нет Telegram или бот не подключён).
 */
export const AdminTemporaryPasswordResponse = TemporaryPasswordResponse.extend({
  ownersNotice: z
    .object({
      /** Telegram владельцев: «@имя» или имя в Telegram. */
      to: z.array(z.string()).min(1),
      text: z.string(),
    })
    .nullable(),
});
export type AdminTemporaryPasswordResponse = z.infer<typeof AdminTemporaryPasswordResponse>;

/** Ответ без данных: выход, смена пароля. */
export const OkResponse = z.object({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof OkResponse>;

/*
 * Формы входа, «Забыли пароль?» и смены пароля (React Hook Form): те же пределы, что у методов выше,
 * и повтор нового пароля. Сообщение ошибки — ключ словаря: экран показывает текст из «Локализации»
 * с подстановками `{min}` (PASSWORD_MIN_LENGTH) и `{code}` (RESET_CODE_LENGTH).
 */
const message = (key: UiTextKey) => ({ message: key });

const loginField = z
  .string()
  .trim()
  .min(1, message('auth.err.login'))
  .max(LOGIN_MAX_LENGTH, message('form.too_long'));

const newPasswordFields = {
  newPassword: z
    .string()
    .min(PASSWORD_MIN_LENGTH, message('auth.err.short'))
    .max(PASSWORD_MAX_LENGTH, message('form.too_long')),
  repeat: z.string(),
};

const samePasswords = (v: { newPassword: string; repeat: string }) => v.newPassword === v.repeat;
const mismatch = { path: ['repeat'], ...message('auth.err.mismatch') };

/** Страница входа: логин и пароль. */
export const LoginForm = z.object({
  login: loginField,
  password: z
    .string()
    .min(1, message('auth.err.password'))
    .max(PASSWORD_MAX_LENGTH, message('form.too_long')),
});
export type LoginForm = z.infer<typeof LoginForm>;

/** «Забыли пароль?», шаг 1: логин. */
export const PasswordResetLoginForm = z.object({ login: loginField });
export type PasswordResetLoginForm = z.infer<typeof PasswordResetLoginForm>;

/** Вход администратора платформы: код из Telegram. */
export const AdminCodeForm = z.object({
  code: z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{${RESET_CODE_LENGTH}}$`), message('auth.err.code')),
});
export type AdminCodeForm = z.infer<typeof AdminCodeForm>;

/** «Забыли пароль?», шаг 2: код из Telegram, новый пароль и его повтор. */
export const PasswordResetCodeForm = z
  .object({
    code: z
      .string()
      .trim()
      .regex(new RegExp(`^\\d{${RESET_CODE_LENGTH}}$`), message('auth.err.code')),
    ...newPasswordFields,
  })
  .refine(samePasswords, mismatch);
export type PasswordResetCodeForm = z.infer<typeof PasswordResetCodeForm>;

/**
 * Смена пароля: в «Мой профиль» и обязательная смена временного пароля. Новый пароль не совпадает с
 * текущим (решение заказчика 27.10.2026, docs/deviations.md п. 41).
 */
export const ChangePasswordForm = z
  .object({
    currentPassword: z
      .string()
      .min(1, message('auth.err.current'))
      .max(PASSWORD_MAX_LENGTH, message('form.too_long')),
    ...newPasswordFields,
  })
  .refine(samePasswords, mismatch)
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    ...message('auth.err.same'),
  });
export type ChangePasswordForm = z.infer<typeof ChangePasswordForm>;

/**
 * Страница «Задать пароль» по ссылке из Telegram (доработки 14.11.2026, блок 1, пункт 3; прототип v113
 * setPassPage): новый пароль и повтор — по тем же правилам, что при смене временного.
 */
export const PasswordSetupForm = z.object(newPasswordFields).refine(samePasswords, mismatch);
export type PasswordSetupForm = z.infer<typeof PasswordSetupForm>;
