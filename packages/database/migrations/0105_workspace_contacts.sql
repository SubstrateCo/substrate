-- Keep the marker outside the group: even loss of all eight tables must fail verification.
ALTER TABLE public.workspace_schemas ADD COLUMN contacts_provisioned boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- Only these eight relations belong to the contact group. Never infer ownership from a prefix.
CREATE FUNCTION public.workspace_contact_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['contacts', 'companies', 'contact_interactions', 'contact_identifiers',
    'contact_addresses', 'contact_urls', 'contact_affiliations', 'interaction_participants']
$$;
--> statement-breakpoint
CREATE FUNCTION public.workspace_contacts_present(org text, ns text) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  registered text[] := public.workspace_contact_tables();
  provisioned boolean;
  total integer;
  owned integer;
BEGIN
  SELECT w.contacts_provisioned INTO provisioned
  FROM public.workspace_schemas w JOIN pg_namespace n ON n.nspname = w.schema_name
  WHERE w.organization_id = org AND w.schema_name = ns AND n.nspowner = current_user::regrole;
  IF NOT FOUND OR org = '' OR ns IS DISTINCT FROM public.workspace_schema_name(org) THEN
    RAISE EXCEPTION 'Invalid workspace binding';
  END IF;

  SELECT count(*), count(k.oid) INTO total, owned
  FROM pg_class c LEFT JOIN pg_constraint k ON k.conrelid = c.oid
    AND k.conname = 'workspace_contact_organization' AND k.contype = 'c' AND k.convalidated
    AND c.relkind = 'r' AND c.relowner = current_user::regrole
  WHERE c.relnamespace = ns::regnamespace AND c.relname = ANY(registered);
  IF NOT provisioned AND total = 0 THEN RETURN false; END IF;
  IF NOT provisioned OR owned <> cardinality(registered) THEN
    RAISE EXCEPTION 'Invalid workspace contact group';
  END IF;
  RETURN true;
