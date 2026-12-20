-- Доработки 20.12.2026, этап 0 плана стенда по прототипу v212–v214 — общая основа пакета «Сайт организации с
-- конструктором и обращения через сайт» (ТЗ, П1–П10) и мини-доработок «Папки, карточки, столбцы, фото профиля,
-- «Наши клиенты»» (П1–П9) одной миграцией (п. О-54):
-- сайт — `org_sites` (черновик и опубликованная копия, снятие с публикации, блокировка правки), `org_site_versions`
--   (10 опубликованных), `org_site_photos` (полка фото), `site_appeals` + `site_appeal_messages` (обращения и
--   переписка с контрагентом), `org_slug_history` (старый адрес 90 дней), `site_views` (просмотры по дням),
--   справочник платформы `site_templates`, жалобы `site_complaints` (только функции базы Админки и страницы без
--   входа — этапы 1–2); «Электронная почта» организации `organizations.email` (по прототипу v212);
-- мини П1–П2 — `file_folders.parent_id` (до 5 уровней, проверяет API под блокировкой) и `icon`, название не
--   повторяется внутри одной папки (было — во всей организации; имя индекса прежнее);
-- мини П6 — фото профиля `employees.photo_key`.
-- Данные не меняются: новые столбцы пустые, таблицы новые; прежний индекс названий папок строже нового — все
-- строки его проходят. Откат — новой миграцией (DROP TABLE новых таблиц, DROP COLUMN email, photo_key,
-- parent_id, icon, прежний индекс `file_folders_name_key`) — после того как код перестанет их использовать и
-- пока в одной папке верхнего уровня нет повторов из разных родителей. Блокировки: organizations, employees,
-- file_folders — ACCESS EXCLUSIVE на доли секунды (столбцы без значения по умолчанию, проверки по малым таблицам);
-- ожидание блокировки ограничено 10 с, как в 0203–0205.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "org_site_photos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"storage_key" text NOT NULL,
	"shape" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"created_by" uuid DEFAULT app.current_user_id(),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_site_photos_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "org_site_photos_shape_check" CHECK ("org_site_photos"."shape" in ('wide', 'square', 'portrait')),
	CONSTRAINT "org_site_photos_size_check" CHECK ("org_site_photos"."width" between 1 and 4096 and "org_site_photos"."height" between 1 and 4096 and "org_site_photos"."bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "org_site_photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "org_site_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"snapshot" jsonb NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_site_versions_snapshot_check" CHECK (jsonb_typeof("org_site_versions"."snapshot") = 'object')
);
--> statement-breakpoint
ALTER TABLE "org_site_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "org_sites" (
	"org_id" uuid PRIMARY KEY DEFAULT app.current_org_id() NOT NULL,
	"draft" jsonb NOT NULL,
	"published" jsonb,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"search_on" boolean DEFAULT true NOT NULL,
	"rules_ok" boolean DEFAULT false NOT NULL,
	"off_reason" text,
	"off_at" timestamp with time zone,
	"review_at" timestamp with time zone,
	"writes_off" boolean DEFAULT false NOT NULL,
	"recipients" uuid[],
	"spam_phones" text[] DEFAULT '{}'::text[] NOT NULL,
	"lock_user" uuid,
	"lock_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "org_sites_draft_check" CHECK (jsonb_typeof("org_sites"."draft") = 'object'),
	CONSTRAINT "org_sites_published_check" CHECK ("org_sites"."published" is null or jsonb_typeof("org_sites"."published") = 'object'),
	CONSTRAINT "org_sites_published_at_check" CHECK (("org_sites"."published" is null) = ("org_sites"."published_at" is null)),
	CONSTRAINT "org_sites_off_check" CHECK (("org_sites"."off_reason" is null) = ("org_sites"."off_at" is null)),
	CONSTRAINT "org_sites_off_reason_check" CHECK ("org_sites"."off_reason" is null or char_length("org_sites"."off_reason") between 1 and 1000),
	CONSTRAINT "org_sites_lock_check" CHECK (("org_sites"."lock_user" is null) = ("org_sites"."lock_at" is null))
);
--> statement-breakpoint
ALTER TABLE "org_sites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "org_slug_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"slug" text NOT NULL,
	"until" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "org_slug_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_appeal_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"appeal_id" uuid NOT NULL,
	"author" text NOT NULL,
	"user_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_appeal_messages_author_check" CHECK ("site_appeal_messages"."author" in ('client', 'staff')),
	CONSTRAINT "site_appeal_messages_staff_check" CHECK (("site_appeal_messages"."author" = 'staff') = ("site_appeal_messages"."user_id" is not null)),
	CONSTRAINT "site_appeal_messages_body_check" CHECK (char_length("site_appeal_messages"."body") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "site_appeal_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_appeals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"tg" text,
	"firm" text,
	"needs" text[] DEFAULT '{}'::text[] NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"contractor_id" uuid,
	"created_contractor_id" uuid,
	"status" text DEFAULT 'new' NOT NULL,
	"result" text,
	"responsible_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"repeats" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ip_hash" text,
	"closed_at" timestamp with time zone,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_appeals_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "site_appeals_kind_check" CHECK ("site_appeals"."kind" in ('lead', 'q', 'cp')),
	CONSTRAINT "site_appeals_status_check" CHECK ("site_appeals"."status" in ('new', 'work', 'done')),
	CONSTRAINT "site_appeals_result_check" CHECK ("site_appeals"."result" is null or "site_appeals"."result" in ('client', 'answered', 'refused', 'spam')),
	CONSTRAINT "site_appeals_closed_check" CHECK (("site_appeals"."status" = 'done') = ("site_appeals"."closed_at" is not null)),
	CONSTRAINT "site_appeals_text_check" CHECK (char_length("site_appeals"."name") between 1 and 120 and char_length("site_appeals"."body") <= 1000),
	CONSTRAINT "site_appeals_cp_check" CHECK ("site_appeals"."kind" <> 'cp' or "site_appeals"."contractor_id" is not null),
	CONSTRAINT "site_appeals_repeats_check" CHECK (jsonb_typeof("site_appeals"."repeats") = 'array')
);
--> statement-breakpoint
ALTER TABLE "site_appeals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_complaints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_org_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"reason" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"resolution" text,
	"ip_hash" text,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_complaints_reason_check" CHECK ("site_complaints"."reason" in ('impersonation', 'fraud', 'stolen', 'illegal', 'other')),
	CONSTRAINT "site_complaints_status_check" CHECK ("site_complaints"."status" in ('new', 'done')),
	CONSTRAINT "site_complaints_body_check" CHECK (char_length("site_complaints"."body") <= 1000)
);
--> statement-breakpoint
ALTER TABLE "site_complaints" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_templates" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"style" text NOT NULL,
	"theme" jsonb NOT NULL,
	"blocks" jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_templates_code_check" CHECK ("site_templates"."code" ~ '^[a-z][a-z0-9_-]{0,31}$'),
	CONSTRAINT "site_templates_theme_check" CHECK (jsonb_typeof("site_templates"."theme") = 'object'),
	CONSTRAINT "site_templates_blocks_check" CHECK (jsonb_typeof("site_templates"."blocks") = 'array')
);
--> statement-breakpoint
ALTER TABLE "site_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_views" (
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"day" date NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "site_views_pk" PRIMARY KEY("org_id","day"),
	CONSTRAINT "site_views_views_check" CHECK ("site_views"."views" >= 0)
);
--> statement-breakpoint
ALTER TABLE "site_views" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "file_folders_name_key";--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "photo_key" text;--> statement-breakpoint
ALTER TABLE "file_folders" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "file_folders" ADD COLUMN "icon" text;--> statement-breakpoint
ALTER TABLE "org_site_photos" ADD CONSTRAINT "org_site_photos_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_site_versions" ADD CONSTRAINT "org_site_versions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_site_versions" ADD CONSTRAINT "org_site_versions_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_sites" ADD CONSTRAINT "org_sites_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_sites" ADD CONSTRAINT "org_sites_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_sites" ADD CONSTRAINT "org_sites_lock_user_users_id_fk" FOREIGN KEY ("lock_user") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_sites" ADD CONSTRAINT "org_sites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_sites" ADD CONSTRAINT "org_sites_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_slug_history" ADD CONSTRAINT "org_slug_history_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_appeal_messages" ADD CONSTRAINT "site_appeal_messages_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_appeal_messages" ADD CONSTRAINT "site_appeal_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_appeal_messages" ADD CONSTRAINT "site_appeal_messages_appeal_fk" FOREIGN KEY ("appeal_id","org_id") REFERENCES "public"."site_appeals"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_appeals" ADD CONSTRAINT "site_appeals_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_appeals" ADD CONSTRAINT "site_appeals_responsible_id_users_id_fk" FOREIGN KEY ("responsible_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_appeals" ADD CONSTRAINT "site_appeals_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_appeals" ADD CONSTRAINT "site_appeals_contractor_fk" FOREIGN KEY ("contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_appeals" ADD CONSTRAINT "site_appeals_created_contractor_fk" FOREIGN KEY ("created_contractor_id","org_id") REFERENCES "public"."contractors"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_complaints" ADD CONSTRAINT "site_complaints_target_org_id_organizations_id_fk" FOREIGN KEY ("target_org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_complaints" ADD CONSTRAINT "site_complaints_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_templates" ADD CONSTRAINT "site_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_templates" ADD CONSTRAINT "site_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_views" ADD CONSTRAINT "site_views_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "org_site_photos_org_idx" ON "org_site_photos" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "org_site_versions_org_idx" ON "org_site_versions" USING btree ("org_id","published_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "org_slug_history_slug_key" ON "org_slug_history" USING btree (lower("slug"));--> statement-breakpoint
CREATE INDEX "org_slug_history_org_idx" ON "org_slug_history" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "site_appeal_messages_appeal_idx" ON "site_appeal_messages" USING btree ("appeal_id","created_at");--> statement-breakpoint
CREATE INDEX "site_appeals_org_idx" ON "site_appeals" USING btree ("org_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "site_appeals_phone_idx" ON "site_appeals" USING btree ("org_id","phone") WHERE "site_appeals"."phone" is not null;--> statement-breakpoint
CREATE INDEX "site_appeals_contractor_idx" ON "site_appeals" USING btree ("org_id","contractor_id") WHERE "site_appeals"."contractor_id" is not null;--> statement-breakpoint
CREATE INDEX "site_complaints_status_idx" ON "site_complaints" USING btree ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "site_complaints_org_idx" ON "site_complaints" USING btree ("target_org_id");--> statement-breakpoint
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_parent_fk" FOREIGN KEY ("parent_id","org_id") REFERENCES "public"."file_folders"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "file_folders_parent_idx" ON "file_folders" USING btree ("org_id","parent_id") WHERE "file_folders"."parent_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "file_folders_name_key" ON "file_folders" USING btree ("org_id",coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid),lower("name"));--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_email_check" CHECK ("organizations"."email" is null or char_length("organizations"."email") between 3 and 80);--> statement-breakpoint
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_icon_check" CHECK ("file_folders"."icon" is null or "file_folders"."icon" in ('star', 'briefcase', 'building', 'landmark', 'wallet', 'coins', 'users', 'calendar', 'archive', 'shield', 'chart', 'image', 'book', 'file', 'key'));--> statement-breakpoint
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_parent_check" CHECK ("file_folders"."parent_id" is null or "file_folders"."parent_id" <> "file_folders"."id");--> statement-breakpoint
CREATE POLICY "org_site_photos_isolation" ON "org_site_photos" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("org_site_photos"."org_id" = app.current_org_id()) WITH CHECK ("org_site_photos"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "org_site_versions_isolation" ON "org_site_versions" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("org_site_versions"."org_id" = app.current_org_id()) WITH CHECK ("org_site_versions"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "org_sites_isolation" ON "org_sites" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("org_sites"."org_id" = app.current_org_id()) WITH CHECK ("org_sites"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "org_sites_update_guard" ON "org_sites" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING (true) WITH CHECK ("org_sites"."updated_by" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "org_slug_history_isolation" ON "org_slug_history" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("org_slug_history"."org_id" = app.current_org_id()) WITH CHECK ("org_slug_history"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "site_appeal_messages_isolation" ON "site_appeal_messages" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("site_appeal_messages"."org_id" = app.current_org_id()) WITH CHECK ("site_appeal_messages"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "site_appeal_messages_insert_guard" ON "site_appeal_messages" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("site_appeal_messages"."author" = 'staff' and "site_appeal_messages"."user_id" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "site_appeals_isolation" ON "site_appeals" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("site_appeals"."org_id" = app.current_org_id()) WITH CHECK ("site_appeals"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "site_appeals_update_guard" ON "site_appeals" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING (true) WITH CHECK ("site_appeals"."updated_by" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "site_templates_read" ON "site_templates" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (true);--> statement-breakpoint
CREATE POLICY "site_views_isolation" ON "site_views" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("site_views"."org_id" = app.current_org_id()) WITH CHECK ("site_views"."org_id" = app.current_org_id());--> statement-breakpoint
-- Организацию, автора и момент создания не переносят; то, что вписал посетитель, сотрудник не меняет.
REVOKE UPDATE ON TABLE public.org_sites, public.site_appeals FROM buhuchet_app;--> statement-breakpoint
GRANT UPDATE (draft, published, published_at, published_by, search_on, rules_ok, review_at, recipients,
  spam_phones, lock_user, lock_at, updated_by, updated_at, version) ON TABLE public.org_sites TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE (created_contractor_id, status, result, responsible_id, note, repeats, closed_at, updated_by,
  updated_at, version) ON TABLE public.site_appeals TO buhuchet_app;--> statement-breakpoint
-- Опубликованные версии, переписка, прежние адреса и фото не правятся; просмотры пишет только функция страницы
-- без входа (этап 2), снятие с публикации и «Формы выключены» — только функции Админки (этап 1).
REVOKE UPDATE ON TABLE public.org_site_versions, public.site_appeal_messages, public.org_slug_history,
  public.org_site_photos FROM buhuchet_app;--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.site_views FROM buhuchet_app;--> statement-breakpoint
-- Справочник платформы: роль приложения только читает, как `bik_codes` (0194); жалобы — без политик и прав.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.site_templates FROM buhuchet_app;--> statement-breakpoint
REVOKE ALL ON TABLE public.site_complaints FROM buhuchet_app;--> statement-breakpoint
-- Мини П1–П2: папку правят названием, местом и значком (0203 — только названием).
GRANT UPDATE (parent_id, icon) ON TABLE public.file_folders TO buhuchet_app;--> statement-breakpoint
-- «Электронная почта» — поле «Основное» (права на столбцы профиля, 0015); фото профиля — у сотрудника.
GRANT UPDATE (email) ON TABLE public.organizations TO buhuchet_app;--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart/datamart-roles.ts`): новые столбцы и таблицы организации — обеим ролям,
-- своими строками; ключи хранилища и отпечатки адресов закрыты (DM_SECRET_COLUMNS), жалобы — закрыты целиком.
GRANT SELECT (email) ON TABLE public.organizations TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (parent_id, icon) ON TABLE public.file_folders TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (org_id, draft, published, published_at, published_by, search_on, rules_ok, off_reason, off_at,
  review_at, writes_off, recipients, spam_phones, lock_user, lock_at, created_by, updated_by, created_at,
  updated_at, version) ON TABLE public.org_sites TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (id, org_id, snapshot, published_by, published_at)
  ON TABLE public.org_site_versions TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (id, org_id, shape, width, height, bytes, created_by, created_at)
  ON TABLE public.org_site_photos TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (id, org_id, kind, name, phone, tg, firm, needs, body, contractor_id, created_contractor_id, status,
  result, responsible_id, note, repeats, closed_at, updated_by, created_at, updated_at, version)
  ON TABLE public.site_appeals TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (id, org_id, appeal_id, author, user_id, body, created_at)
  ON TABLE public.site_appeal_messages TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (id, org_id, slug, until, created_at)
  ON TABLE public.org_slug_history TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (org_id, day, views) ON TABLE public.site_views TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (code, name, description, style, theme, blocks, active, sort, created_by, updated_by, created_at,
  updated_at, version) ON TABLE public.site_templates TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY array['org_sites', 'org_site_versions', 'org_site_photos', 'site_appeals',
    'site_appeal_messages', 'org_slug_history', 'site_views']
  LOOP
    EXECUTE format($p$CREATE POLICY dm_admin_read ON public.%I AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
      USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
        AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin))$p$, t);
    EXECUTE format($p$CREATE POLICY dm_org_read ON public.%I AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
      USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
        AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()))$p$, t);
  END LOOP;
END $$;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.site_templates AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.site_templates AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING ((SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()) IS NOT NULL);--> statement-breakpoint
-- мини П6: «Дополните профиль: добавьте фото» — при выходе правки каждому действующему сотруднику без фото
-- одна строка колокольчика (прототип v214 `pfBellSeed`, ключ события profile_fill_v214, открывает «Мой
-- профиль»; сотрудникам, добавленным позже, строки нет — docs/deviations.md п. О-202). Текст — как в
-- прототипе; RLS таблицы владельца миграции не ограничивает, организация — из сотрудника.
INSERT INTO "bell_notifications" ("org_id", "user_id", "kind", "event", "target_kind", "target_id", "text",
  "created_at", "event_key")
SELECT e."org_id", e."user_id", 'other', 'profile_fill', 'profile', e."id"::text,
  'Дополните профиль: добавьте фото', now(), 'profile_fill_v214'
FROM "employees" e
WHERE e."active" AND e."photo_key" IS NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;