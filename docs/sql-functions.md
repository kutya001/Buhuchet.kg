# Реестр функций базы

Собран `node scripts/sql-functions.mjs --write` из `packages/db/migrations` (аудит 06.12, Н-77; `docs/decisions.md` п. Ф-16) — руками не правится; проверка, что реестр не отстал, — `pnpm check:acceptance` и `pnpm test:scripts`. Модуль — по началу имени (`MODULE_RULES` скрипта). Новую логику класть в `packages/domain`; в SQL — только узкий обход RLS. Новая функция с повышенными правами сверяет параметр с контекстом входа (скилл `db-migration`, п. 3а; Н-58).

Функций: 291; с повышенными правами (SECURITY DEFINER): 263, из них без обращения к контексту входа (`app.current_org_id()` / `app.current_user_id()` / `app.is_platform_admin()`): 123 — вход, бот, расписание или справочники платформы, где сверять не с чем, либо проверка в коде сайта; без теста, который зовёт функцию по имени: 178 (их проверяют тесты методов API, которые функцию используют).

«Обращается к контексту: да» значит, что в теле функции есть такой вызов; закрывает ли он доступ, видно только в теле функции (проверка — скилл `db-migration`, п. 3а).

| Функция | Модуль | Последнее определение | Права | Обращается к контексту | Тесты |
| --- | --- | --- | --- | --- | --- |
| `app.job_org_times` | общее: выпуск и расписание | 0190_telegram_cleanup_job_orgs | definer | да | `packages/api/src/jobs/texts-on-demand.test.ts`, `packages/db/src/telegram/telegram-outbox.test.ts` |
| `app.maintenance_until` | общее: выпуск и расписание | 0190_telegram_cleanup_job_orgs | definer | нет | нет |
| `app.rate_limit_cleanup` | общее: пределы попыток | 0192_admin_platform_audit_s2 | definer | нет | `packages/db/src/rate-limits.test.ts` |
| `app.rate_limit_release` | общее: пределы попыток | 0190_telegram_cleanup_job_orgs | definer | нет | `packages/db/src/maintenance.test.ts` |
| `app.rate_limit_take` | общее: пределы попыток | 0190_telegram_cleanup_job_orgs | definer | нет | `packages/db/src/maintenance.test.ts` |
| `app.rate_limit_take_distinct` | общее: пределы попыток | 0193_page_inn_lead_limits | definer | нет | нет |
| `app.current_org_id` | общее: RLS и роли | 0099_rls_context_qualified_names | invoker | — | `apps/web/src/dm/console-assist.test.ts`, `apps/web/src/dm/console-model.test.ts`, `packages/api/src/modules/admin/techdocs-docs.test.ts` |
| `app.current_user_created_at` | общее: RLS и роли | 0048_news_grants | definer | да | нет |
| `app.current_user_id` | общее: RLS и роли | 0099_rls_context_qualified_names | invoker | — | `packages/db/src/kpi/kpi-import.test.ts`, `packages/db/src/money/money-audit.test.ts`, `packages/db/src/rls.test.ts` |
| `app.history_actor_allowed` | общее: RLS и роли | 0005_history_actor_check | definer | нет | нет |
| `app.is_platform_admin` | общее: RLS и роли | 0024_admin_organizations | definer | да | `packages/api/src/app.test.ts`, `packages/api/src/error-report.test.ts`, `packages/api/src/modules/admin/org-activity.test.ts` |
| `app.org_ids` | общее: RLS и роли | 0004_org_ids_function | definer | нет | `apps/web/src/admin/techdocs-model.test.ts`, `packages/db/src/access.test.ts`, `packages/domain/src/admin/techdocs.test.ts` |
| `app.revoke_api_roles` | общее: RLS и роли | 0188_audit_0612 | invoker | — | `packages/db/src/rls.test.ts` |
| `app.admin_activity_by_day` | admin | 0116_admin_org_activity | definer | да | `packages/db/src/admin/admin-org-activity.test.ts` |
| `app.admin_answer_dict_request` | admin | 0179_tasks_series_requests_guards | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts`, `packages/db/src/package-2811.test.ts` |
| `app.admin_bik_delete` | admin | 0204_pkg_1912_stage1 | definer | да | `packages/db/src/package-1912.test.ts` |
| `app.admin_bik_save` | admin | 0203_pkg_1912_base | definer | да | `packages/db/src/package-1912.test.ts` |
| `app.admin_bik_used_counts` | admin | 0204_pkg_1912_stage1 | definer | да | `packages/db/src/package-1912.test.ts` |
| `app.admin_code_attempt` | admin | 0098_admin_login_code | definer | нет | нет |
| `app.admin_code_issue` | admin | 0098_admin_login_code | definer | нет | нет |
| `app.admin_code_use` | admin | 0098_admin_login_code | definer | нет | нет |
| `app.admin_end_platform_admin_sessions` | admin | 0192_admin_platform_audit_s2 | definer | да | нет |
| `app.admin_find_user` | admin | 0011_telegram_functions | definer | да | нет |
| `app.admin_lead_delete` | admin | 0089_platform_leads_functions | definer | да | нет |
| `app.admin_lead_docs_asked` | admin | 0209_version_215 | definer | да | нет |
| `app.admin_lead_docs_link` | admin | 0209_version_215 | definer | да | нет |
| `app.admin_lead_note` | admin | 0089_platform_leads_functions | definer | да | нет |
| `app.admin_lead_recipients` | admin | 0092_lead_notify | definer | да | нет |
| `app.admin_lead_status` | admin | 0089_platform_leads_functions | definer | да | нет |
| `app.admin_org_activity` | admin | 0116_admin_org_activity | definer | да | `packages/db/src/admin/admin-org-activity.test.ts` |
| `app.admin_org_events` | admin | 0116_admin_org_activity | definer | да | `packages/db/src/admin/admin-org-activity.test.ts` |
| `app.admin_platform_storage` | admin | 0168_file_trash_erase | definer | да | нет |
| `app.admin_platform_users` | admin | 0024_admin_organizations | definer | да | нет |
| `app.admin_report_months` | admin | 0220_ai_admin_tools | definer | да | `packages/api/src/modules/ai/admin-tools.test.ts` |
| `app.admin_set_message_template` | admin | 0062_admin_platform_dicts_system | definer | да | `packages/db/src/admin/admin-system-dicts.test.ts` |
| `app.admin_set_org_inn_form` | admin | 0150_lead_docs_flow | definer | да | нет |
| `app.admin_set_org_status` | admin | 0024_admin_organizations | definer | да | `packages/db/src/admin/admin-orgs.test.ts` |
| `app.admin_set_permission` | admin | 0062_admin_platform_dicts_system | definer | да | `packages/db/src/admin/admin-system-dicts.test.ts` |
| `app.admin_set_platform_admin_blocked` | admin | 0192_admin_platform_audit_s2 | definer | да | `packages/db/src/admin/admin-users.test.ts` |
| `app.admin_set_reference` | admin | 0156_cp_help_reference | definer | да | `packages/db/src/admin/admin-gked.test.ts`, `packages/db/src/contractor-page/contractor-page-help.test.ts` |
| `app.admin_set_role_template` | admin | 0062_admin_platform_dicts_system | definer | да | `packages/db/src/admin/admin-system-dicts.test.ts` |
| `app.admin_set_status_tone` | admin | 0062_admin_platform_dicts_system | definer | да | `packages/db/src/admin/admin-system-dicts.test.ts` |
| `app.admin_set_telegram_rich` | admin | 0142_telegram_topics_functions | definer | да | нет |
| `app.admin_set_ui_text` | admin | 0038_platform_audit_log | definer | да | `packages/db/src/admin/admin-ui-texts.test.ts` |
| `app.admin_set_user_blocked` | admin | 0033_admin_users | definer | да | `packages/api/src/modules/admin/techdocs.test.ts`, `packages/db/src/admin/admin-users.test.ts` |
| `app.admin_site_complaint_done` | admin | 0207_site_stage1 | definer | да | `packages/db/src/site/site-functions.test.ts` |
| `app.admin_site_complaints` | admin | 0207_site_stage1 | definer | да | нет |
| `app.admin_site_set_off` | admin | 0207_site_stage1 | definer | да | `packages/db/src/site/site-functions.test.ts` |
| `app.admin_site_template_save` | admin | 0207_site_stage1 | definer | да | `packages/db/src/site/site-functions.test.ts` |
| `app.admin_site_writes` | admin | 0208_site_stage2 | definer | да | нет |
| `app.admin_sites` | admin | 0208_site_stage2 | definer | да | `packages/db/src/site/site-functions.test.ts` |
| `app.admin_storage_extra_delete` | admin | 0168_file_trash_erase | definer | да | нет |
| `app.admin_storage_file_key` | admin | 0225_admin_mgmt_files_hidden | definer | да | нет |
| `app.admin_telegram_broadcast` | admin | 0158_bell_lock_broadcast | definer | нет | нет |
| `app.admin_telegram_broadcast_count` | admin | 0140_telegram_cast | definer | да | нет |
| `app.admin_telegram_retry` | admin | 0149_lead_telegram_functions | definer | да | `packages/db/src/telegram/lead-telegram.test.ts` |
| `app.admin_users_telegram` | admin | 0220_ai_admin_tools | definer | да | `packages/api/src/modules/ai/admin-tools.test.ts` |
| `app.owner_access_close` | admin | 0216_owner_change | definer | да | `packages/api/src/modules/admin/owner-change.test.ts` |
| `app.platform_alert` | admin | 0097_platform_alert_function | definer | нет | нет |
| `app.platform_alert_throttled` | admin | 0100_login_lock_stats_function | definer | нет | нет |
| `app.platform_notice` | admin | 0213_ai_connect | definer | нет | нет |
| `app.lead_docs_attach` | admin: заявки | 0209_version_215 | definer | нет | нет |
| `app.lead_docs_keep` | admin: заявки | 0209_version_215 | invoker | — | нет |
| `app.lead_docs_key` | admin: заявки | 0209_version_215 | definer | нет | нет |
| `app.lead_docs_open` | admin: заявки | 0209_version_215 | definer | нет | нет |
| `app.lead_docs_ready` | admin: заявки | 0150_lead_docs_flow | definer | нет | нет |
| `app.lead_docs_to_org` | admin: заявки | 0150_lead_docs_flow | definer | да | нет |
| `app.lead_flood_take` | admin: заявки | 0193_page_inn_lead_limits | definer | нет — заявка с лендинга без входа: общий предел на все адреса | `scripts/sql-functions.test.mjs` |
| `app.lead_notify` | admin: заявки | 0209_version_215 | definer | нет | `packages/db/src/leads/leads.test.ts` |
| `app.lead_owner_tg_link` | admin: заявки | 0149_lead_telegram_functions | definer | да | нет |
| `app.lead_purge_done` | admin: заявки | 0209_version_215 | definer | нет | нет |
| `app.lead_purge_due` | admin: заявки | 0150_lead_docs_flow | definer | нет | нет |
| `app.lead_submit` | admin: заявки | 0209_version_215 | definer | нет | нет |
| `app.lead_submit_docs` | admin: заявки | 0209_version_215 | definer | нет | нет |
| `app.lead_tg_issue` | admin: заявки | 0209_version_215 | definer | нет | нет |
| `app.lead_tg_refusal_take` | admin: заявки | 0209_version_215 | definer | да | нет |
| `app.lead_tg_start` | admin: заявки | 0209_version_215 | definer | нет | нет |
| `app.lead_upload_discard` | admin: заявки | 0150_lead_docs_flow | definer | нет | нет |
| `app.lead_upload_docs` | admin: заявки | 0204_pkg_1912_stage1 | definer | нет | нет |
| `app.lead_upload_drop` | admin: заявки | 0150_lead_docs_flow | definer | нет | нет |
| `app.lead_upload_of` | admin: заявки | 0204_pkg_1912_stage1 | definer | нет | нет |
| `app.lead_upload_read` | admin: заявки | 0150_lead_docs_flow | definer | нет | нет |
| `app.lead_upload_start` | admin: заявки | 0204_pkg_1912_stage1 | definer | нет | `packages/db/src/leads/lead-docs.test.ts` |
| `app.subscription_new_org` | admin: подписки | 0167_subscription_access | definer | да | `packages/db/src/subscriptions/subscription-new-org.test.ts` |
| `app.subscription_payments_guard` | admin: подписки | 0165_package_2011 | invoker | — | `packages/db/src/subscriptions/subscriptions.test.ts` |
| `app.subscriptions_launch` | admin: подписки | 0165_package_2011 | definer | нет | `packages/db/src/auth/request-access.test.ts`, `packages/db/src/subscriptions/subscription-new-org.test.ts`, `packages/db/src/subscriptions/subscriptions-launch-release.test.ts` |
| `app.ai_access` | ai | 0218_acting_for | definer | нет | `packages/db/src/package-0612.test.ts` |
| `app.ai_cleanup` | ai | 0214_ai_actions | definer | нет | `packages/db/src/package-2512.test.ts` |
| `app.ai_client_get` | ai | 0213_ai_connect | definer | нет | нет |
| `app.ai_client_save` | ai | 0213_ai_connect | definer | нет | нет |
| `app.ai_close` | ai | 0216_owner_change | definer | нет | нет |
| `app.ai_code_exchange` | ai | 0213_ai_connect | definer | нет | нет |
| `app.ai_code_issue` | ai | 0213_ai_connect | definer | да | `packages/api/src/modules/ai/ai.test.ts` |
| `app.ai_connection_close` | ai | 0213_ai_connect | definer | да | нет |
| `app.ai_employee_changed` | ai | 0213_ai_connect | definer | да | нет |
| `app.ai_token_refresh` | ai | 0213_ai_connect | definer | нет | нет |
| `app.ai_undo_allowed` | ai | 0220_ai_admin_tools | definer | да | `packages/db/src/package-2512.test.ts` |
| `app.ai_undo_mark` | ai | 0214_ai_actions | definer | да | нет |
| `app.ai_undo_view` | ai | 0214_ai_actions | definer | нет | нет |
| `app.ai_user_changed` | ai | 0213_ai_connect | definer | да | нет |
| `app.auth_account_unlock` | auth | 0135_telegram_not_me_functions | definer | да | `packages/db/src/auth/auth.test.ts` |
| `app.auth_change_own_password` | auth | 0013_login_attempts_functions | definer | да | нет |
| `app.auth_end_session` | auth | 0112_session_log_functions | definer | нет | нет |
| `app.auth_find_login` | auth | 0135_telegram_not_me_functions | definer | нет | нет |
| `app.auth_lock_notify` | auth | 0158_bell_lock_broadcast | definer | нет | нет |
| `app.auth_login_attempt` | auth | 0013_login_attempts_functions | definer | нет | нет |
| `app.auth_login_cleanup` | auth | 0013_login_attempts_functions | definer | нет | нет |
| `app.auth_login_clear` | auth | 0095_account_login_lock | definer | нет | нет |
| `app.auth_login_failed` | auth | 0095_account_login_lock | definer | нет | нет |
| `app.auth_reset_attempt` | auth | 0011_telegram_functions | definer | нет | нет |
| `app.auth_reset_complete` | auth | 0013_login_attempts_functions | definer | да | нет |
| `app.auth_reset_failures` | auth | 0011_telegram_functions | definer | нет | нет |
| `app.auth_reset_request` | auth | 0011_telegram_functions | definer | нет | нет |
| `app.auth_reset_revoke` | auth | 0011_telegram_functions | definer | нет | нет |
| `app.auth_reset_status` | auth | 0103_reset_code_after_owner_reset | definer | нет | нет |
| `app.auth_session` | auth | 0094_session_absolute_limit | definer | нет | `packages/db/src/auth/auth.test.ts` |
| `app.auth_start_session` | auth | 0135_telegram_not_me_functions | definer | нет | нет |
| `app.login_lock_stats` | auth | 0100_login_lock_stats_function | definer | нет | нет |
| `app.password_setup_complete` | auth | 0149_lead_telegram_functions | definer | да | нет |
| `app.password_setup_issue` | auth | 0149_lead_telegram_functions | definer | да | нет |
| `app.password_setup_peek` | auth | 0149_lead_telegram_functions | definer | нет | нет |
| `app.password_setup_revoke` | auth | 0149_lead_telegram_functions | definer | нет | `packages/db/src/telegram/lead-telegram.test.ts` |
| `app.password_unset` | auth | 0149_lead_telegram_functions | definer | да | `packages/db/src/telegram/lead-telegram.test.ts` |
| `app.request_access` | auth | 0218_acting_for | definer | нет | `packages/db/src/auth/request-access.test.ts` |
| `app.session_log_sync` | auth | 0216_owner_change | definer | нет | нет |
| `app.contractor_page_grants_cleanup` | contractor-page | 0059_contractor_page_guards | definer | нет | нет |
| `app.contractor_page_message` | contractor-page | 0208_site_stage2 | definer | да | нет |
| `app.contractor_page_state` | contractor-page | 0102_telegram_relink_functions | definer | нет | нет |
| `app.contractor_page_target` | contractor-page | 0154_contractor_page_paid_code | definer | нет | нет |
| `app.contractor_page_try_code` | contractor-page | 0102_telegram_relink_functions | definer | нет | нет |
| `app.contractor_pay_claim_receipt_guard` | contractor-page | 0153_contractor_pay_receipts | invoker | — | нет |
| `app.contractor_sent_file_guard` | contractor-page | 0147_package_1411 | invoker | — | нет |
| `app.contractor_telegram_ask` | contractor-page | 0128_contractor_telegram_pay_guards | definer | нет | нет |
| `app.contractor_telegram_chat` | contractor-page | 0124_contractor_telegram_guards | definer | нет | нет |
| `app.contractor_telegram_cleanup` | contractor-page | 0124_contractor_telegram_guards | definer | нет | нет |
| `app.contractor_telegram_issue` | contractor-page | 0124_contractor_telegram_guards | definer | нет | нет |
| `app.contractor_telegram_message` | contractor-page | 0128_contractor_telegram_pay_guards | definer | нет | нет |
| `app.contractor_telegram_message_guard` | contractor-page | 0128_contractor_telegram_pay_guards | invoker | — | нет |
| `app.contractor_telegram_move` | contractor-page | 0218_acting_for | definer | да | `packages/api/src/modules/contractors/rereg.test.ts` |
| `app.contractor_telegram_no_debt_guard` | contractor-page | 0130_contractor_telegram_debt_guards | invoker | — | нет |
| `app.contractor_telegram_on` | contractor-page | 0124_contractor_telegram_guards | definer | нет | `packages/db/src/contractor-page/contractor-telegram.test.ts` |
| `app.contractor_telegram_pay_day_default` | contractor-page | 0151_contractor_telegram_notices | invoker | — | нет |
| `app.contractor_telegram_peek` | contractor-page | 0124_contractor_telegram_guards | definer | нет | нет |
| `app.contractor_telegram_receipt` | contractor-page | 0153_contractor_pay_receipts | definer | нет | нет |
| `app.contractor_telegram_revoke` | contractor-page | 0124_contractor_telegram_guards | definer | нет | нет |
| `app.contractor_telegram_start` | contractor-page | 0124_contractor_telegram_guards | definer | да | нет |
| `app.contractor_change_guard` | contractors | 0217_everyday_changes | definer | нет | нет |
| `app.contractor_info_from` | contractors | 0217_everyday_changes | invoker | — | нет |
| `app.contractor_info_log` | contractors | 0217_everyday_changes | definer | да | нет |
| `app.contractor_info_log_benefits` | contractors | 0218_acting_for | definer | да | нет |
| `app.contractor_initial_service_period` | contractors | 0061_contractor_service_init | invoker | — | нет |
| `app.contractor_lists_sync` | contractors | 0217_everyday_changes | definer | да | нет |
| `app.dm_check_due` | datamart | 0173_datamart_check_functions | definer | да | `packages/api/src/modules/datamart/check-job.test.ts` |
| `app.dm_check_mark` | datamart | 0173_datamart_check_functions | definer | да | `packages/api/src/modules/datamart/check-job.test.ts` |
| `app.dm_console_cancel` | datamart | 0177_dm_console | invoker | — | `packages/db/src/datamart/datamart-console.test.ts` |
| `app.dm_console_log_cleanup` | datamart | 0177_dm_console | definer | нет | нет |
| `app.dm_dash_view_count` | datamart | 0201_dashboard_link_notices | definer | да | `packages/db/src/datamart/datamart-dash.test.ts` |
| `app.dm_ext_release` | datamart | 0174_dm_ext_api | definer | нет | нет |
| `app.dm_ext_take` | datamart | 0174_dm_ext_api | definer | нет | `packages/api/src/modules/datamart/ext.test.ts` |
| `app.dm_ext_target` | datamart | 0174_dm_ext_api | definer | нет | нет |
| `app.dm_link_forget` | datamart | 0199_dashboard_links | definer | нет | нет |
| `app.dm_link_people` | datamart | 0201_dashboard_link_notices | definer | да | `packages/db/src/datamart/datamart-dash.test.ts` |
| `app.dm_link_seen` | datamart | 0199_dashboard_links | definer | нет | нет |
| `app.dm_link_state` | datamart | 0199_dashboard_links | definer | нет | нет |
| `app.dm_link_try_code` | datamart | 0199_dashboard_links | definer | нет | нет |
| `app.dm_links_cleanup` | datamart | 0199_dashboard_links | definer | да | `packages/db/src/datamart/datamart-dash.test.ts` |
| `app.dm_request_log` | datamart | 0171_datamart_run | definer | да | нет |
| `app.dm_requests_cleanup` | datamart | 0174_dm_ext_api | definer | нет | нет |
| `app.dm_template_query` | datamart | 0171_datamart_run | definer | да | нет |
| `app.dm_token_facts` | datamart | 0170_stream_t_notice_functions | definer | да | нет |
| `app.dm_tokens_guard` | datamart | 0165_package_2011 | invoker | — | `packages/db/src/datamart/datamart.test.ts` |
| `dm.begin_admin` | datamart | 0166_datamart_roles | definer | да | `packages/db/src/datamart/datamart-run.test.ts` |
| `dm.begin_org` | datamart | 0166_datamart_roles | definer | да | `packages/db/src/datamart/datamart-run.test.ts`, `packages/domain/src/admin/techdocs.test.ts` |
| `dm.explain_admin` | datamart | 0177_dm_console | definer | нет | нет |
| `dm.run_admin` | datamart | 0166_datamart_roles | definer | нет | `packages/adapters/src/sql-parser.test.ts`, `packages/db/src/datamart/datamart-run.test.ts`, `packages/domain/src/datamart/sql-rules.test.ts` |
| `dm.run_org` | datamart | 0166_datamart_roles | definer | нет | `packages/api/src/modules/datamart/load.test.ts`, `packages/db/src/datamart/datamart-run.test.ts` |
| `dm.runs_no_commit` | datamart | 0166_datamart_roles | invoker | — | нет |
| `app.dict_change_requests_no` | dicts | 0179_tasks_series_requests_guards | definer | нет | нет |
| `app.dict_change_requests_org_guard` | dicts | 0181_requests_admin | invoker | — | нет |
| `app.file_copies_merge` | files | 0157_package_1611 | invoker | — | `packages/db/src/migrate.test.ts`, `packages/db/src/package-1611.test.ts` |
| `app.file_copies_merge_late` | files | 0160_file_copies_merge_late | invoker | — | `packages/db/src/migrate.test.ts`, `packages/db/src/package-1611.test.ts` |
| `app.file_links_file_guard` | files | 0157_package_1611 | invoker | — | `packages/db/src/package-1611.test.ts` |
| `app.file_trash_done` | files | 0168_file_trash_erase | definer | да | нет |
| `app.file_trash_due` | files | 0168_file_trash_erase | definer | да | нет |
| `app.file_trash_restore` | files | 0168_file_trash_erase | definer | да | нет |
| `app.files_source_guard` | files | 0217_everyday_changes | definer | нет | нет |
| `app.org_bytes_used` | files | 0192_admin_platform_audit_s2 | definer | да | `packages/db/src/subscriptions/subscriptions.test.ts` |
| `app.org_usage` | files | 0217_everyday_changes | definer | да | `packages/api/src/modules/admin/memory-number.test.ts`, `packages/api/src/modules/contractor-page/org-closed.test.ts`, `packages/db/src/package-2612.test.ts` |
| `app.storage_check_save` | files | 0206_site_mini_base | definer | да | `packages/db/src/subscriptions/subscription-notices.test.ts` |
| `app.storage_key_in_use` | files | 0206_site_mini_base | definer | нет | `packages/db/src/package-2012.test.ts` |
| `app.storage_retry_add` | files | 0155_storage_delete_retries | definer | нет | `packages/db/src/files/storage-retries.test.ts` |
| `app.storage_retry_done` | files | 0155_storage_delete_retries | definer | нет | нет |
| `app.storage_retry_due` | files | 0155_storage_delete_retries | definer | нет | нет |
| `app.video_guest_add` | kb | 0212_video_client_first | definer | да | нет |
| `app.video_set_duration` | kb | 0106_video_functions | definer | да | нет |
| `app.video_set_yt_bad` | kb | 0106_video_functions | definer | да | нет |
| `app.video_uploads_drop` | kb | 0106_video_functions | definer | нет | нет |
| `app.video_uploads_stale` | kb | 0106_video_functions | definer | нет | нет |
| `app.contractor_responsible_track` | mgmt | 0223_mgmt | definer | нет | нет |
| `app.pay_access` | mgmt | 0223_mgmt | definer | да | нет |
| `app.pay_own_employee` | mgmt | 0223_mgmt | definer | да | нет |
| `app.pay_own_sheet` | mgmt | 0223_mgmt | definer | да | нет |
| `app.money_bonus_employee_default` | money | 0188_audit_0612 | invoker | — | нет |
| `app.admin_avg_wage_delete` | platform-dicts | 0185_avg_wages | definer | да | нет |
| `app.admin_avg_wage_ip_counts` | platform-dicts | 0185_avg_wages | definer | да | `packages/db/src/admin/admin-avg-wages.test.ts` |
| `app.admin_avg_wage_save` | platform-dicts | 0223_mgmt | definer | да | нет |
| `app.admin_benefit_set_due_rules` | platform-dicts | 0057_admin_platform_dicts_benefits | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts` |
| `app.admin_calendar_delete` | platform-dicts | 0051_admin_platform_dicts_more | definer | да | `packages/db/src/admin/admin-calendar.test.ts` |
| `app.admin_calendar_insert` | platform-dicts | 0051_admin_platform_dicts_more | definer | да | `packages/db/src/admin/admin-calendar.test.ts` |
| `app.admin_calendar_update` | platform-dicts | 0068_admin_gked | definer | да | `packages/db/src/admin/admin-gked.test.ts` |
| `app.admin_calendar_year_delete` | platform-dicts | 0209_version_215 | definer | да | `packages/db/src/admin/admin-calendar.test.ts` |
| `app.admin_calendar_year_save` | platform-dicts | 0209_version_215 | definer | да | `packages/db/src/admin/admin-calendar.test.ts` |
| `app.admin_dict_delete` | platform-dicts | 0043_admin_platform_dicts | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts`, `packages/db/src/tasks/tasks.test.ts` |
| `app.admin_dict_insert` | platform-dicts | 0203_pkg_1912_base | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts`, `packages/db/src/package-1912.test.ts` |
| `app.admin_dict_move` | platform-dicts | 0043_admin_platform_dicts | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts` |
| `app.admin_dict_requests` | platform-dicts | 0179_tasks_series_requests_guards | definer | да | `packages/db/src/package-2811.test.ts` |
| `app.admin_dict_set_active` | platform-dicts | 0043_admin_platform_dicts | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts` |
| `app.admin_dict_set_links` | platform-dicts | 0051_admin_platform_dicts_more | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts` |
| `app.admin_dict_update` | platform-dicts | 0203_pkg_1912_base | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts`, `packages/db/src/package-1912.test.ts` |
| `app.admin_dict_usage` | platform-dicts | 0194_bik_codes | definer | да | `packages/db/src/admin/admin-platform-dicts.test.ts`, `packages/domain/src/datamart/console.test.ts` |
| `app.admin_ip_self_rate_delete` | platform-dicts | 0185_avg_wages | definer | да | нет |
| `app.admin_ip_self_rate_save` | platform-dicts | 0185_avg_wages | definer | да | нет |
| `app.admin_law_act_delete` | platform-dicts | 0184_law_links_admin | definer | да | `packages/db/src/admin/admin-law-links.test.ts` |
| `app.admin_law_act_save` | platform-dicts | 0184_law_links_admin | definer | да | `packages/db/src/admin/admin-law-links.test.ts` |
| `app.admin_law_link_append` | platform-dicts | 0184_law_links_admin | definer | да | `packages/db/src/admin/admin-law-links.test.ts` |
| `app.admin_law_link_delete` | platform-dicts | 0184_law_links_admin | definer | да | `packages/db/src/admin/admin-law-links.test.ts` |
| `app.admin_law_link_update` | platform-dicts | 0184_law_links_admin | definer | да | `packages/db/src/admin/admin-law-links.test.ts` |
| `app.admin_law_links_drop` | platform-dicts | 0184_law_links_admin | definer | да | `packages/db/src/admin/admin-law-links.test.ts` |
| `app.admin_law_links_replace` | platform-dicts | 0184_law_links_admin | definer | да | `packages/db/src/admin/admin-law-links.test.ts` |
| `app.admin_mark_gns` | platform-dicts | 0068_admin_gked | definer | да | нет |
| `app.admin_report_type_counts` | platform-dicts | 0188_audit_0612 | definer | да | `packages/db/src/package-0612.test.ts` |
| `app.law_links_lock` | platform-dicts | 0184_law_links_admin | invoker | — | нет |
| `app.law_links_record_gone` | platform-dicts | 0184_law_links_admin | definer | нет | нет |
| `app.law_record_exists` | platform-dicts | 0184_law_links_admin | invoker | — | нет |
| `app.projects_plan_zero_null` | projects | 0188_audit_0612 | invoker | — | нет |
| `app.reports_closed_paid` | reports | 0226_close_past_reports | invoker | — | нет |
| `app.request_admin_notice` | requests | 0181_requests_admin | definer | да | `packages/db/src/requests/requests.test.ts` |
| `app.request_messages_n` | requests | 0179_tasks_series_requests_guards | definer | нет | нет |
| `app.org_slug_history_keep` | site | 0208_site_stage2 | definer | нет — триггер смены адреса организации: держит прежний адрес 90 дней | `packages/db/src/site/appeals.test.ts` |
| `app.site_appeal_add` | site | 0221_site_appeal_closed | definer | да | нет |
| `app.site_appeal_repeat_mark` | site | 0208_site_stage2 | definer | да | нет |
| `app.site_appeal_repeat_orgs` | site | 0208_site_stage2 | definer | да | `packages/api/src/jobs/texts-on-demand.test.ts` |
| `app.site_cleanup` | site | 0208_site_stage2 | definer | да | `packages/db/src/package-2012.test.ts`, `packages/db/src/site/appeals.test.ts` |
| `app.site_complaint_add` | site | 0207_site_stage1 | definer | нет — жалоба посетителя без входа: только на видимый сайт, предел по адресу | `packages/db/src/site/site-functions.test.ts` |
| `app.site_map` | site | 0207_site_stage1 | definer | нет — карта сайта для поисковиков: адреса видимых сайтов с «Показывать в поиске» | `packages/db/src/site/site-functions.test.ts` |
| `app.site_moved` | site | 0208_site_stage2 | definer | нет — прежний адрес сайта без входа: только пока действует и сайт виден | нет |
| `app.site_public` | site | 0208_site_stage2 | definer | нет — сайт организации без входа: только опубликованный и видимый | `packages/db/src/site/site-functions.test.ts` |
| `app.site_review_notice` | site | 0207_site_stage1 | definer | да | `packages/db/src/site/site-functions.test.ts` |
| `app.site_spam_phone` | site | 0208_site_stage2 | definer | да | нет |
| `app.site_view_add` | site | 0208_site_stage2 | definer | нет — просмотр сайта без входа: только видимый сайт, предел по адресу | нет |
| `app.acting_for` | staff | 0218_acting_for | definer | нет | `packages/api/src/modules/staff/substitutions.test.ts` |
| `app.employee_substitutions_overlap` | staff | 0217_everyday_changes | definer | нет | `packages/db/src/package-2612.test.ts` |
| `app.task_series_job_guard` | tasks | 0179_tasks_series_requests_guards | invoker | — | нет |
| `app.bell_cleanup` | telegram | 0157_package_1611 | definer | да | `packages/api/src/jobs/repeat-slots.test.ts`, `packages/db/src/package-1611.test.ts` |
| `app.telegram_bot_state` | telegram | 0190_telegram_cleanup_job_orgs | definer | да | `packages/db/src/telegram/telegram-outbox.test.ts` |
| `app.telegram_chat` | telegram | 0204_pkg_1912_stage1 | definer | да | нет |
| `app.telegram_chat_bindings` | telegram | 0204_pkg_1912_stage1 | definer | да | `packages/db/src/contractor-page/contractor-telegram.test.ts` |
| `app.telegram_chat_binds` | telegram | 0204_pkg_1912_stage1 | definer | да | нет |
| `app.telegram_chat_users` | telegram | 0137_telegram_commands | definer | нет | нет |
| `app.telegram_confirm_chat` | telegram | 0102_telegram_relink_functions | invoker | — | `packages/db/src/telegram/telegram.test.ts` |
| `app.telegram_digest_orgs` | telegram | 0144_telegram_groups_functions | definer | нет | нет |
| `app.telegram_group_org` | telegram | 0144_telegram_groups_functions | definer | нет | нет |
| `app.telegram_group_token` | telegram | 0144_telegram_groups_functions | definer | нет | нет |
| `app.telegram_inbox_begin` | telegram | 0163_admin_telegram_journal | definer | нет | `packages/db/src/telegram/telegram-inbox.test.ts` |
| `app.telegram_inbox_cleanup` | telegram | 0163_admin_telegram_journal | definer | нет | нет |
| `app.telegram_inbox_finish` | telegram | 0163_admin_telegram_journal | definer | нет | нет |
| `app.telegram_link_peek` | telegram | 0102_telegram_relink_functions | definer | нет | нет |
| `app.telegram_link_set` | telegram | 0102_telegram_relink_functions | invoker | — | `packages/db/src/telegram/telegram.test.ts` |
| `app.telegram_link_token` | telegram | 0103_reset_code_after_owner_reset | definer | да | нет |
| `app.telegram_link_use` | telegram | 0102_telegram_relink_functions | definer | да | нет |
| `app.telegram_log` | telegram | 0135_telegram_not_me_functions | definer | нет | нет |
| `app.telegram_not_me` | telegram | 0213_ai_connect | definer | да | нет |
| `app.telegram_not_me_inert` | telegram | 0135_telegram_not_me_functions | definer | нет | нет |
| `app.telegram_open_asks` | telegram | 0132_telegram_staff_bot_functions | definer | нет | нет |
| `app.telegram_outbox_cleanup` | telegram | 0190_telegram_cleanup_job_orgs | definer | да | `packages/db/src/telegram/telegram-outbox.test.ts` |
| `app.telegram_outbox_expire` | telegram | 0188_audit_0612 | definer | да | `packages/db/src/package-0612.test.ts`, `packages/db/src/telegram/telegram-outbox.test.ts` |
| `app.telegram_outbox_orgs` | telegram | 0079_telegram_outbox_functions | definer | нет | нет |
| `app.telegram_plain_text` | telegram | 0122_telegram_bot_functions | definer | нет | нет |
| `app.telegram_platform_claim` | telegram | 0139_telegram_lead_bot | definer | нет | нет |
| `app.telegram_platform_finish` | telegram | 0139_telegram_lead_bot | definer | нет | нет |
| `app.telegram_press_lock` | telegram | 0122_telegram_bot_functions | definer | да | нет |
| `app.telegram_press_save` | telegram | 0122_telegram_bot_functions | definer | да | нет |
| `app.telegram_press_target` | telegram | 0122_telegram_bot_functions | definer | нет | нет |
| `app.telegram_previous` | telegram | 0104_telegram_prev_name | definer | нет | нет |
| `app.telegram_relink_allow` | telegram | 0135_telegram_not_me_functions | definer | да | `packages/db/src/telegram/telegram.test.ts` |
| `app.telegram_relink_attempt` | telegram | 0102_telegram_relink_functions | definer | нет | нет |
| `app.telegram_relink_failures` | telegram | 0102_telegram_relink_functions | invoker | — | `packages/db/src/telegram/telegram.test.ts` |
| `app.telegram_relink_request` | telegram | 0102_telegram_relink_functions | definer | да | нет |
| `app.telegram_relink_use` | telegram | 0102_telegram_relink_functions | definer | да | нет |
| `app.telegram_set_plain_text` | telegram | 0122_telegram_bot_functions | definer | да | нет |
| `app.telegram_unlink` | telegram | 0104_telegram_prev_name | definer | да | нет |