END
$$;
--> statement-breakpoint
-- Upgrade existing bindings individually. Running all tenants in one transaction would
-- keep locks on every workspace until the migration commits.
CREATE FUNCTION public.provision_workspace_contacts(org text, ns text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.provision_workspace_tables(org, ns);
  IF public.workspace_contacts_present(org, ns) THEN RETURN; END IF;
  UPDATE public.workspace_schemas SET contacts_provisioned = true
  WHERE organization_id = org AND schema_name = ns AND NOT contacts_provisioned;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workspace contact binding changed'; END IF;

  -- LIKE assigns new names to indexes. Preserve the names used to classify write errors.
  EXECUTE format($ddl$
    CREATE TABLE %1$I.contacts (
      LIKE public.contacts INCLUDING ALL EXCLUDING INDEXES,
      extension_version integer NOT NULL DEFAULT 0,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (entity_id),
      CONSTRAINT contacts_organization_entity_unique UNIQUE (organization_id, entity_id),
      FOREIGN KEY (organization_id, entity_id, entity_type)
        REFERENCES %1$I.entity_keys (organization_id, entity_id, entity_type) ON DELETE CASCADE
    );
    CREATE TABLE %1$I.companies (
      LIKE public.companies INCLUDING ALL EXCLUDING INDEXES,
      extension_version integer NOT NULL DEFAULT 0,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (entity_id),
      CONSTRAINT companies_organization_id_entity_id_unique UNIQUE (organization_id, entity_id),
      FOREIGN KEY (organization_id, entity_id, entity_type)
        REFERENCES %1$I.entity_keys (organization_id, entity_id, entity_type) ON DELETE CASCADE
    );
    CREATE TABLE %1$I.contact_interactions (
      LIKE public.contact_interactions INCLUDING ALL EXCLUDING INDEXES,
      extension_version integer NOT NULL DEFAULT 0,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (entity_id),
      CONSTRAINT contact_interactions_org_entity_unique UNIQUE (organization_id, entity_id),
      FOREIGN KEY (organization_id, entity_id, entity_type)
        REFERENCES %1$I.entity_keys (organization_id, entity_id, entity_type) ON DELETE CASCADE,
      FOREIGN KEY (organization_id, created_by_actor_entity_id)
        REFERENCES %1$I.entity_keys (organization_id, actor_entity_id)
    );
    CREATE INDEX contact_interactions_org_timeline_idx ON %1$I.contact_interactions
      (organization_id, occurred_at DESC NULLS LAST, entity_id DESC NULLS LAST);
    CREATE UNIQUE INDEX contact_interactions_org_actor_source_unique ON %1$I.contact_interactions
      (organization_id, created_by_actor_entity_id, source_key) WHERE source_key IS NOT NULL;

    CREATE TABLE %1$I.contact_identifiers (
      LIKE public.contact_identifiers INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (id),
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX contact_identifiers_value_unique ON %1$I.contact_identifiers
      (organization_id, contact_entity_id, type, coalesce(normalized_value, value), coalesce(extension, ''));
    CREATE UNIQUE INDEX contact_identifiers_primary_unique ON %1$I.contact_identifiers
      (organization_id, contact_entity_id, type) WHERE is_primary;
    CREATE INDEX contact_identifiers_lookup_idx ON %1$I.contact_identifiers
      (organization_id, type, normalized_value);

    CREATE TABLE %1$I.contact_addresses (
      LIKE public.contact_addresses INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (id),
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE INDEX contact_addresses_contact_idx ON %1$I.contact_addresses (organization_id, contact_entity_id);
    CREATE UNIQUE INDEX contact_addresses_primary_unique ON %1$I.contact_addresses
      (organization_id, contact_entity_id) WHERE is_primary;

    CREATE TABLE %1$I.contact_urls (
      LIKE public.contact_urls INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (id),
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX contact_urls_value_unique ON %1$I.contact_urls (organization_id, contact_entity_id, url);
    CREATE UNIQUE INDEX contact_urls_primary_unique ON %1$I.contact_urls
      (organization_id, contact_entity_id) WHERE is_primary;

    CREATE TABLE %1$I.contact_affiliations (
      LIKE public.contact_affiliations INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (id),
      CONSTRAINT contact_affiliations_organization_id_contact_entity_id_company_
        UNIQUE (organization_id, contact_entity_id, company_entity_id),
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE,
      FOREIGN KEY (organization_id, company_entity_id)
        REFERENCES %1$I.companies (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE INDEX contact_affiliations_company_idx ON %1$I.contact_affiliations (organization_id, company_entity_id);
    CREATE UNIQUE INDEX contact_affiliations_primary_unique ON %1$I.contact_affiliations
      (organization_id, contact_entity_id) WHERE is_primary;

    CREATE TABLE %1$I.interaction_participants (
      LIKE public.interaction_participants INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      CONSTRAINT interaction_participants_organization_id_interaction_entity_id_
        PRIMARY KEY (organization_id, interaction_entity_id, contact_entity_id),
      CONSTRAINT interaction_participants_interaction_fk FOREIGN KEY (organization_id, interaction_entity_id)
        REFERENCES %1$I.contact_interactions (organization_id, entity_id) ON DELETE CASCADE,
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE INDEX interaction_participants_timeline_idx ON %1$I.interaction_participants
      (organization_id, contact_entity_id, occurred_at DESC NULLS LAST, interaction_entity_id DESC NULLS LAST);
  $ddl$, ns, org);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.provision_new_workspace() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.provision_workspace_contacts(NEW.id, public.workspace_schema_name(NEW.id));
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- The base AFTER DELETE trigger still drops the identity and task tables and the schema RESTRICT.
CREATE FUNCTION public.drop_workspace_contacts() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE targets text;
BEGIN
  IF public.workspace_contacts_present(OLD.organization_id, OLD.schema_name) THEN
    SELECT string_agg(format('%I.%I', OLD.schema_name, t), ', ') INTO targets
    FROM unnest(public.workspace_contact_tables()) AS t;
    EXECUTE 'DROP TABLE ' || targets || ' RESTRICT';
  END IF;
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE TRIGGER drop_workspace_contacts BEFORE DELETE ON public.workspace_schemas
  FOR EACH ROW EXECUTE FUNCTION public.drop_workspace_contacts();
