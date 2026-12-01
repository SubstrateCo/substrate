ALTER TABLE `memories` ADD `sources` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
UPDATE `memories`
SET `sources` = json_array(json_object(
  'memoryId', NULL,
  'turnId', `origin_turn_id`,
  'conversationId', `origin_conversation_id`,
  'threadId', `origin_thread_id`,
  'private', json(CASE WHEN `origin_private` = 1 THEN 'true' ELSE 'false' END)
))
WHERE `origin_turn_id` IS NOT NULL
   OR `origin_conversation_id` IS NOT NULL
   OR `origin_thread_id` IS NOT NULL;
