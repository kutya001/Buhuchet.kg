-- Выпуск идёт одной транзакцией: ограничение берёт ACCESS EXCLUSIVE, долго не ждём.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "dict_change_requests" ADD COLUMN "added_link" jsonb;--> statement-breakpoint
ALTER TABLE "dict_change_requests" ADD CONSTRAINT "dict_change_requests_added_link_check" CHECK ("dict_change_requests"."added_link" is null or (jsonb_typeof("dict_change_requests"."added_link") = 'object' and octet_length("dict_change_requests"."added_link"::text) <= 1000));
