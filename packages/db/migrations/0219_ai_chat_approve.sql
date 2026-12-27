-- Одобрение изменений ИИ прямо в чате (версия 224, П1; docs/decisions.md п. О-119): переключатель владельца и
-- администратора платформы, номер предложения («Предложение № 12») и итог журнала «Одобрено в чате». Всё только
-- добавляется: прежний код пишет в эту базу как раньше — у новых столбцов есть значения, проверка журнала расширена.
-- Прежний экран журнала не знает итога `accepted_chat`: после отката сайта сначала выполнить откат ниже.
-- Блокировки: `ai_proposals` перезаписывается целиком (счётчик заполняет номера), `ai_log` читается под
-- исключительной блокировкой; обеим таблицам несколько дней, строк мало. Остальные — без перезаписи.
-- Откат — новой миграцией: UPDATE ai_log SET result = 'accepted' WHERE result = 'accepted_chat'; прежняя проверка
-- `ai_log_result_check`; DROP COLUMN у `no`, `chat` и `ai_chat`. Номера предложений при этом пропадут.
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
