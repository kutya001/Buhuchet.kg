-- Аудит 06.12.2026, этап 2, поток С. Только функции: таблицы и данные не меняются, блокировок таблиц нет.
-- Откат — новой миграцией с прежними телами функций (0190 — app.telegram_chat, 0026 — app.rate_limit_cleanup)
-- и DROP FUNCTION новых. Схема совместима с прежним кодом: прежние функции зовутся с теми же аргументами и
-- отдают те же столбцы.
--
-- Хвост проверки сборки этапа 1. Привязанный Telegram пользователя: из контекста организации — только
-- пользователь этой организации (вызов из модуля чужого пользователя не прочитает); без организации в
-- контексте (вход, «Мой профиль» администратора, задачи по расписанию, вебхук) — как прежде.
CREATE OR REPLACE FUNCTION app.telegram_chat(p_user uuid)
  RETURNS TABLE (chat_id bigint, username text, first_name text, linked_at timestamptz,
                 shared boolean, stopped boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT l.chat_id, l.username, l.first_name, l.linked_at,
           EXISTS (SELECT 1 FROM public.telegram_links o
                   WHERE o.chat_id = l.chat_id AND o.user_id <> l.user_id),
           l.bot_stopped_at IS NOT NULL
    FROM public.telegram_links l
    WHERE l.user_id = p_user
      AND (app.current_org_id() IS NULL OR l.org_id = app.current_org_id())
  $$;
--> statement-breakpoint
-- Хвост проверки сборки этапа 1. Очистка счёта частоты не удаляет строки моложе суток, какой бы срок ей
-- ни передали: самое длинное окно пределов — сутки (код страницы в Telegram), и короткий срок обнулил
-- бы счёт. Строки «заняты» (busy_until впереди, в том числе флаг технических работ) — как прежде, не
-- удаляются.
CREATE OR REPLACE FUNCTION app.rate_limit_cleanup(p_keep_seconds integer)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH gone AS (
      DELETE FROM public.rate_limits
      WHERE at <= clock_timestamp() - make_interval(secs => greatest(coalesce(p_keep_seconds, 0), 86400))
        AND (busy_until IS NULL OR busy_until <= clock_timestamp())
      RETURNING 1
    )
    SELECT count(*)::integer FROM gone
  $$;
--> statement-breakpoint
-- Н-36. Занятое место только названных организаций — для строк страницы «Подписок» (прежде список считал
-- место всех организаций на каждый запрос). Подсчёт — тот же, что у app.org_usage: готовые файлы без
-- документов заявок и присланные клиентом, ещё не принятые. Видимость — как у app.org_usage:
-- администратор платформы без организации в контексте — любые, из контекста организации — только своя.
CREATE FUNCTION app.org_bytes_used(p_orgs uuid[])
  RETURNS TABLE (org_id uuid, bytes_used bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT o.id,
      (SELECT coalesce(sum(f.size_bytes), 0)::bigint FROM public.files f
        WHERE f.org_id = o.id AND f.state = 'ready' AND f.source_kind <> 'lead')
      + (SELECT coalesce(sum(s.size_bytes), 0)::bigint FROM public.contractor_sent_files s
        WHERE s.org_id = o.id AND s.state = 'ready' AND s.status <> 'accepted')
    FROM public.organizations o
    WHERE o.id = ANY (p_orgs)
      AND CASE
        WHEN app.current_org_id() IS NOT NULL THEN o.id = app.current_org_id()
        ELSE app.is_platform_admin()
      END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.org_bytes_used(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.org_bytes_used(uuid[]) TO buhuchet_app;
--> statement-breakpoint
-- Н-38 (ТЗ «Доработки 06.12.2026», П17). «Заблокировать» и «Разблокировать» другого администратора
-- платформы: только администратор платформы без организации в контексте, не себя, только учётную запись
-- администратора платформы, по версии. Обе строки блокируются по порядку номеров, и вошедший сам должен
-- быть не заблокирован: два администратора, заблокировавшие друг друга одновременно, не оставят платформу
-- без администраторов — второй получит «изменено» после первого. Блокировка завершает сеансы (причина в
-- журнале сеансов — «заблокирован»). Ответ — новая версия и сколько сеансов ещё действовало; пустой
-- ответ (ни одной строки) — нельзя или версия устарела. Запись в историю пишет сервер в той же транзакции (platform_audit_log).
CREATE FUNCTION app.admin_set_platform_admin_blocked(p_user uuid, p_blocked boolean, p_version integer)
  RETURNS TABLE (version integer, ended integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_actor uuid := app.current_user_id();
    v_version integer;
    v_ended integer := 0;
  BEGIN
    IF v_actor IS NULL OR app.current_org_id() IS NOT NULL OR NOT app.is_platform_admin()
       OR p_user IS NULL OR p_blocked IS NULL OR p_user = v_actor THEN
      RETURN;
    END IF;
    PERFORM 1 FROM public.users u WHERE u.id IN (v_actor, p_user) ORDER BY u.id FOR UPDATE;
    IF NOT EXISTS (SELECT 1 FROM public.users u
                   WHERE u.id = v_actor AND u.is_platform_admin AND NOT u.blocked) THEN
      RETURN;
    END IF;
    UPDATE public.users u
      SET blocked = p_blocked, version = u.version + 1, updated_at = now()
      WHERE u.id = p_user AND u.version = p_version AND u.is_platform_admin
        AND u.blocked IS DISTINCT FROM p_blocked
      RETURNING u.version INTO v_version;
    IF v_version IS NULL THEN
      RETURN;
    END IF;
    IF p_blocked THEN
      PERFORM set_config('app.session_end', 'blocked', true);
      WITH gone AS (
        DELETE FROM public.sessions s WHERE s.user_id = p_user RETURNING s.expires_at
      )
      SELECT count(*) FILTER (WHERE gone.expires_at > now())::integer INTO v_ended FROM gone;
      PERFORM set_config('app.session_end', '', true);
    END IF;
    RETURN QUERY SELECT v_version, v_ended;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_set_platform_admin_blocked(uuid, boolean, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_set_platform_admin_blocked(uuid, boolean, integer) TO buhuchet_app;
--> statement-breakpoint
-- Н-38 (П17). «Завершить сеансы» другого администратора платформы: те же условия, что у блокировки, без
-- версии (данные учётной записи не меняются). Ответ — сколько сеансов ещё действовало; NULL — нельзя.
-- Сеансы администраторов платформы — без организации, поэтому роль приложения их не видит (RLS sessions):
-- только эта функция.
CREATE FUNCTION app.admin_end_platform_admin_sessions(p_user uuid)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_actor uuid := app.current_user_id();
    v_ended integer;
  BEGIN
    IF v_actor IS NULL OR app.current_org_id() IS NOT NULL OR NOT app.is_platform_admin()
       OR p_user IS NULL OR p_user = v_actor THEN
      RETURN NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_platform_admin) THEN
      RETURN NULL;
    END IF;
    PERFORM set_config('app.session_end', 'admin', true);
    WITH gone AS (
      DELETE FROM public.sessions s WHERE s.user_id = p_user RETURNING s.expires_at
    )
    SELECT count(*) FILTER (WHERE gone.expires_at > now())::integer INTO v_ended FROM gone;
    PERFORM set_config('app.session_end', '', true);
    RETURN v_ended;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_end_platform_admin_sessions(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_end_platform_admin_sessions(uuid) TO buhuchet_app;
