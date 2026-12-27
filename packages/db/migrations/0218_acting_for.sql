-- Версия 223, П4: заместитель на время отпуска; П5: журнал льгот; П6: чаты новой карточки. Функции и один необязательный столбец без значения по умолчанию: данные не меняются, таблица не переписывается.
-- Общий слой API узнаёт, кого сотрудник замещает сегодня, тем же одним обращением к базе: в ответе
-- app.request_access и app.ai_access к областям роли добавлен ключ "acting" — сотрудники, чьи дела он ведёт
-- сегодня. Состав столбцов прежний: прежний код незнакомый ключ пропускает, новый код без него считает, что
-- никого, — для замещений порядок «миграция или выкладка сайта» не важен. Перерегистрации и плановым переменам
-- нового кода миграция нужна раньше сайта: так и идёт выпуск.
-- Откат — сначала выкладка прежнего сайта, потом новой миграцией: тела app.request_access из 0195, app.ai_access из 0214 и
-- app.contractor_info_log_benefits из 0217, DROP FUNCTION app.acting_for и app.contractor_telegram_move, DROP COLUMN gked_confirmation.
--
-- Кого замещает сотрудник сегодня по Бишкеку. Роль приложения её не зовёт: права на вызов нет ни у кого,
-- кроме владельца (её зовут только две функции ниже). С контекстом сверять нечего: обе функции работают до
-- выбора организации, а сотрудника берут из проверенного сеанса или подключения.
CREATE FUNCTION app.acting_for(p_employee uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT coalesce(jsonb_agg(d.absent_employee_id), '[]'::jsonb)
    FROM public.employee_substitutions d
    JOIN public.employees me ON me.id = d.substitute_employee_id AND me.org_id = d.org_id AND me.active
    WHERE d.substitute_employee_id = p_employee AND d.status = 'active'
      AND (now() AT TIME ZONE 'Asia/Bishkek')::date BETWEEN d.from_date AND d.to_date
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.acting_for(uuid) FROM PUBLIC, buhuchet_app;--> statement-breakpoint
-- Тело — из 0195, добавлен ключ "acting".
CREATE OR REPLACE FUNCTION app.request_access(
    p_token_hash text, p_ttl_days integer, p_touch_minutes integer, p_max_hours integer, p_today date)
  RETURNS TABLE (
    session_id uuid,
    user_id uuid,
    org_id uuid,
    login text,
    is_platform_admin boolean,
    must_change_password boolean,
    user_blocked boolean,
    employee_id uuid,
    employee_active boolean,
    org_status text,
    org_name text,
    touched boolean,
    full_name text,
    short_name text,
    phone text,
    role_id uuid,
    role_name text,
    is_owner boolean,
    permissions text[],
    scopes jsonb,
    sub_closed boolean
  )
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT a.session_id, a.user_id, a.org_id, a.login, a.is_platform_admin, a.must_change_password,
           a.user_blocked, a.employee_id, a.employee_active, a.org_status, a.org_name, a.touched,
           e.full_name, e.short_name, e.phone, r.id, r.name, r.is_owner,
           CASE WHEN r.id IS NULL THEN NULL ELSE ARRAY(
             SELECT rp.permission_id::text FROM public.role_permissions rp
             WHERE rp.role_id = r.id ORDER BY rp.permission_id) END,
           CASE WHEN r.id IS NULL THEN NULL ELSE (
             SELECT coalesce(jsonb_object_agg(rs.perm_group, rs.scope), '{}'::jsonb)
             FROM public.role_scopes rs WHERE rs.role_id = r.id)
             || jsonb_build_object('acting', app.acting_for(e.id)) END,
           CASE WHEN e.id IS NULL OR o.id IS NULL OR o.is_demo THEN false
             ELSE NOT (coalesce(sub.paid_until >= p_today, false) OR EXISTS (
               SELECT 1 FROM public.subscription_payments w
               WHERE w.org_id = o.id AND w.status = 'pending' AND w.opens_access)) END
    FROM app.auth_session(p_token_hash, p_ttl_days, p_touch_minutes, p_max_hours) a
    LEFT JOIN public.employees e ON e.id = a.employee_id AND e.org_id = a.org_id
    LEFT JOIN public.roles r ON r.id = e.role_id AND r.org_id = a.org_id
    LEFT JOIN public.organizations o ON o.id = a.org_id
    LEFT JOIN public.org_subscriptions sub ON sub.org_id = a.org_id
  $$;--> statement-breakpoint
-- Тело — из 0214, добавлен ключ "acting".
CREATE OR REPLACE FUNCTION app.ai_access(
    p_hash text, p_resource text, p_today date, p_idle_days integer, p_idle_days_admin integer)
  RETURNS TABLE (
    connection_id uuid, connection_name text, user_id uuid, org_id uuid, login text,
    is_platform_admin boolean, employee_id uuid, org_name text, full_name text, short_name text,
    phone text, role_id uuid, role_name text, is_owner boolean, permissions text[], scopes jsonb,
    sub_closed boolean, ai_enabled boolean, ai_access jsonb, ai_fast boolean, features jsonb,
    platform_on boolean, platform_access jsonb, platform_fast boolean,
    ai_acts jsonb, ai_day_limit integer
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    c public.ai_connections%ROWTYPE;
  BEGIN
    SELECT x.* INTO c FROM public.ai_tokens t JOIN public.ai_connections x ON x.id = t.connection_id
      WHERE t.hash = p_hash AND t.kind = 'access' AND t.expires_at > now() AND t.resource = p_resource
        AND x.closed_at IS NULL;
    IF NOT FOUND THEN
      RETURN;
    END IF;
    IF c.last_at < now() - make_interval(days =>
        CASE WHEN c.org_id IS NULL THEN p_idle_days_admin ELSE p_idle_days END) THEN
      PERFORM app.ai_close(c.id, 'idle', NULL);
      RETURN;
    END IF;
    -- «Последний запрос» — с точностью до минуты: строка подключения не переписывается каждым запросом.
    IF c.last_at < now() - interval '1 minute' THEN
      UPDATE public.ai_connections x SET last_at = now() WHERE x.id = c.id AND x.closed_at IS NULL;
    END IF;
    RETURN QUERY
    SELECT c.id, c.name, u.id, c.org_id, u.login::text, u.is_platform_admin, e.id, o.name,
           e.full_name, e.short_name, e.phone, r.id, r.name, r.is_owner,
           CASE WHEN r.id IS NULL THEN NULL ELSE ARRAY(
             SELECT rp.permission_id::text FROM public.role_permissions rp
             WHERE rp.role_id = r.id ORDER BY rp.permission_id) END,
           CASE WHEN r.id IS NULL THEN NULL ELSE (
             SELECT coalesce(jsonb_object_agg(rs.perm_group, rs.scope), '{}'::jsonb)
             FROM public.role_scopes rs WHERE rs.role_id = r.id)
             || jsonb_build_object('acting', app.acting_for(e.id)) END,
           CASE WHEN o.id IS NULL OR o.is_demo THEN false
             ELSE NOT (coalesce(sub.paid_until >= p_today, false) OR EXISTS (
               SELECT 1 FROM public.subscription_payments w
               WHERE w.org_id = o.id AND w.status = 'pending' AND w.opens_access)) END,
           coalesce(s.ai_enabled, false), coalesce(s.ai_access, '{}'::jsonb),
           coalesce(s.ai_fast AND e.ai_fast, false), coalesce(s.features, '{}'::jsonb),
           p.enabled, p.access, p.fast,
           coalesce(s.ai_acts, '{}'::jsonb), coalesce(s.ai_day_limit, 200)
    FROM public.users u
    CROSS JOIN public.ai_platform p
    LEFT JOIN public.employees e ON e.user_id = u.id AND e.org_id = c.org_id
    LEFT JOIN public.roles r ON r.id = e.role_id AND r.org_id = c.org_id
    LEFT JOIN public.organizations o ON o.id = c.org_id
    LEFT JOIN public.org_settings s ON s.org_id = c.org_id
    LEFT JOIN public.org_subscriptions sub ON sub.org_id = c.org_id
    WHERE u.id = c.user_id AND NOT u.blocked AND NOT u.must_change_password
      AND CASE WHEN c.org_id IS NULL THEN u.is_platform_admin
        ELSE e.active AND o.status = 'active' AND r.id IS NOT NULL END;
  END
  $$;--> statement-breakpoint
-- ── «Сведения по месяцам»: первая льгота карточки, заведённой без льгот ──
-- В 0217 такая льгота записывалась с начала обслуживания, будто была всегда. Строка «нет» с начала пишется
-- перед ней; у только что заведённой карточки льготы по-прежнему с начала обслуживания.
CREATE OR REPLACE FUNCTION app.contractor_info_log_benefits() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.contractor_id ELSE NEW.contractor_id END;
    v_org uuid;
    v_start date;
    v_now jsonb;
    v_was jsonb;
  BEGIN
    SELECT c.org_id, date_trunc('month', c.start_date)::date INTO v_org, v_start
      FROM public.contractors c WHERE c.id = v_id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('code', b.benefit_code, 'from', b.valid_from, 'to', b.valid_to)
        ORDER BY b.benefit_code), '[]'::jsonb) INTO v_now
      FROM public.contractor_benefits b WHERE b.contractor_id = v_id;
    SELECT m.fields -> 'benefits' INTO v_was FROM public.contractor_info_months m
      WHERE m.org_id = v_org AND m.contractor_id = v_id AND m.fields -> 'benefits' IS NOT NULL
      ORDER BY m.id DESC LIMIT 1;
    IF v_now IS DISTINCT FROM coalesce(v_was, '[]'::jsonb) THEN
      -- Льгот раньше не было, а карточку завели не сейчас: до этого месяца — «нет», а не новые льготы.
      IF v_was IS NULL AND NOT EXISTS (SELECT 1 FROM public.contractor_info_months m
          WHERE m.org_id = v_org AND m.contractor_id = v_id AND m.created_at = now()
            AND m.fields ? 'formCode' AND NOT EXISTS (SELECT 1 FROM public.contractor_info_months x
              WHERE x.org_id = v_org AND x.contractor_id = v_id AND x.id < m.id)) THEN
        v_was := '[]'::jsonb;
        INSERT INTO public.contractor_info_months (org_id, contractor_id, from_month, fields, created_by)
          VALUES (v_org, v_id, v_start, jsonb_build_object('benefits', v_was), app.current_user_id());
      END IF;
      INSERT INTO public.contractor_info_months (org_id, contractor_id, from_month, fields, created_by)
        VALUES (v_org, v_id, CASE WHEN v_was IS NULL THEN v_start ELSE app.contractor_info_from() END,
          jsonb_build_object('benefits', v_now), app.current_user_id());
    END IF;
    RETURN NULL;
  END
  $$;
