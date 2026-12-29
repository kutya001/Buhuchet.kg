-- Уже созданные лишние отчёты ИП на ставке единого налога 0 % (docs/decisions.md п. О-125; просьба заказчика
-- 29.12.2026). До версий 227 и 228 отчёты за прошлые периоды и «Разовый отчёт» у такого ИП создавались
-- «К сдаче», хотя отчёт не сдаётся (ст. 426 ч. 5 НК) и должен был сразу получить «Не требуется».
-- Правило — как `enZeroIp` (packages/domain/src/reports/rates.ts): единый налог (enq, enm), форма ИП, в
-- назначении только ставка ЕНС-15. Не меняются:
--   • отчёт, созданный до последней смены ставки или формы собственности: тогда правило не действовало, он
--     сдаётся по-настоящему;
--   • отчёт контрагента в архиве: в продукте его тоже не меняют;
--   • отчёт, с которым работали: не «К сдаче», уточнённый, с введённой суммой, деньгами, файлом, своим
--     сроком, строками расчёта или возвращённый человеком в «К сдаче».
-- Повторный запуск ничего не находит: статус уже «Не требуется», а возвращённый человеком пропускается.
-- Откат — только новой миграцией по причине в `status_history`. В NOTICE — только число.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
DO $$
DECLARE
  why constant text := 'ЕН 0 %: отчёт не сдаётся (ст. 426 ч. 5 НК)';
  n integer;
BEGIN
  WITH fix AS (
    UPDATE public.reports r
    SET status = 'not_required', version = r.version + 1, updated_at = now(), updated_by = NULL
    FROM public.assignments a, public.contractors c, public.ownership_forms f
    WHERE r.status = 'todo' AND NOT r.superseded AND r.revision = 0
      AND r.report_type_code IN ('enq', 'enm')
      AND a.org_id = r.org_id AND a.contractor_id = r.contractor_id
      AND a.report_type_code = r.report_type_code
      -- У «Разового отчёта» назначения нет — берётся действующее того же вида.
      AND (a.id = r.assignment_id OR (r.assignment_id IS NULL AND a.ended_on IS NULL))
      AND c.id = r.contractor_id AND c.org_id = r.org_id AND c.service_status <> 'archived'
      AND f.code = c.form_code AND f.declaration_for = 'ip'
      AND jsonb_array_length(a.en_rates) > 0
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(a.en_rates) e WHERE e ->> 'code' IS DISTINCT FROM 'ЕНС-15')
      -- Ставка и форма собственности с тех пор не менялись.
      AND NOT EXISTS (
        SELECT 1 FROM public.audit_log h
        WHERE h.org_id = a.org_id AND h.entity = 'assignment' AND h.entity_id = a.id::text
          AND h.at > r.created_at AND h.changes @> '[{"field": "enRates"}]'::jsonb)
      AND NOT EXISTS (
        SELECT 1 FROM public.audit_log h
        WHERE h.org_id = c.org_id AND h.entity = 'contractor' AND h.entity_id = c.id::text
          AND h.at > r.created_at AND h.changes @> '[{"field": "formCode"}]'::jsonb)
      -- С отчётом не работали.
      AND r.paid = 0 AND (r.amount IS NULL OR r.amount_auto) AND r.submitted_on IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.status_history s
        WHERE s.org_id = r.org_id AND s.scale = 'report' AND s.entity_id = r.id
          AND s.from_status IS NOT NULL AND s.cause IS NULL)
      AND NOT EXISTS (
        SELECT 1 FROM public.report_due_changes d
        WHERE d.org_id = r.org_id AND d.report_id = r.id AND d.from_due IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1 FROM public.report_tax_lines t WHERE t.org_id = r.org_id AND t.report_id = r.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.money_operations o WHERE o.org_id = r.org_id AND o.report_id = r.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.money_allocations m WHERE m.org_id = r.org_id AND m.report_id = r.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.files x
        WHERE x.org_id = r.org_id AND x.source_kind = 'report' AND x.source_id = r.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.file_links l
        WHERE l.org_id = r.org_id AND l.source_kind = 'report' AND l.source_id = r.id)
    RETURNING r.id, r.org_id, r.contractor_id
  ),
  steps AS (
    INSERT INTO public.status_history (org_id, scale, entity_id, from_status, to_status, reason)
    SELECT org_id, 'report', id, 'todo', 'not_required', why FROM fix
  )
  INSERT INTO public.audit_log (org_id, entity, entity_id, contractor_id, action, changes, reason)
  SELECT org_id, 'report', id::text, contractor_id, 'update',
    '[{"field": "status", "from": "todo", "to": "not_required"}]'::jsonb, why
  FROM fix;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'ИП на ставке ЕН 0 %%: отчётов переведено в «Не требуется» — %', n;
END
$$;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
