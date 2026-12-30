DO $$
DECLARE
  recipient name := public.workspace_runtime_role();
BEGIN
  IF recipient IS NULL THEN RETURN; END IF;
  EXECUTE format('GRANT DELETE ON TABLE public.object_variant_catalogs TO %I', recipient);
END
$$;
