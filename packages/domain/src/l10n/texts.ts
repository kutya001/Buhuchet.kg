import type { UiTextParams } from './format';

// Для старых импортов из `l10n/texts` (тесты, модули домена): те же имена из `format.ts`.
export {
  DEFAULT_UI_LANGUAGE,
  formatText,
  UI_LANGUAGES,
  type UiLanguage,
  type UiTextParams,
} from './format';
import {
  ADMIN_ACCOUNT_CARD_TEXTS,
  ADMIN_ORG_CARD_TEXTS,
  ADMIN_TECHDOCS_TEXTS,
  ADMIN_ACCOUNTS_TEXTS,
  ADMIN_L10N_TEXTS,
  ADMIN_TEXTS,
} from './admin-texts';
import { ALERTS_TEXTS } from './alerts-texts';
import { AI_ADM_TEXTS } from './ai-adm-texts';
import { AI_ADM_TOOLS_TEXTS } from './ai-adm-tools-texts';
import { AI_LOG_TEXTS } from './ai-log-texts';
import { AI_CPS_TEXTS } from './ai-cps-texts';
import { AI_HELP_TEXTS } from './ai-help-texts';
import { AI_CHAT_TEXTS } from './ai-chat-texts';
import { AI_PROP_TEXTS } from './ai-prop-texts';
import { AI_MINE_TEXTS } from './ai-mine-texts';
import { AI_READ_TEXTS } from './ai-read-texts';
import { AI_REPORTS_TEXTS } from './ai-reports-texts';
import { AI_TEXTS } from './ai-texts';
import { AUTH_TEXTS } from './auth-texts';
import { CONTRACTOR_CARD_TEXTS } from './contractor-card-texts';
import { PLACES_TEXTS } from './places-texts';
import { CONTRACTOR_IMPORT_TEXTS } from './contractor-import-texts';
import { CONTRACTOR_REGDOCS_TEXTS } from './contractor-regdocs-texts';
import { CONTRACTOR_SERVICE_TEXTS } from './contractor-service-texts';
import { CONTRACTOR_PAGE_TEXTS } from './contractor-page-texts';
import { CONTRACTOR_PAGE_HELP_TEXTS } from './contractor-page-help-texts';
import { CONTRACTOR_INFO_TEXTS } from './contractor-info-texts';
import { CONTRACTOR_REREG_TEXTS } from './contractor-rereg-texts';
import { CONTRACTOR_LISTS_TEXTS } from './contractor-lists-texts';
import { CONTRACTORS_TEXTS } from './contractors-texts';
import { DATAMART_TEXTS } from './datamart-texts';
import { DICTS_TEXTS } from './dicts-texts';
import { REQUESTS_TEXTS } from './requests-texts';
import { FEE_TEXTS } from './fees-texts';
import { FINANCE_TEXTS } from './finance-texts';
import { FILES_TEXTS } from './files-texts';
import { GRID_TEXTS } from './grid-texts';
import { HOME_TEXTS } from './home-texts';
import { CALENDAR_TEXTS } from './calendar-texts';
import { PRODCAL_TEXTS } from './prodcal-texts';
import { ADMIN_FILES_TEXTS } from './admin-files-texts';
import { KB_ADMIN_TEXTS } from './kb-admin-texts';
import { KB_TEXTS } from './kb-texts';
import { KB_VIDEO_TEXTS } from './kb-video-texts';
import { IP_SELF_TEXTS } from './ip-self-texts';
import { KPI_TEXTS } from './kpi-texts';
import { LANDING_PRODUCT_TEXTS, LANDING_TEXTS } from './landing-texts';
import { LEADS_TEXTS } from './leads-texts';
import { MGMT_AI_TEXTS } from './mgmt-ai-texts';
import { MGMT_CLOSING_TEXTS } from './mgmt-closing-texts';
import { MGMT_MONEY_TEXTS } from './mgmt-money-texts';
import { MGMT_PAYROLL_TEXTS } from './mgmt-payroll-texts';
import { MGMT_REPORTS_TEXTS } from './mgmt-reports-texts';
import { FEATURE_HELP_TEXTS } from './feature-help-texts';
import { MGMT_SETUP_TEXTS } from './mgmt-setup-texts';
import { MONEY_TEXTS, TAX_MONEY_TEXTS } from './money-texts';
import { NEWS_TEXTS } from './news-texts';
import { ONBOARDING_TEXTS } from './onboarding-texts';
import { ORG_TEXTS } from './org-texts';
import { SITE_APPEAL_TEXTS } from './site-appeal-texts';
import { SITE_TEXTS } from './site-texts';
import { SUBSCRIPTION_TEXTS } from './subscription-texts';
import { PLATFORM_DICTS_TEXTS } from './platform-dicts-texts';
import { PROJECTS_TEXTS } from './projects-texts';
import { REPORT_MONTHS_TEXTS } from './report-months-texts';
import { REPORTS_TEXTS } from './reports-texts';
import { SHELL_TEXTS } from './shell-texts';
import { STAFF_BONUS_TEXTS } from './staff-bonus-texts';
import { STAFF_TEXTS } from './staff-texts';
import { STATUS_TEXTS } from './status-texts';
import { SUBSCRIPTIONS_TEXTS } from './subscriptions-texts';
import { TASKS_TEXTS } from './tasks-texts';
import { TELEGRAM_TEXTS } from './telegram-texts';
import { BELL_TEXTS } from './bell-texts';
import { BELL_PANEL_TEXTS } from './bell-panel-texts';
import { RUNS_TEXTS } from './runs-texts';
import { TECHDOCS_TEXTS } from './techdocs-texts';
import { TELEGRAM_ADMIN_TEXTS } from './telegram-admin-texts';

