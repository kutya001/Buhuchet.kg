-- Общая основа пакета «Исправления по аудиту 06.12.2026» (этап 0; ТЗ «Доработки 06.12.2026: исправления
-- по аудиту», ред. 315; план — раздел 3): вся база пакета одной миграцией, правила модулей — потоки Ф, Э, С
-- в этапах 1–3. Миграция совместима с прежним кодом (при выпуске она идёт до выкладки): новые столбцы
-- пустые или со значением по умолчанию, а то, что прежний код ещё пишет по-старому (стоимость проекта 0,
-- списание в бонус без получателя), правят триггеры. Откат — новой миграцией.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
-- Порядок — ради коротких блокировок (миграция идёт одной транзакцией, блокировки держатся до её
-- конца): сначала `money_operations` и заполнение получателя бонуса — самый долгий шаг, потом остальные
-- таблицы и политики, их блокировки держатся миллисекунды. Внешняя связь — после заполнения (одна
-- проверка, а не на каждую строку); проверки по большим таблицам — NOT VALID (новые строки они
-- проверяют, прежние им и так соответствуют).
ALTER TABLE "money_operations" ADD COLUMN "bonus_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "money_operations" ADD COLUMN "request_key" uuid;--> statement-breakpoint
-- П7 (Н-80): получатель «Списания в бонус» — кто отвечал за контрагента в момент списания. Код, который
-- получателя не передаёт (прежний или новый без него), получает ответственного сейчас, а без
-- ответственного — сотрудника счёта (прототип `bonusTo`). Работает в контексте организации под RLS.
CREATE FUNCTION app.money_bonus_employee_default() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    SELECT coalesce(c.responsible_employee_id, NEW.holder_employee_id) INTO NEW.bonus_employee_id
    FROM public.contractors c
    WHERE c.id = NEW.contractor_id AND c.org_id = NEW.org_id;
    RETURN NEW;
  END
  $$;--> statement-breakpoint
CREATE TRIGGER money_operations_bonus_employee BEFORE INSERT ON public.money_operations
  FOR EACH ROW WHEN (NEW.kind = 'bonus' AND NEW.bonus_employee_id IS NULL)
  EXECUTE FUNCTION app.money_bonus_employee_default();--> statement-breakpoint
-- П7: у прежних списаний получатель — по истории контрагента: «было» первой смены ответственного после
-- списания, а если смен не было — ответственный сейчас; без ответственного — сотрудник счёта (как
-- прототип v196 `audit0612`, но точнее: прототип берёт счёт, куда списание уже могло переехать).
-- Отменённые списания тоже: их показывает журнал. Версия и время правки не меняются — это не правка
-- пользователя, а новое поле.
UPDATE "money_operations" AS o SET "bonus_employee_id" = x.emp
FROM (
  SELECT b.id, coalesce(
           CASE WHEN h.found THEN h.resp ELSE c.responsible_employee_id END,
           b.holder_employee_id) AS emp
  FROM "money_operations" AS b
  JOIN "contractors" AS c ON c.id = b.contractor_id AND c.org_id = b.org_id
  LEFT JOIN LATERAL (
    SELECT true AS found,
           CASE WHEN ch ->> 'from' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN (ch ->> 'from')::uuid END AS resp
    FROM "audit_log" AS a
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(a.changes) = 'array' THEN a.changes ELSE '[]'::jsonb END) AS ch
    WHERE a.org_id = b.org_id AND a.entity = 'contractor' AND a.entity_id = b.contractor_id::text
      AND ch ->> 'field' = 'responsibleEmployeeId' AND a.at > b.created_at
    ORDER BY a.at, a.id
    LIMIT 1
  ) AS h ON true
  WHERE b.kind = 'bonus' AND b.bonus_employee_id IS NULL
) AS x
WHERE o.id = x.id AND x.emp IS NOT NULL
  AND EXISTS (SELECT 1 FROM "employees" AS e WHERE e.id = x.emp AND e.org_id = o.org_id);--> statement-breakpoint
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.money_operations WHERE kind = 'bonus' AND bonus_employee_id IS NULL;
  RAISE NOTICE 'Списания в бонус без получателя после заполнения: %', n;
