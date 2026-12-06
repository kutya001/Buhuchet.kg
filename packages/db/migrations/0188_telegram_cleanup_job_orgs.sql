-- Аудит 06.12.2026, поток С, этап 1. Номер окончательный после слияния: в общей сборке встаёт после
-- миграции этапа 0 (скилл db-migration, «Миграции по очереди»).
--
-- Н-49. Журнал отправок Telegram чистится: отправленные, ошибки и устаревшие строки старше p_before
-- удаляются (прототип: «Сообщения хранятся 90 дней»; кнопкам под сообщением хватает 30). Строки «Ожидает»
-- не трогаются. Роль приложения сама строки журнала не удаляет (миграция 0079) — только этой функцией.
CREATE OR REPLACE FUNCTION app.telegram_outbox_cleanup(p_before timestamptz)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH gone AS (
      DELETE FROM public.telegram_outbox
      WHERE status <> 'pending' AND created_at < p_before
      RETURNING 1
    )
    SELECT count(*)::integer FROM gone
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
    ORDER BY o.id
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.job_org_times(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.job_org_times(timestamptz) TO buhuchet_app;
