-- «Статус «В работе» у отчётов» и «Частичная оплата налога» — переключатели учётной политики (доработки
-- 05.12.2026, П3; прототип v195 `ORG.workSt`, `ORG.partPay`; docs/deviations.md п. О-148). Оба по
-- умолчанию выключены. Столбцы с постоянным значением по умолчанию: меняется только каталог, но ACCESS
-- EXCLUSIVE на `org_settings` долго не ждём. Откат — новой миграцией DROP COLUMN, после того как код
-- перестанет читать столбцы.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "in_work_status" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "partial_pay" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- У организации, в которой на день выпуска есть отчёты «В работе» (не прежние версии), переключатель
-- достаётся включённым: статусы сами не меняются (ТЗ ред. 309, П3; прототип v195 `core/data.js`).
UPDATE "org_settings" AS s SET "in_work_status" = true
WHERE EXISTS (
  SELECT 1 FROM "reports" AS r
  WHERE r."org_id" = s."org_id" AND r."status" = 'in_progress' AND NOT r."superseded"
);--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): новые столбцы учётной политики — обеим ролям, как
-- остальные столбцы таблицы.
GRANT SELECT (in_work_status, partial_pay) ON TABLE public.org_settings TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
