DO $$
DECLARE
  recipient name := public.workspace_runtime_role();
BEGIN
  IF recipient IS NULL THEN RETURN; END IF;
  EXECUTE format('GRANT SELECT, INSERT ON TABLE public.interfaces, public.interface_versions TO %I', recipient);
  EXECUTE format('GRANT UPDATE (description, current_version) ON TABLE public.interfaces TO %I', recipient);
END
$$;
