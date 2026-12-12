CREATE TABLE `workspace_responses` (
	`key` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`domain` text NOT NULL,
	`etag` text NOT NULL,
	`body` text NOT NULL,
	`digest` text NOT NULL,
	`bytes` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`accessed` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `workspace_responses_org_lru` ON `workspace_responses` (`organization_id`,`accessed`);--> statement-breakpoint
CREATE INDEX `workspace_responses_lru` ON `workspace_responses` (`accessed`);--> statement-breakpoint
CREATE INDEX `workspace_responses_expiry` ON `workspace_responses` (`expires_at`);