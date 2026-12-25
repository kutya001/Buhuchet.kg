-- Доработки 25.12.2026: подключение ИИ (прототип v221), этап 0 — таблицы и функции всего пакета одной
-- миграцией (п. О-54): вход Claude по OAuth (`ai_clients`, `ai_codes`, `ai_tokens`), подключения
-- (`ai_connections`), журнал обращений (`ai_log`), предложения (`ai_proposals`, `ai_proposal_lines`), настройки
-- платформы (`ai_platform`); у организации — выключатель, доступы и режим, у сотрудника — его режим; пометка
-- «через ИИ» (`via = 'ai'`) в истории и новые виды сообщений Telegram.
-- Прежние данные не меняются: у новых столбцов значения по умолчанию (без перезаписи таблиц), проверки
-- только расширены — старые строки их проходят. В `ai_platform` добавляется одна строка.
-- Блокировки: audit_log, status_history, telegram_outbox, contractor_telegram_messages, platform_lead_events, task_comments,
-- employees, org_settings — ACCESS EXCLUSIVE на время пачки (проверки читают таблицу целиком: десятки тысяч
-- строк, доли секунды); users и organizations — SHARE ROW EXCLUSIVE (внешние ключи и триггер); ожидание
-- блокировки ограничено 10 с, как в 0206.
-- Откат сайта: прежняя версия с этой базой работает; запросов ИИ она не принимает. Откат базы — новой
-- миграцией: DROP TRIGGER users_ai_close, employees_ai_close; DROP FUNCTION app.ai_*; DROP INDEX, проверка и
-- столбец contractor_telegram_messages.ai_line_id (сообщения вида 'text' сначала удалить); DROP TABLE ai_*; DROP
-- COLUMN ai_*, task_comments.via; прежние проверки via и kind — после `UPDATE … SET via = NULL WHERE via = 'ai'` владельцем базы; строки telegram_outbox
-- вида 'ai_admin' сначала удалить, app.platform_notice вернуть из 0170, app.telegram_not_me — из 0135.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "ai_clients" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"redirect_uris" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "ai_clients_check" CHECK ("ai_clients"."kind" in ('dcr', 'cimd') and char_length("ai_clients"."id") between 8 and 300 and char_length("ai_clients"."name") between 1 and 80 and cardinality("ai_clients"."redirect_uris") between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "ai_clients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_codes" (
	"hash" text PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"client_name" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"host" text NOT NULL,
	"challenge" text NOT NULL,
	"resource" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"connection_id" uuid
);
--> statement-breakpoint
ALTER TABLE "ai_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"host" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_reason" text,
	"closed_by" uuid,
	CONSTRAINT "ai_connections_check" CHECK (("ai_connections"."closed_at" is null) = ("ai_connections"."closed_reason" is null) and ("ai_connections"."closed_reason" is null or "ai_connections"."closed_reason" in ('self', 'owner', 'admin', 'idle', 'password', 'blocked', 'not_me', 'reuse')) and char_length("ai_connections"."name") between 1 and 100 and char_length("ai_connections"."host") between 1 and 255)
);
--> statement-breakpoint
ALTER TABLE "ai_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ai_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" uuid DEFAULT app.current_org_id(),
	"user_id" uuid DEFAULT app.current_user_id() NOT NULL,
	"user_name" text NOT NULL,
	"connection_id" uuid,
	"ai_name" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"section" text DEFAULT '' NOT NULL,
	"tool" text DEFAULT '' NOT NULL,
	"title" text NOT NULL,
	"args" text DEFAULT '' NOT NULL,
	"result" text NOT NULL,
	"rows" integer,
	"answer" jsonb,
	"open" jsonb,
	"ms" integer,
	CONSTRAINT "ai_log_result_check" CHECK ("ai_log"."result" in ('answer', 'refused', 'error', 'proposal', 'accepted', 'rejected', 'direct', 'sent', 'connected', 'disconnected')),
	CONSTRAINT "ai_log_size_check" CHECK ("ai_log"."section" ~ '^[a-z_]{0,20}$' and "ai_log"."tool" ~ '^[a-z0-9_]{0,64}$' and char_length("ai_log"."title") between 1 and 200 and char_length("ai_log"."args") <= 2000 and char_length("ai_log"."user_name") <= 200 and char_length("ai_log"."ai_name") <= 100)
);
--> statement-breakpoint
ALTER TABLE "ai_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_platform" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"access" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fast" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ai_platform_one_check" CHECK ("ai_platform"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "ai_platform" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_proposal_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id(),
	"user_id" uuid DEFAULT app.current_user_id() NOT NULL,
	"ord" smallint NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text,
	"title" text NOT NULL,
	"before" jsonb,
	"after" jsonb NOT NULL,
	"base_version" integer,
	"state" text DEFAULT 'wait' NOT NULL,
	"note" text,
	"result_id" text,
	"decided_at" timestamp with time zone,
	CONSTRAINT "ai_proposal_lines_check" CHECK ("ai_proposal_lines"."entity" ~ '^[a-z_]{2,40}$' and "ai_proposal_lines"."state" in ('wait', 'text', 'accepted', 'rejected', 'changed', 'failed', 'sent', 'copied') and "ai_proposal_lines"."ord" between 1 and 200 and char_length("ai_proposal_lines"."title") between 1 and 300 and char_length(coalesce("ai_proposal_lines"."note", '')) <= 500)
);
--> statement-breakpoint
ALTER TABLE "ai_proposal_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT app.current_org_id(),
	"user_id" uuid DEFAULT app.current_user_id() NOT NULL,
	"connection_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"state" text DEFAULT 'wait' NOT NULL,
	"direct" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ai_proposals_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "ai_proposals_check" CHECK ("ai_proposals"."kind" ~ '^[a-z_]{2,20}$' and "ai_proposals"."state" in ('wait', 'text', 'done', 'rejected') and char_length("ai_proposals"."title") between 1 and 200 and char_length("ai_proposals"."note") <= 1000)
);
--> statement-breakpoint
ALTER TABLE "ai_proposals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_tokens" (
	"hash" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"resource" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "ai_tokens_kind_check" CHECK ("ai_tokens"."kind" in ('access', 'refresh'))
);
--> statement-breakpoint
ALTER TABLE "ai_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "platform_lead_events" DROP CONSTRAINT "platform_lead_events_via_check";--> statement-breakpoint
ALTER TABLE "contractor_telegram_messages" DROP CONSTRAINT "contractor_telegram_messages_kind_check";--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_via_check";--> statement-breakpoint
ALTER TABLE "telegram_outbox" DROP CONSTRAINT "telegram_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "status_history" DROP CONSTRAINT "status_history_via_check";--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "ai_fast" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "contractor_telegram_messages" ADD COLUMN "ai_line_id" uuid;--> statement-breakpoint
ALTER TABLE "task_comments" ADD COLUMN "via" text DEFAULT nullif(current_setting('app.via', true), '');--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "ai_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "ai_access" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "ai_fast" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_codes" ADD CONSTRAINT "ai_codes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_codes" ADD CONSTRAINT "ai_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_codes" ADD CONSTRAINT "ai_codes_connection_id_ai_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."ai_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_log" ADD CONSTRAINT "ai_log_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_log" ADD CONSTRAINT "ai_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_log" ADD CONSTRAINT "ai_log_connection_id_ai_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."ai_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_platform" ADD CONSTRAINT "ai_platform_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposal_lines" ADD CONSTRAINT "ai_proposal_lines_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposal_lines" ADD CONSTRAINT "ai_proposal_lines_proposal_fk" FOREIGN KEY ("proposal_id","user_id") REFERENCES "public"."ai_proposals"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_connection_id_ai_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."ai_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tokens" ADD CONSTRAINT "ai_tokens_connection_id_ai_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."ai_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_clients_unused_idx" ON "ai_clients" USING btree ("created_at") WHERE "ai_clients"."used_at" is null;--> statement-breakpoint
CREATE INDEX "ai_codes_expires_idx" ON "ai_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "ai_codes_user_idx" ON "ai_codes" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ai_codes_connection_idx" ON "ai_codes" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "ai_connections_org_idx" ON "ai_connections" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_connections_live_user_idx" ON "ai_connections" USING btree ("user_id") WHERE "ai_connections"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "ai_log_org_idx" ON "ai_log" USING btree ("org_id","at");--> statement-breakpoint
CREATE INDEX "ai_log_org_user_idx" ON "ai_log" USING btree ("org_id","user_id","at");--> statement-breakpoint
CREATE INDEX "ai_log_at_idx" ON "ai_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "ai_log_connection_idx" ON "ai_log" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_proposal_lines_ord_key" ON "ai_proposal_lines" USING btree ("proposal_id","ord");--> statement-breakpoint
CREATE INDEX "ai_proposal_lines_org_idx" ON "ai_proposal_lines" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "ai_proposals_user_idx" ON "ai_proposals" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_proposals_org_idx" ON "ai_proposals" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "ai_proposals_connection_idx" ON "ai_proposals" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "ai_tokens_connection_idx" ON "ai_tokens" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "ai_tokens_expires_idx" ON "ai_tokens" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "contractor_telegram_messages" ADD CONSTRAINT "contractor_telegram_messages_ai_line_id_ai_proposal_lines_id_fk" FOREIGN KEY ("ai_line_id") REFERENCES "public"."ai_proposal_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_telegram_messages_ai_key" ON "contractor_telegram_messages" USING btree ("ai_line_id","link_id") WHERE "contractor_telegram_messages"."ai_line_id" is not null;--> statement-breakpoint
ALTER TABLE "platform_lead_events" ADD CONSTRAINT "platform_lead_events_via_check" CHECK ("platform_lead_events"."via" is null or "platform_lead_events"."via" in ('telegram', 'ai'));--> statement-breakpoint
ALTER TABLE "contractor_telegram_messages" ADD CONSTRAINT "contractor_telegram_messages_text_check" CHECK (("contractor_telegram_messages"."kind" = 'text') = ("contractor_telegram_messages"."ai_line_id" is not null));--> statement-breakpoint
ALTER TABLE "contractor_telegram_messages" ADD CONSTRAINT "contractor_telegram_messages_kind_check" CHECK ("contractor_telegram_messages"."kind" in ('pay', 'ask', 'debt', 'fee', 'receipt', 'file', 'text'));--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_via_check" CHECK ("task_comments"."via" is null or "task_comments"."via" in ('telegram', 'ai'));--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_via_check" CHECK ("audit_log"."via" is null or "audit_log"."via" in ('telegram', 'ai'));--> statement-breakpoint
ALTER TABLE "telegram_outbox" ADD CONSTRAINT "telegram_outbox_kind_check" CHECK ("telegram_outbox"."kind" in ('reminders', 'task_new', 'task_on_confirm', 'task_confirmed', 'task_rework', 'task_cancelled', 'report_fix', 'code', 'linked', 'relinked', 'unlinked', 'pass_changed', 'pass_reset', 'broadcast', 'lead', 'login_locked', 'alert', 'relink_code', 'page_closed', 'bot_test', 'cp_tg_request', 'task_started', 'task_done', 'bot_ask', 'nudge', 'not_me', 'bot_cmd', 'group', 'cp_file', 'setup_link', 'sub', 'sub_check', 'storage_check', 'dm_token', 'dm_link', 'task_series_end', 'task_series_stop', 'request', 'request_new', 'request_reply', 'site', 'site_complaint', 'site_appeal', 'site_appeal_rep', 'cp_msg', 'ai_admin'));--> statement-breakpoint
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_via_check" CHECK ("status_history"."via" is null or "status_history"."via" in ('telegram', 'ai'));--> statement-breakpoint
CREATE POLICY "ai_codes_isolation" ON "ai_codes" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("ai_codes"."org_id" = app.current_org_id()) WITH CHECK ("ai_codes"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "ai_connections_isolation" ON "ai_connections" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("ai_connections"."org_id" = app.current_org_id()) WITH CHECK ("ai_connections"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "ai_connections_admin" ON "ai_connections" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
CREATE POLICY "ai_log_isolation" ON "ai_log" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("ai_log"."org_id" = app.current_org_id()) WITH CHECK ("ai_log"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "ai_log_admin" ON "ai_log" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING (app.current_org_id() is null and app.is_platform_admin()) WITH CHECK (app.current_org_id() is null and app.is_platform_admin() and "ai_log"."org_id" is null);--> statement-breakpoint
CREATE POLICY "ai_log_insert_guard" ON "ai_log" AS RESTRICTIVE FOR INSERT TO "buhuchet_app" WITH CHECK ("ai_log"."user_id" = app.current_user_id() and "ai_log"."at" = now());--> statement-breakpoint
CREATE POLICY "ai_platform_read" ON "ai_platform" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING (true);--> statement-breakpoint
CREATE POLICY "ai_platform_admin" ON "ai_platform" AS PERMISSIVE FOR UPDATE TO "buhuchet_app" USING (app.current_org_id() is null and app.is_platform_admin()) WITH CHECK (app.current_org_id() is null and app.is_platform_admin());--> statement-breakpoint
CREATE POLICY "ai_proposal_lines_isolation" ON "ai_proposal_lines" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("ai_proposal_lines"."org_id" = app.current_org_id()) WITH CHECK ("ai_proposal_lines"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "ai_proposal_lines_admin" ON "ai_proposal_lines" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING (app.current_org_id() is null and app.is_platform_admin() and "ai_proposal_lines"."org_id" is null) WITH CHECK (app.current_org_id() is null and app.is_platform_admin() and "ai_proposal_lines"."org_id" is null);--> statement-breakpoint
CREATE POLICY "ai_proposal_lines_own" ON "ai_proposal_lines" AS RESTRICTIVE FOR ALL TO "buhuchet_app" USING ("ai_proposal_lines"."user_id" = app.current_user_id()) WITH CHECK ("ai_proposal_lines"."user_id" = app.current_user_id());--> statement-breakpoint
CREATE POLICY "ai_proposals_isolation" ON "ai_proposals" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING ("ai_proposals"."org_id" = app.current_org_id()) WITH CHECK ("ai_proposals"."org_id" = app.current_org_id());--> statement-breakpoint
CREATE POLICY "ai_proposals_admin" ON "ai_proposals" AS PERMISSIVE FOR ALL TO "buhuchet_app" USING (app.current_org_id() is null and app.is_platform_admin() and "ai_proposals"."org_id" is null) WITH CHECK (app.current_org_id() is null and app.is_platform_admin() and "ai_proposals"."org_id" is null);--> statement-breakpoint
CREATE POLICY "ai_proposals_own" ON "ai_proposals" AS RESTRICTIVE FOR ALL TO "buhuchet_app" USING ("ai_proposals"."user_id" = app.current_user_id()) WITH CHECK ("ai_proposals"."user_id" = app.current_user_id());--> statement-breakpoint
-- ── Права роли приложения ──
-- Клиенты, коды и токены — только через функции ниже: ни одной строки роль приложения не видит.
REVOKE ALL ON TABLE public.ai_clients, public.ai_codes, public.ai_tokens FROM buhuchet_app;--> statement-breakpoint
-- Подключения читаются, создают и закрывают их функции; журнал — только чтение и добавление.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.ai_connections FROM buhuchet_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE public.ai_log FROM buhuchet_app;--> statement-breakpoint
-- Предложение не удаляют и не подменяют: меняется только решение.
REVOKE UPDATE, DELETE ON TABLE public.ai_proposals, public.ai_proposal_lines FROM buhuchet_app;--> statement-breakpoint
GRANT UPDATE (state, decided_at, version) ON TABLE public.ai_proposals TO buhuchet_app;--> statement-breakpoint
GRANT UPDATE ("after", state, note, result_id, decided_at) ON TABLE public.ai_proposal_lines TO buhuchet_app;--> statement-breakpoint
REVOKE INSERT, DELETE ON TABLE public.ai_platform FROM buhuchet_app;--> statement-breakpoint
INSERT INTO public.ai_platform (id) VALUES (1);--> statement-breakpoint
-- «Витрина данных»: новые столбцы прежних таблиц; таблицы ИИ обеим ролям закрыты (DM_CLOSED_TABLES).
GRANT SELECT (ai_enabled, ai_access, ai_fast) ON TABLE public.org_settings TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (ai_fast) ON TABLE public.employees TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (via) ON TABLE public.task_comments TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
GRANT SELECT (ai_line_id) ON TABLE public.contractor_telegram_messages TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
-- ── Приложения (OAuth-клиенты) ──
-- Регистрация открытая (так подключается Claude), поэтому пределы частоты — в API, а неиспользованные
-- убирает очистка. Зарегистрированное не меняется: адреса возврата у чужого клиента не подменить.
CREATE FUNCTION app.ai_client_save(p_id text, p_kind text, p_name text, p_redirects text[])
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    INSERT INTO public.ai_clients (id, kind, name, redirect_uris)
      VALUES (p_id, p_kind, p_name, p_redirects)
    ON CONFLICT (id) DO NOTHING
  $$;--> statement-breakpoint
CREATE FUNCTION app.ai_client_get(p_id text)
  RETURNS TABLE (name text, redirect_uris text[])
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT c.name, c.redirect_uris FROM public.ai_clients c WHERE c.id = p_id
  $$;--> statement-breakpoint
-- ── Закрыть подключение (внутренняя) ──
-- Одно место на все причины: токены стираются, строка журнала и истории сотрудника — в той же транзакции.
-- Уже закрытое второй раз не закрывается. Прав проверить не может — зовут только функции и триггеры ниже.
CREATE FUNCTION app.ai_close(p_id uuid, p_reason text, p_by uuid)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    c public.ai_connections%ROWTYPE;
    v_emp uuid;
    v_name text;
    v_why text := CASE p_reason
      WHEN 'self' THEN 'Нажато «Отключить»'
      WHEN 'owner' THEN 'Отключил владелец организации'
      WHEN 'admin' THEN 'Отключил администратор платформы'
      WHEN 'idle' THEN 'Долго не было запросов'
      WHEN 'password' THEN 'Сменён пароль'
      WHEN 'blocked' THEN 'Учётная запись заблокирована'
      WHEN 'not_me' THEN 'Нажато «Это не я» в Telegram'
      ELSE 'Старый ключ входа предъявлен повторно' END;
  BEGIN
    UPDATE public.ai_connections x
      SET closed_at = now(), closed_reason = p_reason, closed_by = p_by
      WHERE x.id = p_id AND x.closed_at IS NULL
      RETURNING * INTO c;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    DELETE FROM public.ai_tokens t WHERE t.connection_id = c.id;
    SELECT e.id, e.short_name INTO v_emp, v_name FROM public.employees e
      WHERE e.user_id = c.user_id AND e.org_id = c.org_id;
    IF v_name IS NULL THEN
      SELECT u.login::text INTO v_name FROM public.users u WHERE u.id = c.user_id;
    END IF;
    INSERT INTO public.ai_log (org_id, user_id, user_name, connection_id, ai_name, title, args, result, answer)
      VALUES (c.org_id, c.user_id, v_name, c.id, c.name, 'Отключение ИИ', v_why, 'disconnected',
        jsonb_build_object('t', 'Подключение больше не отвечает'));
    IF v_emp IS NOT NULL THEN
      INSERT INTO public.audit_log (org_id, entity, entity_id, action, reason, actor_user_id)
        VALUES (c.org_id, 'employee', v_emp::text, 'ai_off', c.name || ' (' || v_why || ')', p_by);
    END IF;
    RETURN true;
  END
  $$;--> statement-breakpoint
-- ── Код входа: «Разрешить» нажал вошедший человек ──
-- Кому — только из контекста транзакции: сотрудник своей действующей организации или администратор
-- платформы без организации. Больше p_max действующих подключений не выдаётся.
CREATE FUNCTION app.ai_code_issue(
    p_hash text, p_client text, p_name text, p_redirect text, p_host text, p_challenge text,
    p_resource text, p_minutes integer, p_max integer, p_session text)
  RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid := app.current_user_id();
    v_org uuid := app.current_org_id();
    v_ok boolean;
  BEGIN
    -- Первым — человек, как в обмене кода: смена пароля подождёт и погасит уже выданный код.
    -- Дождались смены пароля или «Это не я» — сеанса, от имени которого просят, уже нет: кода не будет.
    PERFORM 1 FROM public.users u WHERE u.id = v_user FOR SHARE;
    IF NOT EXISTS (SELECT 1 FROM public.sessions s
        WHERE s.token_hash = p_session AND s.user_id = v_user) THEN
      RETURN 'forbidden';
    END IF;
    IF v_org IS NULL THEN
      v_ok := app.is_platform_admin();
    ELSE
      SELECT true INTO v_ok FROM public.employees e
        JOIN public.users u ON u.id = e.user_id
        JOIN public.organizations o ON o.id = e.org_id
        WHERE e.user_id = v_user AND e.org_id = v_org AND e.active AND NOT u.blocked
          AND o.status = 'active';
    END IF;
    IF v_ok IS NOT TRUE THEN
      RETURN 'forbidden';
    END IF;
    IF (SELECT count(*) FROM public.ai_connections c
        WHERE c.user_id = v_user AND c.closed_at IS NULL) >= p_max THEN
      RETURN 'too_many';
    END IF;
    UPDATE public.ai_clients c SET used_at = now() WHERE c.id = p_client;
    IF NOT FOUND THEN
      RETURN 'forbidden';
    END IF;
    DELETE FROM public.ai_codes k WHERE k.user_id = v_user AND k.used_at IS NULL;
    INSERT INTO public.ai_codes (hash, org_id, user_id, client_id, client_name, redirect_uri, host,
        challenge, resource, created_at, expires_at)
      VALUES (p_hash, v_org, v_user, p_client, p_name, p_redirect, p_host, p_challenge, p_resource,
        now(), now() + make_interval(mins => p_minutes));
    RETURN 'ok';
  END
  $$;--> statement-breakpoint
-- ── Обмен кода на токены ──
-- Код действует один раз; предъявили второй раз — закрывается подключение, которое по нему создано (RFC
-- 6749, 4.1.2). Не совпало приложение, адрес возврата, PKCE или адрес сервера — код сгорает.
CREATE FUNCTION app.ai_code_exchange(
    p_hash text, p_client text, p_redirect text, p_challenge text, p_resource text,
    p_access text, p_refresh text, p_access_minutes integer, p_idle_days integer)
  RETURNS TABLE (connection_id uuid, org_id uuid, name text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    k public.ai_codes%ROWTYPE;
    v_id uuid;
    v_emp uuid;
    v_name text;
  BEGIN
    -- Сначала человек, потом код — тот же порядок, что у смены пароля (`users_ai_close`): она подождёт и
    -- закроет уже созданное подключение, взаимного ожидания нет.
    PERFORM 1 FROM public.users u
      WHERE u.id = (SELECT x.user_id FROM public.ai_codes x WHERE x.hash = p_hash) FOR SHARE;
    SELECT * INTO k FROM public.ai_codes x WHERE x.hash = p_hash FOR UPDATE;
    IF NOT FOUND THEN
      RETURN;
    END IF;
    IF k.used_at IS NOT NULL THEN
      IF k.connection_id IS NOT NULL THEN
        PERFORM app.ai_close(k.connection_id, 'reuse', NULL);
      END IF;
      RETURN;
    END IF;
    UPDATE public.ai_codes x SET used_at = now() WHERE x.hash = p_hash;
    IF k.expires_at <= now() OR k.client_id <> p_client OR k.redirect_uri <> p_redirect
      OR k.challenge <> p_challenge OR (p_resource IS NOT NULL AND k.resource <> p_resource) THEN
      RETURN;
    END IF;
    -- Между «Разрешить» и обменом человека могли заблокировать.
    IF k.org_id IS NULL THEN
      SELECT u.login::text INTO v_name FROM public.users u
        WHERE u.id = k.user_id AND u.is_platform_admin AND NOT u.blocked;
    ELSE
      SELECT e.id, e.short_name INTO v_emp, v_name FROM public.employees e
        JOIN public.users u ON u.id = e.user_id
        JOIN public.organizations o ON o.id = e.org_id
        WHERE e.user_id = k.user_id AND e.org_id = k.org_id AND e.active AND NOT u.blocked
          AND o.status = 'active';
    END IF;
    IF v_name IS NULL THEN
      RETURN;
    END IF;
    INSERT INTO public.ai_connections AS c (org_id, user_id, client_id, name, host, created_at, last_at)
      VALUES (k.org_id, k.user_id, k.client_id, k.client_name, k.host, now(), now())
      RETURNING c.id INTO v_id;
    UPDATE public.ai_codes x SET connection_id = v_id WHERE x.hash = p_hash;
    INSERT INTO public.ai_tokens (hash, kind, connection_id, resource, created_at, expires_at)
      VALUES (p_access, 'access', v_id, k.resource, now(), now() + make_interval(mins => p_access_minutes)),
             (p_refresh, 'refresh', v_id, k.resource, now(), now() + make_interval(days => p_idle_days));
    INSERT INTO public.ai_log (org_id, user_id, user_name, connection_id, ai_name, title, args, result, answer)
      VALUES (k.org_id, k.user_id, v_name, v_id, k.client_name, 'Подключение ИИ', 'Нажато «Разрешить»',
        'connected', jsonb_build_object('t', CASE WHEN k.org_id IS NULL
          THEN 'Доступ выдан: набор функций администратора платформы'
          ELSE 'Доступ выдан: по правам сотрудника' END));
    IF v_emp IS NOT NULL THEN
      INSERT INTO public.audit_log (org_id, entity, entity_id, action, reason, actor_user_id)
        VALUES (k.org_id, 'employee', v_emp::text, 'ai_on', k.client_name, k.user_id);
    END IF;
    RETURN QUERY SELECT v_id, k.org_id, k.client_name;
  END
  $$;--> statement-breakpoint
-- ── Продление ──
-- Токен продления меняется каждый раз. Прежний ещё p_grace секунд принимается (ответ мог не дойти), позже —
-- это чужой ключ: подключение закрывается.
CREATE FUNCTION app.ai_token_refresh(
    p_hash text, p_client text, p_resource text, p_access text, p_refresh text,
    p_access_minutes integer, p_idle_days integer, p_grace integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    t public.ai_tokens%ROWTYPE;
  BEGIN
    -- Сначала подключение, потом токен — тот же порядок, что у `ai_close`: без взаимного ожидания.
    PERFORM 1 FROM public.ai_connections c
      WHERE c.id = (SELECT x.connection_id FROM public.ai_tokens x
          WHERE x.hash = p_hash AND x.kind = 'refresh')
        AND c.client_id = p_client AND c.closed_at IS NULL
      FOR UPDATE;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    SELECT * INTO t FROM public.ai_tokens x WHERE x.hash = p_hash FOR UPDATE;
    IF NOT FOUND OR t.expires_at <= now() OR (p_resource IS NOT NULL AND t.resource <> p_resource) THEN
      RETURN false;
    END IF;
    IF t.used_at IS NOT NULL AND t.used_at < now() - make_interval(secs => p_grace) THEN
      PERFORM app.ai_close(t.connection_id, 'reuse', NULL);
      RETURN false;
    END IF;
    UPDATE public.ai_tokens x SET used_at = coalesce(x.used_at, now()) WHERE x.hash = p_hash;
    INSERT INTO public.ai_tokens (hash, kind, connection_id, resource, created_at, expires_at)
      VALUES (p_access, 'access', t.connection_id, t.resource, now(), now() + make_interval(mins => p_access_minutes)),
             (p_refresh, 'refresh', t.connection_id, t.resource, now(), now() + make_interval(days => p_idle_days));
    RETURN true;
  END
  $$;--> statement-breakpoint
-- ── Кто спрашивает: одно обращение на каждый запрос ИИ ──
-- Как app.request_access: сотрудник, роль, права, области и «закрыт по подписке» — только организации
-- подключения; ещё — выключатели владельца и платформы. Пусто — токен не действует: нет такого, истёк,
-- выдан другому адресу, подключение закрыто или молчало дольше предела, человек или организация закрыты.
CREATE FUNCTION app.ai_access(
    p_hash text, p_resource text, p_today date, p_idle_days integer, p_idle_days_admin integer)
  RETURNS TABLE (
    connection_id uuid, connection_name text, user_id uuid, org_id uuid, login text,
    is_platform_admin boolean, employee_id uuid, org_name text, full_name text, short_name text,
    phone text, role_id uuid, role_name text, is_owner boolean, permissions text[], scopes jsonb,
    sub_closed boolean, ai_enabled boolean, ai_access jsonb, ai_fast boolean, features jsonb,
    platform_on boolean, platform_access jsonb, platform_fast boolean
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    c public.ai_connections%ROWTYPE;
  BEGIN
    SELECT x.* INTO c FROM public.ai_tokens t JOIN public.ai_connections x ON x.id = t.connection_id
      WHERE t.hash = p_hash AND t.kind = 'access' AND t.expires_at > now() AND t.resource = p_resource
        AND x.closed_at IS NULL;
    IF NOT FOUND THEN
      RETURN;
    END IF;
    IF c.last_at < now() - make_interval(days =>
        CASE WHEN c.org_id IS NULL THEN p_idle_days_admin ELSE p_idle_days END) THEN
      PERFORM app.ai_close(c.id, 'idle', NULL);
      RETURN;
    END IF;
    -- «Последний запрос» — с точностью до минуты: строка подключения не переписывается каждым запросом.
    IF c.last_at < now() - interval '1 minute' THEN
      UPDATE public.ai_connections x SET last_at = now() WHERE x.id = c.id AND x.closed_at IS NULL;
    END IF;
    RETURN QUERY
    SELECT c.id, c.name, u.id, c.org_id, u.login::text, u.is_platform_admin, e.id, o.name,
           e.full_name, e.short_name, e.phone, r.id, r.name, r.is_owner,
           CASE WHEN r.id IS NULL THEN NULL ELSE ARRAY(
             SELECT rp.permission_id::text FROM public.role_permissions rp
             WHERE rp.role_id = r.id ORDER BY rp.permission_id) END,
           CASE WHEN r.id IS NULL THEN NULL ELSE (
             SELECT coalesce(jsonb_object_agg(rs.perm_group, rs.scope), '{}'::jsonb)
             FROM public.role_scopes rs WHERE rs.role_id = r.id) END,
           CASE WHEN o.id IS NULL OR o.is_demo THEN false
             ELSE NOT (coalesce(sub.paid_until >= p_today, false) OR EXISTS (
               SELECT 1 FROM public.subscription_payments w
               WHERE w.org_id = o.id AND w.status = 'pending' AND w.opens_access)) END,
           coalesce(s.ai_enabled, false), coalesce(s.ai_access, '{}'::jsonb),
           coalesce(s.ai_fast AND e.ai_fast, false), coalesce(s.features, '{}'::jsonb),
           p.enabled, p.access, p.fast
    FROM public.users u
    CROSS JOIN public.ai_platform p
    LEFT JOIN public.employees e ON e.user_id = u.id AND e.org_id = c.org_id
    LEFT JOIN public.roles r ON r.id = e.role_id AND r.org_id = c.org_id
    LEFT JOIN public.organizations o ON o.id = c.org_id
    LEFT JOIN public.org_settings s ON s.org_id = c.org_id
    LEFT JOIN public.org_subscriptions sub ON sub.org_id = c.org_id
    WHERE u.id = c.user_id AND NOT u.blocked AND NOT u.must_change_password
      AND CASE WHEN c.org_id IS NULL THEN u.is_platform_admin
        ELSE e.active AND o.status = 'active' AND r.id IS NOT NULL END;
  END
  $$;--> statement-breakpoint
-- ── «Отключить» ──
-- Своё подключение, любое в своей организации (владелец) или любое на платформе (администратор).
CREATE FUNCTION app.ai_connection_close(p_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid := app.current_user_id();
    v_org uuid := app.current_org_id();
    c public.ai_connections%ROWTYPE;
  BEGIN
    SELECT * INTO c FROM public.ai_connections x WHERE x.id = p_id AND x.closed_at IS NULL;
    IF NOT FOUND OR v_user IS NULL THEN
      RETURN false;
    END IF;
    IF v_org IS NULL THEN
      IF NOT app.is_platform_admin() THEN
        RETURN false;
      END IF;
      RETURN app.ai_close(c.id, CASE WHEN c.user_id = v_user THEN 'self' ELSE 'admin' END, v_user);
    END IF;
    IF c.org_id IS DISTINCT FROM v_org THEN
      RETURN false;
    END IF;
    IF c.user_id = v_user THEN
      RETURN app.ai_close(c.id, 'self', v_user);
    END IF;
    IF EXISTS (SELECT 1 FROM public.employees e JOIN public.roles r ON r.id = e.role_id AND r.org_id = e.org_id
        WHERE e.user_id = v_user AND e.org_id = v_org AND e.active AND r.is_owner) THEN
      RETURN app.ai_close(c.id, 'owner', v_user);
    END IF;
    RETURN false;
  END
  $$;--> statement-breakpoint
-- ── Смена пароля и блокировка закрывают подключения сразу, откуда бы их ни сделали ──
CREATE FUNCTION app.ai_user_changed()
  RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_reason text := CASE WHEN NEW.blocked AND NOT OLD.blocked THEN 'blocked'
      WHEN NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN 'password' END;
  BEGIN
    IF v_reason IS NOT NULL THEN
      UPDATE public.ai_codes k SET used_at = now() WHERE k.user_id = NEW.id AND k.used_at IS NULL;
      PERFORM app.ai_close(c.id, v_reason, app.current_user_id())
        FROM public.ai_connections c WHERE c.user_id = NEW.id AND c.closed_at IS NULL;
    END IF;
    RETURN NULL;
  END
  $$;--> statement-breakpoint
CREATE TRIGGER users_ai_close AFTER UPDATE OF password_hash, blocked ON public.users
  FOR EACH ROW EXECUTE FUNCTION app.ai_user_changed();--> statement-breakpoint
CREATE FUNCTION app.ai_employee_changed()
  RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF OLD.active AND NOT NEW.active THEN
      PERFORM app.ai_close(c.id, 'blocked', app.current_user_id())
        FROM public.ai_connections c
        WHERE c.user_id = NEW.user_id AND c.org_id = NEW.org_id AND c.closed_at IS NULL;
    END IF;
    RETURN NULL;
  END
  $$;--> statement-breakpoint
CREATE TRIGGER employees_ai_close AFTER UPDATE OF active ON public.employees
  FOR EACH ROW EXECUTE FUNCTION app.ai_employee_changed();--> statement-breakpoint
-- ── «Очистка журналов» ──
-- Обращения старше p_keep_days (не меньше года), сгоревшие коды и токены, неиспользованные приложения;
-- молчащие дольше предела подключения закрываются. Время — часы базы.
CREATE FUNCTION app.ai_cleanup(p_keep_days integer, p_idle_days integer, p_idle_days_admin integer)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_n integer;
  BEGIN
    PERFORM app.ai_close(c.id, 'idle', NULL) FROM public.ai_connections c
      WHERE c.closed_at IS NULL AND c.last_at < now() - make_interval(days =>
        CASE WHEN c.org_id IS NULL THEN p_idle_days_admin ELSE p_idle_days END);
    DELETE FROM public.ai_codes k WHERE k.expires_at < now() - interval '1 day';
    DELETE FROM public.ai_tokens t WHERE t.expires_at < now() - interval '1 day';
    DELETE FROM public.ai_clients c WHERE c.used_at IS NULL AND c.created_at < now() - interval '7 days';
    DELETE FROM public.ai_log l WHERE l.at < now() - make_interval(days => greatest(p_keep_days, 365));
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_close(uuid, text, uuid), app.ai_user_changed(), app.ai_employee_changed()
  FROM PUBLIC, buhuchet_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_client_save(text, text, text, text[]), app.ai_client_get(text),
  app.ai_code_issue(text, text, text, text, text, text, text, integer, integer, text),
  app.ai_code_exchange(text, text, text, text, text, text, text, integer, integer),
  app.ai_token_refresh(text, text, text, text, text, integer, integer, integer),
  app.ai_access(text, text, date, integer, integer), app.ai_connection_close(uuid),
  app.ai_cleanup(integer, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_client_save(text, text, text, text[]), app.ai_client_get(text),
  app.ai_code_issue(text, text, text, text, text, text, text, integer, integer, text),
  app.ai_code_exchange(text, text, text, text, text, text, text, integer, integer),
  app.ai_token_refresh(text, text, text, text, text, integer, integer, integer),
  app.ai_access(text, text, date, integer, integer), app.ai_connection_close(uuid),
  app.ai_cleanup(integer, integer, integer) TO buhuchet_app;--> statement-breakpoint
-- «Подключён ИИ администратора» (П12): тот же способ, что у проверки подписок и хранилища, — новый вид.
CREATE OR REPLACE FUNCTION app.platform_notice(p_kind text, p_text text, p_key text, p_now timestamptz)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_count integer;
  BEGIN
    IF p_kind IS NULL OR p_kind NOT IN ('sub_check', 'storage_check', 'ai_admin') THEN
      RAISE EXCEPTION 'platform_notice: неизвестный вид сообщения';
    END IF;
    IF nullif(btrim(coalesce(p_text, '')), '') IS NULL OR nullif(coalesce(p_key, ''), '') IS NULL THEN
      RAISE EXCEPTION 'platform_notice: пустой текст или ключ';
    END IF;
    INSERT INTO public.telegram_outbox
      (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key)
    SELECT NULL, u.id, l.chat_id, p_kind, left(p_text, 4000), 'pending', 0, p_now,
      p_kind || ':' || left(p_key, 200) || ':' || u.id::text
    FROM public.telegram_links l
    JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked
    ON CONFLICT ON CONSTRAINT telegram_outbox_dedupe_key DO NOTHING;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
  END
  $$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;--> statement-breakpoint
-- ── «Это не я» в Telegram (0135) завершает и подключения ИИ; остальное в функции прежнее ──
CREATE OR REPLACE FUNCTION app.telegram_not_me(
    p_chat bigint, p_staff_text text, p_owner_text text, p_now timestamptz, p_hours integer)
  RETURNS TABLE (
    status text,
    sessions integer,
    cut boolean,
    cut_username text,
    cut_first_name text,
    locked boolean,
    is_owner boolean,
    queued uuid[]
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid := app.current_user_id();
    v_org uuid;
    v_admin boolean;
    v_blocked boolean;
    v_locked boolean;
    v_reason text;
    v_temp boolean;
    v_org_name text;
    v_owner boolean := false;
    v_sessions integer;
    v_cut public.telegram_links%ROWTYPE;
    v_event uuid := gen_random_uuid();
    v_queued uuid[] := '{}';
  BEGIN
    SELECT u.org_id, u.is_platform_admin, u.blocked, u.login_locked_at IS NOT NULL,
           u.login_lock_reason, u.must_change_password
      INTO v_org, v_admin, v_blocked, v_locked, v_reason, v_temp
      FROM public.users u WHERE u.id = v_user FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.telegram_outbox m
        WHERE m.user_id = v_user AND m.chat_id = p_chat AND m.status = 'sent'
          AND m.kind IN ('pass_changed', 'relinked', 'unlinked')
          AND m.payload IS NOT NULL AND m.message_id IS NOT NULL
          AND m.sent_at > now() - make_interval(hours => p_hours)
    ) THEN
      RETURN;
    END IF;
    IF v_blocked THEN
      RETURN QUERY SELECT 'denied'::text, 0, false, NULL::text, NULL::text, false, false, v_queued;
      RETURN;
    END IF;
    IF v_temp OR EXISTS (
      SELECT 1 FROM public.telegram_link_guards g
        WHERE g.user_id = v_user AND g.free_until > now()
    ) THEN
      RETURN QUERY SELECT 'reset'::text, 0, false, NULL::text, NULL::text, false, false, v_queued;
      RETURN;
    END IF;
    IF v_locked AND v_reason = 'not_me' AND NOT v_admin THEN
      RETURN QUERY SELECT 'locked'::text, 0, false, NULL::text, NULL::text, false, false, v_queued;
      RETURN;
    END IF;

    PERFORM set_config('app.session_end', 'not_me', true);
    WITH ended AS (DELETE FROM public.sessions s WHERE s.user_id = v_user RETURNING 1)
      SELECT count(*)::integer INTO v_sessions FROM ended;
    PERFORM set_config('app.session_end', '', true);
    -- Подключения ИИ (0213) — как сеансы: и у сотрудника, и у администратора платформы.
    UPDATE public.ai_codes k SET used_at = now() WHERE k.user_id = v_user AND k.used_at IS NULL;
    PERFORM app.ai_close(c.id, 'not_me', v_user)
      FROM public.ai_connections c WHERE c.user_id = v_user AND c.closed_at IS NULL;

    DELETE FROM public.telegram_links l
      WHERE l.user_id = v_user AND l.chat_id <> p_chat RETURNING l.* INTO v_cut;
    IF NOT EXISTS (SELECT 1 FROM public.telegram_links l WHERE l.user_id = v_user) THEN
      -- Имя прежнего чата остаётся, только если «прежним» и был этот чат: имя чужого чата не переносится.
      INSERT INTO public.telegram_link_guards (user_id, org_id, chat_id)
        VALUES (v_user, v_org, p_chat)
        ON CONFLICT (user_id) DO UPDATE SET
          username = CASE WHEN telegram_link_guards.chat_id = EXCLUDED.chat_id
                          THEN telegram_link_guards.username END,
          first_name = CASE WHEN telegram_link_guards.chat_id = EXCLUDED.chat_id
                            THEN telegram_link_guards.first_name END,
          chat_id = EXCLUDED.chat_id, free_until = NULL, updated_at = now();
    ELSE
      UPDATE public.telegram_link_guards g SET free_until = NULL, updated_at = now()
        WHERE g.user_id = v_user AND g.free_until IS NOT NULL;
    END IF;
    -- «-infinity», а не now(): привязка, начатая раньше и дождавшаяся блокировки строки, код или ссылку
    -- действующими уже не сочтёт (как в 0103).
    UPDATE public.telegram_relink_codes c SET expires_at = '-infinity'
      WHERE c.user_id = v_user AND c.used_at IS NULL AND c.expires_at > now();
    UPDATE public.telegram_link_tokens t SET expires_at = '-infinity'
      WHERE t.user_id = v_user AND t.used_at IS NULL AND t.expires_at > now();
    PERFORM app.auth_reset_revoke(v_user);

    IF v_admin THEN
      RETURN QUERY SELECT 'done'::text, v_sessions, v_cut.user_id IS NOT NULL,
        v_cut.username, v_cut.first_name, false, false, v_queued;
      RETURN;
    END IF;

    UPDATE public.users
      SET login_locked_at = coalesce(login_locked_at, clock_timestamp()), login_lock_reason = 'not_me'
      WHERE id = v_user;
    SELECT o.name, coalesce(r.is_owner, false) INTO v_org_name, v_owner
      FROM public.organizations o
      LEFT JOIN public.employees e ON e.user_id = v_user AND e.org_id = o.id
      LEFT JOIN public.roles r ON r.id = e.role_id AND r.org_id = e.org_id
      WHERE o.id = v_org;
    IF v_owner AND p_owner_text IS NOT NULL THEN
      -- Администраторам платформы — без организации в начале: её название уже в тексте.
      WITH added AS (
        INSERT INTO public.telegram_outbox
          (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key)
        SELECT NULL, u.id, l.chat_id, 'not_me', p_owner_text, 'pending', 0, p_now,
          'not_me:' || v_event::text || ':' || u.id::text
        FROM public.telegram_links l
        JOIN public.users u ON u.id = l.user_id AND u.is_platform_admin AND NOT u.blocked
        RETURNING id)
      SELECT coalesce(array_agg(id), '{}') INTO v_queued FROM added;
    ELSIF NOT v_owner AND p_staff_text IS NOT NULL THEN
      -- Telegram привязан к нескольким логинам — в начале сообщения организация (как app.auth_lock_notify).
      WITH added AS (
        INSERT INTO public.telegram_outbox
          (org_id, user_id, chat_id, kind, text, status, tries, next_at, dedupe_key)
        SELECT v_org, u.id, l.chat_id, 'not_me',
          CASE WHEN EXISTS (SELECT 1 FROM public.telegram_links s
                           WHERE s.chat_id = l.chat_id AND s.user_id <> l.user_id)
               THEN v_org_name || chr(10) || p_staff_text ELSE p_staff_text END,
          'pending', 0, p_now,
          'not_me:' || v_event::text || ':' || u.id::text
        FROM public.employees e
        JOIN public.roles r ON r.id = e.role_id AND r.org_id = e.org_id AND r.is_owner
        JOIN public.users u ON u.id = e.user_id AND NOT u.blocked
        JOIN public.telegram_links l ON l.user_id = u.id
        WHERE e.org_id = v_org AND e.active AND u.id <> v_user
        RETURNING id)
      SELECT coalesce(array_agg(id), '{}') INTO v_queued FROM added;
    END IF;
    RETURN QUERY SELECT 'done'::text, v_sessions, v_cut.user_id IS NOT NULL,
      v_cut.username, v_cut.first_name, true, v_owner, v_queued;
  END
  $$;