export interface UiTextDefault {
  /** Русский текст по умолчанию; `{имя}` — подстановка (`formatText`). */
  ru: string;
  /** Раздел в списке «Локализации» (как `sec` в refDB.json). */
  section: string;
}

/** Тексты служебных страниц: описание сайта, «здоровье». */
const SYSTEM_TEXTS = {
  'app.description': {
    ru: 'Учёт сдачи налоговых отчётов для бухгалтерских организаций',
    section: 'Система',
  },
  'health.title': { ru: 'Проверка работы системы', section: 'Система' },
  'health.state': { ru: 'Состояние', section: 'Система' },
  'health.checking': { ru: 'Проверяем…', section: 'Система' },
  'health.api_down': { ru: 'API не отвечает', section: 'Система' },
  'health.all_ok': { ru: 'Всё работает', section: 'Система' },
  'health.degraded': { ru: 'Есть неполадки', section: 'Система' },
  'health.check.database': { ru: 'База данных', section: 'Система' },
  'health.check.storage': { ru: 'Хранилище файлов', section: 'Система' },
  'health.check_ok': { ru: '{name}: доступна', section: 'Система' },
  'health.check_error': { ru: '{name}: недоступна', section: 'Система' },
  'health.version': { ru: 'Версия', section: 'Система' },
  'health.environment': { ru: 'Среда', section: 'Система' },
  'health.today': { ru: 'Сегодня (Бишкек)', section: 'Система' },
} as const satisfies Record<string, UiTextDefault>;

/**
 * Начальное наполнение словаря текстами экранов продукта — вместе с разделом `localization`
 * refDB.json (там — тексты, которые завёл прототип). Экраны берут текст не отсюда, а из словаря
 * (`useT` в apps/web): текст, поправленный в словаре, заменяет этот без изменения кода. Ключ,
 * который есть и в refDB.json, пишется с тем же текстом (это проверяет тест наполнения). Тексты
 * разложены по файлам экранов: служебные — здесь (оповещения о сбоях — `alerts-texts.ts`), оболочки — `shell-texts.ts`, входа и «Мой профиль» —
 * `auth-texts.ts`, лендинга для гостей и полосы демо-организации — `landing-texts.ts`, списков — `grid-texts.ts`, «Главной» — `home-texts.ts`, календаря и «Ждут моих действий» — `calendar-texts.ts`, сотрудников — `staff-texts.ts`, шкалы и истории статусов —
 * `status-texts.ts`, «Моей организации» — `org-texts.ts`, Админки — `admin-texts.ts` (вкладка «Заявки» — `leads-texts.ts`), «Справочников» и сроков
 * видов отчётов словами — `dicts-texts.ts`, контрагентов и сверки с ГКЭД — `contractors-texts.ts`, загрузки контрагентов из Excel —
 * `contractor-import-texts.ts`, создания контрагента из свидетельства и выписки — `contractor-regdocs-texts.ts`, страницы
 * контрагента по ссылке — `contractor-page-texts.ts`, задач —
 * `tasks-texts.ts`, реквизитов для переводов — `money-texts.ts`, платы за обслуживание — `fees-texts.ts`,
 * остатка контрагента и окна финансовой операции — `finance-texts.ts`,
 * показателей контрагентов и названий месяцев —
 * `kpi-texts.ts`, блока «Файлы» — `files-texts.ts`, «Базы знаний» — `kb-texts.ts`, «Новостей» — `news-texts.ts`,
 * уведомлений в Telegram и блока «Уведомления в Telegram» профиля — `telegram-texts.ts`,
 * Админки → «Справочники платформы» — `platform-dicts-texts.ts`, Админки → «База знаний (содержимое)» —
 * `kb-admin-texts.ts`, Админки → «Запуски» — `runs-texts.ts`, Админки → «Телеграм» — `telegram-admin-texts.ts`.
 */
