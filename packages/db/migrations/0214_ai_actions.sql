-- Доработки 25.12.2026: подключение ИИ, П13–П16 (прототип v221) — основа обеих сборок одной миграцией (п. О-54):
-- «Что ИИ может менять» по действиям и ролям, предел записанных строк в сутки, «Отменить изменение».
-- Прежние данные не меняются: новые столбцы со значением по умолчанию (без перезаписи таблиц), у всех организаций
-- все действия закрыты; прежние разрешения «Предлагать изменения» (`w` в `ai_access`) остаются лежать и
-- больше ничего не значат. Проверка `ai_log_result_check` только расширена.
-- Блокировки: org_settings, ai_log, ai_proposal_lines — ACCESS EXCLUSIVE на время пачки (проверки и индексы
-- читают таблицы целиком: журналу ИИ сутки от роду, доли секунды); users и ai_proposals — SHARE ROW EXCLUSIVE
-- (внешние ключи); audit_log и status_history — ACCESS EXCLUSIVE на миг: проверка via NOT VALID, таблицы не читаются
-- (список значений шире прежнего, старые строки подходят, новые проверяются сразу). Ожидание блокировки — 10 с.
-- `ai_log.proposal_id` — простой ключ без org_id: у администратора платформы организации нет, а строки чужой
-- организации не отдают сами функции отмены.
-- Откат сайта: прежняя версия с этой базой работает (app.ai_access с теми же параметрами, столбцов больше).
-- Откат базы — новой миграцией: DROP FUNCTION app.ai_undo_view, app.ai_undo_mark; app.ai_access вернуть из 0213;
-- DROP COLUMN этих столбцов; прежние проверки результата и via — после удаления строк 'undone' и
-- UPDATE … SET via = NULL WHERE via = 'ai_undo' владельцем базы.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "ai_log" DROP CONSTRAINT "ai_log_result_check";--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "ai_acts" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "ai_day_limit" integer DEFAULT 200 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_log" ADD COLUMN "proposal_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_log" ADD COLUMN "line_ids" uuid[];--> statement-breakpoint
ALTER TABLE "ai_proposal_lines" ADD COLUMN "undo" jsonb;--> statement-breakpoint
ALTER TABLE "ai_proposal_lines" ADD COLUMN "undone_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_proposal_lines" ADD COLUMN "undone_by" uuid;--> statement-breakpoint
ALTER TABLE "ai_log" ADD CONSTRAINT "ai_log_proposal_id_ai_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."ai_proposals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposal_lines" ADD CONSTRAINT "ai_proposal_lines_undone_by_users_id_fk" FOREIGN KEY ("undone_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_log_proposal_idx" ON "ai_log" USING btree ("proposal_id") WHERE "ai_log"."proposal_id" is not null;--> statement-breakpoint
CREATE INDEX "ai_proposal_lines_day_idx" ON "ai_proposal_lines" USING btree ("user_id","decided_at") WHERE "ai_proposal_lines"."state" = 'accepted';--> statement-breakpoint
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_ai_day_limit_check" CHECK ("org_settings"."ai_day_limit" between 1 and 1000);--> statement-breakpoint
ALTER TABLE "ai_log" ADD CONSTRAINT "ai_log_result_check" CHECK ("ai_log"."result" in ('answer', 'refused', 'error', 'proposal', 'accepted', 'rejected', 'direct', 'undone', 'sent', 'connected', 'disconnected'));--> statement-breakpoint
ALTER TABLE "ai_proposal_lines" ADD CONSTRAINT "ai_proposal_lines_undone_check" CHECK (("ai_proposal_lines"."undone_at" is null) = ("ai_proposal_lines"."undone_by" is null) and ("ai_proposal_lines"."undone_at" is null or "ai_proposal_lines"."state" = 'accepted'));--> statement-breakpoint
-- «Отменено изменение ИИ» в истории: проверки via расширены, прежние значения подходят (NOT VALID — см. шапку).
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_via_check";--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_via_check" CHECK ("audit_log"."via" is null or "audit_log"."via" in ('telegram', 'ai', 'ai_undo')) NOT VALID;--> statement-breakpoint
ALTER TABLE "status_history" DROP CONSTRAINT "status_history_via_check";--> statement-breakpoint
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_via_check" CHECK ("status_history"."via" is null or "status_history"."via" in ('telegram', 'ai', 'ai_undo')) NOT VALID;--> statement-breakpoint
-- ── Права роли приложения ──
-- Предложение по-прежнему не подменить: добавились только «что вернуть» при «Принять» и «сразу» → «ждёт», когда
-- предел суток не дал записать все строки. `undone_…` ставит только функция ниже.
GRANT UPDATE (direct) ON TABLE public.ai_proposals TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE (undo) ON TABLE public.ai_proposal_lines TO buhuchet_app;--> statement-breakpoint
-- «Витрина данных»: новые столбцы прежней таблицы.
GRANT SELECT (ai_acts, ai_day_limit) ON TABLE public.org_settings TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
-- ── Кто спрашивает: к прежнему ответу — открытые действия и предел (тело из 0213) ──
DROP FUNCTION app.ai_access(text, text, date, integer, integer);--> statement-breakpoint
CREATE FUNCTION app.ai_access(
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
             FROM public.role_scopes rs WHERE rs.role_id = r.id) END,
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
REVOKE ALL ON FUNCTION app.ai_access(text, text, date, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_access(text, text, date, integer, integer) TO buhuchet_app;--> statement-breakpoint
-- ── «Отменить изменение» (П16) ──
-- Чужое предложение роли приложения не видно (RLS), а отменить изменение может и владелец: он видит только
-- записанные строки и только своей организации. Своё — любой сотрудник. Пусто — предложения нет или оно чужое.
CREATE FUNCTION app.ai_undo_allowed(p_org uuid, p_user uuid)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT coalesce(p_org = app.current_org_id() AND (p_user = app.current_user_id() OR EXISTS (
      SELECT 1 FROM public.employees e JOIN public.roles r ON r.id = e.role_id AND r.org_id = e.org_id
      WHERE e.org_id = p_org AND e.user_id = app.current_user_id() AND e.active AND r.is_owner)), false)
  $$;--> statement-breakpoint
CREATE FUNCTION app.ai_undo_view(p_proposal uuid)
  RETURNS TABLE (
    kind text, title text, user_id uuid, connection_id uuid, ai_name text, line_id uuid, entity text,
    entity_id text, before jsonb, after jsonb, result_id text, undo jsonb,
    decided_at timestamptz, undone_at timestamptz, undone_by text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT p.kind, p.title, p.user_id, p.connection_id, c.name, l.id, l.entity, l.entity_id, l.before, l.after,
           l.result_id, l.undo, l.decided_at, l.undone_at, e.short_name
    FROM public.ai_proposals p
    JOIN public.ai_proposal_lines l ON l.proposal_id = p.id AND l.state = 'accepted'
    LEFT JOIN public.ai_connections c ON c.id = p.connection_id
    LEFT JOIN public.employees e ON e.user_id = l.undone_by AND e.org_id = p.org_id
    WHERE p.id = p_proposal AND app.ai_undo_allowed(p.org_id, p.user_id)
    ORDER BY l.ord
  $$;--> statement-breakpoint
-- Отметка «отменено» — один раз: второе нажатие ждёт первое и получает false. Прежнее значение возвращает
-- сервер той же транзакцией; не вернулось — отметка откатывается вместе с ним.
CREATE FUNCTION app.ai_undo_mark(p_line uuid)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    UPDATE public.ai_proposal_lines l SET undone_at = now(), undone_by = app.current_user_id()
      WHERE l.id = p_line AND l.state = 'accepted' AND l.undone_at IS NULL
        AND app.ai_undo_allowed(l.org_id, l.user_id);
    RETURN FOUND;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_undo_allowed(uuid, uuid) FROM PUBLIC, buhuchet_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_undo_view(uuid), app.ai_undo_mark(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_undo_view(uuid), app.ai_undo_mark(uuid) TO buhuchet_app;--> statement-breakpoint
-- Суточная уборка (0213) забывает и анкету нового контрагента, если предложение так и не приняли: личные данные
-- (телефон, почта, адрес) после срока не нужны. Остальное — как в 0213.
CREATE OR REPLACE FUNCTION app.ai_cleanup(p_keep_days integer, p_idle_days integer, p_idle_days_admin integer)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_n integer;
  BEGIN
    PERFORM app.ai_close(c.id, 'idle', NULL) FROM public.ai_connections c
      WHERE c.closed_at IS NULL AND c.last_at < now() - make_interval(days =>
        CASE WHEN c.org_id IS NULL THEN p_idle_days_admin ELSE p_idle_days END);
    DELETE FROM public.ai_codes k WHERE k.expires_at < now() - interval '1 day';
    DELETE FROM public.ai_tokens t WHERE t.expires_at < now() - interval '1 day';
    DELETE FROM public.ai_clients c WHERE c.used_at IS NULL AND c.created_at < now() - interval '7 days';
    UPDATE public.ai_proposal_lines l SET after = l.after - 'draft' - 'request'
      FROM public.ai_proposals p
      WHERE p.id = l.proposal_id AND p.kind = 'cp_new' AND p.expires_at < now() AND l.after ? 'draft';
    DELETE FROM public.ai_log l WHERE l.at < now() - make_interval(days => greatest(p_keep_days, 365));
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
  END
  $$;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
