-- Доработки 20.12.2026, этап 2 плана стенда по прототипу v212–v214 — «Обращения через сайт» и «Кабинет клиента»
-- (ТЗ, П1, П7–П9). Таблицы — из этапа 0 (0206), страница без входа и Админка — из этапа 1 (0207); здесь:
-- `site_appeals.repeat_at` — повторное уведомление о «Новом» дольше рабочего дня уже ушло (одно на обращение);
-- функции посетителя (роль приложения сама обращения не заводит): `app.site_appeal_add` («Написать нам»: спам,
--   повтор с того же телефона за сутки), `app.contractor_page_message` («Написать бухгалтеру» со страницы
--   контрагента), `app.site_view_add` (просмотры по дням), `app.site_moved` (прежний адрес ведёт на новый);
--   `app.site_spam_phone` (телефон, отмеченный «Спам»);
-- триггер `organizations_slug_history`: прежний адрес организации 90 дней хранится и другой организации не
--   отдаётся — при любой смене адреса (владелец, Админка) и при создании организации;
-- `app.admin_site_writes` — «Выключить / Включить «Написать нам»» (администратор платформы); `app.admin_sites` —
--   «обращений за 30 дней» без сообщений контрагентов (как в прототипе v212);
-- задачи по расписанию: `app.site_appeal_repeat_orgs`, `app.site_appeal_repeat_mark`, `app.site_cleanup` (закрытые
--   обращения старше 12 месяцев, кроме тех, из которых создан контрагент; отслужившие прежние адреса; просмотры
--   старше 60 дней);
-- раздел «Сообщения» (`msg`) страницы контрагента включён у всех организаций;
-- очередь Telegram: виды `site_appeal`, `site_appeal_rep`, `cp_msg`.
-- Прежние данные: меняется только список разделов страницы (дописан `msg`) — остальное новое и пустое.
-- Блокировки (вся пачка миграций — одна транзакция): site_appeals — ACCESS EXCLUSIVE (новый столбец без значения, только
-- метаданные; таблица на рабочем сайте пустая); organizations — SHARE ROW EXCLUSIVE (новый триггер: запись ждёт
-- конца пачки, чтение идёт); contractor_pages и org_settings — ACCESS EXCLUSIVE (сотни строк — миллисекунды, как в
-- 0200); telegram_outbox — ACCESS EXCLUSIVE последней (проверка видов читает очередь: до ~100 тыс. строк, меньше
-- секунды, как в 0207). Ожидание блокировки ограничено 10 с.
-- Откат — новой миграцией, после того как код перестанет пользоваться новым: DROP TRIGGER organizations_slug_history и
-- функций; вернуть app.site_public и тело app.admin_sites из 0207; права INSERT, DELETE на org_slug_history и DELETE на site_appeals;
-- убрать 'msg' из page_sections и hidden_sections и вернуть прежнюю проверку и значение по умолчанию (0200); удалить
-- строки очереди трёх новых видов и вернуть прежнюю проверку видов; DROP COLUMN repeat_at.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "site_appeals" ADD COLUMN "repeat_at" timestamp with time zone;--> statement-breakpoint
GRANT SELECT (repeat_at) ON TABLE public.site_appeals TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
-- Прежний адрес пишет только триггер ниже, обращения убирает только `app.site_cleanup`: роли приложения — чтение
-- прежних адресов и правка работы с обращением (0206).
REVOKE INSERT, DELETE, TRUNCATE ON TABLE public.org_slug_history FROM buhuchet_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON TABLE public.site_appeals FROM buhuchet_app;--> statement-breakpoint
-- Сайт глазами посетителя (0207) — с двумя отдельными признаками: `forms_off` — первые 30 дней неоплаты, скрыты
-- «Написать нам» и «Кабинет клиента»; `writes_off` — администратор выключил только «Написать нам» (прототип v212
-- `noForms` и `wrOff`). Столбцы ответа меняются — функция создаётся заново, остальное в ней прежнее.
DROP FUNCTION app.site_public(text, date);--> statement-breakpoint
CREATE FUNCTION app.site_public(p_slug text, p_today date)
  RETURNS TABLE (
    org_id uuid,
    name text,
    logo_key text,
    phone text,
    email text,
    address text,
    published jsonb,
    published_at timestamptz,
    search_on boolean,
    cppage boolean,
    forms_off boolean,
    writes_off boolean
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT o.id, o.name, o.logo_key, o.phone, o.email, o.address, s.published, s.published_at,
      s.search_on,
      coalesce((st.features ->> 'cppage') = 'true', false),
      NOT (o.is_demo OR coalesce(sub.paid_until >= p_today, false) OR coalesce(w.opens, false)),
      s.writes_off
    FROM public.organizations o
    JOIN public.org_settings st ON st.org_id = o.id
    JOIN public.org_sites s ON s.org_id = o.id
    LEFT JOIN public.org_subscriptions sub ON sub.org_id = o.id
    LEFT JOIN LATERAL (
      SELECT bool_or(p.opens_access) AS opens FROM public.subscription_payments p
        WHERE p.org_id = o.id AND p.status = 'pending'
    ) w ON true
    WHERE o.slug = p_slug AND o.status = 'active' AND (st.features ->> 'site') = 'true'
      AND s.published IS NOT NULL AND s.off_reason IS NULL
      AND (o.is_demo OR coalesce(sub.paid_until >= p_today - 30, false) OR coalesce(w.opens, false))
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_public(text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_public(text, date) TO buhuchet_app;--> statement-breakpoint
-- «Написать нам» (П8): обращение посетителя. Зовёт транзакция организации без пользователя (страница без входа);
-- функция сама сверяет, что сайт этой организации виден и формы включены (`app.site_public`). Ответ: `new` — новое
-- обращение; `merged` — тот же телефон за сутки: дописано к первому (до 100 повторов); `spam` — телефон отмечен
-- «Спам» и `demo` — демо-организация: ничего не записано (посетитель видит обычное «Спасибо!»); `closed` — сайт не
-- виден или формы выключены. Пределы, поле-ловушку и поля формы проверяет API до вызова, уведомления ставит он же.
CREATE FUNCTION app.site_appeal_add(
  p_kind text, p_name text, p_phone text, p_tg text, p_firm text, p_needs text[], p_body text,
  p_ip_hash text, p_today date
)
  RETURNS TABLE (outcome text, appeal_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  #variable_conflict use_column
  DECLARE
    v_org uuid := app.current_org_id();
    v_demo boolean;
    v_spam boolean;
    v_id uuid;
  BEGIN
    IF v_org IS NULL OR app.current_user_id() IS NOT NULL THEN
      RAISE EXCEPTION 'site_appeal_add: только странице сайта без входа' USING ERRCODE = '42501';
    END IF;
    IF p_kind NOT IN ('lead', 'q') OR p_phone !~ '^\+[0-9]{4,15}$' THEN
      RAISE EXCEPTION 'site_appeal_add: неверный вид или телефон' USING ERRCODE = '22023';
    END IF;
    SELECT o.is_demo, p_phone = ANY (s.spam_phones) INTO v_demo, v_spam
      FROM public.organizations o
      JOIN public.org_sites s ON s.org_id = o.id
      JOIN LATERAL app.site_public(o.slug, p_today) p ON p.org_id = o.id
        AND NOT p.forms_off AND NOT p.writes_off
      WHERE o.id = v_org;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'closed'::text, NULL::uuid;
      RETURN;
    END IF;
    IF v_demo OR v_spam THEN
      RETURN QUERY SELECT CASE WHEN v_demo THEN 'demo' ELSE 'spam' END, NULL::uuid;
      RETURN;
    END IF;
    -- Две отправки с одного телефона в одну секунду — одно обращение.
    PERFORM pg_advisory_xact_lock(hashtextextended('site_appeal:' || v_org::text || ':' || p_phone, 0));
    SELECT a.id INTO v_id FROM public.site_appeals a
      WHERE a.org_id = v_org AND a.phone = p_phone AND a.kind <> 'cp'
        AND a.created_at > now() - interval '24 hours'
      ORDER BY a.created_at DESC
      LIMIT 1
      FOR UPDATE;
    IF FOUND THEN
      UPDATE public.site_appeals a
        SET repeats = a.repeats || jsonb_build_array(jsonb_build_object('at', now(), 'kind', p_kind,
              'name', p_name, 'body', p_body, 'needs', to_jsonb(p_needs), 'firm', p_firm, 'tg', p_tg)),
            version = a.version + 1, updated_at = now()
        WHERE a.id = v_id AND jsonb_array_length(a.repeats) < 100;
      IF FOUND THEN
        INSERT INTO public.audit_log (org_id, entity, entity_id, action, changes, actor_user_id)
          VALUES (v_org, 'site_appeal', v_id::text, 'ap_repeat', '[]'::jsonb, NULL);
      END IF;
      RETURN QUERY SELECT 'merged'::text, v_id;
      RETURN;
    END IF;
    INSERT INTO public.site_appeals (org_id, kind, name, phone, tg, firm, needs, body, ip_hash)
      VALUES (v_org, p_kind, p_name, p_phone, p_tg, p_firm, p_needs, p_body, p_ip_hash)
      RETURNING id INTO v_id;
    INSERT INTO public.audit_log (org_id, entity, entity_id, action, changes, actor_user_id)
      VALUES (v_org, 'site_appeal', v_id::text, 'create', '[]'::jsonb, NULL);
    RETURN QUERY SELECT 'new'::text, v_id;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_appeal_add(text, text, text, text, text, text[], text, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_appeal_add(text, text, text, text, text, text[], text, text, date) TO buhuchet_app;--> statement-breakpoint
-- «Написать бухгалтеру» (П9): сообщение контрагента со своей страницы — в открытое обращение «От клиента» этого
-- контрагента или в новое. Зовёт транзакция организации без пользователя после проверки кода страницы (API: страница
-- открыта, раздел «Сообщения» показан, предел 10 в час); функция сверяет организацию, контрагента и что
-- страница включена. Пусто — такой страницы нет; `message_id` пуст — тот же текст этого контрагента уже пришёл
-- меньше минуты назад (двойная отправка): второй раз не записан.
CREATE FUNCTION app.contractor_page_message(p_contractor uuid, p_body text)
  RETURNS TABLE (appeal_id uuid, message_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  #variable_conflict use_column
  DECLARE
    v_org uuid := app.current_org_id();
    v_name text;
    v_phone text;
    v_appeal uuid;
    v_message uuid;
  BEGIN
    IF v_org IS NULL OR app.current_user_id() IS NOT NULL THEN
      RAISE EXCEPTION 'contractor_page_message: только странице контрагента без входа' USING ERRCODE = '42501';
    END IF;
    SELECT c.name, c.phone INTO v_name, v_phone
      FROM public.contractors c
      JOIN public.contractor_pages p ON p.contractor_id = c.id AND p.org_id = c.org_id
      JOIN public.org_settings s ON s.org_id = c.org_id
      WHERE c.id = p_contractor AND c.org_id = v_org AND c.service_status <> 'archived'
        AND p.enabled AND p.closed_at IS NULL AND (s.features ->> 'cppage') = 'true'
        AND 'msg' = ANY (s.page_sections) AND NOT ('msg' = ANY (p.hidden_sections));
    IF NOT FOUND THEN
      RETURN;
    END IF;
    -- Две вкладки одной страницы — одно открытое обращение.
    PERFORM pg_advisory_xact_lock(hashtextextended('site_appeal_cp:' || p_contractor::text, 0));
    SELECT a.id INTO v_appeal FROM public.site_appeals a
      WHERE a.org_id = v_org AND a.contractor_id = p_contractor AND a.kind = 'cp' AND a.status <> 'done'
      ORDER BY a.created_at DESC
      LIMIT 1
      FOR UPDATE;
    IF FOUND THEN
      IF EXISTS (SELECT 1 FROM public.site_appeal_messages m
          WHERE m.appeal_id = v_appeal AND m.author = 'client' AND m.body = p_body
            AND m.created_at > clock_timestamp() - interval '1 minute') THEN
        RETURN QUERY SELECT v_appeal, NULL::uuid;
        RETURN;
      END IF;
      UPDATE public.site_appeals a
        SET body = p_body, version = a.version + 1, updated_at = now()
        WHERE a.id = v_appeal;
      INSERT INTO public.audit_log (org_id, entity, entity_id, action, changes, actor_user_id, contractor_id)
        VALUES (v_org, 'site_appeal', v_appeal::text, 'ap_message', '[]'::jsonb, NULL, p_contractor);
    ELSE
      INSERT INTO public.site_appeals (org_id, kind, name, phone, body, contractor_id)
        VALUES (v_org, 'cp', left(v_name, 120), nullif(v_phone, ''), p_body, p_contractor)
        RETURNING id INTO v_appeal;
      INSERT INTO public.audit_log (org_id, entity, entity_id, action, changes, actor_user_id, contractor_id)
        VALUES (v_org, 'site_appeal', v_appeal::text, 'create', '[]'::jsonb, NULL, p_contractor);
    END IF;
    INSERT INTO public.site_appeal_messages (org_id, appeal_id, author, body, created_at)
      VALUES (v_org, v_appeal, 'client', p_body, clock_timestamp())
      RETURNING id INTO v_message;
    RETURN QUERY SELECT v_appeal, v_message;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contractor_page_message(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.contractor_page_message(uuid, text) TO buhuchet_app;--> statement-breakpoint
-- «Спам» (П8): этому телефону форма сайта закрыта (true) или снова открыта (false — «Вернуть в работу»). Роль
-- приложения правит `org_sites` только у не снятого с публикации сайта, а обращения разбирают и у снятого. Номер —
-- только из обращения этой организации; хранится до 1 000 последних. Версию сайта не меняет: черновик в редакторе
-- не при чём.
CREATE FUNCTION app.site_spam_phone(p_phone text, p_on boolean)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.org_sites s
      SET spam_phones = CASE WHEN p_on
        THEN (array_append(array_remove(s.spam_phones, p_phone), p_phone))
          [greatest(1, cardinality(array_remove(s.spam_phones, p_phone)) - 998):]
        ELSE array_remove(s.spam_phones, p_phone) END
      WHERE s.org_id = app.current_org_id() AND app.current_user_id() IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.site_appeals a
          WHERE a.org_id = s.org_id AND a.kind <> 'cp' AND a.phone = p_phone)
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_spam_phone(text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_spam_phone(text, boolean) TO buhuchet_app;--> statement-breakpoint
-- Просмотр сайта (П6): один раз в минуту на браузер считает страница, предел с адреса — API. Сайт не виден — ничего.
CREATE FUNCTION app.site_view_add(p_slug text, p_today date)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    INSERT INTO public.site_views (org_id, day, views)
      SELECT p.org_id, p_today, 1 FROM app.site_public(p_slug, p_today) p
      ON CONFLICT (org_id, day) DO UPDATE SET views = site_views.views + 1
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_view_add(text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_view_add(text, date) TO buhuchet_app;--> statement-breakpoint
-- Прежний адрес (П1): на какой адрес ведёт сайт 90 дней после смены. Сайт по новому адресу не виден — пусто, как у
-- неизвестного адреса: по ответу не узнать, чей это был адрес.
CREATE FUNCTION app.site_moved(p_slug text, p_today date)
  RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT o.slug
    FROM public.org_slug_history h
    JOIN public.organizations o ON o.id = h.org_id
    WHERE lower(h.slug) = lower(p_slug) AND h.until >= p_today
      AND EXISTS (SELECT 1 FROM app.site_public(o.slug, p_today))
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_moved(text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_moved(text, date) TO buhuchet_app;--> statement-breakpoint
-- Смена адреса организации (П1): прежний — в `org_slug_history` на 90 дней; вернулась на свой прежний адрес — его
-- строка уходит; чужой прежний адрес, срок которого не вышел, занять нельзя — тот же отказ, что у занятого адреса
-- (ограничение `organizations_slug_unique`, API отвечает «адрес занят»). Триггер — после записи: гонку «адрес
-- отдают и занимают в одну секунду» разводит уникальность `organizations.slug`, и к проверке прежний адрес уже виден.
CREATE FUNCTION app.org_slug_history_keep()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_today date := (now() AT TIME ZONE 'Asia/Bishkek')::date;
  BEGIN
    IF TG_OP = 'UPDATE' AND NEW.slug = OLD.slug THEN
      RETURN NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM public.org_slug_history h
        WHERE lower(h.slug) = lower(NEW.slug) AND h.org_id <> NEW.id AND h.until >= v_today) THEN
      RAISE EXCEPTION 'адрес занят: прежний адрес другой организации'
        USING ERRCODE = '23505', CONSTRAINT = 'organizations_slug_unique', TABLE = 'organizations',
          SCHEMA = 'public';
    END IF;
    DELETE FROM public.org_slug_history h WHERE lower(h.slug) = lower(NEW.slug);
    IF TG_OP = 'UPDATE' THEN
      INSERT INTO public.org_slug_history (org_id, slug, until) VALUES (NEW.id, OLD.slug, v_today + 90)
        ON CONFLICT (lower(slug)) DO UPDATE
          SET org_id = excluded.org_id, until = excluded.until, created_at = now();
    END IF;
    RETURN NULL;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.org_slug_history_keep() FROM PUBLIC, buhuchet_app;--> statement-breakpoint
CREATE TRIGGER organizations_slug_history
  AFTER INSERT OR UPDATE OF slug ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION app.org_slug_history_keep();--> statement-breakpoint
-- «Выключить «Написать нам»» и «Включить» (П7, П8): только администратор платформы. Отвечает новой версией сайта;
-- пусто — нет сайта, уже так или не администратор. Историю организации пишет API в той же транзакции.
CREATE FUNCTION app.admin_site_writes(p_org uuid, p_off boolean)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.org_sites
      SET writes_off = p_off, version = version + 1, updated_at = now(), updated_by = app.current_user_id()
      WHERE org_id = p_org AND writes_off IS DISTINCT FROM p_off AND app.is_platform_admin()
      RETURNING version
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_site_writes(uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_site_writes(uuid, boolean) TO buhuchet_app;--> statement-breakpoint
-- Повторное уведомление (П8): у каких организаций есть «Новые» обращения с сайта старше p_before без повтора.
-- Только задаче по расписанию (без организации и пользователя); сами обращения читает транзакция организации.
CREATE FUNCTION app.site_appeal_repeat_orgs(p_before timestamptz)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT DISTINCT a.org_id FROM public.site_appeals a
    WHERE app.current_user_id() IS NULL AND app.current_org_id() IS NULL
      AND a.status = 'new' AND a.kind <> 'cp' AND a.repeat_at IS NULL AND a.created_at < p_before
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_appeal_repeat_orgs(timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_appeal_repeat_orgs(timestamptz) TO buhuchet_app;--> statement-breakpoint
-- Отметить повтор: true — отметку поставил этот запуск (второй одновременный запуск сообщения не повторит).
CREATE FUNCTION app.site_appeal_repeat_mark(p_id uuid)
  RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH marked AS (
      UPDATE public.site_appeals SET repeat_at = now()
        WHERE id = p_id AND org_id = app.current_org_id() AND app.current_user_id() IS NULL
          AND status = 'new' AND kind <> 'cp' AND repeat_at IS NULL
        RETURNING id
    )
    SELECT EXISTS (SELECT 1 FROM marked)
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_appeal_repeat_mark(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_appeal_repeat_mark(uuid) TO buhuchet_app;--> statement-breakpoint
-- Уборка раз в сутки: закрытые обращения старше 12 месяцев (П8; из которых создан контрагент — остаются в его
-- истории), прежние адреса с вышедшим сроком и просмотры старше 60 дней. Только задаче по расписанию; сроки — по
-- часам базы. Ответ — сколько обращений удалено.
CREATE FUNCTION app.site_cleanup()
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_today date := (now() AT TIME ZONE 'Asia/Bishkek')::date;
    v_count integer;
  BEGIN
    IF app.current_user_id() IS NOT NULL OR app.current_org_id() IS NOT NULL THEN
      RAISE EXCEPTION 'site_cleanup: только задаче по расписанию' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.org_slug_history WHERE until < v_today;
    DELETE FROM public.site_views WHERE day < v_today - 60;
    DELETE FROM public.site_appeals
      WHERE status = 'done' AND created_contractor_id IS NULL AND closed_at < now() - interval '365 days';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_cleanup() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_cleanup() TO buhuchet_app;--> statement-breakpoint
-- «Сайты организаций»: обращения за 30 дней — без сообщений контрагентов (прототип v212 `sadmRows`); остальное тело — как
-- в 0207, права CREATE OR REPLACE сохраняет.
CREATE OR REPLACE FUNCTION app.admin_sites(p_today date)
  RETURNS TABLE (
    org_id uuid,
    name text,
    slug text,
    org_status text,
    published_at timestamptz,
    off_reason text,
    off_at timestamptz,
    review_at timestamptz,
    writes_off boolean,
    site_on boolean,
    paid_until date,
    is_demo boolean,
    views30 integer,
    complaints integer,
    complaints_new integer,
    appeals30 integer
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT o.id, o.name, o.slug, o.status, s.published_at, s.off_reason, s.off_at, s.review_at,
      s.writes_off, coalesce((st.features ->> 'site') = 'true', false), sub.paid_until, o.is_demo,
      coalesce((SELECT sum(v.views)::integer FROM public.site_views v
        WHERE v.org_id = o.id AND v.day > p_today - 30), 0),
      (SELECT count(*)::integer FROM public.site_complaints c WHERE c.target_org_id = o.id),
      (SELECT count(*)::integer FROM public.site_complaints c
        WHERE c.target_org_id = o.id AND c.status = 'new'),
      (SELECT count(*)::integer FROM public.site_appeals a
        WHERE a.org_id = o.id AND a.kind <> 'cp' AND a.created_at > now() - interval '30 days')
    FROM public.org_sites s
    JOIN public.organizations o ON o.id = s.org_id
    LEFT JOIN public.org_settings st ON st.org_id = o.id
    LEFT JOIN public.org_subscriptions sub ON sub.org_id = o.id
    WHERE app.is_platform_admin() AND (s.published IS NOT NULL OR s.off_reason IS NOT NULL)
    ORDER BY s.published_at DESC NULLS LAST, o.name
  $$;--> statement-breakpoint
ALTER TABLE "contractor_pages" DROP CONSTRAINT "contractor_pages_hidden_check";--> statement-breakpoint
ALTER TABLE "contractor_pages" ADD CONSTRAINT "contractor_pages_hidden_check" CHECK ("contractor_pages"."hidden_sections" <@ array['pay', 'reports', 'files', 'money', 'fee', 'kpi', 'contacts', 'tg', 'dash', 'msg']::text[]);--> statement-breakpoint
-- org_settings закрывается и для чтения (ACCESS EXCLUSIVE): раздел «Сообщения» включён у всех организаций, как
-- «Дашборды» в 0200; повтор ничего не меняет. Версия растёт: форма «Учётной политики», открытая до выпуска, при
-- сохранении получит «запись изменена другим пользователем», а не снимет «msg» молча.
ALTER TABLE "org_settings" ALTER COLUMN "page_sections" SET DEFAULT '{pay,reports,files,money,fee,kpi,contacts,tg,dash,msg}';--> statement-breakpoint
UPDATE "org_settings" SET "page_sections" = array_append("page_sections", 'msg'), "version" = "version" + 1
  WHERE NOT ('msg' = ANY ("page_sections"));--> statement-breakpoint
-- Очередь Telegram — последней (см. заголовок).
ALTER TABLE "telegram_outbox" DROP CONSTRAINT "telegram_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "telegram_outbox" ADD CONSTRAINT "telegram_outbox_kind_check" CHECK ("telegram_outbox"."kind" in ('reminders', 'task_new', 'task_on_confirm', 'task_confirmed', 'task_rework', 'task_cancelled', 'report_fix', 'code', 'linked', 'relinked', 'unlinked', 'pass_changed', 'pass_reset', 'broadcast', 'lead', 'login_locked', 'alert', 'relink_code', 'page_closed', 'bot_test', 'cp_tg_request', 'task_started', 'task_done', 'bot_ask', 'nudge', 'not_me', 'bot_cmd', 'group', 'cp_file', 'setup_link', 'sub', 'sub_check', 'storage_check', 'dm_token', 'dm_link', 'task_series_end', 'task_series_stop', 'request', 'request_new', 'request_reply', 'site', 'site_complaint', 'site_appeal', 'site_appeal_rep', 'cp_msg'));--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
