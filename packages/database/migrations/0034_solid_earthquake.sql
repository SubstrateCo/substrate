ALTER TABLE "messaging_sharing_events" DROP CONSTRAINT "messaging_sharing_events_invitation_id_messaging_invitations_id_fk";
--> statement-breakpoint
DROP INDEX "messaging_sharing_event_invitation_idx";--> statement-breakpoint
ALTER TABLE "messaging_sharing_events" DROP COLUMN "invitation_id";--> statement-breakpoint
DROP TABLE "messaging_invitations";
