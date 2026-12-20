-- Доработки 20.12.2026: налоги — срочные правки до 01.01.2027, этап 0 (ТЗ, раздел того же названия; прототип v213).
-- Д2 — срок «до начала месяца»: у вида «от начала периода» месяц правила срока (и срока оплаты) может быть −1 —
--      месяц перед периодом (патент, патент на наёмного работника, игорный налог: последний день предыдущего
--      месяца). У правила «после периода» −1 по-прежнему не принимается; «Меняет сроки» статуса не меняется.
-- Д1, п. 3 — «Ставки по датам» у строки «Ставок единого налога» (ЕНС-12 «Общепит»: до 31.12.2026 — 6 и 4 %, 4 и 2 %;
--      с 01.01.2027 — 5 и 3 %): столбец periods, пусто — ставка одна на все периоды, как раньше. Столбец — в
--      перечне полей Админки (app.admin_dict_*, 0043, 0203: поле, которого нет в правке, не меняется) и в чтении
--      ролями «Витрины данных», как остальные столбцы справочника.
-- Данные не теряются: прежние сроки и ставки остаются; откат — новой миграцией вместе с откатом кода (вернуть
-- прежнюю проверку можно, только когда в report_types не осталось −1).
-- Блокировки: report_types (≈150 строк) и single_tax_rates (≈20 строк) — справочники платформы, ACCESS EXCLUSIVE на
-- доли секунды (проверка ограничения по малой таблице, столбец с постоянным значением по умолчанию — без перезаписи);
-- ожидание блокировки ограничено 10 с, как в 0203–0204: занятая таблица — ошибка миграции, а не очередь запросов.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "report_types" DROP CONSTRAINT "report_types_rule_check";--> statement-breakpoint
ALTER TABLE "single_tax_rates" ADD COLUMN "periods" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "report_types" ADD CONSTRAINT "report_types_rule_check" CHECK ("report_types"."due_day" >= 1 and ("report_types"."due_after" is null or "report_types"."due_after" between 0 and 12
          or ("report_types"."due_after" = -1 and "report_types"."due_from" = 'start'))
        and ("report_types"."due_month" is null or "report_types"."due_month" between 1 and 12)
        and ("report_types"."pay_day" is null or "report_types"."pay_day" between 1 and 31)
        and ("report_types"."pay_after" is null or "report_types"."pay_after" between 0 and 12
          or ("report_types"."pay_after" = -1 and "report_types"."due_from" = 'start'))
        and ("report_types"."pay_month" is null or "report_types"."pay_month" between 1 and 12)
        and "report_types"."skip_quarters" <@ array[1, 2, 3, 4]::smallint[]);
--> statement-breakpoint
UPDATE app.platform_dict_specs SET columns = array_append(columns, 'periods')
  WHERE dict = 'enrates' AND NOT ('periods' = ANY (columns));--> statement-breakpoint
GRANT SELECT (periods) ON TABLE public.single_tax_rates TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
