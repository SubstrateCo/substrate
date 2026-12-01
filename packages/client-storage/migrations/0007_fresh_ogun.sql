CREATE TABLE `memories` (
	`id` text NOT NULL,
	`organization_id` text NOT NULL,
	`user_agent_id` text NOT NULL,
	`scope_key` text NOT NULL,
	`scope_kind` text NOT NULL,
	`scope_id` text,
	`text` text NOT NULL,
	`expires_at` integer,
	`origin_turn_id` text,
	`origin_conversation_id` text,
	`origin_thread_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`organization_id`, `user_agent_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `memories_scope` ON `memories` (`organization_id`,`user_agent_id`,`scope_key`);--> statement-breakpoint
CREATE TABLE `memory_reflections` (
	`organization_id` text NOT NULL,
	`user_agent_id` text NOT NULL,
	`through` text NOT NULL,
	`reflected_at` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `user_agent_id`)
);
--> statement-breakpoint
ALTER TABLE `native_sessions` ADD `memory_cursor` integer;