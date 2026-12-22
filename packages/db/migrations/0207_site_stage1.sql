-- Доработки 20.12.2026, этап 1 плана стенда по прототипу v212–v214 — «Сайт организации с конструктором» (ТЗ, П1–П7):
-- конструктор, сайт без входа по адресу buhuchet.kg/<адрес>, Админка «Сайты организаций» и жалобы.
-- Таблицы — из этапа 0 (0206); здесь:
-- `org_site_photos.deleted_at` — фото убрано с полки: из черновика ссылки сняты, а файл живёт, пока на него
--   ссылается опубликованная копия (П4), убирает следующая публикация; `org_site_photos.yt` — обложка ролика
--   YouTube, взятая один раз при сохранении (П3, в предел 60 фото не входит); ключ файла фото — уникальный и с
--   индексом (как у сотрудников — частичный индекс `employees.photo_key`: поиск ключа в `storage_key_in_use`);
--   строку фото вставляет только сам вошедший (`created_by`, замечание ревьюера этапа 0);
-- функции страницы без входа: `app.site_public` (какой сайт виден посетителю: опубликован, не снят, функция
--   включена, организация не заблокирована, подписка оплачена или кончилась не больше 30 дней назад — в эти
--   30 дней формы скрыты), `app.site_map` (карта сайта для поисковиков), `app.site_complaint_add` (жалоба);
-- `app.site_review_notice` — «Отправить на проверку»: администраторам Telegram и колокольчик (транзакция организации);
-- функции Админки (только администратор платформы): `app.admin_sites`, `app.admin_site_set_off`,
--   `app.admin_site_complaints`, `app.admin_site_complaint_done`, `app.admin_site_template_save`;
--   жалоба пишется в историю организации (действие `site_complaint`, без автора).
-- Прежние данные не меняются: столбцы новые и пустые; в проверку видов очереди Telegram добавлены `site` (владельцам:
-- снят с публикации, разрешён; администраторам: отправлен на проверку) и `site_complaint` (администраторам: жалоба). Роль приложения правит у фото только
-- `deleted_at` (убрать с полки; вернуть нельзя — `org_site_photos_update_guard`), роли «Витрины данных» читают новые
-- столбцы (номер ролика YouTube — открытые данные).
-- Блокировки (вся пачка миграций — одна транзакция, поэтому каждая держится до её конца): employees — SHARE
-- (частичный индекс строится по сотням — тысячам строк за миллисекунды; правка сотрудников ждёт конца пачки);
-- org_site_photos — ACCESS EXCLUSIVE (новые столбцы без значения по умолчанию — только метаданные; индексы — на почти
-- пустой таблице); telegram_outbox — ACCESS EXCLUSIVE (проверка видов читает очередь целиком: строки хранятся
-- 90 дней, до ~100 тыс. строк — меньше секунды, как в 0201), всё это время ждут отправка Telegram и действия,
-- которые ставят сообщения в очередь. Очередь блокируется последней: транзакция, которая уже правит сотрудника и
-- потом ставит сообщение, не встаёт с миграцией во взаимную блокировку. Ожидание блокировки ограничено 10 с, как
-- в 0203–0206.
-- Откат — новой миграцией, после того как код перестанет пользоваться новым: DROP FUNCTION новых функций;
-- DROP POLICY org_site_photos_insert_guard, org_site_photos_update_guard; REVOKE UPDATE (deleted_at) и права ролей
-- «Витрины данных» на deleted_at, yt; удалить строки очереди видов `site`, `site_complaint` и вернуть прежнюю проверку
-- видов (как описано в 0201); перед DROP COLUMN yt — удалить строки обложек и их файлы (иначе обложки окажутся на
-- полке как фото); перед DROP COLUMN deleted_at — удалить помеченные строки и их файлы (иначе убранные фото вернутся
-- на полку); DROP INDEX employees_photo_key_idx, org_site_photos_storage_key, org_site_photos_yt_key.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "org_site_photos" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "org_site_photos" ADD COLUMN "yt" text;--> statement-breakpoint
CREATE INDEX "employees_photo_key_idx" ON "employees" USING btree ("photo_key") WHERE "employees"."photo_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "org_site_photos_storage_key" ON "org_site_photos" USING btree ("storage_key");--> statement-breakpoint
CREATE UNIQUE INDEX "org_site_photos_yt_key" ON "org_site_photos" USING btree ("org_id","yt") WHERE "org_site_photos"."yt" is not null;--> statement-breakpoint
ALTER TABLE "org_site_photos" ADD CONSTRAINT "org_site_photos_yt_check" CHECK ("org_site_photos"."yt" is null or "org_site_photos"."yt" ~ '^[A-Za-z0-9_-]{11}$');--> statement-breakpoint
ALTER TABLE "telegram_outbox" DROP CONSTRAINT "telegram_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "telegram_outbox" ADD CONSTRAINT "telegram_outbox_kind_check" CHECK ("telegram_outbox"."kind" in ('reminders', 'task_new', 'task_on_confirm', 'task_confirmed', 'task_rework', 'task_cancelled', 'report_fix', 'code', 'linked', 'relinked', 'unlinked', 'pass_changed', 'pass_reset', 'broadcast', 'lead', 'login_locked', 'alert', 'relink_code', 'page_closed', 'bot_test', 'cp_tg_request', 'task_started', 'task_done', 'bot_ask', 'nudge', 'not_me', 'bot_cmd', 'group', 'cp_file', 'setup_link', 'sub', 'sub_check', 'storage_check', 'dm_token', 'dm_link', 'task_series_end', 'task_series_stop', 'request', 'request_new', 'request_reply', 'site', 'site_complaint'));--> statement-breakpoint
CREATE POLICY "org_site_photos_insert_guard" ON "org_site_photos" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("org_site_photos"."created_by" = app.current_user_id() and "org_site_photos"."deleted_at" is null);--> statement-breakpoint
CREATE POLICY "org_site_photos_update_guard" ON "org_site_photos" AS RESTRICTIVE FOR UPDATE TO "buhuchet_app" USING ("org_site_photos"."deleted_at" is null and "org_site_photos"."yt" is null) WITH CHECK ("org_site_photos"."deleted_at" is not null);--> statement-breakpoint
-- «Удалить фото с полки» у фото опубликованной копии или версии: строка остаётся с отметкой, файл убирает следующая
-- публикация (0206 закрыла роли приложения UPDATE таблицы целиком — открываем один столбец).
GRANT UPDATE (deleted_at) ON TABLE public.org_site_photos TO buhuchet_app;--> statement-breakpoint
GRANT SELECT (deleted_at, yt) ON TABLE public.org_site_photos TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
-- Сайт глазами посетителя (П2, П7): что показать по адресу. Пусто — «Страница не найдена» (одинаково для
-- неизвестного адреса, черновика, снятого, выключенной функции, заблокированной организации и подписки,
-- кончившейся больше 30 дней назад: по ответу не узнать, есть ли организация). `forms_off` — формы «Написать
-- нам» и «Кабинет клиента» скрыты: выключил администратор или подписка кончилась (первые 30 дней).
-- Данные организации и опубликованную копию дальше читает транзакция организации (как app.contractor_page_target).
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
    forms_off boolean
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT o.id, o.name, o.logo_key, o.phone, o.email, o.address, s.published, s.published_at,
      s.search_on,
      coalesce((st.features ->> 'cppage') = 'true', false),
      s.writes_off OR NOT (o.is_demo OR coalesce(sub.paid_until >= p_today, false)
        OR coalesce(w.opens, false))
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
-- Карта сайта для поисковиков (П2): видимые сайты с включённым «Показывать в поиске».
CREATE FUNCTION app.site_map(p_today date)
  RETURNS TABLE (slug text, published_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT o.slug, s.published_at
    FROM public.organizations o
    JOIN public.org_settings st ON st.org_id = o.id
    JOIN public.org_sites s ON s.org_id = o.id
    LEFT JOIN public.org_subscriptions sub ON sub.org_id = o.id
    WHERE o.status = 'active' AND (st.features ->> 'site') = 'true' AND s.search_on
      AND s.published IS NOT NULL AND s.off_reason IS NULL
      AND (o.is_demo OR coalesce(sub.paid_until >= p_today - 30, false)
        OR EXISTS (SELECT 1 FROM public.subscription_payments p
          WHERE p.org_id = o.id AND p.status = 'pending' AND p.opens_access))
    ORDER BY o.slug
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_map(date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_map(date) TO buhuchet_app;--> statement-breakpoint
-- Жалоба посетителя на видимый сайт (П7): строка жалобы, сообщение Telegram и строка колокольчика каждому
-- администратору платформы (у кого Telegram привязан — и сообщение; строка колокольчика — всем). Тексты
-- готовит API по шаблону `tgSiteComplaint`. Сайт не виден — ничего не пишется, ответ пустой. Предел 3 в
-- час с адреса и поле-ловушку проверяет API до вызова.
CREATE FUNCTION app.site_complaint_add(
  p_slug text, p_reason text, p_body text, p_ip_hash text, p_today date, p_tg_text text,
  p_bell_text text, p_now timestamptz
)
  RETURNS TABLE (complaint_id uuid, org_id uuid, org_name text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  #variable_conflict use_column
  DECLARE
    v_org uuid;
    v_name text;
    v_id uuid;
  BEGIN
    SELECT p.org_id, p.name INTO v_org, v_name FROM app.site_public(p_slug, p_today) p;
    IF NOT FOUND THEN
      RETURN;
    END IF;
    INSERT INTO public.site_complaints (target_org_id, slug, reason, body, ip_hash)
      VALUES (v_org, p_slug, p_reason, p_body, p_ip_hash)
      RETURNING id INTO v_id;
    -- История организации (ТЗ П7, прототип `log('org','site','Жалоба на сайт: …')`): без автора, причина — код,
    -- текст жалобы в историю не идёт (его видит только Админка).
    INSERT INTO public.audit_log (org_id, entity, entity_id, action, changes, reason, actor_user_id)
      VALUES (v_org, 'organization', v_org::text, 'site_complaint', '[]'::jsonb, p_reason, NULL);
    IF nullif(btrim(coalesce(p_tg_text, '')), '') IS NOT NULL THEN
      INSERT INTO public.telegram_outbox
        (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key)
      SELECT NULL, u.id, l.chat_id, 'site_complaint', left(p_tg_text, 4000), 'pending', 0, p_now,
        'site_complaint:' || v_id::text || ':' || u.id::text
      FROM public.telegram_links l
      JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked
      WHERE l.bot_stopped_at IS NULL
      ON CONFLICT ON CONSTRAINT telegram_outbox_dedupe_key DO NOTHING;
    END IF;
    IF nullif(btrim(coalesce(p_bell_text, '')), '') IS NOT NULL THEN
      INSERT INTO public.bell_notifications
        (org_id, user_id, kind, event, target_kind, target_id, text, event_key, created_at)
      SELECT NULL, u.id, 'other', 'site_complaint', 'admin_site', v_id::text, left(p_bell_text, 1000),
        'site_complaint:' || v_id::text, p_now
      FROM public.users u
      WHERE u.is_platform_admin AND NOT u.blocked
      ON CONFLICT (user_id, event_key) DO NOTHING;
    END IF;
    complaint_id := v_id;
    org_id := v_org;
    org_name := v_name;
    RETURN NEXT;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_complaint_add(text, text, text, text, date, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_complaint_add(text, text, text, text, date, text, text, timestamptz) TO buhuchet_app;--> statement-breakpoint
-- «Отправить на проверку» (П7, прототип `siteAdmNotify('review')`): администраторам платформы — Telegram и строка
-- колокольчика «Сайт отправлен на проверку: …» (ведёт в Админку → «Сайты организаций»). Зовёт транзакция
-- организации сразу после отметки `review_at`: функция сама сверяет вошедшего, организацию и что сайт снят и ждёт
-- проверки; ключ повтора — организация и момент отметки (второй вызов ничего не добавляет).
CREATE FUNCTION app.site_review_notice(p_tg_text text, p_bell_text text, p_now timestamptz)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid := app.current_user_id();
    v_org uuid := app.current_org_id();
    v_at timestamptz;
    v_key text;
    v_count integer := 0;
  BEGIN
    IF v_user IS NULL OR v_org IS NULL THEN
      RAISE EXCEPTION 'site_review_notice: нет пользователя или организации' USING ERRCODE = '42501';
    END IF;
    SELECT s.review_at INTO v_at
      FROM public.org_sites s
      WHERE s.org_id = v_org AND s.off_reason IS NOT NULL AND s.review_at IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'site_review_notice: сайт не ждёт проверки' USING ERRCODE = '42501';
    END IF;
    v_key := 'site_review:' || v_org::text || ':' || floor(extract(epoch FROM v_at) * 1000)::bigint::text;
    IF nullif(btrim(coalesce(p_tg_text, '')), '') IS NOT NULL THEN
      INSERT INTO public.telegram_outbox
        (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key)
      SELECT NULL, u.id, l.chat_id, 'site', left(p_tg_text, 4000), 'pending', 0, p_now,
        v_key || ':' || u.id::text
      FROM public.telegram_links l
      JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked
      WHERE l.bot_stopped_at IS NULL
      ON CONFLICT ON CONSTRAINT telegram_outbox_dedupe_key DO NOTHING;
      GET DIAGNOSTICS v_count = ROW_COUNT;
    END IF;
    IF nullif(btrim(coalesce(p_bell_text, '')), '') IS NOT NULL THEN
      INSERT INTO public.bell_notifications
        (org_id, user_id, kind, event, target_kind, target_id, text, event_key, created_at)
      SELECT NULL, u.id, 'other', 'site_review', 'admin_site', 'sites', left(p_bell_text, 1000), v_key, p_now
      FROM public.users u
      WHERE u.is_platform_admin AND NOT u.blocked
      ON CONFLICT (user_id, event_key) DO NOTHING;
    END IF;
    RETURN v_count;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.site_review_notice(text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.site_review_notice(text, text, timestamptz) TO buhuchet_app;--> statement-breakpoint
-- Админка → «Сайты организаций» (П7): организации с сайтом (опубликован или снят), их состояние, жалобы и
-- обращения за 30 дней — только числом, текста обращений администратор не видит (по прототипу v212).
CREATE FUNCTION app.admin_sites(p_today date)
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
        WHERE a.org_id = o.id AND a.created_at > now() - interval '30 days')
    FROM public.org_sites s
    JOIN public.organizations o ON o.id = s.org_id
    LEFT JOIN public.org_settings st ON st.org_id = o.id
    LEFT JOIN public.org_subscriptions sub ON sub.org_id = o.id
    WHERE app.is_platform_admin() AND (s.published IS NOT NULL OR s.off_reason IS NOT NULL)
    ORDER BY s.published_at DESC NULLS LAST, o.name
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_sites(date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_sites(date) TO buhuchet_app;--> statement-breakpoint
-- «Снять с публикации» с причиной и «Разрешить публикацию» (П7): p_reason null — разрешить (снимает и
-- «Отправлено на проверку»). Отвечает новой версией сайта; пусто — нет сайта или не администратор платформы.
-- Историю организации и сообщения владельцам пишет API в той же транзакции.
CREATE FUNCTION app.admin_site_set_off(p_org uuid, p_reason text)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.org_sites
      SET off_reason = p_reason,
          off_at = CASE WHEN p_reason IS NULL THEN NULL ELSE now() END,
          review_at = NULL,
          version = version + 1,
          updated_at = now(),
          updated_by = app.current_user_id()
      WHERE org_id = p_org AND app.is_platform_admin()
        AND (p_reason IS NULL OR char_length(p_reason) BETWEEN 1 AND 1000)
      RETURNING version
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_site_set_off(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_site_set_off(uuid, text) TO buhuchet_app;--> statement-breakpoint
-- Жалобы на сайты (П7) — только администратору платформы: новые сначала.
CREATE FUNCTION app.admin_site_complaints()
  RETURNS TABLE (
    id uuid,
    org_id uuid,
    org_name text,
    slug text,
    reason text,
    body text,
    status text,
    resolution text,
    created_at timestamptz,
    handled_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT c.id, c.target_org_id, o.name, c.slug, c.reason, c.body, c.status, c.resolution, c.created_at,
      c.handled_at
    FROM public.site_complaints c
    JOIN public.organizations o ON o.id = c.target_org_id
    WHERE app.is_platform_admin()
    ORDER BY (c.status = 'new') DESC, c.created_at DESC
    LIMIT 500
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_site_complaints() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_site_complaints() TO buhuchet_app;--> statement-breakpoint
-- Жалоба разобрана: итог администратора (до 1 000 знаков). Отвечает организацией жалобы; пусто — нет
-- такой новой жалобы или не администратор платформы.
CREATE FUNCTION app.admin_site_complaint_done(p_id uuid, p_resolution text)
  RETURNS uuid
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.site_complaints
      SET status = 'done', resolution = nullif(btrim(p_resolution), ''),
          handled_by = app.current_user_id(), handled_at = now()
      WHERE id = p_id AND status = 'new' AND app.is_platform_admin()
        AND char_length(coalesce(p_resolution, '')) <= 1000
      RETURNING target_org_id
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_site_complaint_done(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_site_complaint_done(uuid, text) TO buhuchet_app;--> statement-breakpoint
-- Шаблоны сайтов в Админке (П5: «новый шаблон добавляется без правки программы»): новый (p_version null)
-- или правка по версии. Отвечает новой версией; пусто — код занят (новый), версия устарела или не
-- администратор платформы. Состав блоков и тему проверяет API (схема снимка сайта).
CREATE FUNCTION app.admin_site_template_save(
  p_code text, p_name text, p_description text, p_style text, p_theme jsonb, p_blocks jsonb,
  p_active boolean, p_sort integer, p_version integer
)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_version integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    IF p_version IS NULL THEN
      INSERT INTO public.site_templates (code, name, description, style, theme, blocks, active, sort,
          created_by, updated_by)
        VALUES (p_code, p_name, p_description, p_style, p_theme, p_blocks, p_active, p_sort,
          app.current_user_id(), app.current_user_id())
        ON CONFLICT (code) DO NOTHING
        RETURNING version INTO v_version;
    ELSE
      UPDATE public.site_templates
        SET name = p_name, description = p_description, style = p_style, theme = p_theme,
            blocks = p_blocks, active = p_active, sort = p_sort, updated_by = app.current_user_id(),
            updated_at = now(), version = version + 1
        WHERE code = p_code AND version = p_version
        RETURNING version INTO v_version;
    END IF;
    RETURN v_version;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_site_template_save(text, text, text, text, jsonb, jsonb, boolean, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_site_template_save(text, text, text, text, jsonb, jsonb, boolean, integer, integer) TO buhuchet_app;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
