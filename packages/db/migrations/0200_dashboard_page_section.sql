-- Раздел «Дашборды» страницы контрагента по ссылке (доработки 11.12.2026: дашборды в Витрине данных и
-- просмотр по ссылке, блок 7, пункт 6; этап 1; прототип v207 `PG_SECS`, core/data.js — раздел дописывается
-- организациям, у которых его нет): сначала включён у всех организаций; у контрагента его можно скрыть, как
-- остальные. Блокировки ждём не дольше 10 с (как 0198): contractor_pages — смена проверки скрытых разделов
-- (ACCESS EXCLUSIVE на время проверки строк, у пилота — сотни строк), org_settings — строка на организацию.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "contractor_pages" DROP CONSTRAINT "contractor_pages_hidden_check";--> statement-breakpoint
ALTER TABLE "contractor_pages" ADD CONSTRAINT "contractor_pages_hidden_check" CHECK ("contractor_pages"."hidden_sections" <@ array['pay', 'reports', 'files', 'money', 'fee', 'kpi', 'contacts', 'tg', 'dash']::text[]);--> statement-breakpoint
-- org_settings закрывается и для чтения (ACCESS EXCLUSIVE) — последней, как в 0198.
ALTER TABLE "org_settings" ALTER COLUMN "page_sections" SET DEFAULT '{pay,reports,files,money,fee,kpi,contacts,tg,dash}';--> statement-breakpoint
-- Раздел «Дашборды» включён у всех организаций (как «Telegram» в 0124): дописывается в конец, порядок
-- остальных не меняется. Повтор ничего не меняет. Версия растёт: форма «Учётной политики», открытая до
-- выпуска, при сохранении получит «запись изменена другим пользователем», а не снимет «dash» молча.
UPDATE "org_settings" SET "page_sections" = array_append("page_sections", 'dash'), "version" = "version" + 1
  WHERE NOT ('dash' = ANY ("page_sections"));--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
