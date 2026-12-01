-- Админка: «Акты и редакции» и ссылки на закон (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и
-- отчётов», блоки 2–3; прототип v181 admin/law-admin.js; план разработки 01.12.2026, этап 1, П6–П9;
-- docs/decisions.md п. О-80). Новых таблиц нет: проверки на `law_acts` и `law_links` (0183), функции записи
-- администратора платформы и удаление ссылок вместе с записью справочника. Роль приложения по-прежнему
-- только читает таблицы (REVOKE в 0183): пишет она только через функции ниже, и только администратору
-- платформы. Таблицы маленькие (18 актов, ~420 ссылок): проверки ставятся сразу, без NOT VALID.
-- Откат: новая миграция с DROP FUNCTION этих функций, DROP TRIGGER и DROP CONSTRAINT. Проверки текста — тот
-- же набор знаков, что `LAW_BAD_CHARS` домена: с ними подпись ссылки можно подделать (U+202E переворачивает
-- текст); номера редакций — целые: перевод ставит их в адрес.
ALTER TABLE "law_acts" ADD CONSTRAINT "law_acts_editions_int_check" CHECK (not jsonb_path_exists("law_acts"."editions", '$.* ? (@.type() != "number" || @ < 1 || @ != @.floor())'));--> statement-breakpoint
ALTER TABLE "law_acts" ADD CONSTRAINT "law_acts_text_check" CHECK (coalesce(name, '') !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and coalesce(short_name, '') !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and coalesce(edition_law, '') !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and coalesce(url, '') !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and coalesce(note, '') !~ '[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and length(name) <= 500 and length(short_name) <= 200 and length(edition_law) <= 300 and coalesce(length(url), 0) <= 500 and length(note) <= 2000);--> statement-breakpoint
ALTER TABLE "law_links" ADD CONSTRAINT "law_links_text_check" CHECK (coalesce(place, '') !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and coalesce(url, '') !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and coalesce(opens_at, '') !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and coalesce(record_code, '') !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]' and length(place) <= 200 and length(opens_at) <= 200 and coalesce(length(url), 0) <= 500);
--> statement-breakpoint
-- Пробелы вне ASCII в адресе: класс `[:space:]` проверки 0183 зависит от правила сравнения базы (при «C» —
-- только ASCII), а домен (`lawHttps`, `\s`) отвергает и их.
ALTER TABLE "law_acts" ADD CONSTRAINT "law_acts_url_space_check" CHECK (coalesce(url, '') !~ '[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]');--> statement-breakpoint
ALTER TABLE "law_links" ADD CONSTRAINT "law_links_url_space_check" CHECK (coalesce(url, '') !~ '[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]');
--> statement-breakpoint
-- Запись справочника, к которой относятся ссылки, есть: налоги — раздел `taxes` справочника платформы
-- (JSON), остальные — свои таблицы.
CREATE FUNCTION app.law_record_exists(p_dict text, p_code text)
  RETURNS boolean
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT CASE p_dict
      WHEN 'taxes' THEN EXISTS (
        SELECT 1 FROM public.platform_reference r
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(r.payload) = 'array' THEN r.payload ELSE '[]'::jsonb END) e
        WHERE r.key = 'taxes' AND e ->> 'code' = p_code)
      WHEN 'en_rates' THEN EXISTS (SELECT 1 FROM public.single_tax_rates t WHERE t.code = p_code)
      WHEN 'report_types' THEN EXISTS (SELECT 1 FROM public.report_types t WHERE t.code = p_code)
      WHEN 'regimes' THEN EXISTS (SELECT 1 FROM public.tax_regimes t WHERE t.code = p_code)
      WHEN 'benefits' THEN EXISTS (SELECT 1 FROM public.tax_benefits t WHERE t.code = p_code)
      ELSE false
    END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.law_record_exists(text, text) FROM PUBLIC, buhuchet_app;
--> statement-breakpoint

