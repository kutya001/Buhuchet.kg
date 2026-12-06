-- Аудит 06.12.2026, поток С, этап 1 (после 0188 этапа 0). Номер окончательный после слияния общей сборки
-- (скилл db-migration, «Миграции по очереди»).
-- Откат — новой миграцией и только вместе с откатом кода (новый код читает `stopped` и зовёт новые
-- функции): DROP FUNCTION app.telegram_outbox_cleanup, app.job_org_times, app.telegram_bot_state,
-- app.maintenance_until; app.telegram_chat — снова с пятью столбцами; app.rate_limit_take и
-- app.rate_limit_release — тела из 0026.
--
-- Н-49. Журнал отправок Telegram чистится: отправленные, ошибки и устаревшие строки старше p_before
-- удаляются (прототип: «Сообщения хранятся 90 дней»; кнопкам под сообщением хватает 30). Строки «Ожидает»
-- не трогаются. Роль приложения сама строки журнала не удаляет (миграция 0079) — только этой функцией.
CREATE OR REPLACE FUNCTION app.telegram_outbox_cleanup(p_before timestamptz)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_count integer;
  BEGIN
    -- Только задача без пользователя и организации в контексте; срок — не позже 30 дней по часам базы
    -- (строки моложе нужны кнопкам под сообщениями), как app.telegram_outbox_expire и telegram_inbox_cleanup.
    IF app.current_user_id() IS NOT NULL OR app.current_org_id() IS NOT NULL THEN
      RETURN 0;
    END IF;
    DELETE FROM public.telegram_outbox
    WHERE status <> 'pending' AND created_at < least(p_before, now() - interval '30 days');
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.telegram_outbox_cleanup(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.telegram_outbox_cleanup(timestamptz) TO buhuchet_app;
--> statement-breakpoint
-- Н-51. Задачи «каждые 5 минут» (строки дня колокольчика, «К оплате» и напоминание о долге клиентам,
-- сообщения о повторах задач) сначала одним запросом узнают, кому пора, и открывают транзакцию только
-- этим организациям — как app.telegram_digest_orgs у напоминаний за день. Отдаёт номер организации, «Час
-- напоминаний», время строк «К оплате» и «Оплата за обслуживание» («ЧЧ:ММ», пусто — по умолчанию) и
-- были ли с p_series_since события повторов задач. Только времена и признак — данных организации нет.
CREATE OR REPLACE FUNCTION app.job_org_times(p_series_since timestamptz)
  RETURNS TABLE (org_id uuid, digest_at text, pay_at text, fee_at text, series boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT o.id,
           to_char(s.digest_time, 'HH24:MI'),
           to_char(p.at_time, 'HH24:MI'),
           to_char(f.at_time, 'HH24:MI'),
           EXISTS (
             SELECT 1 FROM public.audit_log a
             WHERE a.org_id = o.id AND a.at >= p_series_since AND a.entity = 'task'
               AND a.action IN ('series_make', 'series_end', 'series_stop')
           )
    FROM public.organizations o
    LEFT JOIN public.org_settings s ON s.org_id = o.id
    LEFT JOIN public.org_telegram_notices p ON p.org_id = o.id AND p.code = 'cp_pay'
    LEFT JOIN public.org_telegram_notices f ON f.org_id = o.id AND f.code = 'cp_fee'
    -- Только задачам без пользователя и организации в контексте: из контекста — пусто.
    WHERE app.current_user_id() IS NULL AND app.current_org_id() IS NULL
    ORDER BY o.id
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.job_org_times(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.job_org_times(timestamptz) TO buhuchet_app;
--> statement-breakpoint
-- Н-46 (ТЗ «Доработки 06.12.2026», П15). Привязанный Telegram отдаёт и «бот остановлен»: «Мой профиль»
-- и задачи напоминаний видят его без второго запроса. Новый столбец — последним: прежний код читает
-- столбцы по имени (`select *`, `SELECT * INTO` в app.auth_reset_request), лишний ему не мешает.
DROP FUNCTION app.telegram_chat(uuid);
--> statement-breakpoint
CREATE FUNCTION app.telegram_chat(p_user uuid)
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
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.telegram_chat(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.telegram_chat(uuid) TO buhuchet_app;
--> statement-breakpoint
-- Н-46. Бот остановлен (Telegram ответил 403 или прислал my_chat_member «kicked») или запущен снова
-- («/start», my_chat_member «member»): отметка у всех привязок этого чата — один Telegram может быть
-- привязан к нескольким логинам. Отдаёт привязки, у которых отметка сменилась, — по ним сайт пишет историю
-- и строку колокольчика. Зовут вебхук и отправка очереди без пользователя и организации в контексте; из
-- контекста — пусто (как app.telegram_outbox_expire).
CREATE FUNCTION app.telegram_bot_state(p_chat bigint, p_stopped boolean)
  RETURNS TABLE (user_id uuid, org_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF app.current_user_id() IS NOT NULL OR app.current_org_id() IS NOT NULL THEN
      RETURN;
    END IF;
    RETURN QUERY
      WITH changed AS (
        UPDATE public.telegram_links l
        SET bot_stopped_at = CASE WHEN p_stopped THEN now() END
        WHERE l.chat_id = p_chat AND (l.bot_stopped_at IS NULL) = p_stopped
        RETURNING l.user_id, l.org_id
      )
      SELECT c.user_id, c.org_id FROM changed c;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.telegram_bot_state(bigint, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.telegram_bot_state(bigint, boolean) TO buhuchet_app;
--> statement-breakpoint
-- Н-69 (П19). Вид счёта частоты `maintenance` — только флаг технических работ от владельца схемы: роль
-- приложения его не занимает и не отпускает функциями счёта (иначе сайт мог бы сам включить себе режим
-- арендой на любой срок или выключить его по номеру строки). Тела — как в 0026, плюс отказ этому виду.
CREATE OR REPLACE FUNCTION app.rate_limit_take(
    p_kind text, p_subject text, p_max integer, p_window_seconds integer, p_lease_seconds integer)
  RETURNS TABLE (outcome text, ticket bigint)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_id bigint;
  BEGIN
    IF p_kind = 'maintenance' THEN
      RETURN QUERY SELECT 'limited'::text, NULL::bigint;
      RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rate_limit:' || p_kind || ':' || p_subject, 0));
    IF p_lease_seconds IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.rate_limits r
      WHERE r.kind = p_kind AND r.subject = p_subject AND r.busy_until > clock_timestamp()
    ) THEN
      RETURN QUERY SELECT 'busy'::text, NULL::bigint;
      RETURN;
    END IF;
    IF (
      SELECT count(*) FROM public.rate_limits r
      WHERE r.kind = p_kind AND r.subject = p_subject
        AND r.at > clock_timestamp() - make_interval(secs => p_window_seconds)
    ) >= p_max THEN
      RETURN QUERY SELECT 'limited'::text, NULL::bigint;
      RETURN;
    END IF;
    INSERT INTO public.rate_limits (kind, subject, at, busy_until)
      VALUES (p_kind, p_subject, clock_timestamp(),
              clock_timestamp() + make_interval(secs => p_lease_seconds))
      RETURNING id INTO v_id;
    RETURN QUERY SELECT 'ok'::text, v_id;
  END
  $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.rate_limit_release(p_ticket bigint, p_kind text, p_subject text)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.rate_limits SET busy_until = NULL
    WHERE id = p_ticket AND kind = p_kind AND subject = p_subject AND kind <> 'maintenance'
  $$;
--> statement-breakpoint
-- Н-69 (П19). Режим технических работ на время выпуска с миграциями: до какого момента сохранение
-- отвечает 503 «Идут технические работы…». Включает и выключает команда `pnpm db:maintenance` от
-- владельца схемы (release-production.yml, до и после миграций) строкой счёта частоты вида
-- `maintenance` — без новой таблицы; срок истекает сам, если выпуск оборвался. Пусто — режим выключен.
CREATE FUNCTION app.maintenance_until()
  RETURNS timestamptz
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT max(r.busy_until) FROM public.rate_limits r
    WHERE r.kind = 'maintenance' AND r.subject = 'all' AND r.busy_until > clock_timestamp()
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.maintenance_until() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.maintenance_until() TO buhuchet_app;
