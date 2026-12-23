-- Доработки 23.12.2026 (прототип v215): новый лендинг с короткой заявкой (П1) и «Производственный календарь» (П2).
-- П1. `platform_lead_docs_tokens` — ключи второго шага заявки (хеши; ссылка администратора — ещё и зашифрованной);
--   `platform_leads.docs_at` — когда приложены документы: 30 дней хранения идут от него, а не от заявки; прежние заявки
--   с документами получают дату заявки. Функции: `app.lead_docs_key`, `app.lead_docs_open`, `app.lead_docs_attach`
--   (гость), `app.admin_lead_docs_link`, `app.admin_lead_docs_asked` (администратор); новые тела у `app.lead_submit`
--   (повтор меняет «Сколько клиентов» и Telegram), `app.lead_submit_docs`, `app.lead_docs_keep`, `app.lead_notify`,
--   `app.lead_tg_issue`, `app.lead_tg_start`, `app.lead_tg_refusal_take`, `app.lead_purge_done`; подписи прежние — прежняя версия сайта с ними работает.
-- П2. `production_calendar_years` — приказ, отметки дней и норма по годам; пишет администратор платформы функциями
--   `app.admin_calendar_year_save` и `app.admin_calendar_year_delete`. `dict_loads.snapshot` — календарь до и после
--   загрузки, для отката. Форма запроса «Неточность в календаре» (`cal`).
-- Прежние данные: меняется только docs_at у заявок с документами. Записи календаря меняет наполнение, не миграция.
-- Блокировки (вся пачка — одна транзакция): platform_leads, platform_lead_events, dict_loads, dict_change_requests —
-- ACCESS EXCLUSIVE; таблицы — сотни строк, новые столбцы без значения, проверки перечитывают их за миллисекунды.
-- Откат — новой миграцией после того, как код перестанет пользоваться новым: DROP функций и таблиц, DROP COLUMN docs_at и
-- snapshot, прежние тела функций (0139, 0149, 0150, 0204); строки видов docs_in, docs_ask и формы cal удалить или
-- перевести (docs → 'docs', cal → 'other'), затем вернуть прежние проверки.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "platform_lead_docs_tokens" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"source" text NOT NULL,
	"sealed" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_lead_docs_tokens_source_check" CHECK ("platform_lead_docs_tokens"."source" in ('form', 'repeat', 'admin')),
	CONSTRAINT "platform_lead_docs_tokens_sealed_check" CHECK (("platform_lead_docs_tokens"."source" = 'admin') = ("platform_lead_docs_tokens"."sealed" is not null))
);
--> statement-breakpoint
ALTER TABLE "platform_lead_docs_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "production_calendar_years" (
	"year" integer PRIMARY KEY NOT NULL,
	"order_no" text DEFAULT '' NOT NULL,
	"order_date" date,
	"replaces" text DEFAULT '' NOT NULL,
	"file_name" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"marks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"norm" jsonb,
	"averages" jsonb,
	"loaded" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "production_calendar_years_year_check" CHECK ("production_calendar_years"."year" between 2000 and 2100),
	CONSTRAINT "production_calendar_years_text_check" CHECK (char_length("production_calendar_years"."order_no") <= 20 and char_length("production_calendar_years"."replaces") <= 200 and char_length("production_calendar_years"."file_name") <= 200 and char_length("production_calendar_years"."note") <= 1000),
	CONSTRAINT "production_calendar_years_data_check" CHECK (jsonb_typeof("production_calendar_years"."marks") = 'object' and octet_length("production_calendar_years"."marks"::text) <= 200000 and ("production_calendar_years"."norm" is null or (jsonb_typeof("production_calendar_years"."norm") = 'object' and octet_length("production_calendar_years"."norm"::text) <= 10000)) and ("production_calendar_years"."averages" is null or (jsonb_typeof("production_calendar_years"."averages") = 'object' and octet_length("production_calendar_years"."averages"::text) <= 1000)))
);
--> statement-breakpoint
ALTER TABLE "production_calendar_years" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "platform_lead_events" DROP CONSTRAINT "platform_lead_events_kind_check";--> statement-breakpoint
ALTER TABLE "dict_change_requests" DROP CONSTRAINT "dict_change_requests_form_id_check";--> statement-breakpoint
ALTER TABLE "platform_leads" ADD COLUMN "docs_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dict_loads" ADD COLUMN "snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "platform_lead_docs_tokens" ADD CONSTRAINT "platform_lead_docs_tokens_lead_id_platform_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."platform_leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_calendar_years" ADD CONSTRAINT "production_calendar_years_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_calendar_years" ADD CONSTRAINT "production_calendar_years_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_lead_docs_tokens_lead_idx" ON "platform_lead_docs_tokens" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "platform_lead_docs_tokens_expires_idx" ON "platform_lead_docs_tokens" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "platform_lead_events" ADD CONSTRAINT "platform_lead_events_kind_check" CHECK ("platform_lead_events"."kind" in ('created', 'repeat', 'status', 'rollback', 'note', 'org', 'tg', 'docs', 'docs_in', 'docs_ask'));--> statement-breakpoint
ALTER TABLE "dict_change_requests" ADD CONSTRAINT "dict_change_requests_form_id_check" CHECK (case when "dict_change_requests"."kind" = 'dict' then "dict_change_requests"."form_id" is not null and "dict_change_requests"."form_id" in ('type', 'tax', 'ben', 'base', 'gked', 'ugns', 'organ', 'bank', 'cat', 'reason', 'dm', 'cal', 'other') else "dict_change_requests"."form_id" is null and "dict_change_requests"."dict" is null end);--> statement-breakpoint
CREATE POLICY "production_calendar_years_read" ON "production_calendar_years" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (true);--> statement-breakpoint
-- Прежние заявки с документами: приложены вместе с заявкой.
UPDATE public.platform_leads SET docs_at = created_at WHERE legal_form IS NOT NULL;--> statement-breakpoint
REVOKE ALL ON TABLE public.platform_lead_docs_tokens FROM buhuchet_app;--> statement-breakpoint
GRANT SELECT (docs_at) ON TABLE public.platform_leads TO buhuchet_dm_admin;--> statement-breakpoint
GRANT SELECT (snapshot) ON TABLE public.dict_loads TO buhuchet_dm_admin;--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.production_calendar_years FROM buhuchet_app;--> statement-breakpoint
GRANT SELECT (year, order_no, order_date, replaces, file_name, note, marks, norm, averages, loaded, created_at,
  created_by, updated_by, updated_at, version)
  ON TABLE public.production_calendar_years TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
