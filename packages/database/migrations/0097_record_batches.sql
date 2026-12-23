-- Earlier unattended-work policy could propose ordinary record writes. Retired single-record
-- calls must expire, not be rewritten into batches the owner has not approved. Both native and
-- external proposals use agent_requests. Keep decided requests and replay receipts as history.
UPDATE "agent_requests"
SET "status" = 'expired', "resolved_at" = now()
WHERE "kind" = 'proposal'
  AND "status" = 'pending'
  AND (
    "proposed_action" ->> 'tool' IN (
      'create_company', 'update_company', 'create_contact', 'update_contact',
      'create_interaction', 'update_interaction', 'create_project', 'update_project',
      'create_task', 'update_task', 'archive_record'
    )
    -- update_tasks keeps its name, but new batches identify each task with recordId.
    OR (
      "proposed_action" ->> 'tool' = 'update_tasks'
      AND jsonb_typeof("proposed_action" -> 'input' -> 'updates') = 'array'
      AND "proposed_action" @? '$.input.updates[*].taskId'
      AND NOT ("proposed_action" @? '$.input.updates[*].recordId')
    )
  );--> statement-breakpoint

-- Keep published versions immutable. As with the get_record migration, replace only
-- direct calls in script code, not labels, comments, strings or regular expressions.
-- Wrappers evaluate arbitrary input expressions once and keep the old result shape.
CREATE FUNCTION pg_temp.record_batch_script(body text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  result text := '';
  i integer := 1;
  start_at integer;
  quote text;
  ch text;
  matched text[];
  tool text;
  batch_tool text;
  field text;
  in_class boolean;
BEGIN
  WHILE i <= length(body) LOOP
    ch := substr(body, i, 1);
    IF ch IN ('''', '"', '`') THEN
      -- Template interpolation needs a JavaScript parser; leave the whole literal alone.
      quote := ch;
      start_at := i;
      i := i + 1;
      WHILE i <= length(body) LOOP
        ch := substr(body, i, 1);
        i := i + 1;
        IF ch = chr(92) THEN i := i + 1;
        ELSIF ch = quote THEN EXIT;
        END IF;
      END LOOP;
      result := result || substr(body, start_at, i - start_at);
    ELSIF substr(body, i, 2) = '//' THEN
      start_at := i;
      WHILE i <= length(body) AND substr(body, i, 1) <> chr(10) LOOP i := i + 1; END LOOP;
      result := result || substr(body, start_at, i - start_at);
    ELSIF substr(body, i, 2) = '/*' THEN
      start_at := i;
      i := i + 2;
      WHILE i <= length(body) AND substr(body, i, 2) <> '*/' LOOP i := i + 1; END LOOP;
      i := least(i + 2, length(body) + 1);
      result := result || substr(body, start_at, i - start_at);
    ELSIF ch = '/' AND (
      right(rtrim(substr(body, 1, i - 1)), 1) IN ('', '(', '=', ':', ',', '[', '!', '&', '|', '?', '{', '}', ';', '>')
      OR substr(body, 1, i - 1) ~ '\m(return|throw|case)[[:space:]]*$'
    ) THEN
      start_at := i;
      i := i + 1;
      in_class := false;
      WHILE i <= length(body) LOOP
        ch := substr(body, i, 1);
        i := i + 1;
        IF ch = chr(92) THEN i := i + 1;
        ELSIF ch = '[' THEN in_class := true;
        ELSIF ch = ']' THEN in_class := false;
        ELSIF ch = '/' AND NOT in_class THEN EXIT;
        END IF;
      END LOOP;
      result := result || substr(body, start_at, i - start_at);
    ELSE
      matched := NULL;
      IF ch = 's' AND (i = 1 OR substr(body, i - 1, 1) !~ '[[:alnum:]_$]')
        AND right(rtrim(substr(body, 1, i - 1)), 1) <> '.' THEN
        matched := regexp_match(substr(body, i),
          '^(substrate[[:space:]]*\.[[:space:]]*(create_company|update_company|create_contact|update_contact|create_interaction|update_interaction|create_project|update_project|create_task|update_task|update_tasks|archive_record|list_tables|query_table_rows|list_responsible_records|list_contacts|list_companies|list_interactions)[[:space:]]*)\(');
      END IF;
      IF matched IS NOT NULL THEN
        tool := matched[2];
        IF tool = 'list_tables' THEN
          result := result || '((input = {}) => substrate.list_tables(input).then(result => ({ tables: result.items })))';
        ELSIF tool = 'query_table_rows' THEN
          result := result || '((input) => substrate.query_table_rows(input).then(({ items, ...page }) => ({ rows: items, ...page })))';
        ELSIF tool = 'list_responsible_records' THEN
          result := result || '(({ after, ...input } = {}) => substrate.list_responsible_records({ ...input, cursor: after }))';
        ELSIF tool IN ('list_contacts', 'list_companies') THEN
          result := result || '(({ search, ...input } = {}) => substrate.' || tool || '({ ...input, query: search }))';
        ELSIF tool = 'list_interactions' THEN
          result := result || '(({ entityId, search, ...input } = {}) => substrate.list_interactions({ ...input, recordId: entityId, query: search }))';
        ELSIF tool = 'update_tasks' THEN
          result := result || '(({ requestId, updates }) => substrate.update_tasks({ requestId, updates: updates.map(({ taskId, changes }) => ({ recordId: taskId, changes })) }).then(result => ({ tasks: result.records.map(record => record.detail) })))';
        ELSIF tool = 'archive_record' THEN
          -- archive_records no longer returns the type; preserve it from an authorized read.
          result := result || '(({ requestId, recordId, archived }) => substrate.get_record({ recordId }).then(record => substrate.archive_records({ requestId, recordIds: [recordId], archived }).then(result => ({ recordId, type: record.type, archived: result.archived }))))';
        ELSE
          batch_tool := CASE tool
            WHEN 'create_company' THEN 'create_companies'
            WHEN 'update_company' THEN 'update_companies'
            ELSE tool || 's' END;
          IF tool LIKE 'create_%' THEN
            result := result || '(({ requestId, ...record }) => substrate.' || batch_tool
              || '({ requestId, records: [record] }).then(result => result.records[0].detail))';
          ELSIF tool IN ('update_project', 'update_task') THEN
            field := CASE tool WHEN 'update_project' THEN 'projectId' ELSE 'taskId' END;
            result := result || '(({ requestId, ' || field || ', changes }) => substrate.'
              || batch_tool || '({ requestId, updates: [{ recordId: ' || field
              || ', changes }] }).then(result => result.records[0].detail))';
          ELSE
            result := result || '(({ requestId, entityId, ...changes }) => substrate.'
              || batch_tool || '({ requestId, updates: [{ recordId: entityId, changes }] }).then(result => result.records[0].detail))';
          END IF;
        END IF;
        i := i + length(matched[1]);
      ELSE
        result := result || ch;
        i := i + 1;
      END IF;
    END IF;
  END LOOP;
  RETURN result;
END $$;--> statement-breakpoint
DO $$
DECLARE
  current_row record;
  action record;
  definition jsonb;
BEGIN
  FOR current_row IN
    SELECT versions.*
    FROM interface_versions versions
    JOIN interfaces ON interfaces.organization_id = versions.organization_id
      AND interfaces.entity_id = versions.interface_entity_id
      AND interfaces.current_version = versions.version
  LOOP
    definition := current_row.definition;
    IF jsonb_typeof(definition #> '{scripts,load}') = 'string' THEN
      definition := jsonb_set(definition, '{scripts,load}',
        to_jsonb(pg_temp.record_batch_script(definition #>> '{scripts,load}')));
    END IF;
    FOR action IN SELECT key, value
      FROM jsonb_each(coalesce(definition #> '{scripts,actions}', '{}'::jsonb))
      WHERE jsonb_typeof(value) = 'string'
    LOOP
      definition := jsonb_set(definition, ARRAY['scripts', 'actions', action.key],
        to_jsonb(pg_temp.record_batch_script(action.value #>> '{}')));
    END LOOP;
    IF definition <> current_row.definition THEN
      INSERT INTO interface_versions
        (organization_id, interface_entity_id, version, definition, actor_entity_id)
      VALUES (current_row.organization_id, current_row.interface_entity_id,
        current_row.version + 1, definition, current_row.actor_entity_id);
      UPDATE interfaces SET current_version = current_row.version + 1
      WHERE organization_id = current_row.organization_id AND entity_id = current_row.interface_entity_id;
      UPDATE entities SET updated_at = now()
      WHERE organization_id = current_row.organization_id AND entity_id = current_row.interface_entity_id;
    END IF;
  END LOOP;
END $$;--> statement-breakpoint
DROP FUNCTION pg_temp.record_batch_script(text);
