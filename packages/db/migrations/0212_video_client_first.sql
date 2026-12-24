-- Версия 220 (решение заказчика 24.12.2026): видео для контрагентов в «Помощи» на их странице и видео
-- при первом входе. Таблица маленькая (десятки строк), проверки читают её целиком.
-- Откат сайта: прежняя версия с этой базой работает, но не знает новых значений — сначала видео «client»
-- перевести в «adm» и очистить `first_login` (docs/deploy.md, «Откат версии»). Откат базы — новой миграцией:
-- UPDATE videos SET audience = 'adm' WHERE audience = 'client'; убрать политику `videos_client_page_read` и
-- проверки `videos_client_check`, `videos_first_login_check`; вернуть `videos_audience_check` ('all', 'adm') и
-- тело `app.video_guest_add` из 0106; DROP COLUMN first_login.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "videos" DROP CONSTRAINT "videos_audience_check";--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "first_login" text;--> statement-breakpoint
CREATE UNIQUE INDEX "videos_first_login_uq" ON "videos" USING btree ("first_login");--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_first_login_check" CHECK ("videos"."first_login" is null or ("videos"."first_login" in ('owner', 'staff') and "videos"."audience" = 'all' and "videos"."status" = 'published' and "videos"."deleted_at" is null));--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_client_check" CHECK ("videos"."audience" <> 'client' or ("videos"."kind" = 'pres' and "videos"."module" is null and "videos"."article" is null and not "videos"."landing"));--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_audience_check" CHECK ("videos"."audience" in ('all', 'client', 'adm'));--> statement-breakpoint
CREATE POLICY "videos_client_page_read" ON "videos" AS PERMISSIVE FOR SELECT TO "buhuchet_app" USING ("videos"."audience" = 'client' and "videos"."status" = 'published' and not "videos"."off" and "videos"."deleted_at" is null and app.current_org_id() is not null and app.current_user_id() is null);--> statement-breakpoint
-- «Витрина данных» Админки читает `videos` по столбцам (0166): новый — тоже.
GRANT SELECT (first_login) ON TABLE public.videos TO buhuchet_dm_admin;--> statement-breakpoint
-- Просмотры без имён (0106) считают ещё и видео для контрагентов: только в контексте страницы контрагента
-- (организация есть, пользователя нет). Видео лендинга — как было, из любого контекста.
CREATE OR REPLACE FUNCTION app.video_guest_add(p_id text, p_start boolean, p_pct real)
  RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH ok AS (
      SELECT v.id FROM public.videos v
      WHERE v.id = p_id AND v.status = 'published' AND NOT v.off AND v.deleted_at IS NULL
        AND ((v.landing AND v.audience = 'all')
          OR (v.audience = 'client' AND app.current_org_id() IS NOT NULL
            AND app.current_user_id() IS NULL))
    ), done AS (
      INSERT INTO public.video_guest_stats AS g (video_id, starts, pct_sum)
        SELECT ok.id, CASE WHEN p_start THEN 1 ELSE 0 END,
          CASE WHEN p_start THEN 0 ELSE least(100, greatest(0, coalesce(p_pct, 0))) END
        FROM ok
      ON CONFLICT (video_id) DO UPDATE SET
        starts = g.starts + excluded.starts,
        pct_sum = g.pct_sum + excluded.pct_sum
      RETURNING 1
    )
    SELECT exists (SELECT 1 FROM done)
  $$;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