-- Акт: добавить (`p_version` пусто; ключ занят — ошибка 23505) или изменить по версии. Ключ не меняется.
-- Возвращает новую версию; не администратору, устаревшей версии или нет акта — NULL.
CREATE FUNCTION app.admin_law_act_save(p_key text, p_row jsonb, p_version integer)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    IF p_version IS NULL THEN
      INSERT INTO public.law_acts AS a (key, name, short_name, edition, edition_law, url, note, editions,
        sort_order, created_at, created_by, updated_by, updated_at, version)
      VALUES (p_key, p_row ->> 'name', p_row ->> 'shortName', (p_row ->> 'edition')::date,
        coalesce(p_row ->> 'editionLaw', ''), p_row ->> 'url', coalesce(p_row ->> 'note', ''),
        coalesce(p_row -> 'editions', '{}'::jsonb),
        (SELECT coalesce(max(x.sort_order), 0) + 1 FROM public.law_acts x),
        now(), app.current_user_id(), app.current_user_id(), now(), 1)
      RETURNING a.version INTO v;
      RETURN v;
    END IF;
    UPDATE public.law_acts a
       SET name = p_row ->> 'name',
           short_name = p_row ->> 'shortName',
           edition = (p_row ->> 'edition')::date,
           edition_law = coalesce(p_row ->> 'editionLaw', ''),
           url = p_row ->> 'url',
           note = coalesce(p_row ->> 'note', ''),
           editions = coalesce(p_row -> 'editions', a.editions),
           updated_by = app.current_user_id(),
           updated_at = now(),
           version = a.version + 1
     WHERE a.key = p_key AND a.version = p_version
    RETURNING a.version INTO v;
    RETURN v;
  END
  $$;
--> statement-breakpoint

-- Удалить акт по версии. Акт, на который есть ссылки, удалить не даёт внешний ключ (`restrict`, 23503).
CREATE FUNCTION app.admin_law_act_delete(p_key text, p_version integer)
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
    DELETE FROM public.law_acts a WHERE a.key = p_key AND a.version = p_version;
    GET DIAGNOSTICS deleted = ROW_COUNT;
    RETURN deleted > 0;
  END
  $$;
--> statement-breakpoint

-- Ссылки записей одного справочника по одной: правки и чтение — под одной блокировкой записи.
CREATE FUNCTION app.law_links_lock(p_dict text, p_code text)
  RETURNS void
  LANGUAGE sql VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT pg_advisory_xact_lock(hashtext('law_links'), hashtext(p_dict || '|' || p_code))
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.law_links_lock(text, text) FROM PUBLIC, buhuchet_app;
--> statement-breakpoint

