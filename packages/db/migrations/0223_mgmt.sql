-- «Учёт»: деньги фирмы, зарплата, закрытие месяца (ТЗ «Доработки 01.01.2027: управленческий учёт и зарплата»).
-- Одна миграция на весь пакет. Новые таблицы пустые; у прежних — столбцы с пустым значением (таблицы не
-- переписываются), `telegram_outbox`, `avg_wages`, `bonus_writeoffs`, `one_off_service_payments`, `project_payments`
-- проверяются одним проходом (до десятков тысяч строк — доли секунды; на рабочей базе не мерили). Исключительные
-- замки нужны и `audit_log` (политики, без чтения строк), поэтому ждём их не дольше 10 секунд: иначе за миграцией
-- встанет почти любое сохранение. Не дождалась — миграция отменяется целиком, её запускают снова.
-- Откат — новой миграцией, по порядку: политики `audit_log_pay_read`, `dm_admin_no_mgmt`, `dm_org_no_mgmt`,
-- `dm_org_no_mgmt_files`; триггеры `contractors_responsible_log_*`; таблицы firm_*, pay_*, month_closing*,
-- contractor_responsible_log; функции `app.pay_*`, `app.contractor_responsible_track`; тело `admin_avg_wage_save` из
-- 0185; добавленные столбцы; строки очереди `ma_slip`, `ma_due`, `ma_intern` и прежняя проверка видов. Прежние данные
-- миграция не меняет.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "firm_account_openings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"account_kind" text NOT NULL,
	"account_id" uuid,
	"account_label" text DEFAULT '' NOT NULL,
	"balance" bigint NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_account_openings_account_unique" UNIQUE NULLS NOT DISTINCT("org_id","account_kind","account_id"),
	CONSTRAINT "firm_account_openings_balance_check" CHECK (abs("firm_account_openings"."balance") <= 1000000000000),
	CONSTRAINT "firm_account_openings_account_check" CHECK ("firm_account_openings"."account_kind" in ('account', 'cash', 'owner') and ("firm_account_openings"."account_kind" = 'account') = ("firm_account_openings"."account_id" is not null) and char_length("firm_account_openings"."account_label") <= 200)
);
--> statement-breakpoint
ALTER TABLE "firm_account_openings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"hidden" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_categories_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "firm_categories_name_check" CHECK (char_length(btrim("firm_categories"."name")) > 0 and char_length("firm_categories"."name") <= 60),
	CONSTRAINT "firm_categories_code_check" CHECK ("firm_categories"."code" is null or "firm_categories"."code" = 'bank' or ("firm_categories"."code" in ('pay', 'paytax', 'intern', 'bonus') and not "firm_categories"."hidden"))
);
--> statement-breakpoint
ALTER TABLE "firm_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_expense_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"expense_id" uuid NOT NULL,
	"paid_on" date NOT NULL,
	"amount" bigint NOT NULL,
	"from_advance" boolean DEFAULT false NOT NULL,
	"account_kind" text,
	"account_id" uuid,
	"account_label" text DEFAULT '' NOT NULL,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_expense_payments_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "firm_expense_payments_amount_check" CHECK ("firm_expense_payments"."amount" > 0 and "firm_expense_payments"."amount" <= 1000000000000),
	CONSTRAINT "firm_expense_payments_account_check" CHECK ("firm_expense_payments"."from_advance" = ("firm_expense_payments"."account_kind" is null) and case when "firm_expense_payments"."account_kind" is null then "firm_expense_payments"."account_id" is null and "firm_expense_payments"."account_label" = '' else "firm_expense_payments"."account_kind" in ('account', 'cash', 'owner') and ("firm_expense_payments"."account_kind" = 'account') = ("firm_expense_payments"."account_id" is not null) and char_length("firm_expense_payments"."account_label") <= 200 end),
	CONSTRAINT "firm_expense_payments_delete_check" CHECK (("firm_expense_payments"."deleted_at" is null) = ("firm_expense_payments"."deleted_by" is null) and ("firm_expense_payments"."deleted_at" is null) = ("firm_expense_payments"."delete_reason" is null) and char_length(coalesce("firm_expense_payments"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "firm_expense_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"expense_date" date NOT NULL,
	"category_id" uuid NOT NULL,
	"supplier_id" uuid,
	"month" date NOT NULL,
	"amount" bigint NOT NULL,
	"due_date" date,
	"note" text DEFAULT '' NOT NULL,
	"spread" integer DEFAULT 1 NOT NULL,
	"old_debt" boolean DEFAULT false NOT NULL,
	"recurring_id" uuid,
	"recurring_key" text,
	"recurring_amount" bigint,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_expenses_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "firm_expenses_amount_check" CHECK ("firm_expenses"."amount" > 0 and "firm_expenses"."amount" <= 1000000000000),
	CONSTRAINT "firm_expenses_month_check" CHECK ("firm_expenses"."month" = date_trunc('month', "firm_expenses"."month")::date and "firm_expenses"."spread" between 1 and 12),
	CONSTRAINT "firm_expenses_note_check" CHECK (char_length("firm_expenses"."note") <= 500),
	CONSTRAINT "firm_expenses_recurring_check" CHECK (("firm_expenses"."recurring_id" is null) = ("firm_expenses"."recurring_key" is null) and ("firm_expenses"."recurring_key" is null or "firm_expenses"."recurring_key" ~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$')),
	CONSTRAINT "firm_expenses_delete_check" CHECK (("firm_expenses"."deleted_at" is null) = ("firm_expenses"."deleted_by" is null) and ("firm_expenses"."deleted_at" is null) = ("firm_expenses"."delete_reason" is null) and char_length(coalesce("firm_expenses"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "firm_expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"kind" text NOT NULL,
	"moved_on" date NOT NULL,
	"account_kind" text NOT NULL,
	"account_id" uuid,
	"account_label" text DEFAULT '' NOT NULL,
	"to_account_kind" text,
	"to_account_id" uuid,
	"to_account_label" text DEFAULT '' NOT NULL,
	"amount" bigint NOT NULL,
	"fee" bigint DEFAULT 0 NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"recurring_id" uuid,
	"recurring_key" text,
	"recurring_amount" bigint,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_moves_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "firm_moves_kind_check" CHECK ("firm_moves"."kind" in ('tr', 'own+', 'own-', 'loan+', 'loan-', 'inc')),
	CONSTRAINT "firm_moves_amount_check" CHECK ("firm_moves"."amount" > 0 and "firm_moves"."amount" <= 1000000000000 and "firm_moves"."fee" >= 0 and "firm_moves"."fee" <= 1000000000000 and ("firm_moves"."kind" = 'tr' or "firm_moves"."fee" = 0)),
	CONSTRAINT "firm_moves_account_check" CHECK ("firm_moves"."account_kind" in ('account', 'cash', 'owner') and ("firm_moves"."account_kind" = 'account') = ("firm_moves"."account_id" is not null) and char_length("firm_moves"."account_label") <= 200),
	CONSTRAINT "firm_moves_to_check" CHECK (("firm_moves"."kind" = 'tr') = ("firm_moves"."to_account_kind" is not null) and case when "firm_moves"."to_account_kind" is null then "firm_moves"."to_account_id" is null and "firm_moves"."to_account_label" = '' else "firm_moves"."to_account_kind" in ('account', 'cash', 'owner') and ("firm_moves"."to_account_kind" = 'account') = ("firm_moves"."to_account_id" is not null) and char_length("firm_moves"."to_account_label") <= 200 end and ("firm_moves"."to_account_kind" is null or ("firm_moves"."account_kind", "firm_moves"."account_id") is distinct from ("firm_moves"."to_account_kind", "firm_moves"."to_account_id"))),
	CONSTRAINT "firm_moves_note_check" CHECK (char_length("firm_moves"."note") <= 500),
	CONSTRAINT "firm_moves_recurring_check" CHECK (("firm_moves"."recurring_id" is null) = ("firm_moves"."recurring_key" is null) and ("firm_moves"."recurring_key" is null or "firm_moves"."recurring_key" ~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$')),
	CONSTRAINT "firm_moves_delete_check" CHECK (("firm_moves"."deleted_at" is null) = ("firm_moves"."deleted_by" is null) and ("firm_moves"."deleted_at" is null) = ("firm_moves"."delete_reason" is null) and char_length(coalesce("firm_moves"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "firm_moves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_plan" (
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"month" date NOT NULL,
	"category_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_plan_org_id_month_category_id_pk" PRIMARY KEY("org_id","month","category_id"),
	CONSTRAINT "firm_plan_check" CHECK ("firm_plan"."month" = date_trunc('month', "firm_plan"."month")::date and "firm_plan"."amount" >= 0 and "firm_plan"."amount" <= 1000000000000)
);
--> statement-breakpoint
ALTER TABLE "firm_plan" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"account_kind" text NOT NULL,
	"account_id" uuid,
	"account_label" text DEFAULT '' NOT NULL,
	"on_date" date NOT NULL,
	"bank_balance" bigint NOT NULL,
	"difference" bigint NOT NULL,
	"request_key" uuid,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_reconciliations_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "firm_reconciliations_account_check" CHECK ("firm_reconciliations"."account_kind" in ('account', 'cash', 'owner') and ("firm_reconciliations"."account_kind" = 'account') = ("firm_reconciliations"."account_id" is not null) and char_length("firm_reconciliations"."account_label") <= 200),
	CONSTRAINT "firm_reconciliations_amount_check" CHECK (abs("firm_reconciliations"."bank_balance") <= 1000000000000)
);
--> statement-breakpoint
ALTER TABLE "firm_reconciliations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_recurring" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"direction" text NOT NULL,
	"frequency" text NOT NULL,
	"from_month" date,
	"day" integer,
	"start_date" date,
	"until" date,
	"amount" bigint NOT NULL,
	"estimated" boolean DEFAULT false NOT NULL,
	"category_id" uuid,
	"move_kind" text,
	"supplier_id" uuid,
	"account_kind" text,
	"account_id" uuid,
	"account_label" text DEFAULT '' NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"skipped" text[] DEFAULT '{}' NOT NULL,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_recurring_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "firm_recurring_kind_check" CHECK ("firm_recurring"."direction" in ('in', 'out') and "firm_recurring"."frequency" in ('once', 'd', 'w', 'm', 'q', 'y') and num_nonnulls("firm_recurring"."category_id", "firm_recurring"."move_kind") = 1 and ("firm_recurring"."move_kind" is null or "firm_recurring"."move_kind" in ('own+', 'own-', 'loan+', 'loan-', 'inc')) and ("firm_recurring"."direction" = 'in') = ("firm_recurring"."move_kind" is not null and "firm_recurring"."move_kind" in ('own+', 'loan+', 'inc'))),
	CONSTRAINT "firm_recurring_when_check" CHECK (case when "firm_recurring"."frequency" in ('m', 'q', 'y') then "firm_recurring"."from_month" is not null and "firm_recurring"."from_month" = date_trunc('month', "firm_recurring"."from_month")::date and "firm_recurring"."day" is not null and "firm_recurring"."day" between 1 and 31 and "firm_recurring"."start_date" is null else "firm_recurring"."start_date" is not null and "firm_recurring"."from_month" is null and "firm_recurring"."day" is null end),
	CONSTRAINT "firm_recurring_amount_check" CHECK ("firm_recurring"."amount" <= 1000000000000 and ("firm_recurring"."amount" > 0 or ("firm_recurring"."amount" = 0 and "firm_recurring"."estimated"))),
	CONSTRAINT "firm_recurring_account_check" CHECK (case when "firm_recurring"."account_kind" is null then "firm_recurring"."account_id" is null and "firm_recurring"."account_label" = '' else "firm_recurring"."account_kind" in ('account', 'cash', 'owner') and ("firm_recurring"."account_kind" = 'account') = ("firm_recurring"."account_id" is not null) and char_length("firm_recurring"."account_label") <= 200 end),
	CONSTRAINT "firm_recurring_text_check" CHECK (char_length("firm_recurring"."name") <= 60 and char_length("firm_recurring"."note") <= 500 and cardinality("firm_recurring"."skipped") <= 1000),
	CONSTRAINT "firm_recurring_delete_check" CHECK (("firm_recurring"."deleted_at" is null) = ("firm_recurring"."deleted_by" is null) and ("firm_recurring"."deleted_at" is null) = ("firm_recurring"."delete_reason" is null) and char_length(coalesce("firm_recurring"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "firm_recurring" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_settings" (
	"org_id" uuid PRIMARY KEY DEFAULT app.current_org_id() NOT NULL,
	"since" date,
	"tariff" text DEFAULT 'spino' NOT NULL,
	"methods" jsonb,
	"pay_day" integer DEFAULT 5 NOT NULL,
	"steps" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_settings_since_check" CHECK ("firm_settings"."since" is null or "firm_settings"."since" = date_trunc('month', "firm_settings"."since")::date),
	CONSTRAINT "firm_settings_pay_day_check" CHECK ("firm_settings"."pay_day" between 1 and 31),
	CONSTRAINT "firm_settings_json_check" CHECK (("firm_settings"."methods" is null or jsonb_typeof("firm_settings"."methods") = 'object') and jsonb_typeof("firm_settings"."steps") = 'object' and char_length("firm_settings"."tariff") between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "firm_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "firm_suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"name" text NOT NULL,
	"inn" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"requisites" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "firm_suppliers_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "firm_suppliers_text_check" CHECK (char_length(btrim("firm_suppliers"."name")) > 0 and char_length("firm_suppliers"."name") <= 200 and "firm_suppliers"."inn" ~ '^([0-9]{14})?$' and char_length("firm_suppliers"."phone") <= 60 and char_length("firm_suppliers"."requisites") <= 500 and char_length("firm_suppliers"."note") <= 500),
	CONSTRAINT "firm_suppliers_delete_check" CHECK (("firm_suppliers"."deleted_at" is null) = ("firm_suppliers"."deleted_by" is null) and ("firm_suppliers"."deleted_at" is null) = ("firm_suppliers"."delete_reason" is null) and char_length(coalesce("firm_suppliers"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "firm_suppliers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_absences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"kind" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"sick_amount" bigint,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_absences_person_check" CHECK (num_nonnulls("pay_absences"."employee_id", "pay_absences"."worker_id") = 1),
	CONSTRAINT "pay_absences_check" CHECK ("pay_absences"."kind" in ('vac', 'sick', 'free') and "pay_absences"."from_date" <= "pay_absences"."to_date" and ("pay_absences"."sick_amount" is null or ("pay_absences"."kind" = 'sick' and "pay_absences"."sick_amount" between 0 and 1000000000000))),
	CONSTRAINT "pay_absences_delete_check" CHECK (("pay_absences"."deleted_at" is null) = ("pay_absences"."deleted_by" is null) and ("pay_absences"."deleted_at" is null) = ("pay_absences"."delete_reason" is null) and char_length(coalesce("pay_absences"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_absences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_dismissals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"dismissed_on" date NOT NULL,
	"compensation_days" numeric(6, 2) DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_dismissals_person_check" CHECK (num_nonnulls("pay_dismissals"."employee_id", "pay_dismissals"."worker_id") = 1),
	CONSTRAINT "pay_dismissals_check" CHECK ("pay_dismissals"."compensation_days" between 0 and 1000),
	CONSTRAINT "pay_dismissals_delete_check" CHECK (("pay_dismissals"."deleted_at" is null) = ("pay_dismissals"."deleted_by" is null) and ("pay_dismissals"."deleted_at" is null) = ("pay_dismissals"."delete_reason" is null) and char_length(coalesce("pay_dismissals"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_dismissals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_list_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"list_id" uuid NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"amount" bigint NOT NULL,
	"off" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pay_list_rows_person_unique" UNIQUE("list_id","person_id"),
	CONSTRAINT "pay_list_rows_person_check" CHECK (num_nonnulls("pay_list_rows"."employee_id", "pay_list_rows"."worker_id") = 1),
	CONSTRAINT "pay_list_rows_amount_check" CHECK ("pay_list_rows"."amount" between 0 and 1000000000000)
);
--> statement-breakpoint
ALTER TABLE "pay_list_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"month" date NOT NULL,
	"kind" text NOT NULL,
	"account_kind" text NOT NULL,
	"account_id" uuid,
	"account_label" text DEFAULT '' NOT NULL,
	"paid_on" date NOT NULL,
	"percent" integer,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_lists_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "pay_lists_check" CHECK ("pay_lists"."month" = date_trunc('month', "pay_lists"."month")::date and "pay_lists"."kind" in ('adv', 'pay') and ("pay_lists"."percent" is null or ("pay_lists"."kind" = 'adv' and "pay_lists"."percent" between 1 and 100))),
	CONSTRAINT "pay_lists_account_check" CHECK ("pay_lists"."account_kind" in ('account', 'cash', 'owner') and ("pay_lists"."account_kind" = 'account') = ("pay_lists"."account_id" is not null) and char_length("pay_lists"."account_label") <= 200),
	CONSTRAINT "pay_lists_delete_check" CHECK (("pay_lists"."deleted_at" is null) = ("pay_lists"."deleted_by" is null) and ("pay_lists"."deleted_at" is null) = ("pay_lists"."delete_reason" is null) and char_length(coalesce("pay_lists"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_lists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_openings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"ytd_gross" bigint DEFAULT 0 NOT NULL,
	"ytd_social" bigint DEFAULT 0 NOT NULL,
	"ytd_tax" bigint DEFAULT 0 NOT NULL,
	"vacation_left" numeric(6, 2),
	"average_earnings" bigint,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_openings_person_unique" UNIQUE("person_id"),
	CONSTRAINT "pay_openings_person_check" CHECK (num_nonnulls("pay_openings"."employee_id", "pay_openings"."worker_id") = 1),
	CONSTRAINT "pay_openings_check" CHECK ("pay_openings"."ytd_gross" between 0 and 1000000000000 and "pay_openings"."ytd_social" between 0 and 1000000000000 and "pay_openings"."ytd_tax" between 0 and 1000000000000 and coalesce("pay_openings"."average_earnings", 0) between 0 and 1000000000000 and coalesce("pay_openings"."vacation_left", 0) between -366 and 1000)
);
--> statement-breakpoint
ALTER TABLE "pay_openings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_outs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"list_id" uuid,
	"month" date NOT NULL,
	"kind" text NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"amount" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"account_kind" text NOT NULL,
	"account_id" uuid,
	"account_label" text DEFAULT '' NOT NULL,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_outs_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "pay_outs_person_check" CHECK (num_nonnulls("pay_outs"."employee_id", "pay_outs"."worker_id") = 1),
	CONSTRAINT "pay_outs_check" CHECK ("pay_outs"."month" = date_trunc('month', "pay_outs"."month")::date and "pay_outs"."kind" in ('adv', 'pay') and "pay_outs"."amount" > 0 and "pay_outs"."amount" <= 1000000000000),
	CONSTRAINT "pay_outs_account_check" CHECK ("pay_outs"."account_kind" in ('account', 'cash', 'owner') and ("pay_outs"."account_kind" = 'account') = ("pay_outs"."account_id" is not null) and char_length("pay_outs"."account_label") <= 200),
	CONSTRAINT "pay_outs_delete_check" CHECK (("pay_outs"."deleted_at" is null) = ("pay_outs"."deleted_by" is null) and ("pay_outs"."deleted_at" is null) = ("pay_outs"."delete_reason" is null) and char_length(coalesce("pay_outs"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_outs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_premiums" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"month" date NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"every_month" boolean DEFAULT false NOT NULL,
	"until_month" date,
	"correction" boolean DEFAULT false NOT NULL,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_premiums_person_check" CHECK (num_nonnulls("pay_premiums"."employee_id", "pay_premiums"."worker_id") = 1),
	CONSTRAINT "pay_premiums_check" CHECK ("pay_premiums"."month" = date_trunc('month', "pay_premiums"."month")::date and "pay_premiums"."amount" <> 0 and abs("pay_premiums"."amount") <= 1000000000000 and char_length(btrim("pay_premiums"."reason")) > 0 and char_length("pay_premiums"."reason") <= 500 and ("pay_premiums"."until_month" is null or ("pay_premiums"."every_month" and "pay_premiums"."until_month" = date_trunc('month', "pay_premiums"."until_month")::date and "pay_premiums"."until_month" >= "pay_premiums"."month"))),
	CONSTRAINT "pay_premiums_delete_check" CHECK (("pay_premiums"."deleted_at" is null) = ("pay_premiums"."deleted_by" is null) and ("pay_premiums"."deleted_at" is null) = ("pay_premiums"."delete_reason" is null) and char_length(coalesce("pay_premiums"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_premiums" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_sheet_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"sheet_id" uuid NOT NULL,
	"variant" text DEFAULT 'current' NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"report_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"back" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	CONSTRAINT "pay_sheet_reports_row_unique" UNIQUE("sheet_id","variant","person_id","report_id","back"),
	CONSTRAINT "pay_sheet_reports_person_check" CHECK (num_nonnulls("pay_sheet_reports"."employee_id", "pay_sheet_reports"."worker_id") = 1),
	CONSTRAINT "pay_sheet_reports_check" CHECK ("pay_sheet_reports"."variant" in ('current', 'fix') and "pay_sheet_reports"."amount" >= 0 and "pay_sheet_reports"."amount" <= 1000000000000 and (not "pay_sheet_reports"."active" or (not "pay_sheet_reports"."back" and "pay_sheet_reports"."variant" = 'current')))
);
--> statement-breakpoint
ALTER TABLE "pay_sheet_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_sheet_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"sheet_id" uuid NOT NULL,
	"variant" text DEFAULT 'current' NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"person_name" text NOT NULL,
	"kind" text NOT NULL,
	"position" text DEFAULT '' NOT NULL,
	"lines" jsonb NOT NULL,
	"gross" bigint NOT NULL,
	"social" bigint NOT NULL,
	"tax" bigint NOT NULL,
	"net" bigint NOT NULL,
	"firm_social" bigint NOT NULL,
	"tax_top_up" bigint NOT NULL,
	"cost" bigint NOT NULL,
	"deduction" bigint NOT NULL,
	"average" bigint DEFAULT 0 NOT NULL,
	"average_applied" boolean DEFAULT false NOT NULL,
	"tax_base" bigint DEFAULT 0 NOT NULL,
	"sick" bigint DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pay_sheet_rows_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "pay_sheet_rows_person_unique" UNIQUE("sheet_id","variant","person_id"),
	CONSTRAINT "pay_sheet_rows_person_check" CHECK (num_nonnulls("pay_sheet_rows"."employee_id", "pay_sheet_rows"."worker_id") = 1),
	CONSTRAINT "pay_sheet_rows_check" CHECK ("pay_sheet_rows"."variant" in ('current', 'fix') and "pay_sheet_rows"."kind" in ('td', 'sov', 'ip', 'st') and jsonb_typeof("pay_sheet_rows"."lines") = 'array' and greatest(abs("pay_sheet_rows"."gross"), abs("pay_sheet_rows"."social"), abs("pay_sheet_rows"."tax"), abs("pay_sheet_rows"."net"), abs("pay_sheet_rows"."firm_social"), abs("pay_sheet_rows"."tax_top_up"), abs("pay_sheet_rows"."cost"), abs("pay_sheet_rows"."deduction"), abs("pay_sheet_rows"."average"), abs("pay_sheet_rows"."tax_base"), abs("pay_sheet_rows"."sick")) <= 1000000000000)
);
--> statement-breakpoint
ALTER TABLE "pay_sheet_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"month" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"accrued_on" date,
	"calculated_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"rates" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fix_at" timestamp with time zone,
	"fix_by" uuid,
	"fix_reason" text,
	"fix_count" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_sheets_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "pay_sheets_check" CHECK ("pay_sheets"."month" = date_trunc('month', "pay_sheets"."month")::date and "pay_sheets"."status" in ('draft', 'ok') and ("pay_sheets"."status" = 'ok') = ("pay_sheets"."approved_at" is not null) and ("pay_sheets"."fix_at" is null or "pay_sheets"."status" = 'ok') and ("pay_sheets"."fix_at" is null) = ("pay_sheets"."fix_reason" is null) and char_length(coalesce("pay_sheets"."fix_reason", '')) <= 500 and jsonb_typeof("pay_sheets"."config") = 'object' and jsonb_typeof("pay_sheets"."rates") = 'object'),
	CONSTRAINT "pay_sheets_delete_check" CHECK (("pay_sheets"."deleted_at" is null) = ("pay_sheets"."deleted_by" is null) and ("pay_sheets"."deleted_at" is null) = ("pay_sheets"."delete_reason" is null) and char_length(coalesce("pay_sheets"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_sheets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_tax_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"month" date NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"account_kind" text NOT NULL,
	"account_id" uuid,
	"account_label" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_tax_payments_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "pay_tax_payments_check" CHECK ("pay_tax_payments"."month" = date_trunc('month', "pay_tax_payments"."month")::date and "pay_tax_payments"."kind" in ('soc', 'tax') and "pay_tax_payments"."amount" > 0 and "pay_tax_payments"."amount" <= 1000000000000 and char_length("pay_tax_payments"."note") <= 500),
	CONSTRAINT "pay_tax_payments_account_check" CHECK ("pay_tax_payments"."account_kind" in ('account', 'cash', 'owner') and ("pay_tax_payments"."account_kind" = 'account') = ("pay_tax_payments"."account_id" is not null) and char_length("pay_tax_payments"."account_label") <= 200),
	CONSTRAINT "pay_tax_payments_delete_check" CHECK (("pay_tax_payments"."deleted_at" is null) = ("pay_tax_payments"."deleted_by" is null) and ("pay_tax_payments"."deleted_at" is null) = ("pay_tax_payments"."delete_reason" is null) and char_length(coalesce("pay_tax_payments"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_tax_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"from_date" date NOT NULL,
	"kind" text NOT NULL,
	"position" text DEFAULT '' NOT NULL,
	"hired_on" date NOT NULL,
	"rate" numeric(4, 2) DEFAULT 1 NOT NULL,
	"extra_deduction" bigint DEFAULT 0 NOT NULL,
	"no_avg" boolean DEFAULT false NOT NULL,
	"methods" jsonb NOT NULL,
	"internship_until" date,
	"contract_number" text DEFAULT '' NOT NULL,
	"contract_date" date,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_terms_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "pay_terms_person_check" CHECK (num_nonnulls("pay_terms"."employee_id", "pay_terms"."worker_id") = 1),
	CONSTRAINT "pay_terms_check" CHECK ("pay_terms"."kind" in ('td', 'sov', 'ip', 'st') and "pay_terms"."rate" > 0 and "pay_terms"."rate" <= 2 and "pay_terms"."extra_deduction" >= 0 and "pay_terms"."extra_deduction" <= 1000000000000 and jsonb_typeof("pay_terms"."methods") = 'object' and char_length("pay_terms"."position") <= 200 and char_length("pay_terms"."contract_number") <= 60),
	CONSTRAINT "pay_terms_delete_check" CHECK (("pay_terms"."deleted_at" is null) = ("pay_terms"."deleted_by" is null) and ("pay_terms"."deleted_at" is null) = ("pay_terms"."delete_reason" is null) and char_length(coalesce("pay_terms"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_terms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_timesheet_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"day" date NOT NULL,
	"hours" numeric(4, 2) NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_timesheet_days_person_day_unique" UNIQUE("person_id","day"),
	CONSTRAINT "pay_timesheet_days_person_check" CHECK (num_nonnulls("pay_timesheet_days"."employee_id", "pay_timesheet_days"."worker_id") = 1),
	CONSTRAINT "pay_timesheet_days_hours_check" CHECK ("pay_timesheet_days"."hours" between 0 and 24)
);
--> statement-breakpoint
ALTER TABLE "pay_timesheet_days" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_withholdings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"employee_id" uuid,
	"worker_id" uuid,
	"person_id" uuid GENERATED ALWAYS AS (coalesce(employee_id, worker_id)) STORED NOT NULL,
	"overpaid_month" date NOT NULL,
	"month" date NOT NULL,
	"reason" text NOT NULL,
	"paid_on" date,
	"undisputed" boolean DEFAULT false NOT NULL,
	"amount" bigint NOT NULL,
	"request_key" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_withholdings_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "pay_withholdings_person_check" CHECK (num_nonnulls("pay_withholdings"."employee_id", "pay_withholdings"."worker_id") = 1),
	CONSTRAINT "pay_withholdings_check" CHECK ("pay_withholdings"."month" = date_trunc('month', "pay_withholdings"."month")::date and "pay_withholdings"."overpaid_month" = date_trunc('month', "pay_withholdings"."overpaid_month")::date and "pay_withholdings"."overpaid_month" <= "pay_withholdings"."month" and "pay_withholdings"."reason" in ('error', 'advance') and "pay_withholdings"."amount" > 0 and "pay_withholdings"."amount" <= 1000000000000 and ("pay_withholdings"."reason" <> 'error' or ("pay_withholdings"."paid_on" is not null and "pay_withholdings"."undisputed"))),
	CONSTRAINT "pay_withholdings_delete_check" CHECK (("pay_withholdings"."deleted_at" is null) = ("pay_withholdings"."deleted_by" is null) and ("pay_withholdings"."deleted_at" is null) = ("pay_withholdings"."delete_reason" is null) and char_length(coalesce("pay_withholdings"."delete_reason", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_withholdings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_workers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"name" text NOT NULL,
	"requisites" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_workers_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "pay_workers_text_check" CHECK (char_length(btrim("pay_workers"."name")) > 0 and char_length("pay_workers"."name") <= 200 and char_length("pay_workers"."requisites") <= 500)
);
--> statement-breakpoint
ALTER TABLE "pay_workers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contractor_responsible_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"contractor_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"employee_id" uuid,
	"previous_employee_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contractor_responsible_log_day_unique" UNIQUE("contractor_id","from_date")
);
--> statement-breakpoint
ALTER TABLE "contractor_responsible_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "month_closing_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"closing_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"section" text,
	"reason" text DEFAULT '' NOT NULL,
	"totals" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "month_closing_events_kind_check" CHECK ("month_closing_events"."kind" in ('closed', 'reopened', 'section_open', 'section_shut', 'totals_accepted') and ("month_closing_events"."section" is not null) = ("month_closing_events"."kind" in ('section_open', 'section_shut')) and ("month_closing_events"."section" is null or "month_closing_events"."section" in ('ops', 'fin', 'fee', 'pay', 'rep', 'task', 'kpi', 'cp'))),
	CONSTRAINT "month_closing_events_reason_check" CHECK (char_length("month_closing_events"."reason") <= 500 and ("month_closing_events"."kind" not in ('reopened', 'section_open') or char_length(btrim("month_closing_events"."reason")) > 0))
);
--> statement-breakpoint
ALTER TABLE "month_closing_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "month_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"month" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"access" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"totals" jsonb,
	"moved_task_ids" uuid[] DEFAULT '{}' NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "month_closings_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "month_closings_org_month_unique" UNIQUE("org_id","month"),
	CONSTRAINT "month_closings_month_check" CHECK ("month_closings"."month" = date_trunc('month', "month_closings"."month")::date),
	CONSTRAINT "month_closings_status_check" CHECK ("month_closings"."status" in ('draft', 'closed', 'reopened') and ("month_closings"."status" <> 'closed' or ("month_closings"."closed_at" is not null and "month_closings"."totals" is not null))),
	CONSTRAINT "month_closings_json_check" CHECK (jsonb_typeof("month_closings"."access") = 'object' and ("month_closings"."totals" is null or jsonb_typeof("month_closings"."totals") = 'object'))
);
--> statement-breakpoint
ALTER TABLE "month_closings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "telegram_outbox" DROP CONSTRAINT "telegram_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "avg_wages" DROP CONSTRAINT "avg_wages_amount_check";--> statement-breakpoint
ALTER TABLE "avg_wages" ADD COLUMN "full_amount" bigint;--> statement-breakpoint
ALTER TABLE "bonus_writeoffs" ADD COLUMN "account_kind" text;--> statement-breakpoint
ALTER TABLE "bonus_writeoffs" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "bonus_writeoffs" ADD COLUMN "account_label" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD COLUMN "account_kind" text;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD COLUMN "account_label" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_payments" ADD COLUMN "account_kind" text;--> statement-breakpoint
ALTER TABLE "project_payments" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "project_payments" ADD COLUMN "account_label" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "firm_account_openings" ADD CONSTRAINT "firm_account_openings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_account_openings" ADD CONSTRAINT "firm_account_openings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_account_openings" ADD CONSTRAINT "firm_account_openings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_categories" ADD CONSTRAINT "firm_categories_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_categories" ADD CONSTRAINT "firm_categories_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_categories" ADD CONSTRAINT "firm_categories_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expense_payments" ADD CONSTRAINT "firm_expense_payments_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expense_payments" ADD CONSTRAINT "firm_expense_payments_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expense_payments" ADD CONSTRAINT "firm_expense_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expense_payments" ADD CONSTRAINT "firm_expense_payments_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expense_payments" ADD CONSTRAINT "firm_expense_payments_expense_fk" FOREIGN KEY ("expense_id","org_id") REFERENCES "public"."firm_expenses"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expenses" ADD CONSTRAINT "firm_expenses_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expenses" ADD CONSTRAINT "firm_expenses_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expenses" ADD CONSTRAINT "firm_expenses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expenses" ADD CONSTRAINT "firm_expenses_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expenses" ADD CONSTRAINT "firm_expenses_category_fk" FOREIGN KEY ("category_id","org_id") REFERENCES "public"."firm_categories"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expenses" ADD CONSTRAINT "firm_expenses_supplier_fk" FOREIGN KEY ("supplier_id","org_id") REFERENCES "public"."firm_suppliers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_expenses" ADD CONSTRAINT "firm_expenses_recurring_fk" FOREIGN KEY ("recurring_id","org_id") REFERENCES "public"."firm_recurring"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_moves" ADD CONSTRAINT "firm_moves_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_moves" ADD CONSTRAINT "firm_moves_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_moves" ADD CONSTRAINT "firm_moves_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_moves" ADD CONSTRAINT "firm_moves_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_moves" ADD CONSTRAINT "firm_moves_recurring_fk" FOREIGN KEY ("recurring_id","org_id") REFERENCES "public"."firm_recurring"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_plan" ADD CONSTRAINT "firm_plan_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_plan" ADD CONSTRAINT "firm_plan_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_plan" ADD CONSTRAINT "firm_plan_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_plan" ADD CONSTRAINT "firm_plan_category_fk" FOREIGN KEY ("category_id","org_id") REFERENCES "public"."firm_categories"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_reconciliations" ADD CONSTRAINT "firm_reconciliations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_reconciliations" ADD CONSTRAINT "firm_reconciliations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_reconciliations" ADD CONSTRAINT "firm_reconciliations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_recurring" ADD CONSTRAINT "firm_recurring_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_recurring" ADD CONSTRAINT "firm_recurring_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_recurring" ADD CONSTRAINT "firm_recurring_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_recurring" ADD CONSTRAINT "firm_recurring_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_recurring" ADD CONSTRAINT "firm_recurring_category_fk" FOREIGN KEY ("category_id","org_id") REFERENCES "public"."firm_categories"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_recurring" ADD CONSTRAINT "firm_recurring_supplier_fk" FOREIGN KEY ("supplier_id","org_id") REFERENCES "public"."firm_suppliers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_settings" ADD CONSTRAINT "firm_settings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_settings" ADD CONSTRAINT "firm_settings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_settings" ADD CONSTRAINT "firm_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_suppliers" ADD CONSTRAINT "firm_suppliers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_suppliers" ADD CONSTRAINT "firm_suppliers_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_suppliers" ADD CONSTRAINT "firm_suppliers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_suppliers" ADD CONSTRAINT "firm_suppliers_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_absences" ADD CONSTRAINT "pay_absences_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_absences" ADD CONSTRAINT "pay_absences_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_absences" ADD CONSTRAINT "pay_absences_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_absences" ADD CONSTRAINT "pay_absences_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_absences" ADD CONSTRAINT "pay_absences_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_absences" ADD CONSTRAINT "pay_absences_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_dismissals" ADD CONSTRAINT "pay_dismissals_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_dismissals" ADD CONSTRAINT "pay_dismissals_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_dismissals" ADD CONSTRAINT "pay_dismissals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_dismissals" ADD CONSTRAINT "pay_dismissals_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_dismissals" ADD CONSTRAINT "pay_dismissals_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_dismissals" ADD CONSTRAINT "pay_dismissals_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_list_rows" ADD CONSTRAINT "pay_list_rows_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_list_rows" ADD CONSTRAINT "pay_list_rows_list_fk" FOREIGN KEY ("list_id","org_id") REFERENCES "public"."pay_lists"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_list_rows" ADD CONSTRAINT "pay_list_rows_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_list_rows" ADD CONSTRAINT "pay_list_rows_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_lists" ADD CONSTRAINT "pay_lists_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_lists" ADD CONSTRAINT "pay_lists_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_lists" ADD CONSTRAINT "pay_lists_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_lists" ADD CONSTRAINT "pay_lists_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_openings" ADD CONSTRAINT "pay_openings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_openings" ADD CONSTRAINT "pay_openings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_openings" ADD CONSTRAINT "pay_openings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_openings" ADD CONSTRAINT "pay_openings_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_openings" ADD CONSTRAINT "pay_openings_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_outs" ADD CONSTRAINT "pay_outs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_outs" ADD CONSTRAINT "pay_outs_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_outs" ADD CONSTRAINT "pay_outs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_outs" ADD CONSTRAINT "pay_outs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_outs" ADD CONSTRAINT "pay_outs_list_fk" FOREIGN KEY ("list_id","org_id") REFERENCES "public"."pay_lists"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_outs" ADD CONSTRAINT "pay_outs_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_outs" ADD CONSTRAINT "pay_outs_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_premiums" ADD CONSTRAINT "pay_premiums_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_premiums" ADD CONSTRAINT "pay_premiums_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_premiums" ADD CONSTRAINT "pay_premiums_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_premiums" ADD CONSTRAINT "pay_premiums_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_premiums" ADD CONSTRAINT "pay_premiums_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_premiums" ADD CONSTRAINT "pay_premiums_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_reports" ADD CONSTRAINT "pay_sheet_reports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_reports" ADD CONSTRAINT "pay_sheet_reports_sheet_fk" FOREIGN KEY ("sheet_id","org_id") REFERENCES "public"."pay_sheets"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_reports" ADD CONSTRAINT "pay_sheet_reports_report_fk" FOREIGN KEY ("report_id","org_id") REFERENCES "public"."reports"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_reports" ADD CONSTRAINT "pay_sheet_reports_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_reports" ADD CONSTRAINT "pay_sheet_reports_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_rows" ADD CONSTRAINT "pay_sheet_rows_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_rows" ADD CONSTRAINT "pay_sheet_rows_sheet_fk" FOREIGN KEY ("sheet_id","org_id") REFERENCES "public"."pay_sheets"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_rows" ADD CONSTRAINT "pay_sheet_rows_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheet_rows" ADD CONSTRAINT "pay_sheet_rows_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_fix_by_users_id_fk" FOREIGN KEY ("fix_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_tax_payments" ADD CONSTRAINT "pay_tax_payments_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_tax_payments" ADD CONSTRAINT "pay_tax_payments_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_tax_payments" ADD CONSTRAINT "pay_tax_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_tax_payments" ADD CONSTRAINT "pay_tax_payments_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_terms" ADD CONSTRAINT "pay_terms_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_terms" ADD CONSTRAINT "pay_terms_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_terms" ADD CONSTRAINT "pay_terms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_terms" ADD CONSTRAINT "pay_terms_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_terms" ADD CONSTRAINT "pay_terms_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_terms" ADD CONSTRAINT "pay_terms_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_timesheet_days" ADD CONSTRAINT "pay_timesheet_days_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_timesheet_days" ADD CONSTRAINT "pay_timesheet_days_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_timesheet_days" ADD CONSTRAINT "pay_timesheet_days_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_timesheet_days" ADD CONSTRAINT "pay_timesheet_days_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_withholdings" ADD CONSTRAINT "pay_withholdings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_withholdings" ADD CONSTRAINT "pay_withholdings_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_withholdings" ADD CONSTRAINT "pay_withholdings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_withholdings" ADD CONSTRAINT "pay_withholdings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_withholdings" ADD CONSTRAINT "pay_withholdings_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_withholdings" ADD CONSTRAINT "pay_withholdings_worker_fk" FOREIGN KEY ("worker_id","org_id") REFERENCES "public"."pay_workers"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_workers" ADD CONSTRAINT "pay_workers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_workers" ADD CONSTRAINT "pay_workers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_workers" ADD CONSTRAINT "pay_workers_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_responsible_log" ADD CONSTRAINT "contractor_responsible_log_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_responsible_log" ADD CONSTRAINT "contractor_responsible_log_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_responsible_log" ADD CONSTRAINT "contractor_responsible_log_employee_fk" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_responsible_log" ADD CONSTRAINT "contractor_responsible_log_previous_fk" FOREIGN KEY ("previous_employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_closing_events" ADD CONSTRAINT "month_closing_events_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_closing_events" ADD CONSTRAINT "month_closing_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_closing_events" ADD CONSTRAINT "month_closing_events_closing_fk" FOREIGN KEY ("closing_id","org_id") REFERENCES "public"."month_closings"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_closings" ADD CONSTRAINT "month_closings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_closings" ADD CONSTRAINT "month_closings_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_closings" ADD CONSTRAINT "month_closings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_closings" ADD CONSTRAINT "month_closings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "firm_categories_name_key" ON "firm_categories" USING btree ("org_id",lower(btrim("name")));--> statement-breakpoint
CREATE UNIQUE INDEX "firm_categories_code_key" ON "firm_categories" USING btree ("org_id","code") WHERE "firm_categories"."code" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "firm_expense_payments_request_key" ON "firm_expense_payments" USING btree ("org_id","request_key") WHERE "firm_expense_payments"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "firm_expense_payments_expense_idx" ON "firm_expense_payments" USING btree ("expense_id");--> statement-breakpoint
CREATE INDEX "firm_expense_payments_date_idx" ON "firm_expense_payments" USING btree ("org_id","paid_on");--> statement-breakpoint
CREATE UNIQUE INDEX "firm_expenses_recurring_key" ON "firm_expenses" USING btree ("recurring_id","recurring_key") WHERE "firm_expenses"."recurring_id" is not null and "firm_expenses"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "firm_expenses_request_key" ON "firm_expenses" USING btree ("org_id","request_key") WHERE "firm_expenses"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "firm_expenses_month_idx" ON "firm_expenses" USING btree ("org_id","month");--> statement-breakpoint
CREATE INDEX "firm_expenses_supplier_idx" ON "firm_expenses" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "firm_expenses_category_idx" ON "firm_expenses" USING btree ("category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "firm_moves_recurring_key" ON "firm_moves" USING btree ("recurring_id","recurring_key") WHERE "firm_moves"."recurring_id" is not null and "firm_moves"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "firm_moves_request_key" ON "firm_moves" USING btree ("org_id","request_key") WHERE "firm_moves"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "firm_moves_date_idx" ON "firm_moves" USING btree ("org_id","moved_on");--> statement-breakpoint
CREATE INDEX "firm_plan_category_idx" ON "firm_plan" USING btree ("category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "firm_reconciliations_request_key" ON "firm_reconciliations" USING btree ("org_id","request_key") WHERE "firm_reconciliations"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "firm_reconciliations_date_idx" ON "firm_reconciliations" USING btree ("org_id","on_date");--> statement-breakpoint
CREATE UNIQUE INDEX "firm_recurring_request_key" ON "firm_recurring" USING btree ("org_id","request_key") WHERE "firm_recurring"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "firm_recurring_org_idx" ON "firm_recurring" USING btree ("org_id","from_month");--> statement-breakpoint
CREATE INDEX "firm_recurring_category_idx" ON "firm_recurring" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "firm_recurring_supplier_idx" ON "firm_recurring" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "firm_suppliers_name_key" ON "firm_suppliers" USING btree ("org_id",lower(btrim("name"))) WHERE "firm_suppliers"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "pay_absences_person_idx" ON "pay_absences" USING btree ("person_id","from_date");--> statement-breakpoint
CREATE INDEX "pay_absences_org_idx" ON "pay_absences" USING btree ("org_id","from_date");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_dismissals_person_key" ON "pay_dismissals" USING btree ("person_id") WHERE "pay_dismissals"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "pay_dismissals_org_idx" ON "pay_dismissals" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "pay_list_rows_org_idx" ON "pay_list_rows" USING btree ("org_id","person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_lists_request_key" ON "pay_lists" USING btree ("org_id","request_key") WHERE "pay_lists"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "pay_lists_month_idx" ON "pay_lists" USING btree ("org_id","month");--> statement-breakpoint
CREATE INDEX "pay_openings_org_idx" ON "pay_openings" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_outs_list_person_key" ON "pay_outs" USING btree ("list_id","person_id") WHERE "pay_outs"."list_id" is not null and "pay_outs"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "pay_outs_request_key" ON "pay_outs" USING btree ("org_id","request_key") WHERE "pay_outs"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "pay_outs_person_idx" ON "pay_outs" USING btree ("person_id","month");--> statement-breakpoint
CREATE INDEX "pay_outs_date_idx" ON "pay_outs" USING btree ("org_id","paid_on");--> statement-breakpoint
CREATE INDEX "pay_outs_month_idx" ON "pay_outs" USING btree ("org_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_premiums_request_key" ON "pay_premiums" USING btree ("org_id","request_key") WHERE "pay_premiums"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "pay_premiums_person_idx" ON "pay_premiums" USING btree ("person_id","month");--> statement-breakpoint
CREATE INDEX "pay_premiums_org_idx" ON "pay_premiums" USING btree ("org_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_sheet_reports_paid_key" ON "pay_sheet_reports" USING btree ("report_id","person_id") WHERE "pay_sheet_reports"."active";--> statement-breakpoint
CREATE INDEX "pay_sheet_reports_org_idx" ON "pay_sheet_reports" USING btree ("org_id","person_id");--> statement-breakpoint
CREATE INDEX "pay_sheet_reports_report_idx" ON "pay_sheet_reports" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "pay_sheet_rows_person_idx" ON "pay_sheet_rows" USING btree ("org_id","person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_sheets_month_key" ON "pay_sheets" USING btree ("org_id","month") WHERE "pay_sheets"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "pay_tax_payments_request_key" ON "pay_tax_payments" USING btree ("org_id","request_key") WHERE "pay_tax_payments"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "pay_tax_payments_month_idx" ON "pay_tax_payments" USING btree ("org_id","month");--> statement-breakpoint
CREATE INDEX "pay_tax_payments_date_idx" ON "pay_tax_payments" USING btree ("org_id","paid_on");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_terms_person_from_key" ON "pay_terms" USING btree ("person_id","from_date") WHERE "pay_terms"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "pay_terms_org_idx" ON "pay_terms" USING btree ("org_id","person_id");--> statement-breakpoint
CREATE INDEX "pay_timesheet_days_org_idx" ON "pay_timesheet_days" USING btree ("org_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_withholdings_request_key" ON "pay_withholdings" USING btree ("org_id","request_key") WHERE "pay_withholdings"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "pay_withholdings_person_idx" ON "pay_withholdings" USING btree ("person_id","month");--> statement-breakpoint
CREATE INDEX "pay_withholdings_org_idx" ON "pay_withholdings" USING btree ("org_id","month");--> statement-breakpoint
CREATE INDEX "contractor_responsible_log_org_idx" ON "contractor_responsible_log" USING btree ("org_id","employee_id");--> statement-breakpoint
CREATE INDEX "contractor_responsible_log_previous_idx" ON "contractor_responsible_log" USING btree ("previous_employee_id");--> statement-breakpoint
CREATE INDEX "month_closing_events_closing_idx" ON "month_closing_events" USING btree ("closing_id","created_at");--> statement-breakpoint
ALTER TABLE "telegram_outbox" ADD CONSTRAINT "telegram_outbox_kind_check" CHECK ("telegram_outbox"."kind" in ('reminders', 'task_new', 'task_on_confirm', 'task_confirmed', 'task_rework', 'task_cancelled', 'report_fix', 'code', 'linked', 'relinked', 'unlinked', 'pass_changed', 'pass_reset', 'broadcast', 'lead', 'login_locked', 'alert', 'relink_code', 'page_closed', 'bot_test', 'cp_tg_request', 'task_started', 'task_done', 'bot_ask', 'nudge', 'not_me', 'bot_cmd', 'group', 'cp_file', 'setup_link', 'sub', 'sub_check', 'storage_check', 'dm_token', 'dm_link', 'task_series_end', 'task_series_stop', 'request', 'request_new', 'request_reply', 'site', 'site_complaint', 'site_appeal', 'site_appeal_rep', 'cp_msg', 'ai_admin', 'owner_changed', 'handover', 'stand_in', 'info_change', 'contract_end', 'ma_slip', 'ma_due', 'ma_intern'));--> statement-breakpoint
ALTER TABLE "avg_wages" ADD CONSTRAINT "avg_wages_amount_check" CHECK (("avg_wages"."amount" is null or ("avg_wages"."amount" > 0 and "avg_wages"."amount" % 100 = 0)) and ("avg_wages"."full_amount" is null or ("avg_wages"."full_amount" > 0 and "avg_wages"."full_amount" % 100 = 0)));--> statement-breakpoint
ALTER TABLE "bonus_writeoffs" ADD CONSTRAINT "bonus_writeoffs_account_check" CHECK (case when "bonus_writeoffs"."account_kind" is null then "bonus_writeoffs"."account_id" is null and "bonus_writeoffs"."account_label" = '' else "bonus_writeoffs"."account_kind" in ('account', 'cash', 'owner') and ("bonus_writeoffs"."account_kind" = 'account') = ("bonus_writeoffs"."account_id" is not null) and char_length("bonus_writeoffs"."account_label") <= 200 end);--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD CONSTRAINT "one_off_service_payments_account_check" CHECK (case when "one_off_service_payments"."account_kind" is null then "one_off_service_payments"."account_id" is null and "one_off_service_payments"."account_label" = '' else "one_off_service_payments"."account_kind" in ('account', 'cash', 'owner') and ("one_off_service_payments"."account_kind" = 'account') = ("one_off_service_payments"."account_id" is not null) and char_length("one_off_service_payments"."account_label") <= 200 end);--> statement-breakpoint
ALTER TABLE "project_payments" ADD CONSTRAINT "project_payments_account_check" CHECK (case when "project_payments"."account_kind" is null then "project_payments"."account_id" is null and "project_payments"."account_label" = '' else "project_payments"."account_kind" in ('account', 'cash', 'owner') and ("project_payments"."account_kind" = 'account') = ("project_payments"."account_id" is not null) and char_length("project_payments"."account_label") <= 200 end);--> statement-breakpoint
-- Кому видна зарплата (`pay_*`): владелец или «Видеть зарплату всех» (payView) у действующего сотрудника этой
-- организации; payRun действует только вместе с payView (`hint` права в refDB), сам по себе ничего не открывает. `app.pay_access = on` ставит только `withPayAccess` на время
-- обезличенного итога или задачи по расписанию и тут же снимает. Политики зовут функцию подзапросом — один раз
-- на запрос, а не на строку.
CREATE FUNCTION app.pay_access()
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT coalesce(current_setting('app.pay_access', true), '') = 'on' OR EXISTS (
      SELECT 1 FROM public.employees e JOIN public.roles r ON r.id = e.role_id AND r.org_id = e.org_id
      WHERE e.org_id = app.current_org_id() AND e.user_id = app.current_user_id() AND e.active
        AND (r.is_owner OR EXISTS (SELECT 1 FROM public.role_permissions p
          WHERE p.role_id = r.id AND p.org_id = r.org_id AND p.permission_id = 'payView')))
  $$;
--> statement-breakpoint
-- Сам сотрудник: свои строки утверждённых документов и свои выплаты («Расчётные листки»).
CREATE FUNCTION app.pay_own_employee()
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT e.id FROM public.employees e
    WHERE e.org_id = app.current_org_id() AND e.user_id = app.current_user_id() AND e.active
    LIMIT 1
  $$;
--> statement-breakpoint
-- Утверждённый документ, в котором есть строка самого сотрудника.
CREATE FUNCTION app.pay_own_sheet(p_sheet uuid)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.pay_sheets s JOIN public.pay_sheet_rows r ON r.sheet_id = s.id AND r.org_id = s.org_id
      WHERE s.id = p_sheet AND s.org_id = app.current_org_id() AND s.status = 'ok' AND s.deleted_at IS NULL
        AND r.variant = 'current' AND r.employee_id = app.pay_own_employee())
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.pay_access() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.pay_own_employee() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.pay_own_sheet(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.pay_access() TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.pay_own_employee() TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.pay_own_sheet(uuid) TO buhuchet_app;--> statement-breakpoint
CREATE POLICY "audit_log_pay_read" ON "audit_log" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ("audit_log"."entity" !~ '^pay_' or (select app.pay_access()));--> statement-breakpoint
CREATE POLICY "firm_account_openings_isolation" ON "firm_account_openings" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_account_openings"."org_id" = app.current_org_id()) WITH CHECK ("firm_account_openings"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_categories_isolation" ON "firm_categories" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_categories"."org_id" = app.current_org_id()) WITH CHECK ("firm_categories"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_expense_payments_isolation" ON "firm_expense_payments" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_expense_payments"."org_id" = app.current_org_id()) WITH CHECK ("firm_expense_payments"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_expenses_isolation" ON "firm_expenses" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_expenses"."org_id" = app.current_org_id()) WITH CHECK ("firm_expenses"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_moves_isolation" ON "firm_moves" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_moves"."org_id" = app.current_org_id()) WITH CHECK ("firm_moves"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_plan_isolation" ON "firm_plan" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_plan"."org_id" = app.current_org_id()) WITH CHECK ("firm_plan"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_reconciliations_isolation" ON "firm_reconciliations" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_reconciliations"."org_id" = app.current_org_id()) WITH CHECK ("firm_reconciliations"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_recurring_isolation" ON "firm_recurring" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_recurring"."org_id" = app.current_org_id()) WITH CHECK ("firm_recurring"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_settings_isolation" ON "firm_settings" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_settings"."org_id" = app.current_org_id()) WITH CHECK ("firm_settings"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "firm_suppliers_isolation" ON "firm_suppliers" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("firm_suppliers"."org_id" = app.current_org_id()) WITH CHECK ("firm_suppliers"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_absences_isolation" ON "pay_absences" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_absences"."org_id" = app.current_org_id()) WITH CHECK ("pay_absences"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_absences_pay_read" ON "pay_absences" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_absences_pay_insert" ON "pay_absences" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_absences_pay_update" ON "pay_absences" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_absences_pay_delete" ON "pay_absences" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_dismissals_isolation" ON "pay_dismissals" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_dismissals"."org_id" = app.current_org_id()) WITH CHECK ("pay_dismissals"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_dismissals_pay_read" ON "pay_dismissals" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_dismissals_pay_insert" ON "pay_dismissals" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_dismissals_pay_update" ON "pay_dismissals" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_dismissals_pay_delete" ON "pay_dismissals" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_list_rows_isolation" ON "pay_list_rows" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_list_rows"."org_id" = app.current_org_id()) WITH CHECK ("pay_list_rows"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_list_rows_pay_read" ON "pay_list_rows" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_list_rows_pay_insert" ON "pay_list_rows" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_list_rows_pay_update" ON "pay_list_rows" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_list_rows_pay_delete" ON "pay_list_rows" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_lists_isolation" ON "pay_lists" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_lists"."org_id" = app.current_org_id()) WITH CHECK ("pay_lists"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_lists_pay_read" ON "pay_lists" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_lists_pay_insert" ON "pay_lists" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_lists_pay_update" ON "pay_lists" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_lists_pay_delete" ON "pay_lists" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_openings_isolation" ON "pay_openings" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_openings"."org_id" = app.current_org_id()) WITH CHECK ("pay_openings"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_openings_pay_read" ON "pay_openings" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_openings_pay_insert" ON "pay_openings" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_openings_pay_update" ON "pay_openings" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_openings_pay_delete" ON "pay_openings" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_outs_isolation" ON "pay_outs" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_outs"."org_id" = app.current_org_id()) WITH CHECK ("pay_outs"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_outs_pay_read" ON "pay_outs" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()) or ("pay_outs"."employee_id" = (select app.pay_own_employee()) and "pay_outs"."deleted_at" is null));--> statement-breakpoint
CREATE POLICY "pay_outs_pay_insert" ON "pay_outs" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_outs_pay_update" ON "pay_outs" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_outs_pay_delete" ON "pay_outs" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_premiums_isolation" ON "pay_premiums" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_premiums"."org_id" = app.current_org_id()) WITH CHECK ("pay_premiums"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_premiums_pay_read" ON "pay_premiums" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_premiums_pay_insert" ON "pay_premiums" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_premiums_pay_update" ON "pay_premiums" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_premiums_pay_delete" ON "pay_premiums" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheet_reports_isolation" ON "pay_sheet_reports" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_sheet_reports"."org_id" = app.current_org_id()) WITH CHECK ("pay_sheet_reports"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_sheet_reports_pay_read" ON "pay_sheet_reports" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheet_reports_pay_insert" ON "pay_sheet_reports" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheet_reports_pay_update" ON "pay_sheet_reports" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheet_reports_pay_delete" ON "pay_sheet_reports" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheet_rows_isolation" ON "pay_sheet_rows" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_sheet_rows"."org_id" = app.current_org_id()) WITH CHECK ("pay_sheet_rows"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_sheet_rows_pay_read" ON "pay_sheet_rows" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()) or ("pay_sheet_rows"."employee_id" = (select app.pay_own_employee()) and "pay_sheet_rows"."variant" = 'current' and app.pay_own_sheet("pay_sheet_rows"."sheet_id")));--> statement-breakpoint
CREATE POLICY "pay_sheet_rows_pay_insert" ON "pay_sheet_rows" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheet_rows_pay_update" ON "pay_sheet_rows" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheet_rows_pay_delete" ON "pay_sheet_rows" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheets_isolation" ON "pay_sheets" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_sheets"."org_id" = app.current_org_id()) WITH CHECK ("pay_sheets"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_sheets_pay_read" ON "pay_sheets" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()) or (app.pay_own_sheet("pay_sheets"."id")));--> statement-breakpoint
CREATE POLICY "pay_sheets_pay_insert" ON "pay_sheets" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheets_pay_update" ON "pay_sheets" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_sheets_pay_delete" ON "pay_sheets" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_tax_payments_isolation" ON "pay_tax_payments" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_tax_payments"."org_id" = app.current_org_id()) WITH CHECK ("pay_tax_payments"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_tax_payments_pay_read" ON "pay_tax_payments" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_tax_payments_pay_insert" ON "pay_tax_payments" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_tax_payments_pay_update" ON "pay_tax_payments" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_tax_payments_pay_delete" ON "pay_tax_payments" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_terms_isolation" ON "pay_terms" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_terms"."org_id" = app.current_org_id()) WITH CHECK ("pay_terms"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_terms_pay_read" ON "pay_terms" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_terms_pay_insert" ON "pay_terms" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_terms_pay_update" ON "pay_terms" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_terms_pay_delete" ON "pay_terms" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_timesheet_days_isolation" ON "pay_timesheet_days" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_timesheet_days"."org_id" = app.current_org_id()) WITH CHECK ("pay_timesheet_days"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_timesheet_days_pay_read" ON "pay_timesheet_days" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_timesheet_days_pay_insert" ON "pay_timesheet_days" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_timesheet_days_pay_update" ON "pay_timesheet_days" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_timesheet_days_pay_delete" ON "pay_timesheet_days" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_withholdings_isolation" ON "pay_withholdings" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_withholdings"."org_id" = app.current_org_id()) WITH CHECK ("pay_withholdings"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_withholdings_pay_read" ON "pay_withholdings" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_withholdings_pay_insert" ON "pay_withholdings" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_withholdings_pay_update" ON "pay_withholdings" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_withholdings_pay_delete" ON "pay_withholdings" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_workers_isolation" ON "pay_workers" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("pay_workers"."org_id" = app.current_org_id()) WITH CHECK ("pay_workers"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "pay_workers_pay_read" ON "pay_workers" AS RESTRICTIVE FOR SELECT TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_workers_pay_insert" ON "pay_workers" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_workers_pay_update" ON "pay_workers" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ((select app.pay_access())) WITH CHECK ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "pay_workers_pay_delete" ON "pay_workers" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING ((select app.pay_access()));--> statement-breakpoint
CREATE POLICY "contractor_responsible_log_isolation" ON "contractor_responsible_log" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("contractor_responsible_log"."org_id" = app.current_org_id()) WITH CHECK ("contractor_responsible_log"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "month_closing_events_isolation" ON "month_closing_events" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("month_closing_events"."org_id" = app.current_org_id()) WITH CHECK ("month_closing_events"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "month_closing_events_no_update" ON "month_closing_events" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING (false);--> statement-breakpoint
CREATE POLICY "month_closing_events_no_delete" ON "month_closing_events" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING (false);--> statement-breakpoint
CREATE POLICY "month_closings_isolation" ON "month_closings" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("month_closings"."org_id" = app.current_org_id()) WITH CHECK ("month_closings"."org_id" = app.current_org_id());--> statement-breakpoint
-- Журнал ответственных: пишет только триггер, в каком бы окне, импорте или задаче ответственного ни сменили.
-- Несколько смен за день (по Бишкеку) — одна строка с последним; `previous_employee_id` — кто был до этого дня.
CREATE FUNCTION app.contractor_responsible_track()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    INSERT INTO public.contractor_responsible_log AS l
      (org_id, contractor_id, from_date, employee_id, previous_employee_id)
    VALUES (NEW.org_id, NEW.id, (now() AT TIME ZONE 'Asia/Bishkek')::date, NEW.responsible_employee_id,
      CASE WHEN TG_OP = 'UPDATE' THEN OLD.responsible_employee_id END)
    ON CONFLICT (contractor_id, from_date) DO UPDATE SET employee_id = excluded.employee_id;
    RETURN NULL;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contractor_responsible_track() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER contractors_responsible_log_insert AFTER INSERT ON public.contractors
  FOR EACH ROW EXECUTE FUNCTION app.contractor_responsible_track();--> statement-breakpoint
CREATE TRIGGER contractors_responsible_log_update AFTER UPDATE OF responsible_employee_id ON public.contractors
  FOR EACH ROW WHEN (OLD.responsible_employee_id IS DISTINCT FROM NEW.responsible_employee_id)
  EXECUTE FUNCTION app.contractor_responsible_track();--> statement-breakpoint
-- «Куда поступили деньги» можно указать и у прежних оплат услуг и проектов (столбцы их таблиц правят по списку,
-- 0081 и 0086).
GRANT UPDATE (account_kind, account_id, account_label)
  ON TABLE public.one_off_service_payments, public.project_payments TO buhuchet_app;--> statement-breakpoint
-- Роль приложения журнал только читает.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.contractor_responsible_log FROM buhuchet_app;--> statement-breakpoint
-- Начальная строка — нынешний ответственный со дня создания карточки: прежних смен в базе нет.
INSERT INTO public.contractor_responsible_log (org_id, contractor_id, from_date, employee_id)
  SELECT c.org_id, c.id, (c.created_at AT TIME ZONE 'Asia/Bishkek')::date, c.responsible_employee_id
  FROM public.contractors c
  ON CONFLICT (contractor_id, from_date) DO NOTHING;--> statement-breakpoint
ANALYZE public.contractor_responsible_log;--> statement-breakpoint
-- «Витрина данных»: новые таблицы закрыты (`DM_CLOSED_TABLES`), новые столбцы открытых таблиц — читаются.
GRANT SELECT (full_amount) ON TABLE public.avg_wages TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (account_kind, account_id, account_label)
  ON TABLE public.one_off_service_payments TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (account_kind, account_id, account_label)
  ON TABLE public.project_payments TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (account_kind, account_id, account_label)
  ON TABLE public.bonus_writeoffs TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
-- История «Учёта» в «Витрину» не попадает: в записях суммы и имена из закрытых таблиц.
CREATE POLICY dm_admin_no_mgmt ON public.audit_log AS RESTRICTIVE FOR SELECT TO buhuchet_dm_admin
  USING (entity !~ '^(pay_|firm_|month_closing)');--> statement-breakpoint
CREATE POLICY dm_org_no_mgmt ON public.audit_log AS RESTRICTIVE FOR SELECT TO buhuchet_dm_org
  USING (entity !~ '^(pay_|firm_|month_closing)');--> statement-breakpoint
-- Имя и примечание файла договора или счёта фирмы шаблон организации не показывает: право на них проверяет сайт.
CREATE POLICY dm_org_no_mgmt_files ON public.files AS RESTRICTIVE FOR SELECT TO buhuchet_dm_org
  USING (source_kind NOT IN ('firm_expense', 'pay_terms'));--> statement-breakpoint
-- «Полная» средняя зарплата в окне Админки: тело из 0185 и столбец `full_amount`; ключа `fullAmount` в записи
-- нет — прежнее значение остаётся. Откат — вернуть тело из 0185.
CREATE OR REPLACE FUNCTION app.admin_avg_wage_save(p_key text, p_row jsonb, p_version integer)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v integer;
    offs text[];
    d date;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    IF jsonb_typeof(p_row -> 'offices') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'avg wage: offices must be an array' USING ERRCODE = 'check_violation';
    END IF;
    offs := ARRAY(SELECT jsonb_array_elements_text(p_row -> 'offices'));
    d := (p_row ->> 'validFrom')::date;
    IF EXISTS (SELECT 1 FROM unnest(offs) o(code)
                WHERE NOT EXISTS (SELECT 1 FROM public.tax_offices t WHERE t.code = o.code)) THEN
      RAISE EXCEPTION 'avg wage: unknown tax office' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'avg_wages_offices_known';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('avg_wages'));
    IF EXISTS (SELECT 1 FROM public.avg_wages w
                WHERE w.key <> p_key AND w.valid_from = d AND w.offices && offs) THEN
      RAISE EXCEPTION 'avg wage: same date and office' USING ERRCODE = 'unique_violation',
        CONSTRAINT = 'avg_wages_from_offices';
    END IF;
    IF p_version IS NULL THEN
      INSERT INTO public.avg_wages AS w (key, place, region, offices, valid_from, amount, full_amount, source, note,
        verify, active, created_at, created_by, updated_by, updated_at, version)
      VALUES (p_key, p_row ->> 'place', coalesce(p_row ->> 'region', ''), offs, d,
        (p_row ->> 'amount')::bigint, (p_row ->> 'fullAmount')::bigint, coalesce(p_row ->> 'source', ''), coalesce(p_row ->> 'note', ''),
        coalesce((p_row ->> 'verify')::boolean, false), coalesce((p_row ->> 'active')::boolean, true),
        now(), app.current_user_id(), app.current_user_id(), now(), 1)
      RETURNING w.version INTO v;
      RETURN v;
    END IF;
    UPDATE public.avg_wages w
       SET place = p_row ->> 'place',
           region = coalesce(p_row ->> 'region', ''),
           offices = offs,
           valid_from = d,
           amount = (p_row ->> 'amount')::bigint,
           full_amount = CASE WHEN p_row ? 'fullAmount' THEN (p_row ->> 'fullAmount')::bigint ELSE w.full_amount END,
           source = coalesce(p_row ->> 'source', ''),
           note = coalesce(p_row ->> 'note', ''),
           verify = coalesce((p_row ->> 'verify')::boolean, false),
           active = coalesce((p_row ->> 'active')::boolean, w.active),
           updated_by = app.current_user_id(),
           updated_at = now(),
           version = w.version + 1
     WHERE w.key = p_key AND w.version = p_version
    RETURNING w.version INTO v;
    RETURN v;
  END
  $$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