export const UI_TEXTS = {
  ...SYSTEM_TEXTS,
  ...ALERTS_TEXTS,
  ...SHELL_TEXTS,
  ...AUTH_TEXTS,
  ...LANDING_TEXTS,
  ...LANDING_PRODUCT_TEXTS,
  ...GRID_TEXTS,
  ...STAFF_TEXTS,
  ...STATUS_TEXTS,
  ...ORG_TEXTS,
  ...SITE_TEXTS,
  ...SITE_APPEAL_TEXTS,
  ...SUBSCRIPTION_TEXTS,
  ...SUBSCRIPTIONS_TEXTS,
  ...ONBOARDING_TEXTS,
  ...HOME_TEXTS,
  ...CALENDAR_TEXTS,
  ...CONTRACTORS_TEXTS,
  ...CONTRACTOR_CARD_TEXTS,
  ...CONTRACTOR_INFO_TEXTS,
  ...CONTRACTOR_REREG_TEXTS,
  ...CONTRACTOR_LISTS_TEXTS,
  ...PLACES_TEXTS,
  ...CONTRACTOR_IMPORT_TEXTS,
  ...CONTRACTOR_REGDOCS_TEXTS,
  ...CONTRACTOR_SERVICE_TEXTS,
  ...CONTRACTOR_PAGE_TEXTS,
  ...CONTRACTOR_PAGE_HELP_TEXTS,
  ...REPORTS_TEXTS,
  ...REPORT_MONTHS_TEXTS,
  ...TASKS_TEXTS,
  ...ADMIN_ACCOUNTS_TEXTS,
  ...ADMIN_ACCOUNT_CARD_TEXTS,
  ...ADMIN_ORG_CARD_TEXTS,
  ...ADMIN_TECHDOCS_TEXTS,
  ...TECHDOCS_TEXTS,
  ...ADMIN_L10N_TEXTS,
  ...ADMIN_TEXTS,
  ...ADMIN_FILES_TEXTS,
  ...LEADS_TEXTS,
  ...DICTS_TEXTS,
  ...PRODCAL_TEXTS,
  ...REQUESTS_TEXTS,
  ...MONEY_TEXTS,
  ...TAX_MONEY_TEXTS,
  ...FEE_TEXTS,
  ...FINANCE_TEXTS,
  ...STAFF_BONUS_TEXTS,
  ...PROJECTS_TEXTS,
  ...MGMT_MONEY_TEXTS,
  ...MGMT_PAYROLL_TEXTS,
  ...MGMT_CLOSING_TEXTS,
  ...MGMT_AI_TEXTS,
  ...MGMT_REPORTS_TEXTS,
  ...FEATURE_HELP_TEXTS,
  ...MGMT_SETUP_TEXTS,
  ...KPI_TEXTS,
  ...IP_SELF_TEXTS,
  ...FILES_TEXTS,
  ...DATAMART_TEXTS,
  ...AI_TEXTS,
  ...AI_CPS_TEXTS,
  ...AI_HELP_TEXTS,
  ...AI_ADM_TEXTS,
  ...AI_ADM_TOOLS_TEXTS,
  ...AI_LOG_TEXTS,
  ...AI_PROP_TEXTS,
  ...AI_CHAT_TEXTS,
  ...AI_MINE_TEXTS,
  ...AI_READ_TEXTS,
  ...AI_REPORTS_TEXTS,
  ...KB_TEXTS,
  ...KB_VIDEO_TEXTS,
  ...NEWS_TEXTS,
  ...TELEGRAM_TEXTS,
  ...BELL_TEXTS,
  ...BELL_PANEL_TEXTS,
  ...PLATFORM_DICTS_TEXTS,
  ...KB_ADMIN_TEXTS,
  ...RUNS_TEXTS,
  ...TELEGRAM_ADMIN_TEXTS,
} as const satisfies Record<string, UiTextDefault>;

/** Ключ текста интерфейса: только из `UI_TEXTS`, поэтому опечатка в ключе — ошибка типов. */
export type UiTextKey = keyof typeof UI_TEXTS;

/** Текст по ключу из словаря с подстановками `{имя}` (`useT` на экране, тексты словаря на сервере). */
export type Translate = (key: UiTextKey, params?: UiTextParams) => string;

/** Тексты по умолчанию одного языка: ключ → текст. */
export function defaultUiTexts(): Record<string, string> {
  return Object.fromEntries(Object.entries(UI_TEXTS).map(([key, value]) => [key, value.ru]));
}
