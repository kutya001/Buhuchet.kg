-- Дашборды «Витрины данных» и просмотр по ссылке с кодом (доработки 11.12.2026: дашборды в Витрине данных и
-- просмотр по ссылке, этап 0; таблицы — миграция 0198; docs/decisions.md п. О-97). Права роли приложения,
-- выключатель «Дашборды по ссылке» для ролей Витрины и функции страницы по ссылке без входа — по образцу
-- страницы контрагента (0059): ссылку находит и код сверяет база, роль приложения без контекста организации
-- ссылок не видит. Пределы — из @buhuchet/domain (`DM_LINK_*`), передаёт API.
-- Откат: сначала API перестаёт звать функции, потом новой миграцией DROP FUNCTION всех пяти; строки
-- rate_limits видов «dm_link_ip», «dm_link_ip_lock» уберёт задача system.cleanup-rate-limits за сутки.
--
-- Ссылки: роль приложения выдаёт (политика вставки 0198) и меняет только название, «Сообщать мне», код
-- («Сменить код» снимает счёт неверных кодов, закрытие ввода и закрытие ссылки), отзыв и отметку
-- напоминания. Шаблон, контрагент, параметры, срок и адрес после выдачи не меняются; не удаляет никто.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE dm_links FROM buhuchet_app;--> statement-breakpoint
GRANT UPDATE (name, notify, code_hash, code_enc, code_version, code_at, fails, locked_until, closed_at,
  revoked_at, revoked_by, soon_sent_at, updated_at, version) ON TABLE dm_links TO buhuchet_app;--> statement-breakpoint
-- Запомненные браузеры — только функции ниже.
REVOKE ALL ON TABLE dm_link_grants FROM buhuchet_app;--> statement-breakpoint
-- Журнал открытий: строки только добавляются (смену параметра и «Обновить данные» пишет API в контексте
-- организации ссылки), удаляет только очистка старше года.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE dm_link_log FROM buhuchet_app;--> statement-breakpoint
REVOKE TRUNCATE ON TABLE dm_dash_cache, dm_dash_views, dm_dashboards, dm_dashboard_drafts
  FROM buhuchet_app;--> statement-breakpoint
