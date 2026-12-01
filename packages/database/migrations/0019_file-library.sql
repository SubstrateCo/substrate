CREATE TABLE "file_folders" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS ('file_folder'::entity_type) STORED NOT NULL,
	"parent_folder_entity_id" uuid,
	CONSTRAINT "file_folders_org_entity_unique" UNIQUE("organization_id","entity_id"),
	CONSTRAINT "file_folder_not_self" CHECK ("file_folders"."parent_folder_entity_id" <> "file_folders"."entity_id")
);
--> statement-breakpoint
CREATE TABLE "library_files" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS ('file'::entity_type) STORED NOT NULL,
	"parent_folder_entity_id" uuid,
	"stored_file_id" uuid NOT NULL,
	"file_purpose" text DEFAULT 'file' NOT NULL,
	CONSTRAINT "library_files_org_entity_unique" UNIQUE("organization_id","entity_id"),
	CONSTRAINT "library_file_purpose" CHECK ("library_files"."file_purpose" = 'file')
);
--> statement-breakpoint
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_organization_id_parent_folder_entity_id_file_folders_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","parent_folder_entity_id") REFERENCES "public"."file_folders"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_files" ADD CONSTRAINT "library_files_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_files" ADD CONSTRAINT "library_files_organization_id_parent_folder_entity_id_file_folders_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","parent_folder_entity_id") REFERENCES "public"."file_folders"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_files" ADD CONSTRAINT "library_files_organization_id_stored_file_id_file_purpose_stored_files_organization_id_id_purpose_fk" FOREIGN KEY ("organization_id","stored_file_id","file_purpose") REFERENCES "public"."stored_files"("organization_id","id","purpose") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "file_folders_parent_idx" ON "file_folders" USING btree ("organization_id","parent_folder_entity_id");--> statement-breakpoint
CREATE INDEX "library_files_parent_idx" ON "library_files" USING btree ("organization_id","parent_folder_entity_id");--> statement-breakpoint
CREATE INDEX "library_files_stored_idx" ON "library_files" USING btree ("stored_file_id");