-- Ссылки записи целиком (окно «Ссылки на закон»): `p_expect` — набор [{id, version}], который окно
-- загрузило; набор в базе другой (правка в другом окне, загрузка из Excel, выпуск с `db:seed --update`
-- сменил номера ссылок) — NULL: «запись изменена другим пользователем». Строки `p_rows` встают по порядку
-- с № 1: совпавшая по номеру меняется на месте (версия +1), лишние удаляются. Любая правка помечает все
-- ссылки записи автором: `db:seed --update` такую запись больше не трогает. Возвращает число ссылок.
CREATE FUNCTION app.admin_law_links_replace(p_dict text, p_code text, p_expect jsonb, p_rows jsonb)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    have jsonb;
    want jsonb;
    r jsonb;
    i integer := 0;
    n integer;
    changed integer := 0;
    k integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_typeof(p_expect) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'law links: rows must be an array' USING ERRCODE = 'check_violation';
    END IF;
    n := jsonb_array_length(p_rows);
    IF n > 99 THEN
      RAISE EXCEPTION 'law links: too many links' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.law_links_lock(p_dict, p_code);
    IF NOT app.law_record_exists(p_dict, p_code) THEN
      RETURN NULL;
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_array(l.id::text, l.version) ORDER BY l.id::text), '[]'::jsonb)
      INTO have FROM public.law_links l WHERE l.dict = p_dict AND l.record_code = p_code;
    SELECT coalesce(jsonb_agg(jsonb_build_array(e ->> 'id', (e ->> 'version')::integer)
        ORDER BY e ->> 'id'), '[]'::jsonb)
      INTO want FROM jsonb_array_elements(p_expect) e;
    IF have <> want THEN
      RETURN NULL;
    END IF;
    FOR r IN SELECT e FROM jsonb_array_elements(p_rows) e LOOP
      i := i + 1;
      UPDATE public.law_links l
         SET act_key = r ->> 'act', place = r ->> 'place', edition = (r ->> 'edition')::date,
             url = r ->> 'url', exact = (r ->> 'exact')::boolean, opens_at = coalesce(r ->> 'opensAt', ''),
             verify = coalesce((r ->> 'verify')::boolean, false),
             updated_by = app.current_user_id(), updated_at = now(), version = l.version + 1
       WHERE l.dict = p_dict AND l.record_code = p_code AND l.ord = i
         AND (l.act_key, l.place, l.edition, l.url, l.exact, l.opens_at, l.verify) IS DISTINCT FROM
             (r ->> 'act', r ->> 'place', (r ->> 'edition')::date, r ->> 'url', (r ->> 'exact')::boolean,
              coalesce(r ->> 'opensAt', ''), coalesce((r ->> 'verify')::boolean, false));
      GET DIAGNOSTICS k = ROW_COUNT;
      changed := changed + k;
      IF NOT EXISTS (SELECT 1 FROM public.law_links l
                      WHERE l.dict = p_dict AND l.record_code = p_code AND l.ord = i) THEN
        INSERT INTO public.law_links (dict, record_code, ord, act_key, place, edition, url, exact, opens_at,
          verify, created_at, created_by, updated_by, updated_at, version)
        VALUES (p_dict, p_code, i, r ->> 'act', r ->> 'place', (r ->> 'edition')::date, r ->> 'url',
          (r ->> 'exact')::boolean, coalesce(r ->> 'opensAt', ''), coalesce((r ->> 'verify')::boolean, false),
          now(), app.current_user_id(), app.current_user_id(), now(), 1);
        changed := changed + 1;
      END IF;
    END LOOP;
    DELETE FROM public.law_links l WHERE l.dict = p_dict AND l.record_code = p_code AND l.ord > n;
    GET DIAGNOSTICS k = ROW_COUNT;
    changed := changed + k;
    IF changed > 0 THEN
      UPDATE public.law_links l
         SET updated_by = app.current_user_id(), updated_at = now(), version = l.version + 1
       WHERE l.dict = p_dict AND l.record_code = p_code AND l.updated_by IS NULL;
    END IF;
    RETURN n;
  END
  $$;
--> statement-breakpoint

-- Одна ссылка по версии: перевод на новую редакцию акта и строка загрузки из Excel. Возвращает новую
-- версию; ссылку изменили или удалили — NULL.
CREATE FUNCTION app.admin_law_link_update(p_id uuid, p_version integer, p_row jsonb)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v integer;
    l public.law_links;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    SELECT * INTO l FROM public.law_links x WHERE x.id = p_id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    PERFORM app.law_links_lock(l.dict, l.record_code);
    UPDATE public.law_links x
       SET act_key = p_row ->> 'act', place = p_row ->> 'place', edition = (p_row ->> 'edition')::date,
           url = p_row ->> 'url', exact = (p_row ->> 'exact')::boolean,
           opens_at = coalesce(p_row ->> 'opensAt', ''), verify = coalesce((p_row ->> 'verify')::boolean, false),
           updated_by = app.current_user_id(), updated_at = now(), version = x.version + 1
     WHERE x.id = p_id AND x.version = p_version
    RETURNING x.version INTO v;
    RETURN v;
  END
  $$;
--> statement-breakpoint

-- Новая ссылка в конец записи (строка загрузки из Excel с новым номером). Возвращает её номер и версию:
-- {"id": …, "ord": …, "version": 1}; записи нет — NULL; номеров больше 99 — ошибка 23514.
CREATE FUNCTION app.admin_law_link_append(p_dict text, p_code text, p_row jsonb)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    out jsonb;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    PERFORM app.law_links_lock(p_dict, p_code);
    IF NOT app.law_record_exists(p_dict, p_code) THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.law_links AS x (dict, record_code, ord, act_key, place, edition, url, exact, opens_at,
      verify, created_at, created_by, updated_by, updated_at, version)
    VALUES (p_dict, p_code,
      (SELECT coalesce(max(l.ord), 0) + 1 FROM public.law_links l
        WHERE l.dict = p_dict AND l.record_code = p_code),
      p_row ->> 'act', p_row ->> 'place', (p_row ->> 'edition')::date, p_row ->> 'url',
      (p_row ->> 'exact')::boolean, coalesce(p_row ->> 'opensAt', ''),
      coalesce((p_row ->> 'verify')::boolean, false), now(), app.current_user_id(), app.current_user_id(),
      now(), 1)
    RETURNING jsonb_build_object('id', x.id, 'ord', x.ord, 'version', x.version) INTO out;
    RETURN out;
  END
  $$;
