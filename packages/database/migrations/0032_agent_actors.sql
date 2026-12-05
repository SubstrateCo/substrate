-- Every agent gets its actor when it is created. Create the actor of each agent that has none.
WITH "missing" AS MATERIALIZED (
  SELECT uuidv7() AS "entity_id", "user_agents"."organization_id", "user_agents"."id" AS "user_agent_id"
  FROM "user_agents"
  WHERE NOT EXISTS (
    SELECT 1 FROM "actors"
    WHERE "actors"."organization_id" = "user_agents"."organization_id"
      AND "actors"."user_agent_id" = "user_agents"."id"
  )
), "created_entities" AS (
  INSERT INTO "entities" ("entity_id", "organization_id", "entity_type", "access_entity_id")
  SELECT "entity_id", "organization_id", 'actor', "entity_id" FROM "missing"
)
INSERT INTO "actors" ("entity_id", "organization_id", "type", "user_agent_id")
SELECT "entity_id", "organization_id", 'agent', "user_agent_id" FROM "missing";
