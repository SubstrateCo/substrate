ALTER TABLE `memories` ADD `origin_private` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `turn_runs` ADD `memory_cursor` integer;