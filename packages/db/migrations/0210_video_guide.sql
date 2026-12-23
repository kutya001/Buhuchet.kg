ALTER TABLE "videos" ADD COLUMN "chapters" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "cues" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "guide_check" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_guide_check" CHECK (case when jsonb_typeof("videos"."chapters") = 'array' and jsonb_typeof("videos"."cues") = 'array' then jsonb_array_length("videos"."chapters") <= 60 and jsonb_array_length("videos"."cues") <= 3000 else false end);