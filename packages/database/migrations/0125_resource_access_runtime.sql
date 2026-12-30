DO $$
DECLARE
  recipient name := public.workspace_runtime_role();
BEGIN
  IF recipient IS NULL THEN RETURN; END IF;
  EXECUTE format('GRANT UPDATE (workspace_level) ON TABLE public.entities TO %I', recipient);
END
$$;
