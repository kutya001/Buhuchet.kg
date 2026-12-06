-- Исправление уже записанных денег по аудиту 06.12.2026 (этап 1, поток Ф; ТЗ «Доработки 06.12.2026:
-- исправления по аудиту», П1 и П8; план исправлений, раздел 4). Старые записи не меняются: добавляются
-- обратные записи (`corr`) с пометкой «Аудит 06.12» и записью в истории — видно, что и почему изменилось.
-- Список «было / станет» до выпуска — запрос packages/db/src/audit/money-preview-06-12.sql (отчёт ч. 1).
-- Повторный запуск ничего не делает: обратные записи с пометкой уже есть — миграция выходит.
-- Н-80 (П7, получатель бонуса) заполнила 0188 — здесь только проверка. Н-7 (срок оплаты долями) — задача
-- пересчёта сроков потока Э (docs/decisions.md п. Э-1; список — audit/pay-due-preview-06-12.sql). В NOTICE —
-- только числа. Откат — только новой миграцией: встречные обратные записи с другой пометкой (п. Ф-5).
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
DO $$
DECLARE
  done integer;
  n1 integer;
  n81 integer;
  n80 integer;
  neg_org integer;
  neg_all integer;
  today date := (now() AT TIME ZONE 'Asia/Bishkek')::date;
