CREATE TYPE "public"."risk_immediate_action" AS ENUM('activity_stopped', 'provisional_measure');--> statement-breakpoint
ALTER TABLE "control_measures" ADD COLUMN "deadline_justification" text;--> statement-breakpoint
ALTER TABLE "control_measures" ADD COLUMN "deadline_changed_by" text;--> statement-breakpoint
ALTER TABLE "control_measures" ADD COLUMN "deadline_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD COLUMN "activity_in_progress" boolean;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD COLUMN "immediate_action" "risk_immediate_action";--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD COLUMN "immediate_action_description" text;