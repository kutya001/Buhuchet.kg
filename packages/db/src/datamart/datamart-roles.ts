/**
 * Что видят роли базы «Витрины данных» (доработки 20.11.2026: Витрина данных, блок 8, пункт 3;
 * миграция 0166, docs/decisions.md п. О-62). Списки повторяют миграцию: тест `datamart-run.test.ts`
 * сверяет их с правами базы, поэтому новая таблица без строки здесь и без миграции прав не проходит
 * проверки. Новая таблица организации (с `org_id`) открывается роли организаций своими строками, только
 * если миграция выдаст ей права; таблица без `org_id`, которой нет в списках, — только роли Админки.
 */

/** Закрыты обеим ролям: пароли, сеансы, коды и ключи Telegram и страниц, хеши токенов, попытки входа. */
export const DM_CLOSED_TABLES = [
  // «Заметки» администратора в запросах — не отдаются организации ни одним методом (доработки 28.11.2026:
  // запросы пользователей администратору, блок 7, пункт 3; миграция 0179).
  'request_notes',
  'admin_login_codes',
  // Подключение ИИ (доработки 25.12.2026, миграция 0213): вход и ключи, журнал с полными ответами по правам
  // каждого сотрудника и предложения, которые видит только их владелец.
  'ai_clients',
  'ai_codes',
  'ai_connections',
  'ai_log',
  'ai_platform',
  'ai_proposal_lines',
  'ai_proposals',
  'ai_tokens',
  'contractor_page_grants',
  'contractor_telegram_tokens',
  // «Мои запросы» консоли — личные запросы администратора (миграция 0177, блок 4, пункт 2).
  'dm_console_queries',
  // Дашборды и ссылки на них (доработки 11.12.2026, миграция 0198): опубликованные дашборды и черновики —
  // настройка платформы, свои представления — личные строки, ссылки — хеши и зашифрованные адрес и код,
  // запомненные браузеры, журнал открытий — адреса IP и имена, общая память — строки шаблонов.
  'dm_dash_cache',
  'dm_dash_views',
  'dm_dashboard_drafts',
  'dm_dashboards',
  'dm_link_grants',
  'dm_link_log',
  'dm_links',
  'dm_template_sql',
  'dm_tokens',
  'dues_recalcs',
  'login_attempts',
  'password_reset_codes',
  'password_setup_tokens',
  // Ключи второго шага заявки (доработки 23.12.2026, миграция 0209): хеши и зашифрованные ссылки.
  'platform_lead_docs_tokens',
  'platform_lead_tg_tokens',
  'rate_limits',
  'sessions',
  // Жалобы на сайты организаций (доработки 20.12.2026, сайт П7; миграция 0206): адреса посетителей и тексты —
  // только вкладке Админки «Сайты организаций».
  'site_complaints',
  'storage_check_items',
  'storage_check_runs',
  'storage_delete_retries',
  'telegram_group_tokens',
  'telegram_inbox',
  'telegram_link_guards',
  'telegram_link_tokens',
  'telegram_relink_codes',
  // «Управленческий учёт» (доработки 01.01.2027, миграция 0223): деньги и зарплата самой фирмы — только экранам
  // модуля с их правами; шаблоны «Учёта» откроют нужное отдельно.
  'contractor_responsible_log',
  'firm_account_openings',
  'firm_categories',
  'firm_expense_payments',
  'firm_expenses',
  'firm_moves',
  'firm_plan',
  'firm_reconciliations',
  'firm_recurring',
  'firm_settings',
  'firm_suppliers',
  'month_closing_events',
  'month_closings',
  'pay_absences',
  'pay_dismissals',
  'pay_list_rows',
  'pay_lists',
  'pay_openings',
  'pay_outs',
  'pay_premiums',
  'pay_sheet_reports',
  'pay_sheet_rows',
  'pay_sheets',
  'pay_tax_payments',
  'pay_terms',
  'pay_timesheet_days',
  'pay_withholdings',
  'pay_workers',
] as const;

/**
 * Только роли Админки: организации целиком, заявки, подписки и чеки, журналы и задачи платформы,
 * черновики новостей и видео, а также личные строки пользователя — роль организации фильтрует только по
 * организации, а приложение показывает их только самому пользователю.
 */
