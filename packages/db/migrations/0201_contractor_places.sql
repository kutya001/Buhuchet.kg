-- Доработки 11.12.2026, этап 0 пакета «места учёта + отчёты месяца без обслуживания» (прототип v208–v209, ТЗ ed349):
-- места учёта контрагента (обособленное подразделение в другом районе, П1), место учёта у отчёта и правило
-- «контрагент + вид + период + версия + место учёта = один отчёт» (П3), признак вида «Сдаётся по месту учёта» с
-- начальными значениями (П2), у отметки «Без обслуживания» — «отчёты месяца создаются» (отчёты месяца без
-- обслуживания, П2, П5). Старые отчёты — основного места (place_id пусто), старые отметки — «не создавать отчёты»:
-- для действующих контрагентов ничего не меняется. Ключ отчёта пересоздаётся шире прежнего — дублей быть не может.
-- Откат — новой миграцией: вернуть прежний reports_period_key (если нет отчётов мест), DROP COLUMN place_id,
-- by_place, with_reports, DROP TABLE contractor_places.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "contractor_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"contractor_id" uuid NOT NULL,
	"tax_office_code" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"from_month" date NOT NULL,
	"to_month" date,
	"report_types" text[] DEFAULT '{}' NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "contractor_places_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "contractor_places_id_cp_org_unique" UNIQUE("id","contractor_id","org_id"),
	CONSTRAINT "contractor_places_from_check" CHECK ("contractor_places"."from_month" = date_trunc('month', "contractor_places"."from_month")::date),
	CONSTRAINT "contractor_places_to_check" CHECK ("contractor_places"."to_month" is null or ("contractor_places"."to_month" = date_trunc('month', "contractor_places"."to_month")::date and "contractor_places"."to_month" >= "contractor_places"."from_month")),
	CONSTRAINT "contractor_places_name_check" CHECK (char_length("contractor_places"."name") <= 80)
);
--> statement-breakpoint
ALTER TABLE "contractor_places" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reports" DROP CONSTRAINT "reports_period_key";--> statement-breakpoint
ALTER TABLE "contractor_fee_months" ADD COLUMN "with_reports" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "place_id" uuid;--> statement-breakpoint
ALTER TABLE "report_types" ADD COLUMN "by_place" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "contractor_places" ADD CONSTRAINT "contractor_places_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_places" ADD CONSTRAINT "contractor_places_tax_office_code_tax_offices_code_fk" FOREIGN KEY ("tax_office_code") REFERENCES "public"."tax_offices"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_places" ADD CONSTRAINT "contractor_places_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_places" ADD CONSTRAINT "contractor_places_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_places" ADD CONSTRAINT "contractor_places_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contractor_places_contractor_idx" ON "contractor_places" USING btree ("org_id","contractor_id");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_place_fk" FOREIGN KEY ("place_id","contractor_id","org_id") REFERENCES "public"."contractor_places"("id","contractor_id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_period_key" UNIQUE NULLS NOT DISTINCT("org_id","contractor_id","report_type_code","period_start","event_date","revision","place_id");--> statement-breakpoint
ALTER TABLE "contractor_fee_months" ADD CONSTRAINT "contractor_fee_months_with_reports_check" CHECK ("contractor_fee_months"."kind" = 'off' or not "contractor_fee_months"."with_reports");--> statement-breakpoint
ALTER TABLE "report_types" ADD CONSTRAINT "report_types_by_place_check" CHECK ("report_types"."by_place" in ('', 'yes', 'opt'));--> statement-breakpoint
CREATE POLICY "contractor_places_isolation" ON "contractor_places" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("contractor_places"."org_id" = app.current_org_id()) WITH CHECK ("contractor_places"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "contractor_places_insert_guard" ON "contractor_places" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("contractor_places"."created_by" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "contractor_places_update_guard" ON "contractor_places" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING (true) WITH CHECK ("contractor_places"."updated_by" = app.current_user_id());--> statement-breakpoint
-- Место правят только УГНС, название, месяцы и виды; контрагента, организацию и автора не переносят (как 0196).
REVOKE UPDATE ON TABLE public.contractor_places FROM buhuchet_app;
--> statement-breakpoint
GRANT UPDATE (tax_office_code, name, from_month, to_month, report_types, updated_by, updated_at, version)
  ON TABLE public.contractor_places TO buhuchet_app;
--> statement-breakpoint
-- Место не удаляют: закрывают месяцем «по» (удаление контрагента уносит места каскадом правами владельца).
REVOKE DELETE, TRUNCATE ON TABLE public.contractor_places FROM buhuchet_app;
--> statement-breakpoint
-- Галочку «Не создавать отчёты» у уже стоящей отметки «Без обслуживания» меняют правкой (0196 дала UPDATE по столбцам).
GRANT UPDATE (with_reports) ON TABLE public.contractor_fee_months TO buhuchet_app;
--> statement-breakpoint
-- Начальные значения «Сдаётся по месту учёта» (решение заказчика 11.12.2026, вопрос 1 плана; refDB v208): дальше их
-- ведёт Админка, наполнение `--update` пишет то же.
UPDATE public.report_types SET by_place = 'yes'
  WHERE code IN ('soc', 'nspm', 'nspq', 'enq', 'enm', 'roy', 'royq') AND by_place = '';
--> statement-breakpoint
UPDATE public.report_types SET by_place = 'opt' WHERE code IN ('imn', 'imh', 'zem') AND by_place = '';
--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): новые столбцы и таблица организации — обеим ролям, своими строками.
GRANT SELECT (place_id) ON TABLE public.reports TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
GRANT SELECT (by_place) ON TABLE public.report_types TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
GRANT SELECT (with_reports) ON TABLE public.contractor_fee_months TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
GRANT SELECT (id, org_id, contractor_id, tax_office_code, name, from_month, to_month, report_types, created_by,
  updated_by, created_at, updated_at, version)
  ON TABLE public.contractor_places TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.contractor_places AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));
--> statement-breakpoint
CREATE POLICY dm_org_read ON public.contractor_places AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));
--> statement-breakpoint
-- «Сдаётся по месту учёта» правит окно вида отчёта в Админке (прототип v208 `te-bypl`): столбец — в перечень
-- полей справочника «Виды отчётов» для app.admin_dict_insert / app.admin_dict_update.
UPDATE app.platform_dict_specs SET columns = array_append(columns, 'by_place')
  WHERE dict = 'types' AND NOT ('by_place' = ANY (columns));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
