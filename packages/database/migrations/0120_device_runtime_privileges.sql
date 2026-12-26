DO $$
DECLARE
  recipient name := public.workspace_runtime_role();
BEGIN
  IF recipient IS NULL THEN RETURN; END IF;
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.device_pairing_requests, public.device_credentials TO %I', recipient);
  EXECUTE format('GRANT SELECT, INSERT, DELETE ON TABLE public.device_organization_grants TO %I', recipient);
END
$$;
