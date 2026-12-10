-- Доработки 08.12.2026 «Прикрепить файл с Google Диска», П4 (прототип v203, ТЗ ред. 337): у файла хранится,
-- что он взят кнопкой «С Google Диска» (`origin = 'gdrive'`, копия в хранилище платформы); пусто — обычная
-- загрузка. Столбец без значения по умолчанию — меняется только каталог; проверка читает таблицу один раз,
-- поэтому lock_timeout: чужой долгой транзакции не ждём. На рабочей базе (пилот, одна фирма) в files — не больше
-- десятков тысяч строк: проход — меньше секунды. Откат — новой миграцией DROP COLUMN origin, после того
-- как код перестанет его читать.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "origin" text;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_origin_check" CHECK ("files"."origin" is null or "files"."origin" in ('gdrive'));--> statement-breakpoint
-- Замена файла своим снимает отметку (docs/decisions.md п. Г-1: UPDATE у files — по столбцам, миграция 0037).
GRANT UPDATE (origin) ON TABLE files TO buhuchet_app;--> statement-breakpoint
-- «Витрина данных» (п. О-62): новый открытый столбец — тем же ролям, что остальные столбцы files.
GRANT SELECT (origin) ON TABLE public.files TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
