-- Смена владельца организации администратором платформы (доработки 25.12.2026, В1–В11; прототип
-- admin/owner-change.js). Сама смена — обычные правки в одной транзакции (роли, контрагенты, история); здесь
-- то, до чего роль приложения не дотягивается: закрыть доступы человека — подключения и коды ИИ, ждущие
-- предложения ИИ, коды восстановления пароля и ссылки «Задать пароль».
-- Откат — новой миграцией: DROP FUNCTION app.owner_access_close; app.session_log_sync вернуть из 0135,
-- app.ai_close — из 0213; прежние проверки — после замены строк с 'owner_changed' (closed_reason → 'admin',
-- telegram_outbox удалить).
-- Блокировки: проверки telegram_outbox и ai_connections — ACCESS EXCLUSIVE до конца пачки, таблицы читаются
-- целиком (как в 0213: десятки тысяч строк, доли секунды); таблиц и заполнений нет.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "telegram_outbox" DROP CONSTRAINT "telegram_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "ai_connections" DROP CONSTRAINT "ai_connections_check";--> statement-breakpoint
ALTER TABLE "telegram_outbox" ADD CONSTRAINT "telegram_outbox_kind_check" CHECK ("telegram_outbox"."kind" in ('reminders', 'task_new', 'task_on_confirm', 'task_confirmed', 'task_rework', 'task_cancelled', 'report_fix', 'code', 'linked', 'relinked', 'unlinked', 'pass_changed', 'pass_reset', 'broadcast', 'lead', 'login_locked', 'alert', 'relink_code', 'page_closed', 'bot_test', 'cp_tg_request', 'task_started', 'task_done', 'bot_ask', 'nudge', 'not_me', 'bot_cmd', 'group', 'cp_file', 'setup_link', 'sub', 'sub_check', 'storage_check', 'dm_token', 'dm_link', 'task_series_end', 'task_series_stop', 'request', 'request_new', 'request_reply', 'site', 'site_complaint', 'site_appeal', 'site_appeal_rep', 'cp_msg', 'ai_admin', 'owner_changed'));--> statement-breakpoint
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_check" CHECK (("ai_connections"."closed_at" is null) = ("ai_connections"."closed_reason" is null) and ("ai_connections"."closed_reason" is null or "ai_connections"."closed_reason" in ('self', 'owner', 'admin', 'idle', 'password', 'blocked', 'not_me', 'reuse', 'owner_changed')) and char_length("ai_connections"."name") between 1 and 100 and char_length("ai_connections"."host") between 1 and 255);--> statement-breakpoint
-- ── Журнал сеансов: причина «owner_changed» (остальное — как в 0135) ──
CREATE OR REPLACE FUNCTION app.session_log_sync() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_reason text;
  BEGIN
    IF TG_OP = 'INSERT' THEN
      INSERT INTO public.session_log (id, user_id, org_id, started_at, last_seen_at, expires_at, device)
        VALUES (NEW.id, NEW.user_id, NEW.org_id, NEW.created_at, NEW.last_seen_at, NEW.expires_at,
                nullif(left(current_setting('app.session_device', true), 80), ''))
        ON CONFLICT (id) DO NOTHING;
      RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
      UPDATE public.session_log
        SET last_seen_at = NEW.last_seen_at, expires_at = NEW.expires_at
        WHERE id = NEW.id AND ended_at IS NULL;
      RETURN NEW;
    END IF;
    v_reason := current_setting('app.session_end', true);
    UPDATE public.session_log
      SET ended_at = least(now(), OLD.expires_at),
          last_seen_at = OLD.last_seen_at,
          expires_at = OLD.expires_at,
          end_reason = CASE
            WHEN OLD.expires_at <= now() THEN 'expired'
            WHEN v_reason IN ('logout', 'admin', 'blocked', 'password', 'reset', 'not_me', 'owner_changed') THEN v_reason
            ELSE 'closed'
          END
      WHERE id = OLD.id AND ended_at IS NULL;
    RETURN OLD;
  END
  $$;--> statement-breakpoint
-- ── Журнал ИИ: «Сменился владелец организации» (остальное — как в 0213) ──
CREATE OR REPLACE FUNCTION app.ai_close(p_id uuid, p_reason text, p_by uuid)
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
      WHEN 'owner_changed' THEN 'Сменился владелец организации'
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
-- ── Доступы прежнего и нового владельца ──
-- Только администратор платформы и только для сотрудника организации из контекста. Сначала строка человека —
-- тот же порядок, что у обмена кода ИИ на ключ (`app.ai_code_exchange`): начатое подключение дождётся конца
-- смены и не откроется. Возвращает, сколько закрыто подключений и отменено ждущих предложений.
CREATE FUNCTION app.owner_access_close(p_user uuid)
  RETURNS TABLE (connections integer, proposals integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_org uuid := app.current_org_id();
    v_ids uuid[];
  BEGIN
    IF v_org IS NULL OR NOT app.is_platform_admin() OR NOT EXISTS (
        SELECT 1 FROM public.employees e WHERE e.user_id = p_user AND e.org_id = v_org) THEN
      RAISE EXCEPTION 'owner_access_close: только администратор платформы и сотрудник этой организации'
        USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.users u WHERE u.id = p_user FOR NO KEY UPDATE;
    UPDATE public.ai_codes k SET used_at = now() WHERE k.user_id = p_user AND k.used_at IS NULL;
    SELECT count(*)::integer INTO connections FROM (
      SELECT app.ai_close(c.id, 'owner_changed', app.current_user_id()) AS done
        FROM public.ai_connections c
        WHERE c.user_id = p_user AND c.org_id = v_org AND c.closed_at IS NULL) x WHERE x.done;
    -- Ждущие предложения и тексты клиентам без отправки: записанное раньше остаётся.
    SELECT coalesce(array_agg(l.id), '{}') INTO v_ids FROM (
      SELECT p.id FROM public.ai_proposals p
        WHERE p.user_id = p_user AND p.org_id = v_org AND p.state IN ('wait', 'text')
        ORDER BY p.id FOR UPDATE) l;
    SELECT count(*)::integer INTO proposals FROM public.ai_proposals p
      WHERE p.id = ANY (v_ids) AND p.expires_at > now();
    UPDATE public.ai_proposal_lines l
      SET state = 'rejected', decided_at = now(), note = 'Отменено: сменился владелец организации'
      WHERE l.proposal_id = ANY (v_ids) AND l.state IN ('wait', 'text');
    UPDATE public.ai_proposals p
      SET state = CASE WHEN EXISTS (SELECT 1 FROM public.ai_proposal_lines l
            WHERE l.proposal_id = p.id AND l.state IN ('accepted', 'sent', 'copied')) THEN 'done' ELSE 'rejected' END,
        decided_at = now(), version = p.version + 1
      WHERE p.id = ANY (v_ids);
    UPDATE public.password_reset_codes c SET used_at = now()
      WHERE c.user_id = p_user AND c.used_at IS NULL;
    UPDATE public.password_setup_tokens t SET expires_at = least(t.expires_at, t.created_at)
      WHERE t.user_id = p_user AND t.used_at IS NULL;
    RETURN NEXT;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.owner_access_close(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.owner_access_close(uuid) TO buhuchet_app;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
