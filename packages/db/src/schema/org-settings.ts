import type { AiAccess, AiActs } from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  time,
  uuid,
} from 'drizzle-orm/pg-core';
import { recordVersion, timestamps } from './columns';
import { organizations } from './organizations';
import { orgIsolation } from './rls';
import { roles } from './roles';
import { users } from './users';

/**
 * Учётная политика и настройки организации — одна строка на организацию, создаётся вместе с ней
 * (`defaultOrgPolicy` в @buhuchet/domain). Выключенный модуль скрыт у всех, данные не удаляются.
 */
export const orgSettings = pgTable(
  'org_settings',
  {
    orgId: uuid('org_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Функция → включена (tasks, calendar, fee, taxpay, accounts, telegram, files, …). */
    features: jsonb('features').$type<Record<string, boolean>>().notNull(),
    remindDays: integer('remind_days')
      .array()
      .notNull()
      .default(sql`'{7,3}'`),
    overdueRepeat: boolean('overdue_repeat').notNull().default(true),
    digestTime: time('digest_time').notNull().default('09:00'),
    timezone: text('timezone').notNull().default('Asia/Bishkek'),
    confirmWaitDays: integer('confirm_wait_days').notNull().default(3),
    defaultRoleId: uuid('default_role_id'),
    taskConfirm: boolean('task_confirm').notNull().default(true),
    reportConfirm: boolean('report_confirm').notNull().default(true),
    payBeforeSubmit: boolean('pay_before_submit').notNull().default(true),
    /**
     * «Статус «В работе» у отчётов» (доработки 05.12.2026, П3; прототип v195 `ORG.workSt`): по умолчанию
     * выключен; у организации, где на день выпуска есть отчёты «В работе», миграция 0187 его включила.
     */
    inWorkStatus: boolean('in_work_status').notNull().default(false),
    /** «Частичная оплата налога» (доработки 05.12.2026, П3; прототип v195 `ORG.partPay`): выключена. */
    partialPay: boolean('partial_pay').notNull().default(false),
    /**
     * «Действия из Telegram» (поток Т, задача Т1): кнопки под сообщениями бота, которые меняют данные.
     * Выключает только владелец организации; выключено — бот отвечает нажавшему скрытым ответом.
     */
    telegramActions: boolean('telegram_actions').notNull().default(true),
    /**
     * «Telegram контрагентов» (доработки 13.11.2026, задача К4; прототип v94 `ORG.tgCpPay`): бот сам
     * отправляет клиенту «К оплате» за 5 дней до ближайшего срока оплаты месяца. По умолчанию выключено.
     */
    cpTgPay: boolean('cp_tg_pay').notNull().default(false),
    /**
     * «Напоминать контрагентам о долге» (доработки 13.11.2026, задача К5; прототип v94 `ORG.tgCpDebt`):
     * раз в неделю, в понедельник в 10:00, — недостача на налоги месяца и долг за обслуживание.
     */
    cpTgDebt: boolean('cp_tg_debt').notNull().default(false),
    /**
     * «Контрагент может отправлять файлы» в учётной политике, под разделом «Файлы» страницы (доработки
     * 14.11.2026, блок 2, пункт 1): по умолчанию включено; у контрагента — своя галочка
     * (`contractor_pages.files_upload`).
     */
    cpFilesUpload: boolean('cp_files_upload').notNull().default(true),
    /** Разделы страницы контрагента по ссылке (`PAGE_SECTIONS` из @buhuchet/domain), по порядку. */
    pageSections: text('page_sections')
      .array()
      .notNull()
      .default(sql`'{pay,reports,files,money,fee,kpi,contacts,tg,dash,msg}'`),
    /**
     * «Внешний доступ по API» в «Моя организация» (доработки 20.11.2026: Витрина данных, блок 5,
     * пункт 9; миграция 0165): сначала выключен у всех, включает владелец; выключен — токены Витрины не
     * отвечают и не выпускаются.
     */
    extApi: boolean('ext_api').notNull().default(false),
    /**
     * «Дашборды по ссылке» в «Моя организация» → «Настройки» (доработки 11.12.2026: дашборды в Витрине
     * данных и просмотр по ссылке, блок 5, пункт 10; миграция 0198): сначала выключен у всех, включает
     * владелец; выключен — ссылки не выдаются и не открываются, блока «Дашборды» на странице контрагента нет.
     */
    dashLinks: boolean('dash_links').notNull().default(false),
    /**
     * «Подключение ИИ» (доработки 25.12.2026, П1, П6; миграция 0213): разрешено ли сотрудникам подключать свой
     * Claude, «Читать» по разделам (`AiAccess`: `all` или номер роли; нет записи — открыто) и разрешён ли режим
     * «Делать сразу». «Что ИИ может менять» (П13; миграция 0214) — `AiActs`: действие → роли, пусто — «Никому»;
     * предел записанных строк на сотрудника в сутки (П16). Сначала всё выключено, меняет только владелец.
     * `aiChat` (версия 224, П1; миграция 0219) — «Одобрять изменения прямо в чате», сначала включено.
     */
    aiEnabled: boolean('ai_enabled').notNull().default(false),
    aiAccess: jsonb('ai_access').$type<AiAccess>().notNull().default({}),
    aiFast: boolean('ai_fast').notNull().default(false),
    aiActs: jsonb('ai_acts').$type<AiActs>().notNull().default({}),
    aiDayLimit: integer('ai_day_limit').notNull().default(200),
    aiChat: boolean('ai_chat').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    foreignKey({
      name: 'org_settings_default_role_fk',
      columns: [t.defaultRoleId, t.orgId],
      foreignColumns: [roles.id, roles.orgId],
    }).onDelete('restrict'),
    check('org_settings_ai_day_limit_check', sql`${t.aiDayLimit} between 1 and 1000`),
    orgIsolation('org_settings_isolation', t.orgId),
  ],
).enableRLS();
