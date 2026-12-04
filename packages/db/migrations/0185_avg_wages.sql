-- «Среднемесячная зарплата по районам и городам» и ставка взноса ИП за себя (доработки 04.12.2026, ТЗ
-- «Доработки 04.12.2026: взнос ИП за себя — расчёт 6 % от среднемесячной зарплаты в «Сумме к уплате»», П5;
-- прототип v192 `refDB.avgWages`, `refDB.ipSelfRates`, admin/avg-wage.js; docs/deviations.md п. О-141).
-- Таблицы новые и пустые: блокировок больших таблиц нет. Наполняет их `pnpm db:seed` из refDB.json.
-- Роль приложения таблицы только читает: пишут функции Админки ниже, и только администратору платформы.
-- Откат: новая миграция с DROP FUNCTION этих функций и DROP TABLE avg_wages, ip_self_rates — после того как
-- код перестал их читать.
CREATE TABLE "avg_wages" (
	"key" text PRIMARY KEY NOT NULL,
	"place" text NOT NULL,
	"region" text DEFAULT '' NOT NULL,
	"offices" text[] DEFAULT '{}'::text[] NOT NULL,
	"valid_from" date NOT NULL,
	"amount" bigint,
	"source" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"verify" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "avg_wages_key_check" CHECK ("avg_wages"."key" ~ '^[a-z0-9-]{1,60}$'),
	CONSTRAINT "avg_wages_place_check" CHECK (btrim("avg_wages"."place") <> ''),
	CONSTRAINT "avg_wages_amount_check" CHECK ("avg_wages"."amount" is null or ("avg_wages"."amount" > 0 and "avg_wages"."amount" % 100 = 0)),
	CONSTRAINT "avg_wages_offices_check" CHECK (array_position("avg_wages"."offices", null) is null),
	CONSTRAINT "avg_wages_text_check" CHECK (place !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and region !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and source !~ '[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and note !~ '[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and length(place) <= 200 and length(region) <= 200 and length(source) <= 1000 and length(note) <= 2000 and cardinality(offices) <= 50)
);
--> statement-breakpoint
ALTER TABLE "avg_wages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ip_self_rates" (
	"key" text PRIMARY KEY NOT NULL,
	"valid_from" date NOT NULL,
	"rate" numeric(5, 2) NOT NULL,
	"basis" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"verify" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ip_self_rates_key_check" CHECK ("ip_self_rates"."key" ~ '^[a-z0-9-]{1,60}$'),
	CONSTRAINT "ip_self_rates_rate_check" CHECK ("ip_self_rates"."rate" > 0 and "ip_self_rates"."rate" <= 100),
	CONSTRAINT "ip_self_rates_text_check" CHECK (basis !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and note !~ '[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and length(basis) <= 500 and length(note) <= 2000)
);
--> statement-breakpoint
ALTER TABLE "ip_self_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "avg_wages" ADD CONSTRAINT "avg_wages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avg_wages" ADD CONSTRAINT "avg_wages_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ip_self_rates" ADD CONSTRAINT "ip_self_rates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ip_self_rates" ADD CONSTRAINT "ip_self_rates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ip_self_rates_from_key" ON "ip_self_rates" USING btree ("valid_from");--> statement-breakpoint
CREATE POLICY "avg_wages_read" ON "avg_wages" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (true);--> statement-breakpoint
CREATE POLICY "ip_self_rates_read" ON "ip_self_rates" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (true);
--> statement-breakpoint
-- Справочник платформы: роль приложения только читает, как `law_acts` (0183).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE avg_wages, ip_self_rates FROM buhuchet_app;--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): справочник платформы — обеим ролям целиком.
GRANT SELECT (key, place, region, offices, valid_from, amount, source, note, verify, active, created_at, created_by,
  updated_by, updated_at, version)
  ON TABLE public.avg_wages TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (key, valid_from, rate, basis, note, verify, created_at, created_by, updated_by, updated_at, version)
  ON TABLE public.ip_self_rates TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.avg_wages AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.avg_wages AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING ((SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()) IS NOT NULL);--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.ip_self_rates AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.ip_self_rates AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING ((SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()) IS NOT NULL);
--> statement-breakpoint

-- Запись среднемесячной зарплаты: добавить (`p_version` пусто; ключ занят — ошибка 23505) или изменить по
-- версии. Ключ не меняется. УГНС — только из справочника (23514, `avg_wages_offices_known`). Запись с той же
-- датой и хоть одним общим УГНС не пускает (23505, `avg_wages_from_offices`; прототип awDlg «С этой даты
-- уже есть запись … с теми же УГНС»): проверка и запись — под одной блокировкой справочника. Возвращает
-- новую версию; не администратору, устаревшей версии или нет записи — NULL.
CREATE FUNCTION app.admin_avg_wage_save(p_key text, p_row jsonb, p_version integer)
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
      INSERT INTO public.avg_wages AS w (key, place, region, offices, valid_from, amount, source, note,
        verify, active, created_at, created_by, updated_by, updated_at, version)
      VALUES (p_key, p_row ->> 'place', coalesce(p_row ->> 'region', ''), offs, d,
        (p_row ->> 'amount')::bigint, coalesce(p_row ->> 'source', ''), coalesce(p_row ->> 'note', ''),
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

-- Удалить запись по версии (прототип «Удалить»: для её месяцев расчёт возьмёт предыдущее значение).
CREATE FUNCTION app.admin_avg_wage_delete(p_key text, p_version integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    deleted integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('avg_wages'));
    DELETE FROM public.avg_wages w WHERE w.key = p_key AND w.version = p_version;
    GET DIAGNOSTICS deleted = ROW_COUNT;
    RETURN deleted > 0;
  END
  $$;
--> statement-breakpoint

-- Ставка взноса ИП за себя: добавить или изменить по версии; одна ставка на дату — уникальный индекс
-- `ip_self_rates_from_key` (23505). Возвращает новую версию; не администратору или устаревшей версии — NULL.
CREATE FUNCTION app.admin_ip_self_rate_save(p_key text, p_row jsonb, p_version integer)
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
    PERFORM pg_advisory_xact_lock(hashtext('ip_self_rates'));
    IF p_version IS NULL THEN
      INSERT INTO public.ip_self_rates AS r (key, valid_from, rate, basis, note, verify, created_at,
        created_by, updated_by, updated_at, version)
      VALUES (p_key, (p_row ->> 'validFrom')::date, (p_row ->> 'rate')::numeric,
        coalesce(p_row ->> 'basis', ''), coalesce(p_row ->> 'note', ''),
        coalesce((p_row ->> 'verify')::boolean, false), now(), app.current_user_id(),
        app.current_user_id(), now(), 1)
      RETURNING r.version INTO v;
      RETURN v;
    END IF;
    UPDATE public.ip_self_rates r
       SET valid_from = (p_row ->> 'validFrom')::date,
           rate = (p_row ->> 'rate')::numeric,
           basis = coalesce(p_row ->> 'basis', ''),
           note = coalesce(p_row ->> 'note', ''),
           verify = coalesce((p_row ->> 'verify')::boolean, false),
           updated_by = app.current_user_id(),
           updated_at = now(),
           version = r.version + 1
     WHERE r.key = p_key AND r.version = p_version
    RETURNING r.version INTO v;
    RETURN v;
  END
  $$;
--> statement-breakpoint

-- Удалить ставку по версии. Последнюю ставку удалить нельзя (прототип awRateDlg: «Удалить» — только когда
-- ставок больше одной): 23514 `ip_self_rates_last`.
CREATE FUNCTION app.admin_ip_self_rate_delete(p_key text, p_version integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    deleted integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('ip_self_rates'));
    IF (SELECT count(*) FROM public.ip_self_rates) <= 1 THEN
      RAISE EXCEPTION 'ip self rate: the last rate' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'ip_self_rates_last';
    END IF;
    DELETE FROM public.ip_self_rates r WHERE r.key = p_key AND r.version = p_version;
    GET DIAGNOSTICS deleted = ROW_COUNT;
    RETURN deleted > 0;
  END
  $$;
--> statement-breakpoint

-- Столбец «ИП» Админки (прототип awUsed): по каждой записи (или только по `p_key`) — сколько ИП (форма
-- собственности «для ИП») не в архиве с этими УГНС во всех организациях; только число. Контрагенты
-- считаются один раз по УГНС, а не заново для каждой записи. Не администратору — пусто.
CREATE FUNCTION app.admin_avg_wage_ip_counts(p_key text DEFAULT NULL)
  RETURNS TABLE (key text, n integer)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN;
    END IF;
    RETURN QUERY
      WITH per_office AS (
        SELECT c.tax_office_code AS code, count(*)::integer AS n
        FROM public.contractors c
        JOIN public.ownership_forms f ON f.code = c.form_code AND f.declaration_for = 'ip'
        WHERE c.service_status <> 'archived' AND c.tax_office_code IS NOT NULL
        GROUP BY c.tax_office_code
      )
      SELECT w.key, coalesce(sum(p.n), 0)::integer
      FROM public.avg_wages w
      LEFT JOIN LATERAL (SELECT DISTINCT x.code FROM unnest(w.offices) x(code)) o ON true
      LEFT JOIN per_office p ON p.code = o.code
      WHERE p_key IS NULL OR w.key = p_key
      GROUP BY w.key;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_avg_wage_save(text, jsonb, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_avg_wage_delete(text, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_ip_self_rate_save(text, jsonb, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_ip_self_rate_delete(text, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_avg_wage_ip_counts(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_avg_wage_save(text, jsonb, integer) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_avg_wage_delete(text, integer) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_ip_self_rate_save(text, jsonb, integer) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_ip_self_rate_delete(text, integer) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_avg_wage_ip_counts(text) TO buhuchet_app;
