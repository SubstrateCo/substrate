-- Keep the lowest-ID agent's name in each group. Reserve every existing live name
-- while choosing suffixes, including names such as "Jarvis 2" that already exist.
DO $$
DECLARE
  whitespace constant text := U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
  duplicate record;
  suffix integer;
  candidate text;
BEGIN
  FOR duplicate IN
    SELECT id, organization_id, name
    FROM (
      SELECT id, organization_id, name,
        row_number() OVER (
          PARTITION BY organization_id, lower(btrim(name, whitespace)) ORDER BY id
        ) AS position
      FROM user_agents WHERE deleted_at IS NULL
    ) ranked
    WHERE position > 1
    ORDER BY organization_id, id
  LOOP
    suffix := 2;
    LOOP
      candidate := left(btrim(duplicate.name, whitespace), 200 - length(suffix::text) - 1)
        || ' ' || suffix::text;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM user_agents
        WHERE organization_id = duplicate.organization_id
          AND deleted_at IS NULL
          AND lower(btrim(name, whitespace)) = lower(candidate)
      );
      suffix := suffix + 1;
    END LOOP;
    UPDATE user_agents SET name = candidate WHERE id = duplicate.id;
  END LOOP;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX "user_agents_workspace_name_unique" ON "user_agents" USING btree ("organization_id",lower(btrim("name", U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff'))) WHERE "user_agents"."deleted_at" IS NULL;