export const DM_ADMIN_ONLY_TABLES = [
  // Переписка и снимки запросов администратору: в организации их видят только автор и владелец (у
  // «Вопроса», «Ошибки», «Опечатки»), роль Витрины фильтровала бы только по организации (миграция 0179).
  'request_messages',
  'request_shots',
  // Колокольчик: строку видит только получатель.
  'bell_notifications',
  'dict_loads',
  'dm_requests',
  'dm_template_orgs',
  'dm_templates',
  'file_trash',
  // Знакомые элементы «Базы знаний» — свои строки пользователя.
  'kb_known',
  'news',
  'news_admin_texts',
  // Прочитанные новости — свои строки пользователя.
  'news_reads',
  // Какой порог памяти уже сообщён владельцам — служебная строка рассылки (поток Т, миграция 0169).
  'org_memory_notices',
  'org_subscriptions',
  'platform_audit_log',
  'platform_lead_docs',
  'platform_lead_events',
  'platform_lead_uploads',
  'platform_leads',
  'scheduler_jobs',
  'scheduler_runs',
  'session_log',
  'subscription_payments',
  'subscription_plans',
  'subscription_settings',
  // Сообщения бота каждому сотруднику (в том числе о безопасности) — Админке, шаблон «Сообщения бота».
  'telegram_outbox',
  // Виджет «Мои отчёты на неделю» — одна строка учётной записи.
  'telegram_widgets',
  'video_guest_stats',
  'video_uploads',
  // Видео платформы: организации приложение показывает только опубликованные «для всех» (`videos_read`),
  // а роль Витрины фильтровала бы только по организации — черновики и видео «для Админки» открылись бы.
  'videos',
  // Настройки вида списков — свои строки пользователя.
  'view_settings',
  // Кто видел приветствие — свои строки пользователя.
  'welcome_seen',
] as const;

/** Справочники платформы без организации — обеим ролям целиком. */
export const DM_PLATFORM_TABLES = [
  'authorities',
  'avg_wages',
  'banks',
  // «БИК банков» (аудит 06.12.2026, Н-73; миграция bik_codes).
  'bik_codes',
  'due_change_reasons',
  'gked_items',
  'ip_self_rates',
  'law_acts',
  'law_links',
  'message_templates',
  'ownership_forms',
  'permissions',
  'phone_codes',
  'platform_reference',
  'production_calendar',
  // Приказ и норма рабочего времени по годам (доработки 23.12.2026, миграция 0209).
  'production_calendar_years',
  'report_bases',
  'report_type_bases',
  'report_type_regimes',
  'report_types',
  'role_templates',
  'single_tax_rates',
  // Готовые шаблоны сайта организации (доработки 20.12.2026, сайт П5; миграция 0206).
  'site_templates',
  'status_tones',
  'task_categories',
  'tax_benefit_due_rules',
  'tax_benefit_offices',
  'tax_benefit_report_types',
  'tax_benefits',
  'tax_offices',
  'tax_regimes',
  'ui_texts',
] as const;

/**
 * Столбцы, закрытые обеим ролям в открытых таблицах: ключи хранилища, номера чатов Telegram, код
 * страницы контрагента и попытки его ввода, описания сообщений бота с кнопками, попытки входа, адрес
 * запроса по токену, ключи повтора сохранения оплат (служебные, аудит 06.12, Н-4).
 */
export const DM_SECRET_COLUMNS = [
  'contractor_pages.code',
  'contractor_pages.code_version',
  'contractor_pages.failures',
  'contractor_pages.locked_until',
  'contractor_sent_files.storage_key',
  'contractor_sent_files.tg_chat_id',
  'contractor_telegram_links.chat_id',
  'contractor_telegram_messages.chat_id',
  'contractor_telegram_messages.payload',
  'dm_requests.ip',
  // Фото профиля (мини П6) и фото сайта (сайт П4): ключи хранилища; отпечаток адреса автора обращения (П8).
  'employees.photo_key',
  'fee_payments.request_key',
  'file_trash.storage_key',
  'files.storage_key',
  'money_operations.request_key',
  'one_off_service_payments.request_key',
  'org_site_photos.storage_key',
  'organizations.logo_key',
  'platform_lead_docs.storage_key',
  'platform_leads.tg_chat_id',
  'project_payments.request_key',
  'request_shots.storage_key',
  'site_appeals.ip_hash',
  'subscription_payments.receipt_key',
  'telegram_groups.chat_id',
  'telegram_links.chat_id',
  'telegram_outbox.chat_id',
  'telegram_outbox.last_error',
  'telegram_outbox.payload',
  'telegram_widgets.chat_id',
  'users.login_failures',
  'users.login_lock_reason',
  'users.login_locked_at',
  'users.password_hash',
  'video_uploads.s3_upload_id',
  'video_uploads.storage_key',
  'videos.cover_key',
  'videos.file_key',
] as const;
