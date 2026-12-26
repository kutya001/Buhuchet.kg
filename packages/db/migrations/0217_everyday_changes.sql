-- Доработки 26.12.2026 «Обычные перемены без обходных путей» (прототип v223, П1–П10), одна миграция на весь пакет.
-- Новые таблицы: `employee_substitutions` (П4), `contractor_planned_changes` и журнал `contractor_info_months` (П5),
--   `contractor_contacts` и `contractor_contracts` (П10). Новые столбцы: `contractors.previous_contractor_id` и
--   `closing_month` (П6), `back` у оплат обслуживания и услуг (П8), `moved_from_id` / `moved_to_id` у четырёх видов
--   операций (П7), пауза проекта (П9). Задачи и серии проекта переходят к новому контрагенту вместе с ним
--   (ON UPDATE CASCADE). `app.org_usage`: пара «прежняя карточка ждёт архива — новая» занимает одно место.
-- Прежние данные: `contractors` не меняется; телефон, контактное лицо, номер и дата договора копируются первыми
--   строками списков, нынешние сведения — начальной строкой журнала. Суммы, долги и авансы не меняются: у всех
--   прежних оплат `back` = false.
-- Блокировки (вся пачка — одна транзакция): ACCESS EXCLUSIVE на contractors, projects, tasks, task_series, оплатах,
--   money_operations, telegram_outbox, contractor_telegram_messages и status_history (её проверка ставится заново и
--   читает журнал целиком); новые ключи и триггеры на это время останавливают запись в users, organizations,
--   employees, files, one_off_services и contractor_benefits. Таблицы — до десятков тысяч строк (по расчёту
--   4 000–8 000 отчётов в год, на рабочей базе не измерялось): доли секунды; не дождалась замка 10 с — вся пачка
--   откатывается.
-- Прежний выпуск сайта поверх этой базы работает, пока нет новых записей: он не знает `back` (возврат посчитает
--   оплатой) и `paused` — порядок в docs/deploy.md, «Откат версии».
-- Откат — новой миграцией после того, как код перестанет пользоваться новым: DROP триггеров, функций и таблиц;
--   строки с `back`, `moved_*` и статусом `paused` сначала перевести, затем DROP COLUMN и прежние проверки;
--   `app.org_usage` — из 0165.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "employee_substitutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"absent_employee_id" uuid NOT NULL,
	"substitute_employee_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"status" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"assigned_by" uuid,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"end_reason" text DEFAULT '' NOT NULL,
	"created_by" uuid DEFAULT app.current_user_id() NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "employee_substitutions_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "employee_substitutions_people_check" CHECK ("employee_substitutions"."absent_employee_id" <> "employee_substitutions"."substitute_employee_id"),
	CONSTRAINT "employee_substitutions_dates_check" CHECK ("employee_substitutions"."to_date" >= "employee_substitutions"."from_date"),
	CONSTRAINT "employee_substitutions_status_check" CHECK ("employee_substitutions"."status" in ('proposed', 'active', 'declined', 'ended') and ("employee_substitutions"."status" in ('declined', 'ended')) = ("employee_substitutions"."ended_at" is not null) and ("employee_substitutions"."status" <> 'active' or "employee_substitutions"."assigned_by" is not null)),
	CONSTRAINT "employee_substitutions_text_check" CHECK (char_length("employee_substitutions"."note") <= 500 and char_length("employee_substitutions"."end_reason") <= 500)
);
--> statement-breakpoint
ALTER TABLE "employee_substitutions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contractor_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"contractor_id" uuid NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"is_main" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "contractor_contacts_text_check" CHECK (char_length("contractor_contacts"."name") <= 1000 and char_length("contractor_contacts"."phone") <= 100 and char_length("contractor_contacts"."title") <= 200 and char_length("contractor_contacts"."email") <= 200 and btrim("contractor_contacts"."name" || "contractor_contacts"."phone" || "contractor_contacts"."email") <> '')
);
--> statement-breakpoint
ALTER TABLE "contractor_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contractor_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"contractor_id" uuid NOT NULL,
	"no" text DEFAULT '' NOT NULL,
	"signed_on" date,
	"ends_on" date,
	"file_id" uuid,
	"is_current" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "contractor_contracts_text_check" CHECK (char_length("contractor_contracts"."no") <= 1000 and (btrim("contractor_contracts"."no") <> '' or "contractor_contracts"."signed_on" is not null or "contractor_contracts"."file_id" is not null)),
	CONSTRAINT "contractor_contracts_dates_check" CHECK ("contractor_contracts"."signed_on" is null or "contractor_contracts"."ends_on" is null or "contractor_contracts"."ends_on" >= "contractor_contracts"."signed_on")
);
--> statement-breakpoint
ALTER TABLE "contractor_contracts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contractor_info_months" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "contractor_info_months_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"contractor_id" uuid NOT NULL,
	"from_month" date NOT NULL,
	"fields" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contractor_info_months_month_check" CHECK ("contractor_info_months"."from_month" = date_trunc('month', "contractor_info_months"."from_month")::date),
	CONSTRAINT "contractor_info_months_fields_check" CHECK (jsonb_typeof("contractor_info_months"."fields") = 'object' and "contractor_info_months"."fields" <> '{}'::jsonb and "contractor_info_months"."fields" - array['regimeCode', 'regime2Code', 'formCode', 'taxOfficeCode', 'bizSize', 'benefits'] = '{}'::jsonb)
);
--> statement-breakpoint
ALTER TABLE "contractor_info_months" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contractor_planned_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"contractor_id" uuid NOT NULL,
	"month" date NOT NULL,
	"fields" jsonb NOT NULL,
	"reports" jsonb,
	"status" text DEFAULT 'waiting' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "contractor_planned_changes_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "contractor_planned_changes_month_check" CHECK ("contractor_planned_changes"."month" = date_trunc('month', "contractor_planned_changes"."month")::date),
	CONSTRAINT "contractor_planned_changes_fields_check" CHECK (jsonb_typeof("contractor_planned_changes"."fields") = 'object' and "contractor_planned_changes"."fields" <> '{}'::jsonb and "contractor_planned_changes"."fields" - array['regimeCode', 'regime2Code', 'formCode', 'taxOfficeCode', 'bizSize', 'benefits'] = '{}'::jsonb),
	CONSTRAINT "contractor_planned_changes_reports_check" CHECK ("contractor_planned_changes"."reports" is null or (jsonb_typeof("contractor_planned_changes"."reports") = 'object' and octet_length("contractor_planned_changes"."reports"::text) <= 100000)),
	CONSTRAINT "contractor_planned_changes_status_check" CHECK ("contractor_planned_changes"."status" in ('waiting', 'applied', 'cancelled', 'failed') and ("contractor_planned_changes"."status" = 'waiting') = ("contractor_planned_changes"."decided_at" is null) and char_length("contractor_planned_changes"."reason") <= 500)
);
--> statement-breakpoint
ALTER TABLE "contractor_planned_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contractor_telegram_messages" DROP CONSTRAINT "contractor_telegram_messages_kind_check";--> statement-breakpoint
ALTER TABLE "telegram_outbox" DROP CONSTRAINT "telegram_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_status_check";--> statement-breakpoint
ALTER TABLE "task_series" DROP CONSTRAINT "task_series_project_fk";
--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_project_fk";
--> statement-breakpoint
ALTER TABLE "contractors" ADD COLUMN "previous_contractor_id" uuid;--> statement-breakpoint
ALTER TABLE "contractors" ADD COLUMN "closing_month" date;--> statement-breakpoint
ALTER TABLE "money_operations" ADD COLUMN "moved_from_id" uuid;--> statement-breakpoint
ALTER TABLE "money_operations" ADD COLUMN "moved_to_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "back" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "moved_from_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "moved_to_id" uuid;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD COLUMN "back" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD COLUMN "moved_from_id" uuid;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD COLUMN "moved_to_id" uuid;--> statement-breakpoint
ALTER TABLE "project_payments" ADD COLUMN "moved_from_id" uuid;--> statement-breakpoint
ALTER TABLE "project_payments" ADD COLUMN "moved_to_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "paused_from" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "paused_on" date;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "pause_reason" text;--> statement-breakpoint
ALTER TABLE "employee_substitutions" ADD CONSTRAINT "employee_substitutions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_substitutions" ADD CONSTRAINT "employee_substitutions_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_substitutions" ADD CONSTRAINT "employee_substitutions_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_substitutions" ADD CONSTRAINT "employee_substitutions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_substitutions" ADD CONSTRAINT "employee_substitutions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_substitutions" ADD CONSTRAINT "employee_substitutions_absent_fk" FOREIGN KEY ("absent_employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_substitutions" ADD CONSTRAINT "employee_substitutions_substitute_fk" FOREIGN KEY ("substitute_employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contacts" ADD CONSTRAINT "contractor_contacts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contacts" ADD CONSTRAINT "contractor_contacts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contacts" ADD CONSTRAINT "contractor_contacts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contacts" ADD CONSTRAINT "contractor_contacts_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contracts" ADD CONSTRAINT "contractor_contracts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contracts" ADD CONSTRAINT "contractor_contracts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contracts" ADD CONSTRAINT "contractor_contracts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contracts" ADD CONSTRAINT "contractor_contracts_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_contracts" ADD CONSTRAINT "contractor_contracts_file_fk" FOREIGN KEY ("file_id","org_id") REFERENCES "public"."files"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_info_months" ADD CONSTRAINT "contractor_info_months_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_info_months" ADD CONSTRAINT "contractor_info_months_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_info_months" ADD CONSTRAINT "contractor_info_months_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_planned_changes" ADD CONSTRAINT "contractor_planned_changes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_planned_changes" ADD CONSTRAINT "contractor_planned_changes_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_planned_changes" ADD CONSTRAINT "contractor_planned_changes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_planned_changes" ADD CONSTRAINT "contractor_planned_changes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_planned_changes" ADD CONSTRAINT "contractor_planned_changes_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_substitutions_absent_idx" ON "employee_substitutions" USING btree ("org_id","absent_employee_id","from_date");--> statement-breakpoint
CREATE INDEX "employee_substitutions_active_idx" ON "employee_substitutions" USING btree ("org_id","substitute_employee_id","to_date") WHERE "employee_substitutions"."status" = 'active';--> statement-breakpoint
CREATE INDEX "contractor_contacts_contractor_idx" ON "contractor_contacts" USING btree ("org_id","contractor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_contacts_main_key" ON "contractor_contacts" USING btree ("contractor_id") WHERE "contractor_contacts"."is_main";--> statement-breakpoint
CREATE INDEX "contractor_contracts_contractor_idx" ON "contractor_contracts" USING btree ("org_id","contractor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_contracts_current_key" ON "contractor_contracts" USING btree ("contractor_id") WHERE "contractor_contracts"."is_current";--> statement-breakpoint
CREATE INDEX "contractor_contracts_ends_idx" ON "contractor_contracts" USING btree ("org_id","ends_on") WHERE "contractor_contracts"."is_current" and "contractor_contracts"."ends_on" is not null;--> statement-breakpoint
CREATE INDEX "contractor_info_months_contractor_idx" ON "contractor_info_months" USING btree ("org_id","contractor_id","id");--> statement-breakpoint
CREATE INDEX "contractor_planned_changes_contractor_idx" ON "contractor_planned_changes" USING btree ("org_id","contractor_id");--> statement-breakpoint
CREATE INDEX "contractor_planned_changes_waiting_idx" ON "contractor_planned_changes" USING btree ("org_id","month") WHERE "contractor_planned_changes"."status" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_planned_changes_regime_code_key" ON "contractor_planned_changes" USING btree ("contractor_id") WHERE "contractor_planned_changes"."status" = 'waiting' and "contractor_planned_changes"."fields" -> 'regimeCode' is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_planned_changes_regime2_code_key" ON "contractor_planned_changes" USING btree ("contractor_id") WHERE "contractor_planned_changes"."status" = 'waiting' and "contractor_planned_changes"."fields" -> 'regime2Code' is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_planned_changes_form_code_key" ON "contractor_planned_changes" USING btree ("contractor_id") WHERE "contractor_planned_changes"."status" = 'waiting' and "contractor_planned_changes"."fields" -> 'formCode' is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_planned_changes_tax_office_code_key" ON "contractor_planned_changes" USING btree ("contractor_id") WHERE "contractor_planned_changes"."status" = 'waiting' and "contractor_planned_changes"."fields" -> 'taxOfficeCode' is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_planned_changes_biz_size_key" ON "contractor_planned_changes" USING btree ("contractor_id") WHERE "contractor_planned_changes"."status" = 'waiting' and "contractor_planned_changes"."fields" -> 'bizSize' is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_planned_changes_benefits_key" ON "contractor_planned_changes" USING btree ("contractor_id") WHERE "contractor_planned_changes"."status" = 'waiting' and "contractor_planned_changes"."fields" -> 'benefits' is not null;--> statement-breakpoint
ALTER TABLE "task_series" ADD CONSTRAINT "task_series_project_fk" FOREIGN KEY ("project_id","contractor_id","org_id") REFERENCES "public"."projects"("id","contractor_id","org_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_fk" FOREIGN KEY ("project_id","contractor_id","org_id") REFERENCES "public"."projects"("id","contractor_id","org_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "money_operations" ADD CONSTRAINT "money_operations_moved_from_fk" FOREIGN KEY ("moved_from_id","org_id") REFERENCES "public"."money_operations"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_operations" ADD CONSTRAINT "money_operations_moved_to_fk" FOREIGN KEY ("moved_to_id","org_id") REFERENCES "public"."money_operations"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_moved_from_fk" FOREIGN KEY ("moved_from_id","org_id") REFERENCES "public"."fee_payments"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_moved_to_fk" FOREIGN KEY ("moved_to_id","org_id") REFERENCES "public"."fee_payments"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD CONSTRAINT "one_off_service_payments_moved_from_fk" FOREIGN KEY ("moved_from_id","org_id") REFERENCES "public"."one_off_service_payments"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD CONSTRAINT "one_off_service_payments_moved_to_fk" FOREIGN KEY ("moved_to_id","org_id") REFERENCES "public"."one_off_service_payments"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_history" DROP CONSTRAINT "status_history_status_check";--> statement-breakpoint
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_status_check" CHECK (("status_history"."scale" = 'report' and "status_history"."to_status" in ('todo', 'in_progress', 'submitted', 'waiting', 'confirmed', 'needs_fix', 'not_required') and ("status_history"."from_status" is null or "status_history"."from_status" in ('todo', 'in_progress', 'submitted', 'waiting', 'confirmed', 'needs_fix', 'not_required'))) or ("status_history"."scale" = 'payment' and "status_history"."to_status" in ('unpaid', 'partial', 'paid', 'not_required') and ("status_history"."from_status" is null or "status_history"."from_status" in ('unpaid', 'partial', 'paid', 'not_required'))) or ("status_history"."scale" = 'task' and "status_history"."to_status" in ('todo', 'in_progress', 'rework', 'on_confirm', 'confirmed', 'done', 'failed', 'cancelled') and ("status_history"."from_status" is null or "status_history"."from_status" in ('todo', 'in_progress', 'rework', 'on_confirm', 'confirmed', 'done', 'failed', 'cancelled'))) or ("status_history"."scale" = 'service' and "status_history"."to_status" in ('active', 'paused', 'archived') and ("status_history"."from_status" is null or "status_history"."from_status" in ('active', 'paused', 'archived'))) or ("status_history"."scale" = 'project' and "status_history"."to_status" in ('planned', 'in_progress', 'paused', 'done', 'cancelled') and ("status_history"."from_status" is null or "status_history"."from_status" in ('planned', 'in_progress', 'paused', 'done', 'cancelled'))) or ("status_history"."scale" = 'indicator' and "status_history"."to_status" in ('empty', 'filled', 'checked') and ("status_history"."from_status" is null or "status_history"."from_status" in ('empty', 'filled', 'checked'))));--> statement-breakpoint
ALTER TABLE "project_payments" ADD CONSTRAINT "project_payments_moved_from_fk" FOREIGN KEY ("moved_from_id","org_id") REFERENCES "public"."project_payments"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payments" ADD CONSTRAINT "project_payments_moved_to_fk" FOREIGN KEY ("moved_to_id","org_id") REFERENCES "public"."project_payments"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contractors_previous_key" ON "contractors" USING btree ("previous_contractor_id") WHERE "contractors"."previous_contractor_id" is not null;--> statement-breakpoint
CREATE INDEX "contractors_closing_idx" ON "contractors" USING btree ("org_id","closing_month") WHERE "contractors"."closing_month" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "money_operations_moved_from_key" ON "money_operations" USING btree ("moved_from_id") WHERE "money_operations"."moved_from_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_payments_moved_from_key" ON "fee_payments" USING btree ("moved_from_id") WHERE "fee_payments"."moved_from_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "one_off_service_payments_moved_from_key" ON "one_off_service_payments" USING btree ("moved_from_id") WHERE "one_off_service_payments"."moved_from_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "project_payments_moved_from_key" ON "project_payments" USING btree ("moved_from_id") WHERE "project_payments"."moved_from_id" is not null;--> statement-breakpoint
ALTER TABLE "contractors" ADD CONSTRAINT "contractors_previous_check" CHECK ("contractors"."previous_contractor_id" is null or "contractors"."previous_contractor_id" <> "contractors"."id");--> statement-breakpoint
ALTER TABLE "contractors" ADD CONSTRAINT "contractors_closing_check" CHECK ("contractors"."closing_month" is null or "contractors"."closing_month" = date_trunc('month', "contractors"."closing_month")::date);--> statement-breakpoint
ALTER TABLE "contractor_telegram_messages" ADD CONSTRAINT "contractor_telegram_messages_kind_check" CHECK ("contractor_telegram_messages"."kind" in ('pay', 'ask', 'debt', 'fee', 'receipt', 'file', 'text', 'moved'));--> statement-breakpoint
ALTER TABLE "telegram_outbox" ADD CONSTRAINT "telegram_outbox_kind_check" CHECK ("telegram_outbox"."kind" in ('reminders', 'task_new', 'task_on_confirm', 'task_confirmed', 'task_rework', 'task_cancelled', 'report_fix', 'code', 'linked', 'relinked', 'unlinked', 'pass_changed', 'pass_reset', 'broadcast', 'lead', 'login_locked', 'alert', 'relink_code', 'page_closed', 'bot_test', 'cp_tg_request', 'task_started', 'task_done', 'bot_ask', 'nudge', 'not_me', 'bot_cmd', 'group', 'cp_file', 'setup_link', 'sub', 'sub_check', 'storage_check', 'dm_token', 'dm_link', 'task_series_end', 'task_series_stop', 'request', 'request_new', 'request_reply', 'site', 'site_complaint', 'site_appeal', 'site_appeal_rep', 'cp_msg', 'ai_admin', 'owner_changed', 'handover', 'stand_in', 'info_change', 'contract_end'));--> statement-breakpoint
ALTER TABLE "money_operations" ADD CONSTRAINT "money_operations_moved_check" CHECK (("money_operations"."moved_to_id" is null or "money_operations"."cancelled_at" is not null) and ("money_operations"."kind" = 'in' or ("money_operations"."moved_from_id" is null and "money_operations"."moved_to_id" is null)));--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_moved_check" CHECK ("fee_payments"."moved_to_id" is null or "fee_payments"."deleted_at" is not null);--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_back_check" CHECK (not "fee_payments"."back" or "fee_payments"."operation_id" is null);--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD CONSTRAINT "one_off_service_payments_moved_check" CHECK ("one_off_service_payments"."moved_to_id" is null or "one_off_service_payments"."deleted_at" is not null);--> statement-breakpoint
ALTER TABLE "project_payments" ADD CONSTRAINT "project_payments_moved_check" CHECK ("project_payments"."moved_to_id" is null or "project_payments"."deleted_at" is not null);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_pause_check" CHECK (case when "projects"."status" = 'paused' then "projects"."paused_from" is not null and "projects"."paused_from" in ('planned', 'in_progress') and "projects"."paused_on" is not null and btrim(coalesce("projects"."pause_reason", '')) <> '' and char_length("projects"."pause_reason") <= 500 else "projects"."paused_from" is null and "projects"."paused_on" is null and "projects"."pause_reason" is null end);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_status_check" CHECK ("projects"."status" in ('planned', 'in_progress', 'paused', 'done', 'cancelled'));--> statement-breakpoint
CREATE POLICY "employee_substitutions_isolation" ON "employee_substitutions" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("employee_substitutions"."org_id" = app.current_org_id()) WITH CHECK ("employee_substitutions"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "employee_substitutions_insert_guard" ON "employee_substitutions" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("employee_substitutions"."created_by" = app.current_user_id() and ("employee_substitutions"."assigned_by" is null or "employee_substitutions"."assigned_by" = app.current_user_id()));--> statement-breakpoint
CREATE POLICY "contractor_contacts_isolation" ON "contractor_contacts" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("contractor_contacts"."org_id" = app.current_org_id()) WITH CHECK ("contractor_contacts"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "contractor_contracts_isolation" ON "contractor_contracts" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("contractor_contracts"."org_id" = app.current_org_id()) WITH CHECK ("contractor_contracts"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "contractor_info_months_isolation" ON "contractor_info_months" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("contractor_info_months"."org_id" = app.current_org_id()) WITH CHECK ("contractor_info_months"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "contractor_planned_changes_isolation" ON "contractor_planned_changes" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("contractor_planned_changes"."org_id" = app.current_org_id()) WITH CHECK ("contractor_planned_changes"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "contractor_planned_changes_insert_guard" ON "contractor_planned_changes" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("contractor_planned_changes"."created_by" = app.current_user_id() and "contractor_planned_changes"."status" = 'waiting');
--> statement-breakpoint
-- Прежняя карточка удалена — ссылка пустеет, а организация остаётся (Drizzle не умеет SET NULL части ключа).
ALTER TABLE public.contractors ADD CONSTRAINT contractors_previous_fk FOREIGN KEY (previous_contractor_id, org_id)
  REFERENCES public.contractors (id, org_id) ON DELETE SET NULL (previous_contractor_id);--> statement-breakpoint
-- ── Перенос прежних данных в списки и журнал ──
INSERT INTO public.contractor_contacts (org_id, contractor_id, name, phone, is_main, created_at, updated_at)
  SELECT c.org_id, c.id, c.contact, c.phone, true, c.created_at, c.created_at FROM public.contractors c
  WHERE btrim(c.contact || c.phone) <> '';--> statement-breakpoint
INSERT INTO public.contractor_contracts (org_id, contractor_id, no, signed_on, is_current, created_at, updated_at)
  SELECT c.org_id, c.id, c.contract_no, c.contract_date, true, c.created_at, c.created_at FROM public.contractors c
  WHERE btrim(c.contract_no) <> '' OR c.contract_date IS NOT NULL;--> statement-breakpoint
INSERT INTO public.contractor_info_months (org_id, contractor_id, from_month, fields, created_at)
  SELECT c.org_id, c.id, date_trunc('month', c.start_date)::date,
    jsonb_build_object('regimeCode', c.regime_code, 'regime2Code', c.regime2_code, 'formCode', c.form_code,
      'taxOfficeCode', c.tax_office_code, 'bizSize', c.biz_size, 'benefits', coalesce((
        SELECT jsonb_agg(jsonb_build_object('code', b.benefit_code, 'from', b.valid_from, 'to', b.valid_to)
          ORDER BY b.benefit_code)
        FROM public.contractor_benefits b WHERE b.contractor_id = c.id), '[]'::jsonb)),
    c.created_at
  FROM public.contractors c;--> statement-breakpoint
-- ── Списки идут за столбцами карточки ──
-- Столбцы меняют форма, импорт, массовая правка и ИИ: основной контакт и действующий договор повторяют их.
-- Значения уже совпали (список меняли первым) — ничего не делает. Выполняется правами владельца: контекста
-- организации у наполнения нет, а строка — всегда того же контрагента.
CREATE FUNCTION app.contractor_lists_sync() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_by uuid := app.current_user_id();
  BEGIN
    IF btrim(NEW.contact || NEW.phone) = '' THEN
      -- Стёрли и имя, и телефон: у контакта осталась почта — остаётся и он, но без них.
      DELETE FROM public.contractor_contacts k WHERE k.contractor_id = NEW.id AND k.is_main AND btrim(k.email) = '';
    END IF;
    UPDATE public.contractor_contacts k
      SET name = NEW.contact, phone = NEW.phone, updated_by = v_by, updated_at = now(), version = k.version + 1
      WHERE k.contractor_id = NEW.id AND k.is_main AND (k.name, k.phone) IS DISTINCT FROM (NEW.contact, NEW.phone);
    IF btrim(NEW.contact || NEW.phone) <> '' THEN
      INSERT INTO public.contractor_contacts (org_id, contractor_id, name, phone, is_main, created_by, updated_by)
        SELECT NEW.org_id, NEW.id, NEW.contact, NEW.phone, true, v_by, v_by
        WHERE NOT EXISTS (SELECT 1 FROM public.contractor_contacts k WHERE k.contractor_id = NEW.id AND k.is_main);
    END IF;
    IF btrim(NEW.contract_no) = '' AND NEW.contract_date IS NULL THEN
      -- Номер и дату стёрли: договор с файлом остаётся в списке прежним, пустая строка не нужна.
      DELETE FROM public.contractor_contracts k WHERE k.contractor_id = NEW.id AND k.is_current AND k.file_id IS NULL;
      UPDATE public.contractor_contracts k
        SET is_current = false, updated_by = v_by, updated_at = now(), version = k.version + 1
        WHERE k.contractor_id = NEW.id AND k.is_current AND (btrim(k.no) <> '' OR k.signed_on IS NOT NULL);
    ELSE
      UPDATE public.contractor_contracts k
        SET no = NEW.contract_no, signed_on = NEW.contract_date,
          ends_on = CASE WHEN k.ends_on < NEW.contract_date THEN NULL ELSE k.ends_on END,
          updated_by = v_by, updated_at = now(), version = k.version + 1
        WHERE k.contractor_id = NEW.id AND k.is_current
          AND (k.no, k.signed_on) IS DISTINCT FROM (NEW.contract_no, NEW.contract_date);
      INSERT INTO public.contractor_contracts (org_id, contractor_id, no, signed_on, is_current, created_by, updated_by)
        SELECT NEW.org_id, NEW.id, NEW.contract_no, NEW.contract_date, true, v_by, v_by
        WHERE NOT EXISTS (SELECT 1 FROM public.contractor_contracts k
          WHERE k.contractor_id = NEW.id AND k.is_current);
    END IF;
    RETURN NULL;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contractor_lists_sync() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
CREATE TRIGGER contractors_lists_insert AFTER INSERT ON public.contractors
  FOR EACH ROW EXECUTE FUNCTION app.contractor_lists_sync();--> statement-breakpoint
CREATE TRIGGER contractors_lists_update AFTER UPDATE OF contact, phone, contract_no, contract_date ON public.contractors
  FOR EACH ROW WHEN ((OLD.contact, OLD.phone, OLD.contract_no, OLD.contract_date)
    IS DISTINCT FROM (NEW.contact, NEW.phone, NEW.contract_no, NEW.contract_date))
  EXECUTE FUNCTION app.contractor_lists_sync();--> statement-breakpoint
-- ── Журнал «Сведения по месяцам» ──
-- Месяц — `app.info_from` транзакции (сохранение «Действует с»), без него — текущий по Бишкеку.
CREATE FUNCTION app.contractor_info_from() RETURNS date
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT date_trunc('month', coalesce(nullif(current_setting('app.info_from', true), '')::date,
      (now() AT TIME ZONE 'Asia/Bishkek')::date))::date
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contractor_info_from() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
CREATE FUNCTION app.contractor_info_log() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_new jsonb := jsonb_build_object('regimeCode', NEW.regime_code, 'regime2Code', NEW.regime2_code,
      'formCode', NEW.form_code, 'taxOfficeCode', NEW.tax_office_code, 'bizSize', NEW.biz_size);
    v_old jsonb;
    v_from date := date_trunc('month', NEW.start_date)::date;
  BEGIN
    IF TG_OP = 'UPDATE' THEN
      v_old := jsonb_build_object('regimeCode', OLD.regime_code, 'regime2Code', OLD.regime2_code,
        'formCode', OLD.form_code, 'taxOfficeCode', OLD.tax_office_code, 'bizSize', OLD.biz_size);
      SELECT jsonb_object_agg(e.key, e.value) INTO v_new FROM jsonb_each(v_new) e
        WHERE e.value IS DISTINCT FROM v_old -> e.key;
      v_from := app.contractor_info_from();
    END IF;
    IF v_new IS NOT NULL THEN
      INSERT INTO public.contractor_info_months (org_id, contractor_id, from_month, fields, created_by)
        VALUES (NEW.org_id, NEW.id, v_from, v_new, app.current_user_id());
    END IF;
    RETURN NULL;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contractor_info_log() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
CREATE TRIGGER contractors_info_insert AFTER INSERT ON public.contractors
  FOR EACH ROW EXECUTE FUNCTION app.contractor_info_log();--> statement-breakpoint
CREATE TRIGGER contractors_info_update
  AFTER UPDATE OF regime_code, regime2_code, form_code, tax_office_code, biz_size ON public.contractors
  FOR EACH ROW EXECUTE FUNCTION app.contractor_info_log();--> statement-breakpoint
-- Льготы форма стирает и вставляет заново, поэтому сверяются в конце транзакции: изменился набор — одна строка.
-- Первая строка льгот нового контрагента — с начала обслуживания.
CREATE FUNCTION app.contractor_info_log_benefits() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.contractor_id ELSE NEW.contractor_id END;
    v_org uuid;
    v_start date;
    v_now jsonb;
    v_was jsonb;
  BEGIN
    SELECT c.org_id, date_trunc('month', c.start_date)::date INTO v_org, v_start
      FROM public.contractors c WHERE c.id = v_id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', b.benefit_code, 'from', b.valid_from, 'to', b.valid_to)
        ORDER BY b.benefit_code), '[]'::jsonb) INTO v_now
      FROM public.contractor_benefits b WHERE b.contractor_id = v_id;
    SELECT m.fields -> 'benefits' INTO v_was FROM public.contractor_info_months m
      WHERE m.org_id = v_org AND m.contractor_id = v_id AND m.fields -> 'benefits' IS NOT NULL
      ORDER BY m.id DESC LIMIT 1;
    IF v_now IS DISTINCT FROM coalesce(v_was, '[]'::jsonb) THEN
      INSERT INTO public.contractor_info_months (org_id, contractor_id, from_month, fields, created_by)
        VALUES (v_org, v_id, CASE WHEN v_was IS NULL THEN v_start ELSE app.contractor_info_from() END,
          jsonb_build_object('benefits', v_now), app.current_user_id());
    END IF;
    RETURN NULL;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contractor_info_log_benefits() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER contractor_benefits_info
  AFTER INSERT OR UPDATE OR DELETE ON public.contractor_benefits DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.contractor_info_log_benefits();--> statement-breakpoint
-- ── Замещение: на одну дату у отсутствующего один заместитель ──
-- Строка отсутствующего блокируется, поэтому два одновременных назначения видят друг друга.
CREATE FUNCTION app.employee_substitutions_overlap() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    PERFORM 1 FROM public.employees e
      WHERE e.id = NEW.absent_employee_id AND e.org_id = NEW.org_id FOR NO KEY UPDATE;
    IF EXISTS (SELECT 1 FROM public.employee_substitutions s
        WHERE s.org_id = NEW.org_id AND s.absent_employee_id = NEW.absent_employee_id AND s.id <> NEW.id
          AND s.status = 'active' AND s.from_date <= NEW.to_date AND s.to_date >= NEW.from_date) THEN
      RAISE EXCEPTION 'На эти дни заместитель уже назначен'
        USING ERRCODE = '23P01', CONSTRAINT = 'employee_substitutions_overlap';
    END IF;
    RETURN NEW;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.employee_substitutions_overlap() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
CREATE TRIGGER employee_substitutions_overlap
  BEFORE INSERT OR UPDATE OF absent_employee_id, from_date, to_date, status ON public.employee_substitutions
  FOR EACH ROW WHEN (NEW.status = 'active') EXECUTE FUNCTION app.employee_substitutions_overlap();--> statement-breakpoint
-- ── Контрагент проекта и разовой услуги меняется, пока нет ни одной действующей оплаты (П9) ──
CREATE FUNCTION app.contractor_change_guard() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF (TG_TABLE_NAME = 'projects' AND EXISTS (SELECT 1 FROM public.project_payments p
          WHERE p.project_id = NEW.id AND p.deleted_at IS NULL))
        OR (TG_TABLE_NAME = 'one_off_services' AND EXISTS (SELECT 1 FROM public.one_off_service_payments p
          WHERE p.service_id = NEW.id AND p.deleted_at IS NULL)) THEN
      RAISE EXCEPTION 'Есть оплата: контрагента сменить нельзя'
        USING ERRCODE = '23514', CONSTRAINT = 'contractor_change_paid';
    END IF;
    RETURN NEW;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contractor_change_guard() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
CREATE TRIGGER projects_contractor_guard BEFORE UPDATE OF contractor_id ON public.projects
  FOR EACH ROW WHEN (OLD.contractor_id IS DISTINCT FROM NEW.contractor_id)
  EXECUTE FUNCTION app.contractor_change_guard();--> statement-breakpoint
CREATE TRIGGER one_off_services_contractor_guard BEFORE UPDATE OF contractor_id ON public.one_off_services
  FOR EACH ROW WHEN (OLD.contractor_id IS DISTINCT FROM NEW.contractor_id)
  EXECUTE FUNCTION app.contractor_change_guard();--> statement-breakpoint
-- ── Источник файла не меняется, кроме одного случая: операцию перенесли другому контрагенту (П7), и чек
--    уходит к новой записи — той, что ссылается на прежнюю (`moved_from_id`) ──
CREATE FUNCTION app.files_source_guard() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT (
      (NEW.source_kind = 'receipt' AND EXISTS (SELECT 1 FROM public.money_operations o
          WHERE o.id = NEW.source_id AND o.org_id = NEW.org_id AND o.moved_from_id = OLD.source_id))
      OR (NEW.source_kind = 'fee_payment' AND EXISTS (SELECT 1 FROM public.fee_payments o
          WHERE o.id = NEW.source_id AND o.org_id = NEW.org_id AND o.moved_from_id = OLD.source_id))
      OR (NEW.source_kind = 'one_off_service_payment' AND EXISTS (SELECT 1 FROM public.one_off_service_payments o
          WHERE o.id = NEW.source_id AND o.org_id = NEW.org_id AND o.moved_from_id = OLD.source_id))
      OR (NEW.source_kind = 'project_payment' AND EXISTS (SELECT 1 FROM public.project_payments o
          WHERE o.id = NEW.source_id AND o.org_id = NEW.org_id AND o.moved_from_id = OLD.source_id))
    ) THEN
      RAISE EXCEPTION 'permission denied: источник файла не меняется' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.files_source_guard() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
CREATE TRIGGER files_source_guard BEFORE UPDATE OF source_id ON public.files
  FOR EACH ROW WHEN (OLD.source_id IS DISTINCT FROM NEW.source_id)
  EXECUTE FUNCTION app.files_source_guard();--> statement-breakpoint
-- ── Места: пара «прежняя карточка ждёт архива — новая» — одно место (остальное — как в 0165) ──
CREATE OR REPLACE FUNCTION app.org_usage(p_today date, p_bytes boolean DEFAULT true)
 RETURNS TABLE(org_id uuid, demo boolean, seats_used integer, seats_limit integer, extra_gb integer, bytes_used bigint, bytes_limit bigint, paid_until date, status text, closed boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
    WITH scope AS (
      SELECT o.id, o.is_demo
      FROM public.organizations o
      WHERE CASE
        WHEN app.current_org_id() IS NOT NULL THEN o.id = app.current_org_id()
        ELSE app.is_platform_admin()
      END
    ),
    st AS (
      SELECT s.base_mb, s.seat_mb, s.remind_days FROM public.subscription_settings s WHERE s.id = 1
    ),
    base AS (
      SELECT
        sc.id,
        sc.is_demo,
        sub.org_id IS NOT NULL AS has_sub,
        sub.paid_until,
        CASE WHEN sub.next_from <= p_today AND sub.next_seats IS NOT NULL
          THEN sub.next_seats ELSE coalesce(sub.seats, 0) END AS seats,
        CASE WHEN sub.next_from <= p_today AND sub.next_extra_gb IS NOT NULL
          THEN sub.next_extra_gb ELSE coalesce(sub.extra_gb, 0) END AS gb,
        w.id IS NOT NULL AS waiting,
        coalesce(w.opens_access, false) AS w_open,
        w.kind AS w_kind,
        w.start_mode AS w_mode,
        w.seats AS w_seats,
        w.extra_gb AS w_gb
      FROM scope sc
      LEFT JOIN public.org_subscriptions sub ON sub.org_id = sc.id
      LEFT JOIN public.subscription_payments w ON w.org_id = sc.id AND w.status = 'pending'
    ),
    lim AS (
      SELECT
        b.*,
        greatest(b.seats, CASE WHEN b.w_open AND b.w_mode = 'now' AND b.w_kind IN ('grow', 'renew')
          THEN b.w_seats ELSE 0 END) AS pack,
        greatest(b.gb, CASE WHEN b.w_open AND b.w_mode = 'now' AND b.w_kind IN ('mem', 'renew')
          THEN b.w_gb ELSE 0 END) AS pack_gb
      FROM base b
    )
    SELECT
      l.id,
      l.is_demo,
      (SELECT count(*)::integer FROM public.contractors c
        WHERE c.org_id = l.id AND c.service_status <> 'archived'
          AND NOT (c.closing_month IS NOT NULL AND EXISTS (SELECT 1 FROM public.contractors n
            WHERE n.previous_contractor_id = c.id AND n.org_id = c.org_id AND n.service_status <> 'archived'))),
      CASE WHEN l.is_demo THEN NULL ELSE l.pack END,
      CASE WHEN l.is_demo THEN NULL ELSE l.pack_gb END,
      CASE WHEN p_bytes THEN
        (SELECT coalesce(sum(f.size_bytes), 0)::bigint FROM public.files f
          WHERE f.org_id = l.id AND f.state = 'ready' AND f.source_kind <> 'lead')
        + (SELECT coalesce(sum(s.size_bytes), 0)::bigint FROM public.contractor_sent_files s
          WHERE s.org_id = l.id AND s.state = 'ready' AND s.status <> 'accepted')
      END,
      CASE WHEN l.is_demo OR NOT (l.has_sub OR l.w_open) THEN NULL
        ELSE ((SELECT st.base_mb FROM st) + (SELECT st.seat_mb FROM st) * l.pack
          + 1000 * l.pack_gb)::bigint * 1048576 END,
      l.paid_until,
      CASE
        WHEN l.is_demo THEN 'demo'
        WHEN l.waiting THEN 'pending'
        WHEN NOT l.has_sub THEN 'none'
        WHEN l.paid_until < p_today THEN 'overdue'
        WHEN l.paid_until - p_today <= (SELECT st.remind_days FROM st) THEN 'expiring'
        ELSE 'active'
      END,
      NOT l.is_demo AND NOT (coalesce(l.paid_until >= p_today, false) OR l.w_open)
    FROM lim l
  $function$;--> statement-breakpoint
-- ── Права роли приложения (у новых таблиц по умолчанию — все) ──
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.employee_substitutions FROM buhuchet_app;--> statement-breakpoint
GRANT UPDATE (substitute_employee_id, from_date, to_date, status, note, assigned_by, ended_at, ended_by, end_reason,
  updated_by, updated_at, version) ON TABLE public.employee_substitutions TO buhuchet_app;--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON TABLE public.contractor_contacts FROM buhuchet_app;--> statement-breakpoint
GRANT UPDATE (name, title, phone, email, is_main, position, updated_by, updated_at, version)
  ON TABLE public.contractor_contacts TO buhuchet_app;--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON TABLE public.contractor_contracts FROM buhuchet_app;--> statement-breakpoint
GRANT UPDATE (no, signed_on, ends_on, file_id, is_current, updated_by, updated_at, version)
  ON TABLE public.contractor_contracts TO buhuchet_app;--> statement-breakpoint
-- Журнал пишут только триггеры.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.contractor_info_months FROM buhuchet_app;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.contractor_planned_changes FROM buhuchet_app;--> statement-breakpoint
GRANT UPDATE (month, fields, reports, status, reason, decided_at, decided_by, updated_by, updated_at, version)
  ON TABLE public.contractor_planned_changes TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE (contractor_id, paused_from, paused_on, pause_reason) ON TABLE public.projects TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE (contractor_id) ON TABLE public.one_off_services TO buhuchet_app;--> statement-breakpoint
-- Файлы проекта, его задач и услуги переходят к новому контрагенту вместе с записью (П9).
GRANT UPDATE (contractor_id, source_id) ON TABLE public.files TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE (moved_to_id) ON TABLE public.money_operations TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE (moved_to_id) ON TABLE public.fee_payments TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE (moved_to_id) ON TABLE public.one_off_service_payments TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE (moved_to_id) ON TABLE public.project_payments TO buhuchet_app;--> statement-breakpoint
-- ── «Витрина данных» (0166, `src/datamart/datamart-roles.ts`): новое — обеим ролям, своими строками ──
GRANT SELECT (previous_contractor_id, closing_month) ON TABLE public.contractors TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (back, moved_from_id, moved_to_id) ON TABLE public.fee_payments TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (back, moved_from_id, moved_to_id)
  ON TABLE public.one_off_service_payments TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (moved_from_id, moved_to_id) ON TABLE public.project_payments TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (moved_from_id, moved_to_id) ON TABLE public.money_operations TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (paused_from, paused_on, pause_reason) ON TABLE public.projects TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (id, org_id, absent_employee_id, substitute_employee_id, from_date, to_date, status, note,
  assigned_by, ended_at, ended_by, end_reason, created_by, updated_by, created_at, updated_at,
  version)
  ON TABLE public.employee_substitutions TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.employee_substitutions AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.employee_substitutions AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));--> statement-breakpoint
GRANT SELECT (id, org_id, contractor_id, name, title, phone, email, is_main, position, created_by, updated_by,
  created_at, updated_at, version)
  ON TABLE public.contractor_contacts TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.contractor_contacts AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.contractor_contacts AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));--> statement-breakpoint
GRANT SELECT (id, org_id, contractor_id, no, signed_on, ends_on, file_id, is_current, created_by, updated_by,
  created_at, updated_at, version)
  ON TABLE public.contractor_contracts TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.contractor_contracts AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.contractor_contracts AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));--> statement-breakpoint
GRANT SELECT (id, org_id, contractor_id, from_month, fields, created_by, created_at)
  ON TABLE public.contractor_info_months TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.contractor_info_months AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.contractor_info_months AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));--> statement-breakpoint
GRANT SELECT (id, org_id, contractor_id, month, fields, reports, status, reason, decided_at, decided_by,
  created_by, updated_by, created_at, updated_at, version)
  ON TABLE public.contractor_planned_changes TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.contractor_planned_changes AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.contractor_planned_changes AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));--> statement-breakpoint
ANALYZE public.contractor_contacts;--> statement-breakpoint
ANALYZE public.contractor_contracts;--> statement-breakpoint
ANALYZE public.contractor_info_months;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
