-- Аудит 06.12.2026, этап 3, поток С. Только функции: таблицы и данные не меняются, блокировок таблиц нет.
-- Откат — новой миграцией с DROP FUNCTION app.rate_limit_take_distinct и app.lead_flood_take; прежний код их не
-- зовёт.
--
-- Н-23 (ТЗ «Доработки 06.12.2026», П21). Счёт разных значений с одного субъекта за окно: страница
-- контрагента по ссылке — не больше 20 разных ИНН с адреса за час. Уже встречавшееся в окне значение
-- проходит без счёта (свой контрагент открывает страницу снова), новое — занимает место, если оно есть.
-- Строки — в той же public.rate_limits: счёт — (p_kind, p_subject), отметка значения —
-- (p_kind || ':item', p_subject || ':' || p_item); чистит их общая очистка через сутки. Вызывается до
-- поиска страницы, без контекста организации: в ответе только «можно» или «предел».
CREATE OR REPLACE FUNCTION app.rate_limit_take_distinct(
    p_kind text, p_subject text, p_item text, p_max integer, p_window_seconds integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_since timestamptz;
  BEGIN
    IF p_kind IS NULL OR p_subject IS NULL OR p_item IS NULL OR p_kind = 'maintenance'
       OR p_max IS NULL OR p_max < 1 OR p_window_seconds IS NULL
       OR p_window_seconds NOT BETWEEN 1 AND 86400 THEN
      RETURN false;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rate_limit:' || p_kind || ':' || p_subject, 0));
    v_since := clock_timestamp() - make_interval(secs => p_window_seconds);
    IF EXISTS (
      SELECT 1 FROM public.rate_limits r
      WHERE r.kind = p_kind || ':item' AND r.subject = p_subject || ':' || p_item AND r.at > v_since
    ) THEN
      RETURN true;
    END IF;
    IF (
      SELECT count(*) FROM public.rate_limits r
      WHERE r.kind = p_kind AND r.subject = p_subject AND r.at > v_since
    ) >= p_max THEN
      RETURN false;
    END IF;
    INSERT INTO public.rate_limits (kind, subject, at)
      VALUES (p_kind, p_subject, clock_timestamp()),
             (p_kind || ':item', p_subject || ':' || p_item, clock_timestamp());
    RETURN true;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.rate_limit_take_distinct(text, text, text, integer, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.rate_limit_take_distinct(text, text, text, integer, integer) TO buhuchet_app;
--> statement-breakpoint
-- Н-25 (ТЗ «Доработки 06.12.2026», П18). Общий предел заявок с лендинга со всех адресов: место берётся в
-- транзакции заявки после app.lead_submit (у новой и повторной, не у ловушки и не сверх предела адреса) —
-- откат заявки откатывает и строку счёта. Строка пишется всегда; ok — до неё в окне было меньше p_max
-- (тогда администраторам уходит обычное сообщение о заявке), n — сколько заявок за окно с этой.
CREATE OR REPLACE FUNCTION app.lead_flood_take(p_max integer, p_window_seconds integer)
  RETURNS TABLE (ok boolean, n integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_before integer;
  BEGIN
    IF p_max IS NULL OR p_max < 1 OR p_window_seconds IS NULL
       OR p_window_seconds NOT BETWEEN 1 AND 86400 THEN
      RAISE EXCEPTION 'lead_flood_take: неверный предел' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rate_limit:lead_all:all', 0));
    SELECT count(*)::integer INTO v_before FROM public.rate_limits r
      WHERE r.kind = 'lead_all' AND r.subject = 'all'
        AND r.at > clock_timestamp() - make_interval(secs => p_window_seconds);
    INSERT INTO public.rate_limits (kind, subject, at) VALUES ('lead_all', 'all', clock_timestamp());
    RETURN QUERY SELECT v_before < p_max, v_before + 1;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.lead_flood_take(integer, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.lead_flood_take(integer, integer) TO buhuchet_app;
