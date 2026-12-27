-- Одобрение изменений ИИ прямо в чате (версия 224, П1; docs/decisions.md п. О-119): переключатель владельца и
-- администратора платформы, номер предложения («Предложение № 12») и итог журнала «Одобрено в чате». Всё только
-- добавляется: прежний код с этой базой работает — у новых столбцов есть значения, проверка журнала расширена.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "ai_log" DROP CONSTRAINT "ai_log_result_check";--> statement-breakpoint
ALTER TABLE "org_settings" ADD COLUMN "ai_chat" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_platform" ADD COLUMN "chat" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_proposals" ADD COLUMN "no" integer NOT NULL GENERATED ALWAYS AS IDENTITY (sequence name "ai_proposals_no_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1);--> statement-breakpoint
CREATE UNIQUE INDEX "ai_proposals_no_key" ON "ai_proposals" USING btree ("no");--> statement-breakpoint
ALTER TABLE "ai_log" ADD CONSTRAINT "ai_log_result_check" CHECK ("ai_log"."result" in ('answer', 'refused', 'error', 'proposal', 'accepted', 'accepted_chat', 'rejected', 'direct', 'undone', 'sent', 'connected', 'disconnected')) NOT VALID;--> statement-breakpoint
ALTER TABLE "ai_log" VALIDATE CONSTRAINT "ai_log_result_check";--> statement-breakpoint
-- Витрина данных читает настройки организации по списку столбцов: новый столбец открывается отдельно.
GRANT SELECT (ai_chat) ON TABLE public.org_settings TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
