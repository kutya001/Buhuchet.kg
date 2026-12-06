-- Аудит 06.12, Н-7: пересчёт сроков возвращал срок оплаты налога долями к первому платежу (ложная
-- «Оплата просрочена»). Новый вид строки очереди `schedule` — исправить срок оплаты уже записанных
-- несданных отчётов: первого неоплаченного платежа, с записью в историю отчёта. Строку обработает
-- задача пересчёта сроков после выпуска; повтор ничего не меняет.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "dues_recalcs" DROP CONSTRAINT "dues_recalcs_kind_check";--> statement-breakpoint
ALTER TABLE "dues_recalcs" ADD CONSTRAINT "dues_recalcs_kind_check" CHECK ("dues_recalcs"."kind" in ('types', 'statuses', 'calendar', 'schedule'));--> statement-breakpoint
INSERT INTO "dues_recalcs" ("kind", "created_by") VALUES ('schedule', NULL);
