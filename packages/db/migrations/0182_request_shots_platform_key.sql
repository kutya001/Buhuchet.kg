-- Снимки экрана к запросам (доработки 28.11.2026, этап 3, П16–П17): хранятся на стороне платформы —
-- ключ `platform/requests/<организация>/<номер>`, вне папки организации `org/`: не идут в её память, и
-- «Проверка хранилища» (`app.storage_check_save` смотрит только `org/`) не считает их лишними. Политика
-- 0179 ждала ключ в папке организации — заменяется; таблица до этапа 3 пуста (снимки пишет только он).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
DROP POLICY request_shots_same_request ON request_shots;
--> statement-breakpoint
CREATE POLICY request_shots_same_request ON request_shots AS RESTRICTIVE FOR INSERT TO buhuchet_app
  WITH CHECK (
    storage_key LIKE ('platform/requests/' || org_id::text || '/%')
    AND (message_id IS NULL OR EXISTS (
      SELECT 1 FROM request_messages m
      WHERE m.id = request_shots.message_id AND m.request_id = request_shots.request_id
        AND m.org_id = request_shots.org_id
    ))
  );
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
