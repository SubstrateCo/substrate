-- PostgreSQL requires a committed enum value. A failed backfill can retry this migration.
ALTER TYPE "public"."entity_type" ADD VALUE IF NOT EXISTS 'label';--> statement-breakpoint
COMMIT;--> statement-breakpoint
BEGIN;--> statement-breakpoint
CREATE TABLE "entity_labels" (
	"organization_id" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"label_entity_id" uuid NOT NULL,
	CONSTRAINT "entity_labels_organization_id_entity_id_label_entity_id_pk" PRIMARY KEY("organization_id","entity_id","label_entity_id")
);
--> statement-breakpoint
CREATE TABLE "labels" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS ('label'::entity_type) STORED NOT NULL,
	"color" text NOT NULL,
	CONSTRAINT "labels_organization_entity_unique" UNIQUE("organization_id","entity_id")
);
--> statement-breakpoint
ALTER TABLE "entity_labels" ADD CONSTRAINT "entity_labels_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_labels" ADD CONSTRAINT "entity_labels_label_fk" FOREIGN KEY ("organization_id","label_entity_id") REFERENCES "public"."labels"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labels" ADD CONSTRAINT "labels_entity_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entity_labels_label_idx" ON "entity_labels" USING btree ("organization_id","label_entity_id","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "entities_label_title_unique" ON "entities" USING btree ("organization_id",lower("title")) WHERE "entities"."entity_type" = 'label' AND "entities"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TEMP TABLE legacy_labels (
  organization_id text NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  color text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  PRIMARY KEY (organization_id, project_id, id, name, color)
) ON COMMIT DROP;--> statement-breakpoint
CREATE TEMP TABLE legacy_assignments (
  organization_id text NOT NULL,
  task_id uuid NOT NULL,
  label_id uuid NOT NULL,
  PRIMARY KEY (organization_id, task_id, label_id)
) ON COMMIT DROP;--> statement-breakpoint
DO $$
DECLARE
  ns text;
  item record;
  candidate text;
  base text;
  suffix text;
  n integer;
  recipient name := public.workspace_runtime_role();
BEGIN
  -- New workspaces use LIKE public.projects/tasks. Include pre-cutover public rows
  -- and collapse identical copies only. Conflicting definitions fail on entity_id.
  LOCK TABLE public.workspace_schemas IN SHARE MODE;
  FOR ns IN SELECT 'public' UNION ALL SELECT schema_name FROM public.workspace_schemas LOOP
    EXECUTE format('LOCK TABLE %1$I.projects, %1$I.tasks IN ACCESS EXCLUSIVE MODE', ns);
    EXECUTE format($copy$
      INSERT INTO legacy_labels
      SELECT organization_id, entity_id, (label->>'id')::uuid, label->>'name', label->>'color'
      FROM %I.projects CROSS JOIN LATERAL jsonb_array_elements(task_labels) AS label
      ON CONFLICT DO NOTHING
    $copy$, ns);
    EXECUTE format($copy$
      INSERT INTO legacy_assignments
      SELECT organization_id, entity_id, unnest(label_ids) FROM %I.tasks
      ON CONFLICT DO NOTHING
    $copy$, ns);
    EXECUTE format('ALTER TABLE %I.projects DROP COLUMN task_labels', ns);
    EXECUTE format('ALTER TABLE %I.tasks DROP COLUMN label_ids', ns);
  END LOOP;

  -- Reserve every distinct original name before allocating suffixes.
  FOR item IN
    SELECT *, row_number() OVER (
      PARTITION BY organization_id, lower(name) ORDER BY project_id, id
    ) AS occurrence FROM legacy_labels
    ORDER BY occurrence, organization_id, project_id, id
  LOOP
    candidate := item.name;
    n := greatest(1, item.occurrence - 1);
    WHILE EXISTS (SELECT FROM public.entities WHERE organization_id = item.organization_id
      AND entity_type = 'label' AND deleted_at IS NULL AND lower(title) = lower(candidate)) LOOP
      n := n + 1;
      suffix := ' (' || n || ')';
      base := left(item.name, 80 - length(suffix));
      -- Contract lengths count UTF-16 code units. Supplementary characters use two.
      WHILE length(base) + regexp_count(base, '[^\u0001-\uFFFF]') + length(suffix) > 80 LOOP
        base := left(base, -1);
      END LOOP;
      candidate := rtrim(base) || suffix;
    END LOOP;
    INSERT INTO public.entities (organization_id, entity_id, entity_type, access_entity_id, title)
      VALUES (item.organization_id, item.id, 'label', item.id, candidate);
    INSERT INTO public.labels (organization_id, entity_id, color)
      VALUES (item.organization_id, item.id, item.color);
  END LOOP;

  -- A missing or cross-organization label must abort the cutover, including column drops.
  INSERT INTO public.entity_labels (organization_id, entity_id, label_entity_id)
    SELECT organization_id, task_id, label_id FROM legacy_assignments;

  IF recipient IS NOT NULL THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE (color) ON public.labels TO %I', recipient);
    EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.entity_labels TO %I', recipient);
  END IF;
END
$$;
