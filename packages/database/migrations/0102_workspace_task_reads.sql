-- These queries resolve the workspace from each session or membership inside one statement.
CREATE FUNCTION public.workspace_task_status(org_id text, task_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE STRICT SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  result text;
BEGIN
  EXECUTE format(
    'SELECT status FROM %I.tasks WHERE organization_id = $1 AND entity_id = $2',
    'ws_' || left(encode(sha256(convert_to(org_id, 'UTF8')), 'hex'), 60)
  ) INTO result USING org_id, task_id;
  RETURN result;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.workspace_due_tasks(org_id text, actor_id uuid, today date)
RETURNS TABLE(entity_id uuid, project_entity_id uuid)
LANGUAGE plpgsql STABLE STRICT SECURITY INVOKER ROWS 10 SET search_path = pg_catalog AS $$
BEGIN
  RETURN QUERY EXECUTE format(
    $query$
      SELECT t.entity_id, t.project_entity_id FROM %I.tasks t
      JOIN public.entities e ON e.organization_id = t.organization_id AND e.entity_id = t.entity_id
      WHERE t.organization_id = $1 AND e.responsible_actor_entity_id = $2
        AND e.deleted_at IS NULL AND e.archived_at IS NULL
        AND t.status NOT IN ('completed', 'canceled') AND t.due_date <= $3
    $query$,
    'ws_' || left(encode(sha256(convert_to(org_id, 'UTF8')), 'hex'), 60)
  ) USING org_id, actor_id, today;
END;
$$;
