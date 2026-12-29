DO $$
DECLARE
  recipient name := public.workspace_runtime_role();
BEGIN
  IF recipient IS NULL THEN RETURN; END IF;
  EXECUTE format('GRANT SELECT, INSERT ON TABLE public.inbox_zero_configs, public.inbox_zero_sources TO %I', recipient);
  EXECUTE format('GRANT UPDATE (revision, default_view) ON TABLE public.inbox_zero_configs TO %I', recipient);
  EXECUTE format('GRANT DELETE ON TABLE public.inbox_zero_sources TO %I', recipient);
END
$$;
