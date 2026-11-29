CREATE TABLE `agent_mcp_connections` (
	`organization_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `agent_id`, `connection_id`),
	FOREIGN KEY (`organization_id`,`connection_id`) REFERENCES `mcp_connections`(`organization_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `mcp_connections` (
	`organization_id` text NOT NULL,
	`id` text NOT NULL,
	`config` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `mcp_secrets` (
	`organization_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`name` text NOT NULL,
	`ciphertext` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `connection_id`, `name`),
	FOREIGN KEY (`organization_id`,`connection_id`) REFERENCES `mcp_connections`(`organization_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- Each existing per-agent server becomes a connection used by that agent. A server ID that more
-- than one agent used gets a numbered suffix so every connection keeps its own settings.
CREATE TEMP TABLE `mcp_server_moves` AS
SELECT
	`organization_id`,
	`agent_id`,
	CASE
		WHEN COUNT(*) OVER (PARTITION BY `organization_id`, `id`) = 1 THEN `id`
		ELSE substr(`id`, 1, 120) || '-' || ROW_NUMBER() OVER (PARTITION BY `organization_id`, `id` ORDER BY `created_at`, `agent_id`)
	END AS `connection_id`,
	CASE `transport`
		WHEN 'stdio' THEN json_object(
			'name', `name`, 'transport', 'stdio', 'command', `command`, 'args', json(`args`),
			'environment', json(`environment`), 'secretEnvironment', json('[]'),
			'auth', json_object('type', 'none'))
		ELSE json_object(
			'name', `name`, 'transport', 'http', 'url', `url`, 'headers', json('{}'),
			'secretHeaders', json('[]'), 'auth', json_object('type', 'none'))
	END AS `config`,
	`created_at`,
	`updated_at`
FROM `agent_mcp_servers`;
--> statement-breakpoint
INSERT INTO `mcp_connections` (`organization_id`, `id`, `config`, `created_at`, `updated_at`)
SELECT `organization_id`, `connection_id`, json_set(`config`, '$.id', `connection_id`), `created_at`, `updated_at`
FROM `mcp_server_moves`;
--> statement-breakpoint
INSERT INTO `agent_mcp_connections` (`organization_id`, `agent_id`, `connection_id`, `created_at`)
SELECT `organization_id`, `agent_id`, `connection_id`, `created_at` FROM `mcp_server_moves`;
--> statement-breakpoint
DROP TABLE `mcp_server_moves`;