--> statement-breakpoint

-- Удалить одну ссылку по версии (откат загрузки, которая её добавила): ссылки после неё сдвигаются на
-- номер назад. Возвращает, удалена ли.
CREATE FUNCTION app.admin_law_link_delete(p_id uuid, p_version integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    l public.law_links;
    moved uuid;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    SELECT * INTO l FROM public.law_links x WHERE x.id = p_id;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    PERFORM app.law_links_lock(l.dict, l.record_code);
    DELETE FROM public.law_links x WHERE x.id = p_id AND x.version = p_version;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    -- Сдвиг по одной строке с меньшего номера: уникальный индекс (dict, record_code, ord) проверяется
    -- сразу у каждой строки, поэтому один UPDATE на все строки мог бы столкнуться с соседней.
    FOR moved IN SELECT y.id FROM public.law_links y
                  WHERE y.dict = l.dict AND y.record_code = l.record_code AND y.ord > l.ord
                  ORDER BY y.ord LOOP
      UPDATE public.law_links x SET ord = x.ord - 1 WHERE x.id = moved;
    END LOOP;
    RETURN true;
  END
  $$;
--> statement-breakpoint

-- Все ссылки записи — при удалении записи «Налогов» (раздел JSON без своей таблицы). Возвращает,
-- сколько удалено.
CREATE FUNCTION app.admin_law_links_drop(p_dict text, p_code text)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    deleted integer;
  BEGIN
    IF NOT app.is_platform_admin() THEN
      RETURN NULL;
    END IF;
    PERFORM app.law_links_lock(p_dict, p_code);
    DELETE FROM public.law_links l WHERE l.dict = p_dict AND l.record_code = p_code;
    GET DIAGNOSTICS deleted = ROW_COUNT;
    RETURN deleted;
  END
  $$;
--> statement-breakpoint

-- Запись справочника удалили (`app.admin_dict_delete`, удаление ставки ЕН, откат загрузки): её ссылки
-- уходят вместе с ней, как в прототипе (ссылки лежат внутри записи). Внешнего ключа на код записи нет,
-- поэтому — триггер; в «Используется» ссылки не считаются (docs/decisions.md п. О-80).
CREATE FUNCTION app.law_links_record_gone()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    DELETE FROM public.law_links l WHERE l.dict = TG_ARGV[0] AND l.record_code = OLD.code;
    RETURN NULL;
  END
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.law_links_record_gone() FROM PUBLIC, buhuchet_app;
--> statement-breakpoint
CREATE TRIGGER law_links_record_gone AFTER DELETE ON public.single_tax_rates
  FOR EACH ROW EXECUTE FUNCTION app.law_links_record_gone('en_rates');
--> statement-breakpoint
CREATE TRIGGER law_links_record_gone AFTER DELETE ON public.report_types
  FOR EACH ROW EXECUTE FUNCTION app.law_links_record_gone('report_types');
--> statement-breakpoint
CREATE TRIGGER law_links_record_gone AFTER DELETE ON public.tax_regimes
  FOR EACH ROW EXECUTE FUNCTION app.law_links_record_gone('regimes');
--> statement-breakpoint
CREATE TRIGGER law_links_record_gone AFTER DELETE ON public.tax_benefits
  FOR EACH ROW EXECUTE FUNCTION app.law_links_record_gone('benefits');
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_law_act_save(text, jsonb, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_law_act_delete(text, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_law_links_replace(text, text, jsonb, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_law_link_update(uuid, integer, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_law_link_append(text, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_law_link_delete(uuid, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_law_links_drop(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_law_act_save(text, jsonb, integer) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_law_act_delete(text, integer) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_law_links_replace(text, text, jsonb, jsonb) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_law_link_update(uuid, integer, jsonb) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_law_link_append(text, text, jsonb) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_law_link_delete(uuid, integer) TO buhuchet_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admin_law_links_drop(text, text) TO buhuchet_app;
