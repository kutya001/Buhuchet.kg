-- Аудит 06.12, Н-7: пересчёт сроков возвращал срок оплаты налога долями к первому платежу (ложная
-- «Оплата просрочена»). Новый вид строки очереди `schedule` — исправить срок оплаты уже записанных
-- несданных отчётов: первого неоплаченного платежа, с записью в историю отчёта (docs/decisions.md п. Э-1).
-- Строку ставит не миграция, а задача пересчёта нового кода (`ensureScheduleRecalc`), один раз навсегда
-- (уникальный индекс ниже): миграции выходят раньше кода, а прежний код прочёл бы `schedule` как пересчёт
-- всех отчётов по правилу вида. Схема совместима с прежним кодом.
-- Блокировка: ACCESS EXCLUSIVE на `dues_recalcs` — десятки строк (выполненные удаляются через 30 дней),
-- проверка и индекс — миллисекунды. Откат — новой миграцией: DELETE строк `schedule`, DROP INDEX, прежняя
-- проверка; уже исправленные сроки оплаты возвращаются только по истории отчёта.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "dues_recalcs" DROP CONSTRAINT "dues_recalcs_kind_check";--> statement-breakpoint
CREATE UNIQUE INDEX "dues_recalcs_schedule_once" ON "dues_recalcs" USING btree ("kind") WHERE "dues_recalcs"."kind" = 'schedule';--> statement-breakpoint
ALTER TABLE "dues_recalcs" ADD CONSTRAINT "dues_recalcs_kind_check" CHECK ("dues_recalcs"."kind" in ('types', 'statuses', 'calendar', 'schedule'));--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
