CREATE TYPE "public"."camera_view" AS ENUM('face_on', 'dtl');--> statement-breakpoint
CREATE TYPE "public"."club_type" AS ENUM('driver', 'wood_3', 'wood_5', 'hybrid', 'iron_4', 'iron_5', 'iron_6', 'iron_7', 'iron_8', 'iron_9', 'pw', 'sw', 'lw');--> statement-breakpoint
CREATE TYPE "public"."gender" AS ENUM('male', 'female', 'other');--> statement-breakpoint
CREATE TYPE "public"."grade_tier" AS ENUM('needs_improvement', 'developing', 'good', 'excellent');--> statement-breakpoint
CREATE TYPE "public"."handedness" AS ENUM('right', 'left');--> statement-breakpoint
CREATE TYPE "public"."language" AS ENUM('vi', 'ja', 'en');--> statement-breakpoint
CREATE TYPE "public"."skill_level" AS ENUM('beginner', 'intermediate', 'advanced');--> statement-breakpoint
CREATE TYPE "public"."swing_phase" AS ENUM('address', 'backswing', 'top', 'impact', 'finish');--> statement-breakpoint
CREATE TABLE "player_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"device_id" varchar(128) NOT NULL,
	"gender" "gender" NOT NULL,
	"age" integer NOT NULL,
	"height_cm" real NOT NULL,
	"weight_kg" real NOT NULL,
	"handedness" "handedness" DEFAULT 'right' NOT NULL,
	"skill_level" "skill_level" DEFAULT 'beginner' NOT NULL,
	"injuries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"preferred_lang" "language" DEFAULT 'vi' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "swing_frames" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"phase" "swing_phase" NOT NULL,
	"timestamp_ms" integer NOT NULL,
	"object_key" varchar(512) NOT NULL,
	"landmarks_2d" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "swing_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"club_type" "club_type" NOT NULL,
	"camera_view" "camera_view" NOT NULL,
	"goal_or_issue" varchar(64),
	"scoring_version" varchar(16) DEFAULT 'v1.0' NOT NULL,
	"total_score" real NOT NULL,
	"grade_tier" "grade_tier" NOT NULL,
	"swing_data" jsonb NOT NULL,
	"scores" jsonb NOT NULL,
	"occlusion_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"advice_vi" jsonb,
	"advice_ja" jsonb,
	"advice_source" varchar(32) DEFAULT 'rule_based' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" varchar(255) NOT NULL,
	"preferred_lang" "language" DEFAULT 'vi' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "player_profiles" ADD CONSTRAINT "player_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swing_frames" ADD CONSTRAINT "swing_frames_session_id_swing_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."swing_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swing_sessions" ADD CONSTRAINT "swing_sessions_profile_id_player_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."player_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "player_profiles_device_id_idx" ON "player_profiles" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "player_profiles_user_id_idx" ON "player_profiles" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "swing_frames_session_phase_idx" ON "swing_frames" USING btree ("session_id","phase");--> statement-breakpoint
CREATE INDEX "swing_sessions_profile_created_idx" ON "swing_sessions" USING btree ("profile_id","created_at");--> statement-breakpoint
CREATE INDEX "swing_sessions_club_type_idx" ON "swing_sessions" USING btree ("club_type");