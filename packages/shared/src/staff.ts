import {
  DISPLAY_NAME_MAX_LENGTH,
  displayName,
  displayNameProblem,
  FULL_NAME_MAX_LENGTH,
  isFullName,
  isValidLogin,
  LOGIN_MAX_LENGTH,
  normalizeLogin,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SUBSTITUTION_STATUSES,
  type UiTextKey,
} from '@buhuchet/domain';
import { z } from 'zod';
import { RecordAudit, RecordVersion, Tyiyn, Uuid } from './common';
import { KbLevelBadge } from './kb';
import { listPageSchema } from './list';
import { TelegramInfo } from './telegram';

/** Телефон в виде «+996555100200»: код страны и цифры; маску страны проверяет сервер. */
export const Phone = z.string().trim().max(20);

/**
 * Справочник платформы «Коды телефонов» для поля ввода телефона (прототип ui/popups.js, phoneInput):
 * страна, флаг, код и маска номера («XXX XXX XXX»); выключенный код не предлагается для нового номера.
 */
export const PhoneCodes = z.object({
  items: z.array(
    z.object({
      cc: z.string(),
      flag: z.string(),
      name: z.string(),
      code: z.string(),
      mask: z.string(),
      active: z.boolean(),
    }),
  ),
});
export type PhoneCodes = z.infer<typeof PhoneCodes>;

/**
 * Сотрудник в списке и в карточке (прототип modules/staff.js, renderStaff и empCard). Число
 * контрагентов и отчётов и счёт добавят их модули.
 */
export const Employee = z.object({
  id: Uuid,
  fullName: z.string(),
  /** «Алишер Т.» — как показывать в списках. */
  shortName: z.string(),
  login: z.string(),
  phone: z.string().nullable(),
  /** Телефон для показа по маске справочника «Коды телефонов»: «+996 555 100 200». */
  phoneText: z.string().nullable(),
  role: z.object({ id: Uuid, name: z.string(), isOwner: z.boolean() }),
  /** Нет — заблокирован: не входит, сеансы закрыты. */
  active: z.boolean(),
  /**
   * Может ли тот, кто смотрит, сменить роль, заблокировать и разблокировать сотрудника, а владелец —
   * и сбросить пароль (`staffManageable`; ТЗ, решение заказчика 27.10.2026: недоступные кнопки
   * скрыты; пароль — только владелец, решение 30.10.2026). Без права «Сотрудники и роли» — нет.
   */
  manageable: z.boolean(),
  /** Привязанный Telegram; null — не привязан. */
  telegram: TelegramInfo.nullable(),
  /** null — ещё не входил. */
  lastLoginAt: z.iso.datetime().nullable(),
  audit: RecordAudit,
  version: RecordVersion,
  /**
   * Строка под именем в списке (версия 223, П4): в отпуске, замещает других или предлагает заместителя;
   * в карточке — нет.
   */
  standIn: z
    .union([
      z.object({ kind: z.literal('away'), to: z.iso.date(), name: z.string() }),
      z.object({ kind: z.literal('acting'), names: z.array(z.string()) }),
      z.object({ kind: z.literal('proposed') }),
    ])
    .optional(),
  /** Уровень знаний — в списке и только с правом «Видеть уровни сотрудников»; иначе null. */
  kb: KbLevelBadge.nullable(),
  /**
   * «Баланс счёта» (задача 2.22) — в списке и только тому, кто видит вкладку «Счёт»: деньги
   * контрагентов его области на счёте сотрудника; иначе нет.
   */
  balance: Tyiyn.nullable().optional(),
  /**
   * Нагрузка в списке (аудит 06.12, Н-97; прототип `empStats`): закреплённых контрагентов (кроме
   * архивных), просроченных и несданных отчётов, где сотрудник ответственный; в карточке — нет.
   */
  stats: z
    .object({
      cps: z.number().int().nonnegative(),
      overdue: z.number().int().nonnegative(),
      open: z.number().int().nonnegative(),
      /** Доработки 20.12.2026, П5: открытых задач, где он исполнитель; отчётов, отмеченных «Сдан» в этом месяце. */
      tasks: z.number().int().nonnegative(),
      done: z.number().int().nonnegative(),
    })
    .optional(),
  /**
   * Фото профиля (доработки 20.12.2026, П6): метка версии для адреса картинки — меняется с новым фото;
   * null — фото нет (кружок с инициалами).
   */
  photo: z.string().nullable(),
});
export type Employee = z.infer<typeof Employee>;

/**
 * Страница списка сотрудников (ТЗ «Сотрудники», список на общем компоненте): сортировка, страницы и
 * фильтры — на сервере.
 */
export const EmployeeList = listPageSchema(Employee);
export type EmployeeList = z.infer<typeof EmployeeList>;

/**
 * Счётчики вкладок модуля «Сотрудники» (прототип staffTabs): `list` — активных сотрудников, `roles` —
 * ролей организации (null — нет права «Сотрудники и роли», вкладки «Роли» нет).
 */
export const StaffTabCounts = z.object({
  list: z.number().int().nonnegative(),
  roles: z.number().int().nonnegative().nullable(),
});
export type StaffTabCounts = z.infer<typeof StaffTabCounts>;

