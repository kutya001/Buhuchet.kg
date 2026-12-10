-- Доработки 10.12.2026 «Параметры оплаты массово, ставка с прошлых месяцев, месяц без обслуживания», этап 0
-- (прототип v202, ТЗ ред. 336): галочка «Начислить и за месяцы до заведения в программе» у контрагента
-- (блок 2, пункт 3), отметки месяца «Без обслуживания» и «Своя сумма» (блок 3), досчитанная задним числом
-- часть начисления и её срок оплаты (блок 2, пункт 6). Начисления по-прежнему считаются, не хранятся.
-- Столбец контрагента — с постоянным значением по умолчанию: меняется только каталог, но ACCESS EXCLUSIVE на
-- `contractors` долго не ждём. Откат — новой миграцией: DROP TABLE contractor_fee_months, contractor_fee_late,
-- ALTER TABLE contractors DROP COLUMN fee_from_start, после того как код перестанет их читать.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "contractor_fee_late" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"contractor_id" uuid NOT NULL,
	"month" date NOT NULL,
	"amount" bigint NOT NULL,
	"due_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contractor_fee_late_month_check" CHECK ("contractor_fee_late"."month" = date_trunc('month', "contractor_fee_late"."month")::date),
	CONSTRAINT "contractor_fee_late_amount_check" CHECK ("contractor_fee_late"."amount" > 0 and "contractor_fee_late"."amount" <= 1000000000000)
);
--> statement-breakpoint
ALTER TABLE "contractor_fee_late" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contractor_fee_months" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"contractor_id" uuid NOT NULL,
	"month" date NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint,
	"rate_amount" bigint,
	"reason" text NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "contractor_fee_months_month_check" CHECK ("contractor_fee_months"."month" = date_trunc('month', "contractor_fee_months"."month")::date),
	CONSTRAINT "contractor_fee_months_kind_check" CHECK ("contractor_fee_months"."kind" in ('off', 'own')),
	CONSTRAINT "contractor_fee_months_amount_check" CHECK (("contractor_fee_months"."kind" = 'off' and "contractor_fee_months"."amount" is null and "contractor_fee_months"."rate_amount" is null) or ("contractor_fee_months"."kind" = 'own' and "contractor_fee_months"."amount" is not null and "contractor_fee_months"."amount" between 0 and 1000000000000 and ("contractor_fee_months"."rate_amount" is null or "contractor_fee_months"."rate_amount" between 0 and 1000000000000))),
	CONSTRAINT "contractor_fee_months_reason_check" CHECK (btrim("contractor_fee_months"."reason") <> '' and char_length("contractor_fee_months"."reason") <= 500)
);
--> statement-breakpoint
ALTER TABLE "contractor_fee_months" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contractors" ADD COLUMN "fee_from_start" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "contractor_fee_late" ADD CONSTRAINT "contractor_fee_late_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_fee_late" ADD CONSTRAINT "contractor_fee_late_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_fee_months" ADD CONSTRAINT "contractor_fee_months_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_fee_months" ADD CONSTRAINT "contractor_fee_months_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_fee_months" ADD CONSTRAINT "contractor_fee_months_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_fee_months" ADD CONSTRAINT "contractor_fee_months_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_fee_late_month_key" ON "contractor_fee_late" USING btree ("org_id","contractor_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_fee_months_month_key" ON "contractor_fee_months" USING btree ("org_id","contractor_id","month");--> statement-breakpoint
CREATE POLICY "contractor_fee_late_isolation" ON "contractor_fee_late" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("contractor_fee_late"."org_id" = app.current_org_id()) WITH CHECK ("contractor_fee_late"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "contractor_fee_months_isolation" ON "contractor_fee_months" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("contractor_fee_months"."org_id" = app.current_org_id()) WITH CHECK ("contractor_fee_months"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "contractor_fee_months_insert_guard" ON "contractor_fee_months" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("contractor_fee_months"."created_by" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "contractor_fee_months_update_guard" ON "contractor_fee_months" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING (true) WITH CHECK ("contractor_fee_months"."updated_by" = app.current_user_id());
--> statement-breakpoint
-- Права роли приложения (по умолчанию — все): отметку месяца правят только сумма, вид, причина и отметка
-- правки, контрагента, организацию и автора не переносят (как журнал тарифов, 0120); досчитанные части
-- сервер пересчитывает набором — удаляет и вставляет, не меняет.
REVOKE UPDATE ON TABLE public.contractor_fee_months FROM buhuchet_app;
--> statement-breakpoint
GRANT UPDATE (kind, amount, rate_amount, reason, updated_by, updated_at, version)
  ON TABLE public.contractor_fee_months TO buhuchet_app;
--> statement-breakpoint
REVOKE UPDATE ON TABLE public.contractor_fee_late FROM buhuchet_app;
--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): таблицы организации — обеим ролям своими строками,
-- новый столбец контрагента — обеим ролям, как остальные столбцы таблицы (шаблон «Должники», этап 2).
GRANT SELECT (fee_from_start) ON TABLE public.contractors TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
GRANT SELECT (id, org_id, contractor_id, month, kind, amount, rate_amount, reason, created_by, updated_by, created_at,
  updated_at, version)
  ON TABLE public.contractor_fee_months TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.contractor_fee_months AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));
--> statement-breakpoint
CREATE POLICY dm_org_read ON public.contractor_fee_months AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));
--> statement-breakpoint
GRANT SELECT (id, org_id, contractor_id, month, amount, due_date, created_at, updated_at)
  ON TABLE public.contractor_fee_late TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.contractor_fee_late AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));
--> statement-breakpoint
CREATE POLICY dm_org_read ON public.contractor_fee_late AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
