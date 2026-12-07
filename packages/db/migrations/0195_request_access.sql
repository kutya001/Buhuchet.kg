-- Аудит 06.12.2026, этап 3, поток С, Н-61. Только функция: таблицы и данные не меняются, блокировок нет.
-- Откат — новой миграцией с DROP FUNCTION app.request_access; прежний код её не зовёт, app.auth_session
-- остаётся как была.
--
-- Сеанс, права и подписка одним обращением к базе: общий слой API на каждый запрос вошедшего сотрудника
-- раньше ходил в базу трижды и больше (app.auth_session, затем транзакция с app.org_id: сотрудник и роль,
-- права, области, app.org_usage). Теперь — один вызов. Сеанс — та же app.auth_session (продление, пределы
-- срока); сотрудник, роль, права и области — только той организации, что записана в сеансе (сотрудник и
-- роль сверяются с org_id сеанса, Н-58: параметра организации у функции нет, организация берётся только из
-- сеанса по хешу токена); «доступ закрыт по подписке» — то же правило, что столбец closed у app.org_usage
-- (срок прошёл или подписки нет, нет чека на проверке, открывшего доступ; демо — никогда). Чужого сеанса
-- без его токена не прочитать: хеш токена — 64 знака из случайных 32 байт.
CREATE FUNCTION app.request_access(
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
             FROM public.role_scopes rs WHERE rs.role_id = r.id) END,
           CASE WHEN e.id IS NULL OR o.id IS NULL OR o.is_demo THEN false
             ELSE NOT (coalesce(sub.paid_until >= p_today, false) OR EXISTS (
               SELECT 1 FROM public.subscription_payments w
               WHERE w.org_id = o.id AND w.status = 'pending' AND w.opens_access)) END
    FROM app.auth_session(p_token_hash, p_ttl_days, p_touch_minutes, p_max_hours) a
    LEFT JOIN public.employees e ON e.id = a.employee_id AND e.org_id = a.org_id
    LEFT JOIN public.roles r ON r.id = e.role_id AND r.org_id = a.org_id
    LEFT JOIN public.organizations o ON o.id = a.org_id
    LEFT JOIN public.org_subscriptions sub ON sub.org_id = a.org_id
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.request_access(text, integer, integer, integer, date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.request_access(text, integer, integer, integer, date) TO buhuchet_app;