/**
 * «Отображаемое имя» в запросе (решение заказчика 06.11.2026): как ввели в поле; сервер убирает лишние
 * пробелы, пустое заменяет автоматическим по ФИО и проверяет 2–40 знаков и повтор среди активных.
 */
const DisplayNameInput = z.string().max(DISPLAY_NAME_MAX_LENGTH * 4);

/**
 * Новый сотрудник (прототип modules/staff.js, empAddDlg): вход по логину и паролю, без почты.
 * Временный пароль задаёт владелец или, если поле пустое, сервер; при входе его нужно сменить.
 */
export const CreateEmployeeRequest = z.object({
  fullName: z.string().trim().min(1).max(FULL_NAME_MAX_LENGTH),
  /** Не передано или пусто — автоматическое: имя и первая буква фамилии. */
  shortName: DisplayNameInput.optional(),
  login: z.string().trim().min(1).max(LOGIN_MAX_LENGTH),
  // ОТКЛОНЕНИЕ: docs/deviations.md#17 — не короче 8 символов (в прототипе 6).
  temporaryPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH).optional(),
  phone: Phone.nullable().optional(),
  roleId: Uuid,
});
export type CreateEmployeeRequest = z.infer<typeof CreateEmployeeRequest>;

/** Сотрудник создан: временный пароль показывается один раз, его передают сотруднику лично. */
export const CreatedEmployee = z.object({ employee: Employee, temporaryPassword: z.string() });
export type CreatedEmployee = z.infer<typeof CreatedEmployee>;

/**
 * Правка сотрудника: ФИО, отображаемое имя, телефон, роль («Сменить роль»). Не переданное поле не
 * меняется; отображаемое имя, не заданное вручную, при новом ФИО меняется вместе с ним.
 */
export const UpdateEmployeeRequest = z.object({
  version: RecordVersion,
  fullName: z.string().trim().min(1).max(FULL_NAME_MAX_LENGTH).optional(),
  /** Пусто — автоматическое по ФИО. */
  shortName: DisplayNameInput.optional(),
  phone: Phone.nullable().optional(),
  roleId: Uuid.optional(),
});
export type UpdateEmployeeRequest = z.infer<typeof UpdateEmployeeRequest>;

/** «Мой профиль» → «Отображаемое имя» (сам сотрудник): пусто — автоматическое по ФИО. */
export const DisplayNameRequest = z.object({ shortName: DisplayNameInput });
export type DisplayNameRequest = z.infer<typeof DisplayNameRequest>;

/** Отображаемое имя сохранено. */
export const DisplayNameSaved = z.object({ shortName: z.string() });
export type DisplayNameSaved = z.infer<typeof DisplayNameSaved>;

/**
 * Фото профиля сохранено или убрано (доработки 20.12.2026, П6): метка версии фото (как `Employee.photo`,
 * null — фото нет, инициалы) и новая версия сотрудника.
 */
export const PhotoSaved = z.object({ photo: z.string().nullable(), version: RecordVersion });
export type PhotoSaved = z.infer<typeof PhotoSaved>;

/** «Фото профиля есть у N из M сотрудников» и кому придёт «Дополните профиль» (владелец не в списке). */
export const PhotoAskInfo = z.object({
  active: z.number().int().nonnegative(),
  withPhoto: z.number().int().nonnegative(),
  missing: z.array(z.object({ id: Uuid, shortName: z.string() })),
});
export type PhotoAskInfo = z.infer<typeof PhotoAskInfo>;

/** Скольким сотрудникам строка пришла сейчас: 0 — сегодня уже просили. */
export const PhotoAskSent = z.object({ sent: z.number().int().nonnegative() });
export type PhotoAskSent = z.infer<typeof PhotoAskSent>;

/** Заблокировать или разблокировать: версия, которую видел пользователь. */
export const EmployeeVersionRequest = z.object({ version: RecordVersion });
export type EmployeeVersionRequest = z.infer<typeof EmployeeVersionRequest>;

const HeldCount = z.number().int().nonnegative();

/** «Передать дела» (версия 223, П3): что числится за сотрудником и кому можно передать. */
export const HandoverPreview = z.object({
  /** Его контрагенты, в том числе архивные. */
  contractors: z.array(z.object({ id: Uuid, name: z.string(), archived: z.boolean() })),
  /** Вместе с контрагентами: незавершённые отчёты, открытые задачи; деньги — только с правом на финансы. */
  with: z.object({ reports: HeldCount, tasks: HeldCount, money: Tyiyn.nullable() }),
  /** Отчёты чужих контрагентов и назначения на будущее по ним. */
  reports: HeldCount,
  assignments: HeldCount,
  tasks: HeldCount,
  series: HeldCount,
  projects: HeldCount,
  /** Действующие сотрудники, кроме него. */
  to: z.array(z.object({ id: Uuid, shortName: z.string() })),
});
export type HandoverPreview = z.infer<typeof HandoverPreview>;

