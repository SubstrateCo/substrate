ALTER TABLE "stored_files" ADD COLUMN "uploaded_by_actor_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_file_upload_actor_fk" FOREIGN KEY ("organization_id","uploaded_by_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;
