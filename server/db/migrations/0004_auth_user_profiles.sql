ALTER TABLE "player_profiles" DROP CONSTRAINT IF EXISTS "player_profiles_user_id_users_id_fk";
--> statement-breakpoint
DROP INDEX IF EXISTS "player_profiles_device_id_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "player_profiles_user_id_idx";--> statement-breakpoint
ALTER TABLE "player_profiles" ALTER COLUMN "device_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "player_profiles" ADD CONSTRAINT "player_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "player_profiles_user_id_idx" ON "player_profiles" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "swing_sessions" DROP COLUMN IF EXISTS "video_object_key";--> statement-breakpoint
ALTER TABLE "swing_sessions" DROP COLUMN IF EXISTS "video_duration_ms";--> statement-breakpoint
ALTER TABLE "swing_sessions" DROP COLUMN IF EXISTS "video_size_bytes";--> statement-breakpoint
ALTER TABLE "swing_sessions" DROP COLUMN IF EXISTS "video_mime_type";