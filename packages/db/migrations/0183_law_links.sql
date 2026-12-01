-- Ссылки на закон и справочник «Акты и редакции» (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и
-- отчётов», блоки 1–2; прототип v181; план разработки 01.12.2026, этап 0, П2, П5; docs/decisions.md п. О-79).
-- Таблицы новые и пустые: блокировок больших таблиц нет. Наполняет их `pnpm db:seed` из refDB.json.
-- Откат: новая миграция с DROP TABLE law_links, law_acts — после того как код перестал их читать.
CREATE TABLE "law_acts" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"short_name" text NOT NULL,
	"edition" date,
	"edition_law" text DEFAULT '' NOT NULL,
	"url" text,
	"note" text DEFAULT '' NOT NULL,
	"editions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort_order" integer NOT NULL,
	"created_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "law_acts_key_check" CHECK ("law_acts"."key" ~ '^[A-Za-z][A-Za-z0-9]*$'),
	CONSTRAINT "law_acts_names_check" CHECK (btrim("law_acts"."name") <> '' and btrim("law_acts"."short_name") <> ''),
	CONSTRAINT "law_acts_url_check" CHECK ((url is null or url ~* '^https://[^[:space:]"''<>]+$')),
	CONSTRAINT "law_acts_editions_check" CHECK (jsonb_typeof("law_acts"."editions") = 'object')
);
--> statement-breakpoint
ALTER TABLE "law_acts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "law_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dict" text NOT NULL,
	"record_code" text NOT NULL,
	"ord" smallint NOT NULL,
	"act_key" text NOT NULL,
	"place" text NOT NULL,
	"edition" date,
	"url" text,
	"exact" boolean DEFAULT true NOT NULL,
	"opens_at" text DEFAULT '' NOT NULL,
	"verify" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "law_links_dict_check" CHECK (dict in ('taxes', 'en_rates', 'report_types', 'regimes', 'benefits')),
	CONSTRAINT "law_links_ord_check" CHECK ("law_links"."ord" between 1 and 99),
	CONSTRAINT "law_links_place_check" CHECK (btrim("law_links"."place") <> ''),
	CONSTRAINT "law_links_record_check" CHECK (btrim("law_links"."record_code") <> ''),
	CONSTRAINT "law_links_url_check" CHECK ((url is null or url ~* '^https://[^[:space:]"''<>]+$'))
);
--> statement-breakpoint
ALTER TABLE "law_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "law_acts" ADD CONSTRAINT "law_acts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "law_acts" ADD CONSTRAINT "law_acts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "law_links" ADD CONSTRAINT "law_links_act_key_law_acts_key_fk" FOREIGN KEY ("act_key") REFERENCES "public"."law_acts"("key") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "law_links" ADD CONSTRAINT "law_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "law_links" ADD CONSTRAINT "law_links_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "law_links_record_key" ON "law_links" USING btree ("dict","record_code","ord");--> statement-breakpoint
CREATE INDEX "law_links_act_idx" ON "law_links" USING btree ("act_key","edition");--> statement-breakpoint
CREATE POLICY "law_acts_read" ON "law_acts" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (true);--> statement-breakpoint
CREATE POLICY "law_links_read" ON "law_links" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (true);
--> statement-breakpoint
-- Справочник платформы: роль приложения только читает, как `report_types` (0023, 0028); писать будут
-- функции Админки (этап 1).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE law_acts, law_links FROM buhuchet_app;--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): справочник платформы — обеим ролям целиком.
GRANT SELECT (key, name, short_name, edition, edition_law, url, note, editions, sort_order, created_at, created_by,
  updated_by, updated_at, version)
  ON TABLE public.law_acts TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (id, dict, record_code, ord, act_key, place, edition, url, exact, opens_at, verify, created_at,
  created_by, updated_by, updated_at, version)
  ON TABLE public.law_links TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.law_acts AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.law_acts AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING ((SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()) IS NOT NULL);--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.law_links AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.law_links AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING ((SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()) IS NOT NULL);--> statement-breakpoint
-- Квартальное роялти организациям, у которых подключено роялти (прототип v181, миграция `law30`; П5): с теми
-- же настройками; уже подключённое не трогается, назначения контрагентов не меняются. Вид `royq` заводит
-- наполнение: на базе, где он уже есть (стенд после spec:sync до v182), шаг выполняется здесь; где его ещё нет
-- (выпуск: миграции идут раньше наполнения), — то же самое делает наполнение в прогоне, который заводит
-- `royq` (`copyRoyToRoyq`, `src/seed/law-links.ts`). Блокирует только строки `org_report_types` с `roy`.
INSERT INTO org_report_types (org_id, report_type_code, enabled, remind_days, need_file, need_receipt)
SELECT o.org_id, 'royq', o.enabled, o.remind_days, o.need_file, o.need_receipt
FROM org_report_types o
WHERE o.report_type_code = 'roy' AND o.enabled
  AND EXISTS (SELECT 1 FROM report_types t WHERE t.code = 'royq')
ON CONFLICT (org_id, report_type_code) DO NOTHING;
