-- Доработки 19.12.2026, этап 1 (ТЗ «Доработки 19.12.2026: папки файлов, привязки Telegram, импортёр, фото в
-- заявке и другие правки»; прототип v211).
-- П5 — вкладка Админки «БИК банков» (прототип v107–v108 admin/platform-dicts-bik.js): столбец «В реквизитах»
--      и предупреждение окна БИК считают счета всех организаций с этим БИК (`app.admin_bik_used_counts`, только
--      числа); откат загрузки файла НБКР убирает добавленные ею БИК (`app.admin_bik_delete`). Удалить БИК
--      вручную нельзя — только «Закрыт» (`app.admin_bik_save` из 0203).
-- П11 — документ заявки фотографией (прототип v211 modules/lead-docs.js ldKind, ldDocErr): у загрузок черновика и
--      документов заявки — тип содержимого (PDF или фото JPG, PNG, HEIC, WEBP) и номер файла `part` (у PDF — 1,
--      у фото — 1–5); один файл вида и номера вместо одного файла вида; функции черновика и отправки заявки — с
--      типом и номером; представление документов заявок для Админки — с ними же. Данные не теряются: у прежних
--      строк — PDF и номер 1.
-- П8 — Telegram с несколькими привязками (прототип v211 tg-chat.js tgBinds, tgToSet, tgLinksMsg): привязка — логин
--      сотрудника или администратора платформы и действующее подключение контрагента; `app.telegram_chat_binds` —
--      сколько их у чата, `shared` у `app.telegram_chat` — «больше одной привязки любого вида» (прежде — «другие
--      логины»): строка «кому» в сообщениях бота; `app.telegram_chat_bindings` — список для команды «Мои
--      подключения» (только без организации в контексте — вебхук). Таблицы и данные не меняются.
-- Откат — новой миграцией: DROP FUNCTION после того как код перестанет их звать; П11 — функции черновика
-- (lead_upload_start, lead_upload_of, lead_upload_docs) с телами из 0150, lead_submit_docs — из 0155,
-- представление app.admin_lead_docs — DROP VIEW и CREATE с текстом и правами из 0150, вернуть
-- ограничения вида, когда в таблицах не останется фото; П8 — app.telegram_chat с телом из 0192. Прежняя
-- lead_upload_start (7 аргументов) оставлена оболочкой для кода прошлого выпуска.
-- Блокировки: обе таблицы заявок — на время добавления столбцов (строк единицы, ждём не дольше 10 с).

-- Сколько счетов организаций с этим БИК (прототип `bikUsed`): не администратору платформы — пусто.
CREATE FUNCTION app.admin_bik_used_counts(p_bik text DEFAULT NULL)
  RETURNS TABLE (bik text, n integer)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN;
    END IF;
    RETURN QUERY
      SELECT a.bik, count(*)::integer
      FROM public.org_accounts a
      WHERE a.bik IS NOT NULL AND (p_bik IS NULL OR a.bik = p_bik)
      GROUP BY a.bik;
  END
  $$;