END
$$;--> statement-breakpoint
ALTER TABLE "money_operations" ADD CONSTRAINT "money_operations_bonus_employee_fk" FOREIGN KEY ("bonus_employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "money_operations_bonus_employee_idx" ON "money_operations" USING btree ("org_id","bonus_employee_id") WHERE "money_operations"."bonus_employee_id" is not null;--> statement-breakpoint
CREATE INDEX "money_operations_holder_employee_idx" ON "money_operations" USING btree ("org_id","holder_employee_id") WHERE "money_operations"."holder_employee_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "money_operations_request_key" ON "money_operations" USING btree ("org_id","request_key") WHERE "money_operations"."request_key" is not null;--> statement-breakpoint
ALTER TABLE "money_operations" ADD CONSTRAINT "money_operations_bonus_employee_check" CHECK ("money_operations"."bonus_employee_id" is null or "money_operations"."kind" = 'bonus') NOT VALID;--> statement-breakpoint
ALTER TABLE "telegram_outbox" DROP CONSTRAINT "telegram_outbox_status_check";--> statement-breakpoint
ALTER TABLE "telegram_outbox" ADD CONSTRAINT "telegram_outbox_status_check" CHECK ("telegram_outbox"."status" in ('pending', 'sent', 'error', 'stale')) NOT VALID;--> statement-breakpoint
ALTER TABLE "telegram_links" ADD COLUMN "bot_stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "request_key" uuid;--> statement-breakpoint
ALTER TABLE "one_off_service_payments" ADD COLUMN "request_key" uuid;--> statement-breakpoint
ALTER TABLE "project_payments" ADD COLUMN "back" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_payments" ADD COLUMN "request_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_payments_request_key" ON "fee_payments" USING btree ("org_id","request_key") WHERE "fee_payments"."request_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "one_off_service_payments_request_key" ON "one_off_service_payments" USING btree ("org_id","request_key") WHERE "one_off_service_payments"."request_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "project_payments_request_key" ON "project_payments" USING btree ("org_id","request_key") WHERE "project_payments"."request_key" is not null;--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_plan_check";--> statement-breakpoint
-- П11 (Н-86): стоимость проекта 0 — «не задана»; уже записанные нули становятся пустыми (прототип v196,
-- миграция `audit0612`). Версия растёт: открытое окно проекта получит «изменено другим пользователем».
UPDATE "projects" SET "plan" = NULL, "version" = "version" + 1, "updated_at" = now() WHERE "plan" = 0;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_plan_check" CHECK ("projects"."plan" is null or ("projects"."plan" > 0 and "projects"."plan" <= 1000000000000));--> statement-breakpoint
-- П11: прежний код ещё может прислать стоимость 0 — до проверки она становится пустой (тот же смысл
-- «не задана»), сохранение не падает. Новый код ноль не присылает: «Укажите от 0,01 сом…» (поток Ф).
CREATE FUNCTION app.projects_plan_zero_null() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NEW.plan = 0 THEN
      NEW.plan := NULL;
    END IF;
    RETURN NEW;
  END
  $$;--> statement-breakpoint
CREATE TRIGGER projects_plan_zero_null BEFORE INSERT OR UPDATE OF plan ON public.projects
  FOR EACH ROW EXECUTE FUNCTION app.projects_plan_zero_null();--> statement-breakpoint
ALTER POLICY "video_sessions_platform_admin_read" ON "video_sessions" TO buhuchet_app USING (app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
ALTER POLICY "video_views_platform_admin_read" ON "video_views" TO buhuchet_app USING (app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
ALTER POLICY "news_reads_admin_count" ON "news_reads" TO buhuchet_app USING (app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
ALTER POLICY "dm_template_orgs_admin" ON "dm_template_orgs" TO buhuchet_app USING (app.current_org_id() is null and app.is_platform_admin()) WITH CHECK (app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
-- Н-47: строки очереди, которые ждали дольше суток (организация была заблокирована, бот отключён),
-- становятся «устарело» и не отправляются. По всем организациям — задача отправки зовёт функцию до
-- выборки (поток С, этап 1), без пользователя и организации в контексте (как 0168, 0173); из
-- контекста запроса — 0. Момент — не позже часов базы: будущая дата не делает «устарело» всё сразу.
-- Возвращает, сколько строк стало «устарело».
CREATE FUNCTION app.telegram_outbox_expire(p_now timestamptz)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    n integer;
  BEGIN
    IF app.current_user_id() IS NOT NULL OR app.current_org_id() IS NOT NULL THEN
      RETURN 0;
    END IF;
    UPDATE public.telegram_outbox
    SET status = 'stale', last_error = 'stale'
    WHERE status = 'pending' AND created_at < least(p_now, now()) - interval '1 day';
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.telegram_outbox_expire(timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.telegram_outbox_expire(timestamptz) TO buhuchet_app;--> statement-breakpoint
-- Н-37: «Справочники платформы → Виды отчётов» — «Назначен» и созданные отчёты по видам всех
-- организаций одним запросом вместо двух транзакций на организацию (подключит поток С, этап 2).
-- Правила — как `activeAssignmentCounts` и `typeReportCountsOfOrg`: назначение действует и контрагент
-- не в архиве; несданные — «К сдаче», «В работе», «На доработке», кроме заменённых уточнённым;
-- организаций — с несданными. Только числа; не администратору платформы и с организацией в контексте
-- (как 0166 и политики Н-57) — пусто.
CREATE FUNCTION app.admin_report_type_counts()
  RETURNS TABLE (code text, assigned integer, total integer, open integer, orgs integer)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF app.current_org_id() IS NOT NULL OR NOT app.is_platform_admin() THEN
      RETURN;
    END IF;
    RETURN QUERY
      WITH asg AS (
        SELECT a.report_type_code AS code, count(*)::integer AS n
        FROM public.assignments a
        JOIN public.contractors c ON c.id = a.contractor_id AND c.org_id = a.org_id
        WHERE a.ended_on IS NULL AND c.service_status <> 'archived'
        GROUP BY a.report_type_code
      ), per_org AS (
        SELECT r.report_type_code AS code, r.org_id,
               count(*)::integer AS total,
               (count(*) FILTER (WHERE r.status IN ('todo', 'in_progress', 'needs_fix')
                                   AND NOT r.superseded))::integer AS open
        FROM public.reports r
        GROUP BY r.report_type_code, r.org_id
      ), rep AS (
        SELECT p.code, sum(p.total)::integer AS total, sum(p.open)::integer AS open,
               (count(*) FILTER (WHERE p.open > 0))::integer AS orgs
        FROM per_org p
        GROUP BY p.code
      )
      SELECT coalesce(asg.code, rep.code), coalesce(asg.n, 0), coalesce(rep.total, 0),
             coalesce(rep.open, 0), coalesce(rep.orgs, 0)
      FROM asg FULL JOIN rep ON rep.code = asg.code;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_report_type_counts() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_report_type_counts() TO buhuchet_app;--> statement-breakpoint
-- Н-54: служебные роли Supabase `anon` и `authenticated` (Data API) не получают ничего в наших схемах:
-- данные держит RLS и выключенный Data API, а это третья стена. Функция — владельцу (миграции и тест);
-- на базе без этих ролей (локально, CI, VPS) ничего не делает. Права по умолчанию отбираются у роли,
-- которая создаёт таблицы (владелец миграций), — новые таблицы им тоже закрыты.
CREATE FUNCTION app.revoke_api_roles()
  RETURNS integer
  LANGUAGE plpgsql VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    r text;
    s text;
    n integer := 0;
  BEGIN
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r);
      n := n + 1;
      FOREACH s IN ARRAY ARRAY['public', 'app', 'dm'] LOOP
        CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = s);
        EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I', s, r);
        EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM %I', s, r);
        EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA %I FROM %I', s, r);
        EXECUTE format('REVOKE ALL ON SCHEMA %I FROM %I', s, r);
        EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON TABLES FROM %I', s, r);
        EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM %I', s, r);
        EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON FUNCTIONS FROM %I', s, r);
      END LOOP;
    END LOOP;
    RETURN n;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.revoke_api_roles() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
SELECT app.revoke_api_roles();--> statement-breakpoint
-- Итог в журнале выпуска: право, выданное другой ролью (на Supabase — `supabase_admin`), REVOKE от
-- владельца миграций не снимает (только WARNING) — тогда число не 0 и Data API должен быть выключен.
DO $$
DECLARE
  n integer;
BEGIN
  -- По `has_table_privilege`, а не `information_schema`: тот показывает только права, где выдавший
  -- или получивший — роль владельца миграций, и право от `supabase_admin` не увидел бы.
  SELECT count(*) INTO n
  FROM pg_class c
  JOIN pg_namespace s ON s.oid = c.relnamespace
  CROSS JOIN pg_roles r
  WHERE s.nspname IN ('public', 'app', 'dm') AND c.relkind IN ('r', 'v', 'm', 'p')
    AND r.rolname IN ('anon', 'authenticated')
    AND has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE');
  RAISE NOTICE 'Права anon и authenticated на таблицы после отзыва: %', n;
END
$$;--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): новые столбцы — обеим ролям, как остальные столбцы
-- таблиц; ключ повтора — служебный и наружу не идёт.
GRANT SELECT (bonus_employee_id) ON TABLE public.money_operations TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (back) ON TABLE public.project_payments TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (bot_stopped_at) ON TABLE public.telegram_links TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
-- Заполнено до четверти строк, у нового столбца нет статистики (docs/typical-mistakes.md № 13).
ANALYZE "money_operations";--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