-- Ролям «Витрины данных» новые таблицы закрыты (DM_CLOSED_TABLES: прав нет), новый столбец настроек
-- организации — открыт, как «Внешний доступ по API».
GRANT SELECT (dash_links) ON TABLE public.org_settings TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
-- Страница по ссылке без входа: что показать браузеру. p_slug_hash — SHA-256 адреса, p_token_hash —
-- SHA-256 токена из cookie (или пусто), p_ip_hash — SHA-256 адреса IP, p_today — «сегодня» по Бишкеку.
--   open      — браузер с запомненным верным кодом текущего номера, ссылка не отозвана, не истекла и не
--               закрыта: ссылка, организация, шаблон, контрагент, параметры и имя, которое ввёл человек;
--               работает ли она сейчас («временно не работает»), API проверяет уже в контексте организации;
--   ip_locked — с адреса было p_ip_max неверных кодов за окно: ждать до until;
--   locked    — ввод по ссылке закрыт после неверных кодов подряд до until;
--   closed    — ссылка закрыта после неверных кодов за сутки, а браузер знал её код (прототип v207:
--               «Ссылка закрыта»);
--   code      — показать ввод кода: так же для неизвестной, отозванной, истёкшей и закрытой ссылки (ТЗ блок 8,
--               пункт 8: снаружи одинаково до верного кода).
CREATE FUNCTION app.dm_link_state(p_slug_hash text, p_token_hash text, p_ip_hash text, p_today date)
  RETURNS TABLE (
    state text,
    until timestamptz,
    link_id uuid,
    org_id uuid,
    template_id uuid,
    contractor_id uuid,
    params jsonb,
    till date,
    name text,
    visitor text,
    created_by uuid
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v record;
    v_found boolean := false;
    v_visitor text;
    v_until timestamptz;
  BEGIN
    -- Без входа: организацию сверять не с чем — браузер пускает только токен из cookie (SHA-256) с текущим
    -- номером кода; данные организации API читает уже в её контексте (RLS).
    IF p_slug_hash ~ '^[0-9a-f]{64}$' THEN
      SELECT l.id, l.org_id, l.template_id, l.contractor_id, l.params, l.till, l.name, l.code_version,
          l.locked_until, l.closed_at, l.revoked_at, l.created_by
        INTO v
        FROM public.dm_links l
        WHERE l.slug_hash = p_slug_hash;
      v_found := FOUND;
    END IF;
    IF v_found AND p_token_hash ~ '^[0-9a-f]{64}$' THEN
      SELECT g.name INTO v_visitor FROM public.dm_link_grants g
        WHERE g.token_hash = p_token_hash AND g.link_id = v.id AND g.code_version = v.code_version
          AND g.expires_at > now();
      IF FOUND AND v.revoked_at IS NULL AND v.closed_at IS NULL AND v.till >= p_today THEN
        RETURN QUERY SELECT 'open'::text, NULL::timestamptz, v.id, v.org_id, v.template_id,
          v.contractor_id, v.params, v.till, v.name, v_visitor, v.created_by;
        RETURN;
      END IF;
    END IF;
    IF p_ip_hash ~ '^[0-9a-f]{64}$' THEN
      SELECT max(r.busy_until) INTO v_until FROM public.rate_limits r
        WHERE r.kind = 'dm_link_ip_lock' AND r.subject = p_ip_hash AND r.busy_until > now();
      IF v_until IS NOT NULL THEN
        RETURN QUERY SELECT 'ip_locked'::text, v_until, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
          NULL::jsonb, NULL::date, NULL::text, NULL::text, NULL::uuid;
        RETURN;
      END IF;
    END IF;
    -- Отозванная и истёкшая ссылка снаружи — как неизвестная: ни перерыва, ни «закрыта».
    IF v_found AND (v.revoked_at IS NOT NULL OR v.till < p_today) THEN
      v_found := false;
    END IF;
    IF v_found AND v.locked_until > now() THEN
      RETURN QUERY SELECT 'locked'::text, v.locked_until, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
        NULL::jsonb, NULL::date, NULL::text, NULL::text, NULL::uuid;
      RETURN;
    END IF;
    IF v_found AND v.closed_at IS NOT NULL AND p_token_hash ~ '^[0-9a-f]{64}$' AND EXISTS (
      SELECT 1 FROM public.dm_link_grants g
      WHERE g.token_hash = p_token_hash AND g.link_id = v.id AND g.code_version = v.code_version
    ) THEN
      RETURN QUERY SELECT 'closed'::text, NULL::timestamptz, NULL::uuid, NULL::uuid, NULL::uuid,
        NULL::uuid, NULL::jsonb, NULL::date, NULL::text, NULL::text, NULL::uuid;
      RETURN;
    END IF;
    RETURN QUERY SELECT 'code'::text, NULL::timestamptz, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
      NULL::jsonb, NULL::date, NULL::text, NULL::text, NULL::uuid;
  END
  $$;
--> statement-breakpoint
-- Ввод кода на странице без входа (ТЗ блок 8, пункты 2–4; прототип v207 `dlSubmit`). Попытки по одной ссылке
-- идут по очереди (строка ссылки блокируется), с одного адреса — тоже (блокировка по адресу), поэтому
-- пределы не обойти одновременными запросами. p_code_hash — SHA-256 «адрес:код», p_meta — что пишется в
-- журнал: ip, country, city, device, browser, os. Порядок:
--   1) с адреса за p_ip_window_minutes было p_ip_max неверных кодов по любым ссылкам всех организаций —
--      «ip_locked» до until, счёт не ведётся;
--   2) ввод по действующей ссылке закрыт — «locked» до until;
--   3) верный код у отозванной, истёкшей или закрытой ссылки — строка журнала «Ссылка отозвана или истекла»
--      и «gone»; неверный код у отозванной и истёкшей — как у неизвестной (только счёт по адресу);
--   4) верный код — счёт подряд снимается, браузер запоминается до p_remember_days (не больше p_max_grants
--      браузеров у ссылки, старшие забываются), строка журнала «Открыто» с именем: «ok»;
--   5) неверный код или неизвестная ссылка — +1 по адресу; у известной ссылки ещё строка журнала «Неверный
--      код» (в note — номер попытки подряд) и +1 подряд; p_day_max неверных за сутки (после последнего
--      «Сменить код») — ссылка закрыта до «Сменить код», строка журнала «Закрыто после неверных кодов» и
--      история организации («dm_close», с контрагентом ссылки), closed_now — сообщить выдавшему и владельцам;
--      иначе p_tries подряд — ввод закрыт на p_lock_minutes, счёт заново. Ответ: «ip_locked», если адрес
--      набрал предел, иначе «locked», иначе «closed» (ссылка закрыта), иначе «wrong» и сколько попыток
--      осталось с адреса.
CREATE FUNCTION app.dm_link_try_code(
    p_slug_hash text, p_code_hash text, p_ip_hash text, p_token_hash text, p_today date,
    p_visitor text, p_meta jsonb, p_tries integer, p_lock_minutes integer, p_day_max integer,
    p_ip_max integer, p_ip_window_minutes integer, p_ip_lock_minutes integer, p_remember_days integer,
    p_max_grants integer)
  RETURNS TABLE (
    outcome text,
    tries_left integer,
    until timestamptz,
    link_id uuid,
    org_id uuid,
    closed_now boolean
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v record;
    v_found boolean := false;
    v_ip_until timestamptz;
    v_ip_count integer;
    v_fails integer;
    v_day integer;
    v_until timestamptz;
    v_closed boolean := false;
    v_closed_now boolean := false;
    v_meta jsonb := coalesce(p_meta, '{}'::jsonb);
    v_gone boolean := false;
  BEGIN
    -- Без входа: организацию сверять не с чем — ссылку находит хеш адреса, организация берётся из её строки.
    IF p_ip_hash IS NULL OR p_ip_hash !~ '^[0-9a-f]{64}$' OR p_code_hash IS NULL
      OR p_code_hash !~ '^[0-9a-f]{64}$' OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
      OR p_today IS NULL OR p_visitor IS NULL OR char_length(p_visitor) NOT BETWEEN 1 AND 60
      OR jsonb_typeof(v_meta) <> 'object' OR p_tries IS NULL OR p_tries < 1 OR p_lock_minutes IS NULL
      OR p_lock_minutes < 1 OR p_day_max IS NULL OR p_day_max < 1 OR p_ip_max IS NULL OR p_ip_max < 1
      OR p_ip_window_minutes IS NULL OR p_ip_window_minutes < 1 OR p_ip_lock_minutes IS NULL
      OR p_ip_lock_minutes < 1 OR p_remember_days IS NULL OR p_remember_days < 1
      OR p_max_grants IS NULL OR p_max_grants < 1 THEN
      RAISE EXCEPTION 'dm_link_try_code: неверные параметры' USING ERRCODE = '22023';
    END IF;
    IF p_slug_hash ~ '^[0-9a-f]{64}$' THEN
      SELECT l.id, l.org_id, l.contractor_id, l.code_hash, l.code_version, l.code_at, l.fails,
          l.locked_until, l.closed_at, l.revoked_at, l.till
        INTO v
        FROM public.dm_links l
        WHERE l.slug_hash = p_slug_hash
        FOR UPDATE;
      v_found := FOUND;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('dm_link_ip:' || p_ip_hash, 0));
    SELECT max(r.busy_until) INTO v_ip_until FROM public.rate_limits r
      WHERE r.kind = 'dm_link_ip_lock' AND r.subject = p_ip_hash AND r.busy_until > now();
    IF v_ip_until IS NOT NULL THEN
      RETURN QUERY SELECT 'ip_locked'::text, NULL::integer, v_ip_until, NULL::uuid, NULL::uuid, false;
      RETURN;
    END IF;
    v_gone := v_found AND (v.revoked_at IS NOT NULL OR v.till < p_today);
    IF v_found AND NOT v_gone AND v.locked_until > now() THEN
      RETURN QUERY SELECT 'locked'::text, NULL::integer, v.locked_until, NULL::uuid, NULL::uuid, false;
      RETURN;
    END IF;
    IF v_found AND v.code_hash = p_code_hash THEN
      IF v_gone OR v.closed_at IS NOT NULL THEN
        INSERT INTO public.dm_link_log (org_id, link_id, result, name, ip, country, city, device, browser,
            os)
          VALUES (v.org_id, v.id, 'gone', p_visitor, left(v_meta ->> 'ip', 64),
            left(v_meta ->> 'country', 64), left(v_meta ->> 'city', 100), left(v_meta ->> 'device', 20),
            left(v_meta ->> 'browser', 60), left(v_meta ->> 'os', 60));
        RETURN QUERY SELECT 'gone'::text, NULL::integer, NULL::timestamptz, NULL::uuid, NULL::uuid, false;
        RETURN;
      END IF;
      UPDATE public.dm_links l SET fails = 0, locked_until = NULL WHERE l.id = v.id;
      INSERT INTO public.dm_link_grants (token_hash, org_id, link_id, code_version, name, expires_at)
        VALUES (p_token_hash, v.org_id, v.id, v.code_version, p_visitor,
          now() + make_interval(days => p_remember_days))
        ON CONFLICT (token_hash) DO UPDATE
          SET org_id = EXCLUDED.org_id, link_id = EXCLUDED.link_id, code_version = EXCLUDED.code_version,
            name = EXCLUDED.name, params = NULL, expires_at = EXCLUDED.expires_at, created_at = now();
      DELETE FROM public.dm_link_grants g
        WHERE g.link_id = v.id
          AND g.token_hash IN (
            SELECT x.token_hash FROM public.dm_link_grants x
              WHERE x.link_id = v.id
              ORDER BY x.created_at DESC, x.token_hash
              OFFSET p_max_grants
          );
      INSERT INTO public.dm_link_log (org_id, link_id, result, name, ip, country, city, device, browser, os)
        VALUES (v.org_id, v.id, 'open', p_visitor, left(v_meta ->> 'ip', 64),
          left(v_meta ->> 'country', 64), left(v_meta ->> 'city', 100), left(v_meta ->> 'device', 20),
          left(v_meta ->> 'browser', 60), left(v_meta ->> 'os', 60));
      RETURN QUERY SELECT 'ok'::text, NULL::integer, NULL::timestamptz, v.id, v.org_id, false;
      RETURN;
    END IF;
    IF v_gone THEN
      v_found := false;
    END IF;
    IF v_found THEN
      v_fails := v.fails + 1;
      INSERT INTO public.dm_link_log (org_id, link_id, result, name, ip, country, city, device, browser, os,
          note)
        VALUES (v.org_id, v.id, 'wrong', p_visitor, left(v_meta ->> 'ip', 64),
          left(v_meta ->> 'country', 64), left(v_meta ->> 'city', 100), left(v_meta ->> 'device', 20),
          left(v_meta ->> 'browser', 60), left(v_meta ->> 'os', 60), v_fails::text);
      SELECT count(*) INTO v_day FROM public.dm_link_log x
        WHERE x.link_id = v.id AND x.result = 'wrong'
          AND x.at > greatest(now() - interval '1 day', v.code_at);
      v_closed := v.closed_at IS NOT NULL;
      IF v_day >= p_day_max AND NOT v_closed THEN
        UPDATE public.dm_links l SET closed_at = now(), fails = 0, locked_until = NULL WHERE l.id = v.id;
        INSERT INTO public.dm_link_log (org_id, link_id, result, name, ip, country, city, device, browser,
            os, note)
          VALUES (v.org_id, v.id, 'closed', p_visitor, left(v_meta ->> 'ip', 64),
            left(v_meta ->> 'country', 64), left(v_meta ->> 'city', 100), left(v_meta ->> 'device', 20),
            left(v_meta ->> 'browser', 60), left(v_meta ->> 'os', 60), p_day_max::text);
        INSERT INTO public.audit_log (org_id, entity, entity_id, action, changes, contractor_id,
            actor_user_id)
          VALUES (v.org_id, 'dm_link', v.id::text, 'dm_close', '[]'::jsonb, v.contractor_id, NULL);
        v_closed := true;
        v_closed_now := true;
      ELSIF v_fails >= p_tries THEN
        v_until := now() + make_interval(mins => p_lock_minutes);
        UPDATE public.dm_links l SET fails = 0, locked_until = v_until WHERE l.id = v.id;
      ELSE
        UPDATE public.dm_links l SET fails = v_fails WHERE l.id = v.id;
      END IF;
    END IF;
    INSERT INTO public.rate_limits (kind, subject) VALUES ('dm_link_ip', p_ip_hash);
    SELECT count(*) INTO v_ip_count FROM public.rate_limits r
      WHERE r.kind = 'dm_link_ip' AND r.subject = p_ip_hash
        AND r.at > now() - make_interval(mins => p_ip_window_minutes);
    IF v_ip_count >= p_ip_max THEN
      v_ip_until := now() + make_interval(mins => p_ip_lock_minutes);
      INSERT INTO public.rate_limits (kind, subject, busy_until)
        VALUES ('dm_link_ip_lock', p_ip_hash, v_ip_until);
    END IF;
    IF v_ip_until IS NOT NULL THEN
      RETURN QUERY SELECT 'ip_locked'::text, NULL::integer, v_ip_until,
        CASE WHEN v_found THEN v.id END, CASE WHEN v_found THEN v.org_id END, v_closed_now;
    ELSIF v_until IS NOT NULL THEN
      RETURN QUERY SELECT 'locked'::text, NULL::integer, v_until, v.id, v.org_id, v_closed_now;
    ELSIF v_closed THEN
      RETURN QUERY SELECT 'closed'::text, NULL::integer, NULL::timestamptz, v.id, v.org_id, v_closed_now;
    ELSE
      RETURN QUERY SELECT 'wrong'::text, greatest(p_ip_max - v_ip_count, 0), NULL::timestamptz,
        CASE WHEN v_found THEN v.id END, CASE WHEN v_found THEN v.org_id END, false;
    END IF;
  END
  $$;
