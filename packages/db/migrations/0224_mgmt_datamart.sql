-- Шаблоны «Учёта» в «Витрине» (план «Учёта», п. 2.16): в списке модулей шаблона появляется «Учёт» (`ma`).
-- Таблицы «Учёта» ролям «Витрины» НЕ открываются: суммы считает сам модуль (packages/db/src/mgmt/reports/datamart.ts).
-- Откат: сначала прежний выпуск сайта (иначе `db:seed --update` заведёт шаблоны снова), потом новой миграцией
-- `DELETE FROM dm_templates WHERE module = 'ma'` и прежняя проверка `dm_templates_enum_check` (без 'ma').
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "dm_templates" DROP CONSTRAINT "dm_templates_enum_check";--> statement-breakpoint
ALTER TABLE "dm_templates" ADD CONSTRAINT "dm_templates_enum_check" CHECK ("dm_templates"."audience" in ('org', 'admin') and "dm_templates"."access" in ('all', 'selected') and "dm_templates"."state" in ('draft', 'published', 'off', 'broken') and ("dm_templates"."audience" = 'org') = ("dm_templates"."module" is not null) and ("dm_templates"."module" is null or "dm_templates"."module" in ('cps', 'reports', 'fin', 'projects', 'kpi', 'staff', 'ma')));--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
