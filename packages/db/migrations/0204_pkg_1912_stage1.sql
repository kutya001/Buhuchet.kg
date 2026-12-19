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
-- Откат — новой миграцией: DROP FUNCTION после того как код перестанет их звать; П11 — вернуть ограничения
-- вида, когда в таблицах не останется фото.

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
DROP FUNCTION app.lead_upload_start(uuid, uuid, text, text, bigint, timestamptz, integer);--> statement-breakpoint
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
  WHERE (SELECT app.is_platform_admin());
