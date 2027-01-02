-- Вкладка ролика (версия 229, Ф6). Откат — новой миграцией: удалить столбец tab.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "tab" text;--> statement-breakpoint
-- Ролики «Учёта», которые уже загружены: вкладка по коду ролика (прототип v229, `refDB.videos[].tab`).
UPDATE "videos" v SET "tab" = t."tab"
FROM (VALUES
  ('vd-ma-on', 'on'), ('vd-ma-main', 'main'), ('vd-ma-ops', 'ops'), ('vd-ma-pay1', 'pay'),
  ('vd-ma-pay2', 'pay'), ('vd-ma-cal', 'cal'), ('vd-ma-debt', 'debt'), ('vd-ma-rep', 'rep'),
  ('vd-ma-close', 'close'), ('vd-ma-dict', 'dict')
) AS t("id", "tab")
WHERE v."id" = t."id" AND v."module" = 'ma';
--> statement-breakpoint
GRANT SELECT (tab) ON TABLE public.videos TO buhuchet_dm_admin;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
