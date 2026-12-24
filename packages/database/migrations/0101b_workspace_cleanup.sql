CREATE OR REPLACE FUNCTION public.drop_workspace_schema() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.schema_name <> public.workspace_schema_name(OLD.organization_id) OR NOT EXISTS (
    SELECT FROM pg_namespace WHERE nspname = OLD.schema_name AND nspowner = current_user::regrole
  ) THEN
    RAISE EXCEPTION 'Invalid workspace binding';
  END IF;

  -- Drop the pair together so their internal foreign keys are allowed. External dependencies
  -- or any remaining schema objects must abort the entire binding deletion.
  EXECUTE format('DROP TABLE %1$I.tasks, %1$I.projects RESTRICT', OLD.schema_name);
  EXECUTE format('DROP SCHEMA %I RESTRICT', OLD.schema_name);
  RETURN OLD;
END
$$;
