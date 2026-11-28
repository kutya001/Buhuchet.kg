-- Запросы пользователей администратору платформы, этап 2 (доработки 28.11.2026: блоки 4–6; П11–П14).
-- Админка → «Запросы» отвечает, спрашивает автора, берёт в работу и закрывает запрос в контексте
-- организации запроса от своего имени: роль приложения получает права на столбцы «Ведёт», «прочитано
-- администратором», ответ, решение и «Запись», а триггер организации не даёт менять их никому, кроме
-- администратора платформы. Список всех организаций — представление `app.admin_requests`, сообщения
-- администраторам в Telegram — `app.request_admin_notice` (тому, кто ведёт, иначе всем).
GRANT UPDATE (lead_admin, read_admin, answer, decided_by, decided_at, added_link)
  ON TABLE dict_change_requests TO buhuchet_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.dict_change_requests_org_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    me uuid := app.current_user_id();
  BEGIN
    IF app.is_platform_admin() THEN
      RETURN NEW;
    END IF;
    -- Столбцы администратора (этап 2): «Ведёт», прочитано администратором, ответ, решение, «Запись».
    IF NEW.lead_admin IS DISTINCT FROM OLD.lead_admin
      OR NEW.read_admin IS DISTINCT FROM OLD.read_admin
      OR NEW.answer IS DISTINCT FROM OLD.answer
      OR NEW.decided_by IS DISTINCT FROM OLD.decided_by
      OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
      OR NEW.added_link IS DISTINCT FROM OLD.added_link THEN
      RAISE EXCEPTION 'dict_change_requests: это меняет только администратор платформы'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NOT (
        (OLD.status = 'new' AND NEW.status = 'withdrawn' AND OLD.created_by = me)
        -- Ответ в закрытый — не позже 30 дней с дня закрытия по Бишкеку (правило `requestReplyEffect`
        -- считает днями, здесь — с запасом в сутки); вопрос, ошибку и опечатку — автор или владелец
        -- (кто их видит), «Добавить в справочник» — проверяет API.
        OR (NEW.status = 'in_work' AND OLD.status IN ('solved', 'added', 'rejected')
          AND OLD.closed_at > now() - interval '31 days'
          AND (OLD.kind = 'dict' OR OLD.created_by = me OR EXISTS (
            SELECT 1 FROM public.employees e JOIN public.roles ro ON ro.id = e.role_id
            WHERE e.user_id = me AND e.org_id = OLD.org_id AND ro.is_owner)))
      ) THEN
        RAISE EXCEPTION 'dict_change_requests: такой статус ставит администратор платформы'
          USING ERRCODE = '42501';
      END IF;
      NEW.closed_at := CASE WHEN NEW.status IN ('new', 'in_work') THEN NULL ELSE now() END;
      NEW.wait := false;
    ELSE
      NEW.closed_at := OLD.closed_at;
    END IF;
    -- «Ждёт вашего ответа» организация только снимает (ответом).
    IF NEW.wait AND NOT OLD.wait THEN
      RAISE EXCEPTION 'dict_change_requests: «Ждёт ответа» ставит администратор платформы'
        USING ERRCODE = '42501';
    END IF;
    -- «Прочитано» — только своё, не дальше последнего сообщения ленты.
    IF NEW.read_author IS DISTINCT FROM OLD.read_author AND (
      OLD.created_by IS DISTINCT FROM me
      OR NEW.read_author < 0
      OR NEW.read_author > (
        SELECT coalesce(max(m.n), 0) FROM public.request_messages m WHERE m.request_id = OLD.id
      )
    ) THEN
      RAISE EXCEPTION 'dict_change_requests: прочитано отмечает только автор'
        USING ERRCODE = '42501';
    END IF;
    NEW.last_at := greatest(OLD.last_at, least(NEW.last_at, now()));
    RETURN NEW;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.dict_change_requests_org_guard() FROM PUBLIC, buhuchet_app;
--> statement-breakpoint
-- Админка → «Запросы» (блок 6): запросы всех организаций, кроме «Заметок»; только администратору
-- платформы. Последнее сообщение и «непрочитано администратором» — по ленте (сообщение организации после
-- `read_admin`), поиск — номер, тема, значения формы и текст сообщений ленты.
CREATE VIEW app.admin_requests WITH (security_barrier = true) AS
  SELECT
    r.id,
    r.org_id,
    o.name AS org_name,
    r.no,
    r.kind,
    r.topic,
    r.form_id,
    r.form,
    r.where_info,
    r.status,
    r.wait,
    r.lead_admin,
    la.login::text AS lead_login,
    r.read_admin,
    r.created_by,
    e.short_name AS created_by_name,
    r.created_at,
    r.last_at,
    r.closed_at,
    r.added_link,
    r.version,
    lm.by_admin AS last_by_admin,
    lm.author_name AS last_by_name,
    coalesce(lm.created_at, r.created_at) AS last_msg_at,
    coalesce(lm.n, 0) AS last_n,
    EXISTS (
      SELECT 1 FROM public.request_messages m
      WHERE m.request_id = r.id AND m.n > r.read_admin AND NOT m.by_admin
    ) AS unread_admin,
    -- Непрочитанные сообщения организации (колокольчик Админки при чтении): номер, начало текста, время.
    (SELECT coalesce(jsonb_agg(jsonb_build_object('n', m.n, 'text', left(m.text, 500), 'at', m.created_at)
        ORDER BY m.n), '[]'::jsonb)
      FROM public.request_messages m
      WHERE m.request_id = r.id AND m.n > r.read_admin AND NOT m.by_admin AND m.kind = 'msg'
    ) AS unread_msgs,
    concat_ws(' ', r.no::text, r.topic,
      (SELECT string_agg(f.value, ' ') FROM jsonb_each_text(r.form) f),
      (SELECT string_agg(m.text, ' ') FROM public.request_messages m WHERE m.request_id = r.id)
    ) AS search_text
  FROM public.dict_change_requests r
  JOIN public.organizations o ON o.id = r.org_id
  LEFT JOIN public.employees e ON e.user_id = r.created_by
  LEFT JOIN public.users la ON la.id = r.lead_admin
  LEFT JOIN LATERAL (
    SELECT m.n, m.by_admin, m.created_at, me.short_name AS author_name
    FROM public.request_messages m
    LEFT JOIN public.employees me ON me.user_id = m.author_user_id
    WHERE m.request_id = r.id
    ORDER BY m.n DESC
    LIMIT 1
  ) lm ON true
  WHERE app.is_platform_admin();
