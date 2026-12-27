-- ИИ администратора платформы (версия 224, П6; docs/decisions.md п. О-120): свод отчётов по месяцам всех
-- организаций и список учётных записей с Telegram. Две функции чтения и правка одной проверки, таблицы и данные не меняются; прежний код
-- о них не знает и работает как раньше. Блокировок таблиц нет.
-- Функции чтения отвечают только незаблокированному администратору платформы, остальным — пусто. Имена клиентов, номера чатов
-- и имена в Telegram наружу не отдаются.
-- Откат — сначала прежний выпуск сайта, потом новой миграцией: DROP FUNCTION app.admin_report_months(uuid, date, date, date), app.admin_users_telegram() и
-- тело app.ai_undo_allowed из 0214.

-- Месяц срока сдачи: всего, сдано, просрочено, без суммы. «Просрочено» — как в списке отчётов (report-list.ts,
-- `overdueOf`): несданный отчёт со сдачей, срок прошёл, контрагент не приостановлен.
CREATE FUNCTION app.admin_report_months(p_org uuid, p_from date, p_to date, p_today date)
  RETURNS TABLE (month date, total integer, done integer, overdue integer, no_sum integer)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT
      date_trunc('month', r.due_date)::date,
      count(*)::integer,
      (count(*) FILTER (WHERE r.status = 'submitted'))::integer,
      (count(*) FILTER (WHERE r.status IN ('todo', 'in_progress', 'needs_fix') AND r.due_date < p_today
        AND r.act <> 'pay' AND c.service_status <> 'paused'))::integer,
      (count(*) FILTER (WHERE r.status IN ('todo', 'in_progress', 'needs_fix') AND r.act IN ('both', 'pay')
        AND r.amount IS NULL))::integer
    FROM public.reports r
    JOIN public.contractors c ON c.id = r.contractor_id AND c.org_id = r.org_id
    WHERE app.is_platform_admin()
      AND NOT r.superseded
      AND r.due_date BETWEEN p_from AND p_to
      AND (p_org IS NULL OR r.org_id = p_org)
    GROUP BY 1
    ORDER BY 1 DESC
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_report_months(uuid, date, date, date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_report_months(uuid, date, date, date) TO buhuchet_app;
--> statement-breakpoint
-- У кого Telegram привязан: только номера учётных записей.
CREATE FUNCTION app.admin_users_telegram()
  RETURNS TABLE (user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT l.user_id FROM public.telegram_links l WHERE app.is_platform_admin()
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_users_telegram() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_users_telegram() TO buhuchet_app;

--> statement-breakpoint
-- «Вернуть прежний текст» статьи (П6): своё предложение без организации отмечает «отменено» и администратор
-- платформы. У сотрудников правило прежнее (0214). Откат — вернуть тело функции из 0214.
CREATE OR REPLACE FUNCTION app.ai_undo_allowed(p_org uuid, p_user uuid)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT CASE WHEN p_org IS NULL
      THEN app.current_org_id() IS NULL AND coalesce(p_user = app.current_user_id(), false)
        AND app.is_platform_admin()
      ELSE coalesce(p_org = app.current_org_id() AND (p_user = app.current_user_id() OR EXISTS (
        SELECT 1 FROM public.employees e JOIN public.roles r ON r.id = e.role_id AND r.org_id = e.org_id
        WHERE e.org_id = p_org AND e.user_id = app.current_user_id() AND e.active AND r.is_owner)), false)
    END
  $$;
