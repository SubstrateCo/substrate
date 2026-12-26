-- Apply and commit this migration before deploying 0115_custom_tables.
-- PostgreSQL cannot use newly added enum labels in the transaction that adds them.
ALTER TYPE "public"."entity_type" ADD VALUE 'table';--> statement-breakpoint
ALTER TYPE "public"."entity_type" ADD VALUE 'table_row';