--> statement-breakpoint
-- ── П6: чаты Telegram переходят к новой карточке после перерегистрации ──
-- Подключение создаёт только база (0124): роль приложения строк contractor_telegram_links не вставляет. Функция
-- переносит подключённые чаты лишь между парой карточек своей организации, где новая уже ссылается на старую.
CREATE FUNCTION app.contractor_telegram_move(p_old uuid, p_new uuid)
  RETURNS TABLE (link_id uuid, chat_id bigint, name text)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  #variable_conflict use_column
  DECLARE
    v_org uuid := app.current_org_id();
    v_by uuid := app.current_user_id();
  BEGIN
    IF v_org IS NULL OR v_by IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.contractors n JOIN public.contractors o ON o.id = n.previous_contractor_id
      WHERE n.id = p_new AND o.id = p_old AND n.org_id = v_org AND o.org_id = v_org
        AND n.service_status <> 'archived') THEN
      RAISE EXCEPTION 'чаты переносятся только на новую карточку этого контрагента' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
      WITH moved AS (
        UPDATE public.contractor_telegram_links l
          SET status = 'off', by_client = false, decided_by = v_by, decided_at = now(), updated_by = v_by,
            updated_at = now(), version = l.version + 1
          WHERE l.org_id = v_org AND l.contractor_id = p_old AND l.status = 'on'
          RETURNING l.chat_id, l.name, l.requested_at, l.no_debt
      )
      INSERT INTO public.contractor_telegram_links AS n
          (org_id, contractor_id, chat_id, name, status, requested_at, no_debt, decided_by, decided_at, updated_by)
        SELECT v_org, p_new, m.chat_id, m.name, 'on', m.requested_at, m.no_debt, v_by, now(), v_by
        FROM moved m ORDER BY m.requested_at, m.chat_id
        RETURNING n.id, n.chat_id, n.name;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contractor_telegram_move(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.contractor_telegram_move(uuid, uuid) TO buhuchet_app;--> statement-breakpoint
-- Подтверждение права на режим, данное при планировании: задача переносит его в карточку, если сведения те же.
ALTER TABLE "contractor_planned_changes" ADD COLUMN "gked_confirmation" jsonb;--> statement-breakpoint
GRANT UPDATE (gked_confirmation) ON TABLE public.contractor_planned_changes TO buhuchet_app;--> statement-breakpoint
-- Витрина данных читает таблицу по списку столбцов: новый столбец открывается отдельно, как в contractors.
GRANT SELECT (gked_confirmation) ON TABLE public.contractor_planned_changes TO buhuchet_dm_admin, buhuchet_dm_org;
