-- Ссылки на дашборды, этап 2 (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке,
-- блок 5, пункт 12; блок 6, пункт 3; прототип v207 `dlTell`, `renderDmLinks`): новый вид отправки Telegram
-- `dm_link` (ссылку закрыли неверные коды, срок через 7 дней, дашборд открыли по ссылке) и имена выдавшего и
-- отозвавшего для вкладки «Ссылки» Админки; число своих представлений шаблона для подтверждения «Опубликовать
-- версию N?» (блок 2, пункт 4; прототип `ddDesign`). Блокировки ждём не дольше 10 с (как 0198, 0200):
-- telegram_outbox — смена проверки вида: ACCESS EXCLUSIVE до конца пачки новых миграций (мигратор применяет
-- их одной транзакцией), новая проверка читает все строки очереди (хранятся 90 дней; оценка — до ~100 тыс.
-- строк, чтение — меньше секунды); ждут отправка Telegram и действия сайта, которые ставят сообщения в
-- очередь. Откат — новой миграцией: удалить строки вида 'dm_link', вернуть проверку без
-- него и удалить обе функции (DROP FUNCTION); данных других видов миграция не меняет.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "telegram_outbox" DROP CONSTRAINT "telegram_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "telegram_outbox" ADD CONSTRAINT "telegram_outbox_kind_check" CHECK ("telegram_outbox"."kind" in ('reminders', 'task_new', 'task_on_confirm', 'task_confirmed', 'task_rework', 'task_cancelled', 'report_fix', 'code', 'linked', 'relinked', 'unlinked', 'pass_changed', 'pass_reset', 'broadcast', 'lead', 'login_locked', 'alert', 'relink_code', 'page_closed', 'bot_test', 'cp_tg_request', 'task_started', 'task_done', 'bot_ask', 'nudge', 'not_me', 'bot_cmd', 'group', 'cp_file', 'setup_link', 'sub', 'sub_check', 'storage_check', 'dm_token', 'dm_link', 'task_series_end', 'task_series_stop', 'request', 'request_new', 'request_reply'));
--> statement-breakpoint
-- Имена сотрудников, выдавших и отозвавших ссылки, для Админки (блок 6, пункт 3; прототип `dlWho`):
-- сотрудники видны только своей организации (RLS employees), а администратор платформы видит ссылки всех
-- организаций. Только администратору платформы вне организации и только тем, кто выдавал или отзывал
-- ссылки: никого другого функция не называет.
CREATE FUNCTION app.dm_link_people(p_users uuid[])
  RETURNS TABLE (user_id uuid, short_name text, active boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT e.user_id, e.short_name, e.active
    FROM public.employees e
    WHERE app.is_platform_admin() AND app.current_org_id() IS NULL
      AND e.user_id = ANY (p_users)
      AND EXISTS (SELECT 1 FROM public.dm_links l
        WHERE l.created_by = e.user_id OR l.revoked_by = e.user_id)
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.dm_link_people(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.dm_link_people(uuid[]) TO buhuchet_app;
--> statement-breakpoint
-- Сколько сотрудников всех организаций держат своё представление дашборда шаблона (блок 2, пункт 4: «Сотрудники
-- со своим представлением (N) увидят плашку…»). Представления видит только сам сотрудник (RLS
-- `dm_dash_views_own`); функция отдаёт администратору платформы вне организации только число.
CREATE FUNCTION app.dm_dash_view_count(p_template uuid)
  RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT count(*)::integer FROM public.dm_dash_views v
    WHERE app.is_platform_admin() AND app.current_org_id() IS NULL
      AND v.template_id = p_template AND v.body IS NOT NULL
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.dm_dash_view_count(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.dm_dash_view_count(uuid) TO buhuchet_app;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