--> statement-breakpoint
-- «Выйти» на странице по ссылке: браузер забывает код этой ссылки.
CREATE FUNCTION app.dm_link_forget(p_slug_hash text, p_token_hash text)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    -- Без входа: забывается только браузер с этим токеном у этой ссылки.
    DELETE FROM public.dm_link_grants g
    USING public.dm_links l
    WHERE l.slug_hash = p_slug_hash AND g.link_id = l.id AND g.token_hash = p_token_hash
  $$;
--> statement-breakpoint
-- Данные по ссылке: какие параметры этот браузер получал в прошлый раз (журнал «Смена параметра» узнаёт
-- смену сам, а не со слов браузера; ТЗ блок 6, пункт 2). Браузер без действующего запомненного кода текущего
-- номера — known = false; иначе запоминаются новые параметры, ответ — прежние (пусто — данных ещё не было).
CREATE FUNCTION app.dm_link_seen(p_slug_hash text, p_token_hash text, p_params jsonb)
  RETURNS TABLE (known boolean, before jsonb)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_token text;
    v_before jsonb;
  BEGIN
    -- Без входа: организацию сверять не с чем — браузер пускает только токен из cookie (SHA-256).
    IF p_params IS NULL OR jsonb_typeof(p_params) <> 'object' OR octet_length(p_params::text) > 64000 THEN
      RAISE EXCEPTION 'dm_link_seen: неверные параметры' USING ERRCODE = '22023';
    END IF;
    SELECT g.token_hash, g.params INTO v_token, v_before
      FROM public.dm_link_grants g
      JOIN public.dm_links l ON l.id = g.link_id
      WHERE l.slug_hash = p_slug_hash AND g.token_hash = p_token_hash
        AND g.code_version = l.code_version AND g.expires_at > now()
        AND l.revoked_at IS NULL AND l.closed_at IS NULL
      FOR UPDATE OF g;
    IF v_token IS NULL THEN
      RETURN QUERY SELECT false, NULL::jsonb;
      RETURN;
    END IF;
    UPDATE public.dm_link_grants g SET params = p_params WHERE g.token_hash = v_token;
    RETURN QUERY SELECT true, v_before;
  END
  $$;
