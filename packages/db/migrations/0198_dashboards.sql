-- Дашборды «Витрины данных» и просмотр по ссылке с кодом (доработки 11.12.2026: дашборды в Витрине данных и
-- просмотр по ссылке, этап 0; docs/decisions.md п. О-97): все новые таблицы пакета одной миграцией —
-- опубликованный дашборд шаблона и черновик конструктора (данные платформы), своё представление сотрудника,
-- ссылки с кодом, запомненные браузеры, журнал открытий, общая память результатов, выключатель «Дашборды по
-- ссылке» организации. Права роли приложения и функции страницы без входа — миграция 0199.
-- Блокировки таблиц ждём не дольше 10 с: если выпуск совпал с долгой транзакцией, миграция падает и задание
-- выпуска перезапускают, а не держит таблицы, пока ждёт. Что держится до COMMIT (пачка выпуска — одна
-- транзакция), у пилота:
--   organizations, users, contractors, dm_templates — внешние ключи новых (пустых) таблиц, SHARE ROW
--     EXCLUSIVE: правки этих строк ждут до COMMIT, чтение не ждёт; проверка ключей пустых таблиц мгновенна;
--   org_settings — столбец dash_links добавляется без перезаписи таблицы (строка на организацию,
--     миллисекунды), но ACCESS EXCLUSIVE закрывает и чтение — поэтому он в самом конце.
-- Откат — новой миграцией: после того как код перестанет их читать, DROP TABLE семи таблиц и DROP COLUMN
-- org_settings.dash_links (данных до выпуска пакета в них нет).
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "dm_dash_cache" (
	"key" text NOT NULL,
	"part" integer NOT NULL,
	"org_id" uuid,
	"template_id" uuid NOT NULL,
	"parts" integer NOT NULL,
	"columns" jsonb NOT NULL,
	"row_count" integer NOT NULL,
	"more" boolean NOT NULL,
	"ms" integer NOT NULL,
	"data" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "dm_dash_cache_pkey" PRIMARY KEY("key","part"),
	CONSTRAINT "dm_dash_cache_fields_check" CHECK ("dm_dash_cache"."key" ~ '^[0-9a-f]{64}$' and "dm_dash_cache"."part" >= 0 and "dm_dash_cache"."parts" >= 1 and "dm_dash_cache"."part" < "dm_dash_cache"."parts" and "dm_dash_cache"."row_count" >= 0 and "dm_dash_cache"."ms" >= 0 and jsonb_typeof("dm_dash_cache"."columns") = 'array' and "dm_dash_cache"."expires_at" > "dm_dash_cache"."at")
);
--> statement-breakpoint
ALTER TABLE "dm_dash_cache" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "dm_dash_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"user_id" uuid DEFAULT app.current_user_id() NOT NULL,
	"template_id" uuid NOT NULL,
	"body" jsonb,
	"base_number" integer,
	"changed_at" timestamp with time zone,
	"slicers" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "dm_dash_views_user_template_key" UNIQUE("org_id","user_id","template_id"),
	CONSTRAINT "dm_dash_views_fields_check" CHECK (("dm_dash_views"."body" is null or (jsonb_typeof("dm_dash_views"."body") = 'object' and octet_length("dm_dash_views"."body"::text) <= 400000)) and ("dm_dash_views"."body" is null) = ("dm_dash_views"."changed_at" is null) and ("dm_dash_views"."body" is null or "dm_dash_views"."base_number" >= 1) and ("dm_dash_views"."slicers" is null or (jsonb_typeof("dm_dash_views"."slicers") = 'object' and octet_length("dm_dash_views"."slicers"::text) <= 100000)))
);
--> statement-breakpoint
ALTER TABLE "dm_dash_views" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "dm_dashboard_drafts" (
	"template_id" uuid PRIMARY KEY NOT NULL,
	"body" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "dm_dashboard_drafts_fields_check" CHECK (jsonb_typeof("dm_dashboard_drafts"."body") = 'object' and octet_length("dm_dashboard_drafts"."body"::text) <= 400000)
);
--> statement-breakpoint
ALTER TABLE "dm_dashboard_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "dm_dashboards" (
	"template_id" uuid PRIMARY KEY NOT NULL,
	"body" jsonb NOT NULL,
	"number" integer DEFAULT 1 NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "dm_dashboards_fields_check" CHECK (jsonb_typeof("dm_dashboards"."body") = 'object' and "dm_dashboards"."number" >= 1 and octet_length("dm_dashboards"."body"::text) <= 400000)
);
--> statement-breakpoint
ALTER TABLE "dm_dashboards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "dm_link_grants" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"code_version" integer NOT NULL,
	"name" text NOT NULL,
	"params" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dm_link_grants_fields_check" CHECK ("dm_link_grants"."token_hash" ~ '^[0-9a-f]{64}$' and char_length("dm_link_grants"."name") between 1 and 60 and ("dm_link_grants"."params" is null or (jsonb_typeof("dm_link_grants"."params") = 'object' and octet_length("dm_link_grants"."params"::text) <= 20000)))
);
--> statement-breakpoint
ALTER TABLE "dm_link_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "dm_link_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dm_link_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"link_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"result" text NOT NULL,
	"name" text,
	"from_page" boolean DEFAULT false NOT NULL,
	"ip" text,
	"country" text,
	"city" text,
	"device" text,
	"browser" text,
	"os" text,
	"note" text,
	CONSTRAINT "dm_link_log_fields_check" CHECK ("dm_link_log"."result" in ('open', 'wrong', 'closed', 'gone', 'param', 'refresh') and char_length(coalesce("dm_link_log"."name", '')) <= 60 and char_length(coalesce("dm_link_log"."ip", '')) <= 64 and char_length(coalesce("dm_link_log"."country", '')) <= 64 and char_length(coalesce("dm_link_log"."city", '')) <= 100 and char_length(coalesce("dm_link_log"."device", '')) <= 20 and char_length(coalesce("dm_link_log"."browser", '')) <= 60 and char_length(coalesce("dm_link_log"."os", '')) <= 60 and char_length(coalesce("dm_link_log"."note", '')) <= 300)
);
--> statement-breakpoint
ALTER TABLE "dm_link_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "dm_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"template_id" uuid NOT NULL,
	"name" text NOT NULL,
	"term" integer NOT NULL,
	"till" date NOT NULL,
	"contractor_id" uuid,
	"params" jsonb,
	"notify" boolean DEFAULT false NOT NULL,
	"slug_hash" text NOT NULL,
	"slug_enc" text NOT NULL,
	"code_hash" text NOT NULL,
	"code_enc" text NOT NULL,
	"code_version" integer DEFAULT 1 NOT NULL,
	"code_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fails" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"soon_sent_at" timestamp with time zone,
	"created_by" uuid DEFAULT app.current_user_id() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "dm_links_slug_hash_unique" UNIQUE("slug_hash"),
	CONSTRAINT "dm_links_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "dm_links_fields_check" CHECK (char_length(btrim("dm_links"."name")) between 1 and 80 and "dm_links"."term" in (7, 30, 90, 180) and "dm_links"."slug_hash" ~ '^[0-9a-f]{64}$' and "dm_links"."code_hash" ~ '^[0-9a-f]{64}$' and char_length("dm_links"."slug_enc") between 1 and 200 and char_length("dm_links"."code_enc") between 1 and 200 and "dm_links"."code_version" >= 1 and "dm_links"."fails" >= 0 and ("dm_links"."params" is null or jsonb_typeof("dm_links"."params") = 'object')),
	CONSTRAINT "dm_links_revoke_check" CHECK (("dm_links"."revoked_at" is null) = ("dm_links"."revoked_by" is null))
);
--> statement-breakpoint
ALTER TABLE "dm_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dm_dash_cache" ADD CONSTRAINT "dm_dash_cache_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_dash_cache" ADD CONSTRAINT "dm_dash_cache_template_id_dm_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."dm_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_dash_views" ADD CONSTRAINT "dm_dash_views_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_dash_views" ADD CONSTRAINT "dm_dash_views_template_id_dm_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."dm_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_dash_views" ADD CONSTRAINT "dm_dash_views_user_fk" FOREIGN KEY ("user_id","org_id") REFERENCES "public"."users"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_dashboard_drafts" ADD CONSTRAINT "dm_dashboard_drafts_template_id_dm_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."dm_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_dashboard_drafts" ADD CONSTRAINT "dm_dashboard_drafts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_dashboards" ADD CONSTRAINT "dm_dashboards_template_id_dm_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."dm_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_dashboards" ADD CONSTRAINT "dm_dashboards_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_link_grants" ADD CONSTRAINT "dm_link_grants_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_link_grants" ADD CONSTRAINT "dm_link_grants_link_fk" FOREIGN KEY ("link_id","org_id") REFERENCES "public"."dm_links"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_link_log" ADD CONSTRAINT "dm_link_log_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_link_log" ADD CONSTRAINT "dm_link_log_link_fk" FOREIGN KEY ("link_id","org_id") REFERENCES "public"."dm_links"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_links" ADD CONSTRAINT "dm_links_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_links" ADD CONSTRAINT "dm_links_template_id_dm_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."dm_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_links" ADD CONSTRAINT "dm_links_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_links" ADD CONSTRAINT "dm_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_links" ADD CONSTRAINT "dm_links_created_by_fk" FOREIGN KEY ("created_by","org_id") REFERENCES "public"."users"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_links" ADD CONSTRAINT "dm_links_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dm_dash_cache_expires_idx" ON "dm_dash_cache" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "dm_dash_cache_org_idx" ON "dm_dash_cache" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "dm_dash_views_template_idx" ON "dm_dash_views" USING btree ("template_id");--> statement-breakpoint
CREATE INDEX "dm_link_grants_link_idx" ON "dm_link_grants" USING btree ("link_id","created_at");--> statement-breakpoint
CREATE INDEX "dm_link_log_link_idx" ON "dm_link_log" USING btree ("link_id","at");--> statement-breakpoint
CREATE INDEX "dm_link_log_org_idx" ON "dm_link_log" USING btree ("org_id","at");--> statement-breakpoint
CREATE INDEX "dm_link_log_at_idx" ON "dm_link_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "dm_links_org_idx" ON "dm_links" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "dm_links_contractor_idx" ON "dm_links" USING btree ("org_id","contractor_id") WHERE "dm_links"."contractor_id" is not null;--> statement-breakpoint
CREATE INDEX "dm_links_template_idx" ON "dm_links" USING btree ("template_id");--> statement-breakpoint
CREATE POLICY "dm_dash_cache_isolation" ON "dm_dash_cache" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("dm_dash_cache"."org_id" = app.current_org_id()) WITH CHECK ("dm_dash_cache"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "dm_dash_cache_admin" ON "dm_dash_cache" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("dm_dash_cache"."org_id" is null and app.current_org_id() is null and app.is_platform_admin()) WITH CHECK ("dm_dash_cache"."org_id" is null and app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
CREATE POLICY "dm_dash_views_isolation" ON "dm_dash_views" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("dm_dash_views"."org_id" = app.current_org_id()) WITH CHECK ("dm_dash_views"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "dm_dash_views_own" ON "dm_dash_views" AS RESTRICTIVE FOR ALL TO "buhuchet_app" USING ("dm_dash_views"."user_id" = app.current_user_id()) WITH CHECK ("dm_dash_views"."user_id" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "dm_dashboard_drafts_admin" ON "dm_dashboard_drafts" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());--> statement-breakpoint
CREATE POLICY "dm_dashboards_admin" ON "dm_dashboards" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());--> statement-breakpoint
CREATE POLICY "dm_dashboards_org_read" ON "dm_dashboards" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (app.current_org_id() is not null and exists (select 1 from public.dm_templates d where d.id = "dm_dashboards"."template_id"));--> statement-breakpoint
CREATE POLICY "dm_link_grants_isolation" ON "dm_link_grants" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("dm_link_grants"."org_id" = app.current_org_id()) WITH CHECK ("dm_link_grants"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "dm_link_log_isolation" ON "dm_link_log" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("dm_link_log"."org_id" = app.current_org_id()) WITH CHECK ("dm_link_log"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "dm_link_log_admin_read" ON "dm_link_log" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
CREATE POLICY "dm_links_isolation" ON "dm_links" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("dm_links"."org_id" = app.current_org_id()) WITH CHECK ("dm_links"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "dm_links_admin_read" ON "dm_links" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
CREATE POLICY "dm_links_admin_revoke" ON "dm_links" AS PERMISSIVE FOR UPDATE TO "buhuchet_app" USING (app.current_org_id() is null and app.is_platform_admin()) WITH CHECK (app.current_org_id() is null and app.is_platform_admin() and "dm_links"."revoked_at" is not null);--> statement-breakpoint
CREATE POLICY "dm_links_insert_guard" ON "dm_links" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("dm_links"."created_by" = app.current_user_id() and app.current_org_id() is not null and "dm_links"."revoked_at" is null and "dm_links"."closed_at" is null and "dm_links"."locked_until" is null and "dm_links"."fails" = 0 and "dm_links"."code_version" = 1);--> statement-breakpoint
CREATE POLICY "dm_links_update_guard" ON "dm_links" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ("dm_links"."revoked_at" is null) WITH CHECK ("dm_links"."revoked_at" is null or "dm_links"."revoked_by" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "dm_links_no_delete" ON "dm_links" AS RESTRICTIVE FOR DELETE TO "buhuchet_app" USING (false);--> statement-breakpoint
-- В самом конце (см. выше): ACCESS EXCLUSIVE на настройки организаций держится миллисекунды.
ALTER TABLE "org_settings" ADD COLUMN "dash_links" boolean DEFAULT false NOT NULL;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
