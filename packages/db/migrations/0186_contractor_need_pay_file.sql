-- «Файл при оплате налога: обязательно требовать» — настройка контрагента (доработки 05.12.2026, прототип
-- v194; docs/deviations.md п. О-146). Столбец с постоянным значением по умолчанию: меняется только
-- каталог, но ACCESS EXCLUSIVE на `contractors` долго не ждём. Откат — новой миграцией DROP COLUMN, после
-- того как код перестанет читать столбец.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "contractors" ADD COLUMN "need_pay_file" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- «Витрина данных» (0166, `src/datamart-roles.ts`): новый столбец контрагента — обеим ролям, как
-- `need_receipt_file` и остальные столбцы таблицы.
GRANT SELECT (need_pay_file) ON TABLE public.contractors TO buhuchet_dm_admin, buhuchet_dm_org;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