--> statement-breakpoint
-- Очистка по расписанию («Очистка журналов»): запомненные браузеры с истёкшим сроком, прежнего номера кода
-- и у отозванных и закрытых ссылок; журнал открытий старше p_log_days дней (не меньше года, ТЗ блок 6,
-- пункт 5); общая память дашбордов с истёкшим сроком. Отвечает, сколько строк удалено.
CREATE FUNCTION app.dm_links_cleanup(p_log_days integer)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_grants integer;
    v_log integer;
    v_cache integer;
  BEGIN
    -- Журнал открытий хранится год (ТЗ блок 6, пункт 5): срок короче — ошибка, а не стёртый журнал всех
    -- организаций. Зовёт только задача по расписанию: в контексте организации или пользователя — ничего.
    IF p_log_days IS NULL OR p_log_days < 365 THEN
      RAISE EXCEPTION 'dm_links_cleanup: неверный срок' USING ERRCODE = '22023';
    END IF;
    IF app.current_org_id() IS NOT NULL OR app.current_user_id() IS NOT NULL THEN
      RETURN 0;
    END IF;
    DELETE FROM public.dm_link_grants g
      USING public.dm_links l
      WHERE l.id = g.link_id
        AND (g.expires_at <= now() OR g.code_version <> l.code_version OR l.revoked_at IS NOT NULL
          OR l.closed_at IS NOT NULL);
    GET DIAGNOSTICS v_grants = ROW_COUNT;
    DELETE FROM public.dm_link_log x WHERE x.at < now() - make_interval(days => p_log_days);
    GET DIAGNOSTICS v_log = ROW_COUNT;
    DELETE FROM public.dm_dash_cache c WHERE c.expires_at <= now();
    GET DIAGNOSTICS v_cache = ROW_COUNT;
    RETURN v_grants + v_log + v_cache;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.dm_link_state(text, text, text, date),
  app.dm_link_try_code(text, text, text, text, date, text, jsonb, integer, integer, integer, integer,
    integer, integer, integer, integer),
  app.dm_link_forget(text, text),
  app.dm_link_seen(text, text, jsonb),
  app.dm_links_cleanup(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.dm_link_state(text, text, text, date),
  app.dm_link_try_code(text, text, text, text, date, text, jsonb, integer, integer, integer, integer,
    integer, integer, integer, integer),
  app.dm_link_forget(text, text),
  app.dm_link_seen(text, text, jsonb),
  app.dm_links_cleanup(integer) TO buhuchet_app;
