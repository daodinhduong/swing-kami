ALTER TABLE "swing_frames" ALTER COLUMN "phase" SET DATA TYPE text;--> statement-breakpoint
DELETE FROM "swing_frames" WHERE "phase" = 'p6_delivery';--> statement-breakpoint
UPDATE "swing_frames" SET "phase" = CASE "phase"
  WHEN 'p3_halfway_back' THEN 'p3_backswing'
  WHEN 'p5_transition' THEN 'p5_downswing'
  WHEN 'p7_impact' THEN 'p6_impact'
  ELSE "phase"
END;--> statement-breakpoint
DROP TYPE "public"."swing_phase";--> statement-breakpoint
CREATE TYPE "public"."swing_phase" AS ENUM('p1_address', 'p2_takeaway', 'p3_backswing', 'p4_top', 'p5_downswing', 'p6_impact', 'p7_follow_through', 'p8_finish');--> statement-breakpoint
ALTER TABLE "swing_frames" ALTER COLUMN "phase" SET DATA TYPE "public"."swing_phase" USING "phase"::"public"."swing_phase";