CREATE POLICY dm_admin_read ON public.production_calendar_years AS PERMISSIVE FOR SELECT TO buhuchet_dm_admin
  USING (EXISTS (SELECT 1 FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned() AND r.admin));--> statement-breakpoint
CREATE POLICY dm_org_read ON public.production_calendar_years AS PERMISSIVE FOR SELECT TO buhuchet_dm_org
  USING ((SELECT r.org_id FROM dm.runs r WHERE r.pid = pg_catalog.pg_backend_pid()
    AND r.xid = pg_catalog.pg_current_xact_id_if_assigned()) IS NOT NULL);--> statement-breakpoint
-- Год календаря: p_version пусто — новый (0 — год уже есть), иначе правка этой версии (0 — версия устарела).
-- Пусто — не администратор платформы.
CREATE FUNCTION app.admin_calendar_year_save(p_year integer, p_data jsonb, p_version integer)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    result integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    IF p_version IS NULL THEN
      INSERT INTO public.production_calendar_years AS t
          (year, order_no, order_date, replaces, file_name, note, marks, norm, averages, loaded,
           created_at, created_by, updated_by, updated_at)
        VALUES (p_year, coalesce(p_data ->> 'orderNo', ''), (p_data ->> 'orderDate')::date,
          coalesce(p_data ->> 'replaces', ''), coalesce(p_data ->> 'fileName', ''),
          coalesce(p_data ->> 'note', ''), coalesce(p_data -> 'marks', '{}'::jsonb),
          nullif(p_data -> 'norm', 'null'::jsonb), nullif(p_data -> 'averages', 'null'::jsonb),
          coalesce((p_data ->> 'loaded')::boolean, false),
          now(), app.current_user_id(), app.current_user_id(), now())
        ON CONFLICT (year) DO NOTHING
        RETURNING t.version INTO result;
    ELSE
      UPDATE public.production_calendar_years AS t
        SET order_no = coalesce(p_data ->> 'orderNo', ''),
            order_date = (p_data ->> 'orderDate')::date,
            replaces = coalesce(p_data ->> 'replaces', ''),
            file_name = coalesce(p_data ->> 'fileName', ''),
            note = coalesce(p_data ->> 'note', ''),
            marks = coalesce(p_data -> 'marks', '{}'::jsonb),
            norm = nullif(p_data -> 'norm', 'null'::jsonb),
            averages = nullif(p_data -> 'averages', 'null'::jsonb),
            loaded = coalesce((p_data ->> 'loaded')::boolean, false),
            updated_by = app.current_user_id(),
            updated_at = now(),
            version = t.version + 1
        WHERE t.year = p_year AND t.version = p_version
        RETURNING t.version INTO result;
    END IF;
    RETURN coalesce(result, 0);
  END
  $$;--> statement-breakpoint
