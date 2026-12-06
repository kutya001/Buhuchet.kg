-- Аудит 06.12.2026: «что будет исправлено» в уже записанных деньгах (ТЗ «Доработки 06.12.2026:
-- исправления по аудиту», П1, П7, П8; план исправлений, раздел 4). Только чтение: ничего не меняет.
-- Запускать владельцем схемы (видит все организации) — в SQL-редакторе Supabase или psql; работает и
-- на базе до выпуска (рабочая база — на миграции 0187, без 0188). Н-7 (сроки оплаты долями) — свой
-- запрос `pay-due-preview-06-12.sql`.
-- Строка ответа: организация, контрагент, находка, что именно, было, станет (сомы).
--
-- Н-1 (П1). «Возврат по уточнённому» больше той части, что платили деньгами контрагента со счёта:
--   станет = не больше оплаченного со счёта по этому отчёту (все версии) за вычетом прежних возвратов.
-- Н-80 (П7). «Списание в бонус» сейчас на счёте не того, кто отвечал за контрагента в день списания:
--   станет = получатель бонуса (bonus_employee_id, его заполняет миграция 0188; до выпуска — так же, как
--   она: ответственный в день списания по истории контрагента). Деньги не двигаются: меняется только,
--   чей это бонус.
-- Н-81 (П8). На счёте сотрудника по контрагенту больше денег, чем у контрагента осталось:
--   станет = остаток сотрудника минус то, что оплата налога «обрезала» на счёте организации.
--   Миграция 0189 считает Н-81 после исправления Н-1: если возврат Н-1 лежал на счёте организации,
--   цифра Н-81 у того же контрагента после выпуска может отличаться на сумму исправления Н-1.
with
back_ops as (
  select o.id, o.org_id, o.contractor_id, o.amount, o.created_at, r.report_type_code,
    r.period_start, r.event_date, r.revision
  from money_operations o
  join reports r on r.id = o.report_id and r.org_id = o.org_id
  where o.kind = 'back' and o.cancelled_at is null
),
back_fix as (
  select b.*,
    coalesce((
      select sum(p.amount) filter (where not p.self)
      from reports r2
      join money_operations p on p.report_id = r2.id and p.org_id = r2.org_id
      where r2.org_id = b.org_id and r2.contractor_id = b.contractor_id
        and r2.report_type_code = b.report_type_code and r2.period_start = b.period_start
        and r2.event_date is not distinct from b.event_date and r2.revision <= b.revision
        and p.kind = 'pay' and p.cancelled_at is null and p.created_at < b.created_at
    ), 0) as paid_account,
    coalesce((
      select sum(p.amount)
      from reports r2
      join money_operations p on p.report_id = r2.id and p.org_id = r2.org_id
      where r2.org_id = b.org_id and r2.contractor_id = b.contractor_id
        and r2.report_type_code = b.report_type_code and r2.period_start = b.period_start
        and r2.event_date is not distinct from b.event_date and r2.revision <= b.revision
        and p.kind = 'back' and p.cancelled_at is null and p.created_at < b.created_at
    ), 0) as backed_before
  from back_ops b
),
h1 as (
  -- «Было» — с обратными записями, которые уже есть у возврата: исправленный возврат второй раз не
  -- попадает в список.
  select org_id, contractor_id, 'Н-1' as finding,
    'Возврат по уточнённому, отчёт ' || report_type_code || ' за ' || to_char(period_start, 'MM.YYYY')
      || ', версия ' || revision as what,
    id as operation_id, amount + fixed as was,
    least(amount, greatest(0, paid_account - backed_before)) as becomes
  from (
    select f.*, coalesce((
      select sum(k.amount) from money_operations k
      where k.org_id = f.org_id and k.ref_operation_id = f.id and k.kind = 'corr'
        and k.cancelled_at is null
    ), 0) as fixed
    from back_fix f
  ) f
),
-- Получатель бонуса — столбец `bonus_employee_id` (0188); на базе до выпуска его ещё нет, поэтому он
-- читается через to_jsonb (нет столбца — пусто), а пустой считается, как его заполняет 0188: «было»
-- первой смены ответственного после списания, без смен — ответственный сейчас, без него — сотрудник
-- счёта. Запись истории с `from` не uuid или `changes` не массивом не роняет запрос (как в 0188).
bonus_ops as (
  select o.id, o.org_id, o.contractor_id, o.amount, o.op_date, o.holder_kind,
    o.holder_employee_id,
    coalesce(
      (to_jsonb(o) ->> 'bonus_employee_id')::uuid,
      case when h.found then h.resp else c.responsible_employee_id end,
      o.holder_employee_id) as recipient
  from money_operations o
  join contractors c on c.id = o.contractor_id and c.org_id = o.org_id
  left join lateral (
    select true as found,
      case when ch ->> 'from' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (ch ->> 'from')::uuid end as resp
    from audit_log a
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(a.changes) = 'array' then a.changes else '[]'::jsonb end) as ch
    where a.org_id = o.org_id and a.entity = 'contractor'
      and a.entity_id = o.contractor_id::text and ch ->> 'field' = 'responsibleEmployeeId'
      and a.at > o.created_at
    order by a.at, a.id
    limit 1
  ) as h on true
  where o.kind = 'bonus' and o.cancelled_at is null
),
h80 as (
  select b.org_id, b.contractor_id, 'Н-80' as finding,
    'Списание в бонус от ' || to_char(b.op_date, 'DD.MM.YYYY') || ': получатель' as what,
    b.id as operation_id, b.amount as was, b.amount as becomes,
    b.holder_kind, b.holder_employee_id, b.recipient
  from bonus_ops b
  where (b.holder_kind, b.holder_employee_id) is distinct from ('employee', b.recipient)
),
held as (
  select o.org_id, o.contractor_id,
    sum(case
      when o.kind = 'xfer' then -o.amount
      when o.holder_kind <> 'org' then 0
      when o.kind in ('in', 'back', 'corr') then o.amount
      else -o.amount end) as org_raw
  from money_operations o
  where o.cancelled_at is null
  group by o.org_id, o.contractor_id
),
emp_rest as (
  select o.org_id, o.contractor_id, o.holder_employee_id as employee_id,
    sum(case when o.kind in ('in', 'back', 'corr', 'xfer') then o.amount else -o.amount end) as rest
  from money_operations o
  where o.cancelled_at is null and o.holder_kind = 'employee'
  group by o.org_id, o.contractor_id, o.holder_employee_id
),
h81 as (
  -- Недостача счёта организации (`orgHeld` обрезал её до нуля) снимается с остатков сотрудников
  -- по порядку: сначала с большего остатка.
  select e.org_id, e.contractor_id, 'Н-81' as finding,
    'Остаток на счёте сотрудника' as what, null::uuid as operation_id, e.rest as was,
    e.rest - least(e.rest, greatest(0, -h.org_raw - coalesce(sum(e.rest) over (
      partition by e.org_id, e.contractor_id order by e.rest desc, e.employee_id
      rows between unbounded preceding and 1 preceding), 0))) as becomes,
    e.employee_id
  from emp_rest e
  join held h on h.org_id = e.org_id and h.contractor_id = e.contractor_id
  where h.org_raw < 0 and e.rest > 0
)
select o.name as org, c.name as contractor, c.inn, x.finding, x.what, x.operation_id,
  x.who_was, x.who_becomes, round(x.was / 100.0, 2) as was_som,
  round(x.becomes / 100.0, 2) as becomes_som
from (
  select org_id, contractor_id, finding, what, operation_id, null::text as who_was,
    null::text as who_becomes, was, becomes
  from h1 where becomes <> was
  union all
  select h.org_id, h.contractor_id, h.finding, h.what, h.operation_id,
    coalesce(ew.short_name, 'счёт организации'), coalesce(eb.short_name, '—'), h.was, h.becomes
  from h80 h
  left join employees ew on ew.id = h.holder_employee_id
  left join employees eb on eb.id = h.recipient
  union all
  select h.org_id, h.contractor_id, h.finding, h.what, h.operation_id, e.short_name, e.short_name,
    h.was, h.becomes
  from h81 h
  left join employees e on e.id = h.employee_id
  where h.becomes <> h.was
) x
join organizations o on o.id = x.org_id
join contractors c on c.id = x.contractor_id
order by o.name, c.name, x.finding, x.what;
