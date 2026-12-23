SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "chapters" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "cues" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "guide_check" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_guide_check" CHECK (case when jsonb_typeof("videos"."chapters") = 'array' and jsonb_typeof("videos"."cues") = 'array' then jsonb_array_length("videos"."chapters") <= 60 and jsonb_array_length("videos"."cues") <= 3000 else false end);--> statement-breakpoint
-- «Витрина данных» Админки читает `videos` по столбцам (0166): новые — тоже.
GRANT SELECT (chapters, cues, guide_check) ON TABLE public.videos TO buhuchet_dm_admin;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
