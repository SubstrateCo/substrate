ALTER TABLE "meeting_endpoints" ADD COLUMN "microphone_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_endpoints" ADD COLUMN "camera_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_endpoints" ADD COLUMN "screen_enabled" boolean DEFAULT false NOT NULL;