-- Убрать год (откат загрузки, которая его добавила). false — нет такого года или версия устарела.
CREATE FUNCTION app.admin_calendar_year_delete(p_year integer, p_version integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    DELETE FROM public.production_calendar_years t WHERE t.year = p_year AND t.version = p_version;
    RETURN FOUND;
  END
  $$;--> statement-breakpoint
-- Короткая заявка (П1): повтор меняет «Сколько клиентов» и Telegram, если они указаны (прототип v215 leadAdd).
CREATE OR REPLACE FUNCTION app.lead_submit(
  p_ip text, p_name text, p_firm text, p_phone text, p_size text, p_telegram text, p_note text,
  p_stand boolean, p_trap boolean, p_tg_text text, p_tg_rep_text text, p_now timestamptz,
  p_ip_limit integer, p_ip_window integer, p_repeat_hours integer, p_note_max integer
)
  RETURNS TABLE (
    outcome text, lead_id uuid, event_id bigint, firm text, name text, size text, status text
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_take text;
    v_id uuid;
    v_event bigint;
    v_rep text;
    v_note text := nullif(btrim(coalesce(p_note, '')), '');
  BEGIN
    SELECT t.outcome INTO v_take FROM app.rate_limit_take('lead', p_ip, p_ip_limit, p_ip_window, NULL) t;
    IF v_take IS DISTINCT FROM 'ok' THEN
      RETURN QUERY SELECT 'limited'::text, NULL::uuid, NULL::bigint, NULL::text, NULL::text,
        NULL::text, NULL::text;
      RETURN;
    END IF;
    IF p_trap THEN
      RETURN QUERY SELECT 'trap'::text, NULL::uuid, NULL::bigint, NULL::text, NULL::text,
        NULL::text, NULL::text;
      RETURN;
    END IF;
    -- Две заявки с одного телефона одновременно: вторая ждёт первую и становится повторной.
    PERFORM pg_advisory_xact_lock(hashtextextended('lead:' || p_phone, 0));
    SELECT l.id INTO v_id FROM public.platform_leads l
      WHERE l.phone = p_phone AND l.created_at > p_now - make_interval(hours => p_repeat_hours)
      ORDER BY l.created_at
      LIMIT 1;
    IF v_id IS NOT NULL THEN
      UPDATE public.platform_leads l
        SET note = CASE WHEN v_note IS NULL THEN l.note
                        ELSE left(concat_ws(E'\n', nullif(l.note, ''), v_note), p_note_max) END,
            size = coalesce(nullif(p_size, ''), l.size),
            telegram = coalesce(nullif(btrim(coalesce(p_telegram, '')), ''), l.telegram),
            version = l.version + 1,
            updated_at = p_now,
            updated_by = NULL
        WHERE l.id = v_id;
      INSERT INTO public.platform_lead_events (lead_id, at, actor_user_id, kind, text)
        VALUES (v_id, p_now, NULL, 'repeat', v_note)
        RETURNING id INTO v_event;
      IF p_tg_rep_text IS NOT NULL THEN
        SELECT replace(replace(replace(p_tg_rep_text,
                 chr(1) || 'фирма' || chr(1), l.firm),
                 chr(1) || 'имя' || chr(1), l.name),
                 chr(1) || 'клиентов' || chr(1), l.size)
          INTO v_rep
          FROM public.platform_leads l
          WHERE l.id = v_id;
        INSERT INTO public.telegram_outbox
          (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key)
        SELECT NULL, u.id, l.chat_id, 'lead', v_rep, 'pending', 0, p_now,
          'lead:' || v_id::text || ':' || u.id::text || ':' || v_event::text
        FROM public.telegram_links l
        JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked;
      END IF;
      RETURN QUERY SELECT 'repeat'::text, l.id, v_event, l.firm, l.name, l.size, l.status
        FROM public.platform_leads l WHERE l.id = v_id;
      RETURN;
    END IF;
    INSERT INTO public.platform_leads
        (created_at, name, firm, phone, size, telegram, note, status, from_stand, updated_at)
      VALUES (p_now, p_name, p_firm, p_phone, p_size, nullif(btrim(coalesce(p_telegram, '')), ''),
              v_note, 'new', p_stand, p_now)
      RETURNING id INTO v_id;
    INSERT INTO public.platform_lead_events (lead_id, at, actor_user_id, kind, to_status)
      VALUES (v_id, p_now, NULL, 'created', 'new');
    IF p_tg_text IS NOT NULL THEN
      -- Ключ `lead:<заявка>:<администратор>` связывает сообщение с заявкой: в тексте имя и телефон,
      -- поэтому удаление заявки стирает и его запись в журнале Telegram.
      INSERT INTO public.telegram_outbox
        (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key)
      SELECT NULL, u.id, l.chat_id, 'lead', p_tg_text, 'pending', 0, p_now,
        'lead:' || v_id::text || ':' || u.id::text
      FROM public.telegram_links l
      JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked;
    END IF;
    RETURN QUERY SELECT 'created'::text, v_id, NULL::bigint, p_firm, p_name, p_size, 'new'::text;
  END
  $$;--> statement-breakpoint
-- Документы вместе с заявкой: срок хранения — от docs_at.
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
          docs_at = p_now,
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
CREATE OR REPLACE FUNCTION app.lead_docs_keep()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NEW.docs_state IS NOT NULL AND NEW.created_org_id IS NULL THEN
      IF NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM 'rejected' THEN
        NEW.docs_purge_at := NEW.updated_at + interval '7 days';
      ELSIF OLD.status = 'rejected' AND NEW.status IS DISTINCT FROM 'rejected' THEN
        NEW.docs_purge_at := coalesce(NEW.docs_at, NEW.created_at) + interval '30 days';
      END IF;
    END IF;
    RETURN NEW;
  END
  $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.lead_notify(
  p_lead uuid, p_event bigint, p_text text, p_payload jsonb, p_now timestamptz
)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    n integer;
  BEGIN
    IF p_text IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
      RETURN 0;
    END IF;
    -- Кнопки — только действия заявки с её номером и ссылки https (запас прочности: описание собирает
    -- сервер, но функция открыта форме заявки).
    IF p_payload ? 'buttons' AND (
      jsonb_typeof(p_payload -> 'buttons') <> 'array'
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_payload -> 'buttons') r(v)
        WHERE jsonb_typeof(r.v) <> 'array'
      )
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_payload -> 'buttons') r(v),
          jsonb_array_elements(r.v) b(v)
        WHERE jsonb_typeof(r.v) = 'array' AND NOT coalesce(
          jsonb_typeof(b.v) = 'object' AND NOT (b.v ? 'copy') AND (
            (b.v ->> 'action' IN ('leadWork', 'leadNo') AND b.v ->> 'arg' = p_lead::text
              AND NOT (b.v ? 'url'))
            OR (NOT (b.v ? 'action') AND b.v ->> 'url' LIKE 'https://%')
          ),
          false
        )
      )
    ) THEN
      RETURN 0;
    END IF;
    IF p_event IS NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.platform_leads l WHERE l.id = p_lead AND l.created_at = p_now
      ) THEN
        RETURN 0;
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1 FROM public.platform_lead_events e
      WHERE e.id = p_event AND e.lead_id = p_lead AND e.kind IN ('repeat', 'docs_in') AND e.at = p_now
    ) THEN
      RETURN 0;
    END IF;
    INSERT INTO public.telegram_outbox
      (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key, payload)
    SELECT NULL, u.id, l.chat_id, 'lead', p_text, 'pending', 0, p_now,
      'lead:' || p_lead::text || ':' || u.id::text || coalesce(':' || p_event::text, ''),
      p_payload
    FROM public.telegram_links l
    JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked
    ON CONFLICT (dedupe_key) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.lead_tg_issue(
  p_lead uuid, p_hash text, p_prior text, p_now timestamptz, p_ttl_hours integer
)
  RETURNS TABLE (outcome text, till timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_kind text;
    v_linked boolean;
    v_tok public.platform_lead_tg_tokens%ROWTYPE;
    v_till timestamptz;
  BEGIN
    SELECT e.kind INTO v_kind FROM public.platform_lead_events e
      WHERE e.lead_id = p_lead AND e.at = p_now AND e.kind IN ('created', 'repeat', 'docs_in')
        AND e.actor_user_id IS NULL
      ORDER BY e.id DESC
      LIMIT 1;
    IF v_kind IS NULL THEN
      RETURN;
    END IF;
    SELECT l.tg_chat_id IS NOT NULL INTO v_linked FROM public.platform_leads l
      WHERE l.id = p_lead
      FOR UPDATE;
    IF NOT FOUND THEN
      RETURN;
    END IF;
    IF v_linked THEN
      -- Документы приложил тот, у кого ключ второго шага: ему можно сказать, что бот уже подключён.
      IF v_kind = 'docs_in' OR v_kind = 'repeat' AND p_prior IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.platform_lead_tg_tokens t
        WHERE t.token_hash = p_prior AND t.lead_id = p_lead
      ) THEN
        RETURN QUERY SELECT 'linked'::text, NULL::timestamptz;
      END IF;
      RETURN;
    END IF;
    SELECT * INTO v_tok FROM public.platform_lead_tg_tokens t
      WHERE t.lead_id = p_lead AND t.used_at IS NULL AND t.expires_at > p_now
      ORDER BY t.expires_at DESC
      LIMIT 1;
    IF FOUND THEN
      IF v_kind IN ('repeat', 'docs_in') AND v_tok.token_hash = p_prior THEN
        RETURN QUERY SELECT 'same'::text, v_tok.expires_at;
        RETURN;
      END IF;
      -- После документов — новая ссылка этому браузеру, прежняя тоже действует до своего срока.
      IF v_kind <> 'docs_in' THEN
        RETURN;
      END IF;
    END IF;
    IF p_hash IS NULL THEN
      RETURN;
    END IF;
    v_till := p_now + make_interval(hours => p_ttl_hours);
    INSERT INTO public.platform_lead_tg_tokens (token_hash, lead_id, expires_at, created_at)
      VALUES (p_hash, p_lead, v_till, p_now);
    RETURN QUERY SELECT 'new'::text, v_till;
  END
  $$;--> statement-breakpoint
