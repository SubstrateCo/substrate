-- Recover attached uploads that never received a Files record. Existing file records,
-- attachment IDs, stored-file IDs and conversation access remain unchanged.
CREATE TEMP TABLE attachment_file_backfill ON COMMIT DROP AS
WITH attached AS (
  SELECT a.file_organization_id AS organization_id, a.file_id, a.added_by_actor_entity_id
  FROM message_attachments a
  JOIN messaging_messages m ON m.id = a.message_id AND m.conversation_id = a.conversation_id
  WHERE m.deleted_at IS NULL
  UNION
  SELECT a.file_organization_id, a.file_id, a.added_by_actor_entity_id
  FROM entity_attachments a
  JOIN entities e ON e.organization_id = a.organization_id AND e.entity_id = a.entity_id
  WHERE e.deleted_at IS NULL
), candidates AS (
  SELECT DISTINCT ON (s.id)
    s.id AS file_id, s.organization_id, s.filename, s.created_at,
    COALESCE(s.uploaded_by_actor_entity_id, uploader.entity_id, a.added_by_actor_entity_id) AS creator_id
  FROM stored_files s
  JOIN attached a ON a.organization_id = s.organization_id AND a.file_id = s.id
  LEFT JOIN actors uploader ON uploader.organization_id = s.organization_id
    AND uploader.type = 'human' AND uploader.user_id = s.uploaded_by
  WHERE s.purpose = 'file'
    AND NOT EXISTS (
      SELECT 1 FROM library_files l
      WHERE l.organization_id = s.organization_id AND l.stored_file_id = s.id
    )
  ORDER BY s.id, a.added_by_actor_entity_id
)
SELECT c.*, gen_random_uuid() AS entity_id,
  CASE WHEN creator.type = 'human' THEN creator.entity_id ELSE owner.entity_id END AS owner_id,
  CASE WHEN cleaned.name IN ('', '.', '..') THEN 'Attachment' ELSE cleaned.name END AS title
FROM candidates c
JOIN actors creator ON creator.organization_id = c.organization_id AND creator.entity_id = c.creator_id
LEFT JOIN user_agents agent ON agent.organization_id = creator.organization_id AND agent.id = creator.user_agent_id
LEFT JOIN actors owner ON owner.organization_id = creator.organization_id
  AND owner.type = 'human' AND owner.user_id = agent.user_id
CROSS JOIN LATERAL (
  SELECT left(btrim(regexp_replace(c.filename, '[\\/[:cntrl:]]', '_', 'g')), 255) AS name
) cleaned
WHERE creator.type = 'human' OR owner.entity_id IS NOT NULL;
--> statement-breakpoint
INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id, title,
  created_by_actor_entity_id, created_at)
SELECT organization_id, entity_id, 'file', entity_id, title, creator_id, created_at
FROM attachment_file_backfill;
--> statement-breakpoint
INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
SELECT organization_id, entity_id, owner_id, 'owner' FROM attachment_file_backfill;
--> statement-breakpoint
INSERT INTO library_files (organization_id, entity_id, stored_file_id)
SELECT organization_id, entity_id, file_id FROM attachment_file_backfill;
--> statement-breakpoint
-- Keep the earliest same-workspace source. Cross-workspace conversations retain
-- their attachment boundary and are not turned into workspace record references.
INSERT INTO message_entity_references (organization_id, conversation_id, message_id,
  entity_id, entity_type, purpose, created_by_actor_entity_id)
SELECT DISTINCT ON (b.entity_id)
  b.organization_id, a.conversation_id, a.message_id, b.entity_id, 'file', 'source',
  a.added_by_actor_entity_id
FROM attachment_file_backfill b
JOIN message_attachments a ON a.file_organization_id = b.organization_id AND a.file_id = b.file_id
JOIN messaging_messages m ON m.conversation_id = a.conversation_id AND m.id = a.message_id
JOIN messaging_conversations c ON c.id = a.conversation_id AND c.organization_id = b.organization_id
WHERE m.deleted_at IS NULL
ORDER BY b.entity_id, m.created_at, m.id;
--> statement-breakpoint
DROP TABLE attachment_file_backfill;
