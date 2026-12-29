-- Проверка 29.12.2026 (исправить поручил заказчик 29.12.2026; прототип v227 `siteApTake`): повтор с того же телефона
-- за сутки дописывается только в незакрытое обращение. Прежнее закрыто — новое обращение, с уведомлением.
-- Меняется только тело `app.site_appeal_add` (0208), подпись и права прежние; данные не меняются.
-- Откат — новой миграцией: прежнее тело из 0208.
CREATE OR REPLACE FUNCTION app.site_appeal_add(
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
    -- Закрытое не трогаем: туда новый вопрос лёг бы незаметно, без уведомления (0221).
    SELECT a.id INTO v_id FROM public.site_appeals a
      WHERE a.org_id = v_org AND a.phone = p_phone AND a.kind <> 'cp' AND a.status <> 'done'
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
  $$;
