CREATE TYPE "public"."course_status" AS ENUM('complete', 'partial', 'boundary_only', 'verified');--> statement-breakpoint
CREATE TYPE "public"."round_status" AS ENUM('in_progress', 'completed', 'abandoned');--> statement-breakpoint
CREATE TABLE "golf_courses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"osm_id" varchar(64),
	"name" varchar(255) NOT NULL,
	"name_en" varchar(255),
	"country" varchar(8) DEFAULT 'VN' NOT NULL,
	"website" varchar(512),
	"center_lat" real NOT NULL,
	"center_lng" real NOT NULL,
	"bounds" jsonb,
	"status" "course_status" DEFAULT 'boundary_only' NOT NULL,
	"holes_count" integer DEFAULT 0 NOT NULL,
	"greens_count" integer DEFAULT 0 NOT NULL,
	"bunkers_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "golf_courses_osm_id_unique" UNIQUE("osm_id")
);
--> statement-breakpoint
CREATE TABLE "golf_holes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"osm_id" varchar(64),
	"hole_number" integer NOT NULL,
	"par" integer,
	"handicap" integer,
	"tee_point" jsonb,
	"green_center" jsonb,
	"green_polygon" jsonb,
	"hole_line" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "golf_round_holes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"round_id" uuid NOT NULL,
	"hole_id" uuid,
	"hole_number" integer NOT NULL,
	"par" integer,
	"strokes" integer NOT NULL,
	"putts" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "golf_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"status" "round_status" DEFAULT 'in_progress' NOT NULL,
	"total_strokes" integer DEFAULT 0 NOT NULL,
	"total_par" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "player_club_distances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"club_type" "club_type" NOT NULL,
	"carry_yards" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "golf_holes" ADD CONSTRAINT "golf_holes_course_id_golf_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."golf_courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "golf_round_holes" ADD CONSTRAINT "golf_round_holes_round_id_golf_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."golf_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "golf_round_holes" ADD CONSTRAINT "golf_round_holes_hole_id_golf_holes_id_fk" FOREIGN KEY ("hole_id") REFERENCES "public"."golf_holes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "golf_rounds" ADD CONSTRAINT "golf_rounds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "golf_rounds" ADD CONSTRAINT "golf_rounds_course_id_golf_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."golf_courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_club_distances" ADD CONSTRAINT "player_club_distances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "golf_courses_status_idx" ON "golf_courses" USING btree ("status");--> statement-breakpoint
CREATE INDEX "golf_courses_country_idx" ON "golf_courses" USING btree ("country");--> statement-breakpoint
CREATE INDEX "golf_holes_course_num_idx" ON "golf_holes" USING btree ("course_id","hole_number");--> statement-breakpoint
CREATE UNIQUE INDEX "golf_round_holes_round_hole_idx" ON "golf_round_holes" USING btree ("round_id","hole_number");--> statement-breakpoint
CREATE INDEX "golf_rounds_user_started_idx" ON "golf_rounds" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "player_club_distances_user_club_idx" ON "player_club_distances" USING btree ("user_id","club_type");