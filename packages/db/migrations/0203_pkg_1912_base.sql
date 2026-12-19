-- Доработки 19.12.2026, этап 0 — общая основа пакета одной миграцией (ТЗ ред. 355, «Порядок работ»; п. О-54):
-- П2 — функции Админки `app.admin_dict_insert/update` пишут только присланные поля: код выпуска, который ещё не
--      знает нового столбца справочника, не затирает его NULL (ночная проверка отката красная с 13.12 из-за
--      `report_types.by_place NOT NULL`, 0202);
-- П9 — свои папки файлов: таблица `file_folders` (RLS, «Витрина данных») и `files.folder_id` (пусто — основная
--      папка по источнику; удаление папки возвращает файлы в основную — ON DELETE SET NULL (folder_id));
-- П5 — вкладка Админки «БИК банков»: запись строки `app.admin_bik_save` (роль приложения справочник только
--      читает, 0194) и «Код банка в БИК» в окне банковского провайдера (`banks.bik_code` в перечне полей);
-- П6 — «По сроку в днях» (патент, полис ИП; прототип v211): признак вида `report_types.per_days`, срок в днях
--      назначения `assignments.own_days` при периоде 'D', срок строки `reports.term_days`; у строки 'D'
--      `period_start` — день «Действует с», не первое число месяца.
-- Данные не меняются: новые столбцы пустые или с постоянным значением по умолчанию (только каталог). Проверки
-- assignments и reports пересоздаются, каждая таблица читается один раз (на рабочей базе пилота — тысячи и
-- десятки тысяч строк, доли секунды); lock_timeout — чужой долгой транзакции не ждём. Откат — новой миграцией:
-- DROP TABLE file_folders, DROP COLUMN folder_id, own_days, term_days, per_days, прежние проверки из 0202 и
-- функции из 0043 — после того как код перестанет их использовать.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "file_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id() NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid DEFAULT app.current_user_id() NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "file_folders_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "file_folders_name_check" CHECK ("file_folders"."name" = btrim("file_folders"."name") and char_length("file_folders"."name") between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "file_folders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assignments" DROP CONSTRAINT "assignments_own_check";--> statement-breakpoint
ALTER TABLE "reports" DROP CONSTRAINT "reports_period_check";--> statement-breakpoint
ALTER TABLE "reports" DROP CONSTRAINT "reports_period_start_check";--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "own_days" smallint;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "term_days" smallint;--> statement-breakpoint
ALTER TABLE "report_types" ADD COLUMN "per_days" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "folder_id" uuid;--> statement-breakpoint
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_created_by_fk" FOREIGN KEY ("created_by","org_id") REFERENCES "public"."users"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "file_folders_name_key" ON "file_folders" USING btree ("org_id",lower("name"));--> statement-breakpoint
CREATE INDEX "files_folder_idx" ON "files" USING btree ("org_id","folder_id") WHERE "files"."folder_id" is not null;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_own_check" CHECK (("assignments"."own_period" is null and "assignments"."own_day" is null and "assignments"."own_month" is null and "assignments"."own_days" is null) or ("assignments"."own_period" in ('M', 'Q', 'H', 'Y') and "assignments"."own_day" between 1 and 31 and "assignments"."own_month" between case when "assignments"."own_period" = 'Y' then 1 else 0 end and 12 and "assignments"."own_days" is null) or ("assignments"."own_period" = 'D' and "assignments"."own_day" is null and "assignments"."own_month" is null and "assignments"."own_days" is not null and "assignments"."own_days" between 1 and 365));--> statement-breakpoint
-- Три проверки reports — одной командой: таблица читается один раз.
ALTER TABLE "reports"
  ADD CONSTRAINT "reports_term_check" CHECK (("reports"."period" = 'D') = ("reports"."term_days" is not null) and ("reports"."term_days" is null or "reports"."term_days" between 1 and 365)),
  ADD CONSTRAINT "reports_period_check" CHECK ("reports"."period" in ('M', 'Q', 'H', 'Y', 'D')),
  ADD CONSTRAINT "reports_period_start_check" CHECK ("reports"."period_start" = date_trunc('month', "reports"."period_start")::date or "reports"."period" = 'D');--> statement-breakpoint
CREATE POLICY "file_folders_isolation" ON "file_folders" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("file_folders"."org_id" = app.current_org_id()) WITH CHECK ("file_folders"."org_id" = app.current_org_id());
--> statement-breakpoint
CREATE POLICY "file_folders_insert_guard" ON "file_folders" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("file_folders"."created_by" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "file_folders_update_guard" ON "file_folders" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING (true) WITH CHECK ("file_folders"."updated_by" = app.current_user_id());--> statement-breakpoint
-- Папку правят только названием; организацию, автора и момент создания не переносят (как места учёта, 0202).
REVOKE UPDATE ON TABLE public.file_folders FROM buhuchet_app;--> statement-breakpoint
GRANT UPDATE (name, updated_by, updated_at, version) ON TABLE public.file_folders TO buhuchet_app;--> statement-breakpoint
-- П9: своя папка — той же организации (Drizzle не умеет SET NULL части ключа, как `files_contractor_fk` в 0040).
ALTER TABLE "files" ADD CONSTRAINT "files_folder_fk" FOREIGN KEY ("folder_id", "org_id")
  REFERENCES "public"."file_folders"("id", "org_id") ON DELETE SET NULL ("folder_id");--> statement-breakpoint
-- Перенос в папку (docs/decisions.md п. Г-1: UPDATE у files — по столбцам, миграция 0037).
GRANT UPDATE (folder_id) ON TABLE files TO buhuchet_app;--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): новые столбцы и таблица организации — обеим ролям, своими строками.
GRANT SELECT (folder_id) ON TABLE public.files TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (own_days) ON TABLE public.assignments TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (term_days) ON TABLE public.reports TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (per_days) ON TABLE public.report_types TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (id, org_id, name, created_by, updated_by, created_at, updated_at, version)
  ON TABLE public.file_folders TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.file_folders AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.file_folders AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING (org_id = (SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()));
--> statement-breakpoint
-- П6 и П5: новые поля — в перечень полей Админки (`app.admin_dict_*`, 0043); пишет их этап 1.
UPDATE app.platform_dict_specs SET columns = array_append(columns, 'per_days')
  WHERE dict = 'types' AND NOT ('per_days' = ANY (columns));--> statement-breakpoint
UPDATE app.platform_dict_specs SET columns = array_append(columns, 'bik_code')
  WHERE dict = 'banks' AND NOT ('bik_code' = ANY (columns));
--> statement-breakpoint
-- П2. Новое значение: поля перечня, которые есть в p_row (ключ — имя столбца); поля, которых нет, берут значение
-- столбца по умолчанию — код прежнего выпуска не знает нового столбца и не обнуляет его. Остальное — как в 0043:
-- код от сервера, действующее, в конце порядка, «Создал» и «Изменил» — администратор из контекста. Отвечает
-- версией; пусто — справочника нет в перечне или в контексте не администратор платформы.
-- ОТКЛОНЕНИЕ: docs/deviations.md#О-194 — непереданное поле не затирается (при добавлении — значение по умолчанию).
CREATE OR REPLACE FUNCTION app.admin_dict_insert(p_dict text, p_code text, p_row jsonb)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    spec app.platform_dict_specs;
    cols text;
    vals text;
    result integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    SELECT * INTO spec FROM app.platform_dict_specs s WHERE s.dict = p_dict;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    SELECT coalesce(string_agg(format('%I, ', c), ''), ''), coalesce(string_agg(format('r.%I, ', c), ''), '')
      INTO cols, vals FROM unnest(spec.columns) AS c WHERE p_row ? c;
    EXECUTE format(
      'INSERT INTO public.%1$I AS t (code, %2$s active, sort_order, created_at, created_by, updated_by, updated_at)
       SELECT $2, %3$s true, (SELECT coalesce(max(o.sort_order), 0) + 1 FROM public.%1$I o), now(),
              app.current_user_id(), app.current_user_id(), now()
       FROM jsonb_populate_record(NULL::public.%1$I, $1) AS r
       RETURNING t.version',
      spec.table_name, cols, vals)
      INTO result USING p_row, p_code;
    RETURN result;
  END
  $$;
--> statement-breakpoint
-- П2. Правка значения: только поля перечня, которые есть в p_row; остальные столбцы не меняются (новый столбец,
-- о котором код прежнего выпуска не знает, сохраняет значение). Версия +1, «Изменено» и «Изменил» —
-- администратор из контекста. Отвечает новой версией; пусто — нет такого значения, версия устарела или в
-- контексте не администратор платформы.
CREATE OR REPLACE FUNCTION app.admin_dict_update(p_dict text, p_code text, p_row jsonb, p_version integer)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    spec app.platform_dict_specs;
    sets text;
    result integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    SELECT * INTO spec FROM app.platform_dict_specs s WHERE s.dict = p_dict;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    SELECT coalesce(string_agg(format('%1$I = r.%1$I, ', c), ''), '')
      INTO sets FROM unnest(spec.columns) AS c WHERE p_row ? c;
    EXECUTE format(
      'UPDATE public.%1$I AS t
       SET %2$s version = t.version + 1, updated_at = now(), updated_by = app.current_user_id()
       FROM jsonb_populate_record(NULL::public.%1$I, $1) AS r
       WHERE t.code = $2 AND t.version = $3
       RETURNING t.version',
      spec.table_name, sets)
      INTO result USING p_row, p_code, p_version;
    RETURN result;
  END
  $$;
--> statement-breakpoint
-- П5. Строка «БИК банков» (прототип v107–v108 `bikDlg`, «Закрыть БИК», «Сделать активным», загрузка списка НБКР):
-- добавить (`p_version` пусто; БИК занят — 23505) или изменить по версии; БИК не меняется, удалить нельзя (в
-- реквизитах закрытый БИК показывает «БИК закрыт»). Поля p_row: swift, kind, name, address, status, successor,
-- bankCode, note; при правке поля, которых нет в p_row, не меняются («Закрыть БИК» шлёт только статус и
-- преемника). Значения проверяют ограничения таблицы (23514), банк — ключ на `banks` (23503). «Создал» и
-- «Изменил» — администратор из контекста: заданный «Изменил» не даёт `db:seed --update` затереть правку.
-- Возвращает новую версию; не администратору, устаревшей версии или нет строки — NULL.
CREATE FUNCTION app.admin_bik_save(p_bik text, p_row jsonb, p_version integer)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    IF p_version IS NULL THEN
      INSERT INTO public.bik_codes AS b (bik, swift, kind, name, address, status, successor, bank_code, note,
        created_at, created_by, updated_by, updated_at, version)
      VALUES (p_bik, coalesce(p_row ->> 'swift', ''), p_row ->> 'kind', p_row ->> 'name',
        coalesce(p_row ->> 'address', ''), coalesce(p_row ->> 'status', ''), nullif(p_row ->> 'successor', ''),
        nullif(p_row ->> 'bankCode', ''), coalesce(p_row ->> 'note', ''),
        now(), app.current_user_id(), app.current_user_id(), now(), 1)
      RETURNING b.version INTO v;
      RETURN v;
    END IF;
    UPDATE public.bik_codes b
       SET swift = CASE WHEN p_row ? 'swift' THEN coalesce(p_row ->> 'swift', '') ELSE b.swift END,
           kind = CASE WHEN p_row ? 'kind' THEN p_row ->> 'kind' ELSE b.kind END,
           name = CASE WHEN p_row ? 'name' THEN p_row ->> 'name' ELSE b.name END,
           address = CASE WHEN p_row ? 'address' THEN coalesce(p_row ->> 'address', '') ELSE b.address END,
           status = CASE WHEN p_row ? 'status' THEN coalesce(p_row ->> 'status', '') ELSE b.status END,
           successor = CASE WHEN p_row ? 'successor' THEN nullif(p_row ->> 'successor', '') ELSE b.successor END,
           bank_code = CASE WHEN p_row ? 'bankCode' THEN nullif(p_row ->> 'bankCode', '') ELSE b.bank_code END,
           note = CASE WHEN p_row ? 'note' THEN coalesce(p_row ->> 'note', '') ELSE b.note END,
           updated_by = app.current_user_id(),
           updated_at = now(),
           version = b.version + 1
     WHERE b.bik = p_bik AND b.version = p_version
    RETURNING b.version INTO v;
    RETURN v;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_bik_save(text, jsonb, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_bik_save(text, jsonb, integer) TO buhuchet_app;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
