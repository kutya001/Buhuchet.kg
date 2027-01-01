import { FEATURES, type Feature } from '../roles/permissions';

/** Учётная политика организации (ТЗ «Моя организация» → «Учётная политика»; таблица org_settings). */
export interface OrgPolicy {
  features: Record<Feature, boolean>;
  /** Напоминать за N дней до срока; в день срока — всегда. */
  remindDays: number[];
  overdueRepeat: boolean;
  /** «Действия из Telegram»: кнопки под сообщениями бота, которые меняют данные (только владелец). */
  telegramActions: boolean;
  /** «Отправлять «К оплате» контрагентам» в Telegram — само, за 5 дней до срока оплаты (задача К4). */
  cpTgPay: boolean;
  /** «Напоминать контрагентам о долге» (доработки 13.11.2026, К5): раз в неделю, в понедельник в 10:00. */
  cpTgDebt: boolean;
  /**
   * «Контрагент может отправлять файлы» (доработки 14.11.2026, блок 2; прототип v112 `ORG.cpUpload`): кнопка
   * «Отправить файл» страницы и приём файлов в Telegram; у контрагента выключается в его карточке.
   */
  cpFilesUpload: boolean;
  /** Время сводки, ЧЧ:ММ по часовому поясу организации. */
  digestTime: string;
  timezone: string;
  /** Через сколько дней напоминать о неподтверждённой сдаче. */
  confirmWaitDays: number;
  taskConfirm: boolean;
  reportConfirm: boolean;
  /** «Сдан» только после оплаты (действует при включённом «Учёте оплаты налогов»). */
  payBeforeSubmit: boolean;
  /**
   * «Статус «В работе» у отчётов» (доработки 05.12.2026, П3; прототип v195 `ORG.workSt`): выключен —
   * шкала сдачи «К сдаче» → «Сдан», «Взять в работу» нет.
   */
  inWorkStatus: boolean;
  /**
   * «Частичная оплата налога» (доработки 05.12.2026, П3; прототип v195 `ORG.partPay`): выключена —
   * оплата меньше остатка не сохраняется, шкала оплаты «Не оплачено» → «Оплачено».
   */
  partialPay: boolean;
  /** Разделы страницы контрагента по ссылке для всех контрагентов (при включённой `cppage`). */
  pageSections: PageSection[];
}

/** Функции, включённые у новой организации; остальные включаются в учётной политике. */
const ENABLED_FOR_NEW_ORG: readonly Feature[] = ['tasks', 'calendar', 'telegram', 'files'];

/** Учётная политика новой организации — как TemDB.json прототипа. */
export function defaultOrgPolicy(): OrgPolicy {
  return {
    features: Object.fromEntries(
      FEATURES.map((f) => [f, ENABLED_FOR_NEW_ORG.includes(f)]),
    ) as Record<Feature, boolean>,
    remindDays: [7, 3],
    overdueRepeat: true,
    telegramActions: true,
    cpTgPay: false,
    cpTgDebt: false,
    cpFilesUpload: true,
    digestTime: '09:00',
    timezone: 'Asia/Bishkek',
    confirmWaitDays: 3,
    taskConfirm: true,
    reportConfirm: true,
    payBeforeSubmit: true,
    inWorkStatus: false,
    partialPay: false,
    pageSections: [...PAGE_SECTIONS],
  };
}

/** Названия функций в учётной политике (прототип core/org.js, FEATURES). */
export const FEATURE_TITLES: Record<Feature, string> = {
  tasks: 'Задачи',
  calendar: 'Календарь отчётов',
  fee: 'Плата за обслуживание',
  taxpay: 'Учёт оплаты налогов',
  accounts: 'Виртуальные счета и бонусы',
  telegram: 'Напоминания в Telegram',
  files: 'Файлы в карточках',
  finops: 'Финансовые операции по контрагентам',
  projects: 'Проекты контрагентов',
  indicators: 'Показатели контрагентов',
  cppage: 'Страница контрагента по ссылке',
  site: 'Сайт организации',
  mgmt: 'Управленческий учёт',
};

/** Функции, которые работают только вместе с другими (прототип core/org.js, FEATURES[3]). */
export const FEATURE_REQUIRES: Readonly<Partial<Record<Feature, readonly Feature[]>>> = {
  accounts: ['taxpay'],
};

/** Почему нельзя так включить и выключить функции. */
export interface FeatureChangeProblem {
  /** feature_required_by — выключают функцию, которая нужна включённой; feature_requires — наоборот. */
  code: 'feature_required_by' | 'feature_requires';
  /** Функция, которую нужно сначала выключить или включить. */
  feature: Feature;
  message: string;
}

/**
 * Можно ли перейти от одного набора функций к другому (ТЗ: «Если функция нужна другой, включённой
 * функции, система не даёт её отключить и объясняет почему»). Тексты — как во всплывающих сообщениях
 * прототипа (modules/org.js, renderOrg → policy). Проверяется итоговый набор, поэтому опросник может
 * включить функцию и то, что ей нужно, одним сохранением.
 */