/** Кому что; у строки, которой у сотрудника нет, — null. `block` — «Передать и заблокировать». */
export const HandoverRequest = z.object({
  version: RecordVersion,
  block: z.boolean(),
  contractors: z.array(z.object({ id: Uuid, to: Uuid })).max(5000),
  reports: Uuid.nullable(),
  tasks: Uuid.nullable(),
  projects: Uuid.nullable(),
});
export type HandoverRequest = z.infer<typeof HandoverRequest>;

export const HandoverDone = z.object({
  to: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      contractors: HeldCount,
      reports: HeldCount,
      tasks: HeldCount,
      projects: HeldCount,
    }),
  ),
});
export type HandoverDone = z.infer<typeof HandoverDone>;

const message = (key: UiTextKey) => ({ message: key });

const employeeFields = z.object({
  fullName: z
    .string()
    .trim()
    .max(FULL_NAME_MAX_LENGTH, message('form.too_long'))
    .refine(isFullName, message('staff.err.full_name')),
  // Пустое — автоматическое по ФИО, его длину проверяет сервер; введённое — 2–40 знаков (прототип v74 shortErr).
  shortName: z
    .string()
    .max(DISPLAY_NAME_MAX_LENGTH * 4, message('form.too_long'))
    .refine(
      (v) => !v.trim() || !displayNameProblem(displayName(v, '')),
      message('staff.err.display_name'),
    ),
  login: z
    .string()
    .max(LOGIN_MAX_LENGTH, message('form.too_long'))
    .transform(normalizeLogin)
    .refine(isValidLogin, message('staff.err.login')),
  temporaryPassword: z
    .string()
    .min(PASSWORD_MIN_LENGTH, message('staff.err.password'))
    .max(PASSWORD_MAX_LENGTH, message('form.too_long')),
  roleId: z.string().min(1, message('staff.err.role')),
});

/**
 * Форма «Новый сотрудник» (прототип modules/staff.js, empAddDlg; React Hook Form): ФИО — фамилия и
 * имя, отображаемое имя (прототип v74: заполняется по ФИО, пустое — автоматическое), логин — латиница,
 * цифры, точка, дефис, от 3 символов (в нижнем регистре), временный пароль — не короче
 * `PASSWORD_MIN_LENGTH` (docs/deviations.md, п. 17), роль. Телефон проверяет поле ввода по маске
 * страны. Сообщения — ключи словаря.
 */
export const NewEmployeeForm = employeeFields;
export type NewEmployeeFormInput = z.input<typeof NewEmployeeForm>;
export type NewEmployeeForm = z.output<typeof NewEmployeeForm>;

/**
 * Форма «Изменить сотрудника» (docs/deviations.md, п. 16; прототип v74): ФИО и отображаемое имя — как у
 * нового; телефон проверяет поле ввода.
 */
export const EditEmployeeForm = employeeFields.pick({ fullName: true, shortName: true });
export type EditEmployeeFormInput = z.input<typeof EditEmployeeForm>;
export type EditEmployeeForm = z.output<typeof EditEmployeeForm>;

/** Форма «Отображаемое имя» в «Мой профиль» (прототип v74 shortDlg): как в карточке сотрудника. */
export const DisplayNameForm = employeeFields.pick({ shortName: true });
export type DisplayNameFormInput = z.input<typeof DisplayNameForm>;
export type DisplayNameForm = z.output<typeof DisplayNameForm>;

/** Замещение на время отпуска (версия 223, П4): кто кого и по какой день включительно. */
export const Substitution = z.object({
  id: Uuid,
  absent: z.object({ id: Uuid, shortName: z.string() }),
  substitute: z.object({ id: Uuid, shortName: z.string() }),
  from: z.iso.date(),
  to: z.iso.date(),
  status: z.enum(SUBSTITUTION_STATUSES),
  note: z.string(),
  /** Почему закончено или отклонено. */
  endReason: z.string(),
  version: RecordVersion,
});
export type Substitution = z.infer<typeof Substitution>;

/** Блок «Замещение»: все замещения сотрудника и кого можно выбрать заместителем. */
export const Substitutions = z.object({
  rows: z.array(Substitution),
  candidates: z.array(z.object({ id: Uuid, shortName: z.string() })),
});
export type Substitutions = z.infer<typeof Substitutions>;

const SubstitutionNote = z.string().trim().max(200).default('');

/** Назначить заместителя; `propose` — предложение самого сотрудника из «Мой профиль». */
export const CreateSubstitutionRequest = z.object({
  substituteId: Uuid,
  from: z.iso.date(),
  to: z.iso.date(),
  note: SubstitutionNote,
  propose: z.boolean().default(false),
});
export type CreateSubstitutionRequest = z.input<typeof CreateSubstitutionRequest>;

export const ChangeSubstitutionRequest = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  note: SubstitutionNote,
  version: RecordVersion,
});
export type ChangeSubstitutionRequest = z.input<typeof ChangeSubstitutionRequest>;

export const SubstitutionVersionRequest = z.object({ version: RecordVersion });
export const DeclineSubstitutionRequest = z.object({
  version: RecordVersion,
  reason: z.string().trim().min(1).max(200),
});
