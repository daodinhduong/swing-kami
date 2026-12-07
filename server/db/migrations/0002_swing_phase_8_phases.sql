ALTER TABLE "swing_frames" ALTER COLUMN "phase" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."swing_phase";--> statement-breakpoint
CREATE TYPE "public"."swing_phase" AS ENUM('p1_address', 'p2_takeaway', 'p3_halfway_back', 'p4_top', 'p5_transition', 'p6_delivery', 'p7_impact', 'p8_finish');--> statement-breakpoint
ALTER TABLE "swing_frames" ALTER COLUMN "phase" SET DATA TYPE "public"."swing_phase" USING "phase"::"public"."swing_phase";