--> statement-breakpoint
-- Убрать БИК по версии — только откат загрузки, которая его добавила; не администратору — NULL.
CREATE FUNCTION app.admin_bik_delete(p_bik text, p_version integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    deleted integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    DELETE FROM public.bik_codes b WHERE b.bik = p_bik AND b.version = p_version;
    GET DIAGNOSTICS deleted = ROW_COUNT;
    RETURN deleted > 0;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_bik_used_counts(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_bik_delete(text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_bik_used_counts(text) TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_bik_delete(text, integer) TO buhuchet_app;--> statement-breakpoint
-- П11. Таблицы заявок — в том же порядке, что у отправки заявки (документы заявки, потом черновик): без
-- взаимной блокировки с заявкой, отправленной во время выпуска.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
LOCK TABLE public.platform_lead_docs, public.platform_lead_uploads IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
ALTER TABLE "platform_lead_docs" DROP CONSTRAINT "platform_lead_docs_kind_key";--> statement-breakpoint
ALTER TABLE "platform_lead_docs" DROP CONSTRAINT "platform_lead_docs_type_check";--> statement-breakpoint
DROP INDEX "platform_lead_uploads_kind_key";--> statement-breakpoint
ALTER TABLE "platform_lead_docs" ADD COLUMN "part" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_lead_uploads" ADD COLUMN "content_type" text DEFAULT 'application/pdf' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_lead_uploads" ADD COLUMN "part" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_lead_uploads_part_key" ON "platform_lead_uploads" USING btree ("draft_id","kind","part") WHERE "platform_lead_uploads"."state" <> 'gone';--> statement-breakpoint
ALTER TABLE "platform_lead_docs" ADD CONSTRAINT "platform_lead_docs_part_key" UNIQUE("lead_id","kind","part");--> statement-breakpoint
ALTER TABLE "platform_lead_docs" ADD CONSTRAINT "platform_lead_docs_part_check" CHECK ("platform_lead_docs"."part" between 1 and 5);--> statement-breakpoint
ALTER TABLE "platform_lead_docs" ADD CONSTRAINT "platform_lead_docs_type_check" CHECK ("platform_lead_docs"."content_type" in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'));--> statement-breakpoint
ALTER TABLE "platform_lead_uploads" ADD CONSTRAINT "platform_lead_uploads_type_check" CHECK ("platform_lead_uploads"."content_type" in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'));--> statement-breakpoint
ALTER TABLE "platform_lead_uploads" ADD CONSTRAINT "platform_lead_uploads_part_check" CHECK ("platform_lead_uploads"."part" between 1 and 5);--> statement-breakpoint
-- Начать загрузку файла документа: первый файл выбора (p_part = 1) заменяет все прежние файлы этого вида в
-- черновике (их номера возвращаются, чтобы API удалило файлы); следующий (2–5) — только фото к фото: первый
-- файл этого вида в этом же живом черновике — фото, сам файл — не PDF, иначе отказ 'mix'; первого файла нет
-- (черновик истёк или выбор начат заново) — отказ 'part'. Повтор того же номера заменяет прежний файл.
CREATE FUNCTION app.lead_upload_start(
  p_draft uuid, p_id uuid, p_kind text, p_name text, p_size bigint, p_now timestamptz,
  p_draft_hours integer, p_type text, p_part integer
)
  RETURNS TABLE (draft uuid, replaced uuid[], refusal text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_draft uuid := p_draft;
    v_first text;
    v_old uuid[];
  BEGIN
    IF v_draft IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('lead_draft:' || v_draft::text, 0));
      IF NOT EXISTS (
        SELECT 1 FROM public.platform_lead_uploads u
        WHERE u.draft_id = v_draft AND u.state <> 'gone'
          AND u.created_at > p_now - make_interval(hours => p_draft_hours)
      ) THEN
        v_draft := NULL;
      END IF;
    END IF;
    IF p_part > 1 THEN
      IF p_type = 'application/pdf' THEN
        RETURN QUERY SELECT v_draft, NULL::uuid[], 'mix'::text;
        RETURN;
      END IF;
      SELECT u.content_type INTO v_first FROM public.platform_lead_uploads u
        WHERE v_draft IS NOT NULL AND u.draft_id = v_draft AND u.kind = p_kind AND u.part = 1
          AND u.state <> 'gone';
      IF v_first IS NULL THEN
        RETURN QUERY SELECT v_draft, NULL::uuid[], 'part'::text;
        RETURN;
      END IF;
      IF v_first = 'application/pdf' THEN
        RETURN QUERY SELECT v_draft, NULL::uuid[], 'mix'::text;
        RETURN;
      END IF;
    END IF;
    IF v_draft IS NULL THEN
      v_draft := gen_random_uuid();
    END IF;
    WITH x AS (
      UPDATE public.platform_lead_uploads u SET state = 'gone', doc = NULL
        WHERE u.draft_id = v_draft AND u.kind = p_kind AND u.state <> 'gone'
          AND (p_part = 1 OR u.part = p_part)
        RETURNING u.id
    )
    SELECT coalesce(array_agg(x.id), '{}'::uuid[]) INTO v_old FROM x;
    INSERT INTO public.platform_lead_uploads
        (id, draft_id, kind, name, size_bytes, created_at, content_type, part)
      VALUES (p_id, v_draft, p_kind, p_name, p_size, p_now, p_type, p_part);
    RETURN QUERY SELECT v_draft, v_old, NULL::text;
  END
  $$;--> statement-breakpoint
-- Прежняя функция (7 аргументов) остаётся для кода прошлого выпуска (окно выпуска и ночная проверка отката): она
-- зовёт новую как первый файл PDF и отдаёт первый заменённый номер. Убрать — миграцией после следующего выпуска.
CREATE OR REPLACE FUNCTION app.lead_upload_start(
  p_draft uuid, p_id uuid, p_kind text, p_name text, p_size bigint, p_now timestamptz,
  p_draft_hours integer
)
  RETURNS TABLE (draft uuid, replaced uuid)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.draft, s.replaced[1]
    FROM app.lead_upload_start(
      p_draft, p_id, p_kind, p_name, p_size, p_now, p_draft_hours, 'application/pdf'::text, 1
    ) s
  $$;--> statement-breakpoint
-- Загрузка черновика для чтения (по номеру загрузки и черновика вместе): с типом и номером файла.
DROP FUNCTION app.lead_upload_of(uuid, uuid);--> statement-breakpoint
CREATE FUNCTION app.lead_upload_of(p_id uuid, p_draft uuid)
  RETURNS TABLE (
    kind text, name text, size_bytes bigint, state text, created_at timestamptz, content_type text,
    part smallint
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT u.kind, u.name, u.size_bytes, u.state, u.created_at, u.content_type, u.part
    FROM public.platform_lead_uploads u
    WHERE u.id = p_id AND u.draft_id = p_draft AND u.state <> 'gone'
  $$;--> statement-breakpoint
-- Документы живого черновика: что выбрано (с типом и номером файла) и что нашёл разбор; по порядку выбора.
DROP FUNCTION app.lead_upload_docs(uuid, timestamptz, integer);--> statement-breakpoint
CREATE FUNCTION app.lead_upload_docs(p_draft uuid, p_now timestamptz, p_draft_hours integer)
  RETURNS TABLE (
    id uuid, kind text, name text, size_bytes bigint, state text, doc jsonb, content_type text,
    part smallint
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT u.id, u.kind, u.name, u.size_bytes, u.state, u.doc, u.content_type, u.part
    FROM public.platform_lead_uploads u
    WHERE u.draft_id = p_draft AND u.state <> 'gone'
      AND u.created_at > p_now - make_interval(hours => p_draft_hours)
    ORDER BY u.created_at, u.part, u.id
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION
  app.lead_upload_start(uuid, uuid, text, text, bigint, timestamptz, integer, text, integer),
  app.lead_upload_start(uuid, uuid, text, text, bigint, timestamptz, integer),
  app.lead_upload_of(uuid, uuid),
  app.lead_upload_docs(uuid, timestamptz, integer)
  FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  app.lead_upload_start(uuid, uuid, text, text, bigint, timestamptz, integer, text, integer),
  app.lead_upload_start(uuid, uuid, text, text, bigint, timestamptz, integer),
  app.lead_upload_of(uuid, uuid),
  app.lead_upload_docs(uuid, timestamptz, integer)
  TO buhuchet_app;--> statement-breakpoint
-- Новые столбцы заявок — только роли Админки «Витрины данных», как сами таблицы (DM_ADMIN_ONLY_TABLES).
GRANT SELECT (part) ON TABLE public.platform_lead_docs TO buhuchet_dm_admin;--> statement-breakpoint
GRANT SELECT (content_type, part) ON TABLE public.platform_lead_uploads TO buhuchet_dm_admin;--> statement-breakpoint
-- Новая заявка с документами — как в 0155, но у каждого документа формы может быть до 5 фото: у каждого вида
-- p_need есть проверенный файл и ни один файл этих видов не ждёт проверки; в заявку переходят все проверенные
-- файлы видов формы с их типом и номером.
CREATE OR REPLACE FUNCTION app.lead_submit_docs(
  p_lead uuid, p_now timestamptz, p_form text, p_inn text, p_okpo text, p_address text,
  p_head text, p_draft uuid, p_need text[], p_keep_days integer, p_draft_hours integer
)
  RETURNS TABLE (outcome text, upload_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_ready integer;
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM public.platform_leads l
      WHERE l.id = p_lead AND l.created_at = p_now AND l.legal_form IS NULL
        AND l.created_org_id IS NULL
    ) OR EXISTS (SELECT 1 FROM public.platform_lead_docs d WHERE d.lead_id = p_lead) THEN
      RETURN QUERY SELECT 'missing'::text, NULL::uuid;
      RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('lead_draft:' || p_draft::text, 0));
    SELECT count(DISTINCT u.kind) INTO v_ready FROM public.platform_lead_uploads u
      WHERE u.draft_id = p_draft AND u.state = 'ready' AND u.kind = ANY (p_need)
        AND u.created_at > p_now - make_interval(hours => p_draft_hours);
    IF cardinality(p_need) = 0 OR v_ready <> cardinality(p_need) OR EXISTS (
      SELECT 1 FROM public.platform_lead_uploads u
      WHERE u.draft_id = p_draft AND u.state = 'pending' AND u.kind = ANY (p_need)
        AND u.created_at > p_now - make_interval(hours => p_draft_hours)
    ) THEN
      RETURN QUERY SELECT 'missing'::text, NULL::uuid;
      RETURN;
    END IF;
    UPDATE public.platform_leads l
      SET legal_form = p_form,
          inn = p_inn,
          okpo = nullif(btrim(coalesce(p_okpo, '')), ''),
          address = nullif(btrim(coalesce(p_address, '')), ''),
          head = nullif(btrim(coalesce(p_head, '')), ''),
          docs_state = 'pending',
          docs_purge_at = p_now + make_interval(days => p_keep_days)
      WHERE l.id = p_lead;
    INSERT INTO public.platform_lead_docs
        (id, lead_id, kind, name, content_type, size_bytes, storage_key, state, created_at, part)
      SELECT u.id, p_lead, u.kind, u.name, u.content_type, u.size_bytes,
        'leads/' || p_lead::text || '/' || u.id::text, 'pending', p_now, u.part
      FROM public.platform_lead_uploads u
      WHERE u.draft_id = p_draft AND u.state = 'ready' AND u.kind = ANY (p_need)
        AND u.created_at > p_now - make_interval(hours => p_draft_hours);
    RETURN QUERY
      WITH cur AS (
        SELECT u.id, u.kind, u.state, u.created_at FROM public.platform_lead_uploads u
        WHERE u.draft_id = p_draft AND u.state <> 'gone'
      ), gone AS (
        UPDATE public.platform_lead_uploads u SET state = 'gone', doc = NULL
        FROM cur WHERE u.id = cur.id
        RETURNING u.id
      )
      SELECT CASE WHEN c.state = 'ready' AND c.kind = ANY (p_need)
          AND c.created_at > p_now - make_interval(hours => p_draft_hours) THEN 'doc' ELSE 'drop' END,
        c.id
      FROM cur c JOIN gone g ON g.id = c.id;
  END
  $$;--> statement-breakpoint
-- Документы заявок для Админки: прежние столбцы, тип содержимого (фото открывается как картинка) и номер файла.
CREATE OR REPLACE VIEW app.admin_lead_docs WITH (security_barrier = true) AS
  SELECT d.id, d.lead_id, d.kind, d.name, d.size_bytes, d.state, d.storage_key, d.created_at,
    d.content_type, d.part
  FROM public.platform_lead_docs d
  WHERE (SELECT app.is_platform_admin());--> statement-breakpoint
-- П8. Сколько привязок у Telegram: логины (кроме заблокированных и уволенных сотрудников) и действующие подключения
-- контрагентов (кроме архивных). Без организации в контексте — любой чат (вебхук, задачи, вход); из контекста
-- организации — только чат, привязанный к этой организации (логин её пользователя или подключение её
-- контрагента), иначе 0: чужой чат организация не прощупает.
CREATE FUNCTION app.telegram_chat_binds(p_chat bigint)
  RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT CASE
      WHEN app.current_org_id() IS NOT NULL AND NOT (
        EXISTS (SELECT 1 FROM public.telegram_links o
                WHERE o.chat_id = p_chat AND o.org_id = app.current_org_id())
        OR EXISTS (SELECT 1 FROM public.contractor_telegram_links o
                   WHERE o.chat_id = p_chat AND o.org_id = app.current_org_id() AND o.status = 'on')
      ) THEN 0
      ELSE
        (SELECT count(*) FROM public.telegram_links l
           JOIN public.users u ON u.id = l.user_id
           LEFT JOIN public.employees e ON e.user_id = u.id
           WHERE l.chat_id = p_chat AND NOT u.blocked AND e.active IS DISTINCT FROM false)::integer
        + (SELECT count(*) FROM public.contractor_telegram_links c
             JOIN public.contractors k ON k.id = c.contractor_id AND k.org_id = c.org_id
             WHERE c.chat_id = p_chat AND c.status = 'on' AND k.service_status <> 'archived')::integer
    END
  $$;
--> statement-breakpoint
-- П8. Привязанный Telegram пользователя: как в 0192, но `shared` — у чата больше одной привязки любого вида (логин,
-- подключение контрагента, администратор платформы); тогда в сообщениях — строка «кому».
CREATE OR REPLACE FUNCTION app.telegram_chat(p_user uuid)
  RETURNS TABLE (chat_id bigint, username text, first_name text, linked_at timestamptz,
                 shared boolean, stopped boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT l.chat_id, l.username, l.first_name, l.linked_at,
           app.telegram_chat_binds(l.chat_id) > 1,
           l.bot_stopped_at IS NOT NULL
    FROM public.telegram_links l
    WHERE l.user_id = p_user
      AND (app.current_org_id() IS NULL OR l.org_id = app.current_org_id())
  $$;
--> statement-breakpoint
-- П8. «Мои подключения» (прототип v211 tgLinksMsg): все привязки чата — логины по порядку привязки, потом подключения
-- контрагентов по названию. Только без организации и пользователя в контексте (вебхук: отвечает самому чату);
-- из контекста — пусто.
CREATE FUNCTION app.telegram_chat_bindings(p_chat bigint)
  RETURNS TABLE (kind text, org_name text, person text, link_id uuid, org_id uuid, contractor_id uuid,
                 contractor_name text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT b.kind, b.org_name, b.person, b.link_id, b.org_id, b.contractor_id, b.contractor_name
    FROM (
      SELECT CASE WHEN u.is_platform_admin THEN 'admin' ELSE 'staff' END AS kind,
             o.name AS org_name, e.short_name AS person, NULL::uuid AS link_id, u.org_id AS org_id,
             NULL::uuid AS contractor_id, NULL::text AS contractor_name, 0 AS grp, l.linked_at AS at,
             ''::text AS sort_name, u.id AS sort_id
        FROM public.telegram_links l
        JOIN public.users u ON u.id = l.user_id
        LEFT JOIN public.employees e ON e.user_id = u.id
        LEFT JOIN public.organizations o ON o.id = u.org_id
        WHERE l.chat_id = p_chat AND NOT u.blocked AND e.active IS DISTINCT FROM false
      UNION ALL
      SELECT 'client', NULL, NULL, c.id, c.org_id, c.contractor_id, k.name, 1, NULL, k.name, c.id
        FROM public.contractor_telegram_links c
        JOIN public.contractors k ON k.id = c.contractor_id AND k.org_id = c.org_id
        WHERE c.chat_id = p_chat AND c.status = 'on' AND k.service_status <> 'archived'
    ) b
    WHERE app.current_org_id() IS NULL AND app.current_user_id() IS NULL
    ORDER BY b.grp, b.at, b.sort_name, b.sort_id
    LIMIT 40
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.telegram_chat_binds(bigint) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.telegram_chat_bindings(bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.telegram_chat_binds(bigint) TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.telegram_chat_bindings(bigint) TO buhuchet_app;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
