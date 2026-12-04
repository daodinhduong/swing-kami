ALTER TABLE "swing_sessions" ADD COLUMN "video_object_key" varchar(512);--> statement-breakpoint
ALTER TABLE "swing_sessions" ADD COLUMN "video_duration_ms" integer;--> statement-breakpoint
ALTER TABLE "swing_sessions" ADD COLUMN "video_size_bytes" integer;--> statement-breakpoint
ALTER TABLE "swing_sessions" ADD COLUMN "video_mime_type" varchar(64);