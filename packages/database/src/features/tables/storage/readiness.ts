import { sql } from "drizzle-orm";

/** Correlated to the canonical organization o and its bound namespace n. */
export const customTableStorageReady = sql`NOT EXISTS (
  SELECT FROM public.data_tables d
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid
    AND c.relname = 'obj_' || replace(d.entity_id::text, '-', '')
  WHERE d.organization_id = o.id AND (
    c.oid IS NULL OR c.relkind <> 'r' OR c.relpersistence <> 'p' OR c.relowner <> n.nspowner
    OR c.relrowsecurity OR NOT EXISTS (
      SELECT FROM pg_catalog.pg_constraint k
      WHERE k.conrelid = c.oid AND k.conname = 'workspace_custom_row' AND k.contype = 'f'
        AND k.convalidated AND k.confrelid = 'public.table_rows'::regclass
        AND k.confdeltype = 'c' AND k.conkey = ARRAY[1,2,3]::smallint[]
        AND k.confkey = ARRAY(
          SELECT a.attnum FROM unnest(ARRAY['organization_id','table_entity_id','entity_id'])
            WITH ORDINALITY expected(name, position)
          JOIN pg_catalog.pg_attribute a ON a.attrelid = k.confrelid AND a.attname = expected.name
          ORDER BY expected.position
        )::smallint[]
    ) OR NOT EXISTS (
      SELECT FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p'
        AND k.conkey = ARRAY[3]::smallint[]
    ) OR NOT EXISTS (
      SELECT FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'c'
        AND k.convalidated AND pg_catalog.pg_get_expr(k.conbin, k.conrelid) =
          format('(organization_id = %L::text)', d.organization_id)
    ) OR NOT EXISTS (
      SELECT FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'c'
        AND k.convalidated AND pg_catalog.pg_get_expr(k.conbin, k.conrelid) =
          format('(table_entity_id = %L::uuid)', d.entity_id::text)
    ) OR EXISTS (
      SELECT FROM (VALUES ('organization_id', 'text'::regtype),
        ('table_entity_id', 'uuid'::regtype), ('entity_id', 'uuid'::regtype)) expected(name, type)
      LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
        AND a.attname = expected.name AND NOT a.attisdropped
      WHERE a.attnum IS NULL OR NOT a.attnotnull OR a.atthasdef OR a.atttypid <> expected.type
    ) OR EXISTS (
      SELECT FROM public.table_columns f
      LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
        AND a.attname = 'f_' || replace(f.id::text, '-', '') AND NOT a.attisdropped
      WHERE f.organization_id = d.organization_id AND f.table_entity_id = d.entity_id
        AND f.definition->>'type' NOT IN ('actor','record','lookup') AND (
          a.attnum IS NULL OR a.attnotnull OR a.atthasdef OR a.atttypmod <> -1
          OR a.atttypid IS DISTINCT FROM CASE f.definition->>'type'
            WHEN 'text' THEN 'text'::regtype WHEN 'url' THEN 'text'::regtype
            WHEN 'select' THEN 'text'::regtype WHEN 'multi_select' THEN 'text[]'::regtype
            WHEN 'number' THEN 'double precision'::regtype WHEN 'checkbox' THEN 'boolean'::regtype
            WHEN 'date' THEN 'date'::regtype WHEN 'datetime' THEN 'timestamptz'::regtype END
        )
    )
  )
)`;