-- У короткой заявки фирмы ещё нет: в ответах бота вместо неё — имя заявителя.
CREATE OR REPLACE FUNCTION app.lead_tg_start(
  p_hash text, p_chat bigint, p_username text, p_first_name text, p_name text, p_now timestamptz
)
  RETURNS TABLE (outcome text, firm text, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_tok public.platform_lead_tg_tokens%ROWTYPE;
    v_lead public.platform_leads%ROWTYPE;
    v_event bigint;
    v_reason text;
  BEGIN
    IF p_chat IS NULL OR p_chat <= 0 THEN
      RETURN QUERY SELECT 'bad'::text, NULL::text, NULL::text;
      RETURN;
    END IF;
    SELECT * INTO v_tok FROM public.platform_lead_tg_tokens t
      WHERE t.token_hash = p_hash
      FOR UPDATE;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'bad'::text, NULL::text, NULL::text;
      RETURN;
    END IF;
    IF v_tok.used_at IS NOT NULL THEN
      RETURN QUERY SELECT CASE WHEN v_tok.used_chat_id = p_chat THEN 'again' ELSE 'bad' END,
        NULL::text, NULL::text;
      RETURN;
    END IF;
    SELECT * INTO v_lead FROM public.platform_leads l
      WHERE l.id = v_tok.lead_id
      FOR UPDATE;
    IF v_tok.expires_at <= p_now OR NOT FOUND OR v_lead.tg_chat_id IS NOT NULL THEN
      RETURN QUERY SELECT 'bad'::text, NULL::text, NULL::text;
      RETURN;
    END IF;
    UPDATE public.platform_lead_tg_tokens t SET used_at = p_now, used_chat_id = p_chat
      WHERE t.token_hash = p_hash;
    IF v_lead.status = 'rejected' THEN
      SELECT e.id, nullif(btrim(e.text), '') INTO v_event, v_reason
        FROM public.platform_lead_events e
        WHERE e.lead_id = v_lead.id AND e.to_status = 'rejected'
        ORDER BY e.id DESC
        LIMIT 1;
    END IF;
    UPDATE public.platform_leads l
      SET tg_chat_id = p_chat,
          tg_linked_at = p_now,
          tg_username = nullif(btrim(coalesce(p_username, '')), ''),
          tg_first_name = nullif(btrim(coalesce(p_first_name, '')), ''),
          tg_refusal_event = CASE WHEN v_reason IS NOT NULL THEN v_event ELSE l.tg_refusal_event END,
          version = l.version + 1,
          updated_at = p_now,
          updated_by = NULL
      WHERE l.id = v_lead.id;
    INSERT INTO public.platform_lead_events (lead_id, at, actor_user_id, kind, text, via)
      VALUES (v_lead.id, p_now, NULL, 'tg', left(p_name, 100), 'telegram');
    RETURN QUERY SELECT CASE WHEN v_reason IS NOT NULL THEN 'refused' ELSE 'linked' END,
      coalesce(nullif(v_lead.firm, ''), v_lead.name), v_reason;
  END
  $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.lead_tg_refusal_take(p_lead uuid)
  RETURNS TABLE (chat_id bigint, firm text, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_lead public.platform_leads%ROWTYPE;
    v_event bigint;
    v_reason text;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN;
    END IF;
    SELECT * INTO v_lead FROM public.platform_leads l
      WHERE l.id = p_lead
      FOR UPDATE;
    IF NOT FOUND OR v_lead.status <> 'rejected' OR v_lead.tg_chat_id IS NULL THEN
      RETURN;
    END IF;
    SELECT e.id, nullif(btrim(e.text), '') INTO v_event, v_reason
      FROM public.platform_lead_events e
      WHERE e.lead_id = p_lead AND e.to_status = 'rejected'
      ORDER BY e.id DESC
      LIMIT 1;
    IF v_event IS NULL OR v_reason IS NULL OR v_event <= coalesce(v_lead.tg_refusal_event, 0) THEN
      RETURN;
    END IF;
    UPDATE public.platform_leads l SET tg_refusal_event = v_event WHERE l.id = p_lead;
    RETURN QUERY SELECT v_lead.tg_chat_id, coalesce(nullif(v_lead.firm, ''), v_lead.name), v_reason;
  END
  $$;--> statement-breakpoint
-- Просроченные ключи второго шага убирает та же задача, что и файлы.
CREATE OR REPLACE FUNCTION app.lead_purge_done(
  p_now timestamptz, p_draft_hours integer, p_uploads uuid[], p_docs uuid[]
)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_leads uuid[];
    n integer;
  BEGIN
    DELETE FROM public.platform_lead_uploads u
      WHERE u.id = ANY (p_uploads) AND u.created_at <= p_now - make_interval(hours => p_draft_hours);
    DELETE FROM public.platform_lead_docs_tokens t WHERE t.expires_at <= p_now;
    WITH gone AS (
      DELETE FROM public.platform_lead_docs d
        USING public.platform_leads l
        WHERE d.id = ANY (p_docs) AND l.id = d.lead_id AND l.docs_purge_at <= p_now
          AND l.created_org_id IS NULL
        RETURNING d.lead_id
    )
    SELECT array_agg(DISTINCT g.lead_id) INTO v_leads FROM gone g;
    IF v_leads IS NULL THEN
      RETURN 0;
    END IF;
    UPDATE public.platform_leads l SET docs_state = NULL, docs_purge_at = NULL
      WHERE l.id = ANY (v_leads)
        AND NOT EXISTS (SELECT 1 FROM public.platform_lead_docs d WHERE d.lead_id = l.id);
    GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO public.platform_lead_events (lead_id, at, actor_user_id, kind, text)
      SELECT l.id, p_now, NULL, 'docs',
        CASE WHEN l.status = 'rejected' THEN 'rejected' ELSE 'kept' END
      FROM public.platform_leads l
      WHERE l.id = ANY (v_leads) AND l.docs_state IS NULL;
    RETURN n;
  END
  $$;--> statement-breakpoint
-- Ключ второго шага браузеру, который только что отправил заявку (событие гостя в этот момент): новая заявка или
-- повтор из браузера с ключом ссылки на бота этой заявки (p_prior) — `form`, иначе `repeat`: кто-то ещё мог назвать
-- чужой телефон. false — заявка создана не сейчас.
CREATE FUNCTION app.lead_docs_key(
  p_lead uuid, p_hash text, p_prior text, p_now timestamptz, p_ttl_hours integer
)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_kind text;
  BEGIN
    SELECT e.kind INTO v_kind FROM public.platform_lead_events e
      WHERE e.lead_id = p_lead AND e.at = p_now AND e.kind IN ('created', 'repeat')
        AND e.actor_user_id IS NULL
      ORDER BY e.id DESC
      LIMIT 1;
    IF v_kind IS NULL THEN
      RETURN false;
    END IF;
    INSERT INTO public.platform_lead_docs_tokens (token_hash, lead_id, source, expires_at, created_at)
      VALUES (p_hash, p_lead,
        CASE WHEN v_kind = 'created' OR EXISTS (
          SELECT 1 FROM public.platform_lead_tg_tokens t
          WHERE t.token_hash = p_prior AND t.lead_id = p_lead
        ) THEN 'form' ELSE 'repeat' END,
        p_now + make_interval(hours => p_ttl_hours), p_now);
    RETURN true;
  END
  $$;--> statement-breakpoint
-- Страница ссылки «Запросить документы»: чья заявка. Только ссылка администратора: ключ формы имени и телефона не
-- отдаёт — его мог получить тот, кто назвал чужой телефон. Пусто — ссылка не действует.
CREATE FUNCTION app.lead_docs_open(p_hash text, p_now timestamptz)
  RETURNS TABLE (name text, phone text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT l.name, l.phone
      FROM public.platform_lead_docs_tokens t
      JOIN public.platform_leads l ON l.id = t.lead_id
      WHERE t.token_hash = p_hash AND t.source = 'admin' AND t.expires_at > p_now
        AND l.legal_form IS NULL AND l.created_org_id IS NULL AND l.status <> 'rejected'
  $$;--> statement-breakpoint
-- Документы — в заявку, которая их ждёт (прототип v215 leadDocsAdd): по ключу второго шага (p_hash) или сразу после
-- повторной заявки полной формой (p_lead, событие `repeat` в этот момент). Предел попыток с адреса — общий с
-- заявками. Документы прикладывают не из браузера, отправившего заявку, и не по ссылке администратора — прежнее
-- подключение Telegram снимается: иначе бот прислал бы вход в организацию тому, кто назвал чужой телефон первым.
-- Ответ: limited; gone — заявка документов не ждёт; missing — не все документы проверены; ok — заявка и событие,
-- затем строки doc и drop с номерами загрузок.
CREATE FUNCTION app.lead_docs_attach(
  p_hash text, p_lead uuid, p_prior text, p_ip text, p_ip_limit integer, p_ip_window integer,
  p_now timestamptz, p_firm text, p_form text, p_inn text, p_okpo text, p_address text, p_head text,
  p_draft uuid, p_need text[], p_keep_days integer, p_draft_hours integer
)
  RETURNS TABLE (
    outcome text, upload_id uuid, lead_id uuid, event_id bigint, firm text, name text, phone text,
    size text, status text
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_take text;
    v_source text;
    v_id uuid;
    v_lead public.platform_leads%ROWTYPE;
    v_ready integer;
    v_docs integer;
    v_reset boolean;
    v_event bigint;
  BEGIN
    IF p_hash IS NOT NULL THEN
      SELECT t.outcome INTO v_take
        FROM app.rate_limit_take('lead-docs', p_ip, p_ip_limit, p_ip_window, NULL) t;
      IF v_take IS DISTINCT FROM 'ok' THEN
        RETURN QUERY SELECT 'limited'::text, NULL::uuid, NULL::uuid, NULL::bigint, NULL::text, NULL::text,
          NULL::text, NULL::text, NULL::text;
        RETURN;
      END IF;
      SELECT t.lead_id, t.source INTO v_id, v_source FROM public.platform_lead_docs_tokens t
        WHERE t.token_hash = p_hash AND t.expires_at > p_now;
    ELSE
      SELECT e.lead_id, 'repeat' INTO v_id, v_source FROM public.platform_lead_events e
        WHERE e.lead_id = p_lead AND e.at = p_now AND e.kind = 'repeat' AND e.actor_user_id IS NULL
        LIMIT 1;
    END IF;
    SELECT * INTO v_lead FROM public.platform_leads l WHERE l.id = v_id FOR UPDATE;
    IF v_lead.id IS NULL OR v_lead.legal_form IS NOT NULL OR v_lead.created_org_id IS NOT NULL
      OR v_lead.status = 'rejected' THEN
      RETURN QUERY SELECT 'gone'::text, NULL::uuid, NULL::uuid, NULL::bigint, NULL::text, NULL::text,
        NULL::text, NULL::text, NULL::text;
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
      RETURN QUERY SELECT 'missing'::text, NULL::uuid, NULL::uuid, NULL::bigint, NULL::text, NULL::text,
        NULL::text, NULL::text, NULL::text;
      RETURN;
    END IF;
    v_reset := v_source = 'repeat' AND NOT EXISTS (
      SELECT 1 FROM public.platform_lead_tg_tokens t
      WHERE t.token_hash = p_prior AND t.lead_id = v_id
    );
    IF v_reset THEN
      DELETE FROM public.platform_lead_tg_tokens t WHERE t.lead_id = v_id;
    END IF;
    UPDATE public.platform_leads l
      SET firm = p_firm,
          legal_form = p_form,
          inn = p_inn,
          okpo = nullif(btrim(coalesce(p_okpo, '')), ''),
          address = nullif(btrim(coalesce(p_address, '')), ''),
          head = nullif(btrim(coalesce(p_head, '')), ''),
          docs_state = 'pending',
          docs_at = p_now,
          docs_purge_at = p_now + make_interval(days => p_keep_days),
          tg_chat_id = CASE WHEN v_reset THEN NULL ELSE l.tg_chat_id END,
          tg_linked_at = CASE WHEN v_reset THEN NULL ELSE l.tg_linked_at END,
          tg_username = CASE WHEN v_reset THEN NULL ELSE l.tg_username END,
          tg_first_name = CASE WHEN v_reset THEN NULL ELSE l.tg_first_name END,
          version = l.version + 1,
          updated_at = p_now,
          updated_by = NULL
      WHERE l.id = v_id;
    INSERT INTO public.platform_lead_docs
        (id, lead_id, kind, name, content_type, size_bytes, storage_key, state, created_at, part)
      SELECT u.id, v_id, u.kind, u.name, u.content_type, u.size_bytes,
        'leads/' || v_id::text || '/' || u.id::text, 'pending', p_now, u.part
      FROM public.platform_lead_uploads u
      WHERE u.draft_id = p_draft AND u.state = 'ready' AND u.kind = ANY (p_need)
        AND u.created_at > p_now - make_interval(hours => p_draft_hours);
    GET DIAGNOSTICS v_docs = ROW_COUNT;
    DELETE FROM public.platform_lead_docs_tokens t WHERE t.lead_id = v_id;
    INSERT INTO public.platform_lead_events (lead_id, at, actor_user_id, kind, text)
      VALUES (v_id, p_now, NULL, 'docs_in',
        v_docs::text || CASE WHEN v_reset AND v_lead.tg_chat_id IS NOT NULL THEN ' tg' ELSE '' END)
      RETURNING id INTO v_event;
    RETURN QUERY SELECT 'ok'::text, NULL::uuid, l.id, v_event, l.firm, l.name, l.phone, l.size, l.status
      FROM public.platform_leads l WHERE l.id = v_id;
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
        c.id, NULL::uuid, NULL::bigint, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text
      FROM cur c JOIN gone g ON g.id = c.id;
  END
  $$;--> statement-breakpoint
-- «Запросить документы» (администратор платформы): действующая ссылка заявки — та же (p_renew — заменить: прежнюю не
-- удалось расшифровать), иначе новая. Ответ — зашифрованная ссылка, срок и чат заявителя. Пусто — не администратор,
-- заявки нет или документов она не ждёт.
CREATE FUNCTION app.admin_lead_docs_link(
  p_lead uuid, p_hash text, p_sealed text, p_now timestamptz, p_days integer, p_renew boolean
)
  RETURNS TABLE (sealed text, expires_at timestamptz, chat_id bigint)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_chat bigint;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN;
    END IF;
    SELECT l.tg_chat_id INTO v_chat FROM public.platform_leads l
      WHERE l.id = p_lead AND l.legal_form IS NULL AND l.created_org_id IS NULL AND l.status <> 'rejected'
      FOR UPDATE;
    IF NOT FOUND THEN
      RETURN;
    END IF;
    DELETE FROM public.platform_lead_docs_tokens t
      WHERE t.lead_id = p_lead AND t.source = 'admin' AND (p_renew OR t.expires_at <= p_now);
    IF NOT EXISTS (
      SELECT 1 FROM public.platform_lead_docs_tokens t WHERE t.lead_id = p_lead AND t.source = 'admin'
    ) THEN
      INSERT INTO public.platform_lead_docs_tokens
          (token_hash, lead_id, source, sealed, expires_at, created_at)
        VALUES (p_hash, p_lead, 'admin', p_sealed, p_now + make_interval(days => p_days), p_now);
    END IF;
    RETURN QUERY SELECT t.sealed, t.expires_at, v_chat FROM public.platform_lead_docs_tokens t
      WHERE t.lead_id = p_lead AND t.source = 'admin' LIMIT 1;
  END
  $$;--> statement-breakpoint
-- Ссылка отправлена: запись истории «Запрошены документы: …». Ответ — новая версия заявки.
CREATE FUNCTION app.admin_lead_docs_asked(p_lead uuid, p_way text, p_now timestamptz)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v integer;
  BEGIN
    IF NOT app.is_platform_admin() OR p_way NOT IN ('whatsapp', 'telegram') THEN
      RETURN NULL;
    END IF;
    UPDATE public.platform_leads l
      SET version = l.version + 1, updated_at = p_now, updated_by = app.current_user_id()
      WHERE l.id = p_lead
      RETURNING l.version INTO v;
    IF v IS NOT NULL THEN
      INSERT INTO public.platform_lead_events (lead_id, at, actor_user_id, kind, text)
        VALUES (p_lead, p_now, app.current_user_id(), 'docs_ask', p_way);
    END IF;
    RETURN v;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_calendar_year_save(integer, jsonb, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_calendar_year_delete(integer, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.lead_docs_key(uuid, text, text, timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.lead_docs_open(text, timestamptz) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.lead_docs_attach(text, uuid, text, text, integer, integer, timestamptz, text, text, text, text, text, text, uuid, text[], integer, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_lead_docs_link(uuid, text, text, timestamptz, integer, boolean) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_lead_docs_asked(uuid, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_calendar_year_save(integer, jsonb, integer) TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_calendar_year_delete(integer, integer) TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.lead_docs_key(uuid, text, text, timestamptz, integer) TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.lead_docs_open(text, timestamptz) TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.lead_docs_attach(text, uuid, text, text, integer, integer, timestamptz, text, text, text, text, text, text, uuid, text[], integer, integer) TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_lead_docs_link(uuid, text, text, timestamptz, integer, boolean) TO buhuchet_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_lead_docs_asked(uuid, text, timestamptz) TO buhuchet_app;
