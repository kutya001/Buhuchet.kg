-- Коды УГНС (решение заказчика 25.12.2026, docs/deviations.md п. О-240): Октябрьский 003 → 001,
-- Свердловский 005 → 003, выдуманные коды г. Ош (010) и отключённых областных управлений (020–080) убраны.
-- Миграцией, а не только наполнением: оно пропускает записи, поправленные в Админке, и тогда новый код 003
-- столкнулся бы со старым (tax_offices_gns_code_key). Меняется только прежний неверный код; код, который
-- администратор уже исправил сам, остаётся, повтор ничего не меняет.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
-- Код 001 или 003 уже отдан другому управлению: дальше упало бы наполнение, когда миграции уже применены.
-- Останавливаемся здесь, с понятным текстом: откатывается всё.
DO $$
DECLARE v_taken text;
BEGIN
  SELECT string_agg(gns_code || ' — ' || name, '; ' ORDER BY gns_code) INTO v_taken
  FROM public.tax_offices
  WHERE (gns_code = '001' AND code <> 'ugns-bishkek-okt')
     OR (gns_code = '003' AND code NOT IN ('ugns-bishkek-okt', 'ugns-bishkek-sverd'));
  IF v_taken IS NOT NULL THEN
    RAISE EXCEPTION 'Коды УГНС: код района Бишкека занят другим управлением (%): освободите его в Админке', v_taken;
  END IF;
END $$;--> statement-breakpoint
UPDATE public.tax_offices SET gns_code = NULL, version = version + 1, updated_at = now()
WHERE (code, gns_code) IN (
  ('ugns-osh', '010'),
  ('ugns-chui-obl', '020'),
  ('ugns-issykkul-obl', '030'),
  ('ugns-naryn-obl', '040'),
  ('ugns-talas-obl', '050'),
  ('ugns-jalalabad-obl', '060'),
  ('ugns-osh-obl', '070'),
  ('ugns-batken-obl', '080')
);--> statement-breakpoint
-- Сначала Октябрьский: он освобождает 003 для Свердловского.
UPDATE public.tax_offices SET gns_code = '001', version = version + 1, updated_at = now()
WHERE code = 'ugns-bishkek-okt' AND gns_code = '003';--> statement-breakpoint
UPDATE public.tax_offices SET gns_code = '003', version = version + 1, updated_at = now()
WHERE code = 'ugns-bishkek-sverd' AND gns_code = '005';--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
