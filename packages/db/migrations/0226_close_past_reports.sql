-- «Закрыть прошлые отчёты» (версия 229, Р1–Р5): владелец отмечает просроченные отчёты сданными и оплаченными без
-- суммы, оплаты и проверки. Отметка — в самой строке отчёта; прежние строки не меняются (все столбцы — с пустым
-- значением по умолчанию, таблица не переписывается).
-- closed_paid — часть «Оплачено» без операции с деньгами. Пока closed_pay, её ведёт триггер: меняется сумма или
-- свои оплаты — отчёт остаётся оплаченным полностью (прототип report-past.js, clTop).
-- У уточнённой версии closed_paid перешла без closed_pay: сняли или уменьшили её оплату — часть не больше «Оплачено».
-- Время: 200 000 строк reports — около 0,25 с (столбцы с постоянным значением, индекс по пустой части таблицы).
-- Откат — новой миграцией, по порядку: снять триггер и функцию; снять обе проверки; paid = paid - closed_paid у всех
-- с closed_paid > 0; status = closed_from у closed_submit; удалить столбцы.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "closed_by" uuid;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "closed_why" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "closed_submit" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "closed_pay" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "closed_from" text;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "closed_paid" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reports_closed_idx" ON "reports" USING btree ("org_id") WHERE "reports"."closed_at" is not null;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_closed_paid_check" CHECK ("reports"."closed_paid" >= 0 and "reports"."closed_paid" <= "reports"."paid");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_closed_check" CHECK (case when "reports"."closed_at" is null then not "reports"."closed_submit" and not "reports"."closed_pay" and "reports"."closed_from" is null else "reports"."closed_submit" or "reports"."closed_pay" end);--> statement-breakpoint
CREATE FUNCTION app.reports_closed_paid() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  own bigint := greatest(0, NEW.paid - NEW.closed_paid);
BEGIN
  IF NOT NEW.closed_pay THEN
    NEW.closed_paid := greatest(0, NEW.paid);
    RETURN NEW;
  END IF;
  NEW.closed_paid := greatest(0, coalesce(NEW.amount, 0) - own);
  NEW.paid := own + NEW.closed_paid;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER reports_closed_paid BEFORE UPDATE OF amount, paid, closed_pay ON public.reports
  FOR EACH ROW WHEN (NEW.closed_pay OR NEW.closed_paid > NEW.paid) EXECUTE FUNCTION app.reports_closed_paid();
--> statement-breakpoint
-- «Витрина данных»: у таблицы права по столбцам (секретные закрыты), новые столбцы открываются явно.
GRANT SELECT (closed_at, closed_by, closed_why, closed_submit, closed_pay, closed_from, closed_paid)
  ON TABLE public.reports TO buhuchet_dm_admin, buhuchet_dm_org;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