export function featureChangeProblem(
  before: Readonly<Record<Feature, boolean>>,
  after: Readonly<Record<Feature, boolean>>,
): FeatureChangeProblem | null {
  for (const feature of FEATURES) {
    if (!after[feature]) continue;
    for (const needed of FEATURE_REQUIRES[feature] ?? []) {
      if (after[needed]) continue;
      if (before[feature] && before[needed]) {
        return {
          code: 'feature_required_by',
          feature,
          message: `Сначала отключите «${FEATURE_TITLES[feature]}» — она работает только вместе с этой функцией`,
        };
      }
      return {
        code: 'feature_requires',
        feature: needed,
        message: `Сначала включите «${FEATURE_TITLES[needed]}»`,
      };
    }
  }
  return null;
}

/** Напоминания о сроках по умолчанию: за сколько дней, от 1 до 60 (прототип: поле «+ день»). */
export const REMIND_DAY_MAX = 60;
export const REMIND_DAYS_MESSAGE = `От 1 до ${REMIND_DAY_MAX} дней`;

/** Набор дней напоминаний: целые от 1 до 60. В день срока напоминание приходит всегда, его здесь нет. */
export function isValidRemindDays(days: readonly number[]): boolean {
  return days.every((d) => Number.isInteger(d) && d >= 1 && d <= REMIND_DAY_MAX);
}

/** Набор дней как в прототипе: без повторов, от большего к меньшему («за 7, 3 дн.»). */
export function normalizeRemindDays(days: readonly number[]): number[] {
  return [...new Set(days)].sort((a, b) => b - a);
}

/** Напомнить о неподтверждённой сдаче через N дней: от 1 до 30 (прототип: поле «pol-wd»). */
export const CONFIRM_WAIT_DAYS_MAX = 30;
export const CONFIRM_WAIT_DAYS_MESSAGE = `От 1 до ${CONFIRM_WAIT_DAYS_MAX} дней`;

export function isValidConfirmWaitDays(days: number): boolean {
  return Number.isInteger(days) && days >= 1 && days <= CONFIRM_WAIT_DAYS_MAX;
}

/** Часовые пояса на вкладке «Настройки» (прототип modules/org.js, st-tz). */
export const ORG_TIMEZONES = [
  { id: 'Asia/Bishkek', label: 'Asia/Bishkek (UTC+6)' },
  { id: 'Asia/Almaty', label: 'Asia/Almaty (UTC+5)' },
  { id: 'Asia/Tashkent', label: 'Asia/Tashkent (UTC+5)' },
  { id: 'Asia/Dushanbe', label: 'Asia/Dushanbe (UTC+5)' },
  { id: 'Europe/Moscow', label: 'Europe/Moscow (UTC+3)' },
] as const;
export type OrgTimezone = (typeof ORG_TIMEZONES)[number]['id'];
export const ORG_TIMEZONE_IDS = ORG_TIMEZONES.map((t) => t.id) as OrgTimezone[];

/** Время еженедельной сводки — ЧЧ:ММ. */
export function isDigestTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * Разделы страницы контрагента по ссылке (прототип modules/cp-page.js, PG_SECS); у раздела с
 * функцией он виден, только когда функция включена. «Файлы» — решение заказчика 06.11.2026 (прототип
 * v74); в продукте — только при «Файлах в карточках» (docs/deviations.md п. О-7).
 */
export const PAGE_SECTIONS = [
  'pay',
  'reports',
  'files',
  'money',
  'fee',
  'kpi',
  'contacts',
  // Telegram контрагента (прототип v92).
  'tg',
  // Дашборды по ссылке с закреплённым контрагентом (доработки 11.12.2026: дашборды в Витрине данных и
  // просмотр по ссылке, блок 7, пункт 6; прототип v207 `PG_SECS`): сначала включён; на странице — в правой
  // колонке после «Файлов», виден при включённых «Дашбордах по ссылке» и действующей ссылке.
  'dash',
  // «Сообщения» (доработки 20.12.2026, сайт П9; прототип v212 `PG_SECS`): «Написать бухгалтеру» и ответы;
  // сначала включён, от функции «Сайт организации» не зависит.
  'msg',
] as const;
export type PageSection = (typeof PAGE_SECTIONS)[number];

export const PAGE_SECTION_TITLES: Record<PageSection, string> = {
  pay: 'Куда переводить',
  reports: 'Отчёты',
  files: 'Файлы',
  money: 'Деньги на налоги',
  fee: 'Услуги бухгалтера',
  kpi: 'Цифры компании',
  contacts: 'Контакты',
  tg: 'Telegram',
  dash: 'Дашборды',
  msg: 'Сообщения',
};

// ОТКЛОНЕНИЕ: docs/deviations.md#О-7 — у «Файлов» прототипа функции нет.
export const PAGE_SECTION_FEATURE: Readonly<Partial<Record<PageSection, Feature>>> = {
  files: 'files',
  money: 'taxpay',
  fee: 'fee',
  kpi: 'indicators',
  // ОТКЛОНЕНИЕ: docs/deviations.md#К-2 — раздел «Telegram» есть только при «Напоминаниях в Telegram».
  tg: 'telegram',
};

/** Разделы в порядке страницы, без повторов (прототип: ORG.pageSec после переключения). */
export function normalizePageSections(sections: readonly PageSection[]): PageSection[] {
  return PAGE_SECTIONS.filter((s) => sections.includes(s));
}