--> statement-breakpoint
REVOKE ALL ON TABLE app.admin_requests FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON TABLE app.admin_requests TO buhuchet_app;
--> statement-breakpoint
-- Сообщения администраторам платформы о запросах (блок 6, пункт 5): «Новый запрос» — всем, «Ответ автора
-- в запросе» — тому, кто ведёт запрос, а если он не может получить (нет Telegram, заблокирован, уже не
-- администратор) или никто не ведёт — всем. Как `app.platform_notice`: строка очереди без организации,
-- ключ `<вид>:<запрос>:<номер сообщения>:<администратор>`, повтор ничего не ставит; текст — простой, без
-- разметки. Зовёт действие пользователя, поэтому функция проверяет его сама: вошедший и запрос своей
-- организации; у нового — вошедший автор, у ответа — сообщение `p_n` этого запроса от вошедшего;
-- «Ведёт» — из запроса, а не из аргумента.
CREATE FUNCTION app.request_admin_notice(p_request_id uuid, p_n integer, p_kind text, p_text text, p_now timestamptz)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_count integer;
    v_user uuid := app.current_user_id();
    v_org uuid := app.current_org_id();
    v_lead uuid;
    v_author uuid;
  BEGIN
    IF p_kind IS NULL OR p_kind NOT IN ('request_new', 'request_reply') THEN
      RAISE EXCEPTION 'request_admin_notice: неизвестный вид сообщения';
    END IF;
    IF nullif(btrim(coalesce(p_text, '')), '') IS NULL OR p_request_id IS NULL OR p_n IS NULL OR p_n < 0 THEN
      RAISE EXCEPTION 'request_admin_notice: пустой текст или запрос';
    END IF;
    IF v_user IS NULL OR v_org IS NULL THEN
      RAISE EXCEPTION 'request_admin_notice: нет пользователя или организации' USING ERRCODE = '42501';
    END IF;
    SELECT r.lead_admin, r.created_by INTO v_lead, v_author
      FROM public.dict_change_requests r
      WHERE r.id = p_request_id AND r.org_id = v_org;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'request_admin_notice: запрос не найден' USING ERRCODE = '42501';
    END IF;
    IF p_kind = 'request_new' THEN
      IF v_author IS DISTINCT FROM v_user THEN
        RAISE EXCEPTION 'request_admin_notice: запрос не найден' USING ERRCODE = '42501';
      END IF;
      IF p_n <> 0 THEN
        RAISE EXCEPTION 'request_admin_notice: у нового запроса номер сообщения 0';
      END IF;
      v_lead := NULL;
    ELSE
      IF NOT EXISTS (
        SELECT 1 FROM public.request_messages m
        WHERE m.request_id = p_request_id AND m.org_id = v_org AND m.n = p_n
          AND NOT m.by_admin AND m.author_user_id = v_user
      ) THEN
        RAISE EXCEPTION 'request_admin_notice: сообщение не найдено' USING ERRCODE = '42501';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.telegram_links l
        JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked
        WHERE u.id = v_lead
      ) THEN
        v_lead := NULL;
      END IF;
    END IF;
    INSERT INTO public.telegram_outbox
      (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key)
    SELECT NULL, u.id, l.chat_id, p_kind, left(p_text, 4000), 'pending', 0, p_now,
      p_kind || ':' || p_request_id::text || ':' || p_n::text || ':' || u.id::text
    FROM public.telegram_links l
    JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked
    WHERE v_lead IS NULL OR u.id = v_lead
    ON CONFLICT ON CONSTRAINT telegram_outbox_dedupe_key DO NOTHING;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.request_admin_notice(uuid, integer, text, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.request_admin_notice(uuid, integer, text, text, timestamptz) TO buhuchet_app;
--> statement-breakpoint
-- «Витрина данных» (миграция 0166, `src/datamart-roles.ts`): новый столбец «Запись» — обеим ролям, как
-- остальные столбцы запроса.
GRANT SELECT (added_link) ON TABLE public.dict_change_requests TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