BEGIN
  -- Записи миграции — без автора: обратную запись пользователя с той же причиной не считаем.
  SELECT count(*) INTO done FROM public.money_operations
  WHERE kind = 'corr' AND created_by IS NULL AND note LIKE 'Аудит 06.12 (Н-%';
  IF done > 0 THEN
    RAISE NOTICE 'Аудит 06.12: исправление уже сделано, записей %', done;
    RETURN;
  END IF;

  -- Н-1 (П1). «Возврат по уточнённому» прежнего кода клал на счёт и деньги, которые контрагент платил в
  -- бюджет сам. Станет — не больше уплаченного со счёта по всем версиям отчёта за вычетом прежних
  -- возвратов; лишнее снимается обратной записью на тот же счёт со ссылкой на возврат (её учитывает
  -- «Переплата контрагента в бюджет» в карточке отчёта).
  WITH back_fix AS (
    SELECT o.id, o.org_id, o.contractor_id, o.amount, o.holder_kind, o.holder_employee_id,
      r.report_type_code, r.period_start, r.revision,
      coalesce((
        SELECT sum(p.amount) FILTER (WHERE NOT p.self)
        FROM public.reports r2
        JOIN public.money_operations p ON p.report_id = r2.id AND p.org_id = r2.org_id
        WHERE r2.org_id = o.org_id AND r2.contractor_id = o.contractor_id
          AND r2.report_type_code = r.report_type_code AND r2.period_start = r.period_start
          AND r2.event_date IS NOT DISTINCT FROM r.event_date AND r2.revision <= r.revision
          AND p.kind = 'pay' AND p.cancelled_at IS NULL AND p.created_at < o.created_at
      ), 0) AS paid_account,
      coalesce((
        SELECT sum(p.amount)
        FROM public.reports r2
        JOIN public.money_operations p ON p.report_id = r2.id AND p.org_id = r2.org_id
        WHERE r2.org_id = o.org_id AND r2.contractor_id = o.contractor_id
          AND r2.report_type_code = r.report_type_code AND r2.period_start = r.period_start
          AND r2.event_date IS NOT DISTINCT FROM r.event_date AND r2.revision <= r.revision
          AND p.kind = 'back' AND p.cancelled_at IS NULL AND p.created_at < o.created_at
      ), 0) AS backed_before
    FROM public.money_operations o
    JOIN public.reports r ON r.id = o.report_id AND r.org_id = o.org_id
    WHERE o.kind = 'back' AND o.cancelled_at IS NULL
  ),
  fix AS (
    SELECT f.*, f.amount - least(f.amount, greatest(0, f.paid_account - f.backed_before)) AS extra
    FROM back_fix f
  ),
  ins AS (
    INSERT INTO public.money_operations
      (org_id, contractor_id, kind, amount, op_date, holder_kind, holder_employee_id,
       ref_operation_id, note)
    SELECT org_id, contractor_id, 'corr', -extra, today, holder_kind, holder_employee_id, id,
      'Аудит 06.12 (Н-1): возврат по уточнённому (версия ' || revision
        || ') включал деньги, которые контрагент платил в бюджет сам'
    FROM fix
    WHERE extra > 0
    RETURNING id, org_id, contractor_id, amount, op_date, note
  )
  INSERT INTO public.audit_log (org_id, entity, entity_id, contractor_id, action, changes, reason)
  SELECT org_id, 'money_operation', id::text, contractor_id, 'create',
    jsonb_build_array(
      jsonb_build_object('field', 'kind', 'to', 'corr'),
      jsonb_build_object('field', 'amount', 'to', amount),
      jsonb_build_object('field', 'opDate', 'to', op_date),
      jsonb_build_object('field', 'note', 'to', note)),
    note
  FROM ins;
  GET DIAGNOSTICS n1 = ROW_COUNT;

  -- Н-81 (П8). Налог платился со счёта организации, хотя деньги контрагента лежали на счёте сотрудника:
  -- счёт организации ушёл в минус (на экране — 0), у сотрудника остались лишние. Недостача организации
  -- переносится парой обратных записей: −X на счёте сотрудника, +X на счёте организации (деньги
  -- контрагента в сумме не меняются); сначала с большего остатка сотрудника. Считается после Н-1.
  WITH held AS (
    SELECT o.org_id, o.contractor_id,
      sum(CASE
        WHEN o.kind = 'xfer' THEN -o.amount
        WHEN o.holder_kind <> 'org' THEN 0
        WHEN o.kind IN ('in', 'back', 'corr') THEN o.amount
        ELSE -o.amount END) AS org_raw
    FROM public.money_operations o
    WHERE o.cancelled_at IS NULL
    GROUP BY o.org_id, o.contractor_id
  ),
  emp_rest AS (
    SELECT o.org_id, o.contractor_id, o.holder_employee_id AS employee_id,
      sum(CASE WHEN o.kind IN ('in', 'back', 'corr', 'xfer') THEN o.amount ELSE -o.amount END) AS rest
    FROM public.money_operations o
    WHERE o.cancelled_at IS NULL AND o.holder_kind = 'employee'
    GROUP BY o.org_id, o.contractor_id, o.holder_employee_id
  ),
  move AS (
    SELECT e.org_id, e.contractor_id, e.employee_id,
      least(e.rest, greatest(0, -h.org_raw - coalesce(sum(e.rest) OVER (
        PARTITION BY e.org_id, e.contractor_id ORDER BY e.rest DESC, e.employee_id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0))) AS x
    FROM emp_rest e
    JOIN held h ON h.org_id = e.org_id AND h.contractor_id = e.contractor_id
    WHERE h.org_raw < 0 AND e.rest > 0
  ),
  pair AS (
    SELECT m.org_id, m.contractor_id, -m.x AS amount, 'employee' AS holder_kind,
      m.employee_id AS holder_employee_id,
      'Аудит 06.12 (Н-81): налог оплачен со счёта организации, деньги остались на счёте сотрудника'
        AS note
    FROM move m WHERE m.x > 0
    UNION ALL
    SELECT m.org_id, m.contractor_id, m.x, 'org', NULL,
      'Аудит 06.12 (Н-81): деньги со счёта сотрудника на оплаченный налог'
    FROM move m WHERE m.x > 0
  ),
  ins AS (
    INSERT INTO public.money_operations
      (org_id, contractor_id, kind, amount, op_date, holder_kind, holder_employee_id, note)
    SELECT org_id, contractor_id, 'corr', amount, today, holder_kind, holder_employee_id, note
    FROM pair
    RETURNING id, org_id, contractor_id, amount, op_date, note
  )
  INSERT INTO public.audit_log (org_id, entity, entity_id, contractor_id, action, changes, reason)
  SELECT org_id, 'money_operation', id::text, contractor_id, 'create',
    jsonb_build_array(
      jsonb_build_object('field', 'kind', 'to', 'corr'),
      jsonb_build_object('field', 'amount', 'to', amount),
      jsonb_build_object('field', 'opDate', 'to', op_date),
      jsonb_build_object('field', 'note', 'to', note)),
    note
  FROM ins;
  GET DIAGNOSTICS n81 = ROW_COUNT;

  -- Н-80 (П7): у каждого списания в бонус есть получатель (заполнила 0188).
  SELECT count(*) INTO n80 FROM public.money_operations
  WHERE kind = 'bonus' AND bonus_employee_id IS NULL;

  -- Полностью ли сработало: контрагенты, у которых счёт организации ещё в минусе (денег сотрудников не
  -- хватило), и у которых деньги на счетах в сумме стали меньше нуля.
  SELECT count(*) FILTER (WHERE org_raw < 0), count(*) FILTER (WHERE total < 0)
  INTO neg_org, neg_all
  FROM (
    SELECT sum(CASE
        WHEN o.kind = 'xfer' THEN -o.amount
        WHEN o.holder_kind <> 'org' THEN 0
        WHEN o.kind IN ('in', 'back', 'corr') THEN o.amount
        ELSE -o.amount END) AS org_raw,
      sum(CASE WHEN o.kind = 'xfer' OR o.self THEN 0
        WHEN o.kind IN ('in', 'back', 'corr') THEN o.amount
        ELSE -o.amount END) AS total
    FROM public.money_operations o
    WHERE o.cancelled_at IS NULL
    GROUP BY o.org_id, o.contractor_id
  ) x;

  RAISE NOTICE 'Аудит 06.12: Н-1 обратных записей %, Н-81 записей % (пар %), Н-80 бонусов без получателя %, счёт организации в минусе у %, деньги в минусе у %',
    n1, n81, n81 / 2, n80, neg_org, neg_all;
END
$$;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
