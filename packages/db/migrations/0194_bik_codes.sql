-- Аудит 06.12.2026, этап 3, поток С, Н-73: справочник платформы «БИК банков» (ТЗ «Справочники платформы» →
-- «БИК банков», прототип v107) и «Код банка в БИК» у «Банковских провайдеров». Новая таблица без org_id и
-- новый пустой столбец: данные не меняются, блокировка banks — на мгновение (ADD COLUMN без значения,
-- справочник из ~40 строк). Наполнение — `pnpm db:seed --update` (refDB.json, НБКР на 01.09.2026).
-- Откат — новой миграцией: DROP TABLE bik_codes, ALTER TABLE banks DROP COLUMN bik_code.
CREATE TABLE "bik_codes" (
	"bik" text PRIMARY KEY NOT NULL,
	"swift" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"status" text DEFAULT '' NOT NULL,
	"successor" text,
	"bank_code" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "bik_codes_bik_check" CHECK ("bik_codes"."bik" ~ '^[0-9]{6}$'),
	CONSTRAINT "bik_codes_kind_check" CHECK ("bik_codes"."kind" in ('НБКР', 'Банк', 'Филиал банка', 'ЦК КР', 'Нерезидент')),
	CONSTRAINT "bik_codes_status_check" CHECK ("bik_codes"."status" in ('Активный', 'Введены ограничения', 'Приостановлен', 'Закрыт', '')),
	CONSTRAINT "bik_codes_successor_check" CHECK ("bik_codes"."successor" is null or ("bik_codes"."successor" ~ '^[0-9]{6}$' and "bik_codes"."successor" <> "bik_codes"."bik"))
);
--> statement-breakpoint
ALTER TABLE "bik_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "banks" ADD COLUMN "bik_code" text;--> statement-breakpoint
ALTER TABLE "bik_codes" ADD CONSTRAINT "bik_codes_bank_code_banks_code_fk" FOREIGN KEY ("bank_code") REFERENCES "public"."banks"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bik_codes" ADD CONSTRAINT "bik_codes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bik_codes" ADD CONSTRAINT "bik_codes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "banks_bik_code_key" ON "banks" USING btree ("bik_code");--> statement-breakpoint
ALTER TABLE "banks" ADD CONSTRAINT "banks_bik_code_check" CHECK ("banks"."bik_code" is null or ("banks"."bik_code" ~ '^[0-9]{3}$' and "banks"."kind" = 'bank'));--> statement-breakpoint
CREATE POLICY "bik_codes_read" ON "bik_codes" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (true);
--> statement-breakpoint
-- Справочник платформы: роль приложения только читает, как `avg_wages` (0185).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE bik_codes FROM buhuchet_app;--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): справочник платформы — обеим ролям целиком.
GRANT SELECT (bik, swift, kind, name, address, status, successor, bank_code, note, created_at, created_by, updated_by,
  updated_at, version)
  ON TABLE public.bik_codes TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (bik_code) ON TABLE public.banks TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.bik_codes AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.bik_codes AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING ((SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()) IS NOT NULL);
