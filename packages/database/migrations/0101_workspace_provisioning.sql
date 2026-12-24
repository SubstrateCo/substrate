CREATE TABLE "workspace_schemas" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"schema_name" text NOT NULL,
	CONSTRAINT "workspace_schemas_schema_name_unique" UNIQUE("schema_name")
);
--> statement-breakpoint
ALTER TABLE "workspace_schemas" ADD CONSTRAINT "workspace_schemas_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Keep in sync with workspaceSchemaName. PostgreSQL identifiers are at most 63 bytes.
CREATE FUNCTION public.workspace_schema_name(org text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT 'ws_' || left(encode(sha256(convert_to(org, 'UTF8')), 'hex'), 60)
$$;
--> statement-breakpoint
CREATE FUNCTION public.provision_workspace_tables(org text, ns text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF org = '' OR ns IS DISTINCT FROM public.workspace_schema_name(org) THEN
    RAISE EXCEPTION 'Invalid workspace namespace';
  END IF;

  -- The binding serializes concurrent provisioning and ties its lifetime to the organization.
  INSERT INTO public.workspace_schemas (organization_id, schema_name) VALUES (org, ns)
    ON CONFLICT (organization_id) DO NOTHING;
  IF NOT FOUND THEN
    IF NOT EXISTS (
      SELECT FROM public.workspace_schemas w JOIN pg_namespace n ON n.nspname = w.schema_name
      WHERE w.organization_id = org AND w.schema_name = ns AND n.nspowner = current_user::regrole
    ) THEN
      RAISE EXCEPTION 'Invalid workspace binding';
    END IF;
    RETURN;
  END IF;

  -- Never adopt an existing namespace, even if its name matches the digest.
  EXECUTE format('CREATE SCHEMA %I', ns);
  EXECUTE format($ddl$
    CREATE TABLE %I.projects (
      LIKE public.projects INCLUDING ALL,
      extension_version integer NOT NULL DEFAULT 0,
      CHECK (organization_id = %L),
      FOREIGN KEY (organization_id, entity_id, entity_type)
        REFERENCES public.entities (organization_id, entity_id, entity_type) ON DELETE CASCADE
    )
  $ddl$, ns, org);
  EXECUTE format($ddl$
    CREATE TABLE %1$I.tasks (
      LIKE public.tasks INCLUDING ALL,
      extension_version integer NOT NULL DEFAULT 0,
      CHECK (organization_id = %2$L),
      FOREIGN KEY (organization_id, entity_id, entity_type)
        REFERENCES public.entities (organization_id, entity_id, entity_type) ON DELETE CASCADE,
      FOREIGN KEY (organization_id, project_entity_id)
        REFERENCES %1$I.projects (organization_id, entity_id),
      FOREIGN KEY (organization_id, entity_id, project_entity_id)
        REFERENCES public.entities (organization_id, entity_id, access_entity_id),
      FOREIGN KEY (organization_id, project_entity_id, parent_task_entity_id)
        REFERENCES %1$I.tasks (organization_id, project_entity_id, entity_id)
    )
  $ddl$, ns, org);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.provision_new_workspace() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.provision_workspace_tables(NEW.id, public.workspace_schema_name(NEW.id));
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER provision_workspace AFTER INSERT ON public.organization
  FOR EACH ROW EXECUTE FUNCTION public.provision_new_workspace();
--> statement-breakpoint
CREATE FUNCTION public.drop_workspace_schema() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp SET client_min_messages = warning AS $$
BEGIN
  IF OLD.schema_name <> public.workspace_schema_name(OLD.organization_id) OR NOT EXISTS (
    SELECT FROM pg_namespace WHERE nspname = OLD.schema_name AND nspowner = current_user::regrole
  ) THEN
    RAISE EXCEPTION 'Invalid workspace binding';
  END IF;
  EXECUTE format('DROP SCHEMA %I CASCADE', OLD.schema_name);
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE TRIGGER drop_workspace AFTER DELETE ON public.workspace_schemas
  FOR EACH ROW EXECUTE FUNCTION public.drop_workspace_schema();
