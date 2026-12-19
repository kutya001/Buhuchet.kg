-- Доработки 19.12.2026, этап 1 (ТЗ «Доработки 19.12.2026: папки файлов, привязки Telegram, импортёр, фото в
-- заявке и другие правки»; прототип v211).
-- П5 — вкладка Админки «БИК банков» (прототип v107–v108 admin/platform-dicts-bik.js): столбец «В реквизитах»
--      и предупреждение окна БИК считают счета всех организаций с этим БИК (`app.admin_bik_used_counts`, только
--      числа); откат загрузки файла НБКР убирает добавленные ею БИК (`app.admin_bik_delete`). Удалить БИК
--      вручную нельзя — только «Закрыт» (`app.admin_bik_save` из 0203).
-- Таблицы и данные не меняются. Откат — новой миграцией: DROP FUNCTION после того как код перестанет их звать.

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
GRANT EXECUTE ON FUNCTION app.admin_bik_delete(text, integer) TO buhuchet_app;
