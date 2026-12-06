-- Аудит 06.12.2026, Н-7: «что будет исправлено» в уже записанных сроках оплаты налога, который платят
-- долями (график платежей вида — «Имущество нежил.» и подобные; ТЗ «Доработки 06.12.2026: исправления
-- по аудиту», этап 1; docs/decisions.md п. Э-1). Только чтение: ничего не меняет. Запускать владельцем
-- схемы (видит все организации) — в SQL-редакторе Supabase или psql; на базе до выпуска тоже работает.
--
-- Сами сроки после выкладки исправляет задача пересчёта сроков (строка очереди `schedule`, один раз):
-- у несданного отчёта вида с двумя и больше платежами и указанной суммой срок оплаты — первого
-- неоплаченного платежа (как после оплаты доли, `syncPaymentState`), а не первого платежа. Срок сдачи
-- не меняется. Здесь — те же правила, что у задачи (`installmentPayDue`, `paymentSchedule`,
-- `nextWorkingDay` домена): равные доли, округлённые вниз до 10 сом, остаток — в последней; оплаченное —
-- по долям от первой; день платежа с нерабочего дня — на следующий рабочий по производственному
-- календарю (рабочая суббота — рабочий день). Тест сверяет ответ с работой задачи
-- (`reports-redue-installments.test.ts`).
--
-- Строка ответа: организация, контрагент, ИНН, вид отчёта, период, сумма к уплате и оплачено (сомы),
-- срок оплаты сейчас и после исправления.
with
cand as (
  select r.id, r.org_id, r.contractor_id, r.period_start, r.amount, r.paid, r.pay_due,
    t.short_name, t.pay_schedule, jsonb_array_length(t.pay_schedule) as n
  from reports r
  join report_types t on t.code = r.report_type_code
  where r.status in ('todo', 'in_progress', 'needs_fix') and not r.superseded and not r.due_manual
    and r.amount is not null and r.act <> 'sub' and r.pay_due is not null
    and jsonb_typeof(t.pay_schedule) = 'array' and jsonb_array_length(t.pay_schedule) > 1
),
parts as (
  select c.id, p.ord,
    -- Доля: равные части вниз до 10 сом (1000 тыйынов), остаток — в последней.
    case when p.ord < c.n then (c.amount / c.n / 1000) * 1000
      else c.amount - (c.amount / c.n / 1000) * 1000 * (c.n - 1) end as part,
    make_date(extract(year from c.period_start)::int, (p.e ->> 0)::int, 1)
      + ((p.e ->> 1)::int - 1) as raw_day
  from cand c
  cross join lateral jsonb_array_elements(c.pay_schedule) with ordinality as p(e, ord)
),
dues as (
  select x.id, x.ord, x.part,
    sum(x.part) over (partition by x.id order by x.ord) as cum,
    -- Следующий рабочий день: до 20 шагов, как `nextWorkingDay`.
    coalesce((
      select min(d.day)::date
      from generate_series(x.raw_day::timestamp, (x.raw_day + 19)::timestamp, interval '1 day') as d(day)
      where exists (
          select 1 from production_calendar w
          where w.kind = 'workday' and w.day = to_char(d.day, 'YYYY-MM-DD'))
        or (extract(isodow from d.day) < 6 and not exists (
          select 1 from production_calendar h
          where h.kind <> 'workday'
            and (h.day = to_char(d.day, 'YYYY-MM-DD') or h.day = to_char(d.day, 'MM-DD'))))
    ), x.raw_day + 20) as due
  from parts x
),
fixed as (
  -- Первый неоплаченный платёж, а если оплачено всё — последний.
  select c.*, coalesce(
      (select d.due from dues d where d.id = c.id and d.part > 0 and c.paid < d.cum
       order by d.ord limit 1),
      (select d.due from dues d where d.id = c.id order by d.ord desc limit 1)) as becomes
  from cand c
)
select o.name as org, k.name as contractor, k.inn, f.short_name as report_type,
  to_char(f.period_start, 'MM.YYYY') as period, round(f.amount / 100.0, 2) as sum_som,
  round(f.paid / 100.0, 2) as paid_som, to_char(f.pay_due, 'DD.MM.YYYY') as pay_due_was,
  to_char(f.becomes, 'DD.MM.YYYY') as pay_due_becomes
from fixed f
join organizations o on o.id = f.org_id
join contractors k on k.id = f.contractor_id and k.org_id = f.org_id
where f.becomes <> f.pay_due
order by o.name, k.name, f.short_name, f.period_start